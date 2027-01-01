const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

// the server keeps its files here: never in the real data directory
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "stock-radar-alerts-"));
process.env.DATA_DIR = DIR;
process.env.SESSION_SECRET = "a test secret, long enough to be one";
for (const k of ["AUTH", "GOOGLE_CLIENT_ID", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_D1_DATABASE_ID", "CLOUDFLARE_API_TOKEN"]) process.env[k] = "";
process.env.BREVO_API_KEY = "test-key";
process.env.MAIL_FROM = "app@example.com";
process.env.APP_URL = "https://app.example";
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

// the mail service, played here: nothing in this file may reach the real one
const realFetch = globalThis.fetch;
const box = [];
globalThis.fetch = async (url, options) => {
  if (!String(url).startsWith("https://api.brevo.com/")) return realFetch(url, options);
  assert.equal(options.headers["api-key"], "test-key");
  box.push(JSON.parse(options.body));
  return new Response('{"messageId":"<1@x>"}', { status: 201 });
};

const store = require("../store.js");
const A = require("../auth.js");
const L = require("../alerts.js");
const M = require("../mail.js");
const track = require("../track.js");

const shown = (status) => (e) => e.shown === true && e.status === status;
const session = (id, at = Date.now()) => ({ id, until: at + A.SESSION_MS });
const codeIn = (text) => text.match(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/m)[0];
const soon = async (done) => {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(done(), "it did not happen in time");
};

function sqlite(before = "") {
  const db = new DatabaseSync(":memory:");
  if (before) db.exec(before);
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

test("mail: off without both settings; what a refusal means; no address in an error", async () => {
  assert.equal(M.createMail({ key: "k" }).on, false);
  await assert.rejects(M.createMail({}).send({ to: "a@b.c" }), (e) => e.refused);
  const answering = (status, body) => M.createMail({ key: "k", from: "f@x.y", fetchImpl: async () => new Response(JSON.stringify(body), { status }) });
  const error = (status, body) => answering(status, body).send({ to: "a@b.c", subject: "s", text: "t" }).then(() => null, (e) => e);
  assert.equal(await error(201, {}), null);
  const bad = await error(400, { code: "invalid_parameter", message: "a@b.c is not valid" });
  assert.deepEqual([bad.refused, bad.letter, bad.message], [true, true, "email: HTTP 400 invalid_parameter"]);
  const key = await error(401, { code: "unauthorized" });
  assert.deepEqual([key.refused, key.letter], [true, false]);
  assert.equal((await error(502, {})).refused, false, "it may have been sent");
});

test("a forgotten password: the code works once, runs out, and ends older sessions", async () => {
  // a table from before this existed gets the column, and keeps its rows
  const { db, options } = sqlite("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, password_hash TEXT, google_sub TEXT UNIQUE, created_at INTEGER NOT NULL)");
  let t = Date.UTC(2027, 0, 4, 12);
  const sent = [];
  const mail = { on: true, send: async (m) => void sent.push(m) };
  const auth = A.createAuth({ secret: "s", users: A.d1Users(options), mail, now: () => t });
  const ada = await auth.signUp({ email: "ada@example.com", password: "first-password" }, "v");
  const old = session(ada.id, t);
  assert.ok(await auth.current(old));

  await auth.forgot({ email: "nobody@example.com" }, "v");
  assert.equal(sent.length, 0);
  await auth.forgot({ email: "Ada@example.com" }, "v");
  const code = codeIn(sent[0].text);
  await assert.rejects(auth.resetPassword({ email: "ada@example.com", code: "AAAA-AAAA", password: "second-password" }), shown(400));
  await assert.rejects(auth.resetPassword({ email: "nobody@example.com", code, password: "second-password" }), shown(400));
  await assert.rejects(auth.resetPassword({ email: "ada@example.com", code, password: "short" }), shown(400));
  t += 60000;
  await auth.resetPassword({ email: "ada@example.com", code: code.toLowerCase().replace("-", " "), password: "second-password" });
  assert.equal(await auth.current(old), null, "whoever was signed in before is out");
  assert.ok(await auth.current(session(ada.id, t)));
  await assert.rejects(auth.removeAccount(old, { password: "second-password" }), shown(401));
  await auth.signIn({ email: "ada@example.com", password: "second-password" }, "v");
  await assert.rejects(auth.signIn({ email: "ada@example.com", password: "first-password" }, "v"), shown(401));
  await assert.rejects(auth.resetPassword({ email: "ada@example.com", code, password: "third-password" }), shown(400), "used");

  await auth.forgot({ email: "ada@example.com" }, "v");
  t += 31 * 60000;
  await assert.rejects(auth.resetPassword({ email: "ada@example.com", code: codeIn(sent[1].text), password: "third-password" }), shown(400), "too old");
  assert.equal(typeof db.prepare("SELECT sessions_from FROM users").get().sessions_from, "number");
});

test("codes: few guesses, few emails, the same for an address without an account", async () => {
  const sent = [];
  const auth = A.createAuth({ secret: "s", users: A.d1Users(sqlite().options), mail: { on: true, send: async (m) => void sent.push(m) } });
  await auth.signUp({ email: "bob@example.com", password: "longenough" }, "v");
  for (const email of ["bob@example.com", "none@example.com"]) {
    for (let i = 0; i < 8; i++) await assert.rejects(auth.resetPassword({ email, code: "AAAA-AAAA", password: "longenough" }), shown(400));
    await assert.rejects(auth.resetPassword({ email, code: "AAAA-AAAA", password: "longenough" }), shown(429));
    for (let i = 0; i < 3; i++) await auth.forgot({ email }, email);
    await assert.rejects(auth.forgot({ email }, "other"), shown(429));
  }
  assert.equal(sent.length, 3);
  // someone who signs in with Google has no password to replace
  const google = A.createAuth({ secret: "s", users: { byEmail: async () => ({ id: "g", email: "g@example.com", hash: null, sub: "1" }) }, mail: { on: true, send: async (m) => void sent.push(m) } });
  await google.forgot({ email: "g@example.com" }, "v");
  assert.match(sent[3].text, /Google button/);
  await assert.rejects(A.createAuth({ secret: "s", users: {} }).forgot({ email: "a@b.cd" }, "v"), shown(404), "without email");
});

// ---------- what is told ----------

const DAY = "2027-01-05";
/** 100 stocks S1..S100, ranked in that order. */
const ranking = (changes = {}) =>
  Array.from({ length: 100 }, (_, i) => ({ symbol: `S${i + 1}`, validatedPct: 100 - i, chg1d: 0, chg5d: 0, earningsInDays: null, ...changes[`S${i + 1}`] }));
const order = (...first) => [...first, ...ranking().map((s) => s.symbol).filter((s) => !first.includes(s))];
const rule = { n: 10, keepTop: 20, horizon: 21 };
const texts = (d) => d.lines.map((l) => l.text);

test("only news is told, and the same thing not again the next day", () => {
  const base = { day: DAY, held: [], followed: [], stocks: ranking(), before: order(), rule };
  assert.deepEqual(L.digest({ ...base, followed: ["S1", "S50", "GONE"] }).lines, []);
  const stocks = ranking({
    S5: { chg1d: -12.34 },
    S6: { chg5d: -10 },
    S7: { earningsInDays: 7, earningsDate: "2027-01-12" },
    S8: { earningsInDays: 8, earningsDate: "2027-01-13" },
  });
  const one = L.digest({ ...base, stocks, followed: ["S5", "S6", "S7", "S8"] });
  assert.equal(one.lines.length, 3);
  assert.match(texts(one)[0], /S5 fell: -12\.3% in a day/);
  assert.match(texts(one)[1], /S6 fell: -10\.0% in a week/);
  assert.match(texts(one)[2], /S7 has quarterly results on 12 Jan/);
  assert.deepEqual(L.digest({ ...base, day: "2027-01-06", stocks, followed: ["S5", "S6", "S7"], told: one.told }).lines, []);
  assert.equal(L.digest({ ...base, day: "2027-02-20", stocks, followed: ["S5"], told: one.told }).lines.length, 1, "another fall, weeks later");
});

test("a stock without a rank is told of when it falls or reports, and never to be sold or as having moved", () => {
  const unranked = [{ symbol: "NEW", chg1d: -15, chg5d: 0, earningsInDays: 3, earningsDate: "2027-01-08", unranked: { days: 29, needs: 253 } }];
  const held = [{ symbol: "NEW", day: "2026-11-01", held: 42 }];
  const d = L.digest({ day: DAY, held, followed: ["NEW"], stocks: ranking(), unranked, before: ["NEW", ...order()], rule });
  assert.equal(d.lines.length, 2);
  assert.match(texts(d)[0], /^NEW fell: -15\.0% in a day\. Find out why before you act\.$/);
  assert.match(texts(d)[1], /^NEW has quarterly results on 8 Jan/);
});

test("a move is told into and out of the top, or when it is far", () => {
  const at = (followed, before) => texts(L.digest({ day: DAY, held: [], followed, stocks: ranking(), before, rule }));
  assert.deepEqual(at(["S10"], order("S11")), ["S10 came into the top 10: 11 to 10."]);
  assert.match(at(["S11"], order("S11"))[0], /left the top 10: 1 to 11/);
  assert.match(at(["S50"], order("S50", ...ranking().slice(0, 30).map((s) => s.symbol)))[0], /left the top/);
  assert.deepEqual(at(["S30"], order().filter((s) => s !== "S30").toSpliced(12, 0, "S30")), ["S30 moved from 13 to 30 in the ranking."]);
  assert.deepEqual(at(["S30"], null), [], "no earlier day compares");
});

test("a holding is judged once a month, by the tested rule", () => {
  const held = (symbol, days) => [{ symbol, day: "2026-12-01", held: days }];
  const at = (list, told, day = DAY) => L.digest({ day, held: list, followed: [], stocks: ranking(), before: null, rule, told });
  assert.deepEqual(at(held("S30", 20)).lines, [], "not a month yet");
  const sale = at(held("S30", 21));
  assert.match(texts(sale)[0], /S30: held a month and now ranked 30, out of the top 20/);
  assert.deepEqual(at(held("S30", 22), sale.told, "2027-01-06").lines, []);
  assert.equal(at(held("S30", 42), sale.told, "2027-02-04").lines.length, 1, "the next month's look");
  // alerts turned on, or told again, some days after a look it passed: the app says keep, and so does this
  assert.deepEqual(at([{ ...held("S30", 25)[0], lookPlace: 12 }]).lines, []);
  assert.equal(at([{ ...held("S30", 25)[0], lookPlace: 21 }]).lines.length, 1);
  // kept at the look, and fallen lower the day after: the routine does not look then
  const kept = L.digest({ day: DAY, held: held("S20", 21), followed: [], stocks: ranking(), before: null, rule });
  assert.deepEqual(kept.lines, []);
  assert.deepEqual(at(held("S20", 22), kept.told, "2027-01-06").lines, []);
});

test("the page's rule and the emails' agree on a fall and on soon", () => {
  const src = fs.readFileSync(path.join(__dirname, "../src/components/AlertsDialog.jsx"), "utf8");
  assert.match(src, /fell 10% or more/);
  assert.match(src, /within a week/);
});

// ---------- sending ----------

for (const [kind, make] of [
  ["in a file", () => ({ store: L.fileAlerts(store), again: () => L.fileAlerts(store) })],
  ["in the database", () => {
    const { options } = sqlite();
    return { store: L.d1Alerts(options), again: () => L.d1Alerts(options) };
  }],
]) {
  test(`kept ${kind}: one email a day, also after a restart, and one bad address stops nobody else`, async () => {
    const { store: rows, again } = make();
    for (const id of ["a", "b", "c"]) await rows.add(id, `${id}@example.com`);
    await rows.add("a", "again@example.com");
    assert.deepEqual((await rows.list()).map((r) => r.email).sort(), ["a@example.com", "b@example.com", "c@example.com"]);
    const about = async (id) => ({ held: [], followed: id === "c" ? [] : ["S5"], stocks: ranking({ S5: { chg1d: -11 } }), before: null, rule });
    const urls = (id) => ({ appUrl: "https://app.example", offUrl: `https://app.example/off/${id}` });
    const sent = [];
    let fail = null;
    let t = Date.UTC(2027, 0, 5, 22);
    const mail = { on: true, send: async (m) => {
      if (fail?.(m)) throw Object.assign(new Error("no"), fail(m));
      sent.push(m);
    } };
    const make2 = (s) => L.createSender({ store: s, mail, urls, now: () => t });
    const first = make2(rows);

    fail = () => ({ refused: true });
    await assert.rejects(first.run(DAY, about));
    fail = null;
    assert.equal(await first.run(DAY, about), 0, "not at once");
    t += 31 * 60000;
    fail = (m) => (m.to === "a@example.com" ? { refused: true, letter: true } : null);
    assert.equal(await first.run(DAY, about), 1);
    assert.deepEqual(sent.map((m) => m.to), ["b@example.com"]);
    assert.match(sent[0].text, /S5 fell/);
    assert.match(sent[0].text, /https:\/\/app\.example\/off\/b/);
    fail = null;
    // a restart, and two copies of the server at once
    assert.deepEqual(await Promise.all([make2(again()).run(DAY, about), make2(again()).run(DAY, about)]), [0, 0]);
    assert.equal(sent.length, 1);

    assert.deepEqual((await rows.get("a")).told, {}, "a refused email has told nothing");
    // off and on again: not the same day's email once more
    await rows.remove("b");
    await rows.add("b", "b@example.com");
    first.again();
    assert.equal(await first.run(DAY, about), 0);
    assert.equal(sent.length, 1);
    await rows.claim("b", DAY);

    // no answer: it may have gone out, so it is not sent again
    const next = { day: "2027-01-06", about: async (id) => ({ ...(await about(id)), stocks: ranking({ S5: { earningsInDays: 1, earningsDate: "2027-01-07" } }) }) };
    fail = () => ({ refused: false });
    assert.equal(await first.run(next.day, next.about), 0);
    fail = null;
    assert.equal(await make2(again()).run(next.day, next.about), 0);
    assert.equal(sent.length, 1);
    await rows.remove("a");
    assert.equal(await again().get("a"), null);
    for (const id of ["b", "c"]) await rows.remove(id);
  });
}

test("the day before is compared only when it was ranked the same way", () => {
  const picks = (...syms) => syms.map((sym, i) => ({ sym, v: [2, 9, 5][i], c: 1 }));
  store.writeJson("track.json", { snapshots: [{ date: "2027-01-04", model: "m", picks: picks("A", "B", "C") }, { date: "2027-01-05", model: "m", picks: picks("C", "A", "B") }] });
  const { orderBefore } = track;
  assert.deepEqual(orderBefore("2027-01-05", ["A", "B", "C"], "m"), ["B", "C", "A"], "best first, and not the day itself");
  assert.equal(orderBefore("2027-01-05", ["A", "B", "C"], "other"), null);
  assert.equal(orderBefore("2027-01-05", ["A", "X", "Y"], "m"), null);
  assert.equal(orderBefore("2027-01-04", ["A", "B", "C"], "m"), null);
});

// ---------- the whole way ----------

test("over the wire: confirm the address, turn off from the email, reset a password", async () => {
  const { server } = require("../server.js");
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${server.address().port}`;
  let cookie = null;
  const ask = async (method, where, body, headers = {}) => {
    const res = await realFetch(at + where, { method, headers: { "Content-Type": "application/json", ...(cookie && { Cookie: cookie }), ...headers }, body: body && JSON.stringify(body) });
    return [res.status, await res.json().catch(() => null), res.headers.get("set-cookie")];
  };
  try {
    assert.equal((await ask("GET", "/api/alerts"))[0], 401);
    assert.equal((await ask("GET", "/api/auth/session"))[1].mail, true);
    cookie = (await ask("POST", "/api/auth/signup", { email: "web@example.com", password: "longenough" }))[2].split(";")[0];
    assert.deepEqual((await ask("GET", "/api/alerts")).slice(0, 2), [200, { on: false }]);
    assert.equal((await ask("PUT", "/api/alerts", { on: true }, { Origin: "https://elsewhere.example" }))[0], 403);
    assert.equal((await ask("PUT", "/api/alerts", { on: "yes" }))[0], 400);
    assert.deepEqual((await ask("PUT", "/api/alerts", { on: true })).slice(0, 2), [200, { on: false, codeSent: true }]);
    assert.deepEqual(box.at(-1).to, [{ email: "web@example.com" }]);
    assert.equal(box.at(-1).htmlContent, undefined);
    assert.equal((await ask("PUT", "/api/alerts", { on: true, code: "AAAA-AAAA" }))[0], 400);
    assert.deepEqual((await ask("GET", "/api/alerts"))[1], { on: false }, "not before the address is confirmed");
    assert.deepEqual((await ask("PUT", "/api/alerts", { on: true, code: codeIn(box.at(-1).textContent) })).slice(0, 2), [200, { on: true }]);

    // the link in an email: signed for one account, and a mail service opening it changes nothing
    const [{ userId }] = store.readJson("alerts.json").rows;
    const auth = A.fromEnv(store);
    const off = `/api/alerts/off?u=${userId}&s=${auth.sign(`alerts-off|${userId}`)}`;
    const open = (where, method) => realFetch(at + where, { method });
    assert.equal((await open(off.slice(0, -2), "POST")).status, 400);
    assert.equal((await open(off.replace(userId, "someone"), "POST")).status, 400);
    assert.match(await (await open(off, "GET")).text(), /<form method="post">/);
    assert.deepEqual((await ask("GET", "/api/alerts"))[1], { on: true });
    assert.match(await (await open(off, "POST")).text(), /are off/);
    assert.deepEqual((await ask("GET", "/api/alerts"))[1], { on: false });
    // neither a link's signature nor a code opens a session
    assert.equal((await ask("GET", "/api/follow", undefined, { Cookie: `${A.COOKIE}=${userId}.${auth.sign(`alerts-off|${userId}`)}` }))[0], 401);

    // a new password: the same answer for anyone, and the old session is over for reading as well
    const n = box.length;
    const [known, unknown] = [await ask("POST", "/api/auth/forgot", { email: "web@example.com" }), await ask("POST", "/api/auth/forgot", { email: "none@example.com" })];
    assert.deepEqual(known.slice(0, 2), unknown.slice(0, 2));
    await soon(() => box.length === n + 1);
    const old = cookie;
    const done = await ask("POST", "/api/auth/reset", { email: "web@example.com", code: codeIn(box.at(-1).textContent), password: "a new password" });
    assert.equal(done[0], 200);
    cookie = done[2].split(";")[0];
    for (const where of ["/api/follow", "/api/holdings", "/api/alerts", "/api/auth/account"]) {
      assert.equal((await ask("GET", where, undefined, { Cookie: old }))[0], 401, where);
      assert.equal((await ask("GET", where))[0], 200, where);
    }

    // deleting the account takes the alerts with it
    assert.ok((await ask("PUT", "/api/alerts", { on: true }))[1].codeSent);
    await ask("PUT", "/api/alerts", { on: true, code: codeIn(box.at(-1).textContent) });
    assert.equal(store.readJson("alerts.json").rows.length, 1);
    assert.equal((await ask("POST", "/api/auth/remove", { password: "a new password" }))[0], 200);
    assert.deepEqual(store.readJson("alerts.json"), { rows: [] });
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});
