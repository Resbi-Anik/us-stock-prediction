const test = require("node:test");
const assert = require("node:assert/strict");
const { readQuote, completed, readSplits, afterLastJump, tradingDayBefore, nyEpoch } = require("../cnbc.js");
const { mergeRecent, sessionInfo } = require("../server.js");

const now = Date.parse("2026-12-23T16:30:00Z");
const raw = (over = {}) => ({
  code: 0, symbol: "AAPL", currencyCode: "USD", last: "1,341.16", previous_day_closing: "1,341.54",
  low: "1,340.38", volume: "4,946,142", last_time: "2026-12-23T11:28:08.980-0500", ...over,
});

test("a quote becomes a price of its own New York day, with the session's hours", () => {
  const q = readQuote(raw(), now);
  assert.deepEqual([q.day, q.price, q.prev, q.low, q.volume], ["2026-12-23", 1341.16, 1341.54, 1340.38, 4946142]);
  assert.equal(q.quote.sessionStart, Date.parse("2026-12-23T14:30:00Z") / 1000);
  assert.equal(q.quote.sessionEnd, Date.parse("2026-12-23T21:00:00Z") / 1000);
  assert.equal(q.quote.gmtoffset, -18000);
  assert.equal(nyEpoch("2026-07-01", 9.5), Date.parse("2026-07-01T13:30:00Z") / 1000, "summer time");
});

test("before the open, yesterday's last price stays yesterday's", () => {
  const q = readQuote(raw({ last_time: "2026-12-22T16:00:00.000-0500" }), Date.parse("2026-12-23T13:00:00Z"));
  assert.equal(q.day, "2026-12-22");
  assert.equal(q.quote.sessionStart, Date.parse("2026-12-23T14:30:00Z") / 1000, "the coming session");
});

test("prices that cannot be trusted are refused", () => {
  const bad = [
    { code: 1 }, { last: "UNCH" }, { last: "0" }, { previous_day_closing: undefined }, { currencyCode: "CAD" }, { last_time: "" },
    { last_time: "2026-12-23T08:10:00.000-0500" }, // before the open
    { last_time: "2026-12-22T18:30:00.000-0500" }, // after hours
    { last_time: "2026-12-20T11:00:00.000-0500" }, // a Sunday
    { last_time: "2026-12-24T11:00:00.000-0500" }, // not yet
  ];
  for (const b of bad) assert.equal(readQuote(raw(b), now), null, JSON.stringify(b));
  assert.equal(readQuote(undefined, now), null);
});

test("the close before is the one the change is measured from", () => {
  assert.equal(readQuote(raw({ last: "102", change: "+2.00", previous_day_closing: "102" }), now).prev, 100);
  assert.equal(readQuote(raw({ last: "102", change: "+2.00", previous_day_closing: "100.00" }), now).prev, 100);
  assert.equal(readQuote(raw({ last: "100", change: "UNCH", previous_day_closing: "100" }), now).prev, 100);
});

test("a day without an hour is that day's close", () => {
  const q = readQuote(raw({ last_time: "2026-12-22" }), now);
  assert.deepEqual([q.day, q.quote.time], ["2026-12-22", Date.parse("2026-12-22T21:00:00Z") / 1000]);
});

test("yesterday's close goes on yesterday, also when its bar is missing", () => {
  const bar = (date, close) => ({ date, close, low: close - 1, volume: 5 });
  const q = { day: "2026-12-23", price: 104, prev: 103 };
  const at = (rows, over = {}) => completed(rows, { ...q, ...over }).map((b) => [b.date, b.close]);
  assert.deepEqual(at([bar("2026-12-21", 101), bar("2026-12-22", 103.5), bar("2026-12-23", 104)]), [["2026-12-21", 101], ["2026-12-22", 103]]);
  assert.deepEqual(at([bar("2026-12-18", 100), bar("2026-12-21", 101)]), [["2026-12-18", 100], ["2026-12-21", 101], ["2026-12-22", 103]]);
  assert.deepEqual(at([bar("2026-12-21", 103)]), [["2026-12-21", 103]], "no day is made up for an unplanned closure");
  assert.deepEqual(at([bar("2026-12-18", 100)]), [], "two days missing cannot be filled");
  assert.deepEqual(at([bar("2026-12-22", 101)], { prev: 104 }), [["2026-12-22", 101]], "a close that may be today's is not used");
});

test("the trading day before skips weekends and holidays", () => {
  assert.equal(tradingDayBefore("2026-12-28"), "2026-12-24");
  assert.equal(tradingDayBefore("2026-12-23"), "2026-12-22");
});

const rows = (...c) => c.map(([date, close]) => ({ date, close }));

test("splits are read from the unadjusted prices", () => {
  const adj = rows(["2026-01-01", 10], ["2026-01-02", 10.1], ["2026-01-05", 10.2], ["2026-01-06", 10.3]);
  const by = (r) => rows(["2026-01-01", 10 * r], ["2026-01-02", 10.1 * r], ["2026-01-05", 10.2], ["2026-01-06", 10.3]);
  assert.deepEqual(readSplits(adj, by(10)), [{ date: "2026-01-05", ratio: 10 }]);
  assert.deepEqual(readSplits(adj, by(1.5)), [{ date: "2026-01-05", ratio: 1.5 }]);
  assert.deepEqual(readSplits(adj, by(1 / 8)), [{ date: "2026-01-05", ratio: 1 / 8 }]);
  assert.deepEqual(readSplits(adj, by(1.0573)), [{ date: "2026-01-05", ratio: 1.0573 }], "a spin-off keeps its odd ratio");
  assert.deepEqual(readSplits(adj, by(1)), []);
});

test("history before an unadjusted spin-off is not used", () => {
  const r = rows(["2026-01-01", 400], ["2026-01-02", 404], ["2026-01-05", 200], ["2026-01-06", 150]);
  assert.deepEqual(afterLastJump(r).map((b) => b.date), ["2026-01-05", "2026-01-06"]);
});

const series = (over = {}) => ({
  dates: ["2026-12-21", "2026-12-22"], closes: [99, 100], adj: [49.5, 50], lows: [98, 97], volumes: [10, 20],
  quote: { time: 2, sessionStart: 0, sessionEnd: 1 }, ...over,
});
const fromBackup = (prev, price) => ({
  dates: ["2026-12-22", "2026-12-23"], closes: [prev, price], lows: [null, 101], volumes: [null, 7], quote: { price }, from: "CNBC",
});

test("a backup price is added after the close before it was compared", () => {
  const s = series();
  assert.equal(mergeRecent(s, fromBackup(100.1, 102)), "ok");
  assert.deepEqual([s.closes, s.adj, s.lows, s.volumes], [[99, 100, 102], [49.5, 50, 51], [98, 97, 101], [10, 20, 7]], "yesterday stays as it was");
  assert.equal(s.from, "CNBC");
  mergeRecent(s, { dates: ["2026-12-23"], closes: [103], lows: [101], volumes: [9], quote: {} });
  assert.deepEqual([s.closes.at(-1), s.from], [103, undefined], "Yahoo takes over again");
});

test("a backup price on another basis is not joined on", () => {
  const s = series();
  assert.equal(mergeRecent(s, fromBackup(10, 10.2)), "split");
  assert.equal(s.closes.at(-1), 100);
  assert.equal(mergeRecent(series({ dates: ["2026-12-17", "2026-12-18"] }), fromBackup(100, 102)), "gap");
});

test("a close from the backup replaces a price from the middle of that day", () => {
  const start = Date.parse("2026-12-22T14:30:00Z") / 1000;
  const s = series({ quote: { time: start + 60, sessionStart: start, sessionEnd: start + 23400 } });
  mergeRecent(s, fromBackup(100.5, 102));
  assert.deepEqual([s.closes, s.lows, s.volumes], [[99, 100.5, 102], [98, 97, 101], [10, 20, 7]]);
});

test("the market state can be read from a backup quote", () => {
  const q = readQuote(raw({ symbol: "SPY" }), now);
  const s = sessionInfo({ dates: ["2026-12-22", q.day], quote: q.quote }, now / 1000);
  assert.deepEqual([s.state, s.liveBar, s.completedThrough], ["open", true, "2026-12-22"]);
});
