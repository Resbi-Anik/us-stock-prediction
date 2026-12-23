const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../sources.js");
const { mergeRecent, sessionInfo, pctileBySym, attachFreshInfo } = require("../server.js");
const track = require("../track.js");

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
  assert.equal(mergeRecent(s, { dates: ["2026-01-06", "2026-01-07"], closes: [103, 104], volumes: [12, 5], quote: { price: 104 } }), "ok");
  assert.deepEqual(s.dates, ["2026-01-05", "2026-01-06", "2026-01-07"]);
  assert.equal(s.closes[1], 103);
  assert.ok(Math.abs(s.adj[1] - 103 * 0.98) < 1e-9, "dividend factor preserved");
  assert.ok(Math.abs(s.adj[2] - 104 * 0.98) < 1e-9, "dividend factor carried forward");
  assert.equal(s.quote.price, 104);
  // a completed bar that suddenly reads 10x lower = a split -> caller must re-download
  const t = base();
  assert.equal(mergeRecent(t, { dates: ["2026-01-05", "2026-01-06"], closes: [10, 10.2], volumes: [100, 110], quote: {} }), "split");
});

test("sessionInfo: the last bar is live only during its own session", () => {
  const start = Date.parse("2026-01-07T14:30:00Z") / 1000;
  const end = start + 6.5 * 3600;
  const spy = (last) => ({ dates: ["2026-01-05", "2026-01-06", last], quote: { sessionStart: start, sessionEnd: end, time: start + 3600 } });
  const open = sessionInfo(spy("2026-01-07"), start + 3600);
  assert.deepEqual([open.state, open.liveBar, open.completedThrough], ["open", true, "2026-01-06"]);
  const pre = sessionInfo({ dates: ["2026-01-05", "2026-01-06"], quote: { sessionStart: start, sessionEnd: end } }, start - 1800);
  assert.deepEqual([pre.state, pre.liveBar, pre.completedThrough], ["pre", false, "2026-01-06"]);
  const closed = sessionInfo(spy("2026-01-07"), end + 60);
  assert.deepEqual([closed.state, closed.liveBar, closed.completedThrough], ["closed", false, "2026-01-07"]);
  // no trade for a while although the session should still run: an early close
  const early = sessionInfo(spy("2026-01-07"), start + 3 * 3600);
  assert.deepEqual([early.state, early.liveBar, early.completedThrough], ["closed", false, "2026-01-07"]);
});

test("a mid-session price is not kept as the close of a day the new answer lacks", () => {
  const start = Date.parse("2026-01-06T14:30:00Z") / 1000;
  const old = {
    dates: ["2026-01-05", "2026-01-06"], closes: [100, 103], adj: [100, 103], lows: [99, 102], volumes: [5, 2],
    quote: { sessionStart: start, sessionEnd: start + 23400, time: start + 3600 },
  };
  const next = { dates: ["2026-01-05", "2026-01-07"], closes: [100, 104], adj: [100, 104], lows: [99, 101], volumes: [5, 3], quote: {} };
  mergeRecent(old, next);
  assert.deepEqual([old.dates, old.closes], [["2026-01-05", "2026-01-07"], [100, 104]]);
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

test("a ranking taken during the session is frozen once the market closes", () => {
  const snap = (v, late) => ({ date: "2026-12-18", v, ...(late ? {} : { live: true }) });
  let s = track.keep([], snap("midday"));
  s = track.keep(s, snap("near close"));
  assert.equal(s[0].v, "near close");
  s = track.keep(s, snap("weekend news", true)); // must not replace it
  assert.deepEqual(s.map((x) => x.v), ["near close"]);
  // first seen after the close: kept without the mark, until a live one exists
  let l = track.keep([], snap("friday night", true));
  l = track.keep(l, snap("sunday", true));
  assert.deepEqual(l.map((x) => [x.v, x.live]), [["sunday", undefined]]);
});

test("a spin-off's 6% restatement forces a re-download, but not in a loop", () => {
  const bars = () => ({ dates: ["2026-01-05", "2026-01-06"], closes: [100, 100], adj: [100, 100], lows: [99, 99], volumes: [1, 1], quote: {} });
  const restated = { dates: ["2026-01-05", "2026-01-06"], closes: [93.7, 93.7], lows: [93, 93], volumes: [1, 1], quote: {} };
  const kept = bars();
  assert.equal(mergeRecent(kept, restated), "restated");
  assert.equal(kept.closes[0], 100, "the old close stays as evidence until the history is downloaded again");
  assert.equal(mergeRecent(kept, restated), "restated", "so the next check sees it too");
  const late = { dates: ["2026-01-12", "2026-01-13"], closes: [100, 101], lows: [98, 97], volumes: [1, 1], quote: {} };
  assert.equal(mergeRecent(bars(), late), "gap", "bars that do not connect are not joined on");
  const once = { dates: ["2026-01-06", "2026-01-07"], closes: [50, 51], lows: [49, 50], volumes: [1, 1], quote: {} };
  assert.equal(mergeRecent(bars(), once), "split", "seen even when only the last cached day overlaps");
  const hole = { ...bars(), dates: ["2026-01-05", "2026-01-07"] };
  assert.equal(mergeRecent(hole, { dates: ["2026-01-05", "2026-01-06", "2026-01-07"], closes: [100, 102, 101], lows: [99, 99, 99], volumes: [1, 1, 1], quote: {} }), "ok");
  assert.deepEqual([hole.dates[1], hole.closes[1], hole.closes[2]], ["2026-01-06", 102, 101], "a late bar takes its own place");
  const s = bars();
  mergeRecent(s, { dates: ["2026-01-06", "2026-01-07"], closes: [100, 101], lows: [98, 97], volumes: [1, 1], quote: {} });
  assert.deepEqual(s.lows, [99, 98, 97]);
});

test("missing live data never lifts a stock past its peers", () => {
  const stocks = Array.from({ length: 40 }, (_, i) => ({ symbol: "S" + i, sector: "X" }));
  const bySymbol = Object.fromEntries(
    stocks.slice(0, 30).map((s, i) => [s.symbol, { estimates: { breadth: (i - 15) / 15, chg30Pct: i - 15 }, news: { sentiment: (i - 15) / 15 } }])
  );
  const tilt = attachFreshInfo(stocks, { bySymbol }, true);
  assert.deepEqual(tilt, { weight: 0.15, inputs: ["estimates"] }); // news is shown, not ranked on
  assert.ok(stocks.every((s) => s.tiltWeight === 0.15)); // one weight for all
  assert.equal(stocks[39].externalScore, 50);
  assert.equal(stocks[39].tiltKnown, false);
  assert.equal(stocks[29].externalScore, 100);
  // a host with news only: the tested ranking is shown unchanged
  const news = Object.fromEntries(Object.entries(bySymbol).map(([k, v]) => [k, { news: v.news }]));
  assert.deepEqual(attachFreshInfo(stocks, { bySymbol: news }, true), { weight: 0, inputs: [] });
  assert.ok(stocks.every((s) => s.externalScore === null && s.tiltWeight === 0));
});

test("days to results are counted in New York calendar days", () => {
  const at = (t) => Date.parse(t);
  assert.equal(S.daysUntil("2026-12-23", at("2026-12-23T18:00:00Z")), 0); // same afternoon
  assert.equal(S.daysUntil("2026-12-24", at("2026-12-23T18:00:00Z")), 1);
  assert.equal(S.daysUntil("2026-12-23", at("2026-12-23T03:00:00Z")), 1); // still the 22nd there
  assert.equal(S.marketDay(at("2027-02-25T01:00:00Z")), "2027-02-24"); // after the close
  assert.equal(S.marketDay(at("2027-02-24T00:00:00Z")), "2027-02-24");
});

test("a failed request keeps the last good copy for a few hours", () => {
  const now = 1e12, last = { at: now - 3600e3, v: 1 };
  assert.equal(S.orRecent(null, last, now), last);
  assert.equal(S.orRecent({ v: 2 }, last, now).v, 2);
  assert.equal(S.orRecent(null, { at: now - 7 * 3600e3 }, now), null);
  assert.equal(S.orRecent(null, undefined, now), null);
});

test("no request a visitor can send stops the server", async () => {
  const net = require("node:net");
  const { server } = require("../server.js");
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const get = (path, host = "x", method = "GET") =>
    new Promise((resolve, reject) => {
      const s = net.connect(port, "127.0.0.1", () => s.write(`${method} ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
      let out = "";
      s.on("data", (d) => (out += d));
      s.on("end", () => resolve(+out.split(" ")[1]));
      s.on("error", reject);
    });
  try {
    assert.equal(await get("//"), 400);
    assert.equal(await get("/%"), 400);
    assert.equal(await get("/%00"), 400);
    assert.equal(await get("/api/health", "a b"), 200);
    assert.equal(await get("/api/nothing"), 404);
    assert.equal(await get("/assets/missing.js"), 404);
    assert.equal(await get("/", "x", "POST"), 405);
    assert.equal(await get("/api/health"), 200); // still there
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("a trading holiday is not shown as an open market", () => {
  const start = Date.parse("2026-12-25T14:30:00Z") / 1000;
  const spy = { dates: ["2026-12-23", "2026-12-24"], quote: { sessionStart: start, sessionEnd: start + 6.5 * 3600 } };
  assert.equal(sessionInfo(spy, start + 600).state, "open"); // the first bar may be minutes late
  assert.equal(sessionInfo(spy, start + 5400).state, "closed");
});

test("a file that cannot be read is never overwritten", () => {
  const fs = require("node:fs");
  const store = require("../store.js");
  const name = `unread-test-${process.pid}.json`;
  const file = require("node:path").join(store.DIR, name);
  const real = fs.readFileSync;
  try {
    assert.ok(store.writeJson(name, { days: 6 }));
    fs.readFileSync = () => { throw Object.assign(new Error("too many open files"), { code: "EMFILE" }); };
    assert.equal(store.readJson(name), null);
    assert.equal(store.writeJson(name, { days: 1 }), false);
    fs.readFileSync = real;
    assert.deepEqual(store.readJson(name), { days: 6 });
    assert.ok(store.writeJson(name, { days: 7 }), "saving works again after a good read");
  } finally {
    fs.readFileSync = real;
    fs.rmSync(file, { force: true });
  }
});
