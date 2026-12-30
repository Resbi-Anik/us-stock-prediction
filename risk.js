/**
 * How rough a month what someone holds may have, all of it together — no
 * dependencies, no I/O.
 *
 * Each stock's volatility forecast is the page's own (predictVols in
 * engine.js), the part of the model that held up best in every test. Together
 * they swing less than on their own, by as much as they do not move together:
 * that is read from the daily returns of the past year.
 */

const YEAR = 252; // trading days the links between the stocks are read from
const MIN_DAYS = 120; // fewer in common say too little

const sum = (a) => a.reduce((x, y) => x + y, 0);

/** Correlation and slope (b on a) of the days both have; null when they are too few. */
function link(a, b) {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x == null || y == null) continue;
    n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
  }
  if (n < MIN_DAYS) return null;
  const va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2, cov = sab / n - (sa / n) * (sb / n);
  return va > 0 && vb > 0 ? { corr: cov / Math.sqrt(va * vb), slope: cov / va } : null;
}

/** A stock's daily returns on the last days of the market's calendar, null where it has none. */
function dailyReturns(s, days) {
  const at = new Map();
  for (let i = Math.max(1, s.dates.length - days.length - 10); i < s.dates.length; i++) at.set(s.dates[i], Math.log(s.adj[i] / s.adj[i - 1]));
  return days.map((d) => at.get(d) ?? null);
}

/**
 *   rows      the holdings as describe (holdings.js) gives them
 *   seriesOf  (symbol) -> its price history, or null
 *   sigmaOf   (symbol) -> its forecast volatility for a month (0.08 = 8%), or null
 *   market    the price history of the S&P 500 fund
 *
 * Returns null when nothing can be said, else
 *   swingPct   how far the whole typically moves in a month, up or down: two months in three stay within it
 *   alonePct   the same for one of its stocks on its own, on average
 *   beta       how much it moves when the market moves 1
 *   byValue    whether each counts by what it is worth; without every number of shares, all count the same
 *   largest    { symbol, pct }, when they count by value
 *   leftOut    the symbols with too little to go by
 */
function portfolioRisk(rows, seriesOf, sigmaOf, market) {
  if (!market?.dates?.length) return null;
  const days = market.dates.slice(-YEAR);
  const index = dailyReturns(market, days);
  const parts = [];
  const leftOut = [];
  for (const h of rows) {
    const s = seriesOf(h.symbol);
    const sigma = sigmaOf(h.symbol);
    const returns = s && sigma > 0 ? dailyReturns(s, days) : null;
    const toMarket = returns && link(index, returns);
    if (toMarket) parts.push({ symbol: h.symbol, value: h.value, sigma, returns, beta: toMarket.slope });
    else leftOut.push(h.symbol);
  }
  if (!parts.length) return null;
  const byValue = parts.every((p) => p.value > 0);
  const total = byValue ? sum(parts.map((p) => p.value)) : parts.length;
  for (const p of parts) p.weight = (byValue ? p.value : 1) / total;
  let variance = 0;
  for (let a = 0; a < parts.length; a++) {
    for (let b = a; b < parts.length; b++) {
      const [p, q] = [parts[a], parts[b]];
      // two that share too few days: taken to move together, which errs on the rough side
      const corr = a === b ? 1 : (link(p.returns, q.returns)?.corr ?? 1);
      variance += (a === b ? 1 : 2) * p.weight * q.weight * p.sigma * q.sigma * corr;
    }
  }
  const one = (v) => +v.toFixed(1);
  const top = parts.reduce((a, b) => (b.weight > a.weight ? b : a));
  return {
    swingPct: one(Math.sqrt(Math.max(0, variance)) * 100),
    alonePct: one(sum(parts.map((p) => p.weight * p.sigma)) * 100),
    beta: +sum(parts.map((p) => p.weight * p.beta)).toFixed(2),
    byValue,
    largest: byValue ? { symbol: top.symbol, pct: Math.round(top.weight * 100) } : null,
    leftOut,
  };
}

module.exports = { portfolioRisk };
