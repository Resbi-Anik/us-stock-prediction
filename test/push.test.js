const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const P = require("../push.js");
const A = require("../alerts.js");
const sqlite = require("./sqlite.js");
const files = require("./files.js");

const shown = (status) => (e) => e.shown === true && e.status === status;

/** A browser: its keys, what the page would send, and how it reads a message (RFC 8291, the other way round). */
function browser(endpoint = "https://fcm.googleapis.com/fcm/send/" + crypto.randomBytes(6).toString("hex")) {
  const keys = crypto.createECDH("prime256v1");
  keys.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    input: { endpoint, keys: { p256dh: keys.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } },
    read(body) {
      const [salt, n] = [body.subarray(0, 16), body[20]];
      const theirs = body.subarray(21, 21 + n);
      const sealed = body.subarray(21 + n);
      const derive = (key, s, info, len) => Buffer.from(crypto.hkdfSync("sha256", key, s, info, len));
      const secret = derive(keys.computeSecret(theirs), auth, Buffer.concat([Buffer.from("WebPush: info\0"), keys.getPublicKey(), theirs]), 32);
      const d = crypto.createDecipheriv("aes-128-gcm", derive(secret, salt, "Content-Encoding: aes128gcm\0", 16), derive(secret, salt, "Content-Encoding: nonce\0", 12));
      d.setAuthTag(sealed.subarray(-16));
      const text = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
      assert.equal(text.at(-1), 2);
      return text.subarray(0, -1).toString();
    },
  };
}

test("a message is encrypted as in the worked example of the standard (RFC 8291)", () => {
  const own = crypto.createECDH("prime256v1");
  own.setPrivateKey(Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"));
  const got = P.encrypt(
    "When I grow up, I want to be a watermelon",
    { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
    { salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"), own }
  );
  assert.equal(
    got.toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
  );
});

test("the app's key is the same for the same secret, and signs what it sends", () => {
  const keys = P.keysFrom("a secret");
  assert.equal(P.keysFrom("a secret").publicKey, keys.publicKey);
  assert.notEqual(P.keysFrom("another").publicKey, keys.publicKey);
  const header = P.authorization(keys, "https://fcm.googleapis.com/fcm/send/abc", "https://example.com", 1_000_000);
  const [, t, k] = header.match(/^vapid t=(\S+), k=(\S+)$/);
  assert.equal(k, keys.publicKey);
  const [head, body, signature] = t.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(body, "base64url")), { aud: "https://fcm.googleapis.com", exp: 1000 + 43200, sub: "https://example.com" });
  const raw = Buffer.from(k, "base64url");
  const key = crypto.createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") } });
  assert.ok(crypto.verify("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
});

test("only addresses of the known push services are kept: the server sends requests to them", () => {
  const { input } = browser();
  for (const good of ["https://fcm.googleapis.com/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/x", "https://wns2-am3p.notify.windows.com/w/?token=x"]) {
    assert.equal(P.cleanDevice({ ...input, endpoint: good }).endpoint, good);
  }
  for (const bad of [
    "http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://fcm.googleapis.com.evil.example/x", "https://evil.example/fcm.googleapis.com",
    "https://user@fcm.googleapis.com/x", "https://fcm.googleapis.com@evil.example/", "https://localhost/x", "https://169.254.169.254/latest", "https://evilpush.apple.com/x", "https://xnotify.windows.com/", "not a url", "", null,
    "https://fcm.googleapis.com/" + "x".repeat(1000),
  ]) {
    assert.throws(() => P.cleanDevice({ ...input, endpoint: bad }), shown(400), String(bad));
  }
  for (const keys of [undefined, {}, { ...input.keys, auth: "c2hvcnQ" }, { ...input.keys, p256dh: input.keys.auth }]) assert.throws(() => P.cleanDevice({ ...input, keys }), shown(400));
  assert.throws(() => P.cleanDevice(null), shown(400));
});

test("a message reaches every device; one its service has forgotten is dropped, one that fails is kept", async () => {
  const [phone, laptop, old] = [browser(), browser("https://web.push.apple.com/a"), browser("https://updates.push.services.mozilla.com/b")];
  const status = new Map([[phone.input.endpoint, 201], [laptop.input.endpoint, 500], [old.input.endpoint, 410]]);
  const got = [];
  const store = P.filePush(files());
  const push = P.createPush({
    store, seed: () => "s", contact: "https://example.com",
    fetchImpl: async (url, o) => {
      assert.equal(o.redirect, "error");
      got.push([url, o]);
      return { ok: status.get(url) < 300, status: status.get(url) };
    },
  });
  for (const b of [phone, laptop, old, phone]) await push.add("ada", b.input);
  assert.equal((await store.get("ada")).devices.length, 3, "the same browser twice is one device");
  await push.add("bob", laptop.input);
  assert.equal((await store.get("ada")).devices.length, 2, "a browser someone else signs in on is theirs");
  await push.add("ada", laptop.input);
  assert.equal(await store.get("bob"), null);
  assert.equal(await push.send("ada", { title: "Hello", body: "é".repeat(5000), tag: "t" }), 1);
  const mine = got.find(([url]) => url === phone.input.endpoint)[1];
  assert.ok(mine.body.length <= 4096);
  const m = JSON.parse(phone.read(mine.body));
  assert.equal(m.title, "Hello");
  assert.match(m.body, /^é+…$/);
  assert.deepEqual((await store.get("ada")).devices.map((d) => d.endpoint), [phone.input.endpoint, laptop.input.endpoint]);
  assert.equal(push.status().error === null || /HTTP 500/.test(push.status().error), true);
  assert.equal(await push.send("nobody", { title: "x", body: "y" }), 0);
  await push.drop("ada", laptop.input.endpoint);
  await push.drop("ada", phone.input.endpoint);
  assert.equal(await store.get("ada"), null);
});

test("kept in a file or the database: a day is claimed once, and adding a device forgets nothing", async () => {
  const { db, options } = sqlite();
  const disk = files();
  for (const open of [() => P.filePush(disk), () => P.d1Push(options)]) {
    const [a, b] = [open(), open()];
    await a.put("ada", [{ endpoint: "1" }]);
    assert.deepEqual(await a.get("ada"), { userId: "ada", devices: [{ endpoint: "1" }], lastDay: "", told: {} });
    assert.equal(await a.claim("ada", "2026-12-30"), true);
    assert.equal(await a.claim("ada", "2026-12-30"), false);
    await a.told("ada", { "fell:KO": "2026-12-30" });
    await a.put("ada", [{ endpoint: "1" }, { endpoint: "2" }]);
    assert.deepEqual(await open().get("ada"), { userId: "ada", devices: [{ endpoint: "1" }, { endpoint: "2" }], lastDay: "2026-12-30", told: { "fell:KO": "2026-12-30" } });
    await b.put("bob", [{ endpoint: "3" }]);
    assert.equal((await open().list()).length, 2);
    // a new password: nothing reaches a device any more, and what was told is known when one comes back
    await b.silence("bob");
    assert.deepEqual((await open().list()).map((r) => r.userId), ["ada"]);
    await b.claim("bob", "2026-12-31");
    await b.put("bob", [{ endpoint: "4" }]);
    assert.deepEqual([(await open().get("bob")).lastDay, (await open().get("bob")).devices.length], ["2026-12-31", 1]);
    const c = open();
    await c.release("ada", "2026-12-30", "");
    assert.equal((await c.get("ada")).lastDay, "");
    await c.put("ada", []);
    await c.put("bob", []);
    assert.deepEqual(await open().list(), []);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM push").get().n, 0);
});

test("the daily alerts go out as one notification a person, and are told again when no device took them", async () => {
  const store = P.filePush(files());
  const phone = browser();
  let works = false;
  const seen = [];
  const push = P.createPush({ store, seed: () => "s", contact: "https://example.com", fetchImpl: async (_, o) => (seen.push(JSON.parse(phone.read(o.body))), { ok: works, status: works ? 201 : 500 }) });
  await push.add("ada", phone.input);
  const make = () =>
    A.createSender({
      store,
      async deliver(row, day, lines) {
        if (!(await push.send(row.userId, A.note(day, lines), row))) throw Object.assign(new Error("none"), { letter: true });
      },
    });
  const stocks = Array.from({ length: 6 }, (_, i) => ({ symbol: "S" + i, validatedPct: 90 - i, chg1d: -12, chg5d: -12 }));
  const about = async () => ({ held: [], followed: stocks.map((s) => s.symbol), stocks, before: null, rule: null });
  assert.equal(await make().run("2026-12-29", about), 0);
  assert.deepEqual((await store.get("ada")).told, {}, "not told, so it is said another day");
  works = true;
  const sender = make();
  assert.equal(await sender.run("2026-12-30", about), 1);
  assert.equal(await sender.run("2026-12-30", about), 0);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].title, "Stock Radar: 6 things about your stocks");
  assert.match(seen[1].body, /^S0 fell: -12\.0% in a day.*\n[\s\S]*And 2 more in the app\.$/);
});

test("when no device could be reached the day's news is tried again, but not for ever and not for the others", async () => {
  const store = P.filePush(files());
  const [phone, other] = [browser(), browser("https://web.push.apple.com/a")];
  let down = true;
  const got = [];
  const push = P.createPush({ store, seed: () => "s", contact: "https://example.com", fetchImpl: async (url) => {
    const ok = url === other.input.endpoint || !down;
    if (ok) got.push(url);
    return { ok, status: ok ? 201 : 503 };
  } });
  await push.add("ada", phone.input);
  await push.add("bob", other.input);
  let t = Date.UTC(2027, 0, 5, 22);
  const sender = A.createSender({ store, now: () => t, async deliver(row, day, lines) {
    const { sent, failed } = await push.sendAll(row.userId, A.note(day, lines), row);
    if (!sent) throw Object.assign(new Error("none"), failed ? { later: true } : { letter: true });
  } });
  const about = async () => ({ held: [], followed: ["KO"], stocks: [{ symbol: "KO", validatedPct: 9, chg1d: -12 }], before: null, rule: null });
  assert.equal(await sender.run("2027-01-05", about), 1, "bob");
  assert.equal(await sender.run("2027-01-05", about), 0, "not at once");
  t += 31 * 60000;
  down = false;
  assert.equal(await sender.run("2027-01-05", about), 1, "ada, and bob not again");
  assert.deepEqual(got, [other.input.endpoint, phone.input.endpoint]);
  t += 31 * 60000;
  assert.equal(await sender.run("2027-01-05", about), 0);

  down = true;
  let tries = 0;
  const count = A.createSender({ store, now: () => t, deliver: async (row) => { if (row.userId === "ada") tries++; throw Object.assign(new Error("none"), { later: true }); } });
  for (let i = 0; i < 20; i++, t += 31 * 60000) await count.run("2027-01-20", about);
  assert.equal(tries, 6);
});

test("a price alert its service did not take is sent again, only to that device, and not once it is turned off", async () => {
  const store = P.filePush(files());
  const [phone, laptop] = [browser(), browser("https://web.push.apple.com/a")];
  const got = [];
  let fails = 1;
  const push = P.createPush({ store, seed: () => "s", contact: "https://example.com", fetchImpl: async (url) => {
    got.push(url);
    const ok = url === laptop.input.endpoint || fails-- <= 0;
    return { ok, status: ok ? 201 : 503 };
  } });
  await push.add("ada", phone.input);
  await push.add("ada", laptop.input);
  await push.sendSurely("ada", { title: "x", body: "y" }, [1, 1]);
  assert.deepEqual(got.map((u) => u === phone.input.endpoint).filter(Boolean).length, 2);
  assert.equal(got.length, 3);
  got.length = 0;
  fails = 9;
  const going = push.sendSurely("ada", { title: "x", body: "y" }, [40]);
  await new Promise((r) => setTimeout(r, 10));
  await push.drop("ada", phone.input.endpoint);
  await going;
  assert.equal(got.length, 2);
});
