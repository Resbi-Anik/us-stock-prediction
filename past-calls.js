/**
 * Every "Buy" the page has shown, and what became of it — no dependencies.
 *
 * WHOSE CALLS
 *
 *   What is a buy depends on what someone holds. Here it is what a reader who
 *   held nothing was shown: a stock is bought on the first day it is in the top
 *   `n` of the tested ranking, unless its earlier call is still open. It is
 *   looked at after a month of trading days, like the tested routine, and sold
 *   when it is then no longer in the top `keepTop` of that day; else it is
 *   kept for another month. When it is not ranked on that day (its prices were
 *   missing), the next day on which it is counts.
 *
 * AT WHICH PRICE
 *
 *   One that could be had: the close of the day when the ranking was made while
 *   the market was open (`live`), else the next close. Returns include dividends
 *   and share splits. No trading costs are taken off.
 *
 *   A call is never left out because it did badly: a stock without prices today
 *   is listed without a result. Only the days ranked as today are used
 *   (sameRanking in track.js); the others are counted.
 */

const { barOf, splitsSince, averageOver, firstFrom } = require("./holdings.js");
const { orderOf } = require("./track.js");

const INDEX = "SPY"; // the S&P 500 fund
const MAX_SHOWN = 300;

const pct = (v) => (Number.isFinite(v) ? +(v * 100).toFixed(2) : null);
const mean = (a) => (a.length ? +(a.reduce((s, v) => s + v, 0) / a.length).toFixed(2) : null);

/** The return from one day to another, or to the latest price without one; null without prices. */
function between(s, from, to = null) {
  const i = s ? barOf(s, from) : -1;
  if (i < 0) return null;
  return pct(s.adj[to ? barOf(s, to) : s.adj.length - 1] / s.adj[i] - 1);
}

/** What some calls came to, on average: { n, judged, retPct, avgPct, beat, indexPct }. */
function totalsOf(calls) {
  const judged = calls.filter((c) => c.retPct != null && c.avgPct != null);
  const indexed = judged.filter((c) => c.indexPct != null);
  return {
    n: calls.length,
    judged: judged.length,
    retPct: mean(judged.map((c) => c.retPct)),
    avgPct: mean(judged.map((c) => c.avgPct)),
    beat: judged.filter((c) => c.retPct > c.avgPct).length,
    indexPct: indexed.length === judged.length ? mean(indexed.map((c) => c.indexPct)) : null,
  };
}

/**
 *   snapshots  the days on file (track.js), oldest first, only those ranked as now
 *   calendar   every trading day so far, oldest first
 *   seriesOf   (symbol) -> its price history, or null
 *   stocks     the histories of every stock that can be ranked: the average is theirs
 *   n, horizon the tested routine's;  keepTop  for a day that did not record its own
 *
 * Returns { since, days, calls: [{ symbol, place, day, price, retPct, avgPct,
 * indexPct, sold: { day, price, place } | null }], open, closed }, the newest
 * calls first. `day` and `price` are null while the first price that could be
 * had is still to come.
 */
function pastCalls({ snapshots, calendar, seriesOf, stocks, n, keepTop, horizon }) {
  const calls = [];
  const open = new Map();
  for (const snap of snapshots) {
    // the trading day whose close could be had
    const at = firstFrom(calendar, snap.date) + (snap.live ? 0 : 1);
    const order = orderOf(snap);
    if (order.length < 2 * n) continue;
    const place = new Map(order.map((s, i) => [s, i + 1]));
    for (const c of [...open.values()]) {
      if (at < c.look) continue;
      const now = place.get(c.symbol);
      if (!now) continue;
      if (now <= (snap.keepTop || keepTop)) while (c.look <= at) c.look += horizon;
      else {
        c.out = { at, place: now };
        open.delete(c.symbol);
      }
    }
    for (const symbol of order.slice(0, n)) {
      if (open.has(symbol)) continue;
      const c = { symbol, place: place.get(symbol), at, look: at + horizon, out: null };
      open.set(symbol, c);
      calls.push(c);
    }
  }

  const averages = new Map();
  const average = (from, to) => {
    const key = `${from}|${to}`;
    if (!averages.has(key)) averages.set(key, averageOver(stocks, from, to));
    return averages.get(key);
  };
  const index = seriesOf(INDEX);
  const quoted = (s, day) => {
    const i = s ? barOf(s, day) : -1;
    return i < 0 ? null : +(s.closes[i] * splitsSince(s, i)).toFixed(2);
  };
  const told = calls.map((c) => {
    const s = seriesOf(c.symbol);
    const day = calendar[c.at] ?? null;
    const until = c.out ? calendar[c.out.at] ?? null : null;
    return {
      symbol: c.symbol,
      place: c.place,
      day,
      price: day && quoted(s, day),
      retPct: day && between(s, day, until),
      avgPct: day && average(day, until),
      indexPct: day && between(index, day, until),
      sold: c.out ? { day: until, price: until && quoted(s, until), place: c.out.place } : null,
    };
  });
  told.reverse();
  return {
    since: snapshots[0]?.date ?? null,
    days: snapshots.length,
    open: totalsOf(told.filter((c) => !c.sold)),
    closed: totalsOf(told.filter((c) => c.sold)),
    calls: told.slice(0, MAX_SHOWN),
  };
}

module.exports = { pastCalls, totalsOf, MAX_SHOWN };
