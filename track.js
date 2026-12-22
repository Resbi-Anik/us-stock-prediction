/**
 * Live, forward-only track record.
 *
 * Each trading day the screener snapshots its ranking: for every stock, the
 * lean it showed, the final (live-tilted) score and the validated score before
 * the live tilt. A snapshot is rewritten on every refresh of the same trading
 * day, so what is kept is the ranking as it stood at that day's close.
 *
 * Scoring is HONEST and forward-only: a snapshot matures once 21 further
 * trading days of prices exist, and is then scored from the dividend-adjusted
 * price history itself (close of the snapshot day -> close 21 bars later). No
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

/** Record (or refresh) the snapshot for one trading day. */
function record(asOfDate, stocks) {
  if (!asOfDate || !stocks || !stocks.length) return;
  const data = load();
  const snap = {
    date: asOfDate,
    picks: stocks.map((s) => ({
      sym: s.symbol,
      price: s.price,
      verdict: s.verdict,
      c: s.compositeScore, // final score shown (validated + live tilt)
      v: s.validatedPct, // validated score before the live tilt
    })),
  };
  const i = data.snapshots.findIndex((s) => s.date === asOfDate);
  if (i >= 0) data.snapshots[i] = snap;
  else data.snapshots.push(snap);
  data.snapshots.sort((a, b) => (a.date < b.date ? -1 : 1));
  if (data.snapshots.length > MAX_SNAPSHOTS) {
    data.snapshots = data.snapshots.slice(-MAX_SNAPSHOTS);
  }
  store.writeJson(FILE, data);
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
 * forwardReturn(symbol, date) -> the stock's return over the horizon starting
 * at that date's close, or null while it has not matured.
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
      const ret = forwardReturn(p.sym, S.date);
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

module.exports = { record, summary, scoreRanking };
