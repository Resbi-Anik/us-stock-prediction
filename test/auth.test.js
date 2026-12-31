const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// the server keeps its files here: never in the real data directory
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "stock-radar-auth-"));
process.env.DATA_DIR = DIR;
process.env.SESSION_SECRET = "a test secret, long enough to be one";
for (const k of ["AUTH", "GOOGLE_CLIENT_ID", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_D1_DATABASE_ID", "CLOUDFLARE_API_TOKEN", "BREVO_API_KEY", "MAIL_FROM"]) process.env[k] = "";
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const A = require("../auth.js");

/** Accounts held in memory, behaving like the real ones. */
function memoryUsers() {
  const rows = [];
  return {
    kind: "memory",
    rows,
    byEmail: async (email) => rows.find((u) => u.email === email) || null,
    bySub: async (sub) => rows.find((u) => u.sub === sub) || null,
    async insert(u) {
      if (rows.some((x) => x.email === u.email)) return false;
      rows.push({ ...u });
      return true;
    },
    async update(id, patch) {
      Object.assign(rows.find((u) => u.id === id), patch);
    },
  };
}

const CLIENT = "app-id.apps.googleusercontent.com";
/** Google, played by a key made here: signs tokens and publishes the matching public key. */
function pretendGoogle() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  let asked = 0;
  return {
    get asked() {
      return asked;
    },
    fetchImpl: async () => {
      asked++;
      return { ok: true, headers: { get: () => "public, max-age=3600" }, json: async () => ({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] }) };
    },
    token(claims = {}, { key = privateKey, kid = "k1", alg = "RS256" } = {}) {
      const body = `${enc({ alg, kid, typ: "JWT" })}.${enc({ iss: "https://accounts.google.com", aud: CLIENT, sub: "g-1", email: "Ada@Example.com", email_verified: true, name: "Ada L", exp: Math.floor(Date.now() / 1000) + 600, ...claims })}`;
      return `${body}.${crypto.sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
    },
  };
}

const shownError = (status, text) => (e) => e.shown === true && e.status === status && (!text || text.test(e.message));

test("a password is stored only as a salted hash, and only the right one opens it", async () => {
  const a = await A.hashPassword("correct horse battery");
  const b = await A.hashPassword("correct horse battery");
  assert.match(a, /^scrypt\$16384\$8\$5\$/);
  assert.ok(!a.includes("correct"));
  assert.notEqual(a, b, "its own salt each time");
  assert.equal(await A.verifyPassword("correct horse battery", a), true);
  assert.equal(await A.verifyPassword("correct horse batterx", a), false);
  assert.equal(await A.verifyPassword("anything", null), false);
  assert.equal(await A.verifyPassword("anything", "scrypt$broken"), false);
});

test("sign-up, then sign-in; the same address cannot be taken twice", async () => {
  const users = memoryUsers();
  const auth = A.createAuth({ secret: "s", users });
  const u = await auth.signUp({ email: "  Ada@Example.COM ", password: "longenough", name: " Ada   L " }, "v");
  assert.equal(u.email, "ada@example.com");
  assert.equal(u.name, "Ada L");
  assert.equal((await auth.signIn({ email: "ADA@example.com", password: "longenough" }, "v")).id, u.id);
  await assert.rejects(auth.signUp({ email: "ada@example.com", password: "another-one" }, "v"), shownError(409, /already exists/));
  await assert.rejects(auth.signUp({ email: "not an address", password: "longenough" }, "v"), shownError(400));
  await assert.rejects(auth.signUp({ email: "b@example.com", password: "short" }, "v"), shownError(400, /at least 8/));
  assert.equal(users.rows.length, 1);
});

test("a wrong password and an unknown address get the same answer", async () => {
  const auth = A.createAuth({ secret: "s", users: memoryUsers() });
  await auth.signUp({ email: "ada@example.com", password: "longenough" }, "v");
  const answers = [];
  for (const input of [{ email: "ada@example.com", password: "wrong-wrong" }, { email: "nobody@example.com", password: "wrong-wrong" }]) {
    await assert.rejects(auth.signIn(input, "v"), (e) => answers.push(`${e.status} ${e.message}`) && e.shown);
  }
  assert.equal(answers[0], answers[1]);
  assert.match(answers[0], /^401 /);
});

test("after eight wrong passwords an address is closed for a quarter of an hour, even to the right one", async () => {
  let t = 1e12;
  const auth = A.createAuth({ secret: "s", users: memoryUsers(), now: () => t });
  await auth.signUp({ email: "ada@example.com", password: "longenough" }, "v");
  for (let i = 0; i < 8; i++) await assert.rejects(auth.signIn({ email: "ada@example.com", password: "guess-" + i }, "x" + i), shownError(401));
  await assert.rejects(auth.signIn({ email: "ada@example.com", password: "longenough" }, "v"), shownError(429));
  t += 16 * 60 * 1000;
  assert.ok(await auth.signIn({ email: "ada@example.com", password: "longenough" }, "v"));
});

test("a session cookie cannot be forged, altered or used after it runs out", () => {
  let t = 1e12;
  const auth = A.createAuth({ secret: "s1", users: memoryUsers(), now: () => t });
  const req = (cookie) => ({ headers: { cookie }, socket: {} });
  const token = auth.seal({ id: "u1", email: "ada@example.com", name: "Ada" });
  assert.equal(auth.userOf(req(`other=1; ${A.COOKIE}=${token}`)).email, "ada@example.com");
  assert.equal(auth.userOf(req("")), null);
  const [body, sig] = token.split(".");
  const other = Buffer.from(JSON.stringify({ u: "u2", e: "eve@example.com", x: t + 1e9 })).toString("base64url");
  assert.equal(auth.userOf(req(`${A.COOKIE}=${other}.${sig}`)), null, "another body under the same signature");
  assert.equal(auth.userOf(req(`${A.COOKIE}=${body}.${sig.slice(0, -2)}xx`)), null);
  assert.equal(auth.userOf(req(`${A.COOKIE}=${body}`)), null);
  const elsewhere = A.createAuth({ secret: "s2", users: memoryUsers(), now: () => t });
  assert.equal(elsewhere.userOf(req(`${A.COOKIE}=${token}`)), null, "signed with another secret");
  t += A.SESSION_MS + 1;
  assert.equal(auth.userOf(req(`${A.COOKIE}=${token}`)), null, "run out");
});

test("a Google token is accepted only when Google signed it for this app", async () => {
  const g = pretendGoogle();
  const verify = A.googleVerifier({ clientId: CLIENT, fetchImpl: g.fetchImpl });
  assert.deepEqual(await verify(g.token()), { sub: "g-1", email: "ada@example.com", name: "Ada L" });
  const refused = (token) => assert.rejects(verify(token), shownError(401));
  await refused(g.token({ aud: "someone-elses-app" }));
  await refused(g.token({ iss: "https://evil.example" }));
  await refused(g.token({ exp: Math.floor(Date.now() / 1000) - 5 }));
  await refused(g.token({ email_verified: false }));
  await refused(g.token({}, { key: crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey }));
  await refused(g.token({}, { kid: "unknown" }));
  const [h, , s] = g.token().split(".");
  await refused(`${h}.${Buffer.from(JSON.stringify({ iss: "accounts.google.com", aud: CLIENT, sub: "g-2", email: "eve@example.com", email_verified: true, exp: 9e9 })).toString("base64url")}.${s}`);
  await refused(`${Buffer.from(JSON.stringify({ alg: "none", kid: "k1" })).toString("base64url")}.${g.token().split(".")[1]}.`);
  await refused("nonsense");
  assert.ok(g.asked <= 2, "Google's keys are kept, not fetched for every token");
});

test("Google sign-in makes an account, finds it again, and takes over an unconfirmed password account", async () => {
  const g = pretendGoogle();
  const users = memoryUsers();
  const auth = A.createAuth({ secret: "s", users, googleClientId: CLIENT, fetchImpl: g.fetchImpl });
  const first = await auth.signInWithGoogle({ credential: g.token() }, "v");
  assert.equal(first.hash, null);
  assert.equal((await auth.signInWithGoogle({ credential: g.token() }, "v")).id, first.id);
  assert.equal(users.rows.length, 1);
  // no password was ever set: the password form must not let anyone in, or take the address
  await assert.rejects(auth.signIn({ email: "ada@example.com", password: "longenough" }, "v"), shownError(401));
  await assert.rejects(auth.signUp({ email: "ada@example.com", password: "longenough" }, "v"), shownError(409, /Google/));

  // someone registers another person's address; its owner then arrives through Google
  const intruder = await auth.signUp({ email: "bob@example.com", password: "the-intruders-own" }, "v");
  // what the intruder's devices are told ends with the sessions; when that fails, nothing changes yet
  const ended = [];
  let fails = true;
  auth.whenSessionsEnd(async (id) => {
    if (fails) throw new Error("down");
    ended.push(id);
  });
  await assert.rejects(auth.signInWithGoogle({ credential: g.token({ sub: "g-bob", email: "bob@example.com" }) }, "v"));
  assert.ok(await auth.signIn({ email: "bob@example.com", password: "the-intruders-own" }, "v"));
  fails = false;
  const bob = await auth.signInWithGoogle({ credential: g.token({ sub: "g-bob", email: "bob@example.com", name: "Bob" }) }, "v");
  assert.equal(bob.sub, "g-bob");
  assert.deepEqual(ended, [intruder.id]);
  await assert.rejects(auth.signIn({ email: "bob@example.com", password: "the-intruders-own" }, "v"), shownError(401));
  // and an address tied to one Google account is not handed to another
  await assert.rejects(auth.signInWithGoogle({ credential: g.token({ sub: "g-other", email: "bob@example.com" }) }, "v"), shownError(409));

  const off = A.createAuth({ secret: "s", users: memoryUsers() });
  await assert.rejects(off.signInWithGoogle({ credential: g.token() }, "v"), shownError(404));
});

test("accounts in the data directory survive a restart", async () => {
  const files = require("../store.js");
  const one = A.createAuth({ secret: "s", users: A.fileUsers(files) });
  await one.signUp({ email: "kept@example.com", password: "longenough" }, "v");
  const saved = JSON.parse(fs.readFileSync(path.join(DIR, "users.json"), "utf8"));
  assert.equal(saved.users.length, 1);
  assert.ok(!JSON.stringify(saved).includes("longenough"));
  const two = A.createAuth({ secret: "s", users: A.fileUsers(files) });
  assert.equal((await two.signIn({ email: "kept@example.com", password: "longenough" }, "v")).email, "kept@example.com");
});

test("accounts in Cloudflare D1: the requests it gets, and what its answers mean", async () => {
  const calls = [];
  const rows = [];
  const fetchImpl = async (url, options) => {
    const { sql, params } = JSON.parse(options.body);
    calls.push({ url, auth: options.headers.Authorization, sql, params });
    const answer = (results) => ({ ok: true, status: 200, json: async () => ({ success: true, errors: [], result: [{ results, success: true, meta: {} }] }) });
    if (/^CREATE TABLE/.test(sql) || sql === "SELECT sessions_from FROM users LIMIT 1") return answer([]);
    if (/^INSERT/.test(sql)) {
      if (rows.some((r) => r.email === params[1])) {
        return { ok: false, status: 400, json: async () => ({ success: false, errors: [{ code: 7500, message: "UNIQUE constraint failed: users.email: SQLITE_CONSTRAINT" }], result: null }) };
      }
      rows.push({ id: params[0], email: params[1], name: params[2] || null, password_hash: params[3] || null, google_sub: params[4] || null, created_at: +params[5] });
      return answer([]);
    }
    if (/WHERE email = \?/.test(sql)) return answer(rows.filter((r) => r.email === params[0]));
    if (/WHERE google_sub = \?/.test(sql)) return answer(rows.filter((r) => r.google_sub === params[0]));
    if (/^UPDATE users SET google_sub = NULLIF\(\?, ''\), password_hash = NULLIF\(\?, ''\) WHERE id = \?$/.test(sql)) {
      Object.assign(rows.find((r) => r.id === params[2]), { google_sub: params[0] || null, password_hash: params[1] || null });
      return answer([]);
    }
    throw new Error("unexpected SQL: " + sql);
  };
  const users = A.d1Users({ accountId: "acc", databaseId: "db", token: "tok", fetchImpl });
  assert.equal(await users.byEmail("a@example.com"), null);
  assert.equal(calls[0].url, "https://api.cloudflare.com/client/v4/accounts/acc/d1/database/db/query");
  assert.equal(calls[0].auth, "Bearer tok");
  assert.match(calls[0].sql, /^CREATE TABLE IF NOT EXISTS users/);
  const u = { id: "u1", email: "a@example.com", name: null, hash: "scrypt$x", sub: null, createdAt: 1700000000000 };
  assert.equal(await users.insert(u), true);
  assert.equal(await users.insert({ ...u, id: "u2" }), false, "the address is taken");
  assert.deepEqual(await users.byEmail("a@example.com"), u);
  assert.ok(calls.every((c) => c.params.every((p) => typeof p === "string")), "the API takes text only");
  await users.update("u1", { sub: "g-1", hash: null });
  assert.deepEqual(await users.bySub("g-1"), { ...u, sub: "g-1", hash: null });
  assert.equal(calls.filter((c) => /^CREATE TABLE/.test(c.sql)).length, 1, "the table is made once");

  // Cloudflare not answering is not "wrong password"
  const down = A.d1Users({ accountId: "acc", databaseId: "db", token: "tok", fetchImpl: async () => ({ ok: false, status: 500, json: async () => null }) });
  const auth = A.createAuth({ secret: "s", users: down });
  await assert.rejects(auth.signIn({ email: "a@example.com", password: "longenough" }, "v"), (e) => !e.shown && /accounts database/.test(e.message));
  assert.equal(auth.status().accountsReachable, false);
});

test("over HTTP: the ranking is closed until sign-in, and another site cannot sign anyone in", async () => {
  const { server } = require("../server.js");
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${server.address().port}`;
  const post = (what, body, headers = {}) =>
    fetch(`${at}/api/auth/${what}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  try {
    assert.equal((await fetch(`${at}/api/screen`)).status, 401);
    assert.equal((await fetch(`${at}/api/health`)).status, 200, "the host's health check needs no sign-in");
    assert.deepEqual(await (await fetch(`${at}/api/auth/session`)).json(), { required: true, user: null, googleClientId: null, mail: false });
    assert.equal((await fetch(`${at}/api/auth/signin`)).status, 405);
    assert.equal((await post("signup", { email: "x@example.com", password: "longenough" }, { Origin: "https://evil.example" })).status, 403);
    assert.equal((await fetch(`${at}/api/auth/signin`, { method: "POST", body: "email=x" })).status, 403, "a plain form post");
    assert.equal((await post("signup", { email: "x@example.com", password: "x".repeat(9000) })).status, 413);
    assert.equal((await post("google", { credential: "x" })).status, 404, "not set up here");

    const made = await post("signup", { email: "web@example.com", password: "longenough", name: "Web" }, { Origin: at });
    assert.equal(made.status, 200);
    assert.deepEqual(await made.json(), { user: { email: "web@example.com", name: "Web" } });
    const cookie = made.headers.get("set-cookie");
    assert.match(cookie, /^sr_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
    const mine = { Cookie: cookie.split(";")[0] };
    assert.deepEqual((await (await fetch(`${at}/api/auth/session`, { headers: mine })).json()).user, { email: "web@example.com", name: "Web" });
    assert.equal((await post("signin", { email: "web@example.com", password: "wrong-wrong" })).status, 401);
    assert.equal((await post("signin", { email: "web@example.com", password: "longenough" })).status, 200);
    const out = await post("signout", {}, mine);
    assert.match(out.headers.get("set-cookie"), /^sr_session=; .*Max-Age=0$/);
    // behind the host's proxy the cookie is for https only
    const viaProxy = await post("signin", { email: "web@example.com", password: "longenough" }, { "X-Forwarded-Proto": "https" });
    assert.match(viaProxy.headers.get("set-cookie"), /; Secure$/);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});

test("AUTH=off opens the app, for the copy that only a script talks to", () => {
  const files = require("../store.js");
  const off = A.fromEnv(files, { AUTH: "off" });
  assert.equal(off.required, false);
  assert.equal(A.fromEnv(files, {}).required, true);
  assert.equal(A.fromEnv(files, { CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_D1_DATABASE_ID: "d", CLOUDFLARE_API_TOKEN: "t" }).status().accounts, "cloudflare-d1");
  assert.equal(A.fromEnv(files, {}).status().accounts, "file");
});
