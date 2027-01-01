/**
 * Decision engine (v6) — pure functions, no I/O.
 *
 * WHAT CHANGED AND WHY (from a 7-year purged walk-forward study on 10y of data)
 *
 *   The v4/v5 engine (pooled logistic regression on 14 raw technical features,
 *   one 12-month holdout) looked fine on its single holdout but had ~zero edge
 *   when re-tested properly: rank IC 0.005 and a top-minus-bottom spread of
 *   about -0.03%/month across seven walk-forward years. Two things were hurting
 *   it: features were standardised across the whole pool (so market-wide moves
 *   leaked into a cross-sectional target), and one feature (market regime) is
 *   identical for every stock on a given day and cannot rank anything.
 *
 *   v6 therefore:
 *    - rank-normalises every feature WITHIN each day's cross-section, so the
 *      model only ever sees "how does this stock compare with its peers today";
 *    - widens the technical set (12-1 and 6-1 momentum, 52-week-high proximity,
 *      200-day trend, beta, stock-specific volatility, market-adjusted
 *      momentum, sector-relative momentum);
 *    - adds POINT-IN-TIME ANALYST features rebuilt from the dated history of
 *      broker rating and price-target changes (consensus, upside to the median
 *      target, upgrade/downgrade balance, target revisions, dispersion). These
 *      are backtestable, unlike a live consensus snapshot;
 *    - fits a ridge regression on the cross-sectional RANK of the
 *      sector-relative forward return (closed form — no gradient descent);
 *    - validates with an expanding walk-forward: each test year is scored by a
 *      model trained only on labels fully realised before that year began
 *      (a HORIZON-bar purge removes the label overlap the old split leaked).
 *
 *   Deliberately EXCLUDED: size / liquidity features. The universe is today's
 *   large caps, so "was small in the past" trivially predicts "grew a lot" —
 *   that is survivorship bias, not a signal (it showed t-stats above 3).
 *
 *   The edge is real but modest (rank IC ~0.03, top-minus-bottom about
 *   1%/month, positive in most but not all years). Every number the app shows
 *   is recomputed from the walk-forward on each retrain; nothing is hard-coded.
 *
 * WHAT WAS TRIED AND REJECTED (same walk-forward, so the result is comparable)
 *
 *   Each of these is a standard "stronger" technique; none ranked better
 *   out-of-sample than the ridge above, so none is used:
 *    - gradient-boosted trees (depth 3-4, 100-150 trees): IC 0.000-0.009;
 *    - training on ~450 S&P 500 names instead of the 126 then shown: IC 0.020;
 *    - averaging models trained on 5/10/21/63-day horizons: IC 0.025;
 *    - market-regime interaction terms: IC up slightly, significance down;
 *    - post-earnings drift from ~40,000 dated EPS surprises and the price
 *      reaction to them: IC ~0.00 here, and no gain when blended in.
 *   On the wider 450-name universe the same weights still ranked positively
 *   but more weakly (IC ~0.01, top-minus-bottom ~0.6%/month), so the figures
 *   measured on this universe are best read as an upper bound.
 *
 *   What did hold up, and is therefore computed here on every retrain:
 *    - a BASKET back-test: the edge only shows across a group of picks, so the
 *      top-N basket is re-formed monthly out-of-sample, net of trading costs;
 *    - a MARKET-RISK gauge: where the market's volatility sits within its own
 *      past year reliably predicts how rough the next month is (not its
 *      direction).
 */

const HORIZON = 21; // trading days a call is judged against (~1 month)
const MIN_NAMES = 20; // min stocks in a day's cross-section
const MIN_SECTOR_PEERS = 3; // below this the label falls back to the market mean
const FOLD_BARS = 252; // one walk-forward test year
const MIN_TRAIN_BARS = 400; // history required before the first test year
const MAX_FOLDS = 7;
const RIDGE_LAMBDA = 1e-3;
const ANALYST_MIN_SHARE = 0.6; // share of stocks needing rating history to use it
const ANALYST_BLEND = 0.2; // weight of the analyst percentile in the blended rank
const ANALYST_MIX = { upside: 0.7, consensus: 0.3 }; // inside the analyst percentile
const DIP_THRESHOLD = 0.03; // a "dip after buying" = 3% below the entry price
const BASKET_N = 10; // size of the back-tested top-picks basket
const BASKET_COST = 0.001; // trading cost per side on the names replaced each month
const BASKET_OTHER_COSTS = [0.0025, 0.005, 0.01, 0.02]; // the basket test is also worked out at these
/**
 * The top-10 basket on the S&P 500 as it really was: each day's own members,
 * companies dropped since included where a price history is left (README, "A
 * second round"). Measured once, by hand, because the app's own data has only
 * today's companies; not worked out again when the model retrains. It is the
 * basket's lead over the average stock, before costs, and the share of it that
 * was traded a month (0.45% before costs of 0.1% a trade and 0.27% after).
 */
const STRICT_TEST = { grossPct: 0.45, traded: 0.9, t: 0.8, years: 7, measured: "December 2026" };
const BASKET_KEEP = 30; // the patient basket keeps a pick while it ranks this high
const VOL_WINDOWS = [5, 20, 60, 120, 250]; // days of history the volatility forecast reads
const VOL_D = VOL_WINDOWS.length + 2; // + a constant + how stressed the market is
const VOL_LAMBDA = 1e-6;
const VOL_MIN_ROWS = 5000; // with fewer examples the plain average is used
const VOL_NOISE = 1e-7; // a daily volatility this small is arithmetic residue, not a measurement
const REGIME_VOL_BARS = 20; // market volatility window for the risk gauge
const REGIME_LOOKBACK = 252; // ... ranked against its own past year
const VOL_FLOOR = 0.004; // daily-vol floor when risk-scaling the training target
const DAY_MS = 86400000;

// hi = what a high value (vs peers) means, lo = what a low value means
const TECH_FEATURES = [
  { key: "mom5", label: "1-week return", hi: "Stronger week than peers", lo: "Weaker week than peers" },
  { key: "mom20", label: "1-month return", hi: "Stronger month than peers", lo: "Weaker month than peers" },
  { key: "mom60", label: "3-month return", hi: "Stronger 3 months than peers", lo: "Weaker 3 months than peers" },
  { key: "mom120", label: "6-month return", hi: "Stronger 6 months than peers", lo: "Weaker 6 months than peers" },
  { key: "mom6_1", label: "6-month momentum (ex last month)", hi: "Stronger 6 months, before the latest one", lo: "Weaker 6 months, before the latest one" },
  { key: "mom12_1", label: "12-month momentum (ex last month)", hi: "Stronger 12 months, before the latest one", lo: "Weaker 12 months, before the latest one" },
  { key: "rsi14", label: "RSI-14", hi: "RSI-14 above peers", lo: "RSI-14 below peers" },
  { key: "rsi2", label: "RSI-2", hi: "Stronger last few days than peers", lo: "Weaker last few days than peers" },
  { key: "macd", label: "MACD histogram", hi: "MACD above peers", lo: "MACD below peers" },
  { key: "distSMA20", label: "Distance from 20-day average", hi: "Higher against 20-day average than peers", lo: "Lower against 20-day average than peers" },
  { key: "distSMA50", label: "Distance from 50-day average", hi: "Higher against 50-day average than peers", lo: "Lower against 50-day average than peers" },
  { key: "distSMA200", label: "Distance from 200-day average", hi: "Higher against 200-day average than peers", lo: "Lower against 200-day average than peers" },
  { key: "bollB", label: "Bollinger-band position", hi: "Higher in its 20-day range than peers", lo: "Lower in its 20-day range than peers" },
  { key: "hi52", label: "Distance from 52-week high", hi: "Nearer 52-week high than peers", lo: "Further below 52-week high than peers" },
  { key: "disp20", label: "1-month price dispersion", hi: "Wider price swings this month than peers", lo: "Narrower price swings this month than peers" },
  { key: "vol20", label: "1-month volatility", hi: "More volatile this month than peers", lo: "Calmer this month than peers" },
  { key: "vol60", label: "3-month volatility", hi: "More volatile over 3 months than peers", lo: "Calmer over 3 months than peers" },
  { key: "beta", label: "Market beta", hi: "Moves more with the market than peers", lo: "Moves less with the market than peers" },
  { key: "idioVol", label: "Stock-specific volatility", hi: "More stock-specific risk than peers", lo: "Less stock-specific risk than peers" },
  { key: "maxRet20", label: "Largest 1-day gain (month)", hi: "Bigger best day this month than peers", lo: "Smaller best day this month than peers" },
  { key: "volRatio", label: "Volume vs 1-month average", hi: "Busier trading this week than peers", lo: "Quieter trading this week than peers" },
  { key: "volTrend", label: "Volume trend", hi: "Trading volume growing more than peers", lo: "Trading volume growing less than peers" },
  { key: "secMom20", label: "1-month return vs sector", hi: "Stronger against its sector this month", lo: "Weaker against its sector this month" },
  { key: "secMom120", label: "6-month return vs sector", hi: "Stronger against its sector over 6 months", lo: "Weaker against its sector over 6 months" },
  { key: "resMom", label: "Market-adjusted momentum", hi: "Stronger than the market explains, against peers", lo: "Weaker than the market explains, against peers" },
];
const TECH_D = TECH_FEATURES.length;

// Names the way stocks are ranked. The live track record (track.js) counts only
// the days ranked this way, so a change to any of these starts that record
// again. Raise the revision by hand when the ranking changes in a way the rest
// does not show: a feature worked out differently, another live adjustment.
const RANKING_REVISION = 2; // 2: learned from the 400 largest S&P 500 companies, and 100 more stocks ranked by it (universe.js)
const RANKING_ID = (() => {
  const text = JSON.stringify([RANKING_REVISION, HORIZON, RIDGE_LAMBDA, ANALYST_BLEND, ANALYST_MIX, TECH_FEATURES.map((f) => f.key)]);
  let h = 0x811c9dc5; // FNV-1a: short, and the same on every machine
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
})();
const F = Object.fromEntries(TECH_FEATURES.map((f, i) => [f.key, i]));

// ---------- indicator series (all O(n)) ----------

function smaSeries(v, p) {
  const out = new Array(v.length).fill(null);
  let s = 0;
  for (let i = 0; i < v.length; i++) {
    s += v[i];
    if (i >= p) s -= v[i - p];
    if (i >= p - 1) out[i] = s / p;
  }
  return out;
}

function stdSeries(v, p) {
  const out = new Array(v.length).fill(null);
  let s = 0;
  let sq = 0;
  for (let i = 0; i < v.length; i++) {
    s += v[i];
    sq += v[i] * v[i];
    if (i >= p) {
      s -= v[i - p];
      sq -= v[i - p] * v[i - p];
    }
    if (i >= p - 1) {
      const mean = s / p;
      out[i] = Math.sqrt(Math.max(0, sq / p - mean * mean));
    }
  }
  return out;
}

function emaSeries(v, p) {
  const out = new Array(v.length).fill(null);
  const k = 2 / (p + 1);
  let e = null;
  let seed = 0;
  for (let i = 0; i < v.length; i++) {
    if (e == null) {
      seed += v[i];
      if (i === p - 1) {
        e = seed / p;
        out[i] = e;
      }
    } else {
      e = v[i] * k + e * (1 - k);
      out[i] = e;
    }
  }
  return out;
}

function rsiSeries(v, p) {
  const out = new Array(v.length).fill(null);
  if (v.length <= p) return out;
  let g = 0;
  let l = 0;
  for (let i = 1; i <= p; i++) {
    const d = v[i] - v[i - 1];
    if (d >= 0) g += d;
    else l -= d;
  }
  let ag = g / p;
  let al = l / p;
  out[p] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  for (let i = p + 1; i < v.length; i++) {
    const d = v[i] - v[i - 1];
    ag = (ag * (p - 1) + Math.max(d, 0)) / p;
    al = (al * (p - 1) + Math.max(-d, 0)) / p;
    out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  return out;
}

/** % change over d bars, optionally ending `skip` bars ago (e.g. 12-1 momentum). */
function pctSeries(v, d, skip = 0) {
  const out = new Array(v.length).fill(null);
  for (let i = d; i < v.length; i++) out[i] = (v[i - skip] / v[i - d] - 1) * 100;
  return out;
}

function macdHistSeries(c) {
  const e12 = emaSeries(c, 12);
  const e26 = emaSeries(c, 26);
  const out = new Array(c.length).fill(null);
  const k = 2 / 10;
  let sig = null;
  let cnt = 0;
  let seed = 0;
  for (let i = 0; i < c.length; i++) {
    if (e12[i] == null || e26[i] == null) continue;
    const m = e12[i] - e26[i];
    if (sig == null) {
      seed += m;
      cnt++;
      if (cnt === 9) {
        sig = seed / 9;
        out[i] = m - sig;
      }
    } else {
      sig = m * k + sig * (1 - k);
      out[i] = m - sig;
    }
  }
  return out;
}

/** Rolling max over p bars (monotonic deque). */
function maxSeries(v, p) {
  const out = new Array(v.length).fill(null);
  const dq = [];
  let head = 0;
  for (let i = 0; i < v.length; i++) {
    while (dq.length > head && v[dq[dq.length - 1]] <= v[i]) dq.pop();
    dq.push(i);
    if (dq[head] <= i - p) head++;
    if (i >= p - 1) out[i] = v[dq[head]];
  }
  return out;
}

const logReturns = (c) => c.map((x, i) => (i ? Math.log(x / c[i - 1]) : 0));

// ---------- small numeric helpers ----------

/** Tie-aware rank transform to [-0.5, 0.5]. */
function rankNorm(vals) {
  const n = vals.length;
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => vals[a] - vals[b]);
  const out = new Float64Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && vals[idx[j + 1]] === vals[idx[i]]) j++;
    const p = n > 1 ? (i + j) / 2 / (n - 1) - 0.5 : 0;
    for (let k = i; k <= j; k++) out[idx[k]] = p;
    i = j + 1;
  }
  return out;
}

function spearman(a, b) {
  const ra = rankNorm(a);
  const rb = rankNorm(b);
  let s = 0;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < ra.length; i++) {
    s += ra[i] * rb[i];
    sa += ra[i] * ra[i];
    sb += rb[i] * rb[i];
  }
  const d = Math.sqrt(sa * sb);
  return d > 0 ? s / d : 0;
}

/** Solve A w = b (Gauss-Jordan with partial pivoting). A is small (D x D). */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    const d = M[i][i] || 1e-12;
    for (let j = i; j <= n; j++) M[i][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r][i];
      if (f) for (let j = i; j <= n; j++) M[r][j] -= f * M[i][j];
    }
  }
  return M.map((row) => row[n]);
}

const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

/** t-statistic of the mean of a sample (null when too few points). */
function tStat(a) {
  if (a.length < 3) return null;
  const m = mean(a);
  const sd = Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
  return sd > 0 ? m / (sd / Math.sqrt(a.length)) : null;
}

/** Closest non-decreasing fit to a sequence (pool-adjacent-violators). */
function isotonic(values) {
  const blocks = [];
  for (const v of values) {
    blocks.push({ sum: v, n: 1 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (a.sum / a.n <= b.sum / b.n) break;
      a.sum += b.sum;
      a.n += b.n;
      blocks.pop();
    }
  }
  return blocks.flatMap((b) => new Array(b.n).fill(b.sum / b.n));
}

/**
 * Read a 10-point decile curve (values at percentiles 5, 15 … 95) at any
 * percentile 0-100, interpolating linearly and holding flat beyond the ends.
 */
function interpDeciles(curve, pct) {
  if (!curve || curve.length !== 10) return null;
  const pos = Math.min(9, Math.max(0, (pct - 5) / 10));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return curve[lo] + (curve[hi] - curve[lo]) * (pos - lo);
}

function quantile(sorted, p) {
  if (!sorted.length) return null;
  const pos = p * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

// ---------- market context ----------

function prepMarket(spy) {
  const ret = logReturns(spy.adj);
  const v20 = stdSeries(ret, 20);
  const v250 = stdSeries(ret, 250);
  return {
    dates: spy.dates,
    adj: spy.adj,
    closes: spy.closes || spy.adj,
    lows: spy.lows || null,
    ret,
    // the market's volatility this month against its own past year (log ratio)
    stress: ret.map((_, i) => (v20[i] > 0 && v250[i] > 0 ? Math.log(v20[i] / v250[i]) : null)),
    idxByDate: new Map(spy.dates.map((d, i) => [d, i])),
    sma200: smaSeries(spy.adj, 200),
    mom20: pctSeries(spy.adj, 20),
  };
}

// ---------- per-stock technical features ----------

/**
 * Technical feature rows per bar for one stock (ok[i] = 0 until every window
 * is filled, ~273 bars). Returns are computed on dividend-adjusted closes.
 *
 * liveBar: the last bar is a still-trading session. Its price is real and
 * used as-is, but its volume is only part of a day, so the volume features
 * for that bar are taken from the previous (complete) bar instead.
 */
const MIN_BARS = 253; // trading days of prices a stock needs to be ranked: its return of the past year is one of the signals
function featureSeries(stock, market, { liveBar = false, room = (length) => new Float32Array(length) } = {}) {
  const c = stock.adj;
  const n = c.length;
  const r = logReturns(c);
  const k = stock.dates.map((d) => market.idxByDate.get(d));
  const mr = k.map((x) => (x != null ? market.ret[x] : 0));

  const s20 = smaSeries(c, 20);
  const s50 = smaSeries(c, 50);
  const s200 = smaSeries(c, 200);
  const st20 = stdSeries(c, 20);
  const r14 = rsiSeries(c, 14);
  const r2 = rsiSeries(c, 2);
  const mh = macdHistSeries(c);
  const m5 = pctSeries(c, 5);
  const m20 = pctSeries(c, 20);
  const m60 = pctSeries(c, 60);
  const m120 = pctSeries(c, 120);
  const m126 = pctSeries(c, 126, 21);
  const m252 = pctSeries(c, 252, 21);
  const v5 = smaSeries(stock.volumes, 5);
  const v20 = smaSeries(stock.volumes, 20);
  const v60 = smaSeries(stock.volumes, 60);
  const vol20 = stdSeries(r, 20);
  const vol60 = stdSeries(r, 60);
  const hi = maxSeries(c, 252);
  const mx = maxSeries(r, 20);

  // rolling 60-day regression on the market: beta, residual vol, residual drift
  const W = 60;
  const beta = new Array(n).fill(null);
  const idio = new Array(n).fill(null);
  const resMom = new Array(n).fill(null);
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (let i = 1; i < n; i++) {
    sx += mr[i]; sy += r[i]; sxx += mr[i] * mr[i]; sxy += mr[i] * r[i]; syy += r[i] * r[i];
    if (i > W) {
      const j = i - W;
      sx -= mr[j]; sy -= r[j]; sxx -= mr[j] * mr[j]; sxy -= mr[j] * r[j]; syy -= r[j] * r[j];
    }
    if (i >= W) {
      const cov = sxy / W - (sx / W) * (sy / W);
      const vx = sxx / W - (sx / W) ** 2;
      const vy = syy / W - (sy / W) ** 2;
      const b = vx > 0 ? cov / vx : 1;
      beta[i] = b;
      idio[i] = Math.sqrt(Math.max(0, vy - b * b * vx));
      resMom[i] = idio[i] > 0 ? (sy - b * sx) / W / idio[i] : 0;
    }
  }

  // flat storage: feat[i * TECH_D + j], with ok[i] = 1 where the row is complete
  const feat = room(n * TECH_D);
  const ok = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (
      k[i] == null || m252[i] == null || s200[i] == null || beta[i] == null ||
      hi[i] == null || v60[i] == null || mh[i] == null || vol60[i] == null
    ) {
      continue;
    }
    const iv = liveBar && i === n - 1 && i > 0 && v60[i - 1] != null ? i - 1 : i;
    const pB = st20[i] > 0 ? (c[i] - (s20[i] - 2 * st20[i])) / (4 * st20[i]) : 0.5;
    const x = feat.subarray(i * TECH_D, (i + 1) * TECH_D);
    x[F.mom5] = m5[i];
    x[F.mom20] = m20[i];
    x[F.mom60] = m60[i];
    x[F.mom120] = m120[i];
    x[F.mom6_1] = m126[i];
    x[F.mom12_1] = m252[i];
    x[F.rsi14] = r14[i];
    x[F.rsi2] = r2[i];
    x[F.macd] = (mh[i] / c[i]) * 100;
    x[F.distSMA20] = (c[i] / s20[i] - 1) * 100;
    x[F.distSMA50] = (c[i] / s50[i] - 1) * 100;
    x[F.distSMA200] = (c[i] / s200[i] - 1) * 100;
    x[F.bollB] = pB;
    x[F.hi52] = (c[i] / hi[i] - 1) * 100;
    x[F.disp20] = (st20[i] / c[i]) * 100;
    x[F.vol20] = vol20[i] * 100;
    x[F.vol60] = vol60[i] * 100;
    x[F.beta] = beta[i];
    x[F.idioVol] = idio[i] * 100;
    x[F.maxRet20] = mx[i] * 100;
    x[F.volRatio] = v20[iv] > 0 ? v5[iv] / v20[iv] - 1 : 0;
    x[F.volTrend] = v60[iv] > 0 ? v20[iv] / v60[iv] - 1 : 0;
    // secMom20 / secMom120 are filled per cross-section (need the sector mean)
    x[F.resMom] = resMom[i];
    ok[i] = 1;
  }
  const f32 = (a) => Float32Array.from(a, (v) => (v == null ? NaN : v));
  const vols = VOL_WINDOWS.map((p) => f32(p === 20 ? vol20 : p === 60 ? vol60 : stdSeries(r, p)));
  return { feat, ok, vol20: f32(vol20), vol60: f32(vol60), vols, k, rsi14: f32(r14), mom5: f32(m5), mom20: f32(m20) };
}

// ---------- point-in-time analyst features ----------

const GRADE_SCORE = (() => {
  const m = {};
  const set = (v, list) => list.forEach((g) => (m[g] = v));
  set(1, [
    "buy", "overweight", "outperform", "positive", "strong buy", "market outperform",
    "sector outperform", "accumulate", "top pick", "outperformer", "long-term buy",
    "conviction buy", "action list buy", "add",
  ]);
  set(0, [
    "neutral", "equal-weight", "hold", "market perform", "sector perform", "in-line",
    "peer perform", "perform", "sector weight", "mixed", "fair value", "market weight",
    "average", "hold neutral", "equal weight",
  ]);
  set(-1, [
    "underweight", "underperform", "sell", "reduce", "negative", "sector underperform",
    "market underperform", "cautious", "trim", "strong sell",
  ]);
  return m;
})();

/** Broker grade text -> +1 (buy-ish) / 0 (hold-ish) / -1 (sell-ish) / null. */
function gradeScore(grade) {
  if (!grade) return null;
  const v = GRADE_SCORE[String(grade).trim().toLowerCase()];
  return v == null ? null : v;
}

/**
 * Normalise a stock's dated analyst actions for the feature builder: sort by
 * time and restate each price target on today's share basis (targets issued
 * before a later split are divided by the split ratio, matching the
 * split-adjusted closes they are compared with).
 *
 * events: [{ ts (ms), firm, grade, action, pt, prior }]
 */
function prepEvents(events, splits = []) {
  if (!events || !events.length) return [];
  return events
    .map((e) => {
      let f = 1;
      if (e.pt > 0 && splits.length) {
        const d = new Date(e.ts).toISOString().slice(0, 10);
        for (const s of splits) if (s.date > d) f *= s.ratio;
      }
      return {
        ts: e.ts,
        firm: e.firm,
        g: gradeScore(e.grade),
        act: e.action,
        ptAdj: e.pt > 0 ? e.pt / f : null,
        chg: e.pt > 0 && e.prior > 0 ? Math.log(e.pt / e.prior) : null,
      };
    })
    .sort((a, b) => a.ts - b.ts);
}

/**
 * Analyst features as they stood just before `cutoffMs`, using only events
 * dated earlier. Returns [aCons, aUpside, aRev30, aRev90, aPT30, aPT90, aDisp]
 * with NaN where there is not enough coverage.
 *
 *  aCons   mean of each firm's latest rating (+1/0/-1) in the past year
 *  aUpside median of each firm's latest target (past 180d) vs price, clamped
 *  aRev    (upgrades - downgrades) / covering firms, past 30 / 90 days
 *  aPT     mean log change of revised targets, past 30 / 90 days
 *  aDisp   spread of the per-firm implied upsides
 */
function analystSnapshot(evs, cutoffMs, price) {
  const out = [NaN, NaN, NaN, NaN, NaN, NaN, NaN];
  if (!evs.length) return out;
  // binary search: last event strictly before the cutoff
  let lo = 0;
  let hi = evs.length - 1;
  let last = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (evs[mid].ts < cutoffMs) {
      last = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (last < 0) return out;

  const firms = new Map(); // firm -> { g, pt } (latest non-null of each)
  let u30 = 0, d30 = 0, u90 = 0, d90 = 0;
  let pt30s = 0, pt30n = 0, pt90s = 0, pt90n = 0;
  for (let i = last; i >= 0; i--) {
    const e = evs[i];
    const age = cutoffMs - e.ts;
    if (age > 365 * DAY_MS) break;
    let f = firms.get(e.firm);
    if (!f) firms.set(e.firm, (f = { g: null, pt: null }));
    if (f.g == null && e.g != null) f.g = e.g;
    if (f.pt == null && e.ptAdj != null && age <= 180 * DAY_MS) f.pt = e.ptAdj;
    if (age <= 90 * DAY_MS) {
      const up = e.act === "up";
      const dn = e.act === "down";
      const chg = e.chg != null && Math.abs(e.chg) < 1 ? e.chg : null;
      if (up) u90++;
      if (dn) d90++;
      if (chg != null) { pt90s += chg; pt90n++; }
      if (age <= 30 * DAY_MS) {
        if (up) u30++;
        if (dn) d30++;
        if (chg != null) { pt30s += chg; pt30n++; }
      }
    }
  }
  let gs = 0;
  let gn = 0;
  const ups = [];
  for (const f of firms.values()) {
    if (f.g != null) { gs += f.g; gn++; }
    if (f.pt != null && price > 0) ups.push(f.pt / price - 1);
  }
  if (gn >= 3) {
    out[0] = gs / gn;
    out[2] = (u30 - d30) / gn;
    out[3] = (u90 - d90) / gn;
  }
  if (ups.length >= 3) {
    ups.sort((a, b) => a - b);
    out[1] = Math.max(-0.5, Math.min(0.8, ups[ups.length >> 1]));
    const m = mean(ups);
    out[6] = Math.sqrt(ups.reduce((s, v) => s + (v - m) ** 2, 0) / ups.length);
  }
  if (pt30n >= 2) out[4] = pt30s / pt30n;
  if (pt90n >= 3) out[5] = pt90s / pt90n;
  return out;
}

// ---------- panel preparation ----------

/**
 * Per-stock feature series aligned to the market calendar.
 *
 * stocks: [{symbol, dates, closes, adj, volumes, splits}]
 * analystBySym: { SYM: [{ts, firm, grade, action, pt, prior}] } (optional).
 *   When enough stocks carry rating history, each cross-section also gets a
 *   point-in-time analyst percentile that fit() back-tests as a blend.
 */
function prepare(stocks, market, analystBySym, sectorOf, opts = {}) {
  const T = market.dates.length;
  const members = stocks.map((s) => {
    const f = featureSeries(s, market, opts);
    const barOfT = new Int32Array(T).fill(-1);
    for (let i = 0; i < f.k.length; i++) if (f.k[i] != null) barOfT[f.k[i]] = i;
    return {
      stock: s,
      sector: sectorOf[s.symbol] || "Other",
      feat: f.feat,
      ok: f.ok,
      vol20: f.vol20,
      vol60: f.vol60,
      vols: f.vols,
      rsi14: f.rsi14,
      mom5: f.mom5,
      mom20: f.mom20,
      barOfT,
      evs: opts.evsOf ? opts.evsOf(s.symbol) : prepEvents(analystBySym ? analystBySym[s.symbol] : null, s.splits),
    };
  });
  const covered = members.filter((m) => m.evs.length >= 10).length;
  const hasAnalyst = members.length > 0 && covered / members.length >= ANALYST_MIN_SHARE;
  return { members, market, T, features: TECH_FEATURES, hasAnalyst, analystCovered: covered };
}

/**
 * The same inputs as prepare(), for training only, without building anything
 * yet: fit() then builds the features one stretch of days at a time (see
 * pages). Ten years of features for every stock at once is by far the most
 * memory the app ever holds; a year at a time is a quarter of it, and the
 * result is the same.
 */
function prepareLazy(stocks, market, analystBySym, sectorOf) {
  const evs = new Map(stocks.map((s) => [s.symbol, prepEvents(analystBySym ? analystBySym[s.symbol] : null, s.splits)]));
  const covered = stocks.filter((s) => evs.get(s.symbol).length >= 10).length;
  return {
    lazy: true, stocks, market, sectorOf, evs,
    T: market.dates.length,
    features: TECH_FEATURES,
    hasAnalyst: stocks.length > 0 && covered / stocks.length >= ANALYST_MIN_SHARE,
    analystCovered: covered,
  };
}

/** First index of a sorted list that is not below x (the list's length when all are). */
function lowerBound(sorted, x) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * What fit() walks through: stretches of market days [from, to) of a prepared
 * context whose day 0 is market day `off`. A context from prepare() is one
 * stretch, the whole of it. One from prepareLazy() comes a page at a time: each
 * stock cut to the page's days, the bars before them that the first day's
 * features need, and the bars after them that the last day's outcome needs.
 */
function* pages(ctx, tEnd) {
  if (!ctx.lazy) {
    yield { ctx, off: 0, from: 0, to: tEnd };
    return;
  }
  const { market, stocks } = ctx;
  // One block of memory for the features of every page in turn. With a new one
  // each, two or three pages waited to be cleared at once: 95 MB for 500 stocks.
  const block = new Float32Array(stocks.length * (PAGE_WARMUP + PAGE_DAYS + HORIZON + 1) * TECH_D);
  for (let g0 = 0; g0 < tEnd; g0 += PAGE_DAYS) {
    const g1 = Math.min(tEnd, g0 + PAGE_DAYS);
    const first = market.dates[g0], last = market.dates[g1 - 1];
    let start = g0; // the earliest market day any stock's warm-up reaches back to
    const cut = [];
    for (const s of stocks) {
      const a = lowerBound(s.dates, first);
      let b = lowerBound(s.dates, last);
      if (b < s.dates.length && s.dates[b] === last) b++;
      if (a >= b) continue; // no bar of this stock in the page
      const from = Math.max(0, a - PAGE_WARMUP);
      const to = Math.min(s.dates.length, b + HORIZON + 1); // + what the last day is judged against, also bought a day late
      start = Math.min(start, lowerBound(market.dates, s.dates[from]));
      const part = (v) => v && v.slice(from, to);
      cut.push({ ...s, dates: part(s.dates), closes: part(s.closes), adj: part(s.adj), lows: part(s.lows), volumes: part(s.volumes) });
    }
    const span = (v) => v && v.slice(start, g1);
    const pageMarket = prepMarket({ dates: span(market.dates), adj: span(market.adj), closes: span(market.closes), lows: span(market.lows) });
    block.fill(0);
    let used = 0;
    const room = (length) => block.subarray(used, (used += length));
    const page = prepare(cut, pageMarket, null, ctx.sectorOf, { evsOf: (symbol) => ctx.evs.get(symbol), room });
    page.hasAnalyst = ctx.hasAnalyst; // decided once, over every stock
    yield { ctx: page, off: start, from: g0 - start, to: g1 - start };
  }
}

/** Start of the US regular session on an ISO date, in ms (13:30 UTC ≈ 9:30 ET). */
const sessionOpenMs = (isoDate) => Date.parse(isoDate + "T13:30:00Z");

/**
 * One day's cross-section: which stocks have a full feature row at market bar
 * t, and their features rank-normalised across that day's names.
 * Returns null when fewer than MIN_NAMES stocks qualify.
 */
function crossSection(ctx, t, nowMs = null) {
  const { members, features } = ctx;
  const si = [];
  const bar = [];
  for (let s = 0; s < members.length; s++) {
    const i = members[s].barOfT[t];
    if (i >= 0 && members[s].ok[i]) {
      si.push(s);
      bar.push(i);
    }
  }
  const n = si.length;
  if (n < MIN_NAMES) return null;
  const D = features.length;

  // sector means of 1- and 6-month momentum -> sector-relative momentum
  const sum20 = {}, sum120 = {}, cnt = {};
  for (let r = 0; r < n; r++) {
    const m = members[si[r]];
    const o = bar[r] * TECH_D;
    sum20[m.sector] = (sum20[m.sector] || 0) + m.feat[o + F.mom20];
    sum120[m.sector] = (sum120[m.sector] || 0) + m.feat[o + F.mom120];
    cnt[m.sector] = (cnt[m.sector] || 0) + 1;
  }

  const Z = si.map(() => new Float32Array(D));
  const col = new Float64Array(n);
  for (let j = 0; j < TECH_D; j++) {
    for (let r = 0; r < n; r++) {
      const m = members[si[r]];
      const o = bar[r] * TECH_D;
      if (j === F.secMom20) col[r] = m.feat[o + F.mom20] - sum20[m.sector] / cnt[m.sector];
      else if (j === F.secMom120) col[r] = m.feat[o + F.mom120] - sum120[m.sector] / cnt[m.sector];
      else col[r] = m.feat[o + j];
    }
    const rn = rankNorm(col);
    for (let r = 0; r < n; r++) Z[r][j] = rn[r];
  }

  // Point-in-time analyst percentile (-0.5..0.5): mostly upside to the median
  // price target, partly consensus. Names without coverage stay neutral (0).
  let analystRaw = null;
  let A = null;
  if (ctx.hasAnalyst) {
    // history: only what was published before that day's open; live: up to now
    const cutoff = Math.max(sessionOpenMs(ctx.market.dates[t]), nowMs || 0);
    analystRaw = si.map((s, r) =>
      analystSnapshot(members[s].evs, cutoff, members[s].stock.closes[bar[r]])
    );
    A = new Float64Array(n);
    const part = (a, weight) => {
      const have = [];
      for (let r = 0; r < n; r++) if (!Number.isNaN(analystRaw[r][a])) have.push(r);
      if (have.length < MIN_NAMES) return; // too thin to rank
      const rn = rankNorm(have.map((r) => analystRaw[r][a]));
      for (let q = 0; q < have.length; q++) A[have[q]] += weight * rn[q];
    };
    part(1, ANALYST_MIX.upside);
    part(0, ANALYST_MIX.consensus);
  }
  return { si, bar, Z, analystRaw, A };
}

// ---------- ridge accumulator ----------

function ridgeAccumulator(D) {
  const A = Array.from({ length: D }, () => new Float64Array(D));
  const b = new Float64Array(D);
  let n = 0;
  return {
    add(z, y) {
      n++;
      for (let i = 0; i < D; i++) {
        const zi = z[i];
        if (zi === 0) continue;
        b[i] += zi * y;
        const Ai = A[i];
        for (let j = i; j < D; j++) Ai[j] += zi * z[j];
      }
    },
    solve(lambda) {
      const M = Array.from({ length: D }, (_, i) =>
        Array.from({ length: D }, (_, j) => (j >= i ? A[i][j] : A[j][i]))
      );
      for (let i = 0; i < D; i++) M[i][i] += lambda * Math.max(1, n);
      return solve(M, Array.from(b));
    },
    get rows() {
      return n;
    },
  };
}

const dot = (w, z) => {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += w[i] * z[i];
  return s;
};

// ---------- volatility forecast ----------

/**
 * What the volatility forecast reads for one stock on one day: a constant, the
 * log of its daily volatility over each of VOL_WINDOWS, and how stressed the
 * market is against its own past year. Null until every window is filled.
 */
function volInputs(m, i, market, t) {
  const stress = market.stress[t];
  if (stress == null) return null;
  const x = new Float64Array(VOL_D);
  x[0] = 1;
  for (let k = 0; k < VOL_WINDOWS.length; k++) {
    const v = m.vols[k][i];
    // a week of unchanged prices leaves rounding noise, which is not a volatility
    if (!(v > VOL_NOISE)) return null;
    x[k + 1] = Math.log(v);
  }
  x[VOL_D - 1] = stress;
  return x;
}

/**
 * Predicted daily volatility over the next HORIZON days, for every stock of
 * one day: rows of { m: member, i: its bar }.
 *
 * The plain forecast is the average of the 20- and 60-day volatility. With
 * fitted weights (see fitSteps) the ORDER of the day's stocks comes from a mix
 * of short and long windows, which knows that a wild month fades towards the
 * stock's usual level. The day's overall LEVEL stays the plain one: fitted
 * levels missed less on average but made the price ranges hold in 75% of cases
 * one year and 91% the next, where these hold in 77% to 84%.
 */
function predictVols(volW, rows, market, t) {
  const plain = rows.map(({ m, i }) => 0.5 * (m.vol20[i] + m.vol60[i]));
  if (!volW) return plain;
  const fitted = rows.map(({ m, i }) => {
    const x = m.vols ? volInputs(m, i, market, t) : null;
    const v = x ? Math.exp(dot(volW, x)) : NaN;
    return Number.isFinite(v) && v > 0 ? v : null;
  });
  let shift = 0, n = 0;
  for (let q = 0; q < rows.length; q++) {
    if (fitted[q] == null || !(plain[q] > 0)) continue;
    shift += Math.log(plain[q] / fitted[q]);
    n++;
  }
  if (n < MIN_NAMES) return plain; // too few to say where the day's level is
  const k = Math.exp(shift / n);
  return fitted.map((v, q) => (v == null ? plain[q] : v * k));
}

const newVolPairs = () => ({ n: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, ratio: 0, absErr: 0 });
/** One forecast against what happened, both as logs. */
function addVolPair(p, pred, fut) {
  const lx = Math.log(pred), ly = Math.log(fut);
  p.n++; p.sx += lx; p.sy += ly;
  p.sxx += lx * lx; p.syy += ly * ly; p.sxy += lx * ly;
  p.ratio += fut / pred;
  p.absErr += Math.abs(lx - ly);
}

// ---------- fit + walk-forward validation ----------

function newTally() {
  return {
    days: [], // per OOS day: {t, fold, ic, sRaw, sRel, q[5]}
    dec: Array.from({ length: 10 }, () => ({ n: 0, ret: 0, hit: 0 })),
    sxx: 0, sxRet: 0, sxHit: 0, n: 0, hits: 0,
  };
}

/** Average return since entry, on each of the HORIZON days a group is held. */
function heldPath(rows) {
  const out = new Float32Array(HORIZON);
  for (const { m, i } of rows) {
    const a = m.stock.adj;
    for (let k = 0; k < HORIZON; k++) out[k] += (a[i + k + 1] / a[i] - 1) / rows.length;
  }
  return out;
}

const RISK_TIERS = ["Low", "Medium", "High"];
/** Splits one day's stocks into calm / middle / volatile thirds by predicted move. */
function riskTierer(sigmas) {
  const s = [...sigmas].sort((a, b) => a - b);
  const at = (p) => s[Math.floor(p * (s.length - 1))];
  const low = at(1 / 3), high = at(2 / 3);
  return (v) => (v <= low ? "Low" : v >= high ? "High" : "Medium");
}

/** The day's low on the dividend-adjusted scale (the close when unknown). */
const lowAdj = (s, j) => {
  const lo = s.lows && s.lows[j];
  return lo > 0 && lo <= s.closes[j] ? (lo * s.adj[j]) / s.closes[j] : s.adj[j];
};

/** Score one out-of-sample day for one ranking: IC, quintiles, calibration. `simple`: see simpleBaskets. */
function tallyDay(tally, t, fold, sc, lab, uniPath, simple) {
  const pr = rankNorm(sc); // -0.5 .. 0.5 score percentile
  const order = lab.map((_, q) => q).sort((a, b) => sc[a] - sc[b]);
  const per = order.length / 5;
  const qs = [0, 0, 0, 0, 0], qr = [0, 0, 0, 0, 0], qc = [0, 0, 0, 0, 0];
  order.forEach((q, pos) => {
    const b = Math.min(4, Math.floor(pos / per));
    qs[b] += lab[q].fwd;
    qr[b] += lab[q].rel;
    qc[b]++;
  });
  // the top-N basket, equal-weighted, and the average stock it is judged against
  const top = order.slice(-Math.min(BASKET_N, order.length));
  const high = order.slice(-Math.min(BASKET_KEEP, order.length)).reverse(); // best first
  const late = lab.every((e) => e.fwd1 != null); // false only on the very last test day
  tally.days.push({
    t,
    fold,
    top: top.map((q) => lab[q].m.stock.symbol),
    topRet: mean(top.map((q) => lab[q].fwd)),
    // for the patient basket: the highest ranked names and what each went on to do
    highSyms: high.map((q) => lab[q].m.stock.symbol),
    highRet: Float32Array.from(high, (q) => lab[q].fwd),
    // the same picks and the same average stock, bought at the NEXT close
    topRetLate: late ? mean(top.map((q) => lab[q].fwd1)) : null,
    uniLate: late ? mean(lab.map((e) => e.fwd1)) : null,
    topLost: top.filter((q) => lab[q].fwd < 0).length / top.length,
    topLost10: top.filter((q) => lab[q].fwd <= -0.1).length / top.length,
    // day-by-day value of both while held, for the true depth of a fall
    topPath: heldPath(top.map((q) => lab[q])),
    uniPath,
    simple,
    uni: mean(lab.map((e) => e.fwd)),
    ic: spearman(sc, lab.map((e) => e.rel)),
    sRaw: qs[4] / qc[4] - qs[0] / qc[0],
    sRel: qr[4] / qc[4] - qr[0] / qc[0],
    q: qs.map((s, b) => s / qc[b]),
  });
  for (let q = 0; q < lab.length; q++) {
    const x = pr[q];
    const d = tally.dec[Math.min(9, Math.floor((x + 0.5) * 10))];
    const hit = lab[q].vsMkt > 0 ? 1 : 0;
    d.n++; d.ret += lab[q].vsMkt; d.hit += hit; tally.hits += hit;
    tally.sxx += x * x; tally.sxRet += x * lab[q].vsMkt; tally.sxHit += x * (hit - 0.5);
    tally.n++;
  }
}

/**
 * What two lists anyone can make without a model did from the same day: the
 * BASKET_N stocks that had risen most in a year (before the latest month), and
 * the BASKET_N most volatile. The test's stocks are today's largest S&P 500 companies,
 * which is hindsight, and it flatters exactly such lists: a basket that does
 * no better than these has shown no skill on this list of stocks.
 */
function simpleBaskets(lab, momentumOf) {
  const best = (score) => {
    const picks = lab.map((e, q) => [score(e, q), e]).sort((a, b) => b[0] - a[0]).slice(0, BASKET_N).map((x) => x[1]);
    return { syms: picks.map((e) => e.m.stock.symbol), ret: mean(picks.map((e) => e.fwd)) };
  };
  return { momentum: best(momentumOf), wild: best((e) => e.sig || 0) };
}

const FIT_CHUNK_DAYS = 10;
const PAGE_DAYS = 252; // paged training builds the features of this many days at a time
const PAGE_WARMUP = 420; // bars before a page that its first day's features need (the longest window is ~273)

/** Train and measure in one go (see fitSteps). */
function fit(ctx) {
  const steps = fitSteps(ctx);
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
  }
}

/** The same, letting the server answer requests between chunks of days: `turn` resolves when the next may begin. */
async function fitAsync(ctx, turn = () => new Promise((r) => setImmediate(r))) {
  const steps = fitSteps(ctx);
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
    await turn();
  }
}

/**
 * Train the ranking model and measure it honestly in one forward pass.
 *
 * Walking the calendar oldest -> newest, each day is (1) scored out-of-sample
 * if it falls in a test year, using weights solved from labels that had fully
 * matured before that test year started, and then (2) added to the training
 * accumulator. The final weights (all labelled history) drive the live rank.
 *
 * When point-in-time analyst history is available the same pass also scores a
 * BLENDED ranking (model percentile + analyst percentile). The blend is only
 * adopted for the live rank if it ranked at least as well out-of-sample.
 */
function* fitSteps(ctx) {
  const { market, T, features } = ctx;
  const D = features.length;

  const tLab = T - HORIZON; // days t < tLab have a realised forward return
  // the test years are laid out once the first day with enough stocks is known
  let tStart = -1;
  let nFolds = 0;
  const foldStart = (f) => tLab - (nFolds - f) * FOLD_BARS; // f = 0..nFolds-1
  const foldOf = (t) =>
    nFolds && t >= foldStart(0) && t < tLab ? Math.floor((t - foldStart(0)) / FOLD_BARS) : -1;
  const solveAt = new Map(); // market bar -> fold whose weights are solved there
  const startAt = (t) => {
    tStart = t;
    nFolds = Math.max(0, Math.min(MAX_FOLDS, Math.floor((tLab - tStart - MIN_TRAIN_BARS) / FOLD_BARS)));
    for (let f = 0; f < nFolds; f++) solveAt.set(foldStart(f) - HORIZON, f);
  };

  const acc = ridgeAccumulator(D);
  const foldW = [];
  // the volatility forecast is trained and tested the same way, alongside
  const volAcc = ridgeAccumulator(VOL_D);
  const volFoldW = [];
  const solveVol = () => (volAcc.rows >= VOL_MIN_ROWS ? volAcc.solve(VOL_LAMBDA) : null);
  const tModel = newTally();
  const tBlend = ctx.hasAnalyst ? newTally() : null;
  let upCount = 0, upN = 0;
  const volPairs = newVolPairs();
  const volPlain = newVolPairs(); // the plain 20/60-day average on the same days, to compare
  const absZ = []; // {tier, z: |fwd| / predicted horizon sigma}, for range calibration
  // "I bought and it fell": the worst dip below the entry price during the
  // horizon, in units of predicted sigma, plus how often a dip still ended up
  const dips = { z: [], n: 0, dipped: 0, dippedUp: 0 };

  // t is the market day; tl is the same day counted within the stretch in hand
  for (const page of pages(ctx, tLab)) {
    const { members, market: pageMarket } = page.ctx;
    for (let tl = page.from; tl < page.to; tl++) {
      const t = tl + page.off;
      if (tStart < 0) {
        let c = 0;
        for (const m of members) {
          const i = m.barOfT[tl];
          if (i >= 0 && m.ok[i]) c++;
        }
        if (c < MIN_NAMES) continue;
        startAt(t);
      }
      if (t % FIT_CHUNK_DAYS === 0) yield; // a safe place to pause
      // purge: weights for a test year use only labels realised before it starts
      if (solveAt.has(t)) {
        foldW[solveAt.get(t)] = acc.solve(RIDGE_LAMBDA);
        volFoldW[solveAt.get(t)] = solveVol();
      }
      const cs = crossSection(page.ctx, tl);
      if (!cs) continue;

      // forward returns + sector-relative / market-relative labels
      const lab = []; // rows with a realised forward return
      for (let r = 0; r < cs.si.length; r++) {
        const m = members[cs.si[r]];
        const i = cs.bar[r];
        const a = m.stock.adj;
        if (i + HORIZON >= a.length) continue;
        // how much it really moved from day to day over the horizon
        let s = 0, s2 = 0;
        for (let j = i + 1; j <= i + HORIZON; j++) {
          const lr = Math.log(a[j] / a[j - 1]);
          s += lr; s2 += lr * lr;
        }
        lab.push({
          r, m, i,
          fwd: a[i + HORIZON] / a[i] - 1,
          fwd1: i + 1 + HORIZON < a.length ? a[i + 1 + HORIZON] / a[i + 1] - 1 : null, // bought a day late
          fut: Math.sqrt(Math.max(0, s2 / HORIZON - (s / HORIZON) ** 2)),
        });
      }
      if (lab.length < MIN_NAMES) continue;
      const mkt = mean(lab.map((e) => e.fwd));
      const sSum = {}, sCnt = {};
      for (const e of lab) {
        sSum[e.m.sector] = (sSum[e.m.sector] || 0) + e.fwd;
        sCnt[e.m.sector] = (sCnt[e.m.sector] || 0) + 1;
      }
      for (const e of lab) {
        e.rel =
          e.fwd - (sCnt[e.m.sector] >= MIN_SECTOR_PEERS ? sSum[e.m.sector] / sCnt[e.m.sector] : mkt);
        e.vsMkt = e.fwd - mkt;
      }
      // Training target: rank of the sector-relative return PER UNIT OF RISK, so
      // a volatile stock must out-earn a calm one proportionally to rank as high.
      const yRank = rankNorm(lab.map((e) => e.rel / Math.max(VOL_FLOOR, e.m.vol60[e.i])));

      const fold = foldOf(t);
      if (fold >= 0 && foldW[fold]) {
        const w = foldW[fold];
        const sc = lab.map((e) => dot(w, cs.Z[e.r]));
        const uniPath = heldPath(lab);
        const volW = volFoldW[fold] || null;
        predictVols(volW, lab, pageMarket, tl).forEach((v, q) => (lab[q].sig = v));
        const sigmaOf = (e) => e.sig;
        const tierOf = riskTierer(lab.map(sigmaOf).filter((v) => v > 0));
        const simple = simpleBaskets(lab, (e) => cs.Z[e.r][F.mom12_1]);
        tallyDay(tModel, t, fold, sc, lab, uniPath, simple);
        if (tBlend) {
          const pm = rankNorm(sc);
          tallyDay(
            tBlend, t, fold,
            lab.map((e, q) => (1 - ANALYST_BLEND) * pm[q] + ANALYST_BLEND * cs.A[e.r]),
            lab, uniPath, simple
          );
        }
        for (const e of lab) {
          upN++;
          if (e.fwd > 0) upCount++;
          // volatility forecast vs what actually happened next
          const pred = sigmaOf(e);
          if (!(pred > 0)) continue;
          const a = e.m.stock.adj;
          let worst = 0;
          for (let j = e.i + 1; j <= e.i + HORIZON; j++) {
            const below = lowAdj(e.m.stock, j) / a[e.i] - 1; // the day's low, not its close
            if (below < worst) worst = below;
          }
          dips.n++;
          if (worst <= -DIP_THRESHOLD) {
            dips.dipped++;
            if (e.fwd > 0) dips.dippedUp++;
          }
          const fut = e.fut;
          if (!(fut > 0)) continue;
          addVolPair(volPairs, pred, fut);
          const plain = 0.5 * (e.m.vol20[e.i] + e.m.vol60[e.i]);
          if (plain > 0) addVolPair(volPlain, plain, fut);
          if (t % 3 === 0) {
            const tier = tierOf(pred);
            absZ.push({ tier, z: Math.abs(e.fwd) / (pred * Math.sqrt(HORIZON)) });
            dips.z.push({ tier, z: -worst / (pred * Math.sqrt(HORIZON)) });
          }
        }
      }

      for (let q = 0; q < lab.length; q++) acc.add(cs.Z[lab[q].r], yRank[q]);
      for (const e of lab) {
        if (!(e.fut > 0)) continue;
        const x = volInputs(e.m, e.i, pageMarket, tl);
        if (x) volAcc.add(x, Math.log(e.fut));
      }
    }
  }
  if (tStart < 0) throw new Error("not enough history to build features");

  const w = acc.solve(RIDGE_LAMBDA);
  const volW = solveVol();
  const vModel = summarise(tModel, nFolds, market);
  const vBlend = tBlend ? summarise(tBlend, nFolds, market) : null;
  // adopt the analyst blend only if it ranked at least as well out-of-sample
  const adopt = !!vBlend && vBlend.ic != null && vModel.ic != null && vBlend.ic >= vModel.ic;
  const brief = (v) =>
    v && {
      ic: v.ic, icT: v.icT, rankSpread: v.rankSpread, spreadT: v.spreadT,
      secNeutralSpread: v.secNeutralSpread, yearsPositive: v.yearsPositive, yearsTotal: v.yearsTotal,
    };
  return {
    model: {
      w,
      volW, // weights of the volatility forecast (see predictVols), null when too little history
      features,
      analystBlend: adopt ? ANALYST_BLEND : 0,
      lambda: RIDGE_LAMBDA,
      trainedRows: acc.rows,
      trainedFrom: market.dates[tStart],
      trainedThrough: market.dates[Math.max(tStart, tLab - 1)],
    },
    validation: {
      ...(adopt ? vBlend : vModel),
      ranking: adopt ? "model+analyst" : "model",
      compare: { model: brief(vModel), blend: brief(vBlend), blendWeight: ANALYST_BLEND, adopted: adopt },
      baseRateUp: upN ? +((upCount / upN) * 100).toFixed(1) : null,
      vol: summariseVol(volPairs, absZ, volPlain),
      dip: summariseDips(dips),
      basket: summariseBasket(adopt ? tBlend : tModel, market),
      regime: regimeStats(market),
    },
  };
}

const pctOf = (v, d = 2) => (v == null || Number.isNaN(v) ? null : +(v * 100).toFixed(d));
const roundTo = (v, d = 2) => (v == null || Number.isNaN(v) ? null : +v.toFixed(d));

/**
 * Significance of a daily series of one-month results. Neighbouring days share
 * 20 of their 21 days, so only every 21st is independent. Which day to start
 * from is arbitrary, and one start alone can say 0.0 or 2.3 for the same
 * ranking, so every start day is measured and the answers averaged.
 */
function monthlyStats(series) {
  const ts = [];
  let positive = 0, total = 0;
  for (let ph = 0; ph < Math.min(HORIZON, series.length); ph++) {
    const a = [];
    for (let q = ph; q < series.length; q += HORIZON) a.push(series[q]);
    const t = tStat(a);
    if (t != null) ts.push(t);
    positive += a.filter((x) => x > 0).length;
    total += a.length;
  }
  const months = Math.round(total / HORIZON);
  return { t: ts.length ? mean(ts) : null, months, positive: total ? Math.round((positive / total) * months) : 0 };
}

function summarise(tally, nFolds, market) {
  const { days } = tally;
  const folds = [];
  for (let f = 0; f < nFolds; f++) {
    const ds = days.filter((d) => d.fold === f);
    if (!ds.length) continue;
    folds.push({
      from: market.dates[ds[0].t],
      to: market.dates[ds[ds.length - 1].t],
      days: ds.length,
      spread: pctOf(mean(ds.map((d) => d.sRaw))),
      secSpread: pctOf(mean(ds.map((d) => d.sRel))),
      ic: +mean(ds.map((d) => d.ic)).toFixed(3),
    });
  }
  const spread = monthlyStats(days.map((d) => d.sRaw));
  const ic = monthlyStats(days.map((d) => d.ic));
  const qMeans = [0, 1, 2, 3, 4].map((b) => pctOf(mean(days.map((d) => d.q[b]))));
  // calibration: how relative return and beat-odds scale with score percentile
  const edgeSlope = tally.sxx > 0 ? tally.sxRet / tally.sxx : 0;
  const hitSlope = tally.sxx > 0 ? tally.sxHit / tally.sxx : 0;
  // What each score decile actually went on to do out-of-sample, forced
  // monotone so a higher rank never maps to a lower prediction. The edge is
  // concentrated at the extremes, which a straight line would smear out.
  const full = tally.dec.every((d) => d.n > 0);
  const retCurve = full ? isotonic(tally.dec.map((d) => (d.ret / d.n) * 100)).map((v) => roundTo(v, 3)) : null;
  const hitCurve = full ? isotonic(tally.dec.map((d) => (d.hit / d.n) * 100)).map((v) => roundTo(v, 2)) : null;
  return {
    method: "walk-forward",
    folds,
    testFrom: days.length ? market.dates[days[0].t] : null,
    testTo: days.length ? market.dates[days[days.length - 1].t] : null,
    holdoutSamples: tally.n,
    qMeans,
    rankSpread: days.length ? +(qMeans[4] - qMeans[0]).toFixed(2) : null,
    secNeutralSpread: days.length ? pctOf(mean(days.map((d) => d.sRel))) : null,
    ic: days.length ? +mean(days.map((d) => d.ic)).toFixed(3) : null,
    icT: roundTo(ic.t, 1),
    spreadT: roundTo(spread.t, 1),
    monthsPositive: spread.positive,
    monthsTotal: spread.months,
    yearsPositive: folds.filter((f) => f.spread > 0).length,
    yearsTotal: folds.length,
    calibration: {
      // expected return vs the average stock (%) = edgeSlope * (percentile - 0.5)
      edgeSlope: roundTo(edgeSlope * 100, 3) ?? 0,
      // P(beat the average stock) = hitBase + hitSlope * (percentile - 0.5).
      // hitBase sits a little under 50%: a few big winners lift the average, so
      // the typical stock trails it.
      hitBase: tally.n ? roundTo(tally.hits / tally.n, 4) : 0.5,
      hitSlope: roundTo(hitSlope, 4) ?? 0,
      // monotone decile curves the live predictions are read from
      retCurve,
      hitCurve,
      deciles: tally.dec.map((d) => ({
        ret: d.n ? pctOf(d.ret / d.n) : null,
        hit: d.n ? pctOf(d.hit / d.n, 1) : null,
      })),
    },
  };
}

function summariseVol(v, absZ, plain = null) {
  const corrOf = (p) => {
    if (!p || p.n <= 30) return null;
    const cov = p.sxy / p.n - (p.sx / p.n) * (p.sy / p.n);
    const vx = p.sxx / p.n - (p.sx / p.n) ** 2;
    const vy = p.syy / p.n - (p.sy / p.n) ** 2;
    return vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : null;
  };
  // how far off a forecast typically was, as a percentage of the realised figure
  const missOf = (p) => (p && p.n > 30 ? pctOf(Math.exp(p.absErr / p.n) - 1, 1) : null);
  const corr = corrOf(v);
  const sorted = (rows) => rows.map((x) => x.z).sort((a, b) => a - b);
  const az = sorted(absZ);
  const byTier = {};
  for (const tier of RISK_TIERS) {
    const z = sorted(absZ.filter((x) => x.tier === tier));
    byTier[tier] = z.length >= 100 ? { k68: roundTo(quantile(z, 0.68), 3), k80: roundTo(quantile(z, 0.8), 3) } : null;
  }
  return {
    // calm stocks overshoot their recent volatility and wild ones undershoot
    // it, so one multiplier for all would make the calm ones look too safe
    byTier,
    corr: roundTo(corr),
    r2: corr != null ? roundTo(corr * corr) : null,
    missPct: missOf(v),
    // the plain average of the 20- and 60-day volatility, on the same days
    plainCorr: roundTo(corrOf(plain)),
    plainMissPct: missOf(plain),
    // realised / predicted: >1 means the raw estimate under-forecasts
    scale: v.n ? roundTo(v.ratio / v.n, 3) : 1,
    // multiples of the raw horizon sigma that actually captured 68% / 80% of
    // realised 1-month moves (returns are fat-tailed, so not 1.00 / 1.28)
    k68: roundTo(quantile(az, 0.68), 3) ?? 1,
    k80: roundTo(quantile(az, 0.8), 3) ?? 1.2816,
    rawCover1Sigma: az.length ? pctOf(az.filter((x) => x <= 1).length / az.length, 1) : null,
  };
}

/**
 * How far a stock typically fell below its entry price at some point in the
 * following month — the experience of "I bought and it started falling".
 * Scales with predicted volatility, so it is stored as multiples of sigma.
 */
function summariseDips(d) {
  const ks = (rows) => {
    const z = rows.map((x) => x.z).sort((a, b) => a - b);
    return { kTypical: roundTo(quantile(z, 0.5), 3), kBad: roundTo(quantile(z, 0.8), 3) };
  };
  const all = ks(d.z);
  const byTier = {};
  for (const tier of RISK_TIERS) {
    const rows = d.z.filter((x) => x.tier === tier);
    byTier[tier] = rows.length >= 100 ? ks(rows) : null;
  }
  return {
    byTier,
    thresholdPct: DIP_THRESHOLD * 100,
    kTypical: all.kTypical, // the median worst dip, measured on daily lows
    kBad: all.kBad, // one month in five is worse than this
    // share of stock-months that dipped at least thresholdPct below entry …
    dippedPct: d.n ? pctOf(d.dipped / d.n, 0) : null,
    // … and of those, the share that still finished the month above entry
    recoveredPct: d.dipped ? pctOf(d.dippedUp / d.dipped, 0) : null,
  };
}

/**
 * "What if I had simply bought the top picks every month?" — the out-of-sample
 * days re-read as a strategy: hold the top BASKET_N equally weighted for one
 * horizon, then re-form. Costs are charged on the names replaced. Every one of
 * the HORIZON possible start days is run and the results pooled, so the answer
 * does not hinge on which day of the month the rebalance happens to fall.
 */
function summariseBasket(tally, market) {
  const days = tally.days;
  if (days.length < HORIZON * 12) return null;
  // deepest fall from a peak on daily closes, not just at each month's end
  const drawdown = (held) => {
    let v = 1, peak = 1, worst = 0;
    for (const { path, cost = 0 } of held) {
      const start = v * (1 - cost);
      for (const r of path) {
        v = start * (1 + r);
        if (v > peak) peak = v;
        worst = Math.min(worst, v / peak - 1);
      }
    }
    return worst;
  };
  // one run per start day, each month before costs and with the share of the
  // basket that was traded: what it comes to depends on what a trade costs
  const runs = [];
  const turn = [];
  const keepTurn = [];
  for (let ph = 0; ph < HORIZON; ph++) {
    const run = { top: [], replaced: [], paths: [], u: [], s: [], uPaths: [], sPaths: [], late: [], kept: [], bought: [], momentum: [], wild: [] };
    let prev = null;
    let kept = []; // what the patient basket holds
    for (let q = ph; q < days.length; q += HORIZON) {
      const d = days[q];
      let replaced = 1; // the first month buys the whole basket
      if (prev) {
        replaced = d.top.filter((x) => !prev.has(x)).length / d.top.length;
        turn.push(replaced);
      }
      prev = new Set(d.top);
      for (const k of ["momentum", "wild"]) {
        const now = d.simple[k];
        const was = q >= HORIZON ? days[q - HORIZON].simple[k].syms : null;
        run[k].push({ ret: now.ret, replaced: was ? now.syms.filter((x) => !was.includes(x)).length / now.syms.length : 1 });
      }
      // the same basket bought at the next close
      if (d.topRetLate != null) run.late.push({ ret: d.topRetLate, replaced, u: d.uniLate });
      // patient: what is still ranked high stays, the best of the rest fill the gaps
      const place = new Map(d.highSyms.map((sym, k) => [sym, k]));
      const next = kept.filter((sym) => place.has(sym));
      for (const sym of d.highSyms) {
        if (next.length >= d.top.length) break;
        if (!next.includes(sym)) next.push(sym);
      }
      const bought = next.filter((sym) => !kept.includes(sym)).length / next.length;
      if (kept.length) keepTurn.push(bought);
      kept = next;
      run.kept.push(mean(kept.map((sym) => d.highRet[place.get(sym)])));
      run.bought.push(bought);
      run.top.push(d.topRet);
      run.replaced.push(replaced);
      run.paths.push(d.topPath);
      run.u.push(d.uni);
      run.s.push(market.adj[d.t + HORIZON] / market.adj[d.t] - 1);
      run.uPaths.push({ path: d.uniPath });
      run.sPaths.push({ path: Array.from({ length: HORIZON }, (_, k) => market.adj[d.t + k + 1] / market.adj[d.t] - 1) });
    }
    runs.push(run);
  }
  const share = (a, f) => pctOf(a.filter(f).length / a.length, 0);
  const sd = (a) => {
    const m = mean(a);
    return Math.sqrt(a.reduce((x, v) => x + (v - m) ** 2, 0) / Math.max(1, a.length - 1));
  };
  const u = runs.flatMap((r) => r.u);
  const s = runs.flatMap((r) => r.s);
  /** Everything that depends on what a trade costs, a side, as a share of the amount traded. */
  const figures = (cost) => {
    const b = [], x = [], ts = [], dd = [];
    const late = { x: [], ts: [] };
    const keep = { x: [], ts: [] };
    for (const r of runs) {
      const net = r.top.map((ret, i) => ret - r.replaced[i] * 2 * cost);
      const over = net.map((ret, i) => ret - r.u[i]);
      b.push(...net);
      x.push(...over);
      dd.push(drawdown(r.paths.map((path, i) => ({ path, cost: r.replaced[i] * 2 * cost }))));
      const t = tStat(over);
      if (t != null) ts.push(t);
      const lateX = r.late.map((l) => l.ret - l.replaced * 2 * cost - l.u);
      const keepX = r.kept.map((ret, i) => ret - r.bought[i] * 2 * cost - r.u[i]);
      for (const [to, xs] of [[late, lateX], [keep, keepX]]) {
        to.x.push(...xs);
        const tx = tStat(xs);
        if (tx != null) to.ts.push(tx);
      }
    }
    const simple = (k) => pctOf(mean(runs.flatMap((r) => r[k].map((m, i) => m.ret - m.replaced * 2 * cost - r.u[i]))));
    return {
      costBps: Math.round(cost * 1e4),
      // the figure to go by: the same basket among companies that later failed or shrank as well
      strictPct: roundTo(STRICT_TEST.grossPct - 2 * STRICT_TEST.traded * cost * 100) + 0, // + 0: never "-0"
      // two lists that take no model, on the same stocks and days
      momentumPct: simple("momentum"),
      wildPct: simple("wild"),
      perSwing: roundTo(mean(b) / sd(b)), // return for each 1% its months swing
      avgPct: pctOf(mean(b)),
      excessPct: pctOf(mean(x)), // vs simply owning every stock equally
      excessT: roundTo(mean(ts), 1),
      beatUniversePct: share(x, (v) => v > 0),
      beatMarketPct: share(b.map((ret, i) => ret - s[i]), (v) => v > 0),
      lossMonthsPct: share(b, (v) => v < 0),
      volPct: pctOf(sd(b), 1),
      worstMonthPct: pctOf(Math.min(...b), 0),
      maxDrawdownPct: pctOf(mean(dd), 0),
      worstDrawdownPct: pctOf(Math.min(...dd), 0), // from the unluckiest start day
      // bought one day late, at the next close: does the advantage survive a real order?
      late: late.x.length ? { excessPct: pctOf(mean(late.x)), excessT: roundTo(mean(late.ts), 1) } : null,
      // a pick kept until it leaves the top `top`, instead of sold as soon as it leaves the top n
      keep: keep.x.length
        ? {
            top: BASKET_KEEP,
            excessPct: pctOf(mean(keep.x)),
            excessT: roundTo(mean(keep.ts), 1),
            beatUniversePct: share(keep.x, (v) => v > 0),
            turnoverPct: keepTurn.length ? pctOf(mean(keepTurn), 0) : null,
          }
        : null,
    };
  };
  const ddU = runs.map((r) => drawdown(r.uPaths));
  const ddS = runs.map((r) => drawdown(r.sPaths));
  // the cost a trade at which the advantage over the average stock is gone
  const traded = mean(runs.flatMap((r) => r.replaced));
  const gross = mean(runs.flatMap((r) => r.top.map((ret, i) => ret - r.u[i])));
  return {
    n: BASKET_N,
    months: runs[0].top.length, // non-overlapping months per start day
    ...figures(BASKET_COST),
    strict: { t: STRICT_TEST.t, years: STRICT_TEST.years, measured: STRICT_TEST.measured, breakEvenCostPct: roundTo(STRICT_TEST.grossPct / (2 * STRICT_TEST.traded)) },
    universePerSwing: roundTo(mean(u) / sd(u)),
    marketPerSwing: roundTo(mean(s) / sd(s)),
    universeAvgPct: pctOf(mean(u)),
    marketAvgPct: pctOf(mean(s)),
    universeLossMonthsPct: share(u, (v) => v < 0),
    universeVolPct: pctOf(sd(u), 1),
    universeWorstMonthPct: pctOf(Math.min(...u), 0),
    // one pick on its own
    pickLostPct: pctOf(mean(days.map((d) => d.topLost)), 0),
    pickLost10Pct: pctOf(mean(days.map((d) => d.topLost10)), 0),
    universeMaxDrawdownPct: pctOf(mean(ddU), 0),
    marketMaxDrawdownPct: pctOf(mean(ddS), 0),
    turnoverPct: turn.length ? pctOf(mean(turn), 0) : null,
    breakEvenCostPct: gross > 0 && traded > 0 ? pctOf(gross / (2 * traded)) : 0,
    // the same test at what a trade may cost a reader: the page shows the one they choose
    atCost: BASKET_OTHER_COSTS.map(figures),
  };
}

// ---------- market-risk gauge ----------

const REGIMES = ["calm", "normal", "stressed"];
const regimeName = (rank) => (rank == null ? null : rank < 1 / 3 ? "calm" : rank < 2 / 3 ? "normal" : "stressed");

/**
 * Per bar: the market's 1-month volatility and where it ranks within its own
 * trailing year (0 = calmest, 1 = most turbulent). Uses only past data.
 */
function regimeSeries(market) {
  const vol = stdSeries(market.ret, REGIME_VOL_BARS);
  const rank = new Array(vol.length).fill(null);
  for (let t = 0; t < vol.length; t++) {
    if (vol[t] == null) continue;
    let n = 0, below = 0;
    for (let j = Math.max(0, t - REGIME_LOOKBACK + 1); j <= t; j++) {
      if (vol[j] == null) continue;
      n++;
      if (vol[j] < vol[t]) below++;
    }
    if (n >= REGIME_LOOKBACK * 0.8) rank[t] = below / n;
  }
  return { vol, rank };
}

/** The gauge's reading on the latest bar. */
function marketRegime(market) {
  const { vol, rank } = regimeSeries(market);
  const k = vol.length - 1;
  return {
    state: regimeName(rank[k]),
    volRank: rank[k] == null ? null : Math.round(rank[k] * 100),
    volAnnPct: vol[k] == null ? null : roundTo(vol[k] * Math.sqrt(252) * 100, 1),
  };
}

/**
 * What the market actually did in the month after each reading, over all the
 * history available. Volatility clusters, so the gauge is informative about
 * how ROUGH the next month is; it says little about direction, and the stats
 * are reported so that is visible rather than assumed.
 */
function regimeStats(market) {
  const { rank } = regimeSeries(market);
  const a = market.adj;
  const by = Object.fromEntries(REGIMES.map((r) => [r, { fwd: [], dip: [] }]));
  let total = 0;
  for (let t = 0; t + HORIZON < a.length; t++) {
    const name = regimeName(rank[t]);
    if (!name) continue;
    let worst = 0;
    for (let j = 1; j <= HORIZON; j++) worst = Math.min(worst, lowAdj(market, t + j) / a[t] - 1);
    by[name].fwd.push(a[t + HORIZON] / a[t] - 1);
    by[name].dip.push(worst);
    total++;
  }
  if (!total) return null;
  const out = {};
  for (const r of REGIMES) {
    const f = by[r].fwd.slice().sort((x, y) => x - y);
    const d = by[r].dip.slice().sort((x, y) => x - y);
    out[r] = f.length
      ? {
          sharePct: pctOf(f.length / total, 0),
          avgPct: pctOf(mean(f), 1),
          upPct: pctOf(f.filter((x) => x > 0).length / f.length, 0),
          lowPct: pctOf(quantile(f, 0.1), 1), // 1 month in 10 was worse than this
          highPct: pctOf(quantile(f, 0.9), 1),
          medianDipPct: pctOf(quantile(d, 0.5), 1),
          dip5Pct: pctOf(d.filter((x) => x <= -0.05).length / d.length, 0), // fell 5%+ at some point
        }
      : null;
  }
  return out;
}

// ---------- live scoring ----------

/**
 * Score the latest cross-section with a fitted model.
 * Returns one entry per stock that has a complete row on the latest market
 * bar: the model percentile, the analyst percentile (when covered), and the
 * final percentile-space score that the walk-forward validated.
 */
function scoreLive(ctx, model, nowMs = Date.now()) {
  const t = ctx.T - 1;
  const cs = crossSection(ctx, t, nowMs);
  if (!cs) return [];
  const scores = cs.si.map((_, r) => dot(model.w, cs.Z[r]));
  const pm = rankNorm(scores);
  const b = cs.A ? model.analystBlend || 0 : 0;
  return cs.si.map((s, r) => {
    const z = cs.Z[r];
    const raw = cs.analystRaw ? cs.analystRaw[r] : null;
    const covered = raw && !(Number.isNaN(raw[0]) && Number.isNaN(raw[1]));
    return {
      member: ctx.members[s],
      bar: cs.bar[r],
      score: scores[r],
      modelPctl: pm[r] + 0.5,
      analystPctl: covered ? cs.A[r] + 0.5 : null,
      final: (1 - b) * pm[r] + b * (cs.A ? cs.A[r] : 0),
      contrib: model.features.map((f, j) => ({
        key: f.key,
        label: z[j] >= 0 ? f.hi : f.lo,
        c: model.w[j] * z[j],
      })),
      analystRaw: raw,
    };
  });
}

module.exports = {
  fitAsync,
  HORIZON,
  MIN_BARS,
  TECH_FEATURES,
  ANALYST_BLEND,
  RIDGE_LAMBDA,
  // indicators
  smaSeries, stdSeries, emaSeries, rsiSeries, pctSeries, macdHistSeries, maxSeries, logReturns,
  // numerics
  rankNorm, spearman, solve, tStat, quantile, isotonic, interpDeciles,
  // pipeline
  prepMarket, featureSeries, gradeScore, prepEvents, analystSnapshot,
  prepare, prepareLazy, crossSection, fit, scoreLive, sessionOpenMs, predictVols,
  marketRegime, regimeStats, riskTierer, monthlyStats,
  BASKET_N,
  BASKET_KEEP,
  BASKET_COST,
  BASKET_OTHER_COSTS,
  STRICT_TEST,
  RANKING_ID,
  VOL_WINDOWS,
};
