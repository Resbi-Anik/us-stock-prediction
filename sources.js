/**
 * Real-world info layer — analyst, estimate, earnings and news data from free,
 * keyless Yahoo Finance endpoints.
 *
 * Two very different kinds of data live here, and the app treats them
 * differently on purpose:
 *
 *  A. ANALYST HISTORY (getAnalystHistory) — every dated broker rating and
 *     price-target change for each stock, going back years. Because each
 *     event carries its date, the engine can rebuild what analysts thought on
 *     any past day and BACK-TEST the signal (see engine.js). Refreshed about
 *     once a day and cached on disk.
 *
 *  B. LIVE SNAPSHOT (getFreshInfo) — what is true right now: EPS-estimate
 *     revisions, the latest earnings surprise, consensus / target /
 *     short-interest / valuation facts, and the NEWS layer (news.js: company
 *     and market headlines from established newsrooms, scored for events).
 *
 * Everything degrades gracefully: any symbol, or a whole layer, may come back
 * empty (network hiccup, consent wall, datacenter IP blocked from the crumb
 * endpoint) and the app keeps ranking on whatever is left.
 */

const { httpGet, getSession, quoteSummary, mapWithConcurrency } = require("./yahoo.js");
const store = require("./store.js");
const news = require("./news.js");

const FRESH_TTL_MS = 30 * 60 * 1000; // live snapshot refresh
const HISTORY_TTL_MS = 20 * 60 * 60 * 1000; // analyst history refresh (~daily)
const HISTORY_FILE = "analyst-history.json";
const HISTORY_YEARS = 11;
const MIN_ANALYSTS = 3; // below this, consensus/target are too noisy to use
const DAY_MS = 86400000;

/** Yahoo wraps numbers as {raw, fmt}; missing ones arrive as {}. */
const num = (v) => {
  const x = v != null && typeof v === "object" ? v.raw : v;
  return typeof x === "number" && Number.isFinite(x) ? x : null;
};
const round = (v, d = 2) => (v == null ? null : +v.toFixed(d));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------- A. dated analyst history (back-testable) ----------

let history = null; // { fetchedAt (ms), bySymbol: {SYM: [{ts, firm, grade, action, pt, prior}]} }
let historyInflight = null;

const packEvent = (e) => [Math.round(e.ts / 1000), e.firm, e.grade, e.action, e.pt, e.prior];
const unpackEvent = (a) => ({
  ts: a[0] * 1000, firm: a[1], grade: a[2], action: a[3], pt: a[4], prior: a[5],
});

function loadHistoryFromDisk() {
  const raw = store.readJson(HISTORY_FILE);
  if (!raw || !raw.bySymbol) return null;
  const bySymbol = {};
  for (const [sym, arr] of Object.entries(raw.bySymbol)) bySymbol[sym] = arr.map(unpackEvent);
  return { fetchedAt: raw.fetchedAt || 0, bySymbol };
}

function saveHistoryToDisk(h) {
  const bySymbol = {};
  for (const [sym, arr] of Object.entries(h.bySymbol)) bySymbol[sym] = arr.map(packEvent);
  store.writeJson(HISTORY_FILE, { fetchedAt: h.fetchedAt, bySymbol });
}

async function fetchGradeHistory(symbol) {
  const out = await quoteSummary(symbol, ["upgradeDowngradeHistory"]);
  const rows = out?.upgradeDowngradeHistory?.history;
  if (!Array.isArray(rows)) return null;
  const minTs = Date.now() - HISTORY_YEARS * 365 * DAY_MS;
  const events = [];
  for (const h of rows) {
    const ts = num(h.epochGradeDate) * 1000;
    if (!ts || ts < minTs || !h.firm) continue;
    events.push({
      ts,
      firm: h.firm,
      grade: h.toGrade || null,
      action: h.action || null,
      pt: num(h.currentPriceTarget) > 0 ? num(h.currentPriceTarget) : null,
      prior: num(h.priorPriceTarget) > 0 ? num(h.priorPriceTarget) : null,
    });
  }
  return events.sort((a, b) => a.ts - b.ts);
}

async function refreshHistory(symbols, previous) {
  await getSession(); // throws on hosts where the crumb endpoint is blocked
  const arr = await mapWithConcurrency(symbols, 4, fetchGradeHistory);
  const bySymbol = {};
  let got = 0;
  symbols.forEach((sym, i) => {
    const ev = Array.isArray(arr[i]) ? arr[i] : null;
    if (ev && ev.length) {
      bySymbol[sym] = ev;
      got++;
    } else if (previous?.bySymbol[sym]) {
      bySymbol[sym] = previous.bySymbol[sym]; // keep yesterday's copy for this name
    }
  });
  if (!got) throw new Error("no analyst history returned");
  const h = { fetchedAt: Date.now(), bySymbol };
  saveHistoryToDisk(h);
  return h;
}

/**
 * Dated analyst rating / price-target history for the universe.
 * Never throws: falls back to the last good copy (memory, then disk), then to
 * an empty map — in which case the engine simply ranks without it.
 */
async function getAnalystHistory(symbols) {
  if (!history) history = loadHistoryFromDisk();
  if (history && Date.now() - history.fetchedAt < HISTORY_TTL_MS) return history;
  if (!historyInflight) {
    historyInflight = refreshHistory(symbols, history)
      .then((h) => (history = h))
      .catch(() => {
        // retry in ~30 min rather than on every screen refresh
        if (history) history.fetchedAt = Date.now() - HISTORY_TTL_MS + 30 * 60 * 1000;
        else history = { fetchedAt: Date.now() - HISTORY_TTL_MS + 30 * 60 * 1000, bySymbol: {} };
        return history;
      })
      .finally(() => {
        historyInflight = null;
      });
  }
  return historyInflight;
}

// ---------- B. live snapshot: consensus, estimates, earnings, key stats ----------

const LIVE_MODULES = [
  "financialData",
  "recommendationTrend",
  "calendarEvents",
  "earningsTrend",
  "earningsHistory",
  "defaultKeyStatistics",
  "summaryDetail",
];

function parseAnalyst(out) {
  const fin = out.financialData || {};
  const count = num(fin.numberOfAnalystOpinions) ?? 0;
  const recMean = num(fin.recommendationMean);
  if (count < MIN_ANALYSTS || recMean == null) return null;
  const price = num(fin.currentPrice);
  const target = num(fin.targetMeanPrice);
  const analyst = {
    recMean: round(recMean), // 1 strong buy … 5 sell
    recKey: fin.recommendationKey || null,
    count,
    targetMeanPrice: round(target),
    targetLowPrice: round(num(fin.targetLowPrice)),
    targetHighPrice: round(num(fin.targetHighPrice)),
    targetUpsidePct: target != null && price > 0 ? round((target / price - 1) * 100, 1) : null,
    revisionDelta: null, // buy-share change vs 1 month ago, in pct points
  };
  const trend = out.recommendationTrend?.trend || [];
  const buyShare = (t) => {
    if (!t) return null;
    const tot = t.strongBuy + t.buy + t.hold + t.sell + t.strongSell;
    return tot >= 5 ? (t.strongBuy + t.buy) / tot : null;
  };
  const a = buyShare(trend.find((t) => t.period === "0m"));
  const b = buyShare(trend.find((t) => t.period === "-1m"));
  if (a != null && b != null) analyst.revisionDelta = round((a - b) * 100, 1);
  return analyst;
}

/**
 * EPS-estimate revisions over the last 30 days — the freshest read on whether
 * analysts are raising or cutting their numbers.
 *  breadth  (up - down) / (up + down) revisions, -1..1
 *  chg30Pct mean % change of the consensus EPS estimate (current & next FY)
 */
function parseEstimates(out) {
  const trend = out.earningsTrend?.trend;
  if (!Array.isArray(trend) || !trend.length) return null;
  const by = Object.fromEntries(trend.map((t) => [t.period, t]));
  let up = 0;
  let down = 0;
  for (const p of ["0q", "0y"]) {
    up += num(by[p]?.epsRevisions?.upLast30days) || 0;
    down += num(by[p]?.epsRevisions?.downLast30days) || 0;
  }
  const chgs = [];
  for (const p of ["0y", "+1y"]) {
    const cur = num(by[p]?.epsTrend?.current);
    const ago = num(by[p]?.epsTrend?.["30daysAgo"]);
    if (cur != null && ago != null && Math.abs(ago) >= 0.05) {
      chgs.push(clamp(((cur - ago) / Math.abs(ago)) * 100, -50, 50));
    }
  }
  if (up + down < 3 && !chgs.length) return null;
  return {
    up30: up,
    down30: down,
    breadth: up + down >= 3 ? round((up - down) / (up + down)) : null,
    chg30Pct: chgs.length ? round(chgs.reduce((s, v) => s + v, 0) / chgs.length, 1) : null,
    growthNextYearPct: num(by["+1y"]?.growth) != null ? round(num(by["+1y"].growth) * 100, 1) : null,
  };
}

/** Latest reported quarter's EPS surprise and the 4-quarter beat record. */
function parseSurprise(out) {
  const rows = (out.earningsHistory?.history || [])
    .map((h) => ({ q: num(h.quarter), s: num(h.surprisePercent) }))
    .filter((h) => h.q != null && h.s != null)
    .sort((a, b) => a.q - b.q);
  if (!rows.length) return null;
  const last = rows[rows.length - 1];
  return {
    lastPct: round(clamp(last.s * 100, -200, 200), 1),
    quarter: new Date(last.q * 1000).toISOString().slice(0, 10),
    beats: rows.filter((h) => h.s > 0).length,
    quarters: rows.length,
  };
}

function parseStats(out) {
  const ks = out.defaultKeyStatistics || {};
  const fin = out.financialData || {};
  const sd = out.summaryDetail || {};
  const pct = (v) => (num(v) != null ? round(num(v) * 100, 1) : null);
  const stats = {
    marketCap: num(sd.marketCap),
    forwardPE: round(num(ks.forwardPE) ?? num(sd.forwardPE), 1),
    trailingPE: round(num(sd.trailingPE), 1),
    pegRatio: round(num(ks.pegRatio)),
    beta: round(num(ks.beta) ?? num(sd.beta)),
    dividendYieldPct: pct(sd.dividendYield),
    shortPctFloat: pct(ks.shortPercentOfFloat),
    revenueGrowthPct: pct(fin.revenueGrowth),
    earningsGrowthPct: pct(fin.earningsGrowth),
    profitMarginPct: pct(fin.profitMargins),
  };
  return Object.values(stats).some((v) => v != null) ? stats : null;
}

async function fetchLive(symbol) {
  const out = await quoteSummary(symbol, LIVE_MODULES);
  if (!out) return null;
  const eRaw = out.calendarEvents?.earnings?.earningsDate?.[0];
  const eTs = num(eRaw);
  return {
    analyst: parseAnalyst(out),
    estimates: parseEstimates(out),
    surprise: parseSurprise(out),
    stats: parseStats(out),
    earningsDate: eTs ? new Date(eTs * 1000).toISOString().slice(0, 10) : null,
  };
}

// ---------- crumb-free fallback: Yahoo insights (single research provider) ----------
//
// Some datacenter IPs (e.g. Render/AWS) get 429 on the crumb endpoint itself,
// killing quoteSummary. The insights endpoint needs no crumb and carries one
// research provider's rating + price target (typically Argus). Coarser than
// consensus — no analyst count, estimates, or earnings date — but combined
// with news sentiment it keeps a live tilt alive on such hosts.

const RATING_MAP = {
  strong_buy: 1, buy: 2, overweight: 2, outperform: 2, hold: 3, neutral: 3,
  underperform: 4, underweight: 4, sell: 5, strong_sell: 5,
};

async function fetchInsights(symbol) {
  const res = await httpGet(
    `https://query1.finance.yahoo.com/ws/insights/v2/finance/insights?symbol=${encodeURIComponent(symbol)}`
  );
  if (res.status !== 200) return null;
  let rec = null;
  try {
    rec = JSON.parse(res.body)?.finance?.result?.recommendation || null;
  } catch {
    return null;
  }
  const key = rec?.rating ? rec.rating.toLowerCase().replace(/\s+/g, "_") : null;
  const recMean = key ? RATING_MAP[key] : null;
  if (recMean == null) return null;
  return {
    analyst: {
      recMean,
      recKey: key,
      count: 1,
      provider: (rec.provider || "research").split(" ")[0], // "Argus Research" -> "Argus"
      targetMeanPrice: rec.targetPrice != null ? round(+rec.targetPrice) : null,
      targetUpsidePct: null, // server computes this against the stock's own price
      revisionDelta: null,
    },
    estimates: null,
    surprise: null,
    stats: null,
    earningsDate: null,
  };
}

/** Full snapshot via quoteSummary when the session works; insights fallback otherwise. */
async function fetchLiveInfo(symbol, haveSession) {
  if (haveSession) {
    try {
      const a = await fetchLive(symbol);
      if (a && (a.analyst || a.estimates || a.earningsDate)) return a;
    } catch {
      /* fall through to insights */
    }
  }
  return fetchInsights(symbol);
}

// ---------- the cached live layer ----------

let cache = { at: 0, payload: null };
let inflight = null;

async function buildFreshInfo(symbols, names) {
  // Session first, so the per-symbol fetches don't each race the handshake.
  const haveSession = await getSession().then(() => true).catch(() => false);

  const [liveArr, newsArr, market] = await Promise.all([
    mapWithConcurrency(symbols, 5, (sym) => fetchLiveInfo(sym, haveSession)),
    mapWithConcurrency(symbols, 6, (sym) => news.fetchCompanyNews(sym, names[sym])),
    news.fetchMarketNews().catch(() => null),
  ]);

  const bySymbol = {};
  const coverage = { analyst: 0, estimates: 0, surprise: 0, news: 0 };
  symbols.forEach((sym, i) => {
    const a = liveArr[i] && !liveArr[i].error ? liveArr[i] : null;
    const n = newsArr[i] && !newsArr[i].error ? newsArr[i] : null;
    if (!a && !n) return;
    bySymbol[sym] = {
      analyst: a?.analyst || null,
      estimates: a?.estimates || null,
      surprise: a?.surprise || null,
      stats: a?.stats || null,
      earningsDate: a?.earningsDate || null,
      news: n || null,
    };
    if (a?.analyst) coverage.analyst++;
    if (a?.estimates) coverage.estimates++;
    if (a?.surprise) coverage.surprise++;
    if (n) coverage.news++;
  });
  if (!Object.keys(bySymbol).length) throw new Error("live layer empty");

  return {
    fetchedAt: new Date().toISOString(),
    mode: haveSession ? "consensus" : "fallback",
    coverage,
    // how many companies' news came from the listed publishers vs the fallback feed
    newsVia: newsArr.reduce((acc, n) => {
      if (n && !n.error && n.via) acc[n.via] = (acc[n.via] || 0) + 1;
      return acc;
    }, {}),
    marketNews: market,
    bySymbol,
  };
}

/**
 * Live snapshot for the universe, cached ~30 min. Never throws; on total
 * failure returns the last good copy, or an empty layer.
 * names: { SYM: "Company name" } — improves headline relevance filtering.
 */
async function getFreshInfo(symbols, names = {}) {
  if (cache.payload && Date.now() - cache.at < FRESH_TTL_MS) return cache.payload;
  if (!inflight) {
    inflight = buildFreshInfo(symbols, names)
      .then((payload) => {
        cache = { at: Date.now(), payload };
        return payload;
      })
      .catch(() => {
        const fallback = cache.payload || {
          fetchedAt: null,
          mode: "none",
          coverage: { analyst: 0, estimates: 0, surprise: 0, news: 0 },
          bySymbol: {},
        };
        // brief negative cache so a dead network doesn't hammer the endpoints
        cache = { at: Date.now() - FRESH_TTL_MS + 2 * 60 * 1000, payload: fallback };
        return fallback;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

module.exports = {
  getFreshInfo,
  getAnalystHistory,
  MIN_ANALYSTS,
  // exported for tests
  parseEstimates,
  parseSurprise,
};
