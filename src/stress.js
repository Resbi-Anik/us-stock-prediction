/**
 * What a fall of the market may do to some stocks together (risk.js on the
 * server has the figures of each). No imports: the tests load this file by itself.
 */

export const MARKET_FALLS = [10, 20, 30]; // %

/**
 * What a stock may do (%) when the market falls by `fall` %. Beta is measured on
 * daily moves, so a long fall compounds; and a year's beta is a third of the way
 * back to 1 by the time it is used (the usual adjustment, not fitted here).
 * On the four falls of 2018 to 2025, with the beta of the year before each, the
 * average of the stocks with the highest twentieth of betas was missed by 2.7
 * points this way and by 11.9 with plain beta times the fall; over all groups
 * 4.0 and 6.8. Its worst miss: the calmest fifth in 2020, -20% against a real -34%.
 */
export const guess = (beta, fall) => (Math.exp((1 / 3 + (2 / 3) * beta) * Math.log(1 - fall / 100)) - 1) * 100;

/**
 *   rows     [{ symbol, value }]: counted by value when every one has it, else all the same
 *   stockOf  (symbol) -> the stock as the server sent it
 *   falls    the market's real falls: [{ from, to, pct }]
 *
 * Returns null without a stock to go by, else
 *   value    what they are worth, or null
 *   guesses  [{ market, pct }]: the estimate for each of MARKET_FALLS (see guess)
 *   real     [{ from, to, market, pct, n }]: what the `n` of them that had prices then did, where that is at least half
 *   n, leftOut   how many stocks are counted, and the symbols that have too little history
 */
export function stressTest(rows, stockOf, falls = []) {
  const known = rows.map((r) => ({ ...r, stress: stockOf(r.symbol)?.stress }));
  const parts = known.filter((p) => p.stress?.beta != null);
  if (!parts.length) return null;
  const byValue = parts.every((p) => p.value > 0);
  const weight = (p) => (byValue ? p.value : 1);
  const mean = (list, f) => list.reduce((a, p) => a + weight(p) * f(p), 0) / list.reduce((a, p) => a + weight(p), 0);
  return {
    n: parts.length,
    value: byValue ? parts.reduce((a, p) => a + p.value, 0) : null,
    guesses: MARKET_FALLS.map((x) => ({ market: -x, pct: mean(parts, (p) => guess(p.stress.beta, x)) })),
    real: falls
      .map((f, i) => {
        const then = parts.filter((p) => p.stress.falls?.[i] != null);
        return then.length >= parts.length / 2 ? { from: f.from, to: f.to, market: f.pct, pct: mean(then, (p) => p.stress.falls[i]), n: then.length } : null;
      })
      .filter(Boolean),
    leftOut: known.filter((p) => p.stress?.beta == null).map((p) => p.symbol),
  };
}
