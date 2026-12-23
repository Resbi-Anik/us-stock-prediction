const test = require("node:test");
const assert = require("node:assert/strict");
const { readHistory } = require("../yahoo");

const at = (iso) => Date.parse(iso) / 1000;
const chart = (closes, quoteTime) => ({
  meta: { regularMarketPrice: 475.64, regularMarketTime: at(quoteTime) },
  timestamp: ["2026-12-18T14:30Z", "2026-12-21T14:30Z", "2026-12-22T14:30Z"].map(at),
  indicators: {
    quote: [{ close: closes, low: [500, 495, null], volume: [3, 2, 1] }],
    adjclose: [{ adjclose: closes }],
  },
});

test("a day that just closed takes its price from the quote while its bar is empty", () => {
  const h = readHistory("AMD", chart([512.84, 504.94, null], "2026-12-22T21:00:01Z"));
  assert.equal(h.dates.at(-1), "2026-12-22");
  assert.deepEqual([h.closes.at(-1), h.adj.at(-1), h.lows.at(-1)], [475.64, 475.64, 475.64]);
});

test("an empty bar is left out when the quote is from another day", () => {
  const h = readHistory("AMD", chart([512.84, 504.94, null], "2026-12-21T21:00:01Z"));
  assert.equal(h.dates.at(-1), "2026-12-21");
  const mid = readHistory("AMD", chart([512.84, null, 475.64], "2026-12-22T21:00:01Z"));
  assert.deepEqual(mid.dates, ["2026-12-18", "2026-12-22"]);
});

test("a filled bar keeps its own close", () => {
  const h = readHistory("AMD", chart([512.84, 504.94, 476], "2026-12-22T21:00:01Z"));
  assert.equal(h.closes.at(-1), 476);
});
