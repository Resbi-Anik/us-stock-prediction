import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../src/results.js", import.meta.url), "utf8");
const { resultWeeks } = await import("data:text/javascript," + encodeURIComponent(source));

const co = (symbol, earningsDate, marketCap) => ({ symbol, earningsDate, stats: { marketCap } });

test("companies are listed by week and day, the reader's own first, then the largest", () => {
  const stocks = [co("A", "2027-01-05", 5), co("B", "2027-01-05", 50), co("C", "2027-01-05", 1), co("D", "2026-12-31", 9), co("E", "2027-01-03", 9), co("F", "2027-01-04", 9), co("OLD", "2026-12-30", 9), co("FAR", "2027-03-01", 9), co("NONE", null, 9), { symbol: "Z", earningsDate: "2027-01-05" }];
  const weeks = resultWeeks(stocks, new Set(["C"]), "2026-12-31");
  assert.deepEqual(weeks.map((w) => [w.monday, w.friday, w.inWeeks, w.n]), [["2026-12-28", "2027-01-01", 0, 2], ["2027-01-04", "2027-01-08", 1, 5]]);
  assert.deepEqual(weeks[0].days.map((d) => d.day), ["2026-12-31", "2027-01-03"]);
  assert.deepEqual(weeks[1].days.map((d) => d.stocks.map((s) => s.symbol)), [["F"], ["C", "B", "A", "Z"]]);
  assert.deepEqual(resultWeeks([], new Set(), "2026-12-31"), []);
});
