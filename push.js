/**
 * Notifications on a phone or computer, by the Web Push standard — no
 * dependencies, no account with anyone and no key to paste.
 *
 * HOW IT WORKS
 *
 *   Someone presses "Turn on" in their browser. The browser asks its maker's
 *   push service (Google, Mozilla, Apple or Microsoft) for an address, and the
 *   page hands that to this server with two keys. A message is encrypted with
 *   them (RFC 8291), so the service that carries it cannot read it, and signed
 *   with the app's own key (RFC 8292), so that nobody else can use the address.
 *
 *   The app's key is worked out from the secret that signs the sessions: it is
 *   the same after a restart, and there is nothing to set up. Should that
 *   secret change, people have to turn notifications on again.
 *
 * AN ADDRESS COMES FROM A VISITOR
 *
 *   The server sends requests to it, so only the known push services are
 *   accepted, over https, and a redirect is not followed.
 *
 * Kept where the accounts are: the table `push`, one row a person with their
 * devices and what the daily alerts have told them (alerts.js), or push.json
 * in the data directory. A device its service no longer knows is dropped.
 */

const crypto = require("crypto");
const { d1Table, d1FromEnv } = require("./tables.js");

const FILE = "push.json";
const MAX_DEVICES = 6;
const MAX_TEXT = 2800; // bytes of a message: every service takes 4096 with the encryption around it
const KEEP_S = 12 * 60 * 60; // how long a service holds a message for a device that is off
const HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

/** An error whose message is meant for the person at the screen. */
const fail = (status, message) => Object.assign(new Error(message), { status, shown: true });
const b64 = (buf) => Buffer.from(buf).toString("base64url");
const bytes = (text) => Buffer.from(String(text || ""), "base64url");

// ---------- the standard ----------

/** The app's key pair, always the same for the same `seed`. */
function keysFrom(seed) {
  const pair = crypto.createECDH("prime256v1");
  pair.setPrivateKey(crypto.createHash("sha256").update(`push|${seed}`).digest());
  const pub = pair.getPublicKey();
  const jwk = { kty: "EC", crv: "P-256", x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)), d: b64(pair.getPrivateKey()) };
  return { publicKey: b64(pub), privateKey: crypto.createPrivateKey({ key: jwk, format: "jwk" }) };
}

/** What says that a message comes from this app; `contact` is a page where its maker can be reached. */
function authorization({ publicKey, privateKey }, endpoint, contact, now = Date.now()) {
  const part = (o) => b64(JSON.stringify(o));
  const text = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: contact })}`;
  return `vapid t=${text}.${b64(crypto.sign("sha256", Buffer.from(text), { key: privateKey, dsaEncoding: "ieee-p1363" }))}, k=${publicKey}`;
}

/** A message only that browser can read (RFC 8291). `salt` and `own`, a one-time key pair, are given only by the tests. */
function encrypt(text, { p256dh, auth }, { salt = crypto.randomBytes(16), own = null } = {}) {
  if (!own) {
    own = crypto.createECDH("prime256v1");
    own.generateKeys();
  }
  const theirs = bytes(p256dh);
  const mine = own.getPublicKey();
  const derive = (key, s, info, n) => Buffer.from(crypto.hkdfSync("sha256", key, s, info, n));
  const secret = derive(own.computeSecret(theirs), bytes(auth), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, mine]), 32);
  const cipher = crypto.createCipheriv("aes-128-gcm", derive(secret, salt, "Content-Encoding: aes128gcm\0", 16), derive(secret, salt, "Content-Encoding: nonce\0", 12));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  // the 2 after the text marks the last (and only) part
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

/** What a browser handed over, made safe to keep: { endpoint, p256dh, auth }. */
function cleanDevice(input) {
  const endpoint = String(input?.endpoint ?? "");
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw fail(400, "The request could not be read.");
  }
  if (endpoint.length > 1000 || url.protocol !== "https:" || url.port || url.username || url.password || !HOSTS.some((h) => h.test(url.hostname))) {
    throw fail(400, "Notifications from this browser's service are not supported.");
  }
  const device = { endpoint: url.href, p256dh: String(input.keys?.p256dh ?? ""), auth: String(input.keys?.auth ?? "") };
  try {
    if (bytes(device.auth).length !== 16) throw new Error("no key");
    encrypt("", device); // fails for a key that is not one
  } catch {
    throw fail(400, "The request could not be read.");
  }
  return device;
}

// ---------- where it is kept ----------
// a row: { userId, devices, lastDay, told }. Without devices nothing is sent, and
// what was told is kept, so that it is not told again when a device comes back.

const parse = (text, empty) => {
  try {
    return JSON.parse(text) ?? empty;
  } catch {
    return empty; // a damaged row
  }
};

/** push.json in the data directory. */
function filePush(files) {
  let all = null;
  const load = () => (all ||= new Map((files.readJson(FILE)?.rows || []).map((r) => [r.userId, r])));
  const save = () => files.writeJson(FILE, { rows: [...load().values()] });
  const edit = async (id, patch) => {
    if (load().has(id)) Object.assign(load().get(id), patch);
    save();
  };
  return {
    kind: "file",
    get: async (id) => (load().has(id) ? { ...load().get(id) } : null),
    list: async () => [...load().values()].filter((r) => r.devices.length).map((r) => ({ ...r })),
    silence: (id) => edit(id, { devices: [] }),
    async put(id, devices) {
      if (devices.length) load().set(id, { userId: id, lastDay: "", told: {}, ...load().get(id), devices });
      else load().delete(id);
      save();
    },
    async claim(id, day) {
      const r = load().get(id);
      if (!r || r.lastDay >= day) return false;
      await edit(id, { lastDay: day });
      return true;
    },
    release: async (id, day, before) => void (load().get(id)?.lastDay === day && (await edit(id, { lastDay: before }))),
    told: (id, told) => edit(id, { told }),
  };
}

const D1_TABLE = `CREATE TABLE IF NOT EXISTS push (
  user_id TEXT PRIMARY KEY,
  devices TEXT NOT NULL,
  last_day TEXT NOT NULL,
  told TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`;

/** A table in the accounts' Cloudflare D1 database. */
function d1Push(options, now = Date.now) {
  const query = d1Table(D1_TABLE, "notifications database", options);
  const row = (r) => r && { userId: r.user_id, devices: parse(r.devices, []), lastDay: r.last_day, told: parse(r.told, {}) };
  return {
    kind: "cloudflare-d1",
    get: async (id) => row((await query("SELECT * FROM push WHERE user_id = ? LIMIT 1", [id]))[0]) || null,
    list: async () => (await query("SELECT * FROM push WHERE devices <> '[]' ORDER BY user_id")).map(row),
    silence: async (id) => void (await query("UPDATE push SET devices = '[]' WHERE user_id = ?", [id])),
    async put(id, devices) {
      if (!devices.length) return void (await query("DELETE FROM push WHERE user_id = ?", [id]));
      await query(
        "INSERT INTO push (user_id, devices, last_day, told, updated_at) VALUES (?, ?, '', '{}', CAST(? AS INTEGER)) ON CONFLICT(user_id) DO UPDATE SET devices = excluded.devices, updated_at = excluded.updated_at",
        [id, JSON.stringify(devices), now()]
      );
    },
    claim: async (id, day) => (await query("UPDATE push SET last_day = ? WHERE user_id = ? AND last_day < ? RETURNING user_id", [day, id, day])).length > 0,
    release: async (id, day, before) => void (await query("UPDATE push SET last_day = ? WHERE user_id = ? AND last_day = ?", [before, id, day])),
    told: async (id, told) => void (await query("UPDATE push SET told = ? WHERE user_id = ?", [JSON.stringify(told), id])),
  };
}

const fromEnv = (files, env = process.env) => {
  const d1 = d1FromEnv(env);
  return d1 ? d1Push(d1) : filePush(files);
};

// ---------- sending ----------

/** As much of a text as fits, cut between two characters. */
function fit(text, most) {
  if (Buffer.byteLength(text) <= most) return text;
  let out = text.slice(0, most);
  while (Buffer.byteLength(out) > most - 3) out = out.slice(0, -1);
  return out + "…";
}

/**
 *   store     where the rows are;  seed()  what the app's key is made from
 *   contact   the app's address, for the push services
 */
function createPush({ store, seed, contact, fetchImpl = fetch, now = Date.now }) {
  let keys = null;
  const own = () => (keys ||= keysFrom(seed()));
  const state = { sentAt: null, error: null };

  /** One message to one device: "sent", "gone" when its service no longer knows it, or "failed". */
  async function one(device, message) {
    try {
      const res = await fetchImpl(device.endpoint, {
        method: "POST",
        redirect: "error",
        headers: { Authorization: authorization(own(), device.endpoint, contact, now()), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(KEEP_S), Urgency: "normal" },
        body: encrypt(JSON.stringify(message), device),
        signal: AbortSignal.timeout(10000),
      });
      await res.arrayBuffer?.().catch(() => {});
      if (res.ok) {
        state.sentAt = new Date(now()).toISOString();
        state.error = null;
        return "sent";
      }
      if (res.status === 404 || res.status === 410) return "gone";
      state.error = `${new URL(device.endpoint).hostname}: HTTP ${res.status}`;
    } catch {
      state.error = `${new URL(device.endpoint).hostname}: no answer`;
    }
    return "failed";
  }

  /** { title, body, tag? } to every device of a person, or to some (`row.devices`): { sent, failed, left }, `left` those whose service did not take it. */
  async function sendAll(userId, { title, body, tag }, row = null) {
    row ||= await store.get(userId);
    if (!row?.devices.length) return { sent: 0, failed: 0, left: [] };
    const message = { title: fit(title, 200), body: fit(body, MAX_TEXT), ...(tag && { tag }) };
    const got = await Promise.all(row.devices.map((d) => one(d, message)));
    if (got.includes("gone")) {
      const gone = new Set(row.devices.filter((_, i) => got[i] === "gone").map((d) => d.endpoint));
      // read again: a device may have been added meanwhile
      const latest = await store.get(userId);
      const stay = latest?.devices.filter((d) => !gone.has(d.endpoint));
      if (latest) await (stay.length ? store.put(userId, stay) : store.silence(userId));
    }
    const left = row.devices.filter((_, i) => got[i] === "failed");
    return { sent: got.filter((x) => x === "sent").length, failed: left.length, left };
  }
  /** The same; how many took it. */
  const send = async (userId, message) => (await sendAll(userId, message)).sent;
  /** The same, and again after a minute and after five to the devices whose service did not answer. */
  async function sendSurely(userId, message, waits = [60000, 300000]) {
    let { left } = await sendAll(userId, message);
    for (const ms of waits) {
      if (!left.length) return;
      await new Promise((r) => setTimeout(r, ms));
      const still = new Set(((await store.get(userId))?.devices || []).map((d) => d.endpoint)); // it may have been turned off meanwhile
      ({ left } = await sendAll(userId, message, { devices: left.filter((d) => still.has(d.endpoint)) }));
    }
  }

  async function add(userId, input) {
    const device = cleanDevice(input);
    // one browser is one person's: whoever used it before gets nothing here any more
    for (const row of await store.list()) {
      if (row.userId !== userId && row.devices.some((d) => d.endpoint === device.endpoint)) await store.put(row.userId, row.devices.filter((d) => d.endpoint !== device.endpoint));
    }
    const others = ((await store.get(userId))?.devices || []).filter((d) => d.endpoint !== device.endpoint);
    await store.put(userId, [...others, device].slice(-MAX_DEVICES)); // the oldest makes room
    return device;
  }
  async function drop(userId, endpoint) {
    const row = await store.get(userId);
    if (row) await store.put(userId, row.devices.filter((d) => d.endpoint !== endpoint));
  }
  return { publicKey: () => own().publicKey, send, sendAll, sendSurely, add, drop, one, status: () => ({ ...state }) };
}

module.exports = { createPush, fromEnv, filePush, d1Push, cleanDevice, encrypt, keysFrom, authorization, fit, MAX_DEVICES };
