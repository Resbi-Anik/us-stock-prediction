/**
 * The stocks a signed-in person follows without having bought them — no
 * dependencies.
 *
 * Per account one short list of symbols, nothing else. It is kept apart from
 * what is held (holdings.js): there a stock comes with a day and a return, and
 * the row goes when nothing is held or sold any more. Kept where the accounts
 * are (auth.js): in the Cloudflare D1 database when its three settings are
 * there (a table `follows`, one row a person), otherwise in follows.json in
 * the data directory.
 */

const { d1Client } = require("./auth.js");

const FILE = "follows.json";
const MAX_FOLLOWED = 100;

/** An error whose message is meant for the person at the screen. */
const fail = (status, message) => Object.assign(new Error(message), { status, shown: true });

const whole = (list) => (Array.isArray(list) ? list.filter((s) => typeof s === "string") : []);

/**
 * The list after one change, { symbol, follow: true | false }. One stock at a
 * time, so that two open pages do not undo each other. `known(symbol)` says
 * whether the app has the stock: one it no longer has can still be let go.
 */
function change(list, input, known) {
  const symbol = String(input?.symbol ?? "").trim().toUpperCase();
  if (typeof input?.follow !== "boolean" || !symbol) throw fail(400, "The request could not be read.");
  const others = list.filter((s) => s !== symbol);
  if (!input.follow) return others;
  if (!known(symbol)) throw fail(400, "That is not a stock this app ranks.");
  if (list.includes(symbol)) return list;
  if (others.length >= MAX_FOLLOWED) throw fail(400, `At most ${MAX_FOLLOWED} stocks can be followed. Let one go first.`);
  return [...others, symbol];
}

// ---------- where it is kept ----------

/** follows.json in the data directory. */
function fileFollows(files) {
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

const D1_TABLE = `CREATE TABLE IF NOT EXISTS follows (
  user_id TEXT PRIMARY KEY,
  list TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`;

/** A table in the accounts' Cloudflare D1 database, made on first use. `options` as for d1Client in auth.js. */
function d1Follows(options, now = Date.now) {
  const run = d1Client({ what: "follows database", ...options });
  let table = null;
  const query = async (sql, params) => {
    await (table ||= run(D1_TABLE).catch((e) => {
      table = null; // ask again next time
      throw e;
    }));
    return run(sql, params);
  };
  return {
    kind: "cloudflare-d1",
    async get(userId) {
      const row = (await query("SELECT list FROM follows WHERE user_id = ? LIMIT 1", [userId]))[0];
      try {
        return whole(JSON.parse(row?.list || "[]"));
      } catch {
        return []; // a damaged row
      }
    },
    async put(userId, list) {
      if (!list.length) return void (await query("DELETE FROM follows WHERE user_id = ?", [userId]));
      await query(
        "INSERT INTO follows (user_id, list, updated_at) VALUES (?, ?, CAST(? AS INTEGER)) ON CONFLICT(user_id) DO UPDATE SET list = excluded.list, updated_at = excluded.updated_at",
        [userId, JSON.stringify(list), now()]
      );
    },
  };
}

/** The app's own setup, from its settings: beside the accounts. `files` is store.js. */
function fromEnv(files, env = process.env) {
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_D1_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN: token } = env;
  return accountId && databaseId && token ? d1Follows({ accountId, databaseId, token }) : fileFollows(files);
}

module.exports = { change, fileFollows, d1Follows, fromEnv, MAX_FOLLOWED };
