const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const R = require("../relay.js");
const { d1Client } = require("../auth.js");

const NOW = Date.parse("2026-12-31T15:00:00Z");
const DAY = 86400000;
const analyst = { recMean: 2, count: 12, targetMeanPrice: 110, targetLowPrice: 90, targetHighPrice: 130, targetUpsidePct: 10 };
const actions = [{ date: "2026-12-20", firm: "Broker", action: "up", grade: "Buy", pt: 110, prior: 100 }];

/** D1's HTTPS API in front of a real SQLite database, with text parameters as there. */
function sqlite() {
  const db = new DatabaseSync(":memory:");
  const state = { down: false, asked: 0 };
  const fetchImpl = async (url, { body }) => {
    state.asked++;
    if (state.down) return { ok: false, status: 500, json: async () => null };
    const { sql, params } = JSON.parse(body);
    assert.ok(params.every((p) => typeof p === "string"));
    return { ok: true, status: 200, json: async () => ({ success: true, result: [{ results: db.prepare(sql).all(...params) }] }) };
  };
  return { state, run: d1Client({ accountId: "a", databaseId: "d", token: "t", fetchImpl }) };
}

test("a copy takes what the live host cannot read, and is refused when most ratings are missing", () => {
  const stocks = [
    { symbol: "A", price: 100, analyst, analystActions: actions, earningsDate: "2027-01-20", earningsEstimated: true, compositeScore: 9 },
    { symbol: "B", price: 50, analyst, analystActions: [], earningsDate: null },
    { symbol: "C", price: 50, analyst: null, analystActions: [], earningsDate: null },
  ];
  assert.deepEqual(R.copyOf({ asOf: "2026-12-30", stocks }), {
    day: "2026-12-30",
    stocks: { A: { price: 100, analyst, actions, results: "2027-01-20", estimated: true }, B: { price: 50, analyst } },
  });
  assert.throws(() => R.copyOf({ asOf: "2026-12-30", stocks: [stocks[0], stocks[2], stocks[2]] }), /only 1 of 3/);
  assert.throws(() => R.copyOf({}), /not sent/);
});

test("attached for showing only: nothing a stock is ranked by changes, nor what the host read itself", () => {
  const bare = (symbol, more) => ({ symbol, price: 100, analyst: null, analystActions: [], earningsInDays: null, earningsDate: null, rank: 1, compositeScore: 80, validatedPct: 81, externalScore: 50, tiltWeight: 0.1, tiltKnown: false, verdict: "BUY", ...more });
  const own = { ...analyst, count: 99 };
  const stocks = [bare("A"), bare("OWN", { analyst: own, analystActions: actions, earningsInDays: 3, earningsDate: "2027-01-03", earningsEstimated: false }), bare("SPLIT", { price: 25 }), bare("GUESS", { earningsInDays: 30, earningsDate: "2027-01-30", earningsEstimated: true }), bare("NONE")];
  const before = structuredClone(stocks);
  const c = { price: 105, analyst, actions, results: "2027-01-05" };
  const copy = { day: "2026-12-30", stocks: { A: c, OWN: c, SPLIT: c, GUESS: { price: 100, results: "2027-01-05" } } };
  assert.deepEqual(R.attach(stocks, copy, NOW), { ratings: 1, results: 3 });
  const shown = new Set(["analyst", "analystActions", "analystDay", "earningsDate", "earningsInDays", "earningsEstimated"]);
  stocks.forEach((s, i) => {
    for (const k of Object.keys(s)) if (!shown.has(k)) assert.deepEqual(s[k], before[i][k], `${s.symbol} ${k}`);
  });
  const [a, mine, split, guess, none] = stocks;
  assert.equal(a.analyst.targetUpsidePct, 10, "against the price now");
  assert.deepEqual([a.analystDay, a.earningsInDays, a.earningsEstimated], ["2026-12-30", 5, false]);
  assert.deepEqual(mine, before[1]);
  assert.equal(split.analyst, null, "a target from before a split");
  assert.deepEqual([guess.earningsDate, guess.earningsEstimated], ["2027-01-05", false], "Yahoo's date over an estimate");
  assert.deepEqual(none, before[4]);
  const past = [bare("A")];
  R.attach(past, copy, NOW + 9 * DAY);
  assert.equal(past[0].earningsInDays, null, "a date gone by");
  assert.deepEqual(R.attach([bare("A")], null), { ratings: 0, results: 0 });
});

test("sent by one computer, read by the other, asked for once an hour, dropped when old", async () => {
  const { state, run } = sqlite();
  let t = NOW;
  const [home, live] = [R.createRelay(run, () => t), R.createRelay(run, () => t)];
  await home.check();
  await live.look();
  assert.equal(live.current(), null, "nothing yet, and no trace of the check");
  await home.send({ day: "2026-12-30", stocks: { A: { price: 1 } } });
  await live.look();
  assert.equal(live.current(), null, "asked a moment ago");
  t += 61 * 60000;
  await live.look();
  assert.equal(live.current().day, "2026-12-30");
  // the database down: what is in hand stays, and it is asked again soon
  state.down = true;
  t += 61 * 60000;
  await live.look();
  assert.equal(live.current().day, "2026-12-30");
  assert.match(live.status().error, /HTTP 500/);
  state.down = false;
  await home.send({ day: "2026-12-31", stocks: {} });
  t += 6 * 60000;
  await Promise.all([live.look(), live.look()]);
  assert.deepEqual([live.current().day, live.status().error], ["2026-12-31", null]);
  t += 11 * DAY;
  assert.equal(live.current(), null, "the other computer has been off");
  assert.equal(R.fromEnv({}), null);
});
