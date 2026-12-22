/**
 * US Stock Weekly Picks — zero-dependency Node server.
 *
 * Serves the React app from ./dist and exposes:
 *   GET /api/screen  -> the ranked universe with, per stock, a validated
 *                       relative-strength percentile, a calibrated 1-month
 *                       prediction (expected return vs the average stock,
 *                       odds of beating it, 80% price range), a risk tier and
 *                       the real-world facts behind it.
 *   GET /api/health  -> liveness + data freshness.
 *
 * HOW A REFRESH WORKS
 *
 *   Full refresh (first run, then every ~12h): 10 years of daily bars for the
 *   whole universe + SPY, and the dated analyst rating / price-target history.
 *
 *   Retrain (whenever a new trading day has completed): engine.fit() builds
 *   the cross-sectional panel, runs the purged walk-forward validation and
 *   solves the live model — a couple of seconds of CPU, closed form.
 *
 *   Light refresh (every 5 minutes otherwise): only the last five bars per
 *   symbol are fetched and merged, the latest cross-section is re-scored with
 *   the already-trained model, and the live info layer (cached ~30 min) is
 *   re-applied. While the market is open the last bar is the live price.
 *
 * THREE LAYERS OF A RANK
 *
 *   1. model        ridge on rank-normalised technical features (validated)
 *   2. + analyst    point-in-time price-target upside / consensus, blended in
 *                   only if the blend ranked at least as well in the same
 *                   walk-forward test (so this layer is validated too)
 *   3. + live tilt  EPS-estimate revisions (no free history to test) and news
 *                   tone from established newsrooms (back-tested in news.js:
 *                   weak, inconclusive). Small weight, scored forward by the
 *                   live track record.
 *
 * Company financials come from SEC filings (edgar.js). They are shown, not
 * ranked on: point-in-time value, quality and growth ratios were put through
 * the same walk-forward test and did not improve the ranking.
 *
 * See engine.js for the model and the evidence behind it.
 */

// local settings (the SEC contact address) live in an untracked .env file
try {
  process.loadEnvFile?.(require("path").join(__dirname, ".env"));
} catch {
  /* no .env — settings come from the host's environment */
}

const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { WATCHLIST, SECTOR_BY_SYMBOL, SHARIAH_BY_SYMBOL } = require("./universe.js");
const E = require("./engine.js");
const Y = require("./yahoo.js");
const track = require("./track.js");
const sources = require("./sources.js");
const news = require("./news.js");
const edgar = require("./edgar.js");

const PORT = process.env.PORT || 3000;
const CACHE_TTL_MS = 5 * 60 * 1000; // light refresh cadence
const STALE_WAIT_MS = 4000; // how long a request waits for a refresh before being served the last good payload
const FULL_REFRESH_MS = 12 * 60 * 60 * 1000; // re-download full history
const HISTORY_RANGE = "10y";
const LIVE_TAIL_BARS = 420; // bars needed to rebuild every feature for "today"
const TIER_QUANTILE = 0.2; // top/bottom fifth by final score become leans
const LIVE_TILT = 0.15; // most the live layer (EPS revisions + news tone) can weigh in the final rank
const NEWS_TONE_CUT = 0.15; // |tone| beyond this counts as positive / negative news
const HORIZON = E.HORIZON;

let data = null; // { at, series: {SYM: bars}, analyst: {fetchedAt, bySymbol}, failed: [] }
let trained = null; // { key, model, validation, at, analystCovered }
let cache = { at: 0, payload: null };
let inflight = null;
let lastError = null;

// ---------- data ----------

async function fullRefresh() {
  const symbols = ["SPY", ...WATCHLIST];
  const [raw, analyst] = await Promise.all([
    Y.mapWithConcurrency(symbols, 6, (s) => Y.fetchHistory(s, HISTORY_RANGE)),
    sources.getAnalystHistory(WATCHLIST),
  ]);
  const series = {};
  const failed = [];
  for (const r of raw) {
    if (r.error) failed.push(r.symbol);
    else series[r.symbol] = r;
  }
  if (!series.SPY) throw new Error("could not load market index (SPY)");
  data = { at: Date.now(), series, analyst, failed };
  trained = null; // adjusted prices may have been restated -> always retrain
}

/**
 * Merge the latest few bars into a cached series. Returns false when the
 * fresh bars disagree with the cached ones on an already-completed day (a
 * split or restatement happened) — the caller then re-downloads everything.
 */
function mergeRecent(s, r) {
  for (let j = 0; j < r.dates.length; j++) {
    const d = r.dates[j];
    const n = s.dates.length;
    if (d > s.dates[n - 1]) {
      const f = s.adj[n - 1] / s.closes[n - 1]; // carry the dividend factor forward
      s.dates.push(d);
      s.closes.push(r.closes[j]);
      s.adj.push(r.closes[j] * f);
      s.volumes.push(r.volumes[j]);
      continue;
    }
    let i = -1;
    for (let q = n - 1; q >= Math.max(0, n - 8); q--) {
      if (s.dates[q] === d) { i = q; break; }
    }
    if (i < 0) continue;
    if (i < n - 1 && Math.abs(r.closes[j] / s.closes[i] - 1) > 0.2) return false;
    const f = s.adj[i] / s.closes[i];
    s.closes[i] = r.closes[j];
    s.adj[i] = r.closes[j] * f;
    s.volumes[i] = r.volumes[j];
  }
  s.quote = r.quote;
  if (r.name) s.name = r.name;
  return true;
}

async function lightRefresh() {
  const symbols = Object.keys(data.series);
  const raw = await Y.mapWithConcurrency(symbols, 8, (s) => Y.fetchHistory(s, "5d"));
  let consistent = true;
  const stale = [];
  for (const r of raw) {
    if (r.error) stale.push(r.symbol);
    else if (!mergeRecent(data.series[r.symbol], r)) consistent = false;
  }
  if (stale.includes("SPY")) throw new Error("could not refresh market index (SPY)");
  return consistent;
}

/** Regular-session state from the index quote. */
function sessionInfo(spy, nowSec = Date.now() / 1000) {
  const q = spy.quote || {};
  const n = spy.dates.length;
  const last = spy.dates[n - 1];
  const open = q.sessionStart != null && nowSec >= q.sessionStart && nowSec < q.sessionEnd;
  // the last bar is still trading only if it belongs to the session that is open now
  const liveBar = open && last === Y.isoDay(q.sessionStart);
  const pre = q.sessionStart != null && nowSec < q.sessionStart && q.sessionStart - nowSec < 6 * 3600;
  return {
    state: open ? "open" : pre ? "pre" : "closed",
    liveBar,
    asOf: last,
    completedThrough: liveBar && n > 1 ? spy.dates[n - 2] : last,
    quoteTime: q.time ? new Date(q.time * 1000).toISOString() : null,
  };
}

function train(key) {
  const stocks = WATCHLIST.map((s) => data.series[s]).filter(Boolean);
  const market = E.prepMarket(data.series.SPY);
  const ctx = E.prepare(stocks, market, data.analyst.bySymbol, SECTOR_BY_SYMBOL);
  const { model, validation } = E.fit(ctx);
  trained = {
    key,
    model,
    validation,
    at: Date.now(),
    hasAnalyst: ctx.hasAnalyst,
    analystCovered: ctx.analystCovered,
  };
}

// ---------- live read ----------

const tail = (s) => ({
  ...s,
  dates: s.dates.slice(-LIVE_TAIL_BARS),
  closes: s.closes.slice(-LIVE_TAIL_BARS),
  adj: s.adj.slice(-LIVE_TAIL_BARS),
  volumes: s.volumes.slice(-LIVE_TAIL_BARS),
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fin = (v, d = 2) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(d));

/** Tie-aware percentile rank (0-100) for [{sym, v}] pairs. */
function pctileBySym(pairs) {
  const sorted = [...pairs].sort((a, b) => a.v - b.v);
  const out = new Map();
  const n = sorted.length;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && sorted[j + 1].v === sorted[i].v) j++;
    const pct = n > 1 ? ((i + j) / 2 / (n - 1)) * 100 : 50;
    for (let k = i; k <= j; k++) out.set(sorted[k].sym, pct);
    i = j + 1;
  }
  return out;
}

/**
 * Attach the live snapshot to each stock and compute its live tilt:
 *   externalScore  0-100 cross-sectional percentile from EPS-estimate
 *                  revisions (breadth + size) and news tone. When the
 *                  validated ranking could not use analyst history (a host
 *                  blocked from it), live target upside and consensus join in.
 *   tiltWeight     LIVE_TILT scaled by how much of that information exists
 *                  for the stock, so a stock with only news is nudged less
 *                  than one with news and estimate revisions.
 */
function attachFreshInfo(analyzed, fresh, analystValidated) {
  const info = (fresh && fresh.bySymbol) || {};
  const now = Date.now();
  for (const s of analyzed) {
    const f = info[s.symbol] || {};
    s.analyst = f.analyst ? { ...f.analyst } : null;
    s.estimates = f.estimates || null;
    s.surprise = f.surprise || null;
    s.stats = f.stats || null;
    s.news = f.news || null;
    s.earningsDate = f.earningsDate || null;
    const d = f.earningsDate ? Math.round((new Date(f.earningsDate) - now) / 86400000) : null;
    s.earningsInDays = d == null || d < 0 ? null : d + 0; // null when stale; -0 -> 0
  }
  const comp = (w, pick) => ({
    w,
    map: pctileBySym(
      analyzed.map((s) => ({ sym: s.symbol, v: pick(s) })).filter((p) => p.v != null)
    ),
  });
  const comps = [
    comp(0.35, (s) => s.estimates?.breadth), // share of EPS revisions that were upward
    comp(0.3, (s) => s.estimates?.chg30Pct), // size of the 30-day EPS estimate change
    comp(0.35, (s) => s.news?.sentiment),
    // The latest earnings surprise is shown but no longer tilts the rank: on
    // ~40,000 dated EPS surprises it did not predict the following month here.
  ];
  if (!analystValidated) {
    comps.push(
      comp(0.3, (s) =>
        s.analyst?.targetUpsidePct != null ? clamp(s.analyst.targetUpsidePct, -50, 50) : null
      ),
      comp(0.2, (s) => (s.analyst?.recMean != null ? -s.analyst.recMean : null))
    );
  }
  const wAll = comps.reduce((a, c) => a + c.w, 0);
  for (const s of analyzed) {
    let acc = 0;
    let wsum = 0;
    for (const c of comps) {
      const v = c.map.get(s.symbol);
      if (v == null) continue;
      acc += c.w * v;
      wsum += c.w;
    }
    s.externalScore = wsum > 0 ? Math.round(acc / wsum) : null;
    s.tiltWeight = wsum > 0 ? +(LIVE_TILT * (wsum / wAll)).toFixed(3) : 0;
  }
}

/**
 * The week's company news rolled up: which sectors it has been unkind or kind
 * to, plus the market-wide headlines. A sector-wide shock (a tariff, an export
 * rule) shows up here as many companies turning negative at once.
 */
function buildNewsPulse(analyzed, fresh) {
  const by = {};
  for (const s of analyzed) {
    const v = s.news?.sentiment;
    if (v == null) continue;
    const g = (by[s.sector] = by[s.sector] || { sector: s.sector, n: 0, sum: 0, pos: 0, neg: 0, events: {} });
    g.n++;
    g.sum += v;
    if (v > NEWS_TONE_CUT) g.pos++;
    else if (v < -NEWS_TONE_CUT) g.neg++;
    for (const [e, c] of Object.entries(s.news.events || {})) g.events[e] = (g.events[e] || 0) + c;
  }
  const sectors = Object.values(by)
    .filter((g) => g.n >= 3)
    .map((g) => {
      const top = Object.entries(g.events).sort((a, b) => b[1] - a[1])[0];
      return {
        sector: g.sector,
        tone: fin(g.sum / g.n),
        pos: g.pos,
        neg: g.neg,
        n: g.n,
        topEvent: top && top[1] >= 3 ? top[0] : null,
      };
    })
    .sort((a, b) => a.tone - b.tone);
  return {
    market: fresh.marketNews || null,
    sectors,
    publishers: news.PUBLISHERS.map((p) => p.name),
    via: fresh.newsVia || {},
    study: news.NEWS_STUDY,
  };
}

/**
 * Attach each company's SEC-filing facts; returns how many have them. Where no
 * confirmed results date is known, one is estimated from last year's.
 */
function attachFilings(analyzed, fund) {
  let covered = 0;
  const now = Date.now();
  for (const s of analyzed) {
    s.filings = edgar.describe(fund.bySymbol[s.symbol], s.price, data.series[s.symbol]?.splits, { symbol: s.symbol, now });
    const est = fund.bySymbol[s.symbol]?.nextResults;
    if (s.earningsInDays == null && est) {
      const d = Math.ceil((Date.parse(est + "T00:00:00Z") - now) / 86400000);
      if (d >= 0) {
        s.earningsDate = est;
        s.earningsInDays = d + 0;
        s.earningsEstimated = true;
      }
    }
    if (s.filings) covered++;
  }
  return covered;
}

function recentActions(symbol, max = 4) {
  const evs = data.analyst?.bySymbol?.[symbol];
  if (!evs || !evs.length) return [];
  const since = Date.now() - 120 * 86400000;
  const out = [];
  for (let i = evs.length - 1; i >= 0 && out.length < max; i--) {
    const e = evs[i];
    if (e.ts < since) break;
    out.push({
      date: new Date(e.ts).toISOString().slice(0, 10),
      firm: e.firm,
      action: e.action,
      grade: e.grade,
      pt: e.pt,
      prior: e.prior,
    });
  }
  return out;
}

function buildSummary(stocks) {
  const buys = stocks.filter((s) => s.verdict === "BUY").length;
  const sells = stocks.filter((s) => s.verdict === "SELL").length;
  const avg = (pick) =>
    stocks.length ? +(stocks.reduce((a, s) => a + (pick(s) || 0), 0) / stocks.length).toFixed(1) : null;
  return {
    topRanked: buys,
    bottomRanked: sells,
    neutrals: stocks.length - buys - sells,
    avgExpectedRange: avg((s) => s.expectedRangePct),
    avgWeekMove: avg((s) => s.chg5d) ?? 0,
  };
}

/** Realised horizon return of a symbol from a past date's close (null until matured). */
function forwardReturnFn(liveBar) {
  return (sym, date) => {
    const s = data.series[sym];
    if (!s) return null;
    const n = liveBar ? s.dates.length - 1 : s.dates.length; // completed bars only
    for (let i = n - 1 - HORIZON; i >= 0; i--) {
      if (s.dates[i] === date) return s.adj[i + HORIZON] / s.adj[i] - 1;
      if (s.dates[i] < date) return null;
    }
    return null;
  };
}

// ---------- screen ----------

async function runScreen() {
  // 1) data: full download when cold/old, otherwise merge the latest bars
  let didFull = false;
  if (!data || Date.now() - data.at > FULL_REFRESH_MS) {
    await fullRefresh();
    didFull = true;
  } else if (!(await lightRefresh())) {
    await fullRefresh(); // a split/restatement was detected
    didFull = true;
  }
  const spy = data.series.SPY;
  const sess = sessionInfo(spy);

  // 2) model: retrain when a new trading day has completed
  if (!trained || trained.key !== sess.completedThrough) train(sess.completedThrough);
  const { model, validation } = trained;

  // 3) live cross-section from the tail of every series
  const stocks = WATCHLIST.map((s) => data.series[s]).filter(Boolean);
  const names = Object.fromEntries(stocks.map((s) => [s.symbol, s.name]));
  const freshPromise = sources.getFreshInfo(WATCHLIST, names);
  const market = E.prepMarket(tail(spy));
  const ctx = E.prepare(stocks.map(tail), market, data.analyst.bySymbol, SECTOR_BY_SYMBOL, {
    liveBar: sess.liveBar,
  });
  const live = E.scoreLive(ctx, model, Date.now());
  if (!live.length) throw new Error("no stocks could be scored on the latest bar");

  const cal = validation.calibration;
  const vol = validation.vol;
  const dip = validation.dip || {};
  const sqrtH = Math.sqrt(HORIZON);
  const sigmaOf = (e) => 0.5 * (e.member.vol20[e.bar] + e.member.vol60[e.bar]) * sqrtH;
  const sigmas = live.map(sigmaOf).sort((a, b) => a - b);
  const q = (p) => sigmas[Math.floor(p * (sigmas.length - 1))];
  const riskBands = { low: q(1 / 3), high: q(2 / 3) };

  live.sort((a, b) => b.final - a.final);
  const N = live.length;
  const analyzed = live.map((e, idx) => {
    const { member: m, bar: i } = e;
    const s = m.stock;
    const c = s.closes;
    const price = c[i];
    const sigma = sigmaOf(e); // raw 1-month sigma (log-return units)
    const validatedPct = N > 1 ? +(((N - 1 - idx) / (N - 1)) * 100).toFixed(1) : 50;
    const edge = E.interpDeciles(cal.retCurve, validatedPct);
    const pBeat = E.interpDeciles(cal.hitCurve, validatedPct);
    const contrib = [...e.contrib].sort((a, b) => b.c - a.c);
    const scale = contrib.reduce((a, f) => a + Math.abs(f.c), 0) || 1;
    const pick = (arr, effect) =>
      arr.filter((f) => (effect > 0 ? f.c > 0 : f.c < 0)).slice(0, 3).map((f) => ({
        text: f.label,
        effect,
        share: +((Math.abs(f.c) / scale) * 100).toFixed(0),
      }));
    const raw = e.analystRaw;
    return {
      symbol: s.symbol,
      name: s.name,
      sector: m.sector,
      shariah: !!SHARIAH_BY_SYMBOL[s.symbol],
      price: +price.toFixed(2),
      chg1d: i >= 1 ? fin((c[i] / c[i - 1] - 1) * 100) : null,
      chg5d: fin(m.mom5[i]),
      chg20d: fin(m.mom20[i]),
      rsi: fin(m.rsi14[i], 1),
      fiftyTwoWeekHigh: s.quote?.fiftyTwoWeekHigh ?? null,
      fiftyTwoWeekLow: s.quote?.fiftyTwoWeekLow ?? null,
      // --- ranking layers (percentiles, 0-100) ---
      modelPct: Math.round(e.modelPctl * 100),
      analystPct: e.analystPctl != null ? Math.round(e.analystPctl * 100) : null,
      validatedPct,
      // --- the prediction, calibrated on walk-forward results ---
      prediction: {
        // expected 1-month return relative to the average stock in the universe
        // (what stocks at this rank went on to do in the walk-forward test)
        edgePct: fin(edge),
        // chance of beating the average stock over the month
        pBeat: fin(pBeat, 1),
        // price band that held ~80% of the time in the walk-forward test
        low80: +(price * Math.exp(-vol.k80 * sigma)).toFixed(2),
        high80: +(price * Math.exp(vol.k80 * sigma)).toFixed(2),
        // how far below the purchase price it typically trades at some point
        // in the month (median), and the 1-in-5 bad case
        dipTypicalPct: dip.kTypical != null ? -+(dip.kTypical * sigma * 100).toFixed(1) : null,
        dipBadPct: dip.kBad != null ? -+(dip.kBad * sigma * 100).toFixed(1) : null,
      },
      expectedRangePct: +(vol.k68 * sigma * 100).toFixed(1), // typical (68%) 1-month move
      riskTier: sigma <= riskBands.low ? "Low" : sigma >= riskBands.high ? "High" : "Medium",
      factors: [...pick(contrib, 1), ...pick([...contrib].reverse(), -1)],
      analystPit:
        raw && !(Number.isNaN(raw[0]) && Number.isNaN(raw[1]))
          ? {
              consensus: fin(raw[0]), // -1 (sell) … +1 (buy), mean of each firm's latest rating
              upsidePct: Number.isNaN(raw[1]) ? null : fin(raw[1] * 100, 1),
              netUpgrades90: Number.isNaN(raw[3]) ? null : fin(raw[3]),
              targetChg90Pct: Number.isNaN(raw[5]) ? null : fin((Math.exp(raw[5]) - 1) * 100, 1),
            }
          : null,
      analystActions: recentActions(s.symbol),
      spark: c.slice(-60).map((v) => +v.toFixed(2)),
    };
  });

  // 4) live tilt -> final composite, rank and leans
  const analystValidated = model.analystBlend > 0;
  const freshInfo = await freshPromise;
  attachFreshInfo(analyzed, freshInfo, analystValidated);
  for (const s of analyzed) {
    s.compositeScore =
      s.externalScore == null
        ? s.validatedPct
        : +((1 - s.tiltWeight) * s.validatedPct + s.tiltWeight * s.externalScore).toFixed(1);
  }
  analyzed.sort((a, b) => b.compositeScore - a.compositeScore);
  const fund = await edgar.getFundamentals(WATCHLIST);
  const fundCovered = attachFilings(analyzed, fund);
  const topCut = Math.max(1, Math.round(N * TIER_QUANTILE));
  analyzed.forEach((s, idx) => {
    s.rank = idx + 1;
    s.rankTotal = N;
    s.rankPct = N > 1 ? Math.round(((N - 1 - idx) / (N - 1)) * 100) : 50;
    s.verdict = idx < topCut ? "BUY" : idx >= N - topCut ? "SELL" : "HOLD";
  });

  // 5) forward track record: snapshot today's ranking, score matured ones
  track.record(sess.asOf, analyzed);
  const trackRecord = track.summary(forwardReturnFn(sess.liveBar));
  // Render wipes the disk on every restart unless one is attached (DATA_DIR)
  trackRecord.temporary = !!process.env.RENDER && !process.env.DATA_DIR;

  const scored = new Set(analyzed.map((s) => s.symbol));
  const k = market.adj.length - 1;
  const spyAbove200 = market.sma200[k] != null && market.adj[k] > market.sma200[k];

  return {
    generatedAt: new Date().toISOString(),
    asOf: sess.asOf,
    quoteTime: sess.quoteTime,
    marketState: sess.state,
    liveBar: sess.liveBar,
    scanned: N,
    universe: WATCHLIST.length,
    failed: WATCHLIST.filter((s) => !scored.has(s)),
    refresh: didFull ? "full" : "light",
    horizonDays: HORIZON,
    horizonLabel: "~1 month (21 trading days)",
    model: {
      ...validation,
      features: model.features.length,
      trainedRows: model.trainedRows,
      trainedFrom: model.trainedFrom,
      trainedThrough: model.trainedThrough,
      trainedAt: new Date(trained.at).toISOString(),
      analystHistory: {
        available: trained.hasAnalyst,
        covered: trained.analystCovered,
        fetchedAt: data.analyst.fetchedAt ? new Date(data.analyst.fetchedAt).toISOString() : null,
      },
    },
    freshInfo: {
      fetchedAt: freshInfo.fetchedAt,
      mode: freshInfo.mode,
      coverage: freshInfo.coverage,
      newsFailed: freshInfo.newsFailed || 0,
      blendWeight: LIVE_TILT,
      usesLiveAnalyst: !analystValidated,
    },
    market: {
      // how rough the coming month is likely to be, read from market volatility
      risk: (() => {
        const now = E.marketRegime(market);
        return { ...now, history: validation.regime || null };
      })(),
      regime: spyAbove200 ? "risk-on" : "risk-off",
      spyAbove200,
      spyChg20d: fin(market.mom20[k], 1),
    },
    news: buildNewsPulse(analyzed, freshInfo),
    filings: {
      source: "SEC EDGAR",
      enabled: fund.enabled,
      covered: fundCovered,
      fetchedAt: fund.fetchedAt ? new Date(fund.fetchedAt).toISOString() : null,
      loading: fund.refreshing && !fundCovered,
      study: edgar.FUND_STUDY,
    },
    summary: buildSummary(analyzed),
    trackRecord,
    stocks: analyzed,
  };
}

function refresh() {
  if (!inflight) {
    inflight = runScreen()
      .then((payload) => {
        cache = { at: Date.now(), payload, fundStamp: payload.filings.fetchedAt ? Date.parse(payload.filings.fetchedAt) : 0 };
        lastError = null;
        return payload;
      })
      .catch((e) => {
        lastError = e;
        throw e;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/**
 * Stale-while-revalidate: a fresh payload is returned as-is; an old one
 * triggers a refresh, and the request waits briefly for it. If the refresh is
 * slow (retraining, full re-download) or fails, the last good payload is
 * served, flagged stale, instead of an error or a long hang.
 */
async function getScreen() {
  // filing data arrives in the background; rebuild as soon as a new batch lands
  const filingsCurrent = cache.fundStamp === edgar.stamp();
  if (cache.payload && filingsCurrent && Date.now() - cache.at < CACHE_TTL_MS) return cache.payload;
  const p = refresh();
  if (!cache.payload) return p;
  const quick = await Promise.race([p.catch(() => null), Y.sleep(STALE_WAIT_MS).then(() => null)]);
  return quick || { ...cache.payload, stale: true, staleReason: lastError ? lastError.message : "refreshing" };
}

// ---------- HTTP server ----------

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

const STATIC_DIR = path.join(__dirname, "dist");

function sendJson(req, res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  };
  if (body.length > 1024 && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
    zlib.gzip(body, (err, zipped) => {
      if (err) {
        res.writeHead(status, headers);
        res.end(body);
        return;
      }
      res.writeHead(status, { ...headers, "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
      res.end(zipped);
    });
    return;
  }
  res.writeHead(status, headers);
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/api/screen") {
    try {
      sendJson(req, res, 200, await getScreen());
    } catch (e) {
      sendJson(req, res, 502, { error: e.message });
    }
    return;
  }

  if (url.pathname === "/api/health") {
    sendJson(req, res, 200, {
      ok: true,
      hasData: !!cache.payload,
      asOf: cache.payload?.asOf || null,
      generatedAt: cache.payload?.generatedAt || null,
      refreshing: !!inflight,
      lastError: lastError ? lastError.message : null,
      filings: cache.payload?.filings
        ? { enabled: cache.payload.filings.enabled, covered: cache.payload.filings.covered }
        : null,
    });
    return;
  }

  let filePath = url.pathname === "/" ? "/index.html" : url.pathname;
  filePath = path.normalize(filePath).replace(/^(\.\.[\/\\])+/, "");
  const full = path.join(STATIC_DIR, filePath);
  if (!full.startsWith(STATIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(full, (err, body) => {
    if (err) {
      fs.readFile(path.join(STATIC_DIR, "index.html"), (err2, html) => {
        if (err2) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("Not found — run `npm run build` first");
          return;
        }
        res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-cache" });
        res.end(html);
      });
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(full)] || "application/octet-stream",
      // Vite fingerprints everything under /assets, so it can be cached forever
      "Cache-Control": filePath.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    });
    res.end(body);
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`US Stock Weekly Picks running at http://localhost:${PORT}`);
    // warm the cache so the first visitor doesn't wait for the full download
    refresh().catch((e) => console.error("initial scan failed:", e.message));
  });
}

module.exports = { runScreen, getScreen, mergeRecent, sessionInfo, pctileBySym, WATCHLIST };
