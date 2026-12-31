/**
 * Why the last server ended, kept in the accounts' Cloudflare D1 database for a
 * host that restarts the app without a word — no dependencies.
 *
 * Every server has a row: when it started, its last sign of life, the most
 * memory it used, and how it ended. One that was asked to stop, or that failed,
 * says so itself. A row without an ending is a server that was cut off: taken
 * out by the host, for memory if `peakMb` is near the limit.
 */

const { d1Table, d1FromEnv } = require("./tables.js");

const KEPT_MS = 14 * 86400000;
const SHOWN = 5;

const TABLE = `CREATE TABLE IF NOT EXISTS server_runs (
  started_at INTEGER PRIMARY KEY,
  seen_at INTEGER NOT NULL,
  peak_mb INTEGER NOT NULL,
  ended TEXT
)`;
// a sign of life that arrives late does not wipe out how it ended
const SAVE = `INSERT INTO server_runs (started_at, seen_at, peak_mb, ended) VALUES (CAST(? AS INTEGER), CAST(? AS INTEGER), CAST(? AS INTEGER), NULLIF(?, ''))
  ON CONFLICT(started_at) DO UPDATE SET seen_at = excluded.seen_at, peak_mb = excluded.peak_mb, ended = COALESCE(excluded.ended, server_runs.ended)`;

/** What failed and where, as "TypeError at server.js:12": /api/health is open to all, and an error's own words may hold someone's data. */
function placeOf(e) {
  const at = /([\w.-]+\.js:\d+):\d+\)?$/m.exec(String(e?.stack || "").split("\n").filter((l) => /^\s+at /.test(l) && !/node:|node_modules/.test(l)).join("\n"));
  return `${e instanceof Error ? e.name : "something"}${e?.code ? ` ${e.code}` : ""}${at ? ` at ${at[1]}` : ""}`;
}

/**
 * `run(sql, params)` sends one statement, `peakMb()` gives the memory used at
 * most. Neither of these ever throws:
 *   seen(ended)  writes a sign of life, or how the server ends
 *   status()     the servers before this one, the latest first
 */
function createRuns(run, peakMb, now = Date.now) {
  const startedAt = now();
  let earlier = [];
  return {
    async seen(ended = null) {
      try {
        await run(SAVE, [startedAt, now(), peakMb(), ended && String(ended).slice(0, 300)]);
        if (ended) return;
        await run("DELETE FROM server_runs WHERE seen_at < CAST(? AS INTEGER)", [now() - KEPT_MS]);
        earlier = await run("SELECT started_at, seen_at, peak_mb, ended FROM server_runs WHERE started_at < CAST(? AS INTEGER) ORDER BY started_at DESC LIMIT CAST(? AS INTEGER)", [startedAt, SHOWN]);
      } catch (e) {
        console.error("this server's record was not kept:", e.message);
      }
    },
    status: () => earlier.map((r) => ({ startedAt: new Date(r.started_at).toISOString(), seenAt: new Date(r.seen_at).toISOString(), peakMb: r.peak_mb, ended: r.ended })),
  };
}

function fromEnv(peakMb, env = process.env) {
  const options = d1FromEnv(env);
  return options && createRuns(d1Table(TABLE, "server record", options), peakMb);
}

module.exports = { createRuns, placeOf, fromEnv, TABLE };
