const test = require("node:test");
const assert = require("node:assert/strict");
const { readHistory, fetchHistory, isHoliday, compact } = require("../yahoo");

const at = (iso) => Date.parse(iso) / 1000;
const chart = (closes, quoteTime) => ({
  meta: { regularMarketPrice: 475.64, regularMarketTime: at(quoteTime) },
  timestamp: ["2026-12-18T14:30Z", "2026-12-21T14:30Z", "2026-12-22T14:30Z"].map(at),
  indicators: {
    quote: [{ close: closes, low: [500, 495, null], volume: [3, 2, 1] }],
    adjclose: [{ adjclose: closes }],
  },
});

test("a day that just closed takes its price from the quote while its bar is empty", () => {
  const h = readHistory("AMD", chart([512.84, 504.94, null], "2026-12-22T21:00:01Z"));
  assert.equal(h.dates.at(-1), "2026-12-22");
  assert.deepEqual([h.closes.at(-1), h.adj.at(-1), h.lows.at(-1)], [475.64, 475.64, 475.64]);
});

test("an empty bar is left out when the quote is from another day", () => {
  const h = readHistory("AMD", chart([512.84, 504.94, null], "2026-12-21T21:00:01Z"));
  assert.equal(h.dates.at(-1), "2026-12-21");
  assert.equal(h.hole, null);
  const mid = readHistory("AMD", chart([512.84, null, 475.64], "2026-12-22T21:00:01Z"));
  assert.deepEqual(mid.dates, ["2026-12-18", "2026-12-22"]);
});

test("a filled bar keeps its own close", () => {
  const h = readHistory("AMD", chart([512.84, 504.94, 476], "2026-12-22T21:00:01Z"));
  assert.equal(h.closes.at(-1), 476);
});

test("a day left out altogether is added from the quote", () => {
  const c = chart([512.84, 504.94, null], "2026-12-22T21:00:01Z");
  c.timestamp.pop();
  c.meta.regularMarketDayLow = 463;
  c.meta.regularMarketVolume = 9;
  const h = readHistory("AMD", c);
  assert.deepEqual([h.dates.at(-1), h.closes.at(-1), h.lows.at(-1), h.volumes.at(-1)], ["2026-12-22", 475.64, 463, 9]);
});

test("yesterday's missing close is looked up; a holiday is not", async () => {
  const day = (previousClose) => ({ meta: { regularMarketTime: at("2026-12-22T16:00Z"), chartPreviousClose: previousClose }, timestamp: [at("2026-12-22T14:30Z")] });
  const load = (one) => (url) =>
    Promise.resolve({ chart: { result: [url.includes("range=1d") ? one : chart([512.84, null, 475.64], "2026-12-22T16:00Z")] } });
  const filled = await fetchHistory("AMD", "10y", load(day(504.94)));
  assert.deepEqual(filled.dates, ["2026-12-18", "2026-12-21", "2026-12-22"]);
  assert.deepEqual([filled.closes[1], filled.hole], [504.94, null]);
  const noRow = chart([512.84, 475.64], "2026-12-22T16:00Z");
  noRow.timestamp.splice(1, 1);
  const loadNoRow = (one) => (url) => Promise.resolve({ chart: { result: [url.includes("range=1d") ? one : structuredClone(noRow)] } });
  const holiday = await fetchHistory("AMD", "10y", loadNoRow(day(512.9))); // rounded
  assert.deepEqual([holiday.dates.length, holiday.hole], [2, null]);
  const same = await fetchHistory("AMD", "10y", load(day(512.84)));
  assert.equal(same.dates.length, 3, "an empty row is a missing day even when the price did not change");
  const unknown = await fetchHistory("AMD", "10y", load(null));
  assert.deepEqual([unknown.dates.length, unknown.hole], [2, "2026-12-21"]);
});

test("the day's change in the quote fills yesterday without another request", () => {
  const c = chart([512.84, null, 475.64], "2026-12-22T16:00Z");
  c.meta.regularMarketChangePercent = -5.803;
  const h = readHistory("AMD", c);
  assert.deepEqual(h.dates, ["2026-12-18", "2026-12-21", "2026-12-22"]);
  assert.ok(Math.abs(h.closes[1] - 504.94) < 0.01);
  assert.deepEqual([h.volumes[1], h.hole, h.empty.length], [2, null, 0]);
});

test("a missing day next to a holiday is placed by its empty row, or left as a gap", () => {
  const c = chart([330, null, 340], "2026-12-28T16:00Z"); // 24 Dec empty, 25 Dec a holiday
  c.timestamp = ["2026-12-23T14:30Z", "2026-12-24T14:30Z", "2026-12-28T14:30Z"].map(at);
  c.meta.regularMarketPrice = 340;
  c.meta.regularMarketChangePercent = 1; // the close before was 336.63
  assert.deepEqual(readHistory("AMD", c).dates, ["2026-12-23", "2026-12-24", "2026-12-28"]);
  c.timestamp.splice(1, 1);
  c.indicators.quote[0].close.splice(1, 1);
  const gap = readHistory("AMD", c);
  assert.deepEqual([gap.dates.length, gap.hole], [2, "2026-12-24"]);
});

test("a dividend on the first day after a holiday does not invent a trading day", () => {
  const c = chart([78.5, 78], "2025-12-26T16:00Z");
  c.timestamp = ["2025-12-24T14:30Z", "2025-12-26T14:30Z"].map(at);
  c.meta.regularMarketPrice = 78;
  c.meta.regularMarketChangePercent = 0.193; // against 77.85: the close less the dividend
  const h = readHistory("QSR", c);
  assert.deepEqual([h.dates.length, h.hole], [2, null]);
  // an unscheduled closing: a gap at worst, never an invented day
  c.timestamp = ["2025-01-08T14:30Z", "2025-01-10T14:30Z"].map(at);
  c.meta.regularMarketTime = at("2025-01-10T16:00Z");
  assert.deepEqual(readHistory("QSR", c).dates, ["2025-01-08", "2025-01-10"]);
});

test("an empty daily change in the quote is not read as zero", () => {
  const c = chart([512.84, null, 475.64], "2026-12-22T16:00Z");
  c.meta.regularMarketChangePercent = null;
  assert.deepEqual([readHistory("AMD", c).dates.length, readHistory("AMD", c).hole], [2, "2026-12-21"]);
});

test("exchange holidays", () => {
  const all = (y) => {
    const out = [];
    for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y + 1, 0, 1); t += 864e5) {
      const d = new Date(t);
      if (d.getUTCDay() % 6 && isHoliday(d.toISOString().slice(0, 10))) out.push(d.toISOString().slice(5, 10));
    }
    return out.join(" ");
  };
  assert.equal(all(2026), "01-01 01-19 02-16 04-03 05-25 06-19 07-03 09-07 11-26 12-25");
  assert.equal(all(2027), "01-01 01-18 02-15 03-26 05-31 06-18 07-05 09-06 11-25 12-24");
  assert.equal(all(2022), "01-17 02-21 04-15 05-30 06-20 07-04 09-05 11-24 12-26");
});

test("stocks with the same days share one list of them, and a new day for one leaves the others alone", () => {
  const days = Array.from({ length: 400 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10));
  const stock = () => compact({ dates: [...days], closes: days.map(() => 10), adj: days.map(() => 9), lows: days.map(() => 8), volumes: days.map(() => 1) });
  const [a, b] = [stock(), stock()];
  assert.equal(a.dates, b.dates);
  const { mergeRecent } = require("../server.js");
  assert.equal(mergeRecent(a, { dates: [days.at(-1), "2025-02-05"], closes: [10, 11], lows: [8, 10], volumes: [1, 2], quote: {} }), "ok");
  assert.deepEqual([a.dates.length, a.closes.length, a.adj.length, a.lows.length, a.volumes.length], [401, 401, 401, 401, 401]);
  assert.equal(a.dates.at(-1), "2025-02-05");
  assert.equal(b.dates.length, 400);
  assert.equal(b.dates.at(-1), days.at(-1));
});
