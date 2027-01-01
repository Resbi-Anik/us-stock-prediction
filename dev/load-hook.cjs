/**
 * Loaded into the server by load-test.mjs, before anything else: full price
 * histories come from the saved answers, what Yahoo refuses to Render is
 * refused here too, and the memory in use is reported ten times a second. The
 * accounts' database is played here as well. It holds analyst ratings for every
 * stock (relay.js), as many as the live one gets; a reader with long lists; and
 * as many days of past rankings as LOAD_TEST_DAYS says, 520 being all that are
 * ever kept (track.js): the app must also fit when it has run for two years.
 */
const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");

const real = https.get;
const saved = (url) => {
  const m = /\/v8\/finance\/chart\/([^?]+)\?range=10y/.exec(url);
  const file = m && path.join(process.env.LOAD_TEST_ANSWERS, m[1] + ".json");
  return file && fs.existsSync(file) ? file : null;
};
function answer(status, body, done) {
  const req = new EventEmitter();
  req.destroy = () => {};
  setTimeout(() => {
    const res = Readable.from([body]);
    res.statusCode = status;
    res.headers = {};
    res.on("end", () => req.emit("close"));
    done(res);
  }, 20);
  return req;
}
https.get = (url, options, done) => {
  const file = saved(String(url));
  if (file) return answer(200, fs.readFileSync(file), done);
  if (/quoteSummary|getcrumb/.test(String(url))) return answer(401, Buffer.from("{}"), done);
  return real(url, options, done);
};

const symbols = () => fs.readdirSync(process.env.LOAD_TEST_ANSWERS).map((f) => decodeURIComponent(f.slice(0, -5))).filter((s) => s !== "SPY");
/** A reader with 50 stocks and 200 sales, bought long ago. */
function lists() {
  const some = symbols();
  return {
    list: JSON.stringify(some.slice(0, 50).map((symbol) => ({ symbol, day: "2021-03-01", price: null, shares: 3 }))),
    sold: JSON.stringify(some.slice(50, 250).map((symbol) => ({ symbol, day: "2020-06-01", price: 100, soldDay: "2024-06-03", soldPrice: 120, retPct: 20, avgPct: 15, shares: 2, cost: 200, gain: 40 }))),
  };
}
let tradingDays = null;
/** A page of past rankings, the latest first, as the database gives them. */
function pastDays(before) {
  const { RANKING_ID } = require(path.join(process.cwd(), "engine.js"));
  tradingDays ||= JSON.parse(fs.readFileSync(path.join(process.env.LOAD_TEST_ANSWERS, "SPY.json"), "utf8")).chart.result[0].timestamp.map((t) => new Date(t * 1000).toISOString().slice(0, 10)).slice(0, -1).slice(Number(process.env.LOAD_TEST_DAYS) ? -Number(process.env.LOAD_TEST_DAYS) : Infinity);
  const all = require(path.join(process.cwd(), "universe.js")).WATCHLIST; // the list of today, or the days would not count
  return tradingDays.filter((d) => d < before).reverse().slice(0, 100).map((day, k) => ({
    day, live: 1, model: RANKING_ID, keep_top: "30",
    picks: JSON.stringify(all.map((sym, i) => ({ sym, price: 123.45, verdict: "HOLD", c: 50.123, v: +(((i * 7919 + k * 104729) % 9973) / 99.73).toFixed(3) }))),
  }));
}

const realFetch = globalThis.fetch;
const action = { date: "2026-12-30", firm: "A Broker With A Long Name", action: "main", grade: "Overweight", pt: 123.45, prior: 120.5 };
const analyst = { recMean: 1.95, recKey: "buy", count: 30, targetMeanPrice: 123.45, targetLowPrice: 100.5, targetHighPrice: 150.25, targetUpsidePct: 12.3, revisionDelta: 1.5 };
globalThis.fetch = async (url, options) => {
  if (!String(url).startsWith("https://api.cloudflare.com/")) return realFetch(url, options);
  const { sql, params } = JSON.parse(options.body);
  let results = [];
  if (/FROM relay/.test(sql)) {
    const stocks = {};
    for (const f of fs.readdirSync(process.env.LOAD_TEST_ANSWERS)) {
      const { close } = JSON.parse(fs.readFileSync(path.join(process.env.LOAD_TEST_ANSWERS, f), "utf8")).chart.result[0].indicators.quote[0];
      stocks[decodeURIComponent(f.slice(0, -5))] = { price: close.findLast((v) => v), analyst, actions: [action, action, action, action], results: "2099-01-01" };
    }
    results = [{ body: JSON.stringify({ day: "2026-12-30", stocks }), saved_at: Date.now() }];
  }
  if (/^SELECT list, sold FROM holdings/.test(sql)) results = [lists()];
  if (/^SELECT day, live, picks/.test(sql)) results = pastDays(params[0]);
  return new Response(JSON.stringify({ success: true, result: [{ results }] }));
};

setInterval(() => {
  const m = process.memoryUsage();
  process.send?.({ rss: m.rss, heap: m.heapUsed });
}, 100).unref();
