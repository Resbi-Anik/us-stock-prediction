const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

// the server keeps its files here: never in the real data directory
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "stock-radar-follow-"));
process.env.DATA_DIR = DIR;
process.env.SESSION_SECRET = "a test secret, long enough to be one";
for (const k of ["AUTH", "GOOGLE_CLIENT_ID", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_D1_DATABASE_ID", "CLOUDFLARE_API_TOKEN", "BREVO_API_KEY", "MAIL_FROM"]) process.env[k] = "";
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const store = require("../store.js");
const A = require("../auth.js");
const F = require("../follow.js");
const H = require("../holdings.js");

/** The session of someone who has just signed in. */
const session = (id) => ({ id, until: Date.now() + A.SESSION_MS });
const known = (s) => s !== "NOPE";
const shown = (status, text) => (e) => e.shown === true && e.status === status && (!text || text.test(e.message));

/** D1's HTTPS API in front of a real SQLite database: the statements are truly run, with text parameters as there. */
function sqlite() {
  const db = new DatabaseSync(":memory:");
  const fetchImpl = async (url, { body }) => {
    const { sql, params } = JSON.parse(body);
    assert.ok(params.every((p) => typeof p === "string"));
    try {
      const results = db.prepare(sql).all(...params);
      return { ok: true, status: 200, json: async () => ({ success: true, result: [{ results }] }) };
    } catch (e) {
      return { ok: false, status: 400, json: async () => ({ success: false, errors: [{ message: e.message }] }) };
    }
  };
  return { db, options: { accountId: "a", databaseId: "d", token: "t", fetchImpl } };
}

test("one stock at a time is followed or let go", () => {
  assert.deepEqual(F.change([], { symbol: " ko ", follow: true }, known), ["KO"]);
  assert.deepEqual(F.change(["KO"], { symbol: "KO", follow: true }, known), ["KO"]);
  assert.deepEqual(F.change(["KO", "PEP"], { symbol: "KO", follow: false }, known), ["PEP"]);
  assert.throws(() => F.change([], { symbol: "NOPE", follow: true }, known), shown(400));
  assert.deepEqual(F.change(["NOPE"], { symbol: "NOPE", follow: false }, known), [], "one the app no longer has can be let go");
  for (const bad of [{}, null, { symbol: "KO" }, { symbol: "", follow: true }, { symbol: "KO", follow: "yes" }]) assert.throws(() => F.change([], bad, known), shown(400));
  const full = Array.from({ length: F.MAX_FOLLOWED }, (_, i) => "S" + i);
  assert.throws(() => F.change(full, { symbol: "KO", follow: true }, known), shown(400, /At most/));
});

test("kept in a file, or in the database: one row a person, gone when the list is empty", async () => {
  const { db, options } = sqlite();
  for (const open of [() => F.fileFollows(store), () => F.d1Follows(options)]) {
    await open().put("ada", ["KO"]);
    await open().put("ada", ["KO", "PEP"]);
    await open().put("bob", ["KO"]);
    assert.deepEqual([await open().get("ada"), await open().get("bob"), await open().get("eve")], [["KO", "PEP"], ["KO"], []]);
    await open().put("ada", []);
    assert.deepEqual([await open().get("ada"), await open().get("bob")], [[], ["KO"]]);
    await open().put("bob", []);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM follows").get().n, 0);
  db.exec("INSERT INTO follows VALUES ('ada', 'not json', 1)");
  assert.deepEqual(await F.d1Follows(options).get("ada"), [], "a damaged row is an empty list");
});

test("in the database an account is found by its id, and removed with its lists and nobody else's", async () => {
  const { db, options } = sqlite();
  const users = A.d1Users(options);
  const follows = F.d1Follows(options);
  const held = H.d1Holdings(options);
  const auth = A.createAuth({ secret: "s", users });
  auth.beforeRemoval(async (id) => {
    await follows.put(id, []);
    await held.put(id, { holdings: [], sold: [] });
  });
  const ada = await auth.signUp({ email: "ada@example.com", password: "longenough" }, "v");
  const bob = await auth.signUp({ email: "bob@example.com", password: "longenough" }, "v");
  for (const { id } of [ada, bob]) {
    await follows.put(id, ["KO"]);
    await held.put(id, { holdings: [{ symbol: "KO", day: "2026-12-01", price: null }], sold: [] });
  }
  assert.equal((await users.byId(ada.id)).email, "ada@example.com");
  await assert.rejects(auth.removeAccount(session(ada.id), { password: "wrong-wrong" }), shown(403));
  assert.equal((await auth.current(session(ada.id))).id, ada.id);
  await auth.removeAccount(session(ada.id), { password: "longenough" });
  assert.equal(await auth.current(session(ada.id)), null);
  assert.equal((await auth.current(session(bob.id))).id, bob.id);
  for (const table of ["follows", "holdings"]) assert.deepEqual(db.prepare(`SELECT user_id FROM ${table}`).all().map((r) => r.user_id), [bob.id]);
});

test("removal: an account without a password needs its address, and an outage deletes nothing", async () => {
  const users = A.fileUsers(store);
  const google = { id: "g", email: "g@example.com", name: null, hash: null, sub: "g-1", createdAt: 1 };
  await users.insert(google);
  const auth = A.createAuth({ secret: "s", users });
  await assert.rejects(auth.removeAccount(session("g"), {}), shown(400));
  await assert.rejects(auth.removeAccount(session("g"), { email: "other@example.com" }), shown(400));
  // the lists cannot be reached: the account stays, to try again
  auth.beforeRemoval(async () => {
    throw new Error("down");
  });
  await assert.rejects(auth.removeAccount(session("g"), { email: "G@example.com " }), /down/);
  assert.ok(await auth.current(session("g")));
  auth.beforeRemoval(async () => {});
  await auth.removeAccount(session("g"), { email: "G@example.com " });
  assert.equal(await A.createAuth({ secret: "s", users: A.fileUsers(store) }).current(session("g")), null, "gone from the file as well");
  // accounts that cannot be asked are not accounts that are gone
  const down = A.createAuth({ secret: "s", users: A.d1Users({ accountId: "a", databaseId: "d", token: "t", fetchImpl: async () => ({ ok: false, status: 500, json: async () => null }) }) });
  await assert.rejects(down.current(session("g")), /HTTP 500/);
});

test("a price history comes with the index on the same days, and never from disputed prices", () => {
  const { historyOf } = require("../server.js");
  const series = {
    SPY: { dates: ["2026-12-01", "2026-12-02", "2026-12-04"], closes: [600, 606, 612] },
    KO: { dates: ["2026-12-02", "2026-12-03", "2026-12-04"], closes: [70.123456789, 71, 72] },
    BAD: { dates: ["2026-12-02"], closes: [1], disputed: true },
  };
  assert.deepEqual(historyOf("KO", series), { symbol: "KO", dates: series.KO.dates, closes: [70.1235, 71, 72], index: [606, null, 612] });
  assert.equal(historyOf("BAD", series), null);
  assert.equal(historyOf("PEP", series), null);
});

test("over the wire: follow, ask for prices, delete the account", async () => {
  const { server } = require("../server.js");
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${server.address().port}`;
  let cookie = null;
  const ask = async (method, where, body, headers = {}) => {
    const res = await fetch(at + where, { method, headers: { "Content-Type": "application/json", ...(cookie && { Cookie: cookie }), ...headers }, body: body && JSON.stringify(body) });
    return [res.status, await res.json().catch(() => null), res.headers.get("set-cookie")];
  };
  try {
    for (const where of ["/api/follow", "/api/history?symbol=KO", "/api/auth/account"]) assert.equal((await ask("GET", where))[0], 401, where);
    assert.equal((await ask("POST", "/api/auth/remove", { password: "longenough" }))[0], 401);
    cookie = (await ask("POST", "/api/auth/signup", { email: "web@example.com", password: "longenough" }))[2].split(";")[0];
    assert.deepEqual((await ask("GET", "/api/follow")).slice(0, 2), [200, { symbols: [] }]);
    assert.deepEqual((await ask("PUT", "/api/follow", { symbol: "KO", follow: true })).slice(0, 2), [200, { symbols: ["KO"] }]);
    assert.equal((await ask("PUT", "/api/follow", { symbol: "NOPE", follow: true }))[0], 400);
    assert.equal((await ask("PUT", "/api/follow", { symbol: "PEP", follow: true }, { Origin: "https://elsewhere.example" }))[0], 403);
    assert.equal((await ask("GET", "/api/history?symbol=NOPE"))[0], 404);
    assert.equal((await ask("GET", "/api/history?symbol=KO"))[0], 503, "no prices are in yet");
    assert.deepEqual((await ask("GET", "/api/auth/account"))[1], { email: "web@example.com", password: true });
    assert.equal((await ask("POST", "/api/auth/remove", { password: "longenough" }, { Origin: "https://elsewhere.example" }))[0], 403);
    assert.equal((await ask("POST", "/api/auth/remove", { password: "wrong-wrong" }))[0], 403);
    const [status, , cleared] = await ask("POST", "/api/auth/remove", { password: "longenough" });
    assert.equal(status, 200);
    assert.match(cleared, /^sr_session=; .*Max-Age=0$/);
    assert.deepEqual(store.readJson("follows.json"), { byUser: {} });
    // the same cookie, on another device
    const late = await ask("PUT", "/api/follow", { symbol: "KO", follow: true });
    assert.equal(late[0], 401);
    assert.match(late[2], /Max-Age=0$/);
    assert.equal((await ask("POST", "/api/auth/signin", { email: "web@example.com", password: "longenough" }))[0], 401);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});
