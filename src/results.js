/**
 * Which companies report their quarterly results when, week by week. No
 * imports: the tests load this file by itself.
 */

const DAY_MS = 86400000;
const at = (day) => Date.parse(day + "T12:00:00Z");
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
/** The Monday of the week a day is in. */
const mondayOf = (day) => iso(at(day) - ((new Date(at(day)).getUTCDay() + 6) % 7) * DAY_MS);

const sizeOf = (s) => s.stats?.marketCap ?? s.filings?.marketCap ?? 0;

/**
 *   stocks  as the page has them: { symbol, earningsDate, earningsInDays, earningsEstimated }
 *   mine    a Set of the symbols held or followed
 *   weeks   how many days ahead to look, in weeks
 * Returns [{ monday, friday, inWeeks, n, days: [{ day, stocks }] }], the soonest
 * first and only weeks with results; on a day the reader's own come first,
 * then the largest companies.
 */
export function resultWeeks(stocks, mine, today, weeks = 6) {
  const byWeek = new Map();
  for (const s of stocks) {
    if (!s.earningsDate || s.earningsDate < today || at(s.earningsDate) - at(today) > weeks * 7 * DAY_MS) continue;
    const monday = mondayOf(s.earningsDate);
    if (!byWeek.has(monday)) byWeek.set(monday, new Map());
    const days = byWeek.get(monday);
    days.set(s.earningsDate, [...(days.get(s.earningsDate) || []), s]);
  }
  const start = at(mondayOf(today));
  return [...byWeek]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([monday, days]) => ({
      monday,
      friday: iso(at(monday) + 4 * DAY_MS),
      inWeeks: Math.round((at(monday) - start) / (7 * DAY_MS)),
      n: [...days.values()].reduce((a, list) => a + list.length, 0),
      days: [...days]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([day, list]) => ({ day, stocks: list.sort((a, b) => mine.has(b.symbol) - mine.has(a.symbol) || sizeOf(b) - sizeOf(a) || a.symbol.localeCompare(b.symbol)) })),
    }));
}
