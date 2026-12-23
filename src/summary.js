const TIER_QUANTILE = 0.2;

/**
 * Re-rank a (possibly filtered) set of stocks by the final score (validated
 * rank blended with the live tilt) and assign rank / percentile / tier
 * locally, so the Shariah filter re-ranks within its own universe instead of
 * showing global ranks. Returns new objects (does not mutate the payload).
 */
export function rankAndTier(stocks) {
  const score = (s) => s.compositeScore ?? s.validatedPct ?? 0;
  const sorted = [...stocks].sort((a, b) => score(b) - score(a));
  const N = sorted.length;
  const cut = Math.max(1, Math.round(N * TIER_QUANTILE));
  return sorted.map((s, i) => ({
    ...s,
    rank: i + 1,
    rankTotal: N,
    rankPct: N > 1 ? Math.round(((N - 1 - i) / (N - 1)) * 100) : 50,
    verdict: i < cut ? "BUY" : i >= N - cut ? "SELL" : "HOLD",
  }));
}

const ALIASES = {
  GOOGL: "google youtube", META: "facebook instagram whatsapp", "BRK-B": "berkshire brkb", JPM: "jp morgan chase",
  MCD: "mcdonalds", KO: "coke", JNJ: "johnson and johnson j&j", RTX: "raytheon", GE: "general electric", PG: "procter and gamble",
};
const plain = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const wordsOf = (v) => String(v || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const FILLER = new Set(["stock", "stocks", "share", "shares", "price", "inc", "corp", "co", "company", "nasdaq", "nyse", "the", "and"]);
/**
 * Symbol, company name or everyday name, ignoring spaces and punctuation; or
 * several of them together ("Apple (AAPL)", "NASDAQ:AAPL", "AMZN stock").
 */
export function matchesQuery(s, query) {
  const q = plain(query);
  const texts = [s.symbol, s.name, ALIASES[s.symbol]];
  if (!q || texts.some((v) => plain(v).includes(q))) return true;
  const typed = wordsOf(query).filter((w) => !FILLER.has(w));
  const own = texts.flatMap(wordsOf);
  return typed.length > 0 && typed.every((w) => own.some((o) => o.startsWith(w)));
}

/** Matches, best first: the exact symbol, then symbols and words that start with the query. */
export function searchStocks(stocks, query) {
  const q = plain(query);
  if (!q) return [];
  const score = (s) => {
    if (plain(s.symbol) === q || wordsOf(query).includes(plain(s.symbol))) return 0;
    const names = [s.name, ALIASES[s.symbol]].map((v) => String(v || "").toLowerCase());
    if (names.some((v) => plain(v).startsWith(q) || v.split(/\s+/).some((w) => plain(w) === q))) return 1;
    if (plain(s.symbol).startsWith(q)) return 2;
    if (names.some((v) => v.split(/\s+/).some((w) => plain(w).startsWith(q)))) return 3;
    return 4;
  };
  return stocks
    .filter((s) => matchesQuery(s, query))
    .map((s) => ({ s, k: score(s) }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.s);
}

export function buildSummary(ranked) {
  const buys = ranked.filter((s) => s.verdict === "BUY");
  const sells = ranked.filter((s) => s.verdict === "SELL");
  const avg = (pick) =>
    ranked.length ? +(ranked.reduce((a, s) => a + (pick(s) || 0), 0) / ranked.length).toFixed(1) : null;
  return {
    topRanked: buys.length,
    bottomRanked: sells.length,
    neutrals: ranked.length - buys.length - sells.length,
    avgExpectedRange: avg((s) => s.expectedRangePct),
    avgWeekMove: avg((s) => s.chg5d),
    top: ranked[0] || null,
  };
}
