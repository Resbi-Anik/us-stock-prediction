/**
 * A company's figures as grades from A to E against its own sector: A is the
 * best fifth of the sector, E the last. For orientation only: the ranking does
 * not read them. No imports: the tests load this file by itself.
 */

const MIN_PEERS = 10; // with fewer companies in the sector to compare with, no grade
const LETTERS = ["A", "B", "C", "D", "E"];

const per = (a, b) => (a != null && b > 0 ? a / b : null);
// over almost no equity a return on it says nothing
const roe = (f) => (f.roePct != null && Math.abs(f.roePct) <= 200 ? f.roePct : null);

/** For every measure more is better; `need` = how many of them a company must have. */
export const GRADES = [
  {
    key: "value", label: "Value", what: "profit, sales and cash flow for the price", need: 2,
    of: ({ filings: f }) => (f ? [per(f.netIncome, f.marketCap), per(f.revenue, f.marketCap), f.fcfYieldPct] : []),
  },
  {
    key: "growth", label: "Growth", what: "sales and profit against a year ago", need: 1,
    of: ({ filings: f }) => (f ? [f.revenueGrowthPct, f.earningsGrowthPct] : []),
  },
  {
    key: "profit", label: "Profitability", what: "profit margin and return on equity", need: 1,
    of: ({ filings: f }) => (f ? [f.netMarginPct, roe(f)] : []),
  },
  { key: "momentum", label: "Momentum", what: "price over 6 and 12 months", need: 1, of: (s) => [s.chg6m, s.chg12m] },
];

/** Each value's place among all of them, from 0 (lowest) to 1; equal ones share theirs, null stays null. */
function places(values) {
  const known = values.filter((v) => v != null).sort((a, b) => a - b);
  if (known.length < MIN_PEERS) return values.map(() => null);
  const at = new Map();
  known.forEach((v, i) => {
    const e = at.get(v) || { sum: 0, n: 0 };
    at.set(v, { sum: e.sum + i, n: e.n + 1 });
  });
  return values.map((v) => (v == null ? null : at.get(v).sum / at.get(v).n / (known.length - 1)));
}

/** symbol -> { value, growth, profit, momentum }: a letter each, or null where too little is known. */
export function gradesOf(stocks) {
  const out = new Map(stocks.map((s) => [s.symbol, {}]));
  const sectors = new Map();
  for (const s of stocks) sectors.set(s.sector, [...(sectors.get(s.sector) || []), s]);
  for (const peers of sectors.values()) {
    for (const { key, need, of } of GRADES) {
      const measures = peers.map((s) => of(s).map((v) => (Number.isFinite(v) ? v : null)));
      const width = Math.max(...measures.map((m) => m.length));
      const columns = Array.from({ length: width }, (_, j) => places(measures.map((m) => m[j] ?? null)));
      const means = peers.map((_, i) => {
        const have = columns.map((c) => c[i]).filter((v) => v != null);
        return have.length >= need ? have.reduce((a, v) => a + v, 0) / have.length : null;
      });
      // placed once more, so that every letter is a fifth of the sector
      places(means).forEach((p, i) => {
        out.get(peers[i].symbol)[key] = p == null ? null : LETTERS[Math.min(4, Math.floor((1 - p) * 5))];
      });
    }
  }
  return out;
}
