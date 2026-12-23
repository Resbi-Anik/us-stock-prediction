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
 * Storage: one JSON file in the data directory (see store.js).
 */

const store = require("./store.js");
const { spearman } = require("./engine.js");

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

/** Record the ranking for one trading day; `live` = its session is still open. */
function record(asOfDate, stocks, { live = false } = {}) {
  if (!asOfDate || !stocks || !stocks.length) return;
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
  if (snapshots !== data.snapshots) store.writeJson(FILE, { ...data, snapshots });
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

module.exports = { record, summary, scoreRanking, keep };
