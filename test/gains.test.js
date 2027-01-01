const test = require("node:test");
const assert = require("node:assert/strict");
const { gainsOver } = require("../gains.js");
const H = require("../holdings.js");
const P = require("../practice.js");

const dates = Array.from({ length: 10 }, (_, i) => new Date(Date.UTC(2026, 5, 1 + i)).toISOString().slice(0, 10));
const now = Date.UTC(2026, 5, 11);
const all = {
  // a split in the middle, and a dividend in the adjusted closes
  A: { dates, closes: [10, 11, 12, 11, 12, 13, 14, 15, 14, 16], adj: [9.5, 10.5, 11.5, 10.6, 11.6, 13, 14, 15, 14, 16], splits: [{ date: dates[4], ratio: 2 }] },
  B: { dates, closes: [50, 50, 49, 48, 47, 46, 45, 44, 43, 42], adj: [50, 50, 49, 48, 47, 46, 45, 44, 43, 42], splits: [] },
  SPY: { dates, closes: [100, 101, 102, 103, 104, 105, 106, 107, 108, 110], adj: [100, 101, 102, 103, 104, 105, 106, 107, 108, 110], splits: [] },
};
const seriesOf = (s) => all[s] || null;
const stocks = [all.A, all.B];
const near = (a, b, text) => assert.ok(Math.abs(a - b) < 0.02, `${text || ""} ${a} is not ${b}`);

test("the last point is the gain the lists show, through splits, dividends, own prices and part sales", () => {
  let state = { holdings: H.clean([{ symbol: "A", day: dates[1], price: 21, shares: 10 }, { symbol: "B", day: dates[2], shares: 4 }], now), sold: [] };
  state = H.trade(state, { sell: [{ symbol: "A", day: dates[6], shares: 5 }, { symbol: "B", day: dates[5] }] }, seriesOf, stocks, now);
  state = H.trade(state, { buy: [{ symbol: "B", day: dates[7], shares: 3, price: 45 }] }, seriesOf, stocks, now);
  const g = gainsOver(state, seriesOf, all.SPY);
  const shown = H.describe(state.holdings, seriesOf, stocks).reduce((a, h) => a + h.gain, 0) + state.sold.reduce((a, x) => a + x.gain, 0);
  near(g.gain.at(-1), shown);
  assert.deepEqual([g.dates[0], g.dates.at(-1), g.counted, g.left], [dates[1], dates[9], 4, 0]);
  // just before its sale a stock stands where the sale put it
  const sale = state.sold.find((x) => x.symbol === "B");
  const only = gainsOver({ holdings: [], sold: [sale] }, seriesOf, all.SPY);
  near(only.gain[3], sale.gain, "after the sale");
  near(only.gain[1], sale.cost * (48 / 49 - 1), "the day after buying");
  near(only.index.at(-1), sale.cost * (105 / 102 - 1), "the fund stops with the sale");
  const split = state.sold.find((x) => x.symbol === "A");
  near(gainsOver({ holdings: [], sold: [{ ...split, soldDay: dates[8] }] }, seriesOf, all.SPY).gain[5], split.gain, "a sale after a split, on its own day");
});

test("a spin-off is in the gain, before a sale and after it", () => {
  const spun = { ...all.A, splits: [{ date: dates[4], ratio: 1.2 }] };
  const of = (sym) => (sym === "A" ? spun : seriesOf(sym));
  const mine = { symbol: "A", day: dates[1], price: 14, shares: 10 };
  const { sold } = H.trade({ holdings: [mine], sold: [] }, { sell: [{ symbol: "A", day: dates[8] }] }, of, stocks, now);
  const before = gainsOver({ holdings: [mine], sold: [] }, of, all.SPY);
  const after = gainsOver({ holdings: [], sold }, of, all.SPY);
  assert.deepEqual([sold[0].shares, sold[0].price, sold[0].cost], [10, 14, 140]);
  near(after.gain[5], before.gain[5], "a day between the two");
  near(after.gain.at(-1), before.gain[7], "the day of the sale");
  // one recorded when a spin-off still counted as a split: other shares and price, the same money
  const old = gainsOver({ holdings: [], sold: [{ ...sold[0], shares: 12, price: 14 / 1.2, cost: 140, gain: sold[0].gain }] }, of, all.SPY);
  assert.deepEqual(old.gain, after.gain);
});

test("what cannot be counted in money is counted as left out", () => {
  assert.equal(gainsOver({ holdings: [{ symbol: "A", day: dates[0], price: null }], sold: [] }, seriesOf, all.SPY), null);
  const g = gainsOver({ holdings: [{ symbol: "A", day: dates[0], price: null }, { symbol: "NO", day: dates[0], price: 5, shares: 1 }, { symbol: "B", day: dates[0], price: null, shares: 1 }], sold: [] }, seriesOf, all.SPY);
  assert.deepEqual([g.counted, g.left, g.gain.at(-1)], [1, 2, -8]);
  assert.equal(gainsOver({ holdings: [], sold: [] }, seriesOf, all.SPY), null);
  assert.equal(gainsOver({ holdings: [], sold: [] }, seriesOf, null), null);
});

test("practice money: the server sets day and price, and cash follows from the lists", () => {
  const known = (s) => s in all;
  const at = (n) => ({ stocks, known, day: dates[n], seriesOf: (s) => all[s] && Object.fromEntries(Object.entries(all[s]).map(([k, v]) => [k, k === "splits" ? [] : v.slice(0, n + 1)])) });
  const shown = (status) => (e) => e.shown === true && e.status === status;
  let book = P.change(P.EMPTY, { buy: ["A", "B"], amount: 5000, price: 1, day: "2020-01-01" }, at(5));
  assert.deepEqual(book.holdings.map((h) => [h.symbol, h.day, h.price]), [["A", dates[5], 13], ["B", dates[5], 46]]);
  near(P.cashOf(book), 5000);
  assert.throws(() => P.change(book, { buy: ["SPY"], amount: 5001 }, at(5)), shown(400));
  assert.throws(() => P.change(book, { buy: ["A"] }, at(5)), shown(409));
  assert.throws(() => P.change(book, { buy: ["NOPE"] }, at(5)), shown(400));
  assert.throws(() => P.change(book, { sell: ["SPY"] }, at(5)), shown(409));
  for (const bad of [null, {}, { buy: "A" }, { buy: [1] }, { buy: ["SPY"], amount: -5 }, { buy: ["SPY"], amount: "x" }]) assert.throws(() => P.change(book, bad, at(5)), shown(400));
  assert.throws(() => P.change(book, { sell: ["A"] }, { ...at(5), day: undefined }), shown(503));
  // sold and put into another in one go: what the sale brought in, and not the money lying idle
  book = P.change(book, { sell: ["A"], buy: ["SPY"] }, at(9));
  near(P.cashOf(book), 5000);
  book = P.change(P.change(book, { sell: ["SPY"] }, at(9)), { buy: ["SPY"] }, at(9));
  near(P.cashOf(book), 0);
  assert.ok(P.cashOf(book) >= 0);
  const worth = H.describe(book.holdings, seriesOf, stocks).reduce((a, h) => a + h.cost + h.gain, 0) + P.cashOf(book);
  near(worth, 10000 + 2500 * (16 / 13 - 1) + 2500 * (42 / 46 - 1));
  near(gainsOver(book, seriesOf, all.SPY).gain.at(-1), worth - P.START);
  assert.throws(() => P.change(book, { buy: ["A"] }, at(9)), shown(400));
  assert.deepEqual(P.change(book, { reset: true }, at(9)), P.EMPTY);
  assert.equal(P.cashOf(P.EMPTY), P.START);
});

test("practice: a stock off the list whose prices are still kept is sold at its price, and not bought", () => {
  const all3 = (s) => ["A", "B", "SPY"].includes(s);
  const at = (listed) => ({ seriesOf, stocks, day: dates[9], known: all3, listed });
  const book = P.change(P.EMPTY, { buy: ["A"], amount: 4000 }, at(all3));
  const left = at((s) => s !== "A" && all3(s));
  assert.equal(P.change(book, { sell: ["A"] }, left).sold.length, 1);
  assert.throws(() => P.change(P.EMPTY, { buy: ["A"], amount: 10 }, left), (e) => e.status === 400);
});

test("practice: a stock that has left the app's list can be sold, at what it cost; one held cannot be bought twice", () => {
  const at = (known, series = seriesOf) => ({ seriesOf: series, stocks, day: dates[9], known });
  const all3 = (s) => ["A", "B", "SPY"].includes(s);
  const book = P.change(P.EMPTY, { buy: ["A", "B"], amount: 4000 }, at(all3));
  const without = at((s) => s !== "A" && all3(s), (s) => (s === "A" ? null : seriesOf(s)));
  const after = P.change(book, { sell: ["A"] }, without);
  assert.deepEqual(after.holdings.map((h) => h.symbol), ["B"]);
  near(after.sold[0].gain, 0);
  near(P.cashOf(after), 8000);
  assert.throws(() => P.change(book, { buy: ["B"], amount: 10 }, at(all3)), (e) => e.status === 409 && /Sell it first/.test(e.message));
  assert.throws(() => P.change(book, { sell: ["NOPE"] }, at(all3)), (e) => e.shown);
});
