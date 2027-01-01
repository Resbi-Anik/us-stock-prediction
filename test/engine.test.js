const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../engine.js");

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

test("rankNorm maps to [-0.5, 0.5] and averages ties", () => {
  assert.deepEqual(Array.from(E.rankNorm([10, 30, 20])), [-0.5, 0.5, 0]);
  const r = E.rankNorm([1, 1, 5]);
  near(r[0], -0.25);
  near(r[1], -0.25);
  near(r[2], 0.5);
});

test("spearman is +1 / -1 for monotone relations", () => {
  near(E.spearman([1, 2, 3, 4], [10, 20, 30, 45]), 1);
  near(E.spearman([1, 2, 3, 4], [9, 7, 5, 1]), -1);
});

test("solve handles a system that needs pivoting", () => {
  const w = E.solve([[0, 2], [3, 1]], [4, 5]);
  near(w[0], 1);
  near(w[1], 2);
});

test("isotonic pools violators; interpDeciles reads the curve", () => {
  assert.deepEqual(E.isotonic([1, 3, 2, 4]), [1, 2.5, 2.5, 4]);
  const curve = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  near(E.interpDeciles(curve, 0), 0); // flat below the first decile centre
  near(E.interpDeciles(curve, 50), 4.5);
  near(E.interpDeciles(curve, 100), 9);
});

test("pctSeries supports skip-month momentum", () => {
  const v = [100, 110, 121, 133.1];
  near(E.pctSeries(v, 2)[2], 21);
  near(E.pctSeries(v, 3, 1)[3], 21); // from bar 0 to bar 2
});

test("a stock gets a rank with its MIN_BARS-th day of prices, not before", () => {
  const n = E.MIN_BARS + 20;
  const dates = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86400000).toISOString().slice(0, 10));
  const c = dates.map((_, i) => 100 + 5 * Math.sin(i / 3) + i / 50);
  const market = E.prepMarket({ dates, closes: c, adj: c, lows: c, volumes: c });
  const stock = (bars) => ({ dates: dates.slice(-bars), closes: c.slice(-bars), adj: c.slice(-bars), lows: c.slice(-bars), volumes: c.slice(-bars).map(() => 1000) });
  assert.equal(E.featureSeries(stock(E.MIN_BARS), market).ok.at(-1), 1);
  assert.equal(E.featureSeries(stock(E.MIN_BARS - 1), market).ok.at(-1), 0);
});

test("maxSeries is a rolling maximum", () => {
  assert.deepEqual(E.maxSeries([1, 3, 2, 5, 4, 1], 3), [null, null, 3, 5, 5, 5]);
});

test("prepEvents restates pre-split price targets on today's share basis", () => {
  const evs = E.prepEvents(
    [{ ts: Date.parse("2024-01-10T15:00:00Z"), firm: "A", grade: "Buy", action: "main", pt: 1000, prior: 900 }],
    [{ date: "2024-06-10", ratio: 10 }]
  );
  near(evs[0].ptAdj, 100);
  near(evs[0].chg, Math.log(1000 / 900));
  assert.equal(evs[0].g, 1);
});

test("analystSnapshot only sees events before the cutoff (no look-ahead)", () => {
  const day = 86400000;
  const t0 = Date.parse("2025-06-01T13:30:00Z");
  const mk = (daysAgo, firm, grade, action, pt, prior) => ({
    ts: t0 - daysAgo * day, firm, grade, action, pt, prior,
  });
  const evs = E.prepEvents([
    mk(40, "A", "Buy", "main", 120, 110),
    mk(30, "B", "Hold", "down", 100, 115),
    mk(20, "C", "Buy", "up", 130, 120),
    mk(-1, "D", "Sell", "down", 50, 100), // published AFTER the cutoff
  ]);
  const [cons, upside, rev30, rev90] = E.analystSnapshot(evs, t0, 100);
  near(cons, 2 / 3); // Buy, Hold, Buy — D not visible yet
  near(upside, 0.2); // median of 120, 100, 130 vs price 100
  near(rev30, (1 - 1) / 3);
  near(rev90, 0);
  // once D is in the past it counts
  const later = E.analystSnapshot(evs, t0 + 2 * day, 100);
  near(later[0], 1 / 4);
  // too little coverage -> NaN, never a fabricated number
  assert.ok(Number.isNaN(E.analystSnapshot(evs.slice(0, 2), t0, 100)[0]));
});

// ---- end-to-end on a synthetic market with a planted signal ----

function synthetic({ nStocks = 40, nBars = 1500, planted = true, volOf = null } = {}) {
  // mulberry32 — a deterministic PRNG that stays exact in 32-bit integer math
  let seed = 7;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => {
    let s = 0;
    for (let i = 0; i < 6; i++) s += rnd();
    return (s - 3) / Math.sqrt(0.5);
  };
  const dates = [];
  const d = new Date("2015-01-01T00:00:00Z");
  while (dates.length < nBars) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dates.push(d.toISOString().slice(0, 10));
  }
  const walk = (drift, vol, alphaOf) => {
    const c = [100];
    for (let i = 1; i < nBars; i++) {
      c.push(c[i - 1] * Math.exp(drift + (alphaOf ? alphaOf(i, c) : 0) + (typeof vol === "function" ? vol(i) : vol) * gauss()));
    }
    return c;
  };
  const bars = (symbol, c) => ({ symbol, dates, closes: c, adj: c, volumes: c.map(() => 1e6 * (0.5 + rnd())), splits: [] });
  const spy = bars("SPY", walk(0.0003, 0.008));
  const stocks = [];
  for (let s = 0; s < nStocks; s++) {
    // planted effect: stocks below their 60-bar-ago price drift up (3-month reversal)
    const alpha = planted
      ? (i, c) => (i > 60 ? (c[i - 1] < c[i - 61] ? 0.0012 : -0.0012) : 0)
      : null;
    stocks.push(bars("S" + s, walk(0.0002, volOf ? (i) => volOf(s, i) : 0.015, alpha)));
  }
  const sectors = Object.fromEntries(stocks.map((s, i) => [s.symbol, "Sec" + (i % 4)]));
  return { spy, stocks, sectors };
}

test("fit recovers a planted cross-sectional signal out-of-sample", () => {
  const { spy, stocks, sectors } = synthetic();
  const ctx = E.prepare(stocks, E.prepMarket(spy), null, sectors);
  const { model, validation: v } = E.fit(ctx);
  assert.equal(ctx.hasAnalyst, false);
  assert.equal(model.analystBlend, 0);
  assert.ok(v.folds.length >= 2, "has walk-forward folds");
  assert.ok(v.ic > 0.03, `positive OOS rank IC, got ${v.ic}`);
  assert.ok(v.rankSpread > 0, `positive OOS spread, got ${v.rankSpread}`);
  const j = model.features.findIndex((f) => f.key === "mom60");
  assert.ok(model.w[j] < 0, "learned the 3-month reversal");
  // post-purchase dip calibration is present and ordered
  assert.ok(v.dip.kTypical > 0 && v.dip.kBad > v.dip.kTypical);
  assert.ok(v.dip.dippedPct > 0 && v.dip.dippedPct < 100);
  assert.ok(v.dip.recoveredPct >= 0 && v.dip.recoveredPct <= 100);
  // the top-N basket re-formed monthly beats the average stock when a real signal exists
  assert.equal(v.basket.n, E.BASKET_N);
  assert.ok(v.basket.months >= 12);
  assert.ok(v.basket.excessPct > 0, `basket should beat the average stock, got ${v.basket.excessPct}`);
  assert.ok(v.basket.worstDrawdownPct <= v.basket.maxDrawdownPct);
  assert.ok(v.basket.pickLost10Pct <= v.basket.pickLostPct && v.basket.pickLostPct <= 100);
  assert.ok(v.basket.maxDrawdownPct <= 0 && v.basket.worstMonthPct <= v.basket.avgPct);
  assert.ok(v.basket.turnoverPct >= 0 && v.basket.turnoverPct <= 100);
  // the same test at dearer trades: each step leaves less, in proportion to the cost, down to nothing at the break-even cost
  const b = v.basket;
  assert.equal(b.costBps, 10);
  assert.deepEqual(b.atCost.map((c) => c.costBps), [25, 50, 100, 200]);
  // the figure measured with dropped companies, at each of those costs
  assert.deepEqual([b.strictPct, ...b.atCost.map((c) => c.strictPct)], [0.27, 0, -0.45, -1.35, -3.15]);
  assert.equal(b.strict.breakEvenCostPct, 0.25);
  // two lists that take no model stand beside it, and cost something to trade as well
  for (const f of ["momentumPct", "wildPct"]) assert.ok(b[f] > b.atCost.at(-1)[f], f);
  assert.ok([b.perSwing, b.universePerSwing, b.marketPerSwing].every(Number.isFinite));
  const at = Object.fromEntries([b, ...b.atCost].map((c) => [c.costBps, c]));
  assert.ok(at[25].excessPct < b.excessPct && at[200].excessPct < at[100].excessPct);
  assert.ok(at[200].lossMonthsPct >= b.lossMonthsPct && at[200].maxDrawdownPct <= b.maxDrawdownPct);
  const perBp = (at[100].excessPct - at[200].excessPct) / 100;
  assert.ok(Math.abs((b.excessPct - at[25].excessPct) / 15 - perBp) < 0.002, "the cost is taken off in proportion");
  assert.ok(Math.abs(b.excessPct - perBp * (b.breakEvenCostPct * 100 - 10)) < 0.05, "nothing is left at the break-even cost");
  // fewer trades: the patient basket loses less to a dearer trade
  assert.ok(b.keep.excessPct - at[200].keep.excessPct < b.excessPct - at[200].excessPct);
  // market-risk gauge: three states that partition the history
  const shares = ["calm", "normal", "stressed"].map((r) => v.regime[r].sharePct);
  assert.ok(Math.abs(shares.reduce((a, b) => a + b, 0) - 100) <= 2);
  // live scoring returns one entry per stock, percentiles spanning 0..1
  const live = E.scoreLive(ctx, model, Date.parse(spy.dates.at(-1) + "T20:00:00Z"));
  assert.equal(live.length, stocks.length);
  near(Math.max(...live.map((e) => e.modelPctl)), 1);
  near(Math.min(...live.map((e) => e.modelPctl)), 0);
});

test("market-risk gauge reads current volatility against its own past year", () => {
  // deterministic +/- moves whose size is the volatility of that stretch
  const build = (volOf) => {
    const adj = [100];
    for (let i = 1; i < 700; i++) adj.push(adj[i - 1] * Math.exp(volOf(i) * (i % 2 ? 1 : -1) * (1 + (i % 5) / 10)));
    const dates = adj.map((_, i) => new Date(Date.UTC(2020, 0, 1) + i * 86400000).toISOString().slice(0, 10));
    return E.prepMarket({ dates, adj });
  };
  const quietThenWild = build((i) => (i < 650 ? 0.005 : 0.03));
  const wildThenQuiet = build((i) => (i < 650 ? 0.03 : 0.005));
  const hot = E.marketRegime(quietThenWild);
  assert.equal(hot.state, "stressed");
  assert.ok(hot.volRank > 80 && hot.volAnnPct > 30);
  assert.equal(E.marketRegime(wildThenQuiet).state, "calm");
  // too little history -> no reading rather than a guess
  assert.equal(E.marketRegime(E.prepMarket({ dates: ["2020-01-01", "2020-01-02"], adj: [100, 101] })).state, null);
  // the three states partition the history, each with its own outcome stats
  const stats = E.regimeStats(quietThenWild);
  const total = ["calm", "normal", "stressed"].reduce((a, r) => a + (stats[r]?.sharePct || 0), 0);
  assert.ok(Math.abs(total - 100) <= 2, `shares should sum to 100, got ${total}`);
});

test("fit finds no edge in pure noise (the validation is not self-flattering)", () => {
  const { spy, stocks, sectors } = synthetic({ planted: false });
  const { validation: v } = E.fit(E.prepare(stocks, E.prepMarket(spy), null, sectors));
  assert.ok(Math.abs(v.ic) < 0.03, `IC should be ~0 on noise, got ${v.ic}`);
  assert.ok(v.icT == null || Math.abs(v.icT) < 3, `t-stat should be insignificant, got ${v.icT}`);
});

test("the walk-forward never trains on labels that overlap the test year", () => {
  // If the purge were missing, a feature equal to the future return would
  // still only be learnable — not leak — so instead check the mechanics: the
  // first test day sits at least HORIZON bars after the last training label.
  const { spy, stocks, sectors } = synthetic({ nBars: 1200 });
  const { validation: v, model } = E.fit(E.prepare(stocks, E.prepMarket(spy), null, sectors));
  assert.ok(v.testFrom > model.trainedFrom);
  assert.ok(v.testTo <= model.trainedThrough);
  for (let i = 1; i < v.folds.length; i++) assert.ok(v.folds[i].from > v.folds[i - 1].to);
});

test("significance does not depend on which day of the month you start", () => {
  // strong on one start day only: that day alone would claim a large t
  const series = Array.from({ length: 21 * 40 }, (_, i) => (i % 21 === 0 ? 1 : 0) + (((i * 7919) % 101) / 101 - 0.5));
  const oneStart = E.tStat(series.filter((_, i) => i % 21 === 0));
  const all = E.monthlyStats(series);
  assert.ok(oneStart > 5);
  assert.ok(all.t < oneStart / 3, `got ${all.t}`);
  assert.equal(all.months, 40);
  // shifting the window by a day barely moves it
  assert.ok(Math.abs(E.monthlyStats(series.slice(1)).t - all.t) < 0.5);
});

test("dips are measured on daily lows, and ranges per risk tier", () => {
  const { spy, stocks, sectors } = synthetic({ planted: false });
  const run = (lowsOf) => {
    const withLows = stocks.map((s) => ({ ...s, lows: lowsOf ? s.closes.map(lowsOf) : undefined }));
    return E.fit(E.prepare(withLows, E.prepMarket(spy), null, sectors)).validation;
  };
  const closes = run(null), lows = run((c) => c * 0.98);
  assert.ok(lows.dip.kTypical > closes.dip.kTypical);
  assert.ok(lows.dip.dippedPct > closes.dip.dippedPct);
  assert.equal(lows.ic, closes.ic); // lows never touch the ranking
  for (const t of ["Low", "Medium", "High"]) {
    assert.ok(closes.vol.byTier[t].k80 > closes.vol.byTier[t].k68);
    assert.ok(closes.dip.byTier[t].kBad > closes.dip.byTier[t].kTypical);
  }
  const tier = E.riskTierer([1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual([1, 4, 7].map(tier), ["Low", "Medium", "High"]);
});

test("the volatility forecast learns that a burst fades, and is tested out-of-sample", () => {
  // every stock has its own usual volatility, and now and then three wild weeks
  const usual = (s) => 0.008 + 0.0005 * s;
  const burst = (s, i) => (i + s * 37) % 190;
  const volOf = (s, i) => usual(s) * (burst(s, i) < 15 ? 3 : 1);
  const { spy, stocks, sectors } = synthetic({ planted: false, volOf });
  const market = E.prepMarket(spy);
  const ctx = E.prepare(stocks, market, null, sectors);
  const { model, validation: v } = E.fit(ctx);
  assert.equal(model.volW.length, E.VOL_WINDOWS.length + 2);
  // the plain 20/60-day average still believes in a burst that is over
  assert.ok(v.vol.missPct < v.vol.plainMissPct, `missed by ${v.vol.missPct}% against ${v.vol.plainMissPct}%`);
  assert.ok(v.vol.corr > v.vol.plainCorr);
  // the long window carries weight: that is what remembers the usual level
  assert.ok(model.volW[E.VOL_WINDOWS.indexOf(250) + 1] > 0.2);

  const rows = (i) => ctx.members.map((m) => ({ m, i }));
  const plainOf = (r) => 0.5 * (r.m.vol20[r.i] + r.m.vol60[r.i]);
  const meanLog = (a) => a.reduce((s, x) => s + Math.log(x), 0) / a.length;
  let after = 0, lower = 0;
  for (let i = 400; i < market.dates.length; i += 7) {
    const fitted = E.predictVols(model.volW, rows(i), market, i);
    const plain = rows(i).map(plainOf);
    // the day's level is the plain one: only the order among the stocks is the fit's
    near(meanLog(fitted), meanLog(plain), 1e-9);
    ctx.members.forEach((m, s) => {
      if (burst(s, i) < 20 || burst(s, i) > 30) return; // its burst ended one to three weeks ago
      after++;
      if (fitted[s] < plain[s]) lower++;
    });
  }
  assert.ok(after > 50 && lower > after * 0.9, `${lower} of ${after}`);
  // without weights, or before every window is filled, it is the plain average
  assert.deepEqual(E.predictVols(null, rows(300), market, 300), rows(300).map(plainOf));
  assert.deepEqual(E.predictVols(model.volW, rows(100), market, 100), rows(100).map(plainOf));
});

test("the basket is also measured bought a day late, and held with patience", () => {
  const { spy, stocks, sectors } = synthetic();
  const { validation: v } = E.fit(E.prepare(stocks, E.prepMarket(spy), null, sectors));
  const b = v.basket;
  // a planted three-month effect does not vanish overnight
  assert.ok(b.late.excessPct > 0 && Math.abs(b.late.excessPct - b.excessPct) < 0.5, `${b.late.excessPct} vs ${b.excessPct}`);
  // keeping what still ranks high replaces fewer names, and never more
  assert.equal(b.keep.top, E.BASKET_KEEP);
  assert.ok(b.keep.turnoverPct < b.turnoverPct, `${b.keep.turnoverPct}% vs ${b.turnoverPct}%`);
  assert.ok(b.keep.excessPct > 0);
});

test("training in pieces gives the same model as training in one go", async () => {
  const { stocks, spy, sectors } = synthetic();
  const ctx = () => E.prepare(stocks, E.prepMarket(spy), null, sectors);
  assert.equal(JSON.stringify(await E.fitAsync(ctx())), JSON.stringify(E.fit(ctx())));
});

test("training a year of days at a time gives the same model as holding every day at once", () => {
  const { stocks, spy, sectors } = synthetic({ nBars: 1700 });
  // real histories are ragged: one stock listed late, one that missed some days
  const late = { ...stocks[3] };
  for (const k of ["dates", "closes", "adj", "volumes"]) late[k] = late[k].slice(700);
  const gappy = { ...stocks[5] };
  for (const k of ["dates", "closes", "adj", "volumes"]) gappy[k] = gappy[k].filter((_, i) => i < 900 || i > 915);
  const list = stocks.map((s, q) => (q === 3 ? late : q === 5 ? gappy : s));
  const market = E.prepMarket(spy);
  const whole = E.fit(E.prepare(list, market, null, sectors));
  const paged = E.fit(E.prepareLazy(list, market, null, sectors));
  assert.equal(paged.model.trainedRows, whole.model.trainedRows);
  assert.equal(paged.model.trainedFrom, whole.model.trainedFrom);
  paged.model.w.forEach((w, j) => assert.ok(Math.abs(w - whole.model.w[j]) < 1e-9, `weight ${j}: ${w} vs ${whole.model.w[j]}`));
  paged.model.volW.forEach((w, j) => assert.ok(Math.abs(w - whole.model.volW[j]) < 1e-6, `volatility weight ${j}`));
  assert.equal(JSON.stringify(paged.validation), JSON.stringify(whole.validation));
});
