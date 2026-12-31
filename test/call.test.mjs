import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// the page's source is ES modules without a package type: load it as one
const load = (file) => import("data:text/javascript," + encodeURIComponent(readFileSync(new URL("../src/" + file, import.meta.url), "utf8")));
const { callsOf, CALLS } = await load("call.js");
const { plan } = await load("holdings.js");

const order = Array.from({ length: 50 }, (_, i) => "S" + (i + 1)); // S1 ranks best
const rule = { horizon: 21, n: 10, keepTop: 30 };
const holding = (symbol, held) => ({ symbol, day: "2026-11-02", price: null, held, reviewDay: "2027-01-22" });
const withHeld = (list) => {
  const p = plan(list, order, rule);
  const calls = callsOf(order, rule, p.rows);
  return { p, calls, all: (call) => order.filter((s) => calls.get(s).call === call) };
};

test("with nothing held the top 10 are bought, and nothing is sold", () => {
  const { calls, all } = withHeld([]);
  assert.deepEqual(all("buy"), order.slice(0, 10));
  assert.deepEqual(all("hold"), order.slice(10, 30));
  assert.deepEqual(all("none"), order.slice(30));
  assert.deepEqual([calls.get("S11").place, calls.get("S11").total], [11, 50]);
});

test("what is held gets the call of the plan, wherever it ranks", () => {
  for (const symbol of order) {
    for (const days of [5, 21, 60]) {
      const { p, calls } = withHeld([holding(symbol, days)]);
      assert.equal(calls.get(symbol).call, p.sell.includes(symbol) ? "sell" : "hold", `${symbol} held ${days} days`);
    }
  }
});

test("nothing is bought while every place is taken", () => {
  const { all } = withHeld(order.slice(12, 22).map((s) => holding(s, 5)));
  assert.deepEqual(all("buy"), []);
  assert.deepEqual(all("pick"), order.slice(0, 10));
  // more than ten held: still nothing
  assert.deepEqual(withHeld(order.slice(12, 40).map((s) => holding(s, 5))).all("buy"), []);
});

test("a stock to sell is replaced by the one the plan names, and free places are filled", () => {
  // ten held, two of them to sell
  const full = withHeld([...order.slice(12, 20).map((s) => holding(s, 5)), holding("S40", 30), holding("S45", 30)]);
  assert.deepEqual(full.all("buy"), full.p.replacements);
  assert.deepEqual(full.p.replacements.map((s) => full.calls.get(s).insteadOf), full.p.sell);
  // three held, one of them to sell: eight places
  const some = withHeld([holding("S1", 5), holding("S20", 5), holding("S40", 30)]);
  assert.deepEqual(some.all("buy"), order.slice(1, 9));
  assert.deepEqual(some.calls.get("S2").insteadOf, "S40");
  assert.deepEqual(some.calls.get("S3").insteadOf, undefined);
  assert.deepEqual(some.all("pick"), ["S10"]);
});

test("nothing is said without a tested routine, or without days to count from", () => {
  assert.ok([...callsOf(order, null).values()].every((c) => c.call === null));
  // marked as bought today: the server has no dates for it yet
  const { calls, all } = withHeld([{ symbol: "S1", day: "2026-12-31", price: 10 }]);
  assert.equal(calls.get("S1").call, null);
  assert.equal(all("buy").length, 9); // it takes a place all the same
});

test("without a patient basket there is no middle ground, and every call has a word", () => {
  const calls = callsOf(order, { n: 10, keepTop: 10 });
  assert.deepEqual([calls.get("S10").call, calls.get("S11").call], ["buy", "none"]);
  for (const key of ["buy", "hold", "sell", "pick", "none"]) assert.ok(CALLS[key].label);
});
