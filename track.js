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
 * Every snapshot says how it was ranked (RANKING_ID in engine.js) and names its
 * stocks. Only the days ranked as today, from nearly today's stocks, are
 * scored: a record that mixed two rankings would be the record of neither.
 * The other days stay on file and are counted as left out.
 *
 * Storage: one JSON file in the data directory (see store.js). A host whose
 * disk is wiped at every restart can keep a copy in a Cloudflare D1 database
 * as well (see cloudCopy): without it the record there never grows old enough
 * to be scored.
 */

const store = require("./store.js");
const { spearman, tStat, HORIZON, BASKET_N, BASKET_KEEP, BASKET_COST, BASKET_OTHER_COSTS, RANKING_ID } = require("./engine.js");
const { d1Client } = require("./auth.js");

const FILE = "track.json";
const MAX_SNAPSHOTS = 520; // ~2 years of daily snapshots
const QUANTILE = 0.2;
const SAME_STOCKS = 0.9; // of the stocks in either ranking, the share both must have to count as one list
const INDEX = "SPY"; // the S&P 500 fund

// ---------- in memory ----------
//
// Two years of rankings are a file of 17 MB, and twice that once parsed: too much
// to read again at every scan on a host with 512 MB. So they are read once and
// kept packed, a few numbers a stock in typed arrays: 13 KB a day.

const symbolNumbers = new Map();
const symbolNames = [];
function numberOf(symbol) {
  if (!symbolNumbers.has(symbol)) {
    symbolNumbers.set(symbol, symbolNames.length);
    symbolNames.push(symbol);
  }
  return symbolNumbers.get(symbol);
}
const LEANS = [undefined, "BUY", "HOLD", "SELL"];
const COLUMNS = ["price", "c", "v"]; // NaN stands for one that is not there

function pack({ picks, ...rest }) {
  const out = { ...rest, sym: Uint16Array.from(picks, (p) => numberOf(p.sym)), lean: Uint8Array.from(picks, (p) => Math.max(0, LEANS.indexOf(p.verdict))) };
  for (const k of COLUMNS) out[k] = Float64Array.from(picks, (p) => p[k] ?? NaN);
  return out;
}
/** The picks of a day, packed or not: [{ sym, price, verdict, c, v }]. */
function picksOf(snap) {
  if (snap.picks) return snap.picks;
  return Array.from(snap.sym, (n, i) => {
    const p = { sym: symbolNames[n] };
    if (snap.price[i] === snap.price[i]) p.price = snap.price[i];
    if (snap.lean[i]) p.verdict = LEANS[snap.lean[i]];
    if (snap.c[i] === snap.c[i]) p.c = snap.c[i];
    if (snap.v[i] === snap.v[i]) p.v = snap.v[i];
    return p;
  });
}
const symbolsOf = (snap) => (snap.picks ? snap.picks.map((p) => p.sym) : Array.from(snap.sym, (n) => symbolNames[n]));
/** The symbols of a day by its tested ranking, best first. */
const orderOf = (snap) => picksOf(snap).filter((p) => p.v != null).sort((a, b) => b.v - a.v).map((p) => p.sym);

let kept = { stamp: null, snapshots: [] };
/** { snapshots }, packed; read again only when the file is no longer the one written here. */
function load() {
  const stamp = store.stampOf(FILE);
  if (stamp !== kept.stamp) {
    const found = store.readJson(FILE)?.snapshots;
    // there but not readable just now: go on with what is in memory, and read it again next time
    if (stamp && !Array.isArray(found)) return { snapshots: kept.snapshots };
    kept = { stamp, snapshots: Array.isArray(found) ? found.filter((s) => Array.isArray(s?.picks)).map(pack) : [] };
  }
  return kept;
}
function save(snapshots) {
  const saved = store.writePieces(
    FILE,
    (function* () {
      yield '{"snapshots":[';
      for (const [i, s] of snapshots.entries()) {
        const { sym, lean, price, c, v, ...rest } = s;
        yield (i ? "," : "") + JSON.stringify({ ...rest, picks: picksOf(s) });
      }
      yield "]}";
    })()
  );
  // Without a disk to write to the record lasts as long as the server runs. A
  // file that is there but could not be replaced is read again next time.
  const stamp = store.stampOf(FILE);
  kept = { stamp: saved || !stamp ? stamp : undefined, snapshots };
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
 * Record the ranking for one trading day; `live` = its session is still open,
 * `model` = how it was ranked, `keepTop` = the place down to which the tested
 * routine kept a stock that day (past-calls.js). Returns the snapshot when it became the day's
 * record, else null.
 */
function record(asOfDate, stocks, { live = false, model = RANKING_ID, keepTop = null } = {}) {
  if (!asOfDate || !stocks || !stocks.length) return null;
  const data = load();
  const snap = {
    date: asOfDate,
    ...(live ? { live: true } : {}),
    model,
    ...(keepTop && { keepTop }),
    picks: stocks.map((s) => ({
      sym: s.symbol,
      price: s.price,
      verdict: s.verdict,
      c: s.compositeScore, // final score shown (validated + live tilt)
      v: s.validatedPct, // validated score before the live tilt
    })),
  };
  const snapshots = keep(data.snapshots, pack(snap));
  if (snapshots === data.snapshots) return null;
  save(snapshots);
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
  const byDay = new Map(others.filter(whole).map((s) => [s.date, pack(s)]));
  let snapshots = [...byDay.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const s of data.snapshots) snapshots = keep(snapshots, s);
  snapshots = snapshots.slice(-MAX_SNAPSHOTS);
  if (snapshots.length !== data.snapshots.length || snapshots.some((s, i) => s !== data.snapshots[i])) {
    save(snapshots);
  }
  return snapshots.length;
}

/**
 * The symbols by the tested ranking of the last day on file before `day`, best
 * first; null unless it was made as today's, from nearly the same stocks.
 */
function orderBefore(day, symbols, model = RANKING_ID) {
  const snap = load().snapshots.filter((s) => s.date < day).at(-1);
  if (!snap || !sameRanking(snap, symbols, model)) return null;
  return orderOf(snap);
}

const places = new WeakMap(); // a day on file -> symbol -> its place that day
/**
 * How a stock ranked on the first day on file from `from` and before `until` on
 * which it was ranked at all: 1 = best. Null without one ranked as today.
 */
function placeSince(from, until, symbol, symbols, model = RANKING_ID) {
  for (const snap of load().snapshots) {
    if (snap.date < from || snap.date >= until || !sameRanking(snap, symbols, model)) continue;
    if (!places.has(snap)) places.set(snap, new Map(orderOf(snap).map((s, i) => [s, i + 1])));
    const place = places.get(snap).get(symbol);
    if (place) return place;
  }
  return null;
}

/** The days ranked as today, from nearly the same stocks, oldest first, and how many were not. */
function comparable(symbols, model = RANKING_ID) {
  const all = load().snapshots;
  const snapshots = all.filter((s) => sameRanking(s, symbols, model));
  return { snapshots, leftOut: all.length - snapshots.length };
}

// ---------- a copy that outlives the disk ----------

const CLOUD_TABLE = `CREATE TABLE IF NOT EXISTS track (
  day TEXT PRIMARY KEY,
  live INTEGER NOT NULL,
  picks TEXT NOT NULL,
  saved_at INTEGER NOT NULL,
  model TEXT,
  keep_top TEXT
)`;
// a table made before snapshots said these things has no columns for them
const CLOUD_ADDED = ["model", "keep_top"];
// a snapshot taken during the session is never replaced by one taken after it
// (the database is sent text only: an empty one stands for no stamp)
const CLOUD_SAVE = `INSERT INTO track (day, live, picks, saved_at, model, keep_top) VALUES (?, CAST(? AS INTEGER), ?, CAST(? AS INTEGER), NULLIF(?, ''), NULLIF(?, ''))
  ON CONFLICT(day) DO UPDATE SET live = excluded.live, picks = excluded.picks, saved_at = excluded.saved_at, model = excluded.model, keep_top = excluded.keep_top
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
    (table ||= (async () => {
      await run(CLOUD_TABLE);
      for (const column of CLOUD_ADDED) {
        try {
          await run(`SELECT ${column} FROM track LIMIT 1`);
        } catch {
          await run(`ALTER TABLE track ADD COLUMN ${column} TEXT`); // fails too when the database did not answer: asked again next time
        }
      }
    })().catch((e) => {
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
            const rows = await run("SELECT day, live, picks, model, keep_top FROM track WHERE day < ? ORDER BY day DESC LIMIT " + CLOUD_PAGE, [before]);
            for (const r of rows) {
              try {
                found.push({ date: r.day, ...(Number(r.live) ? { live: true } : {}), ...(r.model ? { model: r.model } : {}), ...(Number(r.keep_top) > 0 ? { keepTop: Number(r.keep_top) } : {}), picks: JSON.parse(r.picks) });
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
      await run(CLOUD_SAVE, [snap.date, snap.live ? 1 : 0, JSON.stringify(snap.picks), now(), snap.model ?? null, snap.keepTop ?? null]);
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

const avgOf = (a) => a.reduce((s, v) => s + v, 0) / a.length;

/** How many of these days, in order, start a month none of the earlier ones overlaps. */
function separateMonths(ats) {
  let n = 0;
  let last = -Infinity;
  for (const at of ats) {
    if (at < last + HORIZON) continue;
    n++;
    last = at;
  }
  return n;
}

/**
 * The top picks as ONE basket against the average stock: what the page
 * advises, measured the way the walk-forward test measures it
 * (summariseBasket in engine.js). The best BASKET_N by the tested ranking, in
 * equal parts, held for the horizon; trading costs on the names that differ
 * from the basket of a month before (all of them when there is none); and
 * beside it the patient basket, which keeps a pick while it still ranks in the
 * top BASKET_KEEP. `atCost` gives the same at what a trade may cost a reader.
 *
 * days: one entry per matured snapshot, oldest first:
 *   at     the trading day its returns start from (a position in the calendar)
 *   order  symbols by the tested ranking, best first
 *   ret    Map symbol -> return over the horizon
 *   uni    the average stock's return over the same days
 *   index  the S&P 500 fund's, or null: something one can actually buy instead
 * Returns null when no day can be scored.
 */
function scoreBaskets(days) {
  const out = [];
  let j = -1; // the latest scored day at least a month before this one
  for (const d of days) {
    while (j + 1 < out.length && out[j + 1].at <= d.at - HORIZON) j++;
    // after a gap of two months there was no basket to carry over
    const before = j >= 0 && out[j].at >= d.at - 2 * HORIZON ? out[j] : null;
    const held = (syms) => {
      const got = syms.map((s) => d.ret.get(s)).filter((r) => r != null);
      return got.length * 2 >= syms.length ? avgOf(got) : null;
    };
    const top = d.order.slice(0, BASKET_N);
    const high = d.order.slice(0, BASKET_KEEP);
    // patient: what still ranks high stays, the best of the rest fill the gaps
    const kept = before ? before.kept.filter((s) => high.includes(s)) : [];
    for (const s of high) {
      if (kept.length >= top.length) break;
      if (!kept.includes(s)) kept.push(s);
    }
    const changed = (now, was) => (was ? now.filter((s) => !was.includes(s)).length / now.length : 1);
    const replaced = changed(top, before?.top);
    const bought = changed(kept, before?.kept);
    const topRet = held(top);
    const keptRet = held(kept);
    if (topRet == null || keptRet == null) continue; // too many of its picks have no price to be judged
    // against the average stock before costs, and the share of the basket that was traded
    out.push({ at: d.at, top, kept, uni: d.uni, index: d.index ?? null, over: topRet - d.uni, replaced, keptOver: keptRet - d.uni, bought, first: !before });
  }
  if (!out.length) return null;
  const pct = (v) => +(v * 100).toFixed(2);
  const share = (a) => (a.length ? Math.round(avgOf(a) * 100) : null);
  const later = out.filter((o) => !o.first);
  const priced = out.filter((o) => o.index != null);
  /** What depends on the cost of a trade, a side, as a share of the amount traded. */
  const figures = (cost) => {
    const xs = out.map((o) => o.over - o.replaced * 2 * cost);
    // days a whole month apart do not overlap: a t-value from each such set, averaged
    const sets = new Map();
    out.forEach((o, i) => sets.set(o.at % HORIZON, [...(sets.get(o.at % HORIZON) || []), xs[i]]));
    const ts = [...sets.values()].map(tStat).filter((t) => t != null);
    return {
      costBps: Math.round(cost * 1e4),
      excessPct: pct(avgOf(xs)), // a month against the average stock, after costs
      excessT: ts.length ? +avgOf(ts).toFixed(1) : null,
      beatPct: share(xs.map((x) => (x > 0 ? 1 : 0))),
      // the same against the index fund, over the days it has a price for
      indexExcessPct: priced.length ? pct(avgOf(priced.map((o) => o.over - o.replaced * 2 * cost + o.uni - o.index))) : null,
      keep: {
        top: BASKET_KEEP,
        excessPct: pct(avgOf(out.map((o) => o.keptOver - o.bought * 2 * cost))),
        turnoverPct: share(later.map((o) => o.bought)),
      },
    };
  };
  return {
    n: BASKET_N,
    days: out.length,
    months: separateMonths(out.map((o) => o.at)),
    ...figures(BASKET_COST),
    // how the average stock did against the fund: that part of the figure above is the list, not the picks
    averageVsIndexPct: priced.length ? pct(avgOf(priced.map((o) => o.uni - o.index))) : null,
    turnoverPct: share(later.map((o) => o.replaced)),
    atCost: BASKET_OTHER_COSTS.map(figures),
  };
}

/**
 * Whether a snapshot was ranked as rankings are now: by the same method, and
 * from nearly the same stocks. One saved before snapshots said how they were
 * ranked is judged by its stocks alone.
 */
function sameRanking(snap, symbols, model = RANKING_ID) {
  if (snap.model && snap.model !== model) return false;
  const now = new Set(symbols);
  const then = new Set(symbolsOf(snap));
  let both = 0;
  for (const s of then) if (now.has(s)) both++;
  const either = now.size + then.size - both;
  return either > 0 && both / either >= SAME_STOCKS;
}

/**
 * Aggregate realised forward performance across matured snapshots.
 * forwardReturn(symbol, date, late) -> the stock's return over the horizon
 * starting at that date's close (the next one when late), or null while it has
 * not matured.
 * calendar: every trading day so far, oldest first. With it the record also
 * says how many separate months it covers, and scores the top picks as a
 * basket (which needs to know what was held a month before).
 * symbols: the stocks ranked now; without them, those of the latest snapshot.
 * Only the days ranked as now are scored (sameRanking); `leftOut` counts the rest.
 */
function summary(forwardReturn, calendar = null, symbols = null) {
  const all = load().snapshots;
  const now = symbols || (all.length ? symbolsOf(all.at(-1)) : []);
  const snaps = all.filter((S) => sameRanking(S, now));
  const leftOut = all.length - snaps.length;
  if (!snaps.length) return { snapshots: 0, matured: 0, open: 0, leftOut };
  // where a snapshot's returns start: its own day, or the next when it was first seen after the close
  const startOf = (S) => {
    let lo = 0;
    let hi = calendar.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (calendar[mid] < S.date) lo = mid + 1;
      else hi = mid;
    }
    return lo + (S.live ? 0 : 1);
  };

  const shown = [];
  const untilted = [];
  const starts = [];
  const baskets = [];
  let open = 0;
  for (const S of snaps) {
    const rows = [];
    const ret = new Map();
    for (const p of picksOf(S)) {
      const r = forwardReturn(p.sym, S.date, !S.live);
      if (r == null) continue;
      rows.push({ ret: r, c: p.c, v: p.v });
      ret.set(p.sym, r);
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
    if (!calendar?.length) continue;
    const at = startOf(S);
    starts.push(at);
    // the basket is the tested ranking's, as on the page: before the live adjustment
    const order = orderOf(S);
    if (order.length >= 2 * BASKET_N) baskets.push({ at, order, ret, uni: avgOf(rows.map((r) => r.ret)), index: forwardReturn(INDEX, S.date, !S.live) });
  }

  const pct = (x) => +(x * 100).toFixed(2);
  const mean = (arr, k) => arr.reduce((s, r) => s + r[k], 0) / arr.length;
  const n = shown.length;
  return {
    firstDate: snaps[0].date,
    lastDate: snaps[snaps.length - 1].date,
    snapshots: snaps.length,
    leftOut, // days on file that were ranked differently, or from other stocks: not scored
    matured: n,
    // matured days a month apart: the others overlap them, and are not more evidence
    months: starts.length ? separateMonths(starts) : null,
    open,
    avgTopReturn: n ? pct(mean(shown, "top")) : null,
    avgBottomReturn: n ? pct(mean(shown, "bottom")) : null,
    avgSpread: n ? pct(mean(shown, "spread")) : null,
    winRate: n ? Math.round((shown.filter((r) => r.spread > 0).length / n) * 100) : null,
    ic: n ? +mean(shown, "ic").toFixed(3) : null,
    // same days, ranked without the live tilt — is the tilt earning its place?
    untiltedSpread: untilted.length ? pct(mean(untilted, "spread")) : null,
    untiltedIc: untilted.length ? +mean(untilted, "ic").toFixed(3) : null,
    // the top picks as the basket the page advises, against the average stock
    basket: scoreBaskets(baskets),
  };
}

module.exports = { record, summary, sameRanking, orderBefore, placeSince, comparable, orderOf, scoreRanking, scoreBaskets, separateMonths, keep, merge, cloudCopy, cloudFromEnv };
