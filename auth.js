/**
 * Sign-in — no dependencies.
 *
 * WHO CAN GET IN
 *
 *   Anyone may create an account, with an email address and a password or with
 *   a Google account. The ranking (/api/screen) is served only to someone who
 *   is signed in. AUTH=off turns the whole thing off, for a copy of the app
 *   that only a script talks to (the daily recording job).
 *
 * WHERE THE ACCOUNTS LIVE
 *
 *   In a Cloudflare D1 database when CLOUDFLARE_ACCOUNT_ID,
 *   CLOUDFLARE_D1_DATABASE_ID and CLOUDFLARE_API_TOKEN are set: the server
 *   reaches it over Cloudflare's HTTPS API, so the accounts outlive a restart
 *   on a host whose own disk does not. Otherwise in users.json in the data
 *   directory, which is right for a computer of your own and nowhere else.
 *
 * HOW IT IS KEPT SAFE
 *
 *   - A password is never stored: only an scrypt hash of it, with its own salt.
 *   - Being signed in is a cookie the browser cannot read from scripts, signed
 *     with SESSION_SECRET. It holds who you are and until when; nothing is
 *     kept on the server, so restarts do not sign anyone out.
 *   - A Google sign-in arrives as a token signed by Google. Its signature is
 *     checked against Google's published keys, and it must have been issued
 *     for this app (GOOGLE_CLIENT_ID) to a confirmed address.
 *   - Nobody confirms the address of a password account when it is made. So when the owner of an address later signs in with Google, the
 *     account becomes theirs and the unconfirmed password is removed: someone
 *     who registered another person's address first gains nothing.
 *   - Wrong passwords are counted per address, and requests per visitor.
 *   - A forgotten password is replaced with a code sent to the address (only
 *     where email is set up, mail.js). The code is worked out from the secret,
 *     the password's hash and the time: nothing is stored, it runs out after
 *     15 to 30 minutes, and it is worthless once the password has changed.
 *     A new password ends the sessions begun before it (current, below).
 *   - An account is removed only with its password, or its address typed out
 *     when it has none. Nothing on the server ends the sessions still open on
 *     other devices, so what is kept for a person is refused to them once the
 *     account is gone (current, below), and they are not extended.
 */

const crypto = require("crypto");

const COOKIE = "sr_session";
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const RENEW_BELOW_MS = SESSION_MS / 2; // a session in use is extended before it runs out
// 16 MB for a moment per hash: the host stops the app above 512 MB
const SCRYPT = { N: 16384, r: 8, p: 5 };
const KEY_BYTES = 32;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;
const BODY_LIMIT = 8192; // a Google token is about 1,200 characters
const WINDOW_MS = 15 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MAX_WRONG_PER_EMAIL = 8; // wrong passwords for one address in 15 minutes
const MAX_TRIES_PER_VISITOR = 40; // sign-in attempts from one visitor in 15 minutes
const MAX_SIGNUPS_PER_VISITOR = 10; // an hour
const MAX_SIGNUPS = 60; // an hour, from everyone together
const CODE_MS = 15 * 60 * 1000; // a code is good for this long at least, and twice as long at most
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32, without those that look alike
const CODE_LENGTH = 8;
const MAX_WRONG_CODES = 8; // for one account in 15 minutes
const MAX_CODES_PER_EMAIL = 3; // sent, an hour
const MAX_CODES_PER_VISITOR = 6; // an hour
const MAX_CODES = 80; // a day, to everyone together: the mail service has a daily limit
const MAX_WAITING_HASHES = 20;
const USERS_FILE = "users.json";
const SECRET_FILE = "session-secret.json";
const GOOGLE_KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const GOOGLE_KEYS_AGAIN_MS = 60 * 1000; // an unknown key id is looked up at most this often

const WRONG_CODE = "That code is wrong or too old. Check it, or ask for a new one.";
const WRONG = "Wrong email or password. If you signed up with Google, use the Google button.";
const GOOGLE_FAILED = "Google sign-in did not work. Try again.";

/** An error whose message is meant for the person at the screen. */
const fail = (status, message) => Object.assign(new Error(message), { status, shown: true });

// ---------- passwords ----------

/** At most one hash at a time: each takes memory, and a crowd of them must not stop the app. */
function oneAtATime(maxWaiting) {
  let last = Promise.resolve();
  let waiting = 0;
  return (job) => {
    if (waiting >= maxWaiting) return Promise.reject(fail(503, "Busy just now. Try again in a moment."));
    waiting++;
    const run = last.then(job, job).finally(() => waiting--);
    last = run.catch(() => {});
    return run;
  };
}
const queued = oneAtATime(MAX_WAITING_HASHES);

const scrypt = (password, salt, { N, r, p }) =>
  new Promise((resolve, reject) => {
    crypto.scrypt(password.normalize("NFKC"), salt, KEY_BYTES, { N, r, p, maxmem: 256 * N * r }, (err, key) => (err ? reject(err) : resolve(key)));
  });

/** "scrypt$N$r$p$salt$key": the settings travel with the hash, so they can be raised later. */
function hashPassword(password) {
  return queued(async () => {
    const salt = crypto.randomBytes(16);
    const key = await scrypt(password, salt, SCRYPT);
    return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64url"), key.toString("base64url")].join("$");
  });
}

function verifyPassword(password, stored) {
  const [kind, N, r, p, salt, key] = String(stored || "").split("$");
  if (kind !== "scrypt" || !key) return Promise.resolve(false);
  const want = Buffer.from(key, "base64url");
  if (want.length !== KEY_BYTES) return Promise.resolve(false);
  return queued(async () => {
    const got = await scrypt(password, Buffer.from(salt, "base64url"), { N: +N, r: +r, p: +p }).catch(() => null);
    return !!got && crypto.timingSafeEqual(got, want);
  });
}

// ---------- what a visitor typed ----------

function cleanEmail(v) {
  const email = String(v ?? "").trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}
const cleanName = (v) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || null;

// ---------- counting attempts ----------

function counter(max, windowMs, now) {
  const seen = new Map(); // key -> { n, until }
  const get = (key) => {
    const e = seen.get(key);
    if (e && e.until > now()) return e;
    seen.delete(key);
    return null;
  };
  return {
    full: (key) => (get(key)?.n || 0) >= max,
    add(key) {
      if (seen.size > 5000) for (const k of [...seen.keys()]) get(k); // forget those that ran out
      if (seen.size > 20000) seen.clear();
      const e = get(key) || { n: 0, until: now() + windowMs };
      e.n++;
      seen.set(key, e);
    },
    clear: (key) => seen.delete(key),
  };
}

// ---------- where accounts are kept ----------
// A user: { id, email, name, hash (password, or null), sub (Google's id for the person, or null), createdAt,
//   sessionsFrom (sessions begun before it no longer count, or null) }

/** users.json in the data directory. */
function fileUsers(files) {
  let users = null;
  const all = () => (users ||= files.readJson(USERS_FILE)?.users || []);
  const save = () => files.writeJson(USERS_FILE, { users: all() });
  return {
    kind: "file",
    byEmail: async (email) => all().find((u) => u.email === email) || null,
    bySub: async (sub) => all().find((u) => u.sub === sub) || null,
    byId: async (id) => all().find((u) => u.id === id) || null,
    /** False when the address is already taken. */
    async insert(user) {
      if (all().some((u) => u.email === user.email)) return false;
      all().push({ ...user });
      save();
      return true;
    },
    async update(id, patch) {
      const u = all().find((x) => x.id === id);
      if (u) Object.assign(u, patch);
      save();
    },
    async remove(id) {
      users = all().filter((x) => x.id !== id);
      save();
    },
  };
}

const D1_TABLE = `CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  sessions_from INTEGER
)`;
// a table made before a new password ended the older sessions has no column for it
const D1_HAS_FROM = "SELECT sessions_from FROM users LIMIT 1";
const D1_ADD_FROM = "ALTER TABLE users ADD COLUMN sessions_from INTEGER";

/**
 * A Cloudflare D1 database, over Cloudflare's HTTPS API: gives back a function
 * that sends one statement and answers with its rows. `what` names the
 * database in error messages.
 */
function d1Client({ accountId, databaseId, token, fetchImpl = fetch, what = "accounts database" }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`;
  return async (sql, params = []) => {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      // the API takes text only: an empty text stands for "nothing" (see NULLIF below)
      body: JSON.stringify({ sql, params: params.map((p) => (p == null ? "" : String(p))) }),
      signal: AbortSignal.timeout(10000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.success) {
      const why = body?.errors?.[0]?.message || `HTTP ${res.status}`;
      throw Object.assign(new Error(`${what}: ${why}`), { taken: /UNIQUE constraint/i.test(why) });
    }
    return body.result?.[0]?.results || [];
  };
}

/** The accounts in a Cloudflare D1 database. The table is made on first use. */
function d1Users(options) {
  const run = d1Client(options);
  let table = null;
  const ready = () =>
    (table ||= run(D1_TABLE)
      .then(() => run(D1_HAS_FROM).catch((e) => {
        // only for a column that is not there: an outage must not be answered with a change to the table
        if (!/no such column/i.test(e.message)) throw e;
        return run(D1_ADD_FROM);
      }))
      .catch((e) => {
        table = null; // ask again next time
        throw e;
      }));
  const query = async (sql, params) => {
    await ready();
    return run(sql, params);
  };
  const user = (r) => r && { id: r.id, email: r.email, name: r.name || null, hash: r.password_hash || null, sub: r.google_sub || null, createdAt: r.created_at, ...(r.sessions_from && { sessionsFrom: r.sessions_from }) };
  const COLUMN = { name: "name", hash: "password_hash", sub: "google_sub", sessionsFrom: "sessions_from" };
  return {
    kind: "cloudflare-d1",
    byEmail: async (email) => user((await query("SELECT * FROM users WHERE email = ? LIMIT 1", [email]))[0]) || null,
    bySub: async (sub) => user((await query("SELECT * FROM users WHERE google_sub = ? LIMIT 1", [sub]))[0]) || null,
    byId: async (id) => user((await query("SELECT * FROM users WHERE id = ? LIMIT 1", [id]))[0]) || null,
    remove: async (id) => void (await query("DELETE FROM users WHERE id = ?", [id])),
    async insert(u) {
      try {
        await query(
          "INSERT INTO users (id, email, name, password_hash, google_sub, created_at) VALUES (?, ?, NULLIF(?, ''), NULLIF(?, ''), NULLIF(?, ''), CAST(? AS INTEGER))",
          [u.id, u.email, u.name, u.hash, u.sub, u.createdAt]
        );
        return true;
      } catch (e) {
        if (e.taken) return false;
        throw e;
      }
    },
    async update(id, patch) {
      const keys = Object.keys(patch).filter((k) => COLUMN[k]);
      if (!keys.length) return;
      await query(`UPDATE users SET ${keys.map((k) => `${COLUMN[k]} = NULLIF(?, '')`).join(", ")} WHERE id = ?`, [...keys.map((k) => patch[k]), id]);
    },
  };
}

// ---------- Google ----------

/** Returns a function that checks a Google sign-in token and gives back who it names. */
function googleVerifier({ clientId, fetchImpl = fetch, now = Date.now }) {
  let keys = null;
  let keysUntil = 0;
  let askedAt = 0;
  const load = async () => {
    askedAt = now();
    const res = await fetchImpl(GOOGLE_KEYS_URL, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Google keys: HTTP ${res.status}`);
    const body = await res.json();
    const age = /max-age=(\d+)/.exec(res.headers?.get?.("cache-control") || "");
    keys = new Map(body.keys.map((k) => [k.kid, k]));
    keysUntil = now() + Math.min(age ? +age[1] : 3600, 86400) * 1000;
  };
  const part = (text) => JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
  return async (token) => {
    const parts = String(token || "").split(".");
    let header, claims;
    try {
      if (parts.length !== 3) throw new Error("not a token");
      header = part(parts[0]);
      claims = part(parts[1]);
    } catch {
      throw fail(401, GOOGLE_FAILED);
    }
    if (header.alg !== "RS256" || typeof header.kid !== "string") throw fail(401, GOOGLE_FAILED);
    if (!keys || now() >= keysUntil) await load();
    // Google changes its keys now and then: one more look, but not for every stranger's token
    if (!keys.has(header.kid) && now() - askedAt > GOOGLE_KEYS_AGAIN_MS) await load();
    const jwk = keys.get(header.kid);
    let signed = false;
    try {
      signed = !!jwk && crypto.verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(parts[2], "base64url"));
    } catch {
      signed = false;
    }
    const confirmed = claims.email_verified === true || claims.email_verified === "true";
    const email = cleanEmail(claims.email);
    if (!signed || claims.aud !== clientId || !GOOGLE_ISSUERS.has(claims.iss) || !(claims.exp * 1000 > now()) || !claims.sub || !confirmed || !email) {
      throw fail(401, GOOGLE_FAILED);
    }
    return { sub: String(claims.sub), email, name: cleanName(claims.name) };
  };
}

// ---------- the whole thing ----------

function createAuth({ required = true, secret, users, googleClientId = null, mail = null, fetchImpl = fetch, now = Date.now }) {
  const wrong = counter(MAX_WRONG_PER_EMAIL, WINDOW_MS, now);
  const tries = counter(MAX_TRIES_PER_VISITOR, WINDOW_MS, now);
  const signups = counter(MAX_SIGNUPS_PER_VISITOR, HOUR_MS, now);
  const allSignups = counter(MAX_SIGNUPS, HOUR_MS, now);
  const wrongCodes = counter(MAX_WRONG_CODES, WINDOW_MS, now);
  const codesTo = counter(MAX_CODES_PER_EMAIL, HOUR_MS, now);
  const codesFor = counter(MAX_CODES_PER_VISITOR, HOUR_MS, now);
  const allCodes = counter(MAX_CODES, 24 * HOUR_MS, now);
  const verifyGoogle = googleClientId ? googleVerifier({ clientId: googleClientId, fetchImpl, now }) : null;
  let usersOk = null; // whether the last request to the accounts answered
  let nobody = null; // a hash no password matches, so an unknown address takes as long as a known one

  // any request to the accounts can fail when they live elsewhere: remember, for /api/health
  const kept = async (work) => {
    try {
      const out = await work;
      usersOk = true;
      return out;
    } catch (e) {
      usersOk = false;
      throw e;
    }
  };

  // --- the cookie ---
  const key = () => (typeof secret === "function" ? secret() : secret);
  const mac = (text) => crypto.createHmac("sha256", key()).update(text).digest("base64url");
  function seal(user) {
    const body = Buffer.from(JSON.stringify({ u: user.id, e: user.email, n: user.name || null, x: now() + SESSION_MS })).toString("base64url");
    return `${body}.${mac(body)}`;
  }
  function open(token) {
    const [body, sig] = String(token || "").split(".");
    if (!body || !sig) return null;
    const want = Buffer.from(mac(body));
    const got = Buffer.from(sig);
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
    try {
      const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      return p.x > now() && p.u && p.e ? p : null;
    } catch {
      return null;
    }
  }
  function cookieOf(req) {
    for (const piece of (req.headers.cookie || "").split(";")) {
      const i = piece.indexOf("=");
      if (i > 0 && piece.slice(0, i).trim() === COOKIE) return piece.slice(i + 1).trim();
    }
    return null;
  }
  const secure = (req) => req.headers["x-forwarded-proto"] === "https" || !!req.socket?.encrypted;
  const setCookie = (req, value, maxAge) =>
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure(req) ? "; Secure" : ""}`;
  const signedIn = (req, user) => ({ "Set-Cookie": setCookie(req, seal(user), Math.round(SESSION_MS / 1000)) });
  /** The header that ends the session of this browser. */
  const forget = (req) => ({ "Set-Cookie": setCookie(req, "", 0) });
  const shown = (u) => u && { email: u.email, name: u.name || null };

  /** Who is signed in on this request: { id, email, name }, or null. */
  function userOf(req) {
    const p = open(cookieOf(req));
    return p ? { id: p.u, email: p.e, name: p.n, until: p.x } : null;
  }

  // --- the three ways in ---
  function newPassword(v) {
    const password = typeof v === "string" ? v : "";
    if (password.length < PASSWORD_MIN) throw fail(400, `Use a password of at least ${PASSWORD_MIN} characters.`);
    if (password.length > PASSWORD_MAX) throw fail(400, `Use a password of at most ${PASSWORD_MAX} characters.`);
    return password;
  }
  async function signUp(input, visitor) {
    const email = cleanEmail(input.email);
    if (!email) throw fail(400, "Enter a valid email address.");
    const password = newPassword(input.password);
    if (signups.full(visitor) || allSignups.full("all")) throw fail(429, "Too many new accounts just now. Try again later.");
    const taken = (u) => fail(409, u?.hash === null && u.sub ? "This address already signs in with Google. Use the Google button." : "An account with this email already exists. Sign in instead.");
    const existing = await kept(users.byEmail(email));
    if (existing) throw taken(existing);
    signups.add(visitor);
    allSignups.add("all");
    const user = { id: crypto.randomUUID(), email, name: cleanName(input.name), hash: await hashPassword(password), sub: null, createdAt: now() };
    if (!(await kept(users.insert(user)))) throw taken(null); // someone took the address meanwhile
    return user;
  }

  async function signIn(input, visitor) {
    const email = cleanEmail(input.email);
    const password = typeof input.password === "string" ? input.password : "";
    if (!email || !password) throw fail(400, "Enter your email and password.");
    if (tries.full(visitor) || wrong.full(email)) throw fail(429, "Too many attempts. Try again in a few minutes.");
    tries.add(visitor);
    const user = await kept(users.byEmail(email));
    nobody ||= await hashPassword(crypto.randomBytes(24).toString("base64url"));
    const ok = password.length <= PASSWORD_MAX && (await verifyPassword(password, user?.hash || nobody));
    if (!user?.hash || !ok) {
      wrong.add(email);
      throw fail(401, WRONG);
    }
    wrong.clear(email);
    return user;
  }

  async function signInWithGoogle(input, visitor) {
    if (!verifyGoogle) throw fail(404, "Google sign-in is not set up.");
    if (tries.full(visitor)) throw fail(429, "Too many attempts. Try again in a few minutes.");
    tries.add(visitor);
    const who = await verifyGoogle(input.credential);
    const known = (await kept(users.bySub(who.sub))) || (await kept(users.byEmail(who.email)));
    if (!known) {
      if (allSignups.full("all")) throw fail(429, "Too many new accounts just now. Try again later.");
      allSignups.add("all");
      const user = { id: crypto.randomUUID(), email: who.email, name: who.name, hash: null, sub: who.sub, createdAt: now() };
      if (await kept(users.insert(user))) return user;
      const other = await kept(users.byEmail(who.email)); // made by a second click a moment ago
      if (other?.sub === who.sub) return other;
      throw fail(409, GOOGLE_FAILED);
    }
    if (known.sub === who.sub) return known;
    if (known.sub) throw fail(409, "This address belongs to a different Google account.");
    // a password account whose address was never confirmed: Google has now confirmed whose it is
    await kept(endDevices(known.id));
    const patch = { sub: who.sub, hash: null, name: known.name || who.name, sessionsFrom: now() };
    await kept(users.update(known.id, patch));
    return { ...known, ...patch };
  }

  // --- codes sent by email ---
  // "|" is in no session's text, so neither can stand in for the other
  const codeAt = (what, id, about, slot) =>
    [...crypto.createHmac("sha256", key()).update(["code", what, id, about, slot].join("|")).digest().subarray(0, CODE_LENGTH)].map((b) => CODE_LETTERS[b % 32]).join("");
  const slotNow = () => Math.floor(now() / CODE_MS);
  /** Sends a code for `what` to the address of an account; `about` makes the code worthless once that has changed. */
  const sendCode = (what, user, about, { subject, before }) => {
    const code = codeAt(what, user.id, about, slotNow());
    return mail.send({
      to: user.email,
      subject,
      text: `${before}\n\n${code.slice(0, 4)}-${code.slice(4)}\n\nIt works for the next 15 minutes. If you did not ask for it, ignore this email: nothing changes without the code.`,
    });
  };
  /** `who` is what wrong ones are counted by: an address, where there may be no account to it. */
  function checkCode(what, user, about, typed, who = user.id) {
    if (wrongCodes.full(who)) throw fail(429, "Too many attempts. Try again in a few minutes.");
    const got = Buffer.from(String(typed ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""));
    const ok = !!user && [0, 1].some((back) => {
      const want = Buffer.from(codeAt(what, user.id, about, slotNow() - back));
      return got.length === want.length && crypto.timingSafeEqual(got, want);
    });
    if (ok) return wrongCodes.clear(who);
    wrongCodes.add(who);
    throw fail(400, WRONG_CODE);
  }
  /** Counts a code about to be sent, or says no. The same for an address without an account. */
  function countCode(email, visitor) {
    if (!mail?.on) throw fail(404, "Email is not set up.");
    if (codesTo.full(email) || codesFor.full(visitor) || allCodes.full("all")) throw fail(429, "Too many codes were asked for. Try again later.");
    codesTo.add(email);
    codesFor.add(visitor);
    allCodes.add("all");
  }

  /** Someone forgot their password. The answer never tells whether the address has an account. */
  async function forgot(input, visitor) {
    const email = cleanEmail(input.email);
    if (!email) throw fail(400, "Enter a valid email address.");
    countCode(email, visitor);
    const user = await kept(users.byEmail(email));
    if (!user) return;
    const work = user.hash
      ? sendCode("reset", user, user.hash, { subject: "Your Stock Radar code", before: "To choose a new password for Stock Radar, type this code:" })
      : mail.send({ to: email, subject: "Signing in to Stock Radar", text: "Someone asked for a new password for this address. Your account has none: it signs in with Google. Use the Google button on the sign-in page." });
    // not waited for: that would tell apart the addresses with an account
    work.catch((e) => console.error("code not sent:", e.message));
  }

  /** { email, code, password }: the new password, and signed in with it. */
  async function resetPassword(input) {
    const email = cleanEmail(input.email);
    if (!email) throw fail(400, "Enter a valid email address.");
    const password = newPassword(input.password);
    const user = await kept(users.byEmail(email));
    checkCode("reset", user?.hash ? user : null, user?.hash, input.code, email);
    await kept(endDevices(user.id));
    const patch = { hash: await hashPassword(password), sessionsFrom: now() };
    await kept(users.update(user.id, patch));
    wrong.clear(email);
    return { ...user, ...patch };
  }

  // --- the way out for good ---
  // What goes on reaching a device without a session: ended before the sessions are, so
  // that a failure leaves both and the person tries again. Set by the server.
  let endDevices = async () => {};
  let clearLists = async () => {}; // what else is kept about a person: set by the server (beforeRemoval)

  /**
   * The account of a session (userOf), or null when it was removed or has got a new
   * password since the session began. Fails when the accounts cannot be asked: that is not a no.
   */
  async function current(session) {
    const user = await kept(users.byId(session.id));
    return user && session.until - SESSION_MS >= (user.sessionsFrom || 0) ? user : null;
  }

  /** Removes the account and everything kept with it, after { password }, or { email } for one without a password. */
  async function removeAccount(session, input) {
    const user = await current(session);
    if (!user) throw fail(401, "Sign in again.");
    if (user.hash) {
      if (wrong.full(user.email)) throw fail(429, "Too many attempts. Try again in a few minutes.");
      const password = typeof input.password === "string" ? input.password : "";
      if (!password) throw fail(400, "Enter your password.");
      if (password.length > PASSWORD_MAX || !(await verifyPassword(password, user.hash))) {
        wrong.add(user.email);
        throw fail(403, "Wrong password.");
      }
    } else if (cleanEmail(input.email) !== user.email) {
      throw fail(400, "Type the email address of this account.");
    }
    // the lists first: if this stops halfway the account is still there to try again
    await clearLists(session.id);
    await kept(users.remove(user.id));
  }

  // --- HTTP ---
  function readJson(req, limit = BODY_LIMIT) {
    return new Promise((resolve, reject) => {
      if (+req.headers["content-length"] > limit) return reject(fail(413, "That is too much to send."));
      const chunks = [];
      let size = 0;
      req.on("data", (c) => {
        size += c.length;
        if (size <= limit) chunks.push(c);
      });
      req.on("error", reject);
      req.on("end", () => {
        if (size > limit) return reject(fail(413, "That is too much to send."));
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
          resolve(body);
        } catch {
          reject(fail(400, "The request could not be read."));
        }
      });
    });
  }

  /** A page of another site must not be able to sign a visitor in or out. */
  function sameSite(req) {
    const origin = req.headers.origin;
    if (!origin) return true; // not sent by a browser's cross-site request
    try {
      const from = new URL(origin).host;
      // behind a host's proxy the name the visitor used may arrive in the second header
      return from === req.headers.host || from === req.headers["x-forwarded-host"];
    } catch {
      return false;
    }
  }

  /** Whether a request that changes something came from the app's own page: only that sends JSON from this site. */
  const sentByApp = (req) => sameSite(req) && /^application\/json\b/i.test(req.headers["content-type"] || "");

  // the first address is whatever the visitor's side claims; good enough to slow down the careless
  const visitorOf = (req) => String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket?.remoteAddress || "?";

  /**
   * Answers /api/auth/*. send(status, object, headers) writes the answer.
   *   GET  session   who is signed in, and what the sign-in page needs
   *   POST signup    { email, password, name? }
   *   POST signin    { email, password }
   *   POST google    { credential }  (the token Google's button hands over)
   *   POST signout
   *   POST forgot    { email }: sends a code, where email is set up
   *   POST reset     { email, code, password }
   *   GET  account   { email, password: whether it has one }
   *   POST remove    { password } or { email }: deletes the account
   */
  async function handle(req, pathname, send) {
    const what = pathname.slice("/api/auth/".length);
    if (what === "session" && req.method !== "POST") {
      const user = required ? userOf(req) : null;
      // a session in use is extended, so only someone away for a month signs in again
      let renew;
      if (user && user.until - now() < RENEW_BELOW_MS) {
        // unless its account was removed; when that cannot be asked, it is looked at next time
        const there = await current(user).catch(() => undefined);
        if (there === null) return send(200, { required, user: null, googleClientId, mail: !!mail?.on }, forget(req));
        if (there) renew = signedIn(req, there);
      }
      return send(200, { required, user: shown(user), googleClientId: required ? googleClientId : null, mail: required && !!mail?.on }, renew);
    }
    if (required && what === "account" && req.method === "GET") {
      const session = userOf(req);
      try {
        const user = session && (await current(session));
        return user ? send(200, { email: user.email, password: !!user.hash }) : send(401, { error: "Sign in again." });
      } catch (e) {
        console.error("account not read:", e.message);
        return send(503, { error: "Accounts cannot be reached just now. Try again in a minute." });
      }
    }
    if (!required || !["signup", "signin", "google", "signout", "remove", "forgot", "reset"].includes(what)) return send(404, { error: "not found" });
    if (req.method !== "POST") return send(405, { error: "use POST" }, { Allow: "POST" });
    if (!sentByApp(req)) return send(403, { error: "This request was not sent by the app." });
    try {
      if (what === "signout") return send(200, { user: null }, forget(req));
      const input = await readJson(req);
      const visitor = visitorOf(req);
      if (what === "remove") {
        const session = userOf(req);
        if (!session) return send(401, { error: "Sign in again." });
        await removeAccount(session, input);
        return send(200, { user: null }, forget(req));
      }
      if (what === "forgot") {
        await forgot(input, visitor);
        return send(200, { user: null });
      }
      const user = what === "reset" ? await resetPassword(input) : what === "signup" ? await signUp(input, visitor) : what === "signin" ? await signIn(input, visitor) : await signInWithGoogle(input, visitor);
      return send(200, { user: shown(user) }, signedIn(req, user));
    } catch (e) {
      if (e.shown) return send(e.status, { error: e.message });
      console.error("sign-in failed:", e.message);
      return send(503, { error: "Accounts cannot be reached just now. Try again in a minute." });
    }
  }

  return {
    required,
    userOf,
    handle,
    // for the app's other requests that change something (holdings.js)
    sentByApp,
    readJson,
    signUp,
    signIn,
    signInWithGoogle,
    seal,
    current,
    forget,
    visitorOf,
    // for confirming an address, and for links that work without signing in (server.js)
    countCode,
    sendCode,
    checkCode,
    sign: (text) => mac(`link|${text}`),
    forgot,
    resetPassword,
    removeAccount,
    /** `work(userId)` deletes what else is kept about a person, before their account is. */
    beforeRemoval: (work) => (clearLists = work),
    whenSessionsEnd: (work) => (endDevices = work),
    /** For /api/health: nothing here is secret. */
    status: () => ({ required, accounts: users.kind, accountsReachable: usersOk, google: !!googleClientId }),
  };
}

/** The app's own setup, from its settings. `files` is store.js. */
function fromEnv(files, env = process.env, mail = require("./mail.js").fromEnv(env)) {
  const required = !/^(off|0|false|no)$/i.test(env.AUTH || "");
  const inCloudflare = env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_D1_DATABASE_ID && env.CLOUDFLARE_API_TOKEN;
  const users = inCloudflare
    ? d1Users({ accountId: env.CLOUDFLARE_ACCOUNT_ID, databaseId: env.CLOUDFLARE_D1_DATABASE_ID, token: env.CLOUDFLARE_API_TOKEN })
    : fileUsers(files);
  // without SESSION_SECRET: one made here and kept in the data directory, so a
  // restart signs nobody out (where that directory is wiped, everyone signs in again)
  let made = null;
  const secret = () => {
    if (env.SESSION_SECRET) return env.SESSION_SECRET;
    if (!made) {
      made = files.readJson(SECRET_FILE)?.secret;
      if (!made) {
        made = crypto.randomBytes(32).toString("base64url");
        files.writeJson(SECRET_FILE, { secret: made });
      }
    }
    return made;
  };
  return createAuth({ required, secret, users, googleClientId: env.GOOGLE_CLIENT_ID || null, mail });
}

module.exports = { createAuth, fromEnv, fileUsers, d1Users, d1Client, googleVerifier, hashPassword, verifyPassword, cleanEmail, COOKIE, SESSION_MS };
