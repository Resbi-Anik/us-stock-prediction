/**
 * Stock Radar — zero-dependency Node server.
 *
 * Serves the React app from ./dist and exposes:
 *   GET /api/screen  -> the ranked universe with, per stock, a validated
 *                       relative-strength percentile, a calibrated 1-month
 *                       prediction (expected return vs the average stock,
 *                       odds of beating it, 80% price range), a risk tier and
 *                       the real-world facts behind it.
 *   GET /api/health  -> liveness + data freshness.
 *   /api/auth/*      -> sign-up, sign-in (password or Google), sign-out.
 *   /api/holdings    -> the stocks someone marked as bought (holdings.js).
 *   /api/follow      -> the stocks someone follows (follow.js).
 *   /api/alerts      -> email alerts about them, on or off (alerts.js).
 *   /api/push        -> notifications on this browser, on or off (push.js).
 *   /api/price-alerts -> prices someone waits for (price-alerts.js).
 *   /api/practice    -> the same lists with pretend money (practice.js).
 *   GET /api/gains   -> what someone's stocks made, day by day (gains.js).
 *   GET /api/calls   -> every past buy and sell, with its result (past-calls.js).
 *   GET /api/insiders -> a company's insiders buying and selling (insiders.js).
 *   GET /api/history -> one stock's daily closes, for its chart.
 *
 * The ranking and the prices are served only to someone who is signed in (auth.js).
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
 *   3. + live tilt  EPS-estimate revisions (no free history to test). Small
 *                   weight, scored forward by the live track record. News tone
 *                   is shown, not ranked on: back-tested in news.js, it did
 *                   not predict the next month.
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

const crypto = require("crypto");
const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { WATCHLIST, SP500, LEFT, SECTOR_BY_SYMBOL, SHARIAH_BY_SYMBOL, FIELDS_BY_SYMBOL } = require("./universe.js");
const LOADED = [...WATCHLIST, ...LEFT]; // every stock whose prices are kept
const TESTED = new Set(SP500); // what the model learns from and is tested on
const E = require("./engine.js");
const Y = require("./yahoo.js");
const backup = require("./cnbc.js");
const store = require("./store.js");
const track = require("./track.js");
const sources = require("./sources.js");
const { attach: attachCopy, fromEnv: relayFromEnv } = require("./relay.js");
const { fromEnv: lastScanFromEnv } = require("./last-scan.js");
const { fromEnv: runsFromEnv, placeOf } = require("./runs.js");
const news = require("./news.js");
const edgar = require("./edgar.js");
const mail = require("./mail.js").fromEnv();
const auth = require("./auth.js").fromEnv(store, process.env, mail);
const holdings = require("./holdings.js");
const held = holdings.fromEnv(store);
const following = require("./follow.js");
const followed = following.fromEnv(store);
const alerts = require("./alerts.js");
const alerted = alerts.fromEnv(store);
const pushing = require("./push.js");
const devices = pushing.fromEnv(store);
const priceAlerts = require("./price-alerts.js");
const awaited = priceAlerts.fromEnv(store);
const practice = require("./practice.js");
const { gainsOver } = require("./gains.js");
const { pastCalls } = require("./past-calls.js");
const insiders = require("./insiders.js").createInsiders();
auth.beforeRemoval(async (userId) => {
  await alerted.remove(userId);
  await devices.put(userId, []);
  await awaited.clear(userId);
  await followed.put(userId, []);
  await held.put(practice.bookOf(userId), practice.EMPTY);
  await held.put(userId, { holdings: [], sold: [] });
});
// a device whose session was ended must not go on being told about someone's stocks
auth.whenSessionsEnd((userId) => inTurn(userId, () => devices.silence(userId)));
const { fromHigh, portfolioRisk, marketFalls, stressReader } = require("./risk.js");

const PORT = process.env.PORT || 3000;
// for links in emails: never from a request, whose sender could name another site
const APP_URL = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/+$/, "");
const CACHE_TTL_MS = 5 * 60 * 1000; // light refresh cadence
const STALE_WAIT_MS = 4000; // how long a request waits for a refresh before being served the last good payload
const OWN_SCAN_MS = 30 * 60 * 1000; // during trading hours, scanned this often with nobody looking
const EARLY_SCAN_MS = 5 * 60 * 1000; // a scan just after the bell is made again this much later at the earliest
const FULL_REFRESH_MS = 12 * 60 * 60 * 1000; // re-download full history
const FULL_RETRY_MS = 30 * 60 * 1000; // ...sooner when most of it failed
const RATINGS_USABLE_MS = 3 * 24 * 60 * 60 * 1000;
const HISTORY_RANGE = "10y";
const LIVE_TAIL_BARS = 420; // bars needed to rebuild every feature for "today"
const TIER_QUANTILE = 0.2; // top/bottom fifth by final score become leans
const LIVE_TILT = 0.15; // most the live layer (EPS-estimate revisions) can weigh in the final rank
const NEWS_TONE_CUT = 0.15; // |tone| beyond this counts as positive / negative news
const RESTATED = 0.01; // a completed close that moved more than this was restated
const SPLIT = 0.2; // moved this much: a split, not comparable at all
const RESTATED_RETRY_MS = 60 * 60 * 1000; // at most one re-download of a stock an hour for that
const MIN_COVERAGE = 0.8; // below this share of the universe a ranking would mislead
const PRICE_STALE_MS = 15 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 60 * 1000;
const FRESH_WAIT_MS = 5000; // news and ratings are extras: prices never wait longer for them
const RATINGS_WAIT_MS = 10 * 1000; // with Yahoo down, how long a first scan waits for them
const YAHOO_PAUSE_MS = 2 * 60 * 1000; // after a failure, how long Yahoo is not asked again
const YAHOO_GIVE_UP = 8; // failures in a row that mean Yahoo stopped answering
const SAVED_FILE = "prices.json"; // last full Yahoo history, for a start while Yahoo is down
const SAVED_USABLE_MS = 30 * 24 * 60 * 60 * 1000;
const HORIZON = E.HORIZON;

// noDividends: the whole history came from the backup source, which has none
let data = null; // { at, series: {SYM: bars}, analyst: {fetchedAt, bySymbol}, noDividends }
let trained = null; // { key, model, validation, at, analystCovered }
let cache = { at: 0, payload: null };
let inflight = null;
let sigmaBySymbol = new Map(); // each stock's forecast volatility for a month, from the latest scan
let lastError = null;
let lastErrorAt = 0;

// ---------- data ----------

const repairedAt = {}; // when a stock's full history was last downloaded to settle a restatement

let yahooDownAt = 0;

/** The index from Yahoo, or null: one quick try that tells whether Yahoo answers at all. */
async function askYahoo(range) {
  if (Date.now() - yahooDownAt < YAHOO_PAUSE_MS) return null;
  const quick = async (url) => {
    const get = () => Y.httpGet(url, { timeout: 8000 });
    let res = await get().catch(() => null);
    if (res?.status !== 200) {
      await Y.sleep(800);
      url = url.replace("//query1.", "//query2.");
      res = await get();
    }
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    return JSON.parse(res.body);
  };
  const spy = await Y.fetchHistory("SPY", range, quick).catch(() => null);
  yahooDownAt = spy ? 0 : Date.now();
  return spy;
}

/** Many stocks from Yahoo; gives up on the rest once it has clearly stopped answering. */
function manyFromYahoo(symbols, range, limit, adopt) {
  let inARow = 0;
  return Y.mapWithConcurrency(symbols, limit, async (s) => {
    if (inARow >= YAHOO_GIVE_UP) throw new Error("Yahoo stopped answering");
    try {
      const h = await Y.fetchHistory(s, range);
      inARow = 0;
      return adopt ? adopt(h) : h;
    } catch (e) {
      inARow++;
      throw e;
    }
  });
}

const NO_RATINGS = { fetchedAt: 0, bySymbol: {} };
const DISK_LASTS = !process.env.RENDER || !!process.env.DATA_DIR; // Render wipes the disk on every restart

// where the disk is wiped, the track record is kept in the accounts' database as well
const trackCloud = DISK_LASTS ? null : track.cloudFromEnv(process.env);
// and the analyst ratings come from there: Yahoo refuses them to that host
const relay = DISK_LASTS ? null : relayFromEnv(process.env);
// and what the page shows after a restart, until the first ranking is made
const lastScan = DISK_LASTS ? null : lastScanFromEnv(process.env);
// how the servers before this one ended
const peakMb = () => Math.round(process.resourceUsage().maxRSS / 1024);
let stray = null; // { at, error }: the last failure in the background that nothing waited for
const runs = DISK_LASTS ? null : runsFromEnv(peakMb);

function savePrices() {
  if (!DISK_LASTS) return;
  const series = {};
  const short = (v) => +v.toPrecision(7); // Yahoo's 15 digits only make the file bigger
  for (const [sym, h] of Object.entries(data.series)) {
    if (!h.from) series[sym] = { ...h, closes: h.closes.map(short), adj: h.adj.map(short), lows: h.lows.map(short) };
  }
  store.writeJson(SAVED_FILE, { at: Date.now(), series });
}

function savedPrices() {
  const d = store.readJson(SAVED_FILE);
  if (!d?.series?.SPY || !(Date.now() - d.at < SAVED_USABLE_MS)) return null;
  const whole = (h) => h?.dates?.length > 0 && ["closes", "adj", "lows", "volumes"].every((k) => h[k]?.length === h.dates.length);
  const series = Object.fromEntries(Object.entries(d.series).filter(([sym, h]) => whole(h) && h.symbol === sym));
  return series.SPY && Object.keys(series).length > LOADED.length * MIN_COVERAGE ? series : null;
}

/**
 * With Yahoo down: go on with the history in memory, else the one saved on
 * disk, else a whole history from the backup source. Yahoo is asked for the
 * full history again in half an hour, or at every refresh while the one in use
 * lacks dividends. Returns whether latest prices are in.
 */
async function refreshWithoutYahoo(ratings) {
  const at = Date.now() - FULL_REFRESH_MS + FULL_RETRY_MS;
  if (data) {
    data.at = data.noDividends ? 0 : at;
    return false;
  }
  const analyst = await Promise.race([ratings, Y.sleep(RATINGS_WAIT_MS).then(() => NO_RATINGS)]);
  let series = savedPrices();
  const saved = !!series;
  if (!saved) {
    const raw = await backup.fetchAll(["SPY", ...LOADED]).catch(() => []);
    series = {};
    for (const r of raw) if (!r.error) series[r.symbol] = { ...r, checkedAt: Date.now() };
    if (!series.SPY) throw new Error("could not load market index (SPY)");
  }
  data = { at: saved ? at : 0, series, analyst, noDividends: !saved };
  trained = null;
  adoptRatings();
  return !saved;
}

/** Full history of every stock. Returns whether the latest prices are in it. */
async function fullRefresh() {
  // ratings a few days old will do for now: newer ones are adopted when they arrive
  const ratings = sources.historyInHand(RATINGS_USABLE_MS) || sources.getAnalystHistory(WATCHLIST);
  // the index first: without it nothing can be ranked, and yesterday's copy must not pass for today's
  const spy = await askYahoo(HISTORY_RANGE);
  if (!spy) return refreshWithoutYahoo(ratings);
  // With a good history already in hand, each stock's new one takes the place of
  // its old one as it arrives: the old and the new history of every stock are
  // never in memory together, which is what the memory limit could not take.
  const held = data && !data.noDividends ? data.series : null;
  const fresh = held && new Set();
  const raw = await manyFromYahoo(LOADED, HISTORY_RANGE, 6, held && ((h) => {
    h.checkedAt = Date.now();
    held[h.symbol] = h;
    fresh.add(h.symbol);
    return { symbol: h.symbol };
  }));
  const got = raw.filter((r) => !r.error).length;
  if (got < LOADED.length * MIN_COVERAGE && (!data || data.noDividends)) {
    yahooDownAt = Date.now();
    return refreshWithoutYahoo(ratings);
  }
  const analyst = await ratings;
  const now = Date.now();
  let series;
  if (held) {
    // a failed download has kept the previous history; the next refresh tries again
    series = held;
    series.SPY = { ...spy, checkedAt: now };
    for (const sym of fresh) series[sym].checkedAt = now;
  } else {
    series = { SPY: { ...spy, checkedAt: now } };
    for (const r of raw) if (!r.error) series[r.symbol] = { ...r, checkedAt: now };
  }
  // mostly failed: not a refresh, so come back for it soon
  const enough = got >= LOADED.length * MIN_COVERAGE;
  data = { at: enough ? now : now - FULL_REFRESH_MS + FULL_RETRY_MS, series, analyst };
  trained = null; // adjusted prices may have been restated -> always retrain
  adoptRatings();
  if (enough) savePrices();
  return got === LOADED.length; // else the light refresh asks the backup source for the rest
}

/**
 * Merge the latest few bars into a cached series. Returns
 *   "ok"        merged;
 *   "restated"  a completed close moved 1-20% (a spin-off, say): today's price is
 *               merged, the old closes are kept as evidence until the history is
 *               downloaded again;
 *   "split"     it moved more than that: the two cannot be combined;
 *   "gap"       days are missing between the two.
 */
function mergeRecent(s, r) {
  let state = "ok";
  if (r.dates.length && r.dates[0] > s.dates[s.dates.length - 1]) return "gap";
  // a price from the middle of a day the new answer does not have is not that day's close
  const end = s.dates[s.dates.length - 1];
  const cutShort = s.quote?.time < s.quote?.sessionEnd && Y.isoDay(s.quote.sessionStart) === end;
  if (cutShort && r.dates.at(-1) > end && !r.dates.includes(end)) {
    for (const k of ["closes", "adj", "lows", "volumes"]) s[k]?.pop();
    s.dates = s.dates.slice(0, -1); // the list may be shared with other stocks (see compact in yahoo.js)
  }
  const before = s.dates;
  for (let j = 0; j < r.dates.length; j++) {
    const d = r.dates[j];
    const n = s.dates.length;
    let i = n - 1;
    while (i >= 0 && s.dates[i] > d) i--;
    if (i < 0) continue;
    if (s.dates[i] !== d) {
      // a new day, or one that was missing when the others arrived
      if (i < n - 1 && state !== "ok") continue;
      const f = s.adj[i] / s.closes[i]; // carry the dividend factor forward
      s.dates = s.dates.toSpliced(i + 1, 0, d);
      s.closes.splice(i + 1, 0, r.closes[j]);
      s.adj.splice(i + 1, 0, r.closes[j] * f);
      if (s.lows) s.lows.splice(i + 1, 0, r.lows?.[j] ?? r.closes[j]);
      s.volumes.splice(i + 1, 0, r.volumes[j] ?? s.volumes[i]);
      continue;
    }
    // the last cached bar may have been cut short mid-session, so only a big step counts there
    const step = Math.abs(r.closes[j] / s.closes[i] - 1);
    if (step > SPLIT && (i < n - 1 || j < r.dates.length - 1)) return "split";
    if (step > RESTATED && i < n - 1) {
      state = "restated";
      continue;
    }
    // from the backup source, a close that only serves to compare the two
    const compareOnly = r.volumes[j] === null;
    if (compareOnly && !(cutShort && d === end)) continue;
    const f = s.adj[i] / s.closes[i];
    s.closes[i] = r.closes[j];
    s.adj[i] = r.closes[j] * f;
    if (s.lows) s.lows[i] = compareOnly ? Math.min(s.lows[i], r.closes[j]) : r.lows?.[j] ?? r.closes[j];
    if (!compareOnly) s.volumes[i] = r.volumes[j];
  }
  if (s.dates !== before) Y.compact(s);
  s.quote = r.quote;
  s.checkedAt = Date.now();
  s.from = r.from; // where the latest price came from: undefined = Yahoo
  if (r.name) s.name = r.name;
  return state;
}

/** Ratings are re-read in the background once a day, or after a failure. */
function adoptRatings() {
  const held = data;
  sources.getAnalystHistory(WATCHLIST).then((h) => {
    if (h === held.analyst || data !== held) return;
    held.analyst = h;
    if (!trained?.hasAnalyst) trained = null; // it can now be tested and used
  });
}

async function lightRefresh() {
  const symbols = Object.keys(data.series);
  const recent = {};
  // the index first: when it fails, Yahoo is not asked for the others
  const spy = await askYahoo("5d");
  if (spy) {
    recent.SPY = spy;
    for (const r of await manyFromYahoo(symbols.filter((s) => s !== "SPY"), "5d", 8)) {
      if (!r.error) recent[r.symbol] = r;
    }
  }
  // whatever Yahoo did not give comes from the backup source
  const held = {};
  for (const sym of symbols) {
    if (recent[sym]) continue;
    const { dates, quote } = data.series[sym];
    // a day saved while it was trading is not complete: it is fetched again
    const cutShort = dates.length > 1 && quote?.time < quote?.sessionEnd && Y.isoDay(quote.sessionStart) === dates.at(-1);
    held[sym] = dates.at(cutShort ? -2 : -1);
  }
  if (Object.keys(held).length) Object.assign(recent, await backup.latest(held).catch(() => ({})));
  if (!recent.SPY) throw new Error("could not refresh market index (SPY)");
  // left out of the ranking while its history and its latest prices cannot be combined
  const settle = (s, r) => {
    const state = r ? mergeRecent(s, r) : "ok";
    if (r) s.disputed = state === "split" || state === "gap";
    return state;
  };
  // only the stock concerned is downloaded again, and at most once an hour
  const again = symbols.filter(
    (sym) => settle(data.series[sym], recent[sym]) !== "ok" && Date.now() - (repairedAt[sym] || 0) > RESTATED_RETRY_MS
  );
  const missing = LOADED.filter((s) => !data.series[s]); // full history never arrived
  // histories with and without dividends are never mixed
  const redo = [...missing, ...again];
  const raw = !redo.length ? [] : data.noDividends ? await backup.fetchAll(redo).catch(() => []) : spy ? await manyFromYahoo(redo, HISTORY_RANGE, 6) : [];
  for (const r of raw) {
    if (r.error) continue;
    const s = { ...r, checkedAt: Date.now() };
    settle(s, recent[r.symbol]);
    if (data.series[r.symbol]) repairedAt[r.symbol] = Date.now();
    trained = null; // the model was trained on the old figures, or without this stock
    data.series[r.symbol] = s;
  }
  adoptRatings();
}

/** Traded for less than about a year, and so not ranked yet. */
const tooNew = (s) => s.dates.length < E.MIN_BARS;
/** The stocks that can be ranked: on the list, with a price history that is long enough and can be used. */
const usableStocks = () => WATCHLIST.map((s) => data.series[s]).filter((s) => s && !s.disputed && !tooNew(s));
const seriesOf = (sym) => (!data || data.series[sym]?.disputed ? null : data.series[sym] || null);
/** The tested routine: `n` stocks, each kept while in the top `keepTop`, looked at every `horizon` days; null when none was tested. */
const ruleOf = (basket) => (basket ? { n: basket.n, keepTop: basket.keep?.excessPct >= basket.excessPct ? basket.keep.top : basket.n, horizon: HORIZON } : null);
const isCurrent = (s) => Date.now() - (s.checkedAt || 0) <= PRICE_STALE_MS;

/** Regular-session state from the index quote. */
function sessionInfo(spy, nowSec = Date.now() / 1000) {
  const q = spy.quote || {};
  const n = spy.dates.length;
  const last = spy.dates[n - 1];
  let open = q.sessionStart != null && nowSec >= q.sessionStart && nowSec < q.sessionEnd;
  // half an hour in and still no bar for the day: a holiday, not a session
  if (open && last !== Y.isoDay(q.sessionStart) && nowSec - q.sessionStart > 1800) open = false;
  // the index trades every second: no trade for half an hour means an early close
  if (open && q.time && nowSec - Math.max(q.time, q.sessionStart) > 1800) open = false;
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

let leaving = false; // asked to stop: the training pauses for good, or there would be no time to end properly
const nextTurn = () => new Promise((r) => leaving || setImmediate(r));
async function train(key) {
  const analyst = data.analyst;
  const stocks = usableStocks().filter((s) => TESTED.has(s.symbol));
  const market = E.prepMarket(data.series.SPY);
  // a year of days at a time: every stock's features for ten years at once is the most memory the app would hold
  const ctx = E.prepareLazy(stocks, market, analyst.bySymbol, SECTOR_BY_SYMBOL);
  const { model, validation } = await E.fitAsync(ctx, nextTurn);
  trained = {
    key: analyst === data.analyst ? key : null, // ratings arrived meanwhile: train again next time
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
  lows: s.lows?.slice(-LIVE_TAIL_BARS),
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

/** Puts what was read from the web today on each stock: ratings, estimates, news and the next results. */
function attachLive(stocks, fresh) {
  const info = (fresh && fresh.bySymbol) || {};
  const now = Date.now();
  for (const s of stocks) {
    const f = info[s.symbol] || {};
    s.analyst = f.analyst ? { ...f.analyst } : null;
    s.estimates = f.estimates || null;
    s.surprise = f.surprise || null;
    s.stats = f.stats || null;
    s.news = f.news || null;
    s.earningsDate = f.earningsDate || null;
    const d = f.earningsDate ? sources.daysUntil(f.earningsDate, now) : null;
    s.earningsInDays = d == null || d < 0 ? null : d + 0; // null when stale; -0 -> 0
    s.earningsEstimated = s.earningsInDays != null && !!f.earningsEstimated;
  }
}

/**
 * Attach the live snapshot to each stock and compute its live tilt:
 *   externalScore  0-100 cross-sectional percentile from EPS-estimate
 *                  revisions (breadth + size). When the
 *                  validated ranking could not use analyst history (a host
 *                  blocked from it), live target upside and consensus join in.
 *   tiltWeight     LIVE_TILT scaled by how much of that information this host
 *                  can get at all. It is the same for every stock, and a stock
 *                  with nothing to go on counts as average (50): otherwise a
 *                  failed request alone would lift a stock past its peers.
 * Returns { weight, inputs } for display.
 */
function attachFreshInfo(analyzed, fresh, analystValidated) {
  attachLive(analyzed, fresh);
  const comp = (w, input, pick) => ({
    w,
    input,
    map: pctileBySym(
      analyzed.map((s) => ({ sym: s.symbol, v: pick(s) })).filter((p) => p.v != null)
    ),
  });
  const comps = [
    comp(0.35, "estimates", (s) => s.estimates?.breadth), // share of EPS revisions that were upward
    comp(0.3, "estimates", (s) => s.estimates?.chg30Pct), // size of the 30-day EPS estimate change
    // News tone is shown but does not tilt the rank: over five years it had no
    // relation to the following month (NEWS_STUDY in news.js).
    // The latest earnings surprise is shown but no longer tilts the rank: on
    // ~40,000 dated EPS surprises it did not predict the following month here.
  ];
  if (!analystValidated) {
    comps.push(
      comp(0.3, "analysts", (s) =>
        s.analyst?.targetUpsidePct != null ? clamp(s.analyst.targetUpsidePct, -50, 50) : null
      ),
      comp(0.2, "analysts", (s) => (s.analyst?.recMean != null ? -s.analyst.recMean : null))
    );
  }
  const wAll = comps.reduce((a, c) => a + c.w, 0);
  const usable = comps.filter((c) => c.map.size >= 20); // too few names cannot be ranked
  const wUse = usable.reduce((a, c) => a + c.w, 0);
  const weight = +(LIVE_TILT * (wUse / wAll)).toFixed(3);
  for (const s of analyzed) {
    const known = usable.filter((c) => c.map.has(s.symbol));
    const acc = usable.reduce((a, c) => a + c.w * (c.map.get(s.symbol) ?? 50), 0);
    s.externalScore = wUse > 0 ? Math.round(acc / wUse) : null;
    s.tiltWeight = wUse > 0 ? weight : 0;
    s.tiltKnown = known.length > 0; // false = nothing known, counted as average
  }
  return { weight: wUse > 0 ? weight : 0, inputs: [...new Set(usable.map((c) => c.input))] };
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
      const d = sources.daysUntil(est, now);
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
  return (sym, date, late = false) => {
    const s = data.series[sym];
    if (!s || s.disputed) return null;
    const n = liveBar ? s.dates.length - 1 : s.dates.length; // completed bars only
    const i = holdings.firstFrom(s.dates, date);
    if (i >= n || s.dates[i] !== date) return null;
    const from = late ? i + 1 : i; // seen after the close: the next close is the first one available
    return from + HORIZON < n ? s.adj[from + HORIZON] / s.adj[from] - 1 : null;
  };
}

// ---------- screen ----------

async function runScreen() {
  const pricesAt = new Date().toISOString(); // at the earliest: training in between can take minutes
  // 1) data: full download when cold/old, otherwise merge the latest bars
  let didFull = false;
  if (!data || Date.now() - data.at > FULL_REFRESH_MS) {
    didFull = await fullRefresh();
  }
  if (!didFull) await lightRefresh();
  const spy = data.series.SPY;
  // the newest trade of any stock: one late quote is not an early close
  const newest = Math.max(...Object.values(data.series).map((s) => s.quote?.time || 0));
  const sess = sessionInfo({ ...spy, quote: { ...spy.quote, time: newest || null } });

  // 2) model: retrain when a new trading day has completed
  if (!trained || trained.key !== sess.completedThrough) await train(sess.completedThrough);
  const fitted = trained; // may be replaced while this scan waits for the network
  const { model, validation } = fitted;

  // 3) live cross-section from the tail of every series
  const stocks = usableStocks();
  // listed or once listed, and not ranked: too new, or off the list
  const others = LOADED.map((s) => data.series[s]).filter((s) => s && !s.disputed && !stocks.includes(s));
  const names = Object.fromEntries([...stocks, ...others].map((s) => [s.symbol, s.name]));
  const freshPromise = sources.getFreshInfo(WATCHLIST, names);
  const market = E.prepMarket(tail(spy));
  const ctx = E.prepare(stocks.map(tail), market, data.analyst.bySymbol, SECTOR_BY_SYMBOL, {
    liveBar: sess.liveBar,
  });
  const live = E.scoreLive(ctx, model, Date.now());
  const current = live.filter((e) => isCurrent(data.series[e.member.stock.symbol])).length;
  const rankable = WATCHLIST.filter((s) => !data.series[s] || !tooNew(data.series[s])).length;
  if (current < rankable * MIN_COVERAGE) {
    throw new Error(`current prices for only ${current} of ${rankable} stocks`);
  }

  const cal = validation.calibration;
  const vol = validation.vol;
  const dip = validation.dip || {};
  const sqrtH = Math.sqrt(HORIZON);
  // raw 1-month sigma of each stock; `live` is sorted below, so they are kept by stock
  const sigmas = new Map(
    E.predictVols(model.volW, live.map((e) => ({ m: e.member, i: e.bar })), ctx.market, ctx.T - 1).map((v, q) => [live[q], v * sqrtH])
  );
  const sigmaOf = (e) => sigmas.get(e);
  sigmaBySymbol = new Map(live.map((e) => [e.member.stock.symbol, sigmas.get(e)]));
  // the tiers of the test: how the ranges of each did was measured on its stocks alone
  const measured = live.filter((e) => TESTED.has(e.member.stock.symbol));
  const tierOf = E.riskTierer((measured.length ? measured : live).map(sigmaOf));
  const falls = marketFalls(spy); // of the past ten years
  const stressOf = stressReader(spy, falls);

  // a day even the index has no price for still counts, so no change is shown across it
  const unpriced = (spy.empty?.length ? spy.empty.map((e) => e.date) : spy.hole ? [spy.hole] : []).filter((d) => !spy.dates.includes(d));
  const calendar = unpriced.length ? [...spy.dates, ...unpriced].sort() : spy.dates;
  const spyDay = new Map(calendar.map((d, q) => [d, q]));
  const spans = (s, i, days) => i >= days && spyDay.get(s.dates[i]) - spyDay.get(s.dates[i - days]) === days;

  /** What can be said of a stock from its prices alone, as of bar `i`. */
  const figuresOf = (s, i) => {
    const c = s.closes;
    return {
      symbol: s.symbol,
      name: s.name,
      sector: SECTOR_BY_SYMBOL[s.symbol],
      fields: FIELDS_BY_SYMBOL[s.symbol] || [], // for finding it; the ranking does not read them
      shariah: !!SHARIAH_BY_SYMBOL[s.symbol],
      price: +c[i].toFixed(2),
      // blank while a day is missing: it would cover more days than it says
      chg1d: spans(s, i, 1) ? fin((c[i] / c[i - 1] - 1) * 100) : null,
      chg5d: spans(s, i, 5) ? fin((c[i] / c[i - 5] - 1) * 100) : null, // plain prices, like the chart beside it
      chg20d: spans(s, i, 20) ? fin((c[i] / c[i - 20] - 1) * 100) : null,
      chg6m: spans(s, i, 126) ? fin((s.adj[i] / s.adj[i - 126] - 1) * 100, 1) : null, // with dividends, for the grades
      chg12m: spans(s, i, 252) ? fin((s.adj[i] / s.adj[i - 252] - 1) * 100, 1) : null,
      fromHighPct: fromHigh(s.adj, i),
      fiftyTwoWeekHigh: s.quote?.fiftyTwoWeekHigh ?? null,
      fiftyTwoWeekLow: s.quote?.fiftyTwoWeekLow ?? null,
      stress: stressOf(data.series[s.symbol]), // the whole history: `s` may be cut to its latest part
      analystActions: recentActions(s.symbol),
      spark: c.slice(-60).map((v) => +v.toFixed(2)),
    };
  };
  const unranked = others.map((s) => ({
    ...figuresOf(s, s.closes.length - 1),
    // why it has no rank: `left` the list, or has only so many of the `needs` trading days
    unranked: WATCHLIST.includes(s.symbol) ? { days: s.dates.length, needs: E.MIN_BARS } : { left: true },
  }));

  live.sort((a, b) => b.final - a.final);
  const N = live.length;
  const analyzed = live.map((e, idx) => {
    const { member: m, bar: i } = e;
    const s = m.stock;
    const price = s.closes[i];
    const sigma = sigmaOf(e); // raw 1-month sigma (log-return units)
    const riskTier = tierOf(sigma);
    const kv = vol.byTier?.[riskTier] || vol; // multipliers measured on stocks this volatile
    const kd = dip.byTier?.[riskTier] || dip;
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
      ...figuresOf(s, i),
      added: !TESTED.has(s.symbol), // ranked, but no part of the test
      rsi: fin(m.rsi14[i], 1),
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
        low80: +(price * Math.exp(-kv.k80 * sigma)).toFixed(2),
        high80: +(price * Math.exp(kv.k80 * sigma)).toFixed(2),
        // how far below the purchase price it typically trades at some point
        // in the month (median), and the 1-in-5 bad case
        dipTypicalPct: kd.kTypical != null ? -+(kd.kTypical * sigma * 100).toFixed(1) : null,
        dipBadPct: kd.kBad != null ? -+(kd.kBad * sigma * 100).toFixed(1) : null,
      },
      expectedRangePct: +(kv.k68 * sigma * 100).toFixed(1), // typical (68%) 1-month move
      riskTier,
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
    };
  });

  // 4) live tilt -> final composite, rank and leans
  // tested here, whether or not it earned a place: never let it back in untested
  const analystValidated = fitted.hasAnalyst;
  const freshInfo = await Promise.race([freshPromise, Y.sleep(FRESH_WAIT_MS).then(sources.freshNow)]);
  const tilt = attachFreshInfo(analyzed, freshInfo, analystValidated);
  attachLive(unranked, freshInfo);
  for (const s of analyzed) {
    s.compositeScore =
      s.externalScore == null
        ? s.validatedPct
        : +((1 - s.tiltWeight) * s.validatedPct + s.tiltWeight * s.externalScore).toFixed(1);
  }
  analyzed.sort((a, b) => b.compositeScore - a.compositeScore);
  const fund = await edgar.getFundamentals(WATCHLIST);
  const fundCovered = attachFilings(analyzed, fund) + attachFilings(unranked, fund);
  const topCut = Math.max(1, Math.round(N * TIER_QUANTILE));
  analyzed.forEach((s, idx) => {
    s.rank = idx + 1;
    s.rankTotal = N;
    s.rankPct = N > 1 ? Math.round(((N - 1 - idx) / (N - 1)) * 100) : 50;
    s.verdict = idx < topCut ? "BUY" : idx >= N - topCut ? "SELL" : "HOLD";
  });

  // 5) forward track record: snapshot today's ranking, score matured ones
  // a scan still waiting for its live inputs is not the ranking to be judged
  // nor is one built without dividends
  if (!freshInfo.loading && !data.noDividends) {
    const snap = track.record(sess.asOf, analyzed, { live: sess.liveBar, keepTop: ruleOf(validation.basket)?.keepTop });
    if (snap && trackCloud) trackCloud.save(snap);
  }
  // for showing only: ranked and recorded above, without it
  if (relay) relay.look();
  const copied = relay?.current() || null;
  const filled = attachCopy(analyzed, copied);
  attachCopy(unranked, copied);
  if (trackCloud && !trackCloud.status().restored) trackCloud.restore().catch(() => {}); // asked again until it answers
  const trackRecord = track.summary(forwardReturnFn(sess.liveBar), spy.dates, analyzed.map((s) => s.symbol));
  // while the market trades a pick can be bought today, otherwise on the next trading day
  const nextLook = holdings.review(sess.liveBar ? sess.asOf : holdings.dayAfter(sess.asOf), spy.dates, HORIZON, Y.isHoliday);
  // Render wipes the disk on every restart unless one is attached (DATA_DIR):
  // the record then lasts only when its copy in the database came back
  trackRecord.temporary = !DISK_LASTS && !trackCloud?.status().restored;

  const scored = new Set([...analyzed, ...unranked].map((s) => s.symbol));
  const k = market.adj.length - 1;
  const spyAbove200 = market.sma200[k] != null && market.adj[k] > market.sma200[k];

  return {
    generatedAt: new Date().toISOString(),
    pricesAt,
    asOf: sess.asOf,
    quoteTime: sess.quoteTime,
    marketState: sess.state,
    liveBar: sess.liveBar,
    scanned: N,
    universe: WATCHLIST.length,
    tested: measured.length, // of those ranked, the ones the model is tested on
    failed: WATCHLIST.filter((s) => !scored.has(s)),
    // price not updated with the others: shown, but possibly minutes to hours old
    stalePrices: [...analyzed, ...unranked.filter((s) => !s.unranked.left)].filter((s) => !isCurrent(data.series[s.symbol])).map((s) => s.symbol),
    refresh: didFull ? "full" : "light",
    // when Yahoo does not answer: whose latest prices came from the backup source
    backupPrices: (() => {
      const from = analyzed.filter((s) => data.series[s.symbol].from).map((s) => s.symbol);
      return from.length || data.noDividends ? { source: backup.NAME, symbols: from, noDividends: !!data.noDividends } : null;
    })(),
    horizonDays: HORIZON,
    rankingId: E.RANKING_ID, // two rankings can be compared only when this is the same
    // the first day a pick can be bought, and the day the tested routine looks at it again
    buyDay: nextLook.start,
    reviewDay: nextLook.reviewDay,
    horizonLabel: "~1 month (21 trading days)",
    model: {
      ...validation,
      features: model.features.length,
      trainedRows: model.trainedRows,
      trainedFrom: model.trainedFrom,
      trainedThrough: model.trainedThrough,
      trainedAt: new Date(fitted.at).toISOString(),
      analystHistory: {
        available: fitted.hasAnalyst,
        covered: fitted.analystCovered,
        fetchedAt: data.analyst.fetchedAt ? new Date(data.analyst.fetchedAt).toISOString() : null,
      },
    },
    freshInfo: {
      fetchedAt: freshInfo.fetchedAt,
      mode: freshInfo.mode,
      loading: !!freshInfo.loading, // complete in a later scan
      ratingsCopy: filled.ratings ? { day: copied.day, stocks: filled.ratings } : null, // read elsewhere (relay.js), not ranked on
      coverage: freshInfo.coverage,
      newsFailed: freshInfo.newsFailed || 0,
      blendWeight: tilt.weight,
      tiltInputs: tilt.inputs,
      usesLiveAnalyst: !analystValidated,
    },
    market: {
      // how rough the coming month is likely to be, read from market volatility
      risk: (() => {
        const now = E.marketRegime(market);
        return { ...now, history: validation.regime || null };
      })(),
      falls,
      regime: spyAbove200 ? "risk-on" : "risk-off",
      spyAbove200,
      spyChg20d: spans(spy, spy.dates.length - 1, 20) ? fin((spy.closes.at(-1) / spy.closes.at(-21) - 1) * 100, 1) : null,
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
    unranked,
  };
}

function refresh() {
  if (!inflight) {
    let partial = false;
    inflight = runScreen()
      .then((payload) => {
        partial = payload.freshInfo.loading;
        cache = { at: Date.now(), payload, freshStamp: payload.freshInfo.fetchedAt, fundStamp: payload.filings.fetchedAt ? Date.parse(payload.filings.fetchedAt) : 0 };
        lastError = null;
        if (lastScan) {
          lastScan.forget();
          lastScan.save(payload);
        }
        sendAlerts();
        // a copy without sign-in beside the live database must not use up what others wait for
        if (auth.required || awaited.kind === "file") watchPrices().then((n) => n && console.log(`price alerts reached: ${n}`), (e) => console.error("price alerts failed:", e.message));
        return payload;
      })
      .catch((e) => {
        lastError = e;
        lastErrorAt = Date.now();
        throw e;
      })
      .finally(() => {
        inflight = null;
        // finish the scan when its news lands, whether or not anyone is still looking:
        // only a complete one enters the track record
        if (partial) sources.getFreshInfo(WATCHLIST).then(refresh).catch(() => {});
      });
  }
  return inflight;
}

/**
 * Whether to scan although nobody asked. A day's ranking enters the track record
 * only when it is made, and the last one made during the session is the one
 * that counts: without this a day on which nobody opened the app would be
 * missing, or be the ranking of whatever minute the server happened to start.
 */
const newYork = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" });
function scanDue(now, scannedAt) {
  if (now - scannedAt < OWN_SCAN_MS) return false;
  const p = Object.fromEntries(newYork.formatToParts(now).map((x) => [x.type, x.value]));
  const minute = +p.hour * 60 + +p.minute;
  // from ten minutes into the session until a little after its close
  return !/Sat|Sun/.test(p.weekday) && !Y.isHoliday(`${p.year}-${p.month}-${p.day}`) && minute >= 9 * 60 + 40 && minute <= 16 * 60 + 15;
}

/**
 * Render's free plan puts the app to sleep after 15 minutes without a request
 * from outside, and asleep it sees no price that someone waits for. A job on
 * GitHub is to wake it (.github/workflows/keep-awake.yml), but GitHub runs that
 * twice a day rather than every few minutes. So once awake, the app asks for its
 * own public address from 08:00 to 04:00 in Bangladesh: the whole US trading day
 * and the hour after it, in summer and winter time, and at most 620 of the 750
 * free hours a month.
 */
const AWAKE_EVERY_MS = 9 * 60 * 1000;
const wakeDue = (now, askedAt) => now - askedAt >= AWAKE_EVERY_MS && (now / 3600000) % 24 >= 2 && (now / 3600000) % 24 < 22;
const awake = { url: process.env.RENDER ? process.env.RENDER_EXTERNAL_URL || null : null, askedAt: 0, answeredAt: null, error: null };
async function stayAwake(now = Date.now()) {
  if (!awake.url || !wakeDue(now, awake.askedAt)) return;
  awake.askedAt = now;
  try {
    const res = await fetch(`${awake.url}/api/health`, { signal: AbortSignal.timeout(30000) });
    await res.arrayBuffer();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    awake.answeredAt = new Date().toISOString();
    awake.error = null;
  } catch (e) {
    awake.error = e.message;
  }
}

/**
 * Whether the closing prices of a day (YYYY-MM-DD) are final at a moment. For some
 * minutes after the bell the last trade stands in for them, tenths of a percent off.
 */
function settled(day, at) {
  const p = Object.fromEntries(newYork.formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}` > day || +p.hour * 60 + +p.minute >= 16 * 60 + 15;
}

/**
 * Whether the daily alerts need a scan nobody asked for: the last one was made during
 * a session that has ended since, or so soon after it that its prices were not
 * final (they wait for the closing prices, and the scans above may stop short of
 * them), or before the filings were in, which give the dates of results
 * (`filingsIn`: they are now).
 */
function closeDue(payload, now, scannedAt, filingsIn = false) {
  if (payload?.filings?.loading && filingsIn) return true;
  if (!payload) return false;
  const early = !payload.liveBar && !settled(payload.asOf, Date.parse(payload.pricesAt));
  if (!payload.liveBar && !early) return false;
  return now - scannedAt >= (early ? EARLY_SCAN_MS : OWN_SCAN_MS) && settled(payload.asOf, now);
}

/**
 * Stale-while-revalidate: a fresh payload is returned as-is; an old one
 * triggers a refresh, and the request waits briefly for it. If the refresh is
 * slow (retraining, full re-download) or fails, the last good payload is
 * served, flagged stale, instead of an error or a long hang.
 */
async function getScreen() {
  // filings and news arrive in the background; rebuild as soon as a new batch lands
  const filingsCurrent = cache.fundStamp === edgar.stamp() && cache.freshStamp === sources.freshStamp();
  if (cache.payload && filingsCurrent && Date.now() - cache.at < CACHE_TTL_MS) return cache.payload;
  if (lastScan && !cache.payload) await lastScan.restore();
  const shown = () => cache.payload || lastScan?.current(); // after a restart, the last ranking made before it
  const stale = () => ({ ...shown(), stale: true, staleReason: lastError ? lastError.message : "refreshing" });
  if (lastError && !inflight && Date.now() - lastErrorAt < RETRY_AFTER_FAILURE_MS) {
    if (shown()) return stale();
    throw lastError; // visitors must not each start another full download
  }
  const p = refresh();
  if (!shown()) return p;
  if (!cache.payload) {
    p.catch(() => {}); // said with the next answer; the first ranking takes minutes, so nobody waits for it
    return stale();
  }
  const quick = await Promise.race([p.catch(() => null), Y.sleep(STALE_WAIT_MS).then(() => null)]);
  return quick || stale();
}

// ---------- what a person holds ----------

/**
 * /api/holdings, for whoever is signed in (where the app runs without sign-in,
 * for the one person at the computer):
 *   GET  { holdings, sold, risk, version }: the stocks they marked as bought, each with
 *        what it has done since; what they sold; and how rough a month the
 *        whole may have (risk.js), null when that cannot be said
 *   PUT  { holdings: [{ symbol, day, price?, shares? }], sold?: [...] } replaces
 *        the lists (without `sold`, what was sold stays as it is; with the
 *        `version` they were read as, only if nobody has changed them since), or
 *        { trade: { sell: [...], buy: [...] } } records trades (holdings.js)
 */
const HOLDINGS_CHANGES = 60; // how often one person may change their lists in ten minutes
const GONE = { error: "This session has ended. Sign in again.", signIn: true };
/** What is kept for someone (`work`), but only if their session still counts: both are asked at once. */
async function ifCurrent(user, work) {
  const [there, out] = await Promise.all([auth.required ? auth.current(user) : true, work]);
  return there ? { out } : null;
}
const changedBy = new Map(); // user id -> { n, until }
function changesTooOften(userId, now = Date.now()) {
  if (changedBy.size > 5000) changedBy.clear();
  const e = changedBy.get(userId);
  if (!e || e.until <= now) {
    changedBy.set(userId, { n: 1, until: now + 10 * 60 * 1000 });
    return false;
  }
  return ++e.n > HOLDINGS_CHANGES;
}

/** One person's changes, one after another: two at once would each read the lists, and the last to write would undo the other. */
const turns = new Map(); // user id -> the last of their changes
function inTurn(userId, work) {
  const mine = (turns.get(userId) || Promise.resolve()).then(work);
  const settled = mine.catch(() => {}).then(() => turns.get(userId) === settled && turns.delete(userId));
  turns.set(userId, settled);
  return mine;
}

/** The holdings with what they have done beside the average of `stocks`, and `lookPlace`: how each ranked when the routine last looked at it. */
function described(list, stocks = usableStocks()) {
  const calendar = data.series.SPY?.dates;
  const out = holdings.describe(list, seriesOf, stocks, { calendar, horizon: HORIZON, isHoliday: Y.isHoliday });
  if (!calendar) return out;
  const ranked = usableStocks().map((s) => s.symbol);
  return out.map((h) => {
    const since = h.held % HORIZON;
    if (!(h.held > HORIZON) || !since) return h; // no look yet, or it is today
    const lookPlace = track.placeSince(calendar[calendar.length - 1 - since], calendar.at(-1), h.symbol, ranked);
    return lookPlace ? { ...h, lookPlace } : h;
  });
}

async function answerHoldings(req, send) {
  const user = auth.required ? auth.userOf(req) : { id: "local" };
  if (!user) return send(401, { error: "Sign in to keep what you hold.", signIn: true });
  // before the first scan there are no prices: the lists come without their returns, marked as waiting for them
  const shown = (state) => {
    const version = holdings.versionOf(state);
    if (!data) return { ...state, risk: null, version, waiting: true };
    const list = described(state.holdings);
    return { version, holdings: list, sold: state.sold, risk: portfolioRisk(list, seriesOf, (sym) => sigmaBySymbol.get(sym), data.series.SPY) };
  };
  try {
    if (req.method === "GET" || req.method === "HEAD") {
      const mine = await ifCurrent(user, held.get(user.id));
      return mine ? send(200, shown(mine.out)) : send(401, GONE, auth.forget(req));
    }
    if (req.method !== "PUT") return send(405, { error: "use GET or PUT" }, { Allow: "GET, HEAD, PUT" });
    if (!auth.sentByApp(req)) return send(403, { error: "This request was not sent by the app." });
    if (changesTooOften(user.id)) return send(429, { error: "Too many changes just now. Try again in a few minutes." });
    const input = await auth.readJson(req, holdings.BODY_LIMIT);
    const next = await inTurn(user.id, async () => {
      const mine = await ifCurrent(user, held.get(user.id));
      if (!mine) return null;
      const before = mine.out;
      if (input.holdings && input.version && input.version !== holdings.versionOf(before)) refuse(409, "Your list was changed on another device or in another tab, and is shown as it is now. If you still want this change, make it again.", { changed: true });
      // worked out once and kept: not from two prices alone while the dividends and splits in between are on their way
      const early = [input.trade?.sell].flat().map((x) => x?.symbol).find((s) => KNOWN.has(s) && before.holdings.some((h) => h.symbol === s) && (!data || data.noDividends || data.series[s]?.disputed));
      if (early) refuse(503, `The prices of ${early} are still being loaded, so this sale cannot be worked out yet. Try again in a few minutes.`);
      const after = input.trade
        ? holdings.trade(before, input.trade, seriesOf, data ? usableStocks() : [])
        : { holdings: holdings.clean(input.holdings, Date.now(), before.holdings), sold: input.sold === undefined ? before.sold : holdings.cleanSold(input.sold) };
      await held.put(user.id, after);
      return after;
    });
    return next ? send(200, shown(next)) : send(401, GONE, auth.forget(req));
  } catch (e) {
    if (e.shown) return send(e.status, { error: e.message, ...(e.changed && { changed: true }) });
    console.error("holdings failed:", e.message);
    return send(503, { error: "Your holdings cannot be reached just now. Try again in a minute." });
  }
}

// ---------- what a person follows ----------

const KNOWN = new Set(LOADED);

/**
 * /api/follow, for whoever is signed in; both answer { symbols }:
 *   GET
 *   PUT  { symbol, follow: true | false }
 */
async function answerFollow(req, send) {
  const user = auth.required ? auth.userOf(req) : { id: "local" };
  if (!user) return send(401, { error: "Sign in to follow stocks.", signIn: true });
  try {
    if (req.method === "GET" || req.method === "HEAD") {
      const mine = await ifCurrent(user, followed.get(user.id));
      return mine ? send(200, { symbols: mine.out }) : send(401, GONE, auth.forget(req));
    }
    if (req.method !== "PUT") return send(405, { error: "use GET or PUT" }, { Allow: "GET, HEAD, PUT" });
    if (!auth.sentByApp(req)) return send(403, { error: "This request was not sent by the app." });
    if (changesTooOften(user.id)) return send(429, { error: "Too many changes just now. Try again in a few minutes." });
    const input = await auth.readJson(req);
    const symbols = await inTurn(user.id, async () => {
      const mine = await ifCurrent(user, followed.get(user.id));
      if (!mine) return null;
      const after = following.change(mine.out, input, (s) => KNOWN.has(s));
      await followed.put(user.id, after);
      return after;
    });
    return symbols ? send(200, { symbols }) : send(401, GONE, auth.forget(req));
  } catch (e) {
    if (e.shown) return send(e.status, { error: e.message });
    console.error("follow failed:", e.message);
    return send(503, { error: "The stocks you follow cannot be reached just now. Try again in a minute." });
  }
}

// ---------- what else is kept for a person ----------

/**
 * Answers a request about the person who is signed in (where the app runs
 * without sign-in, the one at the computer).
 *   what    for the message when it cannot be reached
 *   read    (userId) -> what a GET answers
 *   change  (userId, input) -> what a PUT answers; without it there is only GET
 */
async function answerOwn(req, send, { what, read, change }) {
  const user = auth.required ? auth.userOf(req) : { id: "local" };
  if (!user) return send(401, { error: "Sign in first.", signIn: true });
  try {
    if (req.method === "PUT" && change) {
      if (!auth.sentByApp(req)) return send(403, { error: "This request was not sent by the app." });
      if (changesTooOften(user.id)) return send(429, { error: "Too many changes just now. Try again in a few minutes." });
      const input = await auth.readJson(req);
      const out = await inTurn(user.id, async () => ((await ifCurrent(user, null)) ? { is: await change(user.id, input) } : null));
      return out ? send(200, out.is) : send(401, GONE, auth.forget(req));
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, { error: change ? "use GET or PUT" : "use GET" }, { Allow: change ? "GET, HEAD, PUT" : "GET, HEAD" });
    const mine = await ifCurrent(user, read(user.id));
    return mine ? send(200, mine.out) : send(401, GONE, auth.forget(req));
  } catch (e) {
    if (e.shown) return send(e.status, { error: e.message });
    console.error(`${what} failed:`, e.message);
    return send(503, { error: `${what} cannot be reached just now. Try again in a minute.` });
  }
}

/** /api/practice: { start, cash, holdings, sold }; PUT as change in practice.js takes it. */
const practiceShown = (state) => ({ start: practice.START, cash: practice.cashOf(state), holdings: data ? described(state.holdings) : state.holdings, sold: state.sold, ...(!data && { waiting: true }) });
const answerPractice = (req, send) =>
  answerOwn(req, send, {
    what: "Your practice money",
    read: async (id) => practiceShown(await held.get(practice.bookOf(id))),
    async change(id, input) {
      const book = practice.bookOf(id);
      const next = practice.change(await held.get(book), input, { seriesOf, stocks: data ? usableStocks() : [], day: data?.series.SPY?.dates.at(-1), known: (s) => KNOWN.has(s), listed: (s) => WATCHLIST.includes(s) });
      await held.put(book, next);
      return practiceShown(next);
    },
  });

/** /api/gains, or /api/gains?book=practice: { gains }, null when there is nothing to draw. */
const answerGains = (req, send) =>
  answerOwn(req, send, {
    what: "Your gains",
    async read(id) {
      const mine = new URL(req.url, "http://localhost").searchParams.get("book") === "practice" ? practice.bookOf(id) : id;
      return { gains: data ? gainsOver(await held.get(mine), seriesOf, data.series.SPY) : null };
    },
  });

/** /api/price-alerts: { alerts }; PUT { add: { symbol, price } } or { remove: id }. */
const alertsShown = async (id) => ({
  alerts: (await awaited.get(id)).map(({ setDay, ...a }) => ({ ...a, price: priceAlerts.askedNow({ ...a, setDay }, data?.series[a.symbol]?.splits), hitAt: a.hitAt ? new Date(a.hitAt).toISOString() : null })),
});
const answerPriceAlerts = (req, send) =>
  answerOwn(req, send, {
    what: "Your price alerts",
    read: alertsShown,
    async change(id, input) {
      if (typeof input.remove === "string") await awaited.remove(id, input.remove);
      else {
        const day = data?.series.SPY?.dates.at(-1);
        await awaited.add(id, priceAlerts.make(input.add, await awaited.get(id), { known: (s) => KNOWN.has(s), priceOf: (s) => (day && seriesOf(s)?.closes.at(-1)) || null, day }));
      }
      return alertsShown(id);
    },
  });

// ---------- the same for everyone ----------

let callsAt = 0; // the scan they were worked out from
let calls = null;
/** Every past buy and sell, worked out once a scan. */
function callsNow() {
  const p = cache.payload;
  if (!p || !data?.series.SPY) refuse(503, "The app has just started and is still loading prices. Try again in a few minutes.");
  const rule = ruleOf(p.model.basket);
  if (!rule) return { calls: null };
  if (callsAt !== cache.at) {
    const { snapshots, leftOut } = track.comparable(p.stocks.map((s) => s.symbol));
    calls = { ...rule, leftOut, ...pastCalls({ ...rule, snapshots, calendar: data.series.SPY.dates, seriesOf, stocks: usableStocks() }) };
    callsAt = cache.at;
  }
  return calls;
}

/** For the signed-in only, though it is the same for all of them. */
async function answerShared(req, send, work) {
  const user = auth.required ? auth.userOf(req) : { id: "local" };
  if (!user) return send(401, { error: "Sign in first.", signIn: true });
  try {
    return send(200, await work(new URL(req.url, "http://localhost").searchParams, user));
  } catch (e) {
    if (e.shown) return send(e.status, { error: e.message });
    console.error("not answered:", e.message);
    return send(500, { error: "This could not be worked out just now." });
  }
}
const refuse = (status, message, more) => {
  throw Object.assign(new Error(message), { status, shown: true, ...more });
};
const answerInsiders = (req, send) =>
  answerShared(req, send, (q, user) => {
    const symbol = q.get("symbol") || "";
    if (!KNOWN.has(symbol)) refuse(404, "That is not a stock this app has.");
    if (!insiders.enabled()) refuse(404, "Reports to the SEC are not set up here.");
    return insiders.get(symbol, user.id);
  });

// ---------- notifications ----------

// the app's key is made from the secret of the sessions, so there is nothing to set up
const push = pushing.createPush({ store: devices, seed: () => auth.sign("push"), contact: APP_URL.startsWith("https:") ? APP_URL : "https://mystockradar.onrender.com" });
const pushed = alerts.createSender({
  store: devices,
  most: 2000,
  async deliver(row, day, lines) {
    const { sent, failed } = await push.sendAll(row.userId, alerts.note(day, lines), row);
    // its service does not answer now: tried again, up to a limit; a device that is gone is not
    if (!sent) throw Object.assign(new Error("no device took it"), failed ? { later: true } : { letter: true });
  },
});

/**
 * /api/push: { key, me, devices }, the app's public key, a mark of the person,
 * by which a browser knows for whom it was turned on, and a fingerprint of each
 * address kept, by which it finds its own.
 *   PUT  { add: subscription }, { remove: endpoint } or { test: true }: the last answers { sent } too
 */
const pushShown = async (id) => ({ key: push.publicKey(), me: auth.sign(`device|${id}`).slice(0, 16), devices: ((await devices.get(id))?.devices || []).map((d) => crypto.createHash("sha256").update(d.endpoint).digest("base64url")) });
const answerPush = (req, send) =>
  answerOwn(req, send, {
    what: "Notifications",
    read: pushShown,
    async change(id, input) {
      if (input.test === true) {
        const sent = await push.send(id, { title: "Stock Radar", body: "Notifications work on this device.", tag: "test" });
        return { ...(await pushShown(id)), sent };
      }
      if (input.add) {
        await push.add(id, input.add);
        pushed.again();
      } else if (typeof input.remove === "string") await push.drop(id, input.remove);
      else refuse(400, "The request could not be read.");
      return pushShown(id);
    },
  });

/** Prices someone waits for, against those of the scan just made. */
const MOST_PRICE_MAILS = 60; // a day, of what the mail service sends
let priceMails = { day: null, n: 0 };
const watchPrices = priceAlerts.createWatch({
  store: awaited,
  pricesOf: async (symbols) => new Map(symbols.map((s) => [s, seriesOf(s)]).filter(([, s]) => s && isCurrent(s)).map(([symbol, s]) => [symbol, s.closes.at(-1)])),
  splitsOf: (symbol) => data.series[symbol]?.splits,
  async tell(userId, message) {
    // it is on their list in the app either way
    push.sendSurely(userId, message).catch((e) => console.error("price alert not pushed:", e.message));
    if (!mail.on) return;
    try {
      const row = await alerted.get(userId);
      const day = new Date().toISOString().slice(0, 10);
      if (priceMails.day !== day) priceMails = { day, n: 0 };
      if (!row || priceMails.n >= MOST_PRICE_MAILS) return;
      priceMails.n++;
      await mail.send({ to: row.email, subject: message.title, text: `${message.title}.\n\n${message.body}\n\nThe app: ${APP_URL}\n\nTurn these emails off: ${offUrl(userId)}` });
    } catch (e) {
      console.error("price alert not mailed:", e.message);
    }
  },
});

// ---------- email alerts ----------

const FILINGS_WAIT_S = 60 * 60; // after a start the dates of results take minutes to load: longer than this they are not waited for
const offUrl = (userId) => `${APP_URL}/api/alerts/off?u=${encodeURIComponent(userId)}&s=${auth.sign(`alerts-off|${userId}`)}`;
const sender = alerts.createSender({ store: alerted, mail, urls: (userId) => ({ appUrl: APP_URL, offUrl: offUrl(userId) }) });

/**
 * Sends what the last completed trading day brought, to those who asked for it.
 * Called after every scan and every few minutes: it does the work once a day,
 * once the closing prices are final, or when the host wakes the app the next morning.
 */
function sendAlerts() {
  const p = cache.payload;
  if (!auth.required || !p || !data || p.liveBar || p.marketState === "open" || !settled(p.asOf, Date.parse(p.pricesAt)) || p.freshInfo.loading || p.backupPrices?.noDividends) return;
  if (p.filings.loading && process.uptime() < FILINGS_WAIT_S) return;
  const rule = ruleOf(p.model.basket);
  let before;
  const about = async (userId) => {
    const [mine, symbols] = await Promise.all([held.get(userId), followed.get(userId)]);
    before ??= track.orderBefore(p.asOf, p.stocks.map((s) => s.symbol)) || false;
    return { held: described(mine.holdings, []), followed: symbols, stocks: p.stocks, unranked: p.unranked, before: before || null, rule };
  };
  for (const [how, one] of [["email", sender], ["notification", pushed]]) {
    one.run(p.asOf, about).then((n) => n && console.log(`alerts for ${p.asOf} by ${how}: ${n} sent`), (e) => console.error(`alerts by ${how} failed:`, e.message));
  }
}

/**
 * /api/alerts, for whoever is signed in; all answer { on, codeSent? }:
 *   GET
 *   PUT  { on: false }, or { on: true }. An address nobody has confirmed is
 *        sent a code first, and then { on: true, code } turns them on.
 */
async function answerAlerts(req, send) {
  if (!auth.required || !mail.on) return send(404, { error: "Email is not set up." });
  const session = auth.userOf(req);
  if (!session) return send(401, { error: "Sign in to get alerts.", signIn: true });
  try {
    if (!["GET", "HEAD", "PUT"].includes(req.method)) return send(405, { error: "use GET or PUT" }, { Allow: "GET, HEAD, PUT" });
    const changing = req.method === "PUT";
    if (changing && !auth.sentByApp(req)) return send(403, { error: "This request was not sent by the app." });
    if (changing && changesTooOften(session.id)) return send(429, { error: "Too many changes just now. Try again in a few minutes." });
    const input = changing ? await auth.readJson(req) : null;
    const [user, row] = await Promise.all([auth.current(session), alerted.get(session.id)]);
    if (!user) return send(401, GONE, auth.forget(req));
    if (!changing) return send(200, { on: !!row });
    if (typeof input.on !== "boolean") return send(400, { error: "The request could not be read." });
    if (!input.on) {
      await alerted.remove(user.id);
      return send(200, { on: false });
    }
    if (!row && !user.sub) {
      if (input.code == null) {
        auth.countCode(user.email, auth.visitorOf(req));
        try {
          await auth.sendCode("alerts", user, user.email, { subject: "Your Stock Radar code", before: "To get email alerts from Stock Radar at this address, type this code:" });
        } catch (e) {
          console.error("code not sent:", e.message);
          return send(503, { error: "The email could not be sent. Try again later." });
        }
        return send(200, { on: false, codeSent: true });
      }
      auth.checkCode("alerts", user, user.email, input.code);
    }
    await alerted.add(user.id, user.email);
    sender.again();
    sendAlerts();
    return send(200, { on: true });
  } catch (e) {
    if (e.shown) return send(e.status, { error: e.message });
    console.error("alerts not changed:", e.message);
    return send(503, { error: "Your alerts cannot be reached just now. Try again in a minute." });
  }
}

/** The link in every alert: works without signing in, for the account its signature is for. */
async function answerAlertsOff(req, res) {
  const page = (status, html) => {
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    res.end(html);
  };
  const q = new URL(req.url, "http://localhost").searchParams;
  const userId = q.get("u") || "";
  const [got, want] = [Buffer.from(q.get("s") || ""), Buffer.from(auth.sign(`alerts-off|${userId}`))];
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return page(400, "This link is not complete. Copy the whole link from the email.");
  if (req.method !== "POST") return page(200, alerts.offPage(false));
  req.resume();
  try {
    await alerted.remove(userId);
  } catch (e) {
    console.error("alerts not turned off:", e.message);
    return page(503, "This did not work just now. Try again in a minute.");
  }
  return page(200, alerts.offPage(true));
}

// ---------- one stock's prices ----------

/**
 * Daily closes on today's share basis, oldest first, and the S&P 500 fund's on
 * the same days (null where it has none): { symbol, dates, closes, index }.
 * Read from memory when asked for: with the ranking they would be 25 MB.
 */
function historyOf(symbol, series) {
  const s = series[symbol];
  if (!s?.dates?.length || s.disputed) return null;
  const short = (v) => (v > 0 ? +v.toPrecision(6) : null);
  const spy = series.SPY;
  const at = new Map(spy?.dates.map((d, i) => [d, i]));
  return { symbol, dates: s.dates, closes: Array.from(s.closes, short), index: s.dates.map((d) => short(spy?.closes[at.get(d)])) };
}

function answerHistory(req, send) {
  if (auth.required && !auth.userOf(req)) return send(401, { error: "Sign in to see prices.", signIn: true });
  const symbol = new URL(req.url, "http://localhost").searchParams.get("symbol") || "";
  if (!KNOWN.has(symbol)) return send(404, { error: "That is not a stock this app has." });
  if (!data) return send(503, { error: "Prices are still being loaded." });
  const found = historyOf(symbol, data.series);
  return found ? send(200, found) : send(404, { error: `There is no usable price history for ${symbol} just now.` });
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

function sendJson(req, res, status, obj, extra) {
  const body = Buffer.from(JSON.stringify(obj));
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    ...extra,
  };
  // brotli makes the ranking a fifth smaller than gzip, in the same time
  const encoding = body.length > 1024 && ["br", "gzip"].find((e) => new RegExp(`\\b${e}\\b(?!\\s*;\\s*q=0(\\.0*)?\\s*(,|$))`).test(req.headers["accept-encoding"] || ""));
  if (encoding) {
    const pack = encoding === "br" ? (done) => zlib.brotliCompress(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } }, done) : (done) => zlib.gzip(body, done);
    pack((err, zipped) => {
      if (err) {
        res.writeHead(status, headers);
        res.end(body);
        return;
      }
      res.writeHead(status, { ...headers, "Content-Encoding": encoding, Vary: "Accept-Encoding" });
      res.end(zipped);
    });
    return;
  }
  res.writeHead(status, headers);
  res.end(body);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
    res.end();
  });
});

async function handle(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  // no other site may show this one inside itself, and so trick someone into a click here
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  // anything can arrive here ("//", "/%"); nothing a visitor sends may stop the server
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (pathname.includes("\0")) throw new Error("bad path");
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("Bad request");
    return;
  }
  if (pathname.startsWith("/api/auth/")) {
    await auth.handle(req, pathname, (status, obj, extra) => sendJson(req, res, status, obj, extra));
    return;
  }
  if (pathname === "/api/holdings") {
    await answerHoldings(req, (status, obj, extra) => sendJson(req, res, status, obj, extra));
    return;
  }
  if (pathname === "/api/alerts/off") {
    await answerAlertsOff(req, res);
    return;
  }
  if (pathname === "/api/alerts") {
    await answerAlerts(req, (status, obj, extra) => sendJson(req, res, status, obj, extra));
    return;
  }
  if (pathname === "/api/follow") {
    await answerFollow(req, (status, obj, extra) => sendJson(req, res, status, obj, extra));
    return;
  }
  const own = { "/api/practice": answerPractice, "/api/gains": answerGains, "/api/price-alerts": answerPriceAlerts, "/api/push": answerPush }[pathname];
  if (own) {
    await own(req, (status, obj, extra) => sendJson(req, res, status, obj, extra));
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return;
  }

  if (pathname === "/api/screen") {
    if (auth.required && !auth.userOf(req)) {
      sendJson(req, res, 401, { error: "Sign in to see the ranking.", signIn: true });
      return;
    }
    try {
      sendJson(req, res, 200, await getScreen());
    } catch (e) {
      sendJson(req, res, 502, { error: e.message });
    }
    return;
  }

  if (pathname === "/api/history") {
    answerHistory(req, (status, obj, extra) => sendJson(req, res, status, obj, extra));
    return;
  }

  if (pathname === "/api/calls") {
    await answerShared(req, (status, obj, extra) => sendJson(req, res, status, obj, extra), callsNow);
    return;
  }

  if (pathname === "/api/insiders") {
    await answerInsiders(req, (status, obj, extra) => sendJson(req, res, status, obj, extra));
    return;
  }

  if (pathname === "/api/health") {
    sendJson(req, res, 200, {
      ok: true,
      hasData: !!cache.payload,
      asOf: cache.payload?.asOf || null,
      generatedAt: cache.payload?.generatedAt || null,
      refreshing: !!inflight,
      lastError: lastError ? lastError.message : null,
      backupPrices: { source: backup.NAME, reachable: backup.checked()?.ok ?? null, checkedAt: backup.checked()?.at || null, inUse: cache.payload?.backupPrices?.symbols.length || 0 },
      filings: cache.payload?.filings
        ? { enabled: cache.payload.filings.enabled, covered: cache.payload.filings.covered }
        : null,
      signIn: auth.status(),
      mail: mail.status(),
      push: push.status(),
      resultsDates: cache.payload ? cache.payload.stocks.filter((s) => s.earningsInDays != null).length : 0, // stocks with one: alerts need them
      ratingsCopy: relay ? relay.status() : null,
      awake: awake.url ? { answeredAt: awake.answeredAt, error: awake.error } : null,
      lastRanking: lastScan ? lastScan.status() : null,
      // the host stops a server that needs more than 512 MB; a start nobody asked for is the sign of it
      memory: { peakMb: peakMb(), tuned: ["MALLOC_ARENA_MAX", "MALLOC_MMAP_THRESHOLD_", "MALLOC_TRIM_THRESHOLD_"].every((k) => process.env[k]), startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString() },
      stray: stray && { at: new Date(stray.at).toISOString(), error: stray.error },
      earlier: runs ? runs.status() : null,
      trackRecord: trackCloud ? trackCloud.status() : { kept: DISK_LASTS ? "file" : "memory" },
    });
    return;
  }

  if (pathname.startsWith("/api/")) {
    sendJson(req, res, 404, { error: "not found" });
    return;
  }

  let filePath = pathname === "/" ? "/index.html" : pathname;
  filePath = path.normalize(filePath).replace(/^(\.\.[\/\\])+/, "");
  const full = path.join(STATIC_DIR, filePath);
  if (full !== STATIC_DIR && !full.startsWith(STATIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(full, (err, body) => {
    if (err && filePath.startsWith("/assets/")) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }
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
}

if (require.main === module) {
  // work in the background that fails unseen must not take the site down with it ...
  process.on("unhandledRejection", (e) => {
    stray = { at: Date.now(), error: placeOf(e) };
    console.error("failed in the background:", e);
  });
  // ... but after an error in the middle of something nothing can be trusted: the host starts a new server
  process.on("uncaughtException", (e) => {
    console.error("the server stops:", e);
    setTimeout(() => process.exit(1), 5000);
    Promise.resolve(runs?.seen(`failed: ${placeOf(e)}`)).then(() => process.exit(1));
  });
  server.listen(PORT, () => {
    console.log(`Stock Radar running at http://localhost:${PORT}`);
    // the track record first: it comes back long before the prices are in
    if (trackCloud) trackCloud.restore().catch((e) => console.error("track record not restored:", e.message));
    if (relay) relay.look();
    if (lastScan) lastScan.restore();
    if (runs) runs.seen();
    // warm the cache so the first visitor doesn't wait for the full download
    refresh().catch((e) => console.error("initial scan failed:", e.message));
    backup.check(); // so /api/health can tell whether it answers from this host
    setInterval(() => {
      // a failure counts as a look too, or it would be repeated every few minutes
      const [now, scannedAt] = [Date.now(), Math.max(cache.at, lastErrorAt)];
      if (!inflight && (scanDue(now, scannedAt) || (auth.required && closeDue(cache.payload, now, scannedAt, edgar.stamp() !== cache.fundStamp)))) refresh().catch((e) => console.error("scan failed:", e.message));
      sendAlerts();
    }, 5 * 60 * 1000).unref();
    setInterval(stayAwake, 60 * 1000).unref();
    if (runs) setInterval(() => runs.seen(), 60 * 1000).unref();
  });
  // on a deploy, finish the answers in progress before leaving; the host waits 30 seconds
  process.on("SIGTERM", () => {
    leaving = true;
    const closed = new Promise((done) => server.close(done));
    server.closeIdleConnections();
    Promise.all([closed, runs?.seen("asked to stop")]).then(() => process.exit(0));
    setTimeout(() => process.exit(0), 25000).unref();
  });
}

module.exports = { runScreen, getScreen, scanDue, closeDue, wakeDue, mergeRecent, sessionInfo, pctileBySym, attachFreshInfo, historyOf, server, WATCHLIST };
