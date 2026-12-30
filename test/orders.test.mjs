import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// the page's source is ES modules without a package type: load it as one
const load = (name) => import("data:text/javascript," + encodeURIComponent(readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8")));
const { orderList, ordersCsv } = await load("orders.js");
const { calendarFile, eventsOf } = await load("calendar.js");
const { totals, soldTotals, mainSector } = await load("holdings.js");

const lines = (r) => r.orders.map((o) => `${o.side} ${o.shares} ${o.symbol}`);

test("an amount is spread over the picks in equal parts, costs included, and never overspent", () => {
  const buy = [{ symbol: "A", price: 100 }, { symbol: "B", price: 30 }];
  const parts = orderList({ buy, cash: 1000, cost: 0.01, whole: false });
  // 500 each: 500 / 101 shares of A, 500 / 30.3 of B
  assert.deepEqual(lines(parts), ["Buy 4.9504 A", "Buy 16.5016 B"]);
  assert.ok(parts.left >= 0 && parts.left < 0.02);
  assert.ok(Math.abs(parts.costs - 9.9) < 0.01);
  // whole shares: 4.95 -> 5 while the money lasts, 16.5 -> 16 when it does not
  const whole = orderList({ buy, cash: 1000, cost: 0.01 });
  assert.deepEqual(lines(whole), ["Buy 5 A", "Buy 16 B"]);
  assert.ok(Math.abs(whole.left - (1000 - 505 - 484.8)) < 1e-9);
  for (const cash of [1, 77, 350, 4999, 12345]) {
    const r = orderList({ buy, cash, cost: 0.02 });
    const spent = r.orders.reduce((a, o) => a + o.amount, 0) + r.costs;
    assert.ok(r.left >= 0 && Math.abs(spent + r.left - cash) < 1e-6, `at ${cash}`);
  }
});

test("what is sold pays for what replaces it", () => {
  const r = orderList({ sell: [{ symbol: "OLD", shares: 10, price: 50 }], buy: [{ symbol: "NEW", price: 45 }], cost: 0.001 });
  assert.deepEqual(lines(r), ["Sell 10 OLD", "Buy 11 NEW"]);
  assert.ok(Math.abs(r.left - (499.5 - 11 * 45.045)) < 1e-9);
  // a number of shares nobody entered pays for nothing, and is named
  const u = orderList({ sell: [{ symbol: "OLD", shares: null, price: 50 }], buy: [{ symbol: "NEW", price: 45 }] });
  assert.deepEqual([u.orders, u.unknown, u.tooDear], [[], ["OLD"], []]);
});

test("a share dearer than an equal part is left out and named, unless parts of one can be bought", () => {
  const buy = [{ symbol: "DEAR", price: 1300 }, { symbol: "B", price: 50 }];
  const r = orderList({ buy, cash: 1000 });
  assert.deepEqual([lines(r), r.tooDear], [["Buy 10 B"], ["DEAR"]]);
  assert.deepEqual(orderList({ buy, cash: 1000, whole: false }).tooDear, []);
  assert.deepEqual(orderList({ buy, cash: 0 }), { orders: [], costs: 0, left: 0, unknown: [], tooDear: [] });
  assert.equal(ordersCsv(r.orders), "Side,Symbol,Shares,Price,Amount\r\nBuy,B,10,50.00,500.00\r\n");
});

test("the days that matter to what is held become a calendar file", () => {
  const rows = [
    { symbol: "KO", act: "wait", reviewDay: "2027-02-01" },
    { symbol: "PEP", act: "keep", reviewDay: "2027-02-01" },
    { symbol: "OLD", act: "sell", reviewDay: "2027-01-15" }, // to be sold now: no day to look again
    { symbol: "NEW", act: null },
  ];
  const events = eventsOf(rows, [{ symbol: "KO", day: "2027-01-28", estimated: true }]);
  assert.deepEqual(events.map((e) => [e.day, e.title]), [["2027-01-28", "Results: KO (expected)"], ["2027-02-01", "Stock Radar: look at KO, PEP"]]);
  const file = calendarFile(events, new Date("2026-12-30T10:00:00.123Z"));
  assert.match(file, /^BEGIN:VCALENDAR\r\nVERSION:2.0\r\n/);
  assert.match(file, /DTSTAMP:20261230T100000Z\r\nDTSTART;VALUE=DATE:20270128\r\nDTEND;VALUE=DATE:20270129\r\n/);
  assert.match(file, /SUMMARY:Stock Radar: look at KO\\, PEP\r\n/);
  assert.ok(file.split("\r\n").every((l) => l.length <= 75), "no line is longer than the format allows");
});

test("what is held and what was sold add up, and say what is missing", () => {
  const rows = [
    { symbol: "A", cost: 1000, value: 1100, gain: 120, avgPct: 5 },
    { symbol: "B", cost: 500, value: 450, gain: -50, avgPct: 2 },
    { symbol: "C", retPct: 3 },
  ];
  assert.deepEqual(totals(rows), { n: 2, missing: 1, cost: 1500, value: 1550, gain: 70, average: 60 });
  assert.equal(totals([rows[2]]), null);
  assert.deepEqual(soldTotals([{ retPct: 10, avgPct: 4, gain: 50 }, { retPct: -2, avgPct: 0 }, { retPct: null, avgPct: null }]), { n: 3, judged: 2, retPct: 4, avgPct: 2, beat: 1, gain: 50, missing: 2 });
  assert.equal(soldTotals([]), null);
  const sectorOf = (s) => ({ A: "Tech", B: "Tech", C: "Energy" })[s];
  assert.deepEqual(mainSector(rows, sectorOf), { sector: "Tech", pct: 67, n: 2 }); // C has no value: counted by number
  assert.deepEqual(mainSector(rows.slice(0, 2).concat({ symbol: "C", value: 4650 }), sectorOf), { sector: "Energy", pct: 75, n: 1 });
});
