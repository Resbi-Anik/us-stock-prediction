/**
 * Shared Yahoo Finance client — zero dependencies, no API key.
 *
 *  - httpGet: redirects + cookie capture
 *  - getJson: JSON GET with retry/backoff and query1 <-> query2 host failover
 *  - getSession: the cookie + crumb handshake quoteSummary needs
 *  - fetchHistory: daily bars (split-adjusted close, dividend-adjusted close,
 *    volume, split events) plus the live quote/session metadata
 */

const https = require("https");

// NOTE: Yahoo answers 429 to a full fake-Chrome UA coming from a Node HTTP/1.1
// client; this shorter signature is accepted.
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";
const SESSION_TTL_MS = 6 * 60 * 60 * 1000; // cookie+crumb lifetime

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpGet(url, { cookie, maxRedirects = 3, collect, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          "User-Agent": UA,
          Accept: "*/*",
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout,
      },
      (res) => {
        const setCookies = res.headers["set-cookie"] || [];
        if (collect) {
          for (const c of setCookies) {
            const kv = c.split(";")[0];
            collect.set(kv.split("=")[0], kv);
          }
        }
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location &&
          maxRedirects > 0
        ) {
          res.resume();
          let next;
          try {
            next = new URL(res.headers.location, url).toString();
          } catch {
            reject(new Error("bad redirect"));
            return;
          }
          resolve(httpGet(next, { cookie, maxRedirects: maxRedirects - 1, collect, timeout }));
          return;
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") })
        );
        res.on("error", reject);
        res.on("aborted", () => reject(new Error("connection closed early")));
      }
    );
    // `timeout` only covers silence; a trickling answer must end too
    const overall = setTimeout(() => req.destroy(new Error("timeout")), timeout * 2);
    req.on("close", () => clearTimeout(overall));
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

/**
 * GET + JSON.parse with retries. Transient failures (network, timeout, 429,
 * 5xx) back off and alternate between Yahoo's two query hosts; other statuses
 * fail fast.
 */
async function getJson(url, { cookie, retries = 2 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const u =
      attempt % 2 === 1 ? url.replace("//query1.", "//query2.") : url;
    try {
      const res = await httpGet(u, { cookie });
      if (res.status === 200) return JSON.parse(res.body);
      lastErr = new Error(`HTTP ${res.status}`);
      lastErr.status = res.status;
      if (res.status !== 429 && res.status < 500) break;
    } catch (e) {
      lastErr = e;
    }
    if (attempt < retries) await sleep(400 * 2 ** attempt + Math.random() * 250);
  }
  throw lastErr;
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i], i);
      } catch (e) {
        results[i] = { error: e.message || String(e), symbol: items[i] };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// ---------- cookie + crumb session ----------

let session = null; // { cookie, crumb, at }
let sessionInflight = null;

async function handshake() {
  const jar = new Map();
  // fc.yahoo.com answers 404 but sets the auth cookie we need
  await httpGet("https://fc.yahoo.com", { collect: jar }).catch(() => {});
  const cookie = [...jar.values()].join("; ");
  if (!cookie) throw new Error("no yahoo cookie");
  const res = await httpGet("https://query1.finance.yahoo.com/v1/test/getcrumb", { cookie });
  const crumb = (res.body || "").trim();
  if (res.status !== 200 || !crumb || crumb.includes("<") || crumb.length > 30) {
    throw new Error("no yahoo crumb");
  }
  session = { cookie, crumb, at: Date.now() };
  return session;
}

function getSession(force = false) {
  if (!force && session && Date.now() - session.at < SESSION_TTL_MS) {
    return Promise.resolve(session);
  }
  if (!sessionInflight) {
    sessionInflight = handshake().finally(() => {
      sessionInflight = null;
    });
  }
  return sessionInflight;
}

/** quoteSummary modules for one symbol, or null when unavailable. */
async function quoteSummary(symbol, modules) {
  let s = await getSession();
  const url = () =>
    `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}` +
    `?modules=${modules.join(",")}&crumb=${encodeURIComponent(s.crumb)}`;
  let res = await httpGet(url(), { cookie: s.cookie });
  if (res.status === 401 || res.status === 403) {
    s = await getSession(true); // crumb expired -> one re-handshake
    res = await httpGet(url(), { cookie: s.cookie });
  }
  if (res.status === 429 || res.status >= 500) {
    await sleep(700 + Math.random() * 400);
    res = await httpGet(url().replace("//query1.", "//query2."), { cookie: s.cookie });
  }
  if (res.status !== 200) return null;
  return JSON.parse(res.body)?.quoteSummary?.result?.[0] || null;
}

// ---------- price history ----------

const isoDay = (tsSec) => new Date(tsSec * 1000).toISOString().slice(0, 10);

/**
 * Daily bars for one symbol.
 *
 *  closes  — split-adjusted close (what a quote screen shows)
 *  adj     — split- AND dividend-adjusted close (total return; used for every
 *            return/feature calculation so dividend payers aren't penalised)
 *  lows    — split-adjusted intraday low (how far below entry a stock traded)
 *  splits  — [{date, ratio}] inside the range (to restate old price targets)
 *  quote   — live price + regular-session window, for market-state / partial-bar
 *            detection
 */
async function fetchHistory(symbol, range = "10y") {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
    `?range=${range}&interval=1d&events=splits`;
  const json = await getJson(url);
  const result = json?.chart?.result?.[0];
  if (!result || !result.timestamp) throw new Error(`no data for ${symbol}`);
  return readHistory(symbol, result);
}

/** One chart answer as daily bars. */
function readHistory(symbol, result) {
  const m = result.meta || {};
  const quoteDay = m.regularMarketTime && m.regularMarketPrice > 0 ? isoDay(m.regularMarketTime) : null;
  const q = result.indicators.quote[0];
  const adjArr = result.indicators.adjclose?.[0]?.adjclose;
  const dates = [];
  const closes = [];
  const adj = [];
  const lows = [];
  const volumes = [];
  for (let i = 0; i < result.timestamp.length; i++) {
    const d = isoDay(result.timestamp[i]);
    // for hours after the close Yahoo leaves that day's bar without a close;
    // the quote already has it
    const c = q.close[i] ?? (d === quoteDay ? m.regularMarketPrice : null);
    if (c == null || !(c > 0)) continue;
    if (dates.length && dates[dates.length - 1] === d) {
      // duplicate bar for the same session (Yahoo sometimes appends the live
      // quote as an extra row) -> keep the later one
      dates.pop(); closes.pop(); adj.pop(); lows.pop(); volumes.pop();
    }
    dates.push(d);
    closes.push(c);
    const a = adjArr ? adjArr[i] : null;
    adj.push(a != null && a > 0 ? a : c);
    const lo = q.low?.[i];
    lows.push(lo > 0 && lo <= c ? lo : c);
    volumes.push(q.volume[i] || 0);
  }
  if (!dates.length) throw new Error(`empty history for ${symbol}`);
  const reg = m.currentTradingPeriod?.regular || null;
  const splits = Object.values(result.events?.splits || {})
    .filter((e) => e.numerator > 0 && e.denominator > 0)
    .map((e) => ({ date: isoDay(e.date), ratio: e.numerator / e.denominator }));
  return {
    symbol,
    name: m.longName || m.shortName || symbol,
    dates,
    closes,
    adj,
    lows,
    volumes,
    splits,
    quote: {
      price: m.regularMarketPrice ?? closes[closes.length - 1],
      time: m.regularMarketTime ?? null, // epoch seconds of the last trade
      sessionStart: reg?.start ?? null,
      sessionEnd: reg?.end ?? null,
      gmtoffset: m.gmtoffset ?? -18000,
      fiftyTwoWeekHigh: m.fiftyTwoWeekHigh ?? null,
      fiftyTwoWeekLow: m.fiftyTwoWeekLow ?? null,
    },
  };
}

module.exports = {
  UA,
  sleep,
  httpGet,
  getJson,
  mapWithConcurrency,
  getSession,
  quoteSummary,
  fetchHistory,
  readHistory,
  isoDay,
};
