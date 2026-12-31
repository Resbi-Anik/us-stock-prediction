/**
 * What changed in the tested ranking since the last trading day this browser
 * showed it. No imports: the tests load this file by itself.
 *
 * Two rankings are kept: `seen`, the latest one shown, and `base`, the last one
 * of the trading day looked at before that. With one alone, the update five
 * minutes later would wipe out the changes it had just shown.
 */

const SAME_STOCKS = 0.9; // the share of stocks both lists must have: else places cannot be compared
const FAR = 0.1; // a move is worth a line from this share of all places
const SOON_DAYS = 7;

const usable = (r) => typeof r?.day === "string" && Array.isArray(r.order);

/** The memory after showing `now`, { day, rankingId, order: every symbol, best first }. */
export function remember(memory, now) {
  const seen = usable(memory?.seen) ? memory.seen : null;
  const base = usable(memory?.base) ? memory.base : null;
  if (!seen) return { seen: now, base: null };
  if (now.day < seen.day) return { seen, base }; // an older answer, after a newer one
  return { seen: now, base: now.day > seen.day ? seen : base };
}

/**
 *   base     the ranking to compare with (remember, above)
 *   now      { day, rankingId, order }
 *   shown    a Set of the symbols on screen: a filter leaves out the others in both rankings
 *   mine     a Set of the symbols held or followed
 *   n        how many picks there are
 *
 * Returns null when the two cannot be compared: no earlier one, another way of
 * ranking, or another list of stocks. Else { day, into, out, moved }, each a
 * list of { symbol, from, to }, places in the ranking with 1 the best.
 */
export function changesSince(base, now, { shown, mine, n }) {
  if (!usable(base) || base.day >= now.day || base.rankingId !== now.rankingId) return null;
  const had = new Set(base.order);
  const both = now.order.filter((s) => had.has(s)).length;
  if (!both || both < SAME_STOCKS * new Set([...base.order, ...now.order]).size) return null;
  const places = (order) => new Map(order.filter((s) => shown.has(s)).map((s, i) => [s, i + 1]));
  const before = places(base.order);
  const after = places(now.order);
  const rows = [...after].filter(([s]) => before.has(s)).map(([symbol, to]) => ({ symbol, from: before.get(symbol), to }));
  const far = Math.max(10, Math.round(after.size * FAR));
  return {
    day: base.day,
    into: rows.filter((r) => r.to <= n && r.from > n),
    out: rows.filter((r) => r.from <= n && r.to > n),
    moved: rows.filter((r) => mine.has(r.symbol) && r.from <= n === r.to <= n && Math.abs(r.to - r.from) >= far),
  };
}

/** Those of the stocks held or followed whose quarterly results are due within a week, the soonest first. */
export const resultsSoon = (stocks, mine) =>
  stocks
    .filter((s) => mine.has(s.symbol) && s.earningsInDays != null && s.earningsInDays >= 0 && s.earningsInDays <= SOON_DAYS)
    .sort((a, b) => a.earningsInDays - b.earningsInDays);
