const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../sources.js");
const { mergeRecent, sessionInfo, pctileBySym } = require("../server.js");
const track = require("../track.js");

test("headline scoring: direction words", () => {
  assert.equal(S.scoreText("Nvidia beats estimates, stock surges"), 1);
  assert.equal(S.scoreText("Regulators open probe as shares plunge"), -1);
  assert.equal(S.scoreText("Company to present at conference"), 0);
});

test("headline relevance: whole words for short keys, prefix for long ones", () => {
  const ups = S.relevanceKeys("UPS", "United Parcel Service, Inc.");
  assert.ok(S.isRelevant("UPS raises guidance", ups));
  assert.ok(!S.isRelevant("Analysts see upside in chip stocks", ups));
  const xom = S.relevanceKeys("XOM", "Exxon Mobil Corporation");
  assert.ok(S.isRelevant("ExxonMobil's new field comes online", xom));
  const aapl = S.relevanceKeys("AAPL", "Apple Inc.");
  assert.ok(S.isRelevant("Apple's services revenue hits record", aapl));
  assert.ok(!S.isRelevant("Stocks slide as yields jump", aapl));
});

test("news summary prefers on-topic headlines and weights recent ones more", () => {
  const now = Date.parse("2026-01-10T00:00:00Z");
  const day = 86400000;
  const h = (s, ageDays, relevant = true) => ({ title: "t" + ageDays + s, link: null, ts: now - ageDays * day, s, relevant });
  // three on-topic headlines: fresh positive x2 outweighs an old negative
  const a = S.summariseNews([h(1, 0), h(1, 1), h(-1, 6), h(-1, 0, false), h(-1, 0, false)], now);
  assert.ok(a.sentiment > 0.5, `got ${a.sentiment}`);
  assert.equal(a.relevant, 3);
  // a single classified headline is dampened, not reported as certainty
  const b = S.summariseNews([h(1, 0), h(0, 0), h(0, 1)], now);
  assert.ok(b.sentiment > 0 && b.sentiment < 0.5, `got ${b.sentiment}`);
  assert.equal(S.summariseNews([], now), null);
});

test("estimate revisions tolerate Yahoo's empty-object placeholders", () => {
  const out = {
    earningsTrend: {
      trend: [
        { period: "0q", epsRevisions: { upLast30days: { raw: 6 }, downLast30days: {} } },
        { period: "0y", epsRevisions: { upLast30days: { raw: 2 }, downLast30days: { raw: 2 } }, epsTrend: { current: { raw: 11 }, "30daysAgo": { raw: 10 } } },
        { period: "+1y", growth: { raw: 0.12 }, epsTrend: { current: { raw: 12 }, "30daysAgo": {} } },
      ],
    },
  };
  const e = S.parseEstimates(out);
  assert.equal(e.up30, 8);
  assert.equal(e.down30, 2);
  assert.equal(e.breadth, 0.6);
  assert.equal(e.chg30Pct, 10);
  assert.equal(e.growthNextYearPct, 12);
  assert.equal(S.parseEstimates({}), null);
});

test("mergeRecent appends new bars, updates the live bar, flags restatements", () => {
  const base = () => ({
    dates: ["2026-01-05", "2026-01-06"], closes: [100, 102], adj: [98, 99.96], volumes: [10, 11], quote: {},
  });
  const s = base();
  assert.equal(mergeRecent(s, { dates: ["2026-01-06", "2026-01-07"], closes: [103, 104], volumes: [12, 5], quote: { price: 104 } }), true);
  assert.deepEqual(s.dates, ["2026-01-05", "2026-01-06", "2026-01-07"]);
  assert.equal(s.closes[1], 103);
  assert.ok(Math.abs(s.adj[1] - 103 * 0.98) < 1e-9, "dividend factor preserved");
  assert.ok(Math.abs(s.adj[2] - 104 * 0.98) < 1e-9, "dividend factor carried forward");
  assert.equal(s.quote.price, 104);
  // a completed bar that suddenly reads 10x lower = a split -> caller must re-download
  const t = base();
  assert.equal(mergeRecent(t, { dates: ["2026-01-05", "2026-01-06"], closes: [10, 10.2], volumes: [100, 110], quote: {} }), false);
});

test("sessionInfo: the last bar is live only during its own session", () => {
  const start = Date.parse("2026-01-07T14:30:00Z") / 1000;
  const end = start + 6.5 * 3600;
  const spy = (last) => ({ dates: ["2026-01-05", "2026-01-06", last], quote: { sessionStart: start, sessionEnd: end, time: start } });
  const open = sessionInfo(spy("2026-01-07"), start + 3600);
  assert.deepEqual([open.state, open.liveBar, open.completedThrough], ["open", true, "2026-01-06"]);
  const pre = sessionInfo({ dates: ["2026-01-05", "2026-01-06"], quote: { sessionStart: start, sessionEnd: end } }, start - 1800);
  assert.deepEqual([pre.state, pre.liveBar, pre.completedThrough], ["pre", false, "2026-01-06"]);
  const closed = sessionInfo(spy("2026-01-07"), end + 60);
  assert.deepEqual([closed.state, closed.liveBar, closed.completedThrough], ["closed", false, "2026-01-07"]);
});

test("pctileBySym is tie-aware", () => {
  const m = pctileBySym([{ sym: "A", v: 1 }, { sym: "B", v: 1 }, { sym: "C", v: 3 }]);
  assert.equal(m.get("A"), 25);
  assert.equal(m.get("B"), 25);
  assert.equal(m.get("C"), 100);
});

test("track.scoreRanking: top-minus-bottom and IC of a ranking", () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ c: i, ret: i / 100 }));
  const r = track.scoreRanking(rows, "c");
  assert.ok(Math.abs(r.spread - (0.175 - 0.015)) < 1e-9);
  assert.ok(Math.abs(r.ic - 1) < 1e-9);
  assert.equal(track.scoreRanking(rows.slice(0, 5), "c"), null);
});
