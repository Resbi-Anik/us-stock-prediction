const test = require("node:test");
const assert = require("node:assert/strict");
const { createLastScan, TABLE } = require("../last-scan.js");
const { d1Table } = require("../tables.js");
const sqlite = require("./sqlite.js");

const DAY = 86400000;
const AT = Date.parse("2026-12-31T18:00:00Z");
const scan = (over = {}) => ({
  asOf: "2026-12-31", liveBar: true, freshInfo: { loading: false }, filings: { loading: false },
  stocks: [
    { symbol: "AAA", price: 12.5, earningsDate: "2027-01-02", earningsInDays: 2 },
    { symbol: "BBB", price: 7, earningsInDays: null },
  ],
  ...over,
});
/** A server that starts at `at` with the same database. */
const start = (options, clock) => createLastScan(d1Table(TABLE, "test", options), () => clock.at);

test("after a restart the last ranking is there, with the days to results counted from now", async () => {
  const { options } = sqlite();
  const clock = { at: AT };
  const first = start(options, clock);
  await first.restore();
  assert.equal(first.current(), null, "nothing yet");
  assert.equal(await first.save(scan()), true);

  clock.at += DAY;
  const second = start(options, clock);
  await second.restore();
  assert.deepEqual(second.current().stocks.map((s) => [s.symbol, s.price, s.earningsInDays]), [["AAA", 12.5, 1], ["BBB", 7, null]]);
  second.forget();
  assert.equal(second.current(), null);

  clock.at += 2 * DAY; // the results have been
  const third = start(options, clock);
  await third.restore();
  assert.equal(third.current().stocks[0].earningsInDays, null);

  clock.at += 3 * DAY; // too old to be shown at all
  const last = start(options, clock);
  await last.restore();
  assert.equal(last.current(), null);
});

test("only a complete ranking is kept, every half hour at most, but always the first after the close", async () => {
  const clock = { at: AT };
  const s = start(sqlite().options, clock);
  assert.equal(await s.save(scan({ freshInfo: { loading: true } })), false);
  assert.equal(await s.save(scan({ filings: { loading: true } })), false);
  assert.equal(await s.save(scan({ filings: { enabled: true, covered: 1 } })), false, "most filings are still to come");
  assert.equal(await s.save(scan()), true);
  clock.at += 5 * 60000;
  assert.equal(await s.save(scan()), false);
  assert.equal(await s.save(scan({ liveBar: false })), true);
  clock.at += 31 * 60000;
  assert.equal(await s.save(scan({ liveBar: false })), true);
});

test("a ranking another version made, or a database that does not answer, is as if there were none", async () => {
  const { db, options } = sqlite();
  const clock = { at: AT };
  await start(options, clock).save(scan());
  db.prepare("UPDATE last_scan SET made_by = 'other'").run();
  const s = start(options, clock);
  await s.restore();
  assert.equal(s.current(), null);

  const down = createLastScan(async () => { throw new Error("no answer"); }, () => AT);
  await down.restore();
  assert.equal(down.current(), null);
  assert.equal(await down.save(scan()), false);
  assert.equal(down.status().error, "no answer");
});
