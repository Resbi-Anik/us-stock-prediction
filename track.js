/**
 * Live, forward-only track record.
 *
 * Each trading day the screener snapshots its ranking: for every stock, the
 * lean it showed, the final (live-tilted) score and the validated score before
 * the live tilt. While the market is open the day's snapshot is rewritten on
 * every refresh; after the close it is frozen, because news and ratings that
 * come out later must not improve a ranking scored from that close. A ranking
 * first seen after the close (no `live` mark) is scored from the NEXT close.
 *
 * Scoring is HONEST and forward-only: a snapshot matures once 21 further
 * trading days of prices exist, and is then scored from the dividend-adjusted
 * price history itself (starting close -> close 21 bars later). No
 * later snapshot is needed, so gaps in uptime don't break the record. Two
 * rankings are scored side by side — the one shown, and the same ranking
 * without the live tilt — which is the only way to learn whether the
 * un-back-testable live layer actually helps.
 *
 * Storage: one JSON file in the data directory (see store.js). A host whose
 * disk is wiped at every restart can keep a copy in a Cloudflare D1 database
 * as well (see cloudCopy): without it the record there never grows old enough
 * to be scored.
 */

const store = require("./store.js");
const { spearman } = require("./engine.js");
const { d1Client } = require("./auth.js");

const FILE = "track.json";
const MAX_SNAPSHOTS = 520; // ~2 years of daily snapshots
const QUANTILE = 0.2;

function load() {
  const data = store.readJson(FILE);
  return data && Array.isArray(data.snapshots) ? data : { snapshots: [] };
}

/**
 * Which snapshots to keep after seeing `snap`: one per day, and one taken
 * during the session is never replaced by a later one.
 */
function keep(snapshots, snap) {
  const i = snapshots.findIndex((s) => s.date === snap.date);
  if (i >= 0 && !snap.live && snapshots[i].live) return snapshots;
  const out = snapshots.filter((_, j) => j !== i);
  out.push(snap);
  return out.sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-MAX_SNAPSHOTS);
}

/**
 * Record the ranking for one trading day; `live` = its session is still open.
 * Returns the snapshot when it became the day's record, else null.
 */
function record(asOfDate, stocks, { live = false } = {}) {
  if (!asOfDate || !stocks || !stocks.length) return null;
  const data = load();
  const snap = {
    date: asOfDate,
    ...(live ? { live: true } : {}),
    picks: stocks.map((s) => ({
      sym: s.symbol,
      price: s.price,
      verdict: s.verdict,
      c: s.compositeScore, // final score shown (validated + live tilt)
      v: s.validatedPct, // validated score before the live tilt
    })),
  };
  const snapshots = keep(data.snapshots, snap);
  if (snapshots === data.snapshots) return null;
  store.writeJson(FILE, { ...data, snapshots });
  return snap;
}

/**
 * Snapshots kept elsewhere joined with the ones on disk. Where both have a
 * day, the disk's counts, unless the other was taken during the session and
 * the disk's was not (the rule of keep()). Returns how many there are now.
 */
function merge(others) {
  const data = load();
  const whole = (s) => s && typeof s.date === "string" && Array.isArray(s.picks) && s.picks.length > 0;
  const byDay = new Map(others.filter(whole).map((s) => [s.date, s]));
  let snapshots = [...byDay.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const s of data.snapshots) snapshots = keep(snapshots, s);
  snapshots = snapshots.slice(-MAX_SNAPSHOTS);
  if (snapshots.length !== data.snapshots.length || snapshots.some((s, i) => s !== data.snapshots[i])) {
    store.writeJson(FILE, { ...data, snapshots });
  }
  return snapshots.length;
}

// ---------- a copy that outlives the disk ----------

const CLOUD_TABLE = `CREATE TABLE IF NOT EXISTS track (
  day TEXT PRIMARY KEY,
  live INTEGER NOT NULL,
  picks TEXT NOT NULL,
  saved_at INTEGER NOT NULL
)`;
// a snapshot taken during the session is never replaced by one taken after it
const CLOUD_SAVE = `INSERT INTO track (day, live, picks, saved_at) VALUES (?, CAST(? AS INTEGER), ?, CAST(? AS INTEGER))
  ON CONFLICT(day) DO UPDATE SET live = excluded.live, picks = excluded.picks, saved_at = excluded.saved_at
  WHERE excluded.live = 1 OR track.live = 0`;
const CLOUD_PAGE = 100;
const CLOUD_EVERY_MS = 5 * 60 * 1000; // while the market is open the day's snapshot changes every refresh

/**
 * The record kept in a database too, one row a day. `run(sql, params)` sends
 * one statement and answers with its rows (auth.js d1Client).
 *
 *   restore()  brings the rows back into the file on disk; asked again until
 *              it has worked once
 *   save(snap) sends the day's snapshot, at most one every few minutes: a
 *              newer one replaces one still waiting, a failed one is tried
 *              again
 */
function cloudCopy(run, { now = Date.now, every = CLOUD_EVERY_MS, later = (fn, ms) => setTimeout(fn, ms).unref() } = {}) {
  let table = null;
  const ready = () =>
    (table ||= run(CLOUD_TABLE).catch((e) => {
      table = null; // ask again next time
      throw e;
    }));
  const state = { restored: false, daysRestored: null, savedAt: null, error: null };

  let restoring = null;
  const restore = () =>
    state.restored
      ? Promise.resolve(state.daysRestored)
      : (restoring ||= (async () => {
          await ready();
          const found = [];
          let before = "9999";
          while (found.length < MAX_SNAPSHOTS) {
            const rows = await run("SELECT day, live, picks FROM track WHERE day < ? ORDER BY day DESC LIMIT " + CLOUD_PAGE, [before]);
            for (const r of rows) {
              try {
                found.push({ date: r.day, ...(Number(r.live) ? { live: true } : {}), picks: JSON.parse(r.picks) });
              } catch {
                /* a damaged row is left out */
              }
            }
            if (rows.length < CLOUD_PAGE) break;
            before = rows[rows.length - 1].day;
          }
          state.daysRestored = merge(found);
          state.restored = true;
          state.error = null;
          return state.daysRestored;
        })()
          .catch((e) => {
            state.error = e.message;
            throw e;
          })
          .finally(() => {
            restoring = null;
          }));

  let waiting = null;
  let timer = null;
  let busy = false;
  let sentAt = -Infinity;
  const send = async () => {
    timer = null;
    const snap = waiting;
    if (busy || !snap) return; // the one on its way arms the next
    waiting = null;
    busy = true;
    try {
      await ready();
      await run(CLOUD_SAVE, [snap.date, snap.live ? 1 : 0, JSON.stringify(snap.picks), now()]);
      state.savedAt = now();
      state.error = null;
    } catch (e) {
      state.error = e.message;
      waiting ||= snap; // unless a newer one came meanwhile
    }
    busy = false;
    sentAt = now();
    if (waiting) timer ||= later(send, every);
  };
  const save = (snap) => {
    waiting = snap;
    if (!busy) timer ||= later(send, Math.max(0, sentAt + every - now()));
  };
  return { kind: "cloudflare-d1", restore, save, status: () => ({ kept: "cloudflare-d1", ...state }) };
}

/** The copy in Cloudflare D1 when its three settings are there (the ones the accounts use), else null. */
function cloudFromEnv(env = process.env) {
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_D1_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN: token } = env;
  if (!accountId || !databaseId || !token) return null;
  return cloudCopy(d1Client({ accountId, databaseId, token, what: "track record database" }));
}

/** Top-minus-bottom return and rank IC of one score over one matured snapshot. */
function scoreRanking(rows, key) {
  const have = rows.filter((r) => r[key] != null);
  if (have.length < 10) return null;
  const sorted = [...have].sort((a, b) => b[key] - a[key]);
  const cut = Math.max(1, Math.round(sorted.length * QUANTILE));
  const avg = (a) => a.reduce((s, r) => s + r.ret, 0) / a.length;
  const top = avg(sorted.slice(0, cut));
  const bottom = avg(sorted.slice(-cut));
  return {
    top,
    bottom,
    spread: top - bottom,
    ic: spearman(have.map((r) => r[key]), have.map((r) => r.ret)),
  };
}

/**
 * Aggregate realised forward performance across matured snapshots.
 * forwardReturn(symbol, date, late) -> the stock's return over the horizon
 * starting at that date's close (the next one when late), or null while it has
 * not matured.
 */
function summary(forwardReturn) {
  const snaps = load().snapshots;
  if (!snaps.length) return { snapshots: 0, matured: 0, open: 0 };

  const shown = [];
  const untilted = [];
  let open = 0;
  for (const S of snaps) {
    const rows = [];
    for (const p of S.picks) {
      const ret = forwardReturn(p.sym, S.date, !S.live);
      if (ret != null) rows.push({ ret, c: p.c, v: p.v });
    }
    // older snapshots stored only the lean, not scores
    const a = rows.length >= 10 ? scoreRanking(rows, "c") : null;
    if (!a) {
      open++;
      continue;
    }
    shown.push(a);
    const b = scoreRanking(rows, "v");
    if (b) untilted.push(b);
  }

  const pct = (x) => +(x * 100).toFixed(2);
  const mean = (arr, k) => arr.reduce((s, r) => s + r[k], 0) / arr.length;
  const n = shown.length;
  return {
    firstDate: snaps[0].date,
    lastDate: snaps[snaps.length - 1].date,
    snapshots: snaps.length,
    matured: n,
    open,
    avgTopReturn: n ? pct(mean(shown, "top")) : null,
    avgBottomReturn: n ? pct(mean(shown, "bottom")) : null,
    avgSpread: n ? pct(mean(shown, "spread")) : null,
    winRate: n ? Math.round((shown.filter((r) => r.spread > 0).length / n) * 100) : null,
    ic: n ? +mean(shown, "ic").toFixed(3) : null,
    // same days, ranked without the live tilt — is the tilt earning its place?
    untiltedSpread: untilted.length ? pct(mean(untilted, "spread")) : null,
    untiltedIc: untilted.length ? +mean(untilted, "ic").toFixed(3) : null,
  };
}

module.exports = { record, summary, scoreRanking, keep, merge, cloudCopy, cloudFromEnv };
