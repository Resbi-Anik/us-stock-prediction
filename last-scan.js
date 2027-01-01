/**
 * The last complete ranking, kept in the accounts' Cloudflare D1 database for a
 * host that forgets everything when it restarts — no dependencies.
 *
 * A start takes some minutes before the first ranking: ten years of prices have
 * to be read and the model trained. Until then the page shows this one, marked as
 * the last good scan with its time. It is for showing only: no alert is sent
 * from it, no trade is recorded at its prices, and it never enters the track record.
 */

const zlib = require("node:zlib");
const { promisify } = require("node:util");
const { d1Table, d1FromEnv } = require("./tables.js");
const { RANKING_ID } = require("./engine.js");
const { daysUntil } = require("./sources.js");

// Raise it when the page can no longer show what an older server made (/api/screen).
const SHAPE = 1;
const MADE_BY = `${SHAPE} ${RANKING_ID}`;
const MAX_AGE_MS = 5 * 86400000; // over a long weekend, not longer
const SAVE_EVERY_MS = 30 * 60 * 1000;
const FILINGS_WAIT_MS = 30 * 60 * 1000; // so long after a start one without most filings is not kept: a fuller one is there
const MAX_TEXT = 1900000; // the database takes 2 MB a row

const TABLE = `CREATE TABLE IF NOT EXISTS last_scan (
  name TEXT PRIMARY KEY,
  made_by TEXT NOT NULL,
  body TEXT NOT NULL,
  saved_at INTEGER NOT NULL
)`;
const SAVE = `INSERT INTO last_scan (name, made_by, body, saved_at) VALUES ('screen', ?, ?, CAST(? AS INTEGER))
  ON CONFLICT(name) DO UPDATE SET made_by = excluded.made_by, body = excluded.body, saved_at = excluded.saved_at`;

const pack = promisify(zlib.brotliCompress);
const unpack = promisify(zlib.brotliDecompress);
const complete = (p) => !p.freshInfo?.loading && !p.filings?.loading && !p.backupPrices?.noDividends;

/**
 * `run(sql, params)` sends one statement. None of these ever throws:
 *   save(payload)   keeps a complete ranking: at most every half hour, and
 *                   always the first one of a new day or after the close
 *   restore()       reads it back, once; resolves when it is there or is not to be had
 *   current()       the one that was read back, or null
 *   forget()        there is a ranking made by this server now
 */
function createLastScan(run, now = Date.now) {
  let found = null;
  let asked = null;
  let saved = { at: 0, what: null };
  let saving = false;
  let error = null;
  const startedAt = now();
  const thin = (p) => p.filings?.enabled && p.filings.covered < p.stocks.length * 0.8 && now() - startedAt < FILINGS_WAIT_MS;
  async function read() {
    try {
      const [row] = await run("SELECT body, saved_at FROM last_scan WHERE name = 'screen' AND made_by = ? AND saved_at > CAST(? AS INTEGER)", [MADE_BY, now() - MAX_AGE_MS]);
      if (!row) return;
      const p = JSON.parse(await unpack(Buffer.from(row.body, "base64")));
      if (!p?.stocks?.length) throw new Error("the last ranking cannot be read");
      // "results in 3 days" was said on the day it was made
      for (const s of [...p.stocks, ...(p.unranked || [])]) {
        if (s.earningsInDays == null) continue;
        const days = s.earningsDate ? daysUntil(s.earningsDate, now()) : -1;
        s.earningsInDays = days >= 0 ? days + 0 : null;
      }
      found = p;
    } catch (e) {
      error = e.message;
    }
  }
  return {
    restore: () => (asked ||= read()),
    current: () => found,
    forget: () => void (found = null),
    async save(payload) {
      const what = `${payload.asOf} ${payload.liveBar}`;
      if (saving || !complete(payload) || thin(payload) || (what === saved.what && now() - saved.at < SAVE_EVERY_MS)) return false;
      saving = true;
      try {
        const body = (await pack(JSON.stringify(payload), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 7 } })).toString("base64");
        if (body.length > MAX_TEXT) throw new Error("the ranking is too large to be kept");
        await run(SAVE, [MADE_BY, body, now()]);
        saved = { at: now(), what };
        error = null;
        return true;
      } catch (e) {
        error = e.message; // the next scan tries again
        return false;
      } finally {
        saving = false;
      }
    },
    status: () => ({ savedAt: saved.at ? new Date(saved.at).toISOString() : null, showing: !!found, error }),
  };
}

function fromEnv(env = process.env) {
  const options = d1FromEnv(env);
  return options && createLastScan(d1Table(TABLE, "last ranking", options));
}

module.exports = { createLastScan, fromEnv, TABLE };
