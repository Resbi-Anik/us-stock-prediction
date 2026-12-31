const test = require("node:test");
const assert = require("node:assert/strict");
const { fromHigh, portfolioRisk, marketFalls, stressReader } = require("../risk.js");

// 260 days of returns from a fixed sequence, so every run is the same
const N = 260;
const dates = Array.from({ length: N }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10));
const noise = (seed) => {
  let x = seed;
  return Array.from({ length: N }, () => ((x = (x * 16807) % 2147483647) / 2147483647 - 0.5) * 0.04);
};
const series = (returns, days = dates) => {
  let v = 100;
  return { dates: days, adj: returns.slice(0, days.length).map((r) => (v *= Math.exp(r))) };
};
const market = noise(11);
const own = noise(918273645); // (a seed that is a small multiple of the other gives a related sequence)
const all = {
  SPY: series(market),
  SAME: series(market), // moves exactly as the market does
  TWICE: series(market.map((r) => 2 * r)),
  OWN: series(own), // has nothing to do with it
  NEW: series(own.slice(0, 50), dates.slice(-50)),
};
const risk = (rows, sigma = 0.1) => portfolioRisk(rows, (s) => all[s] || null, () => sigma, all.SPY);

test("stocks that move together do not steady each other, and unrelated ones do", () => {
  const together = risk([{ symbol: "SAME" }, { symbol: "TWICE" }]);
  assert.equal(together.swingPct, 10); // the forecast of each is 10%, and they are one stock in effect
  assert.equal(together.beta, 1.5);
  const apart = risk([{ symbol: "SAME" }, { symbol: "OWN" }]);
  assert.ok(Math.abs(apart.swingPct - 10 / Math.SQRT2) < 0.6, `${apart.swingPct} is not near 7.1`);
  assert.equal(apart.alonePct, 10);
  assert.deepEqual([apart.byValue, apart.largest], [false, null]);
});

test("each counts by what it is worth, once every one has a value", () => {
  const r = risk([{ symbol: "TWICE", value: 3000 }, { symbol: "SAME", value: 1000 }]);
  assert.deepEqual([r.beta, r.byValue, r.largest], [1.75, true, { symbol: "TWICE", pct: 75 }]);
  assert.deepEqual([risk([{ symbol: "TWICE", value: 3000 }, { symbol: "SAME" }]).beta], [1.5]);
});

test("a stock with too little to go by is named, and nothing is said without any", () => {
  const r = risk([{ symbol: "SAME" }, { symbol: "NEW" }, { symbol: "GONE" }]);
  assert.deepEqual([r.leftOut, r.beta], [["NEW", "GONE"], 1]);
  assert.equal(risk([{ symbol: "NEW" }]), null);
  assert.equal(risk([]), null);
  assert.equal(risk([{ symbol: "SAME" }], null), null); // no volatility forecast yet
  assert.equal(portfolioRisk([{ symbol: "SAME" }], () => all.SAME, () => 0.1, undefined), null);
});

test("the market's falls run from a high to the low before the next high", () => {
  const market = { dates: ["a", "b", "c", "d", "e", "f", "g", "h"], adj: [100, 120, 90, 96, 121, 115, 130, 100] };
  assert.deepEqual(marketFalls(market), [{ from: "b", to: "c", pct: -25 }, { from: "g", to: "h", pct: -23.1 }]); // the last is not over
  assert.deepEqual(marketFalls(market, 0.24).length, 1);
});

test("each stock says how it moves with the market and what it did in the falls it was there for", () => {
  const falls = [{ from: dates[0], to: dates[30], pct: -20 }, { from: dates[220], to: dates[250], pct: -20 }];
  const read = stressReader(all.SPY, falls);
  assert.equal(read(all.TWICE).beta, 2);
  assert.equal(read(all.SAME).falls[0], +((all.SAME.adj[30] / all.SAME.adj[0] - 1) * 100).toFixed(1));
  assert.equal(read(all.NEW).beta, null); // 50 days
  assert.equal(read(all.NEW).falls[0], null);
  assert.equal(typeof read(all.NEW).falls[1], "number");
});

test("the distance from the high looks back one year, not further, and needs that year", () => {
  const adj = [500, ...Array(100).fill(100), 200, ...Array(150).fill(120), 130];
  assert.equal(adj.length, 253);
  assert.equal(fromHigh(adj, 252), -35); // the 500 is a day too old
  assert.equal(fromHigh(adj, 251), -76);
  assert.equal(fromHigh(adj, 250), null);
  assert.equal(fromHigh([...adj, 210], 253), 0);
});
