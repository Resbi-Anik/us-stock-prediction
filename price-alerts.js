/**
 * "Tell me when this stock reaches that price" — no dependencies.
 *
 *   One row an alert: { id, symbol, side, price, setDay, hitAt, hitPrice }.
 *   `side` is "below" or "above", from where the price was when it was set. It
 *   is told once, and then stays on the person's list as reached until they
 *   remove it, so that it is seen in the app also without notifications.
 *
 *   The row is marked reached in the store before anything is sent: neither a
 *   restart nor a second copy of the server during a deploy tells it twice.
 *
 *   After a share split the price asked for is moved with it.
 *
 * Kept where the accounts are: the table `price_alerts`, or price-alerts.json
 * in the data directory.
 */

const crypto = require("crypto");
const { d1Table, d1FromEnv } = require("./tables.js");

const FILE = "price-alerts.json";
const MAX_ALERTS = 30;
const MAX_PRICE = 1e7;

/** An error whose message is meant for the person at the screen. */
const fail = (status, message) => Object.assign(new Error(message), { status, shown: true });

/** The price asked for on today's share basis, or, once reached, on that of the day it was. `splits` as in a stock's history. */
function askedNow(alert, splits) {
  let ratio = 1;
  const until = alert.hitAt ? new Date(alert.hitAt).toISOString().slice(0, 10) : null;
  for (const x of splits || []) if (x.date > alert.setDay && (!until || x.date <= until) && x.ratio > 0) ratio *= x.ratio;
  return +(alert.price / ratio).toFixed(4);
}

/** Whether `price` has reached it. */
const reached = (alert, price, splits) => {
  if (!(price > 0)) return false;
  const asked = askedNow(alert, splits);
  return alert.side === "below" ? price <= asked : price >= asked;
};

/**
 * A new alert from { symbol, price }. `now` is the stock's price, or null when
 * the app has none; `list` what the person has already.
 */
function make(input, list, { known, priceOf, day }) {
  const symbol = String(input?.symbol ?? "").trim().toUpperCase();
  if (!known(symbol)) throw fail(400, "That is not a stock this app ranks.");
  const price = +Number(input?.price).toFixed(4);
  if (!(price > 0 && price < MAX_PRICE)) throw fail(400, "Enter the price to wait for, in dollars.");
  const now = priceOf(symbol);
  if (!(now > 0)) throw fail(503, `There is no current price for ${symbol} just now. Try again in a few minutes.`);
  if (Math.abs(price - now) < 0.005) throw fail(400, `${symbol} is at that price now.`);
  if (list.some((a) => !a.hitAt && a.symbol === symbol && a.price === price)) throw fail(409, "You have this alert already.");
  if (list.length >= MAX_ALERTS) throw fail(400, `At most ${MAX_ALERTS} price alerts can be kept. Remove one first.`);
  return { id: crypto.randomBytes(9).toString("base64url"), symbol, side: price < now ? "below" : "above", price, setDay: day, hitAt: 0, hitPrice: null };
}

const money = (v) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What is said when it is reached. */
const words = (alert, price, asked = alert.price) => ({
  title: `${alert.symbol} ${alert.side === "below" ? "fell to" : "rose to"} ${money(price)}`,
  body: `You asked to be told at ${money(asked)}. A price alone is not a reason to trade: open the app to see where it ranks.`,
});

// ---------- where it is kept ----------

/** price-alerts.json in the data directory. */
function filePrices(files) {
  let all = null;
  const load = () => (all ||= files.readJson(FILE)?.rows || []);
  const save = (rows) => files.writeJson(FILE, { rows: (all = rows) });
  const bare = ({ userId, ...a }) => a;
  return {
    kind: "file",
    get: async (userId) => load().filter((r) => r.userId === userId).map(bare),
    add: async (userId, alert) => void save([...load(), { userId, ...alert }]),
    remove: async (userId, id) => void save(load().filter((r) => r.userId !== userId || r.id !== id)),
    clear: async (userId) => void save(load().filter((r) => r.userId !== userId)),
    waiting: async () => load().filter((r) => !r.hitAt).map((r) => ({ ...r })),
    async hit(id, at, price) {
      const r = load().find((x) => x.id === id && !x.hitAt);
      if (!r) return false;
      Object.assign(r, { hitAt: at, hitPrice: price });
      save(load());
      return true;
    },
  };
}

const D1_TABLE = `CREATE TABLE IF NOT EXISTS price_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  price REAL NOT NULL,
  set_day TEXT NOT NULL,
  hit_at INTEGER NOT NULL,
  hit_price REAL,
  created_at INTEGER NOT NULL
)`;

/** A table in the accounts' Cloudflare D1 database. */
function d1Prices(options, now = Date.now) {
  const query = d1Table(D1_TABLE, "price alerts database", options);
  const row = (r) => ({ id: r.id, symbol: r.symbol, side: r.side, price: Number(r.price), setDay: r.set_day, hitAt: Number(r.hit_at), hitPrice: r.hit_price == null ? null : Number(r.hit_price) });
  return {
    kind: "cloudflare-d1",
    get: async (userId) => (await query("SELECT * FROM price_alerts WHERE user_id = ? ORDER BY created_at", [userId])).map(row),
    add: async (userId, a) =>
      void (await query("INSERT INTO price_alerts (id, user_id, symbol, side, price, set_day, hit_at, created_at) VALUES (?, ?, ?, ?, CAST(? AS REAL), ?, 0, CAST(? AS INTEGER))", [a.id, userId, a.symbol, a.side, a.price, a.setDay, now()])),
    remove: async (userId, id) => void (await query("DELETE FROM price_alerts WHERE user_id = ? AND id = ?", [userId, id])),
    clear: async (userId) => void (await query("DELETE FROM price_alerts WHERE user_id = ?", [userId])),
    waiting: async () => (await query("SELECT * FROM price_alerts WHERE hit_at = 0")).map((r) => ({ userId: r.user_id, ...row(r) })),
    hit: async (id, at, price) => (await query("UPDATE price_alerts SET hit_at = CAST(? AS INTEGER), hit_price = CAST(? AS REAL) WHERE id = ? AND hit_at = 0 RETURNING id", [at, price, id])).length > 0,
  };
}

const fromEnv = (files, env = process.env) => {
  const d1 = d1FromEnv(env);
  return d1 ? d1Prices(d1) : filePrices(files);
};

// ---------- looking ----------

/**
 * Compares the alerts that wait with the prices of now, and tells whose is reached.
 *   pricesOf(symbols) -> a Map of the current prices it could get
 *   splitsOf(symbol)  -> the stock's splits
 *   tell(userId, { title, body, tag })  a failure to send is the teller's to log
 */
function createWatch({ store, pricesOf, splitsOf, tell, now = Date.now }) {
  let busy = false;
  return async function look() {
    if (busy) return 0;
    busy = true;
    let n = 0;
    try {
      const waiting = await store.waiting();
      if (!waiting.length) return 0;
      const prices = await pricesOf([...new Set(waiting.map((a) => a.symbol))]);
      for (const a of waiting) {
        const price = prices.get(a.symbol);
        const splits = splitsOf(a.symbol);
        if (!reached(a, price, splits) || !(await store.hit(a.id, now(), price))) continue;
        n++;
        await tell(a.userId, { ...words(a, price, askedNow(a, splits)), tag: `price-${a.id}` });
      }
    } finally {
      busy = false;
    }
    return n;
  };
}

module.exports = { make, reached, askedNow, words, createWatch, filePrices, d1Prices, fromEnv, MAX_ALERTS };
