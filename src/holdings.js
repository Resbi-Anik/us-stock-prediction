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
  if (res.ok && Array.isArray(body?.holdings)) return { sold: [], risk: null, ...body };
  // the session ran out, or was ended elsewhere: the page goes back to the sign-in
  throw Object.assign(new Error(body?.error || UNREACHABLE), { signedOut: res.status === 401, changed: !!body?.changed });
}

const put = (body) => ask({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/**
 * { holdings, sold, risk }, as holdings.js and risk.js on the server describe
 * them. A failure is an Error with the message to show, and `signedOut` when
 * the session is over.
 */
export const getHoldings = () => ask();

/**
 * Replaces what is held, and what was sold when it is given; answers like getHoldings.
 * `version` as last read: when another device has changed the lists since, nothing is
 * replaced and the failure says `changed`.
 */
export const saveHoldings = ({ holdings, sold, version }) =>
  put({ version, holdings: holdings.map(({ symbol, day, price, shares }) => ({ symbol, day, price: price ?? null, shares: shares ?? null })), sold });

/** Records trades, { sell, buy }: what is sold is kept with what it came to. Answers like getHoldings. */
export const saveTrades = (trade) => put({ trade });

/**
 * What is held, in money, over the holdings whose number of shares is known:
 * { n, missing, cost, value, gain, average }, or null without any. `average` is
 * what the same money in the average stock would have made over the same days.
 */
export function totals(rows) {
  const known = rows.filter((r) => r.value != null);
  if (!known.length) return null;
  const sum = (f) => known.reduce((a, r) => a + f(r), 0);
  return {
    n: known.length,
    missing: rows.length - known.length,
    cost: sum((r) => r.cost),
    value: sum((r) => r.value),
    gain: sum((r) => r.gain),
    average: known.every((r) => r.avgPct != null) ? sum((r) => (r.cost * r.avgPct) / 100) : null,
  };
}

/** What the sales came to: { n, retPct, avgPct, beat, judged, gain, missing }, or null without one that can be measured. */
export function soldTotals(sold) {
  const judged = sold.filter((x) => x.retPct != null && x.avgPct != null);
  const money = sold.filter((x) => x.gain != null);
  if (!judged.length && !money.length) return null;
  const mean = (f) => (judged.length ? judged.reduce((a, x) => a + f(x), 0) / judged.length : null);
  return {
    n: sold.length,
    judged: judged.length,
    retPct: mean((x) => x.retPct),
    avgPct: mean((x) => x.avgPct),
    beat: judged.filter((x) => x.retPct > x.avgPct).length,
    gain: money.length ? money.reduce((a, x) => a + x.gain, 0) : null,
    missing: sold.length - money.length,
  };
}

/** What is held and what was sold as a file for a spreadsheet; what is not known stays empty. */
export function bookCsv(rows, sold) {
  const line = (cells) => cells.map((v) => v ?? "").join(",");
  return (
    [
      line(["Stock", "Bought", "Price paid", "Shares", "Cost", "Value now", "Sold", "Price got", "Gain in dollars with dividends", "Gain in % with dividends", "Average stock in %"]),
      ...rows.map((r) => line([r.symbol, r.day, r.price, r.shares, r.cost, r.value, "", "", r.gain, r.retPct, r.avgPct])),
      ...sold.map((x) => line([x.symbol, x.day, x.price, x.shares, x.cost, "", x.soldDay, x.soldPrice, x.gain, x.retPct, x.avgPct])),
    ].join("\r\n") + "\r\n"
  );
}

/** The sector most of it is in: { sector, pct, n }, by value when every holding has one, else by their number. */
export function mainSector(rows, sectorOf) {
  const known = rows.filter((r) => sectorOf(r.symbol));
  if (!known.length) return null;
  const byValue = known.every((r) => r.value > 0);
  const by = new Map();
  let all = 0;
  for (const r of known) {
    const w = byValue ? r.value : 1;
    const e = by.get(sectorOf(r.symbol)) || { w: 0, n: 0 };
    by.set(sectorOf(r.symbol), { w: e.w + w, n: e.n + 1 });
    all += w;
  }
  const [sector, top] = [...by].sort((a, b) => b[1].w - a[1].w)[0];
  return { sector, pct: Math.round((top.w / all) * 100), n: top.n };
}

/**
 * The tested routine, applied to what is held: look a month after buying, keep
 * a stock while it still ranks high, replace it when it does not.
 *
 *   held   the holdings as the server describes them
 *   order  every ranked symbol by the tested ranking, best first
 *   rule   { horizon, keepTop }: looked at every `horizon` trading days, kept
 *          while in the top `keepTop`; null when no routine was tested
 *          `lookPlace` is a place among all: in a filtered list it is never worse
 *
 * Returns
 *   rows          the holdings, those to sell first, then by the day to look
 *                 again, each with
 *                   place  its place in the tested ranking (1 = best), or null
 *                   act    "wait"  not yet held a month: nothing to do before reviewDay
 *                          "keep"  held a month or more and still ranks high, or
 *                                  did when it was last looked at: the routine
 *                                  does not judge it again before reviewDay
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
    const passed = rule && h.lookPlace <= rule.keepTop; // undefined on the day of a look itself
    const act = !rule || at == null || h.held == null || !h.reviewDay ? null : h.held < rule.horizon ? "wait" : at <= rule.keepTop || passed ? "keep" : "sell";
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
