/**
 * The trades the tested routine would make, as a list to place with a broker.
 * No imports: the tests load this file by itself.
 *
 * What is sold pays for what is bought, together with any cash added, in equal
 * parts: sizing by risk instead was tested and did no better (README). What is
 * kept is left as it is.
 *
 *   sell   [{ symbol, shares, price }]: all of each; shares null when not known
 *   buy    [{ symbol, price }]
 *   cash   dollars to add
 *   cost   of a trade, as a share of the amount (0.001 = 0.1%)
 *   whole  whole shares only, for a broker that sells no parts of one
 *
 * Returns
 *   orders   [{ side: "Sell" | "Buy", symbol, shares, price, amount }], sales first
 *   costs    what the trades cost together
 *   left     the money that is not spent
 *   unknown  symbols to sell whose number of shares is not known: they pay for nothing here
 *   tooDear  symbols of which one share costs too much for an equal part
 */
export function orderList({ sell = [], buy = [], cash = 0, cost = 0, whole = true }) {
  const orders = [];
  const unknown = [];
  let pot = cash > 0 ? cash : 0;
  let costs = 0;
  for (const s of sell) {
    if (!(s.shares > 0)) {
      unknown.push(s.symbol);
      continue;
    }
    const amount = s.shares * s.price;
    orders.push({ side: "Sell", symbol: s.symbol, shares: s.shares, price: s.price, amount });
    costs += amount * cost;
    pot += amount * (1 - cost);
  }
  const part = buy.length ? pot / buy.length : 0;
  let left = pot;
  const parts = buy.map((b) => {
    const one = b.price * (1 + cost);
    const exact = part / one;
    const shares = whole ? Math.floor(exact + 1e-9) : Math.floor(exact * 1e4) / 1e4;
    left -= shares * one;
    return { ...b, one, shares, over: exact - shares };
  });
  if (whole) {
    // what rounding down left over buys one more of those nearest to it
    for (const p of [...parts].sort((a, b) => b.over - a.over)) {
      if (p.over < 0.5 || p.one > left) continue;
      p.shares++;
      left -= p.one;
    }
  }
  for (const p of parts) {
    if (!p.shares) continue;
    const amount = p.shares * p.price;
    orders.push({ side: "Buy", symbol: p.symbol, shares: p.shares, price: p.price, amount });
    costs += amount * cost;
  }
  return { orders, costs, left: Math.max(0, left), unknown, tooDear: pot > 0 ? parts.filter((p) => !p.shares).map((p) => p.symbol) : [] };
}

/** The same list as a file for a spreadsheet. */
export const ordersCsv = (orders) =>
  [["Side", "Symbol", "Shares", "Price", "Amount"], ...orders.map((o) => [o.side, o.symbol, o.shares, o.price.toFixed(2), o.amount.toFixed(2)])]
    .map((row) => row.join(","))
    .join("\r\n") + "\r\n";
