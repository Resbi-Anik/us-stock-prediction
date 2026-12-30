const test = require("node:test");
const assert = require("node:assert/strict");
const { portfolioRisk } = require("../risk.js");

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
