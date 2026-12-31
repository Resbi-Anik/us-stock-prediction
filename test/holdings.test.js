const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// the server keeps its files here: never in the real data directory
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "stock-radar-holdings-"));
process.env.DATA_DIR = DIR;
process.env.SESSION_SECRET = "a test secret, long enough to be one";
for (const k of ["AUTH", "GOOGLE_CLIENT_ID", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_D1_DATABASE_ID", "CLOUDFLARE_API_TOKEN", "BREVO_API_KEY", "MAIL_FROM"]) process.env[k] = "";
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const store = require("../store.js");
const A = require("../auth.js");
const H = require("../holdings.js");

const NOW = Date.parse("2026-12-30T10:00:00Z");
const shown = (status, text) => (e) => e.shown === true && e.status === status && (!text || text.test(e.message));

test("what a visitor sends is made safe to keep", () => {
  assert.deepEqual(H.clean([{ symbol: " nvda ", day: "2026-12-01", price: "135.2", shares: "10.5", note: "<b>" }], NOW), [{ symbol: "NVDA", day: "2026-12-01", price: 135.2, shares: 10.5 }]);
  // a page from before the app asked for shares does not mention them: the number on file stays, unless it is another purchase
  const stored = [{ symbol: "KO", day: "2026-12-01", price: 60, shares: 5 }];
  assert.equal(H.clean([{ symbol: "KO", day: "2026-12-01", price: 61 }], NOW, stored)[0].shares, 5);
  assert.equal(H.clean([{ symbol: "KO", day: "2026-12-02", price: 61 }], NOW, stored)[0].shares, undefined);
  assert.equal(H.clean([{ symbol: "KO", day: "2026-12-01", price: 61, shares: null }], NOW, stored)[0].shares, undefined);
  // no price: measured from that day's close
  assert.deepEqual(H.clean([{ symbol: "BRK-B", day: "2026-12-30" }, { symbol: "KO", day: "2026-11-02", price: "" }], NOW).map((h) => h.price), [null, null]);
  // one entry a stock: the last one sent counts
  assert.deepEqual(H.clean([{ symbol: "KO", day: "2026-11-02" }, { symbol: "ko", day: "2026-11-03", price: 60 }], NOW), [{ symbol: "KO", day: "2026-11-03", price: 60 }]);
  // tomorrow has begun somewhere; the day after has not
  assert.equal(H.clean([{ symbol: "KO", day: "2026-12-31" }], NOW).length, 1);
  for (const bad of [
    [{ symbol: "KO", day: "2027-01-01" }],
    [{ symbol: "KO", day: "1999-12-31" }],
    [{ symbol: "KO", day: "2026-02-30" }],
    [{ symbol: "KO", day: "yesterday" }],
    [{ symbol: "KO" }],
    [{ symbol: "", day: "2026-12-01" }],
    [{ symbol: "DROP TABLE", day: "2026-12-01" }],
    [{ symbol: "KO", day: "2026-12-01", price: -5 }],
    [{ symbol: "KO", day: "2026-12-01", price: "a lot" }],
    [{ symbol: "KO", day: "2026-12-01", price: 1e9 }],
    [{ symbol: "KO", day: "2026-12-01", shares: 0 }],
    [{ symbol: "KO", day: "2026-12-01", shares: "all" }],
    [{ symbol: "KO", day: "2026-12-01", shares: 1e10 }],
    [null],
    "KO",
    { symbol: "KO" },
  ]) {
    assert.throws(() => H.clean(bad, NOW), shown(400), JSON.stringify(bad));
  }
  const many = Array.from({ length: H.MAX_HOLDINGS + 1 }, (_, i) => ({ symbol: "S" + i, day: "2026-12-01" }));
  assert.throws(() => H.clean(many, NOW), shown(400, /At most/));
});

const KO = { symbol: "KO", day: "2026-12-01", price: 60 };
const NVDA = { symbol: "NVDA", day: "2026-12-02", price: null };
const SALE = { symbol: "PEP", day: "2026-11-02", price: 100, soldDay: "2026-12-02", soldPrice: 110, retPct: 10, avgPct: 2 };
const NOTHING = { holdings: [], sold: [] };

test("kept in the data directory: each person's own lists, and nothing once both are empty", async () => {
  const files = H.fileHoldings(store);
  assert.deepEqual(await files.get("ada"), NOTHING);
  await files.put("ada", { holdings: [KO], sold: [SALE] });
  await files.put("bob", { holdings: [NVDA], sold: [] });
  // read by a server started afresh
  const again = H.fileHoldings(store);
  assert.deepEqual(await again.get("ada"), { holdings: [KO], sold: [SALE] });
  assert.deepEqual(await again.get("bob"), { holdings: [NVDA], sold: [] });
  // selling the last stock does not take the sales with it
  await again.put("ada", { holdings: [], sold: [SALE] });
  assert.deepEqual(await H.fileHoldings(store).get("ada"), { holdings: [], sold: [SALE] });
  await again.put("ada", NOTHING);
  assert.deepEqual(store.readJson("holdings.json"), { byUser: { bob: [NVDA] } });
  await again.put("bob", NOTHING);
});

/** A stand-in for the database. `old`: its table was made before sales were kept. */
function fakeDatabase({ old = false } = {}) {
  const db = { rows: new Map(), sent: [], down: false, hasSold: !old };
  db.fetchImpl = async (url, { body }) => {
    const { sql, params } = JSON.parse(body);
    db.sent.push(sql.split(/\s+/).slice(0, 2).join(" "));
    const answer = (results) => ({ ok: true, json: async () => ({ success: true, result: [{ results }] }) });
    const refuse = (status, message) => ({ ok: false, status, json: async () => (message ? { success: false, errors: [{ message }] } : null) });
    if (db.down) return refuse(500);
    if (/^CREATE TABLE IF NOT EXISTS holdings/.test(sql)) return answer([]);
    if (/^ALTER TABLE holdings ADD COLUMN sold TEXT$/.test(sql)) {
      db.hasSold = true;
      return answer([]);
    }
    if (/sold/.test(sql) && !db.hasSold) return refuse(400, "no such column: sold at offset 7: SQLITE_ERROR");
    if (/^SELECT sold FROM holdings LIMIT 1$/.test(sql)) return answer([]);
    if (/^SELECT list, sold FROM holdings WHERE user_id = \?/.test(sql)) return answer(db.rows.has(params[0]) ? [db.rows.get(params[0])] : []);
    if (/^INSERT INTO holdings \(user_id, list, updated_at, sold\) .* ON CONFLICT\(user_id\) DO UPDATE .*sold = excluded\.sold/.test(sql)) {
      db.rows.set(params[0], { list: params[1], sold: params[3] });
      return answer([]);
    }
    if (/^DELETE FROM holdings WHERE user_id = \?/.test(sql)) {
      db.rows.delete(params[0]);
      return answer([]);
    }
    throw new Error("unexpected SQL: " + sql);
  };
  db.count = (what) => db.sent.filter((x) => x === what).length;
  db.open = () => H.d1Holdings({ accountId: "a", databaseId: "d", token: "t", fetchImpl: db.fetchImpl });
  return db;
}

test("kept in the database: one row a person, replaced as a whole, removed when both lists are empty", async () => {
  const fake = fakeDatabase();
  const db = fake.open();
  assert.deepEqual(await db.get("ada"), NOTHING);
  await db.put("ada", { holdings: [KO], sold: [] });
  await db.put("ada", { holdings: [KO, NVDA], sold: [SALE] });
  assert.equal(fake.rows.size, 1);
  assert.deepEqual(await db.get("ada"), { holdings: [KO, NVDA], sold: [SALE] });
  assert.deepEqual(await db.get("bob"), NOTHING);
  assert.deepEqual([fake.count("CREATE TABLE"), fake.count("ALTER TABLE")], [1, 0], "the table is made once, whole");
  await db.put("ada", { holdings: [], sold: [SALE] });
  assert.deepEqual(await db.get("ada"), { holdings: [], sold: [SALE] });
  await db.put("ada", NOTHING);
  assert.equal(fake.rows.size, 0);
  // a damaged row is an empty list, not an error
  fake.rows.set("ada", { list: "not json", sold: JSON.stringify([SALE]) });
  assert.deepEqual(await db.get("ada"), { holdings: [], sold: [SALE] });
  fake.down = true;
  await assert.rejects(db.get("ada"), /holdings database: HTTP 500/);
});

test("a table from before sales were kept gets the column once, and keeps what it holds", async () => {
  const fake = fakeDatabase({ old: true });
  fake.rows.set("ada", { list: JSON.stringify([KO]) });
  // an outage is not a missing column: nothing is changed then
  fake.down = true;
  const db = fake.open();
  await assert.rejects(db.get("ada"));
  assert.equal(fake.count("ALTER TABLE"), 0);
  fake.down = false;
  assert.deepEqual(await db.get("ada"), { holdings: [KO], sold: [] });
  await db.put("ada", { holdings: [KO], sold: [SALE] });
  assert.deepEqual(await fake.open().get("ada"), { holdings: [KO], sold: [SALE] });
  assert.equal(fake.count("ALTER TABLE"), 1);
});

test("a holding is measured from the price paid, with dividends, beside the average stock over the same days", () => {
  const dates = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
  // KO paid a dividend on the 3rd: its adjusted prices before that day are lower than its closes
  const KO = { dates, closes: [100, 102, 101, 110], adj: [99, 100.98, 101, 110], splits: [] };
  const NVDA = { dates, closes: [50, 50, 55, 60], adj: [50, 50, 55, 60], splits: [{ date: "2026-12-03", ratio: 4 }] };
  const FLAT = { dates, closes: [10, 10, 10, 10], adj: [10, 10, 10, 10] };
  const NEW = { dates: dates.slice(2), closes: [20, 30], adj: [20, 30] }; // listed on the 3rd
  const series = { KO, NVDA, FLAT, NEW };
  const describe = (list) => H.describe(list, (sym) => series[sym] || null, [KO, NVDA, FLAT]);

  const [ko, late, weekend] = describe([
    { symbol: "KO", day: "2026-12-01", price: null },
    { symbol: "KO", day: "2026-12-05", price: 100 }, // after the last close
    { symbol: "FLAT", day: "2026-11-29", price: null }, // no history that far back
  ]);
  assert.equal(ko.retPct, 11.11); // 110 / 99: the dividend counts
  assert.equal(ko.avgPct, 10.37); // (11.11% + 20% + 0%) / 3
  assert.equal(ko.symbol, "KO");
  assert.equal(late.retPct, 10); // 110 against the 100 paid
  assert.equal(late.avgPct, 0);
  assert.deepEqual([weekend.retPct, weekend.avgPct], [null, null]);

  // paid 105 on the 2nd, when it closed at 102: the stock made 110/100.98, the buyer a little less
  assert.equal(describe([{ symbol: "KO", day: "2026-12-02", price: 105 }])[0].retPct, 5.82);
  // bought at 200 before a 4-for-1 split: 50 a share on today's basis, now 60
  assert.equal(describe([{ symbol: "NVDA", day: "2026-12-01", price: 200 }])[0].retPct, 20);
  // ... and at 55 on the day of the split, already on the new basis
  assert.equal(describe([{ symbol: "NVDA", day: "2026-12-03", price: 55 }])[0].retPct, 9.09);
  assert.equal(describe([{ symbol: "NVDA", day: "2026-12-01", price: 200 }])[0].priceFar, undefined);
  // 10 for a stock that closed at 100 that day: shown, and pointed out
  assert.equal(describe([{ symbol: "KO", day: "2026-12-01", price: 10 }])[0].priceFar, true);
  // bought before it was listed, or not a stock the app has prices for
  assert.equal(describe([{ symbol: "NEW", day: "2026-12-01", price: null }])[0].retPct, null);
  assert.equal(describe([{ symbol: "GONE", day: "2026-12-01", price: 5 }])[0].retPct, null);
});

test("a spin-off lowers the price, not the number of shares", () => {
  const dates = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
  const AT = Date.parse("2026-12-05T12:00:00Z");
  // 100 shares at 60; on the third day a part worth a sixth is spun off, listed as a split of 1.2 to 1
  const SP = { dates, closes: [50, 50, 51, 55], adj: [50, 50, 51, 55], splits: [{ date: "2026-12-03", ratio: 1.2 }] };
  const seriesOf = (s) => (s === "SP" ? SP : null);
  const mine = { symbol: "SP", day: "2026-12-01", price: 60, shares: 100 };
  const [h] = H.describe([mine], seriesOf, []);
  assert.deepEqual([h.sharesNow, h.cost, h.value, h.retPct, h.gain], [100, 6000, 5500, 10, 600], "the gain has the part spun off in it");

  const part = H.trade({ holdings: [mine], sold: [] }, { sell: [{ symbol: "SP", day: "2026-12-04", shares: 40 }] }, seriesOf, [], AT);
  assert.equal(part.holdings[0].shares, 60);
  assert.deepEqual([part.sold[0].shares, part.sold[0].price, part.sold[0].soldPrice, part.sold[0].cost, part.sold[0].gain, part.sold[0].retPct], [40, 60, 55, 2400, 240, 10]);
  assert.throws(() => H.trade({ holdings: [mine], sold: [] }, { sell: [{ symbol: "SP", day: "2026-12-04", shares: 110 }] }, seriesOf, [], AT), /You hold 100 shares/);
});

test("a reverse split counts in the shares, also when a spin-off came the same day", () => {
  const now = (symbol, date, ratio) => H.sharesSince({ symbol, dates: ["2017-01-03"], splits: [{ date, ratio }] }, 0);
  assert.equal(now("HON", "2026-06-29", 0.9535), 1 / 2);
  assert.equal(now("HLT", "2017-01-04", 0.4873), 1 / 3);
  assert.equal(now("DD", "2025-11-03", 2.39), 1, "a spin-off alone");
  assert.equal(now("FERG", "2018-06-11", 0.947), 0.947);
  assert.equal(now("BF-B", "2018-03-01", 1.25), 1.25);
  assert.equal(now("AMCR", "2026-01-15", 0.2), 0.2);
  assert.equal(now("FDX", "2026-06-01", 1.241), 1);
});

test("with a number of shares the same return is also money, through splits and dividends", () => {
  const dates = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
  const NV = { dates, closes: [50, 50, 55, 60], adj: [50, 50, 55, 60], splits: [{ date: "2026-12-03", ratio: 4 }] };
  const DIV = { dates, closes: [100, 102, 101, 110], adj: [99, 100.98, 101, 110], splits: [] };
  const describe = (h) => H.describe([h], (sym) => ({ NV, DIV })[sym] || null, [NV, DIV])[0];
  // 2 shares at 200 before a 4-for-1 split are 8 shares now, at 60
  const nv = describe({ symbol: "NV", day: "2026-12-01", price: 200, shares: 2 });
  assert.deepEqual([nv.sharesNow, nv.cost, nv.value, nv.gain, nv.retPct], [8, 400, 480, 80, 20]);
  // ... and just the same without a price: that day's close was 200 then, not the 50 the history shows now
  const close = describe({ symbol: "NV", day: "2026-12-01", price: null, shares: 2 });
  assert.deepEqual([close.sharesNow, close.cost, close.gain], [8, 400, 80]);
  // the dividend is in the gain, as it is in the return
  const div = describe({ symbol: "DIV", day: "2026-12-01", price: null, shares: 10 });
  assert.deepEqual([div.cost, div.value, div.gain, div.retPct], [1000, 1100, 111.11, 11.11]);
  // nothing in money for a stock without prices, or without a number of shares
  assert.equal(describe({ symbol: "GONE", day: "2026-12-01", price: 5, shares: 3 }).value, undefined);
  assert.equal(describe({ symbol: "DIV", day: "2026-12-01", price: null }).cost, undefined);
});

test("a sale is kept with what it came to, and leaves the rest of the shares held", () => {
  const dates = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
  const NV = { dates, closes: [50, 50, 55, 60], adj: [50, 50, 55, 60], splits: [{ date: "2026-12-03", ratio: 4 }] };
  const DIV = { dates, closes: [100, 102, 101, 110], adj: [99, 100.98, 101, 110], splits: [] };
  const seriesOf = (sym) => ({ NV, DIV })[sym] || null;
  const trade = (holdings, trades, sold = []) => H.trade({ holdings, sold }, trades, seriesOf, [NV, DIV], NOW);
  const nv = { symbol: "NV", day: "2026-12-01", price: 200, shares: 2 };

  // all of it, at a price: 2 shares at 200 became 8 at 50, sold at 58 on the 4th
  const all = trade([nv, KO], { sell: [{ symbol: "nv", day: "2026-12-04", price: 58 }] }, [SALE]);
  assert.deepEqual(all.holdings, [KO]);
  assert.deepEqual(all.sold[0], SALE);
  assert.deepEqual(all.sold[1], { symbol: "NV", day: "2026-12-01", price: 50, soldDay: "2026-12-04", soldPrice: 58, retPct: 16, avgPct: 15.56, shares: 8, cost: 400, gain: 64 });

  // half of it after the split, at that day's close: one of the two shares bought is left
  const half = trade([nv], { sell: [{ symbol: "NV", day: "2026-12-03", shares: 4 }] });
  assert.deepEqual(half.holdings, [{ ...nv, shares: 1 }]);
  assert.deepEqual([half.sold[0].soldPrice, half.sold[0].retPct, half.sold[0].cost, half.sold[0].gain], [55, 10, 200, 20]);
  // sold the day before the split, at 210: on that day's own share basis
  const before = trade([nv], { sell: [{ symbol: "NV", day: "2026-12-02", price: 210 }] }).sold[0];
  assert.deepEqual([before.price, before.shares, before.retPct, before.gain], [200, 2, 5, 20]);
  // the dividend in between counts, as it does while a stock is held
  assert.equal(trade([{ symbol: "DIV", day: "2026-12-01", price: null }], { sell: [{ symbol: "DIV", day: "2026-12-04" }] }).sold[0].retPct, 11.11);

  // no history for it: from the two prices, and only when the sale's is given
  const gone = { symbol: "GONE", day: "2026-12-01", price: 10, shares: 3 };
  assert.throws(() => trade([gone], { sell: [{ symbol: "GONE", day: "2026-12-04" }] }), shown(400, /price you got/));
  assert.deepEqual(trade([gone], { sell: [{ symbol: "GONE", day: "2026-12-04", price: 12 }] }).sold[0].gain, 6);

  for (const [sell, status] of [
    [{ symbol: "KO", day: "2026-12-04" }, 409], // not held
    [{ symbol: "NV", day: "2026-11-30" }, 400], // before it was bought
    [{ symbol: "NV", day: "2027-02-01" }, 400],
    [{ symbol: "NV", day: "2026-12-04", shares: 9 }, 400], // more than the 8 there are
    [{ symbol: "NV", day: "2026-12-04", price: -1 }, 400],
    [null, 409],
  ]) assert.throws(() => trade([nv], { sell: [sell] }), shown(status), JSON.stringify(sell));

  // selling one and buying another is one step; a stock held already is not bought a second time
  const swap = trade([nv], { sell: [{ symbol: "NV", day: "2026-12-04" }], buy: [{ symbol: "KO", day: "2026-12-04", price: 60, shares: 7 }] });
  assert.deepEqual(swap.holdings, [{ symbol: "KO", day: "2026-12-04", price: 60, shares: 7 }]);
  assert.throws(() => trade([nv], { buy: [{ symbol: "NV", day: "2026-12-04" }] }), shown(409, /already/));
  const full = Array.from({ length: H.MAX_SOLD }, () => SALE);
  assert.throws(() => trade([nv], { sell: [{ symbol: "NV", day: "2026-12-04" }] }, full), shown(400, /At most/));
});

test("sales sent back, to undo a change, are read as strictly as holdings", () => {
  const full = { ...SALE, shares: 3, cost: 300, gain: 30 };
  assert.deepEqual(H.cleanSold([SALE, full], NOW), [SALE, full]);
  assert.deepEqual(H.cleanSold([{ ...SALE, note: "<b>", retPct: "10", avgPct: null }], NOW), [{ ...SALE, retPct: null, avgPct: null }]);
  for (const bad of [[{ ...SALE, soldDay: "2026-10-01" }], [{ ...SALE, soldDay: "2027-06-01" }], [{ ...SALE, symbol: "<b>" }], [{ ...SALE, soldPrice: -1 }], [null], "all"]) {
    assert.throws(() => H.cleanSold(bad, NOW), shown(400), JSON.stringify(bad));
  }
});

test("a purchase is looked at again a month of trading days later, and every month after that", () => {
  const { isHoliday } = require("../yahoo.js");
  // every trading day of 2026 through Wednesday 30 December
  const calendar = [];
  for (let t = Date.UTC(2026, 0, 1, 12); t <= Date.UTC(2026, 11, 30, 12); t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (new Date(t).getUTCDay() % 6 && !isHoliday(day)) calendar.push(day);
  }
  const review = (day) => H.review(day, calendar, 21, isHoliday);
  // bought on the last day: New Year's Day and Martin Luther King Day are not trading days
  assert.deepEqual(review("2026-12-30"), { start: "2026-12-30", held: 0, reviewDay: "2027-02-01" });
  // bought on a Saturday still to come: counted from the Monday
  assert.deepEqual(review("2027-01-02"), { start: "2027-01-04", held: 0, reviewDay: "2027-02-03" });
  // ... and on one in the past, when Friday was Christmas Day
  assert.equal(review("2026-12-25").start, "2026-12-28");
  assert.equal(review("2026-12-25").held, 2);
  // the day before a month is up, the day it is (the next look is then a month on), and the day after
  assert.deepEqual(review(calendar.at(-21)), { start: calendar.at(-21), held: 20, reviewDay: "2026-12-31" });
  assert.deepEqual(review(calendar.at(-22)), { start: calendar.at(-22), held: 21, reviewDay: "2027-02-01" });
  assert.deepEqual(review(calendar.at(-23)), { start: calendar.at(-23), held: 22, reviewDay: "2027-01-29" });
  assert.deepEqual([review(calendar.at(-43)).held, review(calendar.at(-43)).reviewDay], [42, "2027-02-01"]);

  // each holding says so, whether or not it has prices
  const KO = { dates: calendar, closes: calendar.map(() => 10), adj: calendar.map(() => 10) };
  const [ko, gone] = H.describe([{ symbol: "KO", day: "2026-12-30", price: null }, { symbol: "GONE", day: calendar.at(-22), price: 5 }], (sym) => (sym === "KO" ? KO : null), [KO], { calendar, horizon: 21, isHoliday });
  assert.deepEqual([ko.held, ko.reviewDay, ko.retPct], [0, "2027-02-01", 0]);
  assert.deepEqual([gone.held, gone.reviewDay, gone.retPct], [21, "2027-02-01", null]);
});

test("over the wire: only for whoever is signed in, only from the app, and each person sees their own", async () => {
  const { server } = require("../server.js");
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${server.address().port}/api/holdings`;
  const none = { holdings: [], sold: [], risk: null, waiting: true }; // this server has no prices yet, and says so
  const cookieOf = (id) => `${A.COOKIE}=${A.fromEnv(store).seal({ id, email: id + "@example.com", name: null })}`;
  const ask = async (who, method = "GET", body, headers = { "Content-Type": "application/json" }) => {
    const res = await fetch(at, { method, headers: { ...(who && { Cookie: cookieOf(who) }), ...(body !== undefined && headers) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const { version: v, ...answer } = (await res.json().catch(() => null)) || {};
    version = v;
    return [res.status, answer];
  };
  let version = null; // of the lists last answered
  for (const id of ["ada", "bob"]) await A.fileUsers(store).insert({ id, email: id + "@example.com", name: null, hash: null, sub: "g-" + id, createdAt: NOW });
  try {
    assert.equal((await ask(null))[0], 401);
    assert.equal((await ask(null, "PUT", { holdings: [] }))[0], 401);
    assert.deepEqual(await ask("ada"), [200, none]);
    // a form on another site cannot send JSON, and a script there is another origin
    assert.equal((await ask("ada", "PUT", { holdings: [] }, { "Content-Type": "text/plain" }))[0], 403);
    assert.equal((await ask("ada", "PUT", { holdings: [] }, { "Content-Type": "application/json", Origin: "https://elsewhere.example" }))[0], 403);
    assert.equal((await ask("ada", "DELETE"))[0], 405);
    assert.equal((await ask("ada", "PUT", { holdings: [{ symbol: "KO", day: "2090-01-01" }] }))[0], 400);

    const mine = [{ symbol: "KO", day: "2026-12-01", price: 60 }];
    assert.deepEqual(await ask("ada", "PUT", { holdings: mine }), [200, { ...none, holdings: mine }]);
    assert.deepEqual(await ask("ada"), [200, { ...none, holdings: mine }]);
    assert.deepEqual(await ask("bob"), [200, none]);
    // no prices are in yet: a sale would be worked out without the dividends and splits in between, for good
    const [early, why] = await ask("ada", "PUT", { trade: { sell: [{ symbol: "KO", day: "2026-12-10", price: 66 }] } });
    assert.deepEqual([early, /still being loaded/.test(why.error)], [503, true]);
    // one that has left the app's list will never have any: from the two prices given
    await ask("ada", "PUT", { holdings: [{ symbol: "OLDCO", day: "2026-12-01", price: 60 }] });
    const [status, after] = await ask("ada", "PUT", { trade: { sell: [{ symbol: "OLDCO", day: "2026-12-10", price: 66 }] } });
    assert.deepEqual([status, after.holdings, after.sold.length, after.sold[0].retPct], [200, [], 1, 10]);
    // an older page sends the holdings alone: the sales stay
    assert.deepEqual((await ask("ada", "PUT", { holdings: mine }))[1].sold, after.sold);
    assert.equal((await ask("ada", "PUT", { trade: { sell: [{ symbol: "NVDA", day: "2026-12-10" }] } }))[0], 409);
    // more than a sign-in may send, and still read: everything put back by Undo
    const many = Array.from({ length: 200 }, () => after.sold[0]);
    assert.equal((await ask("ada", "PUT", { holdings: mine, sold: many }))[1].sold.length, 200);
    assert.deepEqual(await ask("ada", "PUT", { holdings: [], sold: [] }), [200, none]);
    // two tabs at once: neither change is lost
    const buy = (symbol) => ask("ada", "PUT", { trade: { buy: [{ symbol, day: "2026-12-10", price: 10 }] } });
    assert.deepEqual((await Promise.all([buy("KO"), buy("PEP"), buy("MSFT")])).map((r) => r[0]), [200, 200, 200]);
    assert.deepEqual((await ask("ada"))[1].holdings.map((h) => h.symbol).sort(), ["KO", "MSFT", "PEP"]);
    // a page that still shows older lists does not write them over what another device did
    const seen = version;
    await ask("ada", "GET");
    const list = [{ symbol: "KO", day: "2026-12-10", price: 10 }];
    assert.equal(version, seen, "reading changes nothing");
    await buy("AMD");
    const [refused, told] = await ask("ada", "PUT", { holdings: list, version: seen });
    assert.deepEqual([refused, told.changed], [409, true]);
    assert.equal((await ask("ada"))[1].holdings.length, 4);
    assert.equal((await ask("ada", "PUT", { holdings: list, version }))[0], 200);
    assert.equal((await ask("ada", "PUT", { holdings: [], version }))[0], 200, "the answer to a change names the new state");
    // a session that outlived its account keeps nothing
    assert.equal((await ask("gone", "PUT", { holdings: mine }))[0], 401);
    assert.equal(store.readJson("holdings.json").byUser.gone, undefined);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
