import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// the page's source is ES modules without a package type: load it as one
const { plan, bookCsv } = await import("data:text/javascript," + encodeURIComponent(readFileSync(new URL("../src/holdings.js", import.meta.url), "utf8")));

const order = Array.from({ length: 50 }, (_, i) => "S" + (i + 1)); // S1 ranks best
const rule = { horizon: 21, keepTop: 30 };
const holding = (symbol, held, reviewDay) => ({ symbol, day: "2026-11-02", price: null, held, reviewDay });

test("a holding waits out its first month, then is kept while it ranks high and sold when it does not", () => {
  const p = plan(
    [
      holding("S40", 5, "2027-01-22"), // ranks low, but the month is not up
      holding("S30", 21, "2027-02-01"), // the month is up today, and it is the last place that is kept
      holding("S31", 21, "2027-02-01"), // one place lower
      holding("S2", 60, "2027-01-08"),
      holding("GONE", 30, "2027-01-15"), // not ranked today
      { symbol: "S3", day: "2026-12-30", price: 10 }, // the server has no prices yet: no dates
    ],
    order,
    rule,
  );
  const acts = Object.fromEntries(p.rows.map((r) => [r.symbol, [r.place, r.act]]));
  assert.deepEqual(acts, { S40: [40, "wait"], S30: [30, "keep"], S31: [31, "sell"], S2: [2, "keep"], GONE: [null, null], S3: [3, null] });
  // to sell first, then by the day to look again, those without one last
  assert.deepEqual(p.rows.map((r) => r.symbol), ["S31", "S2", "GONE", "S40", "S30", "S3"]);
  assert.deepEqual(p.sell, ["S31"]);
  // the best-ranked stock not held: S2 and S3 are
  assert.deepEqual(p.replacements, ["S1"]);
  // the earliest look at one the routine has something to say about
  assert.equal(p.nextDay, "2027-01-08");
});

test("without a tested routine, or without holdings, there is no advice", () => {
  const p = plan([holding("S40", 30, "2027-01-22")], order, null);
  assert.deepEqual([p.rows[0].place, p.rows[0].act, p.sell, p.replacements, p.nextDay], [40, null, [], [], null]);
  assert.deepEqual(plan([], order, rule), { rows: [], sell: [], replacements: [], nextDay: null });
});

test("the reader's own list as a file: what is held, then what was sold, and nothing made up", () => {
  const text = bookCsv(
    [{ symbol: "KO", day: "2026-12-01", price: null, shares: 2, cost: 180, value: 186, gain: 6, retPct: 3.33, avgPct: 1 }, { symbol: "PEP", day: "2026-12-02", retPct: null, avgPct: null }],
    [{ symbol: "AMD", day: "2026-10-01", price: 100, soldDay: "2026-11-02", soldPrice: 120, retPct: 20, avgPct: 2 }],
  );
  const lines = text.split("\r\n");
  assert.deepEqual(lines.slice(1), ["KO,2026-12-01,,2,180,186,,,6,3.33,1", "PEP,2026-12-02,,,,,,,,,", "AMD,2026-10-01,100,,,,2026-11-02,120,,20,2", ""]);
  assert.ok(lines.every((l) => !l || l.split(",").length === 11));
});

test("kept at its look, a stock is not judged again before the next one", () => {
  const late = (place, lookPlace, held = 25) => plan([{ ...holding("S" + place, held, "2027-02-02"), lookPlace }], order, rule).rows[0].act;
  assert.equal(late(45, 12), "keep", "it fell out of the top 30 after its look");
  assert.equal(late(45, 31), "sell", "it was out at its look");
  assert.equal(late(45, undefined), "sell", "no day on file tells: today's rank does");
  assert.equal(late(8, 40), "keep", "it is back");
  assert.equal(late(45, 12, 5), "wait");
  // the places of other days are in the whole ranking, not in a filtered one
  assert.equal(plan([{ ...holding("S45", 25, "2027-02-02"), lookPlace: 12 }], order, rule, false).rows[0].act, "sell");
});
