import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/stress.js", import.meta.url), "utf8");
const { stressTest, guess } = await import("data:text/javascript," + encodeURIComponent(src));

const stocks = {
  CALM: { stress: { beta: 0.5, falls: [-10, -5] } },
  WILD: { stress: { beta: 2.5, falls: [-60, null] } },
  NEW: { stress: { beta: null, falls: [null, null] } },
};
const run = (rows) => stressTest(rows, (s) => stocks[s], [{ from: "2020-02-19", to: "2020-03-23", pct: -34 }, { from: "2025-02-19", to: "2025-04-08", pct: -19 }]);

test("stocks count the same without values, and by value with them", () => {
  const even = run([{ symbol: "CALM" }, { symbol: "WILD" }]);
  assert.deepEqual(even.guesses.map((g) => g.market), [-10, -20, -30]);
  assert.equal(even.guesses[1].pct, (guess(0.5, 20) + guess(2.5, 20)) / 2);
  assert.deepEqual([even.value, even.real[0].pct], [null, -35]);
  const money = run([{ symbol: "CALM", value: 3000 }, { symbol: "WILD", value: 1000 }]);
  assert.deepEqual([money.value, money.guesses[0].pct, money.real[0].pct], [4000, (3 * guess(0.5, 10) + guess(2.5, 10)) / 4, -22.5]);
});

test("a stock without prices in a fall is not counted there, and says so", () => {
  const r = run([{ symbol: "CALM" }, { symbol: "WILD" }, { symbol: "NEW" }, { symbol: "GONE" }]);
  assert.deepEqual([r.n, r.real[1].n, r.real[1].pct], [2, 1, -5]);
  assert.deepEqual(r.leftOut, ["NEW", "GONE"]);
  assert.equal(run([{ symbol: "WILD" }]).real.length, 1); // the second fall: none of them was there
});

test("a stock that moves as the market does falls as it does, and none by more than all of it", () => {
  assert.ok(Math.abs(guess(1, 20) + 20) < 1e-9);
  assert.ok(guess(0.5, 20) > -20 && guess(2, 20) < -20);
  assert.ok(guess(2.9, 30) > -60 && guess(20, 50) > -100);
});

test("no stock to go by means no test", () => {
  assert.equal(run([{ symbol: "NEW" }]), null);
  assert.equal(run([]), null);
});
