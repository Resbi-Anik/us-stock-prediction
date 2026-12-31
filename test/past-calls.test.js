const test = require("node:test");
const assert = require("node:assert/strict");
const { pastCalls } = require("../past-calls.js");

const days = (n) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
const calendar = days(12);
const series = (closes, splits = [], adj = closes) => ({ dates: calendar.slice(0, closes.length), closes, adj, splits });
const flat = (v = 100) => Array(12).fill(v);
/** A day on file whose ranking is this order, best first. */
const snap = (i, order, extra = {}) => ({ date: calendar[i], live: true, picks: order.map((sym, k) => ({ sym, v: 100 - k })), ...extra });

test("a stock is bought when it enters the top, looked at after a month, and sold when it left what is kept", () => {
  const all = { A: series([100, 100, 100, 110, 121, ...Array(7).fill(121)]), B: series(flat()), C: series(flat()), D: series(flat()), SPY: series(flat(50)) };
  const got = pastCalls({
    snapshots: [snap(0, ["A", "B", "C", "D"]), snap(1, ["A", "C", "B", "D"]), snap(3, ["C", "A", "B", "D"]), snap(4, ["C", "B", "D", "A"]), snap(5, ["C", "A", "B", "D"])],
    calendar, seriesOf: (s) => all[s] || null, stocks: [all.A, all.B, all.C, all.D], n: 2, keepTop: 3, horizon: 4,
  });
  assert.deepEqual(got.calls.map((c) => [c.symbol, c.day, c.sold && c.sold.day]), [
    ["A", calendar[5], null], // bought again when it came back
    ["C", calendar[1], null],
    ["B", calendar[0], null], // place 2 at its look on day 4: kept for another month
    ["A", calendar[0], calendar[4]],
  ]);
  const a = got.calls[3];
  assert.deepEqual([a.price, a.sold.price, a.sold.place, a.retPct, a.avgPct, a.indexPct], [100, 121, 4, 21, 5.25, 0]);
  assert.deepEqual([got.since, got.days], [calendar[0], 5]);
  assert.deepEqual(got.closed, { n: 1, judged: 1, retPct: 21, avgPct: 5.25, beat: 1, indexPct: 0 });
  assert.equal(got.open.n, 3);
});

test("a ranking first seen after the close is bought at the next one, which may be still to come", () => {
  const x = series([100, 200, ...Array(10).fill(220)]);
  const all = { A: x, B: x, SPY: series(flat()) };
  const run = (i) => pastCalls({ snapshots: [snap(i, ["A", "B"], { live: undefined })], calendar, seriesOf: (s) => all[s], stocks: [x], n: 1, keepTop: 1, horizon: 4 }).calls[0];
  assert.deepEqual([run(0).day, run(0).price, run(0).retPct], [calendar[1], 200, 10]);
  assert.deepEqual([run(11).day, run(11).price, run(11).retPct, run(11).sold], [null, null, null, null]);
});

test("each day is judged by the rule of that day; a missed look is made up on the next day on file", () => {
  const all = { A: series(flat()), B: series(flat()), SPY: series(flat()) };
  const run = (extra) => pastCalls({ snapshots: [snap(0, ["A", "B"]), snap(6, ["B", "A"], extra)], calendar, seriesOf: (s) => all[s], stocks: [all.A], n: 1, keepTop: 1, horizon: 4 }).calls.at(-1).sold;
  assert.equal(run({}).day, calendar[6]);
  assert.equal(run({ keepTop: 2 }), null);
});

test("prices are as quoted on the day; a stock without prices is listed without a result", () => {
  const all = { A: series([10, ...Array(11).fill(11)], [{ date: calendar[3], ratio: 10 }]), SPY: series(flat()) };
  const got = pastCalls({ snapshots: [snap(0, ["GONE", "A", "X", "Y"])], calendar, seriesOf: (s) => all[s] || null, stocks: [all.A], n: 2, keepTop: 2, horizon: 4 });
  const by = Object.fromEntries(got.calls.map((c) => [c.symbol, c]));
  assert.deepEqual([by.A.price, by.A.retPct], [100, 10]);
  assert.deepEqual([by.GONE.price, by.GONE.retPct], [null, null]);
  assert.deepEqual([got.open.n, got.open.judged], [2, 1]);
  assert.deepEqual(pastCalls({ snapshots: [], calendar, seriesOf: () => null, stocks: [], n: 1, keepTop: 1, horizon: 4 }).calls, []);
});

test("a stock without a rank on its look day is judged on the next day it has one, not sold", () => {
  const all = Object.fromEntries(["A", "B", "C", "D", "SPY"].map((s) => [s, series(flat())]));
  const run = (...snaps) => pastCalls({ snapshots: snaps, calendar, seriesOf: (s) => all[s], stocks: [all.A], n: 1, keepTop: 1, horizon: 4 }).calls.filter((c) => c.symbol === "A").map((c) => [c.day, c.sold?.day ?? null]);
  const [top, gone, out] = [["A", "B", "C"], ["B", "C", "D"], ["B", "A", "C"]];
  assert.deepEqual(run(snap(0, top), snap(4, gone), snap(5, top)), [[calendar[0], null]]);
  assert.deepEqual(run(snap(0, top), snap(4, gone), snap(5, out)), [[calendar[0], calendar[5]]]);
  // judged late, on day 5: the next look is still on day 8, a month after the first
  assert.deepEqual(run(snap(0, top), snap(5, top), snap(7, out)), [[calendar[0], null]]);
  assert.deepEqual(run(snap(0, top), snap(5, top), snap(8, out)), [[calendar[0], calendar[8]]]);
});
