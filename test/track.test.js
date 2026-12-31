const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// the record is kept here: never in the real data directory
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "stock-radar-track-"));
process.env.DATA_DIR = DIR;
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const store = require("../store.js");
const T = require("../track.js");

const stocks = (n, shift = 0) =>
  Array.from({ length: n }, (_, i) => ({ symbol: "S" + i, price: 100 + i, verdict: "HOLD", compositeScore: (i + shift) % n, validatedPct: i }));
const onDisk = () => store.readJson("track.json")?.snapshots || [];
const forget = () => fs.rmSync(path.join(DIR, "track.json"), { force: true });

/**
 * A stand-in for the database: understands the statements the copy sends.
 * `old`: its table was made before snapshots said how they were ranked.
 */
function database({ old = false } = {}) {
  const rows = new Map();
  const calls = [];
  let down = false;
  let hasModel = !old;
  const run = async (sql, params = []) => {
    calls.push(sql.split(/\s+/).slice(0, 2).join(" "));
    if (down) throw new Error("track record database: HTTP 500");
    if (/^CREATE TABLE IF NOT EXISTS track/.test(sql)) return [];
    if (sql === "SELECT keep_top FROM track LIMIT 1") return [];
    if (sql === "SELECT model FROM track LIMIT 1") {
      if (!hasModel) throw new Error("track record database: no such column: model");
      return [];
    }
    if (sql === "ALTER TABLE track ADD COLUMN model TEXT") {
      if (hasModel) throw new Error("track record database: duplicate column name: model");
      hasModel = true;
      return [];
    }
    if (!hasModel && /\bmodel\b/.test(sql)) throw new Error("track record database: no such column: model");
    if (/^INSERT INTO track/.test(sql)) {
      const [day, live, picks, savedAt, model, keep_top] = params;
      const before = rows.get(day);
      // ... WHERE excluded.live = 1 OR track.live = 0
      if (!before || Number(live) === 1 || before.live === 0) rows.set(day, { day, live: Number(live), picks, saved_at: Number(savedAt), model, keep_top });
      return [];
    }
    if (/^SELECT day, live, picks, model, keep_top FROM track WHERE day < \? ORDER BY day DESC LIMIT 100$/.test(sql)) {
      return [...rows.values()].filter((r) => r.day < params[0]).sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, 100);
    }
    throw new Error("unexpected SQL: " + sql);
  };
  return { run, rows, calls, fail: (on) => (down = on), hasModel: () => hasModel };
}

/** Timers by hand: `tick(ms)` moves the clock and runs what came due. */
function clock() {
  let t = 1_000_000;
  let due = [];
  return {
    now: () => t,
    later: (fn, ms) => due.push({ at: t + ms, fn }) && due.length,
    async tick(ms) {
      t += ms;
      const ready = due.filter((d) => d.at <= t);
      due = due.filter((d) => d.at > t);
      for (const d of ready) await d.fn();
    },
  };
}

test("record says whether the snapshot became the day's record", () => {
  forget();
  const live = T.record("2026-03-02", stocks(12), { live: true });
  assert.equal(live.date, "2026-03-02");
  assert.equal(live.live, true);
  // after the close the session's snapshot stays
  assert.equal(T.record("2026-03-02", stocks(12, 3)), null);
  assert.equal(onDisk().length, 1);
  assert.equal(T.record("", stocks(12)), null);
});

test("the copy in the database: saved a day at a time, and brought back after the disk is wiped", async () => {
  forget();
  const db = database();
  const c = clock();
  const copy = T.cloudCopy(db.run, { now: c.now, later: c.later, every: 300_000 });

  for (const day of ["2026-03-02", "2026-03-03"]) {
    copy.save(T.record(day, stocks(12), { live: true }));
    await c.tick(300_000);
  }
  assert.deepEqual([...db.rows.keys()], ["2026-03-02", "2026-03-03"]);
  assert.equal(db.rows.get("2026-03-02").live, 1);
  assert.equal(JSON.parse(db.rows.get("2026-03-03").picks).length, 12);
  assert.equal(db.calls.filter((x) => x === "CREATE TABLE").length, 1, "the table is made once");

  // a restart on a host that keeps no disk
  forget();
  const again = T.cloudCopy(db.run, { now: c.now, later: c.later });
  assert.equal(again.status().restored, false);
  assert.equal(await again.restore(), 2);
  assert.deepEqual(onDisk().map((s) => s.date), ["2026-03-02", "2026-03-03"]);
  assert.equal(onDisk()[0].live, true);
  assert.deepEqual(onDisk()[1].picks[5], { sym: "S5", price: 105, verdict: "HOLD", c: 5, v: 5 });
  assert.equal(again.status().restored, true);
  // the record can be scored from it like any other
  const s = T.summary(() => null);
  assert.equal(s.snapshots, 2);
  assert.equal(s.firstDate, "2026-03-02");
});

test("a snapshot taken during the session is not replaced by a later one, on disk or in the database", async () => {
  forget();
  const db = database();
  const c = clock();
  const copy = T.cloudCopy(db.run, { now: c.now, later: c.later });
  copy.save(T.record("2026-03-04", stocks(12), { live: true }));
  await c.tick(0);
  const during = db.rows.get("2026-03-04").picks;

  // restarted after the close, before the copy came back: the disk has only the late one
  forget();
  const late = T.record("2026-03-04", stocks(12, 5));
  assert.ok(late && !late.live);
  const restarted = T.cloudCopy(db.run, { now: c.now, later: c.later });
  restarted.save(late);
  await c.tick(0);
  assert.equal(db.rows.get("2026-03-04").picks, during, "the database kept the session's");
  await restarted.restore();
  assert.equal(onDisk().length, 1);
  assert.equal(onDisk()[0].live, true, "and the disk has it back");
});

test("the day's snapshot is sent at most once every few minutes, the newest one, and again after a failure", async () => {
  forget();
  const db = database();
  const c = clock();
  const copy = T.cloudCopy(db.run, { now: c.now, later: c.later, every: 300_000 });
  const sent = () => db.calls.filter((x) => x === "INSERT INTO").length;

  copy.save(T.record("2026-03-05", stocks(12, 1), { live: true }));
  await c.tick(0);
  assert.equal(sent(), 1);
  for (const shift of [2, 3, 4]) copy.save(T.record("2026-03-05", stocks(12, shift), { live: true }));
  await c.tick(60_000);
  assert.equal(sent(), 1, "not yet");
  await c.tick(240_000);
  assert.equal(sent(), 2);
  assert.equal(JSON.parse(db.rows.get("2026-03-05").picks)[0].c, 4, "the newest one went");

  db.fail(true);
  copy.save(T.record("2026-03-06", stocks(12), { live: true }));
  await c.tick(300_000);
  assert.equal(db.rows.has("2026-03-06"), false);
  assert.match(copy.status().error, /HTTP 500/);
  db.fail(false);
  await c.tick(300_000);
  assert.equal(db.rows.has("2026-03-06"), true, "tried again by itself");
  assert.equal(copy.status().error, null);
});

test("a database that does not answer leaves the record on disk as it was, and is asked again", async () => {
  forget();
  T.record("2026-03-09", stocks(12), { live: true });
  const db = database();
  db.fail(true);
  const copy = T.cloudCopy(db.run);
  await assert.rejects(copy.restore(), /HTTP 500/);
  assert.equal(copy.status().restored, false);
  assert.equal(onDisk().length, 1);
  db.fail(false);
  db.rows.set("2026-03-06", { day: "2026-03-06", live: 1, picks: JSON.stringify(stocks(12).map((s) => ({ sym: s.symbol, price: s.price, c: 1, v: 1 }))), saved_at: 1 });
  db.rows.set("2026-03-07", { day: "2026-03-07", live: 0, picks: "not json", saved_at: 1 });
  assert.equal(await copy.restore(), 2, "the damaged row is left out");
  assert.deepEqual(onDisk().map((s) => s.date), ["2026-03-06", "2026-03-09"]);
});

test("more days than one page are all brought back", async () => {
  forget();
  const db = database();
  const picks = JSON.stringify([{ sym: "S0", price: 1, c: 1, v: 1 }]);
  const day = (i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
  for (let i = 0; i < 250; i++) db.rows.set(day(i), { day: day(i), live: 1, picks, saved_at: 1 });
  const copy = T.cloudCopy(db.run);
  assert.equal(await copy.restore(), 250);
  assert.equal(onDisk()[0].date, day(0));
  assert.equal(onDisk().at(-1).date, day(249));
  assert.equal(db.calls.filter((x) => x === "SELECT day,").length, 3);
});

test("how a day was ranked is kept in the database, and a table made before that gets a place for it", async () => {
  forget();
  const db = database({ old: true });
  const c = clock();
  const copy = T.cloudCopy(db.run, { now: c.now, later: c.later });
  copy.save(T.record("2026-03-02", stocks(12), { live: true, model: "m1" }));
  await c.tick(300_000);
  assert.equal(db.hasModel(), true);
  assert.equal(db.rows.get("2026-03-02").model, "m1");
  // a row saved before the column existed comes back without one
  db.rows.set("2026-02-27", { day: "2026-02-27", live: 1, picks: JSON.stringify(T.record("2026-02-27", stocks(12)).picks), saved_at: 1, model: null });

  forget();
  const again = T.cloudCopy(db.run, { now: c.now, later: c.later });
  assert.equal(await again.restore(), 2);
  assert.equal(db.calls.filter((x) => x === "ALTER TABLE").length, 1, "the column is added once");
  assert.deepEqual(onDisk().map((s) => s.model), [undefined, "m1"]);
});

test("without the database settings there is no copy", () => {
  assert.equal(T.cloudFromEnv({}), null);
  assert.equal(T.cloudFromEnv({ CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_D1_DATABASE_ID: "d" }), null);
  assert.equal(T.cloudFromEnv({ CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_D1_DATABASE_ID: "d", CLOUDFLARE_API_TOKEN: "t" }).kind, "cloudflare-d1");
});

// ---------- the top picks as a basket ----------

/** Weekdays from 2 March 2026: a calendar with no holidays in it. */
const CALENDAR = (() => {
  const out = [];
  for (let d = Date.UTC(2026, 2, 2); out.length < 120; d += 86400000) {
    if (![0, 6].includes(new Date(d).getUTCDay())) out.push(new Date(d).toISOString().slice(0, 10));
  }
  return out;
})();
/** Stocks in the order given, best first. */
const ranked = (syms) => syms.map((symbol, i) => ({ symbol, price: 100, verdict: "HOLD", compositeScore: syms.length - i, validatedPct: syms.length - i }));
const names = (from, to) => Array.from({ length: to - from }, (_, i) => "S" + (from + i));
const near = (got, want, what) => assert.ok(Math.abs(got - want) < 0.011, `${what}: ${got}, expected about ${want}`);

test("the top picks are scored as a basket against the average stock, after costs, and as the patient basket", () => {
  forget();
  // month 1: S0..S9 lead. Month 2: S10..S19 lead and S0..S9 slip to places 11-20, still in the top 30
  T.record(CALENDAR[0], ranked(names(0, 40)), { live: true });
  T.record(CALENDAR[21], ranked([...names(10, 20), ...names(0, 10), ...names(20, 40)]), { live: true });
  const returns = {
    [CALENDAR[0]]: (i) => (i < 10 ? 0.05 : 0.01), // the average stock: 2%
    [CALENDAR[21]]: (i) => (i < 10 ? 0.02 : i < 20 ? 0.031 : 0), // the average stock: 1.275%
  };
  const s = T.summary((sym, date) => returns[date](+sym.slice(1)), CALENDAR);
  assert.equal(s.matured, 2);
  assert.equal(s.months, 2);
  const b = s.basket;
  assert.equal(b.n, 10);
  assert.equal(b.days, 2);
  assert.equal(b.months, 2);
  // month 1: 5% - 0.2% to buy all ten - 2% = 2.8%. Month 2: 3.1% - 0.2% to replace all ten - 1.275% = 1.625%
  near(b.excessPct, 2.21, "the basket");
  assert.equal(b.turnoverPct, 100);
  assert.equal(b.beatPct, 100);
  assert.equal(b.excessT, null, "two months are no sample");
  // patient: the ten of month 1 are still in the top 30, so nothing is traded: 2% - 1.275% = 0.725%
  assert.equal(b.keep.top, 30);
  near(b.keep.excessPct, 1.76, "the patient basket");
  assert.equal(b.keep.turnoverPct, 0);
  // at 1% a trade: month 1 costs 2% to buy, month 2 another 2% for the basket re-formed and nothing for the patient one
  const dear = b.atCost.find((c) => c.costBps === 100);
  near(dear.excessPct, 0.41, "the basket at 1% a trade");
  near(dear.keep.excessPct, 0.86, "the patient basket at 1% a trade");
  assert.equal(dear.beatPct, 50);
});

test("days that overlap are not counted as separate months, and one seen after the close starts a day later", () => {
  forget();
  for (const i of [0, 1, 2]) T.record(CALENDAR[i], ranked(names(0, 40)), { live: true });
  T.record(CALENDAR[20], ranked(names(0, 40))); // after the close: scored from day 21
  const asked = [];
  const s = T.summary((sym, date, late) => {
    if (sym === "S0") asked.push([date, late]);
    return sym === "S0" ? 0.1 : 0;
  }, CALENDAR);
  assert.equal(s.matured, 4);
  assert.equal(s.months, 2, "days 0, 1 and 2 are one month; day 21 is the next");
  assert.deepEqual(asked.at(-1), [CALENDAR[20], true]);
  // each of the first three buys the whole basket; the fourth follows day 0 and replaces nothing
  assert.equal(s.basket.days, 4);
  assert.equal(s.basket.turnoverPct, 0);
  // 1% for the ten - 0.25% for the average stock, less 0.2% on three of the four days
  near(s.basket.excessPct, 0.6, "the basket");
});

test("a snapshot that has not matured, or a record without a calendar, scores no basket", () => {
  forget();
  T.record(CALENDAR[0], ranked(names(0, 40)), { live: true });
  assert.equal(T.summary(() => null, CALENDAR).basket, null);
  const s = T.summary(() => 0.01);
  assert.equal(s.matured, 1);
  assert.equal(s.months, null);
  assert.equal(s.basket, null);
});

test("a basket most of whose picks have no price is left out rather than judged on the rest", () => {
  forget();
  T.record(CALENDAR[0], ranked(names(0, 40)), { live: true });
  // six of the top ten are gone
  const s = T.summary((sym) => (+sym.slice(1) < 6 ? null : 0.01), CALENDAR);
  assert.equal(s.matured, 1);
  assert.equal(s.basket, null);
});

// ---------- which days are scored ----------

test("only the days ranked as now, from nearly the same stocks, are scored", () => {
  forget();
  const { RANKING_ID } = require("../engine.js");
  const all = names(0, 40);
  const ret = (sym) => (+sym.slice(1) < 10 ? 0.05 : 0.01);
  T.record(CALENDAR[0], ranked(names(0, 20)), { live: true }); // half of today's stocks
  T.record(CALENDAR[1], ranked(all), { live: true, model: "an earlier ranking" });
  T.record(CALENDAR[2], ranked([...names(0, 38), "X1", "X2"]), { live: true }); // two stocks have changed since
  T.record(CALENDAR[3], ranked(all), { live: true });
  // a day saved before days said how they were ranked: judged by its stocks alone
  const data = store.readJson("track.json");
  data.snapshots.push({ date: CALENDAR[4], live: true, picks: data.snapshots[3].picks });
  store.writeJson("track.json", data);
  assert.equal(onDisk()[3].model, RANKING_ID);

  const s = T.summary(ret, CALENDAR, all);
  assert.equal(s.snapshots, 3);
  assert.equal(s.leftOut, 2);
  assert.equal(s.matured, 3);
  assert.equal(s.firstDate, CALENDAR[2]);
  assert.equal(s.lastDate, CALENDAR[4]);
  assert.equal(s.basket.days, 3);

  // without today's stocks, the latest day says which they are
  assert.equal(T.summary(ret, CALENDAR).leftOut, 2);
  // against other stocks altogether nothing is scored, and nothing is lost
  assert.deepEqual(T.summary(ret, CALENDAR, names(100, 140)), { snapshots: 0, matured: 0, open: 0, leftOut: 5 });
  assert.equal(onDisk().length, 5);
});

test("the basket is also set against the index fund, with the part of it that is only the list of stocks", () => {
  const syms = Array.from({ length: 40 }, (_, i) => "S" + i);
  // the ten best make 5%, the others 1%: the average stock makes 2%, the fund 0.5%
  const day = (at, index) => ({ at, order: syms, ret: new Map(syms.map((s, i) => [s, i < 10 ? 0.05 : 0.01])), uni: 0.02, index });
  const b = T.scoreBaskets([day(100, 0.005), day(121, 0.005)]);
  // costs: all ten bought the first month, none the second
  assert.equal(b.excessPct, 2.9);
  assert.equal(b.indexExcessPct, 4.4);
  assert.equal(b.averageVsIndexPct, 1.5);
  assert.equal(b.atCost.find((c) => c.costBps === 100).indexExcessPct, 3.5);
  // no price for the fund on a day: that day is left out of this comparison alone
  const gap = T.scoreBaskets([day(100, 0.005), day(121, null)]);
  assert.deepEqual([gap.days, gap.indexExcessPct], [2, 4.3]);
  assert.equal(T.scoreBaskets([day(100)]).indexExcessPct, null);
});

test("the place down to which a stock was kept is on file with the day, and in the copy", async () => {
  forget();
  const db = database();
  const c = clock();
  const copy = T.cloudCopy(db.run, { now: c.now, later: c.later });
  const snap = T.record("2026-12-30", stocks(20), { live: true, keepTop: 30 });
  assert.equal(snap.keepTop, 30);
  copy.save(snap);
  await c.tick(0);
  assert.equal(db.rows.get("2026-12-30").keep_top, 30);
  forget();
  const again = T.cloudCopy(db.run, { now: c.now, later: c.later });
  await again.restore();
  assert.deepEqual(onDisk().map((s) => s.keepTop), [30]);
  const symbols = stocks(20).map((s) => s.symbol);
  assert.equal(T.comparable(symbols).snapshots.length, 1);
  assert.deepEqual([T.comparable(["OTHER"]).snapshots.length, T.comparable(["OTHER"]).leftOut], [0, 1]);
});

test("a day comes back from memory and from the file as it was saved, what is missing included", () => {
  const picks = [
    { sym: "AAA", price: 12.34, verdict: "BUY", c: 51.123, v: 99.8 },
    { sym: "BBB", price: 5, verdict: "SELL", v: null },
    { sym: "CCC", price: 0.1, verdict: "HOLD", c: -0.5, v: 0 },
  ];
  fs.rmSync(path.join(DIR, "track.json"), { force: true });
  assert.equal(T.merge([{ date: "2026-03-02", live: true, model: "m", keepTop: 30, picks }]), 1);
  const [day] = onDisk();
  const { v, ...unranked } = picks[1];
  assert.deepEqual(day, { date: "2026-03-02", live: true, model: "m", keepTop: 30, picks: [picks[0], unranked, picks[2]] });
  assert.deepEqual(T.orderBefore("2026-03-03", ["AAA", "BBB", "CCC"], "m"), ["AAA", "CCC"], "a stock without a tested place has none");
});

test("a file that cannot be read for a moment neither empties the record nor is replaced", () => {
  const file = path.join(DIR, "track.json");
  const symbols = ["AAA", "BBB", "CCC"];
  const stocks = symbols.map((symbol, i) => ({ symbol, price: 10, verdict: "HOLD", crossPct: i, validatedPct: i }));
  const before = fs.readFileSync(file, "utf8");
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000)); // changed, so it has to be read again
  fs.chmodSync(file, 0);
  try {
    assert.ok(T.orderBefore("2026-03-03", symbols, "m"), "what was in memory still counts");
    T.record("2026-03-03", stocks, { live: true, model: "m" });
  } finally {
    fs.chmodSync(file, 0o644);
  }
  assert.equal(fs.readFileSync(file, "utf8"), before);
  T.record("2026-03-03", stocks, { live: true, model: "m" });
  assert.deepEqual(onDisk().map((s) => s.date), ["2026-03-02", "2026-03-03"], "the next save adds to all of it");
});

test("how a stock ranked at its last look: on the first day from then on which it was ranked", () => {
  fs.rmSync(path.join(DIR, "track.json"), { force: true });
  const day = (date, model, ...order) => ({ date, live: true, model, picks: order.map((sym, i) => ({ sym, price: 1, v: 100 - i })) });
  const many = Array.from({ length: 20 }, (_, i) => "X" + i);
  T.merge([day("2026-05-04", "m", "A", "B", ...many), day("2026-05-05", "m", "B", ...many), day("2026-05-06", "old", "A", "B", ...many), day("2026-05-07", "m", "B", "A", ...many)]);
  const at = (from, until, s = "A") => T.placeSince(from, until, s, ["A", "B", ...many], "m");
  assert.equal(at("2026-05-04", "2026-05-08"), 1);
  assert.equal(at("2026-05-05", "2026-05-08"), 2, "not ranked on the 5th, and on the 6th in another way");
  assert.equal(at("2026-05-05", "2026-05-07"), null, "nothing before today tells");
  assert.equal(at("2026-05-04", "2026-05-08", "GONE"), null);
});
