/**
 * What the server keeps or works out beside the ranking: practice money, price
 * alerts, gains over time, past calls, insiders. No imports: the tests load
 * this file by itself.
 */

const UNREACHABLE = "The server did not answer. Check your connection and try again.";

/** GET, or PUT with `change`. A failure is an Error with the message to show, and `signedOut` when the session is over. */
export async function ask(path, change) {
  let res;
  try {
    res = await fetch(path, change && { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
  } catch {
    throw new Error(UNREACHABLE);
  }
  const body = await res.json().catch(() => null);
  if (res.ok && body) return body;
  throw Object.assign(new Error(body?.error || UNREACHABLE), { signedOut: res.status === 401 });
}

/** { start, cash, holdings, sold } */
export const getPractice = () => ask("/api/practice");
/** { reset: true } or { sell: [symbols], buy: [symbols], amount }; answers like getPractice. */
export const savePractice = (change) => ask("/api/practice", change);
/** { gains }: { dates, gain, index, counted, left } or null; `book` "practice" for the pretend ones. */
export const getGains = (book) => ask(`/api/gains${book ? `?book=${book}` : ""}`);
/** { alerts: [{ id, symbol, side, price, hitAt, hitPrice }] } */
export const getPriceAlerts = () => ask("/api/price-alerts");
/** { add: { symbol, price } } or { remove: id } */
export const savePriceAlert = (change) => ask("/api/price-alerts", change);
export const getCalls = () => ask("/api/calls");
export const getInsiders = (symbol) => ask(`/api/insiders?symbol=${encodeURIComponent(symbol)}`);
