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
 *  B. LIVE SNAPSHOT (getFreshInfo) — what is true right now and has no free
 *     history: EPS-estimate revisions, the latest earnings surprise, headline
 *     tone, plus consensus/target/short-interest/valuation facts for display.
 *     This cannot be back-tested, so it only tilts the ranking modestly and is
 *     scored forward by the live track record.
 *
 * Everything degrades gracefully: any symbol, or a whole layer, may come back
 * empty (network hiccup, consent wall, datacenter IP blocked from the crumb
 * endpoint) and the app keeps ranking on whatever is left.
 */

const { httpGet, getSession, quoteSummary, mapWithConcurrency } = require("./yahoo.js");
const store = require("./store.js");

const FRESH_TTL_MS = 30 * 60 * 1000; // live snapshot refresh
const HISTORY_TTL_MS = 20 * 60 * 60 * 1000; // analyst history refresh (~daily)
const HISTORY_FILE = "analyst-history.json";
const HISTORY_YEARS = 11;
const NEWS_WINDOW_DAYS = 7;
const NEWS_HALF_LIFE_DAYS = 3;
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

// ---------- news headlines -> lexicon sentiment ----------

const POS_RE = [
  /\b(beats?|tops?|exceed(s|ed)?|surg(e|es|ed|ing)|soar(s|ed|ing)?|jump(s|ed|ing)?|rall(y|ies|ied)|climb(s|ed|ing)?|gain(s|ed|ing)?|advanc(e|es|ed|ing)|rebound(s|ed|ing)?)\b/,
  /\b(upgrade[sd]?|rais(es?|ed|ing)|boost(s|ed)?|hik(e|es|ed)|outperform(s|ed)?|overweight|buy rating|price target raised|top pick)\b/,
  /\b(record|all-time high|breakthrough|approval|approved|wins?|won|strong|robust|bullish|upbeat|momentum|buyback|dividend (increase|hike))\b/,
  /\b(better[- ]than[- ]expected|blowout|smash(es|ed)?|accelerat(es|ed|ing))\b/,
];
const NEG_RE = [
  /\b(miss(es|ed)?|fall(s|ing)?|fell|drop(s|ped|ping)?|plung(e|es|ed|ing)|plummet(s|ed|ing)?|sink(s|ing)?|sank|tumbl(e|es|ed|ing)|slump(s|ed|ing)?|slid(e|es)?|declin(e|es|ed|ing)|los(es|ing)|crash(es|ed)?|sell-?off)\b/,
  /\b(downgrade[sd]?|cuts?|slash(es|ed)?|lower(s|ed)?|underperform(s|ed)?|underweight|sell rating|price target (cut|lowered))\b/,
  /\b(lawsuit|sue[sd]?|probe|investigation|antitrust|recall(s|ed)?|layoffs?|bankrupt(cy)?|fraud|warn(s|ing|ed)?|halt(s|ed)?|weak|bearish|short seller|delays?)\b/,
  /\b(worse[- ]than[- ]expected|guidance cut|disappoint(s|ed|ing)?)\b/,
];

function decodeEntities(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&(#39|apos);/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
}

function rssField(item, tag) {
  const m = item.match(new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`));
  return m ? decodeEntities(m[1].trim()) : null;
}

function scoreText(text) {
  const t = text.toLowerCase();
  let pos = 0;
  let neg = 0;
  for (const re of POS_RE) if (re.test(t)) pos++;
  for (const re of NEG_RE) if (re.test(t)) neg++;
  return pos > neg ? 1 : neg > pos ? -1 : 0;
}

// Names the press uses that differ from the listed company name.
const ALIASES = {
  GOOGL: ["google", "alphabet"],
  META: ["meta", "facebook", "instagram"],
  "BRK-B": ["berkshire", "buffett"],
  T: ["at&t"],
  JNJ: ["johnson & johnson", "j&j"],
  PG: ["procter"],
  KO: ["coca-cola", "coke"],
  XOM: ["exxon"],
  JPM: ["jpmorgan", "jp morgan"],
  BAC: ["bank of america"],
  GS: ["goldman"],
  MS: ["morgan stanley"],
  GE: ["ge aerospace", "general electric"],
  GM: ["general motors", "gm"],
  GD: ["general dynamics"],
  IBM: ["ibm"],
  MMM: ["3m"],
  LLY: ["eli lilly", "lilly"],
  UNH: ["unitedhealth"],
  UNP: ["union pacific"],
  UPS: ["ups", "united parcel"],
  AXP: ["american express", "amex"],
  AMT: ["american tower"],
  HD: ["home depot"],
  SPGI: ["s&p global"],
  TMUS: ["t-mobile"],
  MCD: ["mcdonald"],
  LOW: ["lowe's", "lowes"],
};
const GENERIC = new Set(["the", "inc", "corp", "corporation", "company", "group", "holdings", "plc", "and"]);

/** Lower-case phrases that mark a headline as being about this company. */
function relevanceKeys(symbol, name) {
  const keys = new Set(ALIASES[symbol] || []);
  if (symbol.length >= 3) keys.add(symbol.toLowerCase());
  if (!ALIASES[symbol] && name) {
    const first = name.toLowerCase().split(/[\s,.]+/).filter((w) => w && !GENERIC.has(w))[0];
    if (first && first.length >= 3) keys.add(first);
  }
  return [...keys];
}

function isRelevant(title, keys) {
  if (!keys.length) return true;
  const t = " " + title.toLowerCase().replace(/['’]s\b/g, "").replace(/[^a-z0-9&\- ]+/g, " ") + " ";
  // long keys may be a prefix ("exxon" in "exxonmobil"); short ones must be whole words
  return keys.some((k) => (k.length >= 5 ? t.includes(" " + k) : t.includes(" " + k + " ")));
}

/**
 * Score a set of headlines: recency-weighted net tone in [-1, 1], dampened
 * when only a couple of headlines carried any signal. Uses headlines that
 * name the company when there are enough of them (a ticker feed is full of
 * general market stories), otherwise all of them.
 *
 * heads: [{title, link, ts (ms|null), s (-1|0|1), relevant}]
 */
function summariseNews(heads, now = Date.now()) {
  if (!heads.length) return null;
  const rel = heads.filter((h) => h.relevant);
  const used = rel.length >= 3 ? rel : heads;
  let wNet = 0;
  let wAbs = 0;
  let pos = 0;
  let neg = 0;
  for (const h of used) {
    if (!h.s) continue;
    const ageDays = h.ts ? Math.max(0, (now - h.ts) / DAY_MS) : NEWS_WINDOW_DAYS / 2;
    const w = Math.pow(0.5, ageDays / NEWS_HALF_LIFE_DAYS);
    wNet += w * h.s;
    wAbs += w;
    if (h.s > 0) pos++;
    else neg++;
  }
  const classified = pos + neg;
  const ordered = [...rel, ...heads.filter((h) => !h.relevant)];
  return {
    sentiment: classified > 0 ? round((wNet / wAbs) * Math.min(1, classified / 3)) : null,
    pos,
    neg,
    total: heads.length,
    relevant: rel.length,
    headlines: ordered.slice(0, 5).map((h) => ({
      title: h.title,
      link: h.link,
      published: h.ts ? new Date(h.ts).toISOString().slice(0, 10) : null,
      tone: h.s,
    })),
  };
}

async function fetchNews(symbol, name) {
  const url = `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(
    symbol
  )}&region=US&lang=en-US`;
  const res = await httpGet(url);
  if (res.status !== 200) return null;
  const items = [...res.body.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  if (!items.length) return null;

  const cutoff = Date.now() - NEWS_WINDOW_DAYS * DAY_MS;
  const keys = relevanceKeys(symbol, name);
  const seen = new Set();
  const heads = [];
  for (const it of items) {
    const title = rssField(it, "title");
    if (!title) continue;
    const norm = title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(norm)) continue; // syndicated duplicates
    seen.add(norm);
    const pub = rssField(it, "pubDate");
    const ts = pub ? Date.parse(pub) : NaN;
    if (!Number.isNaN(ts) && ts < cutoff) continue;
    heads.push({
      title,
      link: rssField(it, "link"),
      ts: Number.isNaN(ts) ? null : ts,
      s: scoreText(title + " " + (rssField(it, "description") || "")),
      relevant: isRelevant(title, keys),
    });
  }
  return summariseNews(heads);
}

// ---------- the cached live layer ----------

let cache = { at: 0, payload: null };
let inflight = null;

async function buildFreshInfo(symbols, names) {
  // Session first, so the per-symbol fetches don't each race the handshake.
  const haveSession = await getSession().then(() => true).catch(() => false);

  const [liveArr, newsArr] = await Promise.all([
    mapWithConcurrency(symbols, 5, (sym) => fetchLiveInfo(sym, haveSession)),
    mapWithConcurrency(symbols, 6, (sym) => fetchNews(sym, names[sym])),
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
  scoreText,
  relevanceKeys,
  isRelevant,
  summariseNews,
  parseEstimates,
  parseSurprise,
};
