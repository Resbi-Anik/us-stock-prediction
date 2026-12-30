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

const { scanDue } = require("../server.js");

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
