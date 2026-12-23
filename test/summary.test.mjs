import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const { WATCHLIST } = createRequire(import.meta.url)("../universe.js");
// the page's source is ES modules without a package type: load it as one
const src = readFileSync(new URL("../src/summary.js", import.meta.url), "utf8");
const load = (text) => import("data:text/javascript," + encodeURIComponent(text));
const { searchStocks } = await load(src);
const { fmtGrowth, estimatesMeta, runUp, fell } = await load(readFileSync(new URL("../src/format.js", import.meta.url), "utf8"));

test("typing a symbol always finds that stock first", () => {
  const names = { V: "Visa Inc.", NVDA: "NVIDIA Corporation", F: "Ford Motor Company", GE: "GE Aerospace" };
  const stocks = [...WATCHLIST].reverse().map((symbol) => ({ symbol, name: names[symbol] || "Company " + symbol }));
  for (const s of WATCHLIST) assert.equal(searchStocks(stocks, s)[0].symbol, s);
  assert.equal(searchStocks(stocks, "visa")[0].symbol, "V");
  assert.equal(searchStocks(stocks, "ford")[0].symbol, "F");
  assert.equal(searchStocks(stocks, "").length, 0);
});

test("a symbol and a name typed together find the stock", () => {
  const stocks = [
    ["GOOGL", "Alphabet Inc."], ["AAPL", "Apple Inc."], ["AMZN", "Amazon.com, Inc."], ["JNJ", "Johnson & Johnson"], ["AMAT", "Applied Materials, Inc."],
  ].map(([symbol, name]) => ({ symbol, name }));
  const first = (q) => searchStocks(stocks, q)[0]?.symbol;
  for (const q of ["Apple (AAPL)", "AAPL Apple Inc.", "NASDAQ:AAPL", "apple stock"]) assert.equal(first(q), "AAPL", q);
  assert.equal(first("AMZN stock"), "AMZN");
  assert.equal(first("Google Alphabet"), "GOOGL");
  assert.equal(first("J&J"), "JNJ");
  assert.equal(searchStocks([{ symbol: "RTX", name: "RTX Corporation" }], "raytheon").length, 1);
  for (const q of ["zzz", "stock", "apple amazon"]) assert.equal(first(q), undefined, q);
});

test("extreme growth is put in words that are true", () => {
  assert.equal(fmtGrowth(12.34), "+12.3%");
  assert.equal(fmtGrowth(332.9), "4.3× the year before");
  assert.equal(fmtGrowth(-6176), "fell to a loss");
  assert.equal(fmtGrowth(4000), "41× the year before");
});

test("estimate changes sort by the counts shown; a run-up knows its window", () => {
  assert.ok(estimatesMeta({ up30: 2, down30: 0, breadth: null }).order > estimatesMeta({ up30: 0, down30: 2, breadth: null }).order);
  assert.equal(runUp({ chg5d: 12, chg20d: -3 }).week, true);
  assert.ok(!runUp({ chg5d: 0.6, chg20d: 36 }).week);
});

test("a crash is flagged as clearly as a rise, and both can apply", () => {
  assert.deepEqual(fell({ chg1d: -13.9, chg5d: -8 }), { text: "14% in one day", short: "▼14% day" });
  assert.equal(fell({ chg1d: -3, chg5d: -10.4 }).text, "10% in the past week");
  assert.equal(fell({ chg1d: null, chg5d: -9.9 }), null);
  const both = { chg1d: -11, chg5d: 2, chg20d: 25 };
  assert.ok(fell(both) && runUp(both));
});
