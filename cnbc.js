/**
 * Backup prices from CNBC, used only when Yahoo Finance does not answer.
 * No API key; like Yahoo's, these endpoints are public but unofficial.
 *
 *  - latest: today's price and the close before it, all stocks in one request
 *  - fetchHistory: 10 years of daily bars, for a start with no Yahoo history
 *
 * Compared with Yahoo on 2026-12-23 over 10 years and 124 symbols: live prices
 * within 0.05%, daily closes the same except around special dividends and
 * spin-offs, which CNBC does not adjust for. It has no dividend-adjusted close
 * either, so its history is a last resort.
 */

const { httpGet, sleep, mapWithConcurrency, isHoliday } = require("./yahoo.js");

const NAME = "CNBC";
const YEARS = 10;
const SPLIT_YEARS = 2; // how far back splits matter (filings, price targets)
const JUMP = 0.4; // a one-day move this big is more likely an unadjusted spin-off than a real one
const PARALLEL = 4; // its history service fails under more
const LATE = 16.5; // a "last" stamped after this hour may be an after-hours price

const toCnbc = (s) => s.replace("-", ".");
const num = (v) => {
  const x = typeof v === "string" ? +v.replace(/,/g, "") : v;
  return Number.isFinite(x) && x > 0 ? x : null;
};

// ---------- New York time ----------

const NY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

/** {day: "YYYY-MM-DD", hour: 9.5} in New York at a moment given in ms. */
function newYork(ms) {
  const p = Object.fromEntries(NY.formatToParts(ms).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour + p.minute / 60 };
}

/** Epoch seconds of an hour of the day in New York. */
function nyEpoch(day, hour) {
  const utc = Date.parse(day + "T00:00:00Z") + hour * 3600e3;
  const summer = utc + 4 * 3600e3;
  return (newYork(summer).hour === hour ? summer : utc + 5 * 3600e3) / 1000;
}

const isTradingDay = (iso) => new Date(iso + "T12:00:00Z").getUTCDay() % 6 > 0 && !isHoliday(iso);

function tradingDayBefore(iso) {
  let t = Date.parse(iso + "T12:00:00Z");
  do t -= 864e5;
  while (!isTradingDay(new Date(t).toISOString().slice(0, 10)));
  return new Date(t).toISOString().slice(0, 10);
}

// ---------- requests ----------

async function getJson(url, retries = 2) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt) await sleep(500 * 2 ** attempt);
    try {
      const res = await httpGet(url, { timeout: 15000 });
      if (res.status === 200) return JSON.parse(res.body);
      last = new Error(`${NAME} HTTP ${res.status}`);
      if (res.status !== 429 && res.status < 500) break;
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

const stamp = (iso) => iso.replace(/-/g, "") + "000000";

/** Daily bars [{date, close, low, volume}] from one day through another. */
async function bars(symbol, from, to, kind = "adjusted") {
  let json;
  for (let attempt = 0; ; attempt++) {
    // a passing failure is repeated for the same address, so a retry asks for a day more
    const end = new Date(Date.parse(to) + attempt * 864e5).toISOString().slice(0, 10);
    const url = `https://ts-api.cnbc.com/harmony/app/bars/${encodeURIComponent(toCnbc(symbol))}/1D/${stamp(from)}/${stamp(end)}/${kind}/EST5EDT.json`;
    json = await getJson(url, 0).catch((e) => ({ statusMessage: e.message }));
    // failures arrive as 200 with a status message
    if (json?.barData || attempt === 3 || /not found/i.test(json?.statusMessage || "")) break;
    await sleep(700 * 2 ** attempt + Math.random() * 300);
  }
  const rows = (json?.barData?.priceBars || [])
    .map((b) => ({
      date: String(b.tradeTime).replace(/^(\d{4})(\d\d)(\d\d).*$/, "$1-$2-$3"),
      close: num(b.close),
      low: num(b.low),
      volume: num(b.volume) || 0,
    }))
    .filter((b) => b.close && /^\d{4}-\d\d-\d\d$/.test(b.date));
  if (!rows.length) throw new Error(`no ${NAME} history for ${symbol}`);
  return { name: json.barData.companyName || symbol, rows };
}

/** One quote as {day, price, low, prev, volume, quote}, or null when it cannot be trusted. */
function readQuote(q, now = Date.now()) {
  if (!q || q.code !== 0 || (q.currencyCode && q.currencyCode !== "USD")) return null;
  const price = num(q.last);
  let prev = num(q.previous_day_closing);
  // the change is measured from the close before; after hours that field may already have moved on a day
  const change = q.change === "UNCH" ? 0 : parseFloat(String(q.change).replace(/,/g, ""));
  if (price && prev && Number.isFinite(change) && Math.abs(price - change - prev) > 0.02 + price * 0.001) prev = num(+(price - change).toFixed(4));
  const said = String(q.last_time);
  const time = /^\d{4}-\d\d-\d\d$/.test(said)
    ? nyEpoch(said, 16) * 1000 // a day without an hour: its close
    : Date.parse(said.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  if (!price || !prev || !Number.isFinite(time) || time > now + 6e5) return null;
  const { day, hour } = newYork(time);
  // only a price from regular trading is that day's price
  if (!isTradingDay(day) || hour < 9.5 || hour > LATE) return null;
  const low = num(q.low);
  const today = newYork(now).day;
  const session = isTradingDay(today) ? today : day;
  return {
    day,
    price,
    prev,
    low: low && low <= price ? low : price,
    volume: num(q.volume) || 0,
    name: q.name || null,
    quote: {
      price,
      time: Math.floor(time / 1000),
      sessionStart: nyEpoch(session, 9.5),
      sessionEnd: nyEpoch(session, 16),
      gmtoffset: Math.round((Date.parse(day + "T00:00:00Z") / 1000 + 12 * 3600 - nyEpoch(day, 12))),
      fiftyTwoWeekHigh: num(q.yrhiprice),
      fiftyTwoWeekLow: num(q.yrloprice),
    },
  };
}

/** Quotes of many symbols in one request: {SYMBOL: readQuote()}. */
async function quotes(symbols, now = Date.now()) {
  const json = await getJson(
    "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=" +
      encodeURIComponent(symbols.map(toCnbc).join("|")) +
      "&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json"
  );
  const list = [].concat(json?.FormattedQuoteResult?.FormattedQuote || []);
  const by = new Map(list.map((q) => [q.symbol, q]));
  const out = {};
  for (const s of symbols) {
    const r = readQuote(by.get(toCnbc(s)), now);
    if (r) out[s] = r;
  }
  return out;
}

/**
 * Bars before the quote's day, with the close before it taken from the quote.
 * The service sometimes lacks a day: that one is added, never written over another.
 */
function completed(rows, q) {
  const out = rows.filter((b) => b.date < q.day).map((b) => ({ ...b }));
  const last = out.at(-1);
  const prevDay = tradingDayBefore(q.day);
  if (!last || last.date > prevDay) return out;
  if (last.date === prevDay) {
    if (q.prev !== q.price) last.close = q.prev; // equal: it may already be the quote's own day
  } else if (last.date < tradingDayBefore(prevDay)) {
    return []; // more than one day is missing, and only one can be filled
  } else if (Math.abs(q.prev / last.close - 1) > 0.0005) {
    out.push({ date: prevDay, close: q.prev, low: null, volume: last.volume });
  } // else the same close again: the exchange was shut that day
  return out;
}

/**
 * The latest days of each stock in the shape Yahoo's 5-day answer has, ready to
 * be merged into its history. held: {SYMBOL: last complete day in hand}. The day before
 * comes as a close only (volume and low null): it is there to check that the
 * two sources agree. Where more days are missing, daily bars fill them.
 */
async function latest(held) {
  const got = await quotes(Object.keys(held));
  const out = {};
  const behind = [];
  const build = (s, q, before) => ({
    symbol: s,
    name: null, // keep the one in hand
    dates: [...before.map((b) => b.date), q.day],
    closes: [...before.map((b) => b.close), q.price],
    lows: [...before.map((b) => (b.low > b.close ? b.close : b.low)), q.low],
    volumes: [...before.map((b) => b.volume), q.volume],
    quote: q.quote,
    from: NAME,
  });
  for (const [s, q] of Object.entries(got)) {
    const prevDay = tradingDayBefore(q.day);
    if (held[s] > q.day) continue; // older than what is in hand
    if (held[s] >= prevDay) out[s] = build(s, q, [{ date: prevDay, close: q.prev, low: null, volume: null }]);
    else behind.push(s);
  }
  await mapWithConcurrency(behind, PARALLEL, async (s) => {
    const q = got[s];
    const before = completed((await bars(s, held[s], q.day)).rows, q);
    // without the day in hand nothing shows that the two sources agree
    if (before[0]?.date !== held[s]) return;
    out[s] = build(s, q, before);
  });
  return out;
}

/** Splits, read from where unadjusted and adjusted prices part: [{date, ratio}]. */
function readSplits(adjusted, unadjusted) {
  const raw = new Map(unadjusted.map((b) => [b.date, b.close]));
  const out = [];
  let prev = null;
  for (const b of adjusted) {
    if (!raw.has(b.date)) continue;
    const r = raw.get(b.date) / b.close;
    if (prev && Math.abs(prev / r - 1) > 0.02) {
      const exact = prev / r;
      const near = [1, 2].map((k) => Math.round(exact * k) / k).find((x) => x > 0 && Math.abs(x / exact - 1) < 0.005);
      const inverse = Math.round(1 / exact);
      const ratio = near || (Math.abs(inverse * exact - 1) < 0.005 ? 1 / inverse : +exact.toFixed(4));
      out.push({ date: b.date, ratio });
    }
    prev = r;
  }
  return out;
}

/** Only the part after the last jump that looks like an unadjusted spin-off. */
function afterLastJump(rows) {
  let from = 0;
  for (let i = 1; i < rows.length; i++) if (Math.abs(rows[i].close / rows[i - 1].close - 1) > JUMP) from = i;
  return rows.slice(from);
}

/** 10 years of daily bars plus the latest quote, in the shape of yahoo.js's fetchHistory. */
async function fetchHistory(symbol, q, now = Date.now()) {
  const day = (years) => new Date(now - years * 365.25 * 864e5).toISOString().slice(0, 10);
  const end = new Date(now + 864e5).toISOString().slice(0, 10);
  const [all, raw] = [await bars(symbol, day(YEARS), end), await bars(symbol, day(SPLIT_YEARS), end, "unadjusted")];
  const rows = afterLastJump(completed(all.rows, q));
  if (!rows.length) throw new Error(`no ${NAME} history for ${symbol}`);
  rows.push({ date: q.day, close: q.price, low: q.low, volume: q.volume });
  const closes = rows.map((b) => b.close);
  return {
    symbol,
    name: all.name,
    dates: rows.map((b) => b.date),
    closes,
    adj: [...closes], // dividends are not known here
    lows: rows.map((b) => (b.low && b.low <= b.close ? b.low : b.close)),
    volumes: rows.map((b) => b.volume),
    splits: readSplits(all.rows, raw.rows),
    empty: [],
    hole: null,
    quote: q.quote,
    from: NAME,
  };
}

/** Full histories of many stocks: [history | {error, symbol}]. */
async function fetchAll(symbols) {
  const got = await quotes(symbols);
  return mapWithConcurrency(symbols, PARALLEL, (s) => {
    if (!got[s]) throw new Error(`no ${NAME} quote for ${s}`);
    return fetchHistory(s, got[s]);
  });
}

// ---------- does it answer from here? ----------

let checked = null; // {ok, at, error}

/** One small request, so /api/health can tell whether the backup is reachable. */
async function check() {
  const at = new Date().toISOString();
  try {
    const got = await getJson(
      "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=SPY&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json"
    );
    const q = [].concat(got?.FormattedQuoteResult?.FormattedQuote || [])[0];
    checked = q?.code === 0 && num(q.last) ? { ok: true, at } : { ok: false, at, error: "unexpected answer" };
  } catch (e) {
    checked = { ok: false, at, error: e.message };
  }
  return checked;
}

module.exports = { NAME, latest, fetchAll, check, checked: () => checked, readQuote, completed, readSplits, afterLastJump, tradingDayBefore, newYork, nyEpoch };
