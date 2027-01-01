import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const { WATCHLIST, SP500, LEFT, FIELDS, FIELDS_BY_SYMBOL, SECTOR_BY_SYMBOL } = createRequire(import.meta.url)("../universe.js");
// the page's source is ES modules without a package type: load it as one
const src = readFileSync(new URL("../src/summary.js", import.meta.url), "utf8");
const load = (text) => import("data:text/javascript," + encodeURIComponent(text));
const { searchStocks, inField, isFallen, FALLEN } = await load(src);
const { fmtGrowth, estimatesMeta, runUp, fell } = await load(readFileSync(new URL("../src/format.js", import.meta.url), "utf8"));

test("typing a symbol always finds that stock first", () => {
  const names = { V: "Visa Inc.", NVDA: "NVIDIA Corporation", F: "Ford Motor Company", GE: "GE Aerospace" };
  const stocks = [...WATCHLIST].reverse().map((symbol) => ({ symbol, name: names[symbol] || "Company " + symbol, fields: FIELDS_BY_SYMBOL[symbol] }));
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

test("every stock has a field, and every field is known stocks of one sector", () => {
  for (const s of [...WATCHLIST, ...LEFT]) assert.ok(FIELDS_BY_SYMBOL[s].length && SECTOR_BY_SYMBOL[s], s);
  const sectors = new Set(Object.values(SECTOR_BY_SYMBOL));
  for (const [field, symbols] of Object.entries(FIELDS)) {
    assert.ok(!sectors.has(field), field);
    assert.equal(new Set(symbols).size, symbols.length, field);
    for (const s of symbols) assert.ok(SECTOR_BY_SYMBOL[s], `${field}: ${s}`);
    assert.equal(new Set(symbols.map((s) => SECTOR_BY_SYMBOL[s])).size, 1, field);
  }
});

test("the list is 400 of the S&P 500 and 100 more, each stock once, and none that left", () => {
  assert.equal(SP500.length, 400);
  assert.equal(WATCHLIST.length, 500);
  assert.equal(new Set([...WATCHLIST, ...LEFT]).size, WATCHLIST.length + LEFT.length);
  for (const s of SP500) assert.ok(WATCHLIST.includes(s), s);
});

test("a search for what companies do finds them", () => {
  const names = { GS: "The Goldman Sachs Group, Inc.", NEM: "Newmont Corporation", FCX: "Freeport-McMoRan Inc.", TGT: "Target Corporation" };
  const stocks = ["GS", ...WATCHLIST.filter((s) => s !== "GS")].map((symbol) => ({
    symbol, name: names[symbol] || "Company " + symbol, sector: SECTOR_BY_SYMBOL[symbol], fields: FIELDS_BY_SYMBOL[symbol],
  }));
  const found = (q) => searchStocks(stocks, q).map((s) => s.symbol);
  const gold = WATCHLIST.filter((s) => FIELDS.Gold.includes(s));
  for (const q of ["gold", "Gold stocks"]) assert.deepEqual(found(q), [...gold, "GS"], q);
  for (const q of ["gold miner", "gold mining"]) assert.deepEqual(found(q), gold, q);
  assert.equal(found("goldman")[0], "GS");
  assert.equal(found("target")[0], "TGT");
  for (const f of Object.keys(FIELDS)) for (const s of FIELDS[f].filter((x) => WATCHLIST.includes(x))) assert.ok(found(f).includes(s), `${f}: ${s}`);
  assert.deepEqual(stocks.filter((s) => inField(s, "Gold")).map((s) => s.symbol), gold);
  assert.equal(stocks.filter((s) => inField(s, "Materials")).length, WATCHLIST.filter((s) => SECTOR_BY_SYMBOL[s] === "Materials").length);
  assert.equal(stocks.filter((s) => inField(s, "")).length, stocks.length);
  assert.ok(!inField({ symbol: "X", sector: "Energy" }, "Gold")); // an answer from before there were fields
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

test("the fallen are far below their high and in the better half of the ranking", () => {
  const s = (symbol, fromHighPct, rankPct) => ({ symbol, name: symbol + " Reliable Company", sector: "Technology", fields: ["Chips"], fromHighPct, rankPct });
  const stocks = [s("A", -30, 50), s("B", -29.9, 90), s("C", -60, 49), s("D", null, 90), s("E", -45, 100)];
  assert.deepEqual(stocks.filter(isFallen).map((x) => x.symbol), ["A", "E"]);
  assert.deepEqual(stocks.filter((x) => inField(x, FALLEN)).map((x) => x.symbol), ["A", "E"]);
  assert.equal(stocks.filter((x) => inField(x, "Chips")).length, 5);
  for (const q of ["fallen", "fallen stocks", "comeback", "fallen chips"]) assert.deepEqual(searchStocks(stocks, q).map((x) => x.symbol), ["A", "E"], q);
  assert.equal(searchStocks(stocks, "recov").length, 0); // only the whole word
  assert.equal(searchStocks(stocks, "reli").length, 5);
});
