/**
 * Analyst ratings and dates of results for a host that Yahoo refuses — no
 * dependencies.
 *
 * Yahoo does not give them to Render, but does to an ordinary computer. So the
 * computer that records the ranking each weekday sends a small copy to the
 * accounts' Cloudflare D1 database (table `relay`, one row, replaced each
 * time), and the live app shows it with its day.
 *
 * SHOWN, NOT RANKED ON. The copy is attached after the stocks have been ranked
 * and the ranking recorded (server.js), and touches nothing they were ranked
 * by: over the whole S&P 500 the top picks did worse with ratings in the rank.
 *
 *   node --env-file=<settings> relay.js <address of /api/screen>    sends a copy
 *   node --env-file=<settings> relay.js --check                     tries the settings
 *
 * The settings are the CLOUDFLARE_ ones of auth.js.
 */

const { d1Client } = require("./auth.js");
const { daysUntil } = require("./sources.js");

const DAY_MS = 86400000;
const MAX_AGE_MS = 10 * DAY_MS; // an older copy is not shown: the computer has been off
const ASK_EVERY_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const JUMP = 0.4; // a price this far from the copy's is more likely a split: its targets no longer fit

const TABLE = `CREATE TABLE IF NOT EXISTS relay (
  name TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  saved_at INTEGER NOT NULL
)`;
const SAVE = `INSERT INTO relay (name, body, saved_at) VALUES (?, ?, CAST(? AS INTEGER))
  ON CONFLICT(name) DO UPDATE SET body = excluded.body, saved_at = excluded.saved_at`;
const NAME = "analysts";

/** What the live app cannot read itself, taken from a ranking as the page gets it. Throws when most ratings are missing. */
function copyOf(payload) {
  const stocks = {};
  let rated = 0;
  for (const s of [...(payload?.stocks || []), ...(payload?.unranked || [])]) {
    const actions = s.analystActions || [];
    if (s.analyst) rated++;
    if (!s.analyst && !actions.length && !s.earningsDate) continue;
    stocks[s.symbol] = {
      price: s.price,
      ...(s.analyst && { analyst: s.analyst }),
      ...(actions.length && { actions }),
      ...(s.earningsDate && { results: s.earningsDate, ...(s.earningsEstimated && { estimated: true }) }),
    };
  }
  // the last full copy is better than a new one with holes
  if (!payload?.stocks?.length || rated * 2 < payload.stocks.length) throw new Error(`only ${rated} of ${payload?.stocks?.length || 0} stocks have ratings: not sent`);
  return { day: payload.asOf, stocks };
}

/**
 * Fills in what the stocks lack, and says for how many. A date of results
 * worked out from past filings gives way to Yahoo's. For showing only: it
 * must run after they are ranked, and changes none of the figures ranked by.
 */
function attach(stocks, copy, now = Date.now()) {
  const filled = { ratings: 0, results: 0 };
  if (!copy) return filled;
  for (const s of stocks) {
    const c = copy.stocks[s.symbol];
    if (!c) continue;
    const sameShares = c.price > 0 && s.price > 0 && Math.abs(s.price / c.price - 1) < JUMP;
    if (sameShares && c.analyst && !s.analyst) {
      const target = c.analyst.targetMeanPrice;
      // against the price now, not the one of the copy's day
      s.analyst = { ...c.analyst, targetUpsidePct: target > 0 ? +((target / s.price - 1) * 100).toFixed(1) : null };
      s.analystDay = copy.day;
      filled.ratings++;
    }
    if (sameShares && c.actions && !s.analystActions?.length) {
      s.analystActions = c.actions;
      s.analystDay = copy.day;
    }
    const days = c.results && (s.earningsInDays == null || s.earningsEstimated) ? daysUntil(c.results, now) : -1;
    if (days >= 0) {
      s.earningsDate = c.results;
      s.earningsInDays = days + 0; // -0 -> 0
      s.earningsEstimated = !!c.estimated;
      filled.results++;
    }
  }
  return filled;
}

/**
 * The copy in the database. `run(sql, params)` sends one statement (d1Client).
 *   send(copy)  replaces it
 *   look()      asks for a newer one, at most once an hour; never fails or
 *               has to be waited for: a scan uses what current() has by then
 *   current()   the copy in hand, or null when there is none or it is too old
 */
function createRelay(run, now = Date.now) {
  let copy = null;
  let savedAt = 0;
  let askAfter = 0;
  let asking = null;
  let error = null;
  async function ask() {
    try {
      await run(TABLE);
      const [row] = await run("SELECT body, saved_at FROM relay WHERE name = ? AND saved_at > CAST(? AS INTEGER)", [NAME, savedAt]);
      if (row) {
        const body = JSON.parse(row.body);
        if (!body?.stocks || typeof body.day !== "string") throw new Error("the copy cannot be read");
        copy = body;
        savedAt = Number(row.saved_at);
      }
      error = null;
      askAfter = now() + ASK_EVERY_MS;
    } catch (e) {
      error = e.message;
      askAfter = now() + RETRY_MS;
    }
    asking = null;
  }
  const current = () => (copy && now() - savedAt < MAX_AGE_MS ? copy : null);
  return {
    current,
    look: () => asking || (now() < askAfter ? Promise.resolve() : (asking = ask())),
    async send(fresh) {
      await run(TABLE);
      await run(SAVE, [NAME, JSON.stringify(fresh), now()]);
    },
    /** Writes, reads back and removes a text as long as a real copy. */
    async check() {
      const text = "x".repeat(500000);
      await run(TABLE);
      await run(SAVE, ["check", text, now()]);
      const [row] = await run("SELECT length(body) AS n FROM relay WHERE name = ?", ["check"]);
      await run("DELETE FROM relay WHERE name = ?", ["check"]);
      if (Number(row?.n) !== text.length) throw new Error("what was written did not come back");
    },
    status: () => ({ day: current()?.day || null, savedAt: savedAt ? new Date(savedAt).toISOString() : null, error }),
  };
}

/** The relay in the accounts' database when its three settings are there, else null. */
function fromEnv(env = process.env) {
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_D1_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN: token } = env;
  return accountId && databaseId && token ? createRelay(d1Client({ accountId, databaseId, token, what: "relay database" })) : null;
}

async function main(where) {
  const relay = fromEnv();
  if (!relay) throw new Error("the CLOUDFLARE_ settings are missing");
  if (where === "--check") {
    await relay.check();
    return "the database can be written to";
  }
  const res = await fetch(where, { signal: AbortSignal.timeout(100000) });
  if (!res.ok) throw new Error(`the app answered HTTP ${res.status}`);
  const copy = copyOf(await res.json());
  for (let left = 2; ; left--) {
    try {
      await relay.send(copy);
      break;
    } catch (e) {
      if (!left) throw e;
      await new Promise((r) => setTimeout(r, 10000));
    }
  }
  const all = Object.values(copy.stocks);
  return `sent the ratings of ${all.filter((s) => s.analyst).length} stocks and ${all.filter((s) => s.results).length} dates of results, as of ${copy.day}`;
}

module.exports = { copyOf, attach, createRelay, fromEnv };

if (require.main === module) {
  main(process.argv[2]).then(console.log, (e) => {
    console.error("FAILED:", e.message);
    process.exitCode = 1;
  });
}
