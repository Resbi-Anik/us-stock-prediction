/**
 * What the tested routine does with a stock today, in one word. It is the rule
 * the test was run with and nothing else: hold `n` of the best-ranked stocks,
 * look at each a month after buying, keep it while it is in the top `keepTop`,
 * else replace it. Nothing is bought without a free place. No imports: the
 * tests load this file by itself.
 *
 *   "sell"  held for a month or more and no longer ranked high enough
 *   "buy"   not held, and the best-ranked for a place that is free or gets free
 *   "hold"  held: nothing to sell. Not held: good enough to keep, not to buy
 *   "pick"  not held and in the top n, but every place is taken
 *   "none"  not held, and not one to buy. It is NOT expected to fall: in the test
 *           the lowest-ranked fifth did as well as the average stock (README)
 *   null    nothing can be said
 */

/** Call -> the word for it and its colour; `order` sorts what needs doing first. */
export const CALLS = {
  sell: { label: "Sell", color: "warning", order: 0 },
  buy: { label: "Buy", color: "success", order: 1 },
  hold: { label: "Hold", order: 2 },
  pick: { label: "Top pick", order: 3 },
  none: { label: "Not a buy", order: null },
};

/**
 * symbol -> { call, place, total } for every stock ranked; a "buy" that takes
 * the place of a stock to sell names it: `insteadOf`.
 *   order  the symbols by the tested ranking, best first
 *   rule   { n, keepTop }, or null when no routine was tested: no calls then
 *   rows   plan().rows (holdings.js): what is held follows its `act` alone
 */
export function callsOf(order, rule, rows = []) {
  const held = new Map(rows.map((r) => [r.symbol, r]));
  const sells = rows.filter((r) => r.act === "sell").map((r) => r.symbol);
  const room = rule ? Math.max(rule.n - (rows.length - sells.length), sells.length) : 0;
  let bought = 0;
  const callOf = (symbol, place) => {
    if (!rule) return { call: null };
    const h = held.get(symbol);
    if (h) return { call: h.act === "sell" ? "sell" : h.act ? "hold" : null };
    if (bought < room) return { call: "buy", insteadOf: sells[bought++] };
    return { call: place <= rule.n ? "pick" : place <= rule.keepTop ? "hold" : "none" };
  };
  return new Map(order.map((symbol, i) => [symbol, { ...callOf(symbol, i + 1), place: i + 1, total: order.length }]));
}
