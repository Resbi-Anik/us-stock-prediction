/**
 * What the signed-in person marked as bought (holdings.js on the server), and
 * what the tested routine says about each one today. No imports: the tests load
 * this file by itself.
 */

const UNREACHABLE = "The server did not answer. Check your connection and try again.";

async function ask(options) {
  let res;
  try {
    res = await fetch("/api/holdings", options);
  } catch {
    throw new Error(UNREACHABLE);
  }
  const body = await res.json().catch(() => null);
  if (res.ok && Array.isArray(body?.holdings)) return body.holdings;
  // the session ran out, or was ended elsewhere: the page goes back to the sign-in
  throw Object.assign(new Error(body?.error || UNREACHABLE), { signedOut: res.status === 401 });
}

/**
 * [{ symbol, day, price, held, reviewDay, retPct, avgPct, priceFar }]: all but
 * the first three only once the server has prices. A failure is an Error with
 * the message to show, and `signedOut` when the session is over.
 */
export const getHoldings = () => ask();

/** Replaces the whole list, and answers like getHoldings. */
export const saveHoldings = (list) =>
  ask({
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ holdings: list.map(({ symbol, day, price }) => ({ symbol, day, price: price ?? null })) }),
  });

/**
 * The tested routine, applied to what is held: look a month after buying, keep
 * a stock while it still ranks high, replace it when it does not.
 *
 *   held   the holdings as the server describes them
 *   order  every ranked symbol by the tested ranking, best first
 *   rule   { horizon, keepTop }: looked at every `horizon` trading days, kept
 *          while in the top `keepTop`; null when no routine was tested
 *
 * Returns
 *   rows          the holdings, those to sell first, then by the day to look
 *                 again, each with
 *                   place  its place in the tested ranking (1 = best), or null
 *                   act    "wait"  not yet held a month: nothing to do before reviewDay
 *                          "keep"  held a month or more and still ranks high
 *                          "sell"  held a month or more and no longer does
 *                          null    nothing can be said: not ranked, or no dates yet
 *   sell          the symbols to sell
 *   replacements  the best-ranked stocks not held, one for each to sell
 *   nextDay       the earliest day to look again at one that is not to be sold
 */
export function plan(held, order, rule) {
  const place = new Map(order.map((symbol, i) => [symbol, i + 1]));
  const rows = held.map((h) => {
    const at = place.get(h.symbol) ?? null;
    const act = !rule || at == null || h.held == null || !h.reviewDay ? null : h.held < rule.horizon ? "wait" : at <= rule.keepTop ? "keep" : "sell";
    return { ...h, place: at, act };
  });
  const late = "9999";
  rows.sort((a, b) => (b.act === "sell") - (a.act === "sell") || (a.reviewDay || late).localeCompare(b.reviewDay || late) || a.symbol.localeCompare(b.symbol));
  const sell = rows.filter((r) => r.act === "sell").map((r) => r.symbol);
  const mine = new Set(held.map((h) => h.symbol));
  const waiting = rows.filter((r) => r.act === "wait" || r.act === "keep").map((r) => r.reviewDay);
  return {
    rows,
    sell,
    replacements: order.filter((symbol) => !mine.has(symbol)).slice(0, sell.length),
    nextDay: waiting.length ? waiting.reduce((a, b) => (a < b ? a : b)) : null,
  };
}
