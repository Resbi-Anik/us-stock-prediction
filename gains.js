/**
 * What someone's stocks have made, day by day, beside the same money in the
 * S&P 500 fund — no dependencies.
 *
 *   In dollars gained, not in value: the value jumps with every purchase, and
 *   then says more about money put in than about the stocks.
 *
 *   The second line puts the cost of each purchase into the fund on the day of
 *   the purchase, and stops counting on the day the stock was sold. Both
 *   include dividends. The last point is the gain the lists show (describe and
 *   trade in holdings.js): the same sums, by the same rule.
 *
 *   Only purchases whose number of shares is known can be counted in money;
 *   `left` says how many are not.
 */

const { barOf, splitsSince, firstFrom } = require("./holdings.js");

const cents = (v) => +v.toFixed(2);

/**
 *   state     { holdings, sold } as they are stored
 *   seriesOf  (symbol) -> its price history, or null
 *   index     the fund's history: its days are the days of the lines
 * Returns { dates, gain, index, counted, left }, or null when nothing can be counted.
 */
function gainsOver({ holdings, sold }, seriesOf, index) {
  if (!index?.dates?.length) return null;
  const days = index.dates;
  const lines = [];
  let left = 0;
  for (const x of [...holdings.map((h) => ({ h })), ...sold.map((h) => ({ h, sale: h }))]) {
    const { h, sale } = x;
    const s = seriesOf(h.symbol);
    const i = s ? barOf(s, h.day) : -1;
    const k = barOf(index, h.day);
    const cost = sale ? sale.cost : h.shares && i >= 0 ? h.shares * (h.price || s.closes[i] * splitsSince(s, i)) : null;
    if (k < 0 || !(cost > 0) || (sale ? sale.gain == null : i < 0)) {
      left++;
      continue;
    }
    const from = Math.min(firstFrom(days, h.day), days.length - 1);
    const end = sale ? Math.min(firstFrom(days, sale.soldDay), days.length - 1) : null;
    let worth = () => 0; // a sold stock without a history: nothing is known until its sale
    if (i >= 0) {
      // of a holding from the price paid; of a sale back from what it came to, which is on record
      const j = sale ? barOf(s, sale.soldDay) : -1;
      const start = sale
        ? ((1 + sale.gain / cost) * s.closes[j] * splitsSince(s, j)) / (sale.soldPrice * s.adj[j])
        : (h.price ? (s.closes[i] * splitsSince(s, i)) / h.price : 1) / s.adj[i];
      worth = (day) => cost * (s.adj[barOf(s, day)] * start - 1);
    }
    lines.push({ from, end, cost, gain: sale?.gain ?? null, worth, k });
  }
  if (!lines.length) return null;
  const first = Math.min(...lines.map((l) => l.from));
  const out = { dates: [], gain: [], index: [], counted: lines.length, left };
  for (let t = first; t < days.length; t++) {
    let gain = 0;
    let fund = 0;
    for (const l of lines) {
      if (t < l.from) continue;
      const over = l.end != null && t >= l.end;
      gain += over ? l.gain : l.worth(days[t]);
      fund += l.cost * (index.adj[over ? l.end : t] / index.adj[l.k] - 1);
    }
    out.dates.push(days[t]);
    out.gain.push(cents(gain));
    out.index.push(cents(fund));
  }
  return out;
}

module.exports = { gainsOver };
