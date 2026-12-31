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
 *   Per account, two short lists. What is held: { symbol, day, price, shares },
 *   the last two only when they were given. What was sold: the same with
 *   { soldDay, soldPrice } and what the sale came to, worked out once, on the
 *   day it is recorded (trade, below): the stock may later leave the app's
 *   list, and its history with it. No broker, and nothing about the person.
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
 *   three settings are there (a table `holdings`, one row a person, the sales in
 *   its column `sold`), otherwise
 *   in holdings.json in the data directory.
 */

const crypto = require("crypto");
const { d1Client } = require("./auth.js");

const FILE = "holdings.json";
const MAX_HOLDINGS = 60;
const MAX_SOLD = 500;
const MAX_SHARES = 1e9;
const BODY_LIMIT = 200 * 1024; // both lists, full
const FIRST_DAY = "2000-01-01";
const MAX_PRICE = 1e7;
const DAY_MS = 86400000;
const PRICE_FAR = 0.3; // a price paid this far from the day's close is pointed out

/** An error whose message is meant for the person at the screen. */
const fail = (status, message) => Object.assign(new Error(message), { status, shown: true });

const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/;
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;

const NOT_READ = "The request could not be read.";
// a day that has begun anywhere on Earth is not "the future" to the person who is there
const latestDay = (now) => new Date(now + DAY_MS).toISOString().slice(0, 10);

/** A number that may be left out: null then, and an error with `message` when it is not one above 0. */
function amount(v, most, digits, message) {
  if (v == null || v === "") return null;
  const n = +Number(v).toFixed(digits);
  if (!(n > 0 && n < most)) throw fail(400, message);
  return n;
}
const sharesOf = (v) => amount(v, MAX_SHARES, 6, "Enter how many shares, or leave it empty.");

/**
 * What a visitor sent, made safe to keep: [{ symbol, day, price, shares }], one
 * entry a stock (the last one sent counts). A price left out stays null: the
 * stock is then measured from that day's close. `shares` is there only when it
 * is known. A request that does not mention shares at all comes from a page
 * opened before the app asked for them: the number in `stored` is kept.
 */
function clean(input, now = Date.now(), stored = []) {
  if (!Array.isArray(input)) throw fail(400, NOT_READ);
  if (input.length > MAX_HOLDINGS) throw fail(400, `At most ${MAX_HOLDINGS} stocks can be kept.`);
  const last = latestDay(now);
  const out = new Map();
  for (const h of input) {
    const symbol = String(h?.symbol ?? "").trim().toUpperCase();
    if (!SYMBOL.test(symbol)) throw fail(400, "That is not a stock symbol.");
    if (!isDay(h.day) || h.day < FIRST_DAY || h.day > last) throw fail(400, "Enter the day you bought it: not in the future, and not before 2000.");
    const price = amount(h.price, MAX_PRICE, 4, "Enter the price you paid for one share, or leave it empty.");
    const shares = h.shares === undefined ? stored.find((x) => x.symbol === symbol && x.day === h.day)?.shares : sharesOf(h.shares);
    out.set(symbol, { symbol, day: h.day, price, ...(shares && { shares }) });
  }
  return [...out.values()];
}

/** The sales a visitor sent back (to undo a change, or without one of them), made safe to keep. */
function cleanSold(input, now = Date.now()) {
  if (!Array.isArray(input)) throw fail(400, NOT_READ);
  if (input.length > MAX_SOLD) throw fail(400, `At most ${MAX_SOLD} sales can be kept.`);
  const last = latestDay(now);
  const figure = (v) => (typeof v === "number" && Math.abs(v) < 1e15 ? v : null);
  return input.map((x) => {
    const symbol = String(x?.symbol ?? "");
    if (!SYMBOL.test(symbol) || !isDay(x.day) || !isDay(x.soldDay) || x.day < FIRST_DAY || x.soldDay < x.day || x.soldDay > last) throw fail(400, NOT_READ);
    const out = { symbol, day: x.day, price: amount(x.price, MAX_PRICE, 4, NOT_READ), soldDay: x.soldDay, soldPrice: amount(x.soldPrice, MAX_PRICE, 4, NOT_READ), retPct: figure(x.retPct), avgPct: figure(x.avgPct) };
    const shares = amount(x.shares, MAX_SHARES, 6, NOT_READ);
    return shares ? { ...out, shares, cost: figure(x.cost), gain: figure(x.gain) } : out;
  });
}

/** A stored list read back: anything that is not a holding is left out. */
const whole = (list) => (Array.isArray(list) ? list.filter((h) => h && typeof h.symbol === "string" && isDay(h.day)) : []);

// ---------- where it is kept ----------

// each keeps, per person, { holdings, sold }: get gives both, put replaces both

/** holdings.json in the data directory. */
function fileHoldings(files) {
  let all = null;
  const load = () => {
    if (!all) {
      const d = files.readJson(FILE);
      all = { byUser: new Map(Object.entries(d?.byUser || {})), soldByUser: new Map(Object.entries(d?.soldByUser || {})) };
    }
    return all;
  };
  return {
    kind: "file",
    get: async (userId) => ({ holdings: whole(load().byUser.get(userId)), sold: whole(load().soldByUser.get(userId)) }),
    async put(userId, { holdings, sold }) {
      const { byUser, soldByUser } = load();
      for (const [map, list] of [[byUser, holdings], [soldByUser, sold]]) {
        if (list.length) map.set(userId, list);
        else map.delete(userId);
      }
      files.writeJson(FILE, { byUser: Object.fromEntries(byUser), ...(soldByUser.size && { soldByUser: Object.fromEntries(soldByUser) }) });
    },
  };
}

const D1_TABLE = `CREATE TABLE IF NOT EXISTS holdings (
  user_id TEXT PRIMARY KEY,
  list TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  sold TEXT
)`;
// a table made before sales were kept has no column for them
const D1_HAS_SOLD = "SELECT sold FROM holdings LIMIT 1";
const D1_ADD_SOLD = "ALTER TABLE holdings ADD COLUMN sold TEXT";

/** A table in the accounts' Cloudflare D1 database, made on first use. `options` as for d1Client in auth.js. */
function d1Holdings(options, now = Date.now) {
  const run = d1Client({ what: "holdings database", ...options });
  let table = null;
  const ready = () =>
    (table ||= run(D1_TABLE)
      .then(() => run(D1_HAS_SOLD).catch((e) => {
        // only for a column that is not there: an outage must not be answered with a change to the table
        if (!/no such column/i.test(e.message)) throw e;
        return run(D1_ADD_SOLD);
      }))
      .catch((e) => {
        table = null; // ask again next time
        throw e;
      }));
  const query = async (sql, params) => {
    await ready();
    return run(sql, params);
  };
  const read = (text) => {
    try {
      return whole(JSON.parse(text || "[]"));
    } catch {
      return []; // a damaged row
    }
  };
  return {
    kind: "cloudflare-d1",
    async get(userId) {
      const row = (await query("SELECT list, sold FROM holdings WHERE user_id = ? LIMIT 1", [userId]))[0];
      return { holdings: read(row?.list), sold: read(row?.sold) };
    },
    async put(userId, { holdings, sold }) {
      if (!holdings.length && !sold.length) return void (await query("DELETE FROM holdings WHERE user_id = ?", [userId]));
      await query(
        "INSERT INTO holdings (user_id, list, updated_at, sold) VALUES (?, ?, CAST(? AS INTEGER), ?) ON CONFLICT(user_id) DO UPDATE SET list = excluded.list, updated_at = excluded.updated_at, sold = excluded.sold",
        [userId, JSON.stringify(holdings), now(), JSON.stringify(sold)]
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

const pct = (v) => (Number.isFinite(v) ? +(v * 100).toFixed(2) : null);
const cents = (v) => +v.toFixed(2);

/**
 * The bar a trade that day is measured at: -1 when the history does not reach
 * back to it. A day without trading counts as the next one with it, and a day
 * after the last close as the last.
 */
const barOf = (s, day) => (s.dates[0] <= day ? Math.min(firstFrom(s.dates, day), s.dates.length - 1) : -1);

/** What one share of bar i has become since, through splits: the history is on today's share basis. */
function splitsSince(s, i) {
  let ratio = 1;
  for (const x of s.splits || []) if (x.date > s.dates[i] && x.ratio > 0) ratio *= x.ratio;
  return ratio;
}

// a spin-off and a reverse split on one day are listed as one odd number: what the shares did
const SPLIT_WITH_SPIN_OFF = { "HON 2026-06-29": 1 / 2, "DD 2019-06-03": 1 / 3, "HLT 2017-01-04": 1 / 3 };

/** What a listed split did to the number of shares. */
function sharesRatio(symbol, { date, ratio: r }) {
  const known = SPLIT_WITH_SPIN_OFF[`${symbol} ${date}`];
  if (known) return known;
  const whole = (x) => Math.abs(x - Math.round(x)) < 0.002 && Math.round(x) >= 1;
  // 2:1, 3:2, 5:4, 1:8; and below 1 there are fewer shares in any case: a spin-off alone is above it
  return r < 1 || whole(r) || whole(r * 2) || whole(r * 4) ? r : 1;
}

/**
 * How many shares one of bar i has become since. A spin-off is listed as an odd
 * split (1.241) because it lowers the price: it counts in a return, as a dividend
 * does, but nobody has more shares for it.
 */
function sharesSince(s, i) {
  let ratio = 1;
  for (const x of s.splits || []) if (x.date > s.dates[i] && x.ratio > 0) ratio *= sharesRatio(s.symbol, x);
  return ratio;
}

/** What the average of these stocks did from one day to another (to the latest price without one), dividends included, in percent. */
function averageOver(stocks, from, to = null) {
  let sum = 0;
  let n = 0;
  for (const s of stocks) {
    const i = barOf(s, from);
    if (i < 0) continue;
    sum += s.adj[to ? barOf(s, to) : s.adj.length - 1] / s.adj[i] - 1;
    n++;
  }
  // too few stocks reach back that far for their average to be "the average stock"
  return n > 0 && n >= stocks.length * 0.8 ? pct(sum / n) : null;
}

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
 * With a number of shares also, in dollars: `cost`, what they were bought for;
 * `value`, what they are worth now; and `gain`, the return above times the cost
 * (dividends counted as put back in, so it can be more than value less cost).
 * `sharesNow` is the number after any split since.
 *
 *   when   { calendar, horizon, isHoliday } as for review, above: each holding
 *          then also says how long it has been held and when to look at it again
 */
function describe(list, seriesOf, stocks, when = null) {
  const looked = (h) => {
    if (!when?.calendar?.length) return h;
    const { held, reviewDay } = review(h.day, when.calendar, when.horizon, when.isHoliday);
    return { ...h, held, reviewDay };
  };
  const averages = new Map();
  const averageSince = (day) => {
    if (!averages.has(day)) averages.set(day, averageOver(stocks, day));
    return averages.get(day);
  };
  return list.map(looked).map((h) => {
    const s = seriesOf(h.symbol);
    const i = s ? barOf(s, h.day) : -1;
    if (i < 0) return { ...h, retPct: null, avgPct: null };
    const splits = splitsSince(s, i);
    const close = s.closes[i] * splits; // that day's, as it was quoted then
    const paid = h.price ? close / h.price : 1; // the day's close over the price paid
    const ret = (s.adj.at(-1) / s.adj[i]) * paid - 1;
    const out = { ...h, retPct: pct(ret), avgPct: averageSince(h.day) };
    if (h.shares) {
      const cost = h.shares * (h.price || close);
      const sharesNow = +(h.shares * sharesSince(s, i)).toFixed(6);
      Object.assign(out, { sharesNow, cost: cents(cost), value: cents(sharesNow * s.closes.at(-1)), gain: cents(cost * ret) });
    }
    // no stock here trades that far from its close: more likely a slip of the keyboard
    if (Math.abs(paid - 1) > PRICE_FAR) out.priceFar = true;
    return out;
  });
}

// ---------- buying and selling ----------

/**
 * The two lists after some trades. A sale is moved from what is held to what
 * was sold, with what it came to:
 *   retPct, avgPct  as in describe, from the day bought to the day sold
 *   shares, cost, gain  when the number of shares is known; `price`, `shares`
 *                   and `cost` are then on the share basis of the day sold
 *
 *   state   { holdings, sold }
 *   trades  { sell: [{ symbol, day, price, shares }], buy: [{ symbol, day, price, shares }] }:
 *           a sale without a price is at that day's close, and one without a
 *           number of shares is of all of them
 */
function trade(state, trades, seriesOf, stocks, now = Date.now()) {
  const list = (v) => {
    if (v == null) return [];
    if (!Array.isArray(v) || v.length > MAX_HOLDINGS) throw fail(400, NOT_READ);
    return v;
  };
  const last = latestDay(now);
  let holdings = [...state.holdings];
  const sold = [...state.sold];
  for (const x of list(trades?.sell)) {
    const symbol = String(x?.symbol ?? "").trim().toUpperCase();
    const h = holdings.find((y) => y.symbol === symbol);
    if (!h) throw fail(409, `${SYMBOL.test(symbol) ? symbol : "That stock"} is no longer on your list. Reload the page.`);
    if (!isDay(x.day) || x.day < h.day || x.day > last) throw fail(400, "Enter the day you sold it: not in the future, and not before you bought it.");
    const given = amount(x.price, MAX_PRICE, 4, "Enter the price you got for one share, or leave it empty.");
    const wanted = sharesOf(x.shares);

    const s = seriesOf(symbol);
    const i = s ? barOf(s, h.day) : -1;
    const j = i < 0 ? -1 : barOf(s, x.day);
    const after = j < 0 ? 1 : splitsSince(s, j);
    const split = i < 0 ? 1 : splitsSince(s, i) / after; // between buying and selling
    const grown = i < 0 ? 1 : sharesSince(s, i) / (j < 0 ? 1 : sharesSince(s, j)); // the same in shares, without spin-offs
    if (given == null && j < 0) throw fail(400, `Enter the price you got for one share of ${symbol}: the app has none for that day.`);
    const soldPrice = given ?? s.closes[j] * after;
    const basis = h.price ? h.price / split : i < 0 ? null : s.closes[i] * after; // what was paid, as the price has been restated
    const price = basis && basis * (split / grown); // ... and as it was paid, for one of the shares sold
    // with the dividends in between when there is a history, else from the two prices alone
    const ret = basis == null ? NaN : (soldPrice / basis) * (i < 0 ? 1 : (s.adj[j] / s.closes[j]) / (s.adj[i] / s.closes[i])) - 1;

    const had = h.shares ? h.shares * grown : null;
    if (had && wanted && wanted > had * 1.000001) throw fail(400, `You hold ${+had.toFixed(4)} shares of ${symbol}: enter that many or fewer.`);
    const shares = wanted ?? had;
    const entry = { symbol, day: h.day, price: price && +price.toFixed(4), soldDay: x.day, soldPrice: +soldPrice.toFixed(4), retPct: pct(ret), avgPct: averageOver(stocks, h.day, x.day) };
    if (shares && price) Object.assign(entry, { shares: +shares.toFixed(6), cost: cents(shares * price), gain: cents(shares * price * ret) });
    sold.push(entry);
    const left = had && wanted ? +((had - wanted) / grown).toFixed(6) : 0;
    holdings = left > 0 ? holdings.map((y) => (y === h ? { ...h, shares: left } : y)) : holdings.filter((y) => y !== h);
  }
  for (const x of clean(list(trades?.buy), now)) {
    if (holdings.some((h) => h.symbol === x.symbol)) throw fail(409, `${x.symbol} is on your list already. Change it there.`);
    holdings.push(x);
  }
  if (holdings.length > MAX_HOLDINGS) throw fail(400, `At most ${MAX_HOLDINGS} stocks can be kept.`);
  if (sold.length > MAX_SOLD) throw fail(400, `At most ${MAX_SOLD} sales can be kept. Remove some old ones first.`);
  return { holdings, sold };
}

/** Names a state of the lists: a page that replaces them says which one it started from. */
const versionOf = ({ holdings, sold }) =>
  crypto
    .createHash("sha256")
    .update(JSON.stringify([holdings.map((h) => [h.symbol, h.day, h.price ?? null, h.shares ?? null]), sold.map((x) => [x.symbol, x.day, x.soldDay, x.soldPrice ?? null, x.shares ?? null])]))
    .digest("base64url")
    .slice(0, 16);

module.exports = { versionOf, barOf, splitsSince, sharesSince, averageOver, firstFrom, clean, cleanSold, trade, describe, review, dayAfter, fileHoldings, d1Holdings, fromEnv, MAX_HOLDINGS, MAX_SOLD, BODY_LIMIT };
