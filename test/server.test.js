const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// the server keeps its files here: never in the real data directory
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "stock-radar-server-"));
process.env.DATA_DIR = DIR;
for (const k of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_D1_DATABASE_ID", "CLOUDFLARE_API_TOKEN"]) process.env[k] = "";
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const { scanDue, closeDue, wakeDue, server } = require("../server.js");

test("with nobody looking, it scans every half hour of the US trading day and at no other time", () => {
  const due = (iso, minutesAgo = 60) => scanDue(Date.parse(iso), Date.parse(iso) - minutesAgo * 60000);
  assert.equal(due("2026-12-30T15:00:00Z"), true); // 10:00 in New York
  assert.equal(due("2026-12-30T15:00:00Z", 29), false); // scanned just now
  assert.equal(scanDue(Date.parse("2026-12-30T15:00:00Z"), 0), true); // never
  assert.equal(due("2026-12-30T14:35:00Z"), false); // 09:35: the first prices are still coming in
  assert.equal(due("2026-12-30T21:10:00Z"), true); // 16:10
  assert.equal(due("2026-12-30T21:20:00Z"), false);
  assert.equal(due("2026-07-15T13:45:00Z"), true); // 09:45, in summer time
  assert.equal(due("2026-12-26T15:00:00Z"), false); // a Saturday
  assert.equal(due("2026-12-25T15:00:00Z"), false); // Christmas Day
});

test("a scan made during a session is followed by one after its close, for the emails", () => {
  const due = (iso, payload, minutesAgo = 31) => closeDue(payload, Date.parse(iso), Date.parse(iso) - minutesAgo * 60000);
  const live = { liveBar: true, asOf: "2026-12-30" };
  assert.equal(due("2026-12-30T21:10:00Z", live), false, "16:10 in New York");
  assert.equal(due("2026-12-30T21:20:00Z", live), true);
  assert.equal(due("2026-12-30T21:20:00Z", live, 10), false, "scanned a moment ago");
  assert.equal(due("2026-12-31T07:00:00Z", live), true, "the night after");
  const closed = (pricesAt) => ({ liveBar: false, asOf: "2026-12-30", pricesAt, generatedAt: "2026-12-30T21:20:00Z" });
  assert.equal(due("2026-12-30T21:25:00Z", closed("2026-12-30T21:17:00Z")), false, "has the close already");
  assert.equal(due("2026-12-31T15:00:00Z", closed("2026-12-31T07:00:00Z")), false, "made in the night after");
  // three minutes after the bell a few prices are not final: made again, once they are
  const hasty = closed("2026-12-30T21:03:00Z");
  assert.equal(due("2026-12-30T21:10:00Z", hasty, 7), false);
  assert.equal(due("2026-12-30T21:16:00Z", hasty, 13), true);
  assert.equal(due("2026-12-30T21:16:00Z", hasty, 2), false, "tried a moment ago, and failed");
  assert.equal(due("2026-07-01T20:16:00Z", { liveBar: false, asOf: "2026-07-01", pricesAt: "2026-07-01T20:05:00Z" }, 11), true, "in summer time");
  assert.equal(due("2026-12-30T21:20:00Z", null), false);
  // after a start: once the filings are in, however short ago the scan was
  const early = { liveBar: false, asOf: "2026-12-30", pricesAt: "2026-12-31T07:00:00Z", filings: { loading: true } };
  assert.equal(closeDue(early, 1000, 999, true), true);
  assert.equal(closeDue(early, 1000, 999, false), false);
});

test("it keeps itself awake over the whole US trading day, and sleeps for four hours", () => {
  const due = (iso, minutesAgo = 9) => wakeDue(Date.parse(iso), Date.parse(iso) - minutesAgo * 60000);
  assert.equal(due("2026-12-30T14:30:00Z"), true); // the US market opens, winter time
  assert.equal(due("2026-12-30T14:30:00Z", 8), false); // asked just now
  assert.equal(due("2026-12-30T21:50:00Z"), true); // after its close, when the day's alerts go out
  assert.equal(due("2026-12-30T22:00:00Z"), false);
  assert.equal(due("2026-12-30T01:59:00Z"), false);
  assert.equal(due("2026-12-30T02:00:00Z"), true);
});

test("no other site may show this one inside itself", async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    for (const url of ["/", "/api/health", "/no/such/page"]) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`);
      await res.arrayBuffer();
      assert.equal(res.headers.get("x-frame-options"), "DENY", url);
      assert.equal(res.headers.get("content-security-policy"), "frame-ancestors 'none'", url);
    }
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});
