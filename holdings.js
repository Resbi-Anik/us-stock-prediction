/**
 * What a signed-in person holds — no dependencies.
 *
 * WHAT IT IS FOR
 *
 *   The tested routine is: look about once a month, keep a pick while it still
 *   ranks high, replace the ones that no longer do. The page can only say
 *   which is which to someone whose purchases it knows. So a person can mark a
 *   stock as bought, with the day and (if they like) the price, and the page
 *   then shows where each one ranks today and what it has done since, beside
 *   what the average stock did over the same days.
 *
 * WHAT IS KEPT
 *
 *   Per account, a short list of { symbol, day, price }. Nothing else: no
 *   amounts, no number of shares, no broker.
 *
 * WHEN TO LOOK AGAIN
 *
 *   The model gives no day to sell a stock on. What was tested is a look once
 *   a month: so each holding gets the day that is a month of trading days
 *   after it was bought (review, below), and the page says then whether it
 *   still ranks high enough to keep.
 *
 * WHERE IT IS KEPT
 *
 *   Where the accounts are (auth.js): in the Cloudflare D1 database when its
 *   three settings are there (a table `holdings`, one row a person), otherwise
 *   in holdings.json in the data directory.
 */

const { d1Client } = require("./auth.js");

const FILE = "holdings.json";
const MAX_HOLDINGS = 60;
const FIRST_DAY = "2000-01-01";
const MAX_PRICE = 1e7;
const DAY_MS = 86400000;
const PRICE_FAR = 0.3; // a price paid this far from the day's close is pointed out

/** An error whose message is meant for the person at the screen. */
const fail = (status, message) => Object.assign(new Error(message), { status, shown: true });

const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;

/**
 * What a visitor sent, made safe to keep: [{ symbol, day, price }], one entry a
 * stock (the last one sent counts). A price left out stays null: the stock is
 * then measured from that day's close.
 */
function clean(input, now = Date.now()) {
  if (!Array.isArray(input)) throw fail(400, "The request could not be read.");
  if (input.length > MAX_HOLDINGS) throw fail(400, `At most ${MAX_HOLDINGS} stocks can be kept.`);
  // a day that has begun anywhere on Earth is not "the future" to the person who is there
  const last = new Date(now + DAY_MS).toISOString().slice(0, 10);
  const out = new Map();
  for (const h of input) {
    const symbol = String(h?.symbol ?? "").trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) throw fail(400, "That is not a stock symbol.");
    if (!isDay(h.day) || h.day < FIRST_DAY || h.day > last) throw fail(400, "Enter the day you bought it: not in the future, and not before 2000.");
    let price = null;
    if (h.price != null && h.price !== "") {
      price = Number(h.price);
      if (!(price > 0 && price < MAX_PRICE)) throw fail(400, "Enter the price you paid for one share, or leave it empty.");
      price = +price.toFixed(4);
    }
    out.set(symbol, { symbol, day: h.day, price });
  }
  return [...out.values()];
}

/** A stored list read back: anything that is not a holding is left out. */
const whole = (list) => (Array.isArray(list) ? list.filter((h) => h && typeof h.symbol === "string" && isDay(h.day)) : []);

// ---------- where it is kept ----------

/** holdings.json in the data directory. */
function fileHoldings(files) {
  let all = null;
  const load = () => (all ||= new Map(Object.entries(files.readJson(FILE)?.byUser || {})));
  return {
    kind: "file",
    get: async (userId) => whole(load().get(userId)),
    async put(userId, list) {
      if (list.length) load().set(userId, list);
      else load().delete(userId);
      files.writeJson(FILE, { byUser: Object.fromEntries(load()) });
    },
  };
}

const D1_TABLE = `CREATE TABLE IF NOT EXISTS holdings (
  user_id TEXT PRIMARY KEY,
  list TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`;

/** A table in the accounts' Cloudflare D1 database, made on first use. `options` as for d1Client in auth.js. */
function d1Holdings(options, now = Date.now) {
  const run = d1Client({ what: "holdings database", ...options });
  let table = null;
  const ready = () =>
    (table ||= run(D1_TABLE).catch((e) => {
      table = null; // ask again next time
      throw e;
    }));
  const query = async (sql, params) => {
    await ready();
    return run(sql, params);
  };
  return {
    kind: "cloudflare-d1",
    async get(userId) {
      const row = (await query("SELECT list FROM holdings WHERE user_id = ? LIMIT 1", [userId]))[0];
      try {
        return whole(JSON.parse(row?.list || "[]"));
      } catch {
        return []; // a damaged row
      }
    },
    async put(userId, list) {
      if (!list.length) return void (await query("DELETE FROM holdings WHERE user_id = ?", [userId]));
      await query(
        "INSERT INTO holdings (user_id, list, updated_at) VALUES (?, ?, CAST(? AS INTEGER)) ON CONFLICT(user_id) DO UPDATE SET list = excluded.list, updated_at = excluded.updated_at",
        [userId, JSON.stringify(list), now()]
      );
    },
  };
}

/** The app's own setup, from its settings: beside the accounts. `files` is store.js. */
function fromEnv(files, env = process.env) {
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_D1_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN: token } = env;
  return accountId && databaseId && token ? d1Holdings({ accountId, databaseId, token }) : fileHoldings(files);
}

// ---------- when to look again ----------

const dayAfter = (day) => new Date(Date.parse(day + "T12:00:00Z") + DAY_MS).toISOString().slice(0, 10);

/** The place of the first of these days, oldest first, that is not before `day`: their number when all are. */
function firstFrom(dates, day) {
  let lo = 0;
  let hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] < day) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * When to look at a purchase again. The tested routine looks once a month, so:
 * every `horizon` trading days, counted from the day it was bought.
 *
 *   calendar   every trading day so far, oldest first
 *   isHoliday  (day) -> whether the market is shut on that weekday: for the days still to come
 *
 * Returns
 *   start      the trading day the month is counted from: the day bought, or the next one
 *   held       trading days held so far
 *   reviewDay  the next day to look, always still to come: on the day a month
 *              is up (held is then a multiple of the horizon) it is a month on
 */
function review(day, calendar, horizon, isHoliday) {
  const trades = (d) => new Date(d + "T12:00:00Z").getUTCDay() % 6 !== 0 && !isHoliday(d);
  const last = calendar.at(-1);
  let start = day;
  let held = 0;
  if (day > last) {
    // bought after the last day with prices: counted from the first trading day from then
    while (!trades(start)) start = dayAfter(start);
  } else {
    const i = firstFrom(calendar, day);
    start = calendar[i];
    held = calendar.length - 1 - i;
  }
  // trading days still to go, from the later of the last day with prices and the day bought
  let left = horizon - (held % horizon);
  let reviewDay = day > last ? start : last;
  while (left > 0) {
    reviewDay = dayAfter(reviewDay);
    if (trades(reviewDay)) left--;
  }
  return { start, held, reviewDay };
}

// ---------- what they have done ----------

/**
 * Each holding with what it has done since it was bought, and what the
 * average stock did over the same days, both with dividends, in percent.
 *
 *   seriesOf(symbol)  the stock's price history { dates, closes, adj, splits }, or null
 *   stocks            the histories of every stock that can be ranked: the average is theirs
 *
 * A holding is measured from the price paid when one was given, else from the
 * close of the day it was bought (the next trading day's when that day had
 * none). A price paid before a share split is put on today's share basis, like
 * the history is. Both figures stay blank for a stock without usable prices,
 * or bought before its history begins. `priceFar` marks a price paid that is
 * far from that day's close, which is more often a typing slip than a bargain.
 *
 *   when   { calendar, horizon, isHoliday } as for review, above: each holding
 *          then also says how long it has been held and when to look at it again
 */
function describe(list, seriesOf, stocks, when = null) {
  // the bar a purchase that day is measured from: -1 when the history does not reach back to it
  // (bought after the last close: measured from it)
  const barOf = (s, day) => (s.dates[0] <= day ? Math.min(firstFrom(s.dates, day), s.dates.length - 1) : -1);
  const looked = (h) => {
    if (!when?.calendar?.length) return h;
    const { held, reviewDay } = review(h.day, when.calendar, when.horizon, when.isHoliday);
    return { ...h, held, reviewDay };
  };
  const pct = (v) => (Number.isFinite(v) ? +(v * 100).toFixed(2) : null);
  const averages = new Map();
  const averageSince = (day) => {
    if (!averages.has(day)) {
      let sum = 0;
      let n = 0;
      for (const s of stocks) {
        const i = barOf(s, day);
        if (i < 0) continue;
        sum += s.adj.at(-1) / s.adj[i] - 1;
        n++;
      }
      // too few stocks reach back that far for their average to be "the average stock"
      averages.set(day, n > 0 && n >= stocks.length * 0.8 ? pct(sum / n) : null);
    }
    return averages.get(day);
  };
  return list.map(looked).map((h) => {
    const s = seriesOf(h.symbol);
    const i = s ? barOf(s, h.day) : -1;
    if (i < 0) return { ...h, retPct: null, avgPct: null };
    let paid = 1; // the day's close over the price paid, on the same share basis
    if (h.price) {
      let shares = 1;
      for (const x of s.splits || []) if (x.date > s.dates[i] && x.ratio > 0) shares *= x.ratio;
      paid = (s.closes[i] * shares) / h.price;
    }
    const out = { ...h, retPct: pct((s.adj.at(-1) / s.adj[i]) * paid - 1), avgPct: averageSince(h.day) };
    // no stock here trades that far from its close: more likely a slip of the keyboard
    if (Math.abs(paid - 1) > PRICE_FAR) out.priceFar = true;
    return out;
  });
}

module.exports = { clean, describe, review, dayAfter, fileHoldings, d1Holdings, fromEnv, MAX_HOLDINGS };
