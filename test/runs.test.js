const test = require("node:test");
const assert = require("node:assert/strict");
const { createRuns, placeOf, TABLE } = require("../runs.js");
const { d1Table } = require("../tables.js");
const sqlite = require("./sqlite.js");

const AT = Date.parse("2027-01-01T00:00:00Z");
const MINUTE = 60000;

test("the next server knows how the ones before it ended", async () => {
  const { options } = sqlite();
  const clock = { at: AT };
  let peak = 300;
  const start = () => createRuns(d1Table(TABLE, "test", options), () => peak, () => clock.at);

  const first = start();
  await first.seen();
  assert.deepEqual(first.status(), []);
  clock.at += 5 * MINUTE;
  peak = 490;
  await first.seen(); // and then it is cut off

  clock.at += MINUTE;
  peak = 320;
  const second = start();
  await second.seen();
  assert.deepEqual(second.status(), [{ startedAt: "2027-01-01T00:00:00.000Z", seenAt: "2027-01-01T00:05:00.000Z", peakMb: 490, ended: null }]);

  // at a deploy the new one starts before the old one is asked to stop
  clock.at += MINUTE;
  const third = start();
  await third.seen();
  await second.seen("asked to stop");
  await second.seen(); // a sign of life that was on its way
  await third.seen();
  assert.deepEqual(third.status().map((r) => r.ended), ["asked to stop", null]);

  clock.at += 15 * 24 * 60 * MINUTE;
  const later = start();
  await later.seen();
  assert.deepEqual(later.status(), [], "old ones are forgotten");
});

test("an error is named by its place, never by its words", () => {
  assert.match(placeOf(new TypeError("ada@example.com is not a function")), /^TypeError at runs\.test\.js:\d+$/);
  assert.equal(placeOf("ada@example.com"), "something");
  assert.equal(placeOf(undefined), "something");
});

test("a database that does not answer stops nothing", async (t) => {
  t.mock.method(console, "error", () => {});
  const runs = createRuns(async () => { throw new Error("away"); }, () => 1);
  await runs.seen();
  await runs.seen("asked to stop");
  assert.deepEqual(runs.status(), []);
});
