import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// the page's source is ES modules without a package type: load it as one
const load = (name) => import("data:text/javascript," + encodeURIComponent(readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8")));
const { remember, changesSince, resultsSoon } = await load("changes.js");
const { gradesOf } = await load("grades.js");

const names = Array.from({ length: 200 }, (_, i) => "S" + (i + 1));
const ranking = (day, order = names, rankingId = "r1") => ({ day, rankingId, order });
/** The list with one stock taken to another place (1 = best). */
const moved = (order, symbol, to) => order.filter((s) => s !== symbol).toSpliced(to - 1, 0, symbol);
const all = { shown: new Set(names), mine: new Set(), n: 10 };

test("the day looked at before stays the one compared with, through every update of today", () => {
  let m = remember(null, ranking("2026-12-28"));
  assert.equal(m.base, null);
  m = remember(m, ranking("2026-12-30"));
  assert.equal(m.base.day, "2026-12-28");
  const later = ranking("2026-12-30", moved(names, "S50", 1));
  m = remember(JSON.parse(JSON.stringify(m)), later);
  assert.deepEqual([m.base.day, m.seen], ["2026-12-28", later]);
  assert.equal(remember(m, ranking("2026-12-29")).seen, later, "an older answer changes nothing");
  assert.equal(remember(m, ranking("2026-12-31")).base, later, "the last one of that day counts");
  assert.equal(remember({ seen: "damaged" }, later).base, null);
});

test("names what came into the picks and what left, and only far moves of one's own", () => {
  let order = moved(names, "S50", 3); // in, so S10 is out
  order = moved(order, "S100", 160); // far down
  order = moved(order, "S120", 125); // not far
  const c = changesSince(ranking("2026-12-28"), ranking("2026-12-30", order), { ...all, mine: new Set(["S100", "S120", "S50"]) });
  assert.equal(c.day, "2026-12-28");
  assert.deepEqual(c.into, [{ symbol: "S50", from: 50, to: 3 }]);
  assert.deepEqual(c.out, [{ symbol: "S10", from: 10, to: 11 }]);
  assert.deepEqual(c.moved, [{ symbol: "S100", from: 100, to: 160 }]);
  // a filter counts places among what it shows, on both days
  const even = new Set(names.filter((_, i) => i % 2));
  assert.deepEqual(changesSince(ranking("2026-12-28"), ranking("2026-12-30"), { ...all, shown: even }), { day: "2026-12-28", into: [], out: [], moved: [] });
});

test("says nothing where two rankings cannot be compared", () => {
  const now = ranking("2026-12-30");
  assert.equal(changesSince(null, now, all), null);
  assert.equal(changesSince(ranking("2026-12-30"), now, all), null);
  assert.equal(changesSince(ranking("2026-12-28", names, "r0"), now, all), null, "ranked another way");
  assert.equal(changesSince(ranking("2026-12-28", names.slice(0, 100)), now, all), null, "another list of stocks");
});

test("results due within a week, of one's own stocks only", () => {
  const s = (symbol, earningsInDays) => ({ symbol, earningsInDays });
  const stocks = [s("A", 7), s("B", 0), s("C", 8), s("D", null), s("E", 1), s("F", -1)];
  assert.deepEqual(resultsSoon(stocks, new Set(["A", "B", "C", "D", "F"])).map((x) => x.symbol), ["B", "A"]);
});

test("a grade is a fifth of the sector, and none is given on too little", () => {
  const stock = (i, sector, filings) => ({ symbol: sector + i, sector, chg6m: i, chg12m: i, filings });
  const tech = Array.from({ length: 20 }, (_, i) => stock(i, "Tech", { marketCap: 100, netIncome: i, revenue: 50 + i, fcfYieldPct: i, revenueGrowthPct: i, netMarginPct: i, roePct: i === 19 ? 5000 : i }));
  tech[5].filings = null;
  tech[6].filings = { netMarginPct: null, roePct: 900, revenue: 60, marketCap: 100 };
  const few = Array.from({ length: 9 }, (_, i) => stock(i, "Few", null));
  const g = gradesOf([...tech, ...few]);
  assert.deepEqual(g.get("Tech19"), { value: "A", growth: "A", profit: "A", momentum: "A" });
  assert.deepEqual(g.get("Tech0"), { value: "E", growth: "E", profit: "E", momentum: "E" });
  assert.deepEqual(g.get("Tech5"), { value: null, growth: null, profit: null, momentum: "D" });
  assert.deepEqual([g.get("Tech6").value, g.get("Tech6").profit], [null, null], "one price measure is too few, a return on almost no equity is none");
  assert.deepEqual(g.get("Few8").momentum, null, "nine companies are no sector to compare with");
  const count = {};
  for (let i = 0; i < 20; i++) count[g.get("Tech" + i).momentum] = (count[g.get("Tech" + i).momentum] || 0) + 1;
  assert.deepEqual(count, { A: 4, B: 4, C: 4, D: 4, E: 4 });
  // equal figures get equal letters
  const same = gradesOf(Array.from({ length: 12 }, () => 1).map((v, i) => ({ symbol: "X" + i, sector: "X", chg6m: v, chg12m: v })));
  assert.equal(new Set([...same.values()].map((x) => x.momentum)).size, 1);
});
