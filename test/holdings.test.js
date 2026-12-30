const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// the server keeps its files here: never in the real data directory
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "stock-radar-holdings-"));
process.env.DATA_DIR = DIR;
process.env.SESSION_SECRET = "a test secret, long enough to be one";
for (const k of ["AUTH", "GOOGLE_CLIENT_ID", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_D1_DATABASE_ID", "CLOUDFLARE_API_TOKEN"]) process.env[k] = "";
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const store = require("../store.js");
const A = require("../auth.js");
const H = require("../holdings.js");

const NOW = Date.parse("2026-12-30T10:00:00Z");
const shown = (status, text) => (e) => e.shown === true && e.status === status && (!text || text.test(e.message));

test("what a visitor sends is made safe to keep", () => {
  assert.deepEqual(H.clean([{ symbol: " nvda ", day: "2026-12-01", price: "135.2", shares: 1000, note: "<b>" }], NOW), [{ symbol: "NVDA", day: "2026-12-01", price: 135.2 }]);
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
    [null],
    "KO",
    { symbol: "KO" },
  ]) {
    assert.throws(() => H.clean(bad, NOW), shown(400), JSON.stringify(bad));
  }
  const many = Array.from({ length: H.MAX_HOLDINGS + 1 }, (_, i) => ({ symbol: "S" + i, day: "2026-12-01" }));
  assert.throws(() => H.clean(many, NOW), shown(400, /At most/));
});

test("kept in the data directory: each person's own list, and nothing once it is empty", async () => {
  const files = H.fileHoldings(store);
  assert.deepEqual(await files.get("ada"), []);
  await files.put("ada", [{ symbol: "KO", day: "2026-12-01", price: 60 }]);
  await files.put("bob", [{ symbol: "NVDA", day: "2026-12-02", price: null }]);
  // read by a server started afresh
  const again = H.fileHoldings(store);
  assert.deepEqual(await again.get("ada"), [{ symbol: "KO", day: "2026-12-01", price: 60 }]);
  assert.deepEqual(await again.get("bob"), [{ symbol: "NVDA", day: "2026-12-02", price: null }]);
  await again.put("ada", []);
  assert.deepEqual(Object.keys(store.readJson("holdings.json").byUser), ["bob"]);
  await again.put("bob", []);
});

test("kept in the database: one row a person, replaced as a whole, removed when empty", async () => {
  const rows = new Map();
  const sent = [];
  let down = false;
  const fetchImpl = async (url, { body }) => {
    const { sql, params } = JSON.parse(body);
    sent.push(sql.split(/\s+/).slice(0, 2).join(" "));
    const answer = (results) => ({ ok: true, json: async () => ({ success: true, result: [{ results }] }) });
    if (down) return { ok: false, status: 500, json: async () => null };
    if (/^CREATE TABLE IF NOT EXISTS holdings/.test(sql)) return answer([]);
    if (/^SELECT list FROM holdings WHERE user_id = \?/.test(sql)) return answer(rows.has(params[0]) ? [{ list: rows.get(params[0]) }] : []);
    if (/^INSERT INTO holdings .* ON CONFLICT\(user_id\) DO UPDATE/.test(sql)) {
      rows.set(params[0], params[1]);
      return answer([]);
    }
    if (/^DELETE FROM holdings WHERE user_id = \?/.test(sql)) {
      rows.delete(params[0]);
      return answer([]);
    }
    throw new Error("unexpected SQL: " + sql);
  };
  const db = H.d1Holdings({ accountId: "a", databaseId: "d", token: "t", fetchImpl });
  assert.deepEqual(await db.get("ada"), []);
  await db.put("ada", [{ symbol: "KO", day: "2026-12-01", price: 60 }]);
  await db.put("ada", [{ symbol: "KO", day: "2026-12-01", price: 60 }, { symbol: "NVDA", day: "2026-12-02", price: null }]);
  assert.equal(rows.size, 1);
  assert.deepEqual((await db.get("ada")).map((h) => h.symbol), ["KO", "NVDA"]);
  assert.deepEqual(await db.get("bob"), []);
  assert.equal(sent.filter((x) => x === "CREATE TABLE").length, 1, "the table is made once");
  await db.put("ada", []);
  assert.equal(rows.size, 0);
  // a damaged row is an empty list, not an error
  rows.set("ada", "not json");
  assert.deepEqual(await db.get("ada"), []);
  down = true;
  await assert.rejects(db.get("ada"), /holdings database: HTTP 500/);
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
  const cookieOf = (id) => `${A.COOKIE}=${A.fromEnv(store).seal({ id, email: id + "@example.com", name: null })}`;
  const ask = async (who, method = "GET", body, headers = { "Content-Type": "application/json" }) => {
    const res = await fetch(at, { method, headers: { ...(who && { Cookie: cookieOf(who) }), ...(body !== undefined && headers) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return [res.status, await res.json().catch(() => null)];
  };
  try {
    assert.equal((await ask(null))[0], 401);
    assert.equal((await ask(null, "PUT", { holdings: [] }))[0], 401);
    assert.deepEqual(await ask("ada"), [200, { holdings: [] }]);
    // a form on another site cannot send JSON, and a script there is another origin
    assert.equal((await ask("ada", "PUT", { holdings: [] }, { "Content-Type": "text/plain" }))[0], 403);
    assert.equal((await ask("ada", "PUT", { holdings: [] }, { "Content-Type": "application/json", Origin: "https://elsewhere.example" }))[0], 403);
    assert.equal((await ask("ada", "DELETE"))[0], 405);
    assert.equal((await ask("ada", "PUT", { holdings: [{ symbol: "KO", day: "2090-01-01" }] }))[0], 400);

    const mine = [{ symbol: "KO", day: "2026-12-01", price: 60 }];
    assert.deepEqual(await ask("ada", "PUT", { holdings: mine }), [200, { holdings: mine }]);
    assert.deepEqual(await ask("ada"), [200, { holdings: mine }]);
    assert.deepEqual(await ask("bob"), [200, { holdings: [] }]);
    assert.deepEqual(await ask("ada", "PUT", { holdings: [] }), [200, { holdings: [] }]);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
