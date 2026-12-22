/**
 * SEC EDGAR — company financials straight from the filings themselves.
 *
 * Every number a listed US company reports (10-K annual, 10-Q quarterly) is
 * published by the SEC as structured data, and every fact carries the date it
 * was FILED. That makes this the one fundamentals source that is both official
 * and point-in-time: the app can rebuild exactly what was publicly known on
 * any past day, so the signal can be back-tested honestly (see engine.js).
 *
 * Endpoints (free, no key)
 *   www.sec.gov/files/company_tickers.json        ticker -> CIK
 *   data.sec.gov/api/xbrl/companyfacts/CIK#.json  all reported facts
 *   data.sec.gov/submissions/CIK#.json            list of filings
 *
 * The SEC requires automated clients to identify themselves with a contact
 * address, and asks for at most 10 requests a second. The address is read
 * from the SEC_CONTACT_EMAIL setting and sent only to sec.gov; without it this
 * whole layer stays off and the app works on everything else.
 *
 * WHAT IT IS USED FOR — AND WHAT IT IS NOT
 *
 * Shown: each company's sales, profit, margins, cash flow, valuation and
 * buybacks as filed, plus its latest reports and announcements with links.
 *
 * Not ranked on. Rebuilt point-in-time and run through the engine's own
 * walk-forward test (7 test years, 2019-11 -> 2026-11, sector-neutral):
 *
 *   signal                              rank IC   t
 *   value (earnings, cash, book, sales)  -0.006  -0.2
 *   quality (profitability, returns)     -0.011  -1.0
 *   growth (sales, profit)               +0.014  +0.7
 *   conservative (low asset growth,
 *     buybacks, low accruals)            +0.004  +0.3
 *   price model alone                    +0.026  +2.4
 *   price model + all 15 ratios          +0.019  +1.7   (worse)
 *
 * Nothing was significant at 1, 3, 6 or 12 months. That is what the research
 * says to expect of 126 of the most closely followed companies over a period
 * when expensive growth stocks kept winning; it is not evidence that
 * fundamentals never matter. So the figures inform the reader, not the rank.
 */

const https = require("https");
const zlib = require("zlib");
const store = require("./store.js");
const { mapWithConcurrency, sleep } = require("./yahoo.js");

const FACTS_FILE = "edgar-facts.json";
const FACTS_TTL_MS = 24 * 60 * 60 * 1000; // filings arrive quarterly; daily is plenty
const FIRST_YEAR = 2014; // keep facts for periods ending from here on
const CONCURRENCY = 1; // a company file can be tens of MB unpacked: one at a time keeps memory flat
const REQUEST_GAP_MS = 120; // stay well under the SEC's 10 requests a second
const RETRY_MS = 60 * 60 * 1000; // after a failed download
const DAY_MS = 86400000;
const STALE_DAYS = 120; // a figure this far behind the latest report is not used

// The same line item is tagged differently across companies and years, so
// each concept lists its tags in order of preference and they are merged.
const FLOW_TAGS = {
  revenue: [
    "RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet",
    "RevenueFromContractWithCustomerIncludingAssessedTax", "RevenuesNetOfInterestExpense",
    "SalesRevenueGoodsNet", "RegulatedAndUnregulatedOperatingRevenue", "SalesRevenueServicesNet",
  ],
  // profit belonging to ordinary shareholders (after preferred dividends) when
  // a company reports it, otherwise net profit
  netIncome: ["NetIncomeLossAvailableToCommonStockholdersBasic", "NetIncomeLoss", "ProfitLoss"],
  grossProfit: ["GrossProfit"],
  costOfRevenue: ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"],
  opIncome: ["OperatingIncomeLoss"],
  cfo: [
    "NetCashProvidedByUsedInOperatingActivities",
    "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
  ],
  capex: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
};
const STOCK_TAGS = {
  assets: ["Assets"],
  liabilities: ["Liabilities"],
  equity: ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
};
const SHARE_TAGS = [
  "WeightedAverageNumberOfDilutedSharesOutstanding",
  "WeightedAverageNumberOfSharesOutstandingBasic",
];

// Reported share counts are in a different class from the traded ticker:
// Berkshire reports Class A equivalents, and one A share = 1,500 B shares.
const SHARE_SCALE = { "BRK-B": 1500 };

// A reorganisation gives a company a new SEC registration and its history
// stays under the old one; these are read too and joined on.
const PREDECESSOR_CIKS = {
  XOM: [34088], // Exxon Mobil Corp before the holding-company change
  BLK: [1364742], // BlackRock before the 2024 re-registration
  DIS: [1001039], // Disney before the 2019 Fox deal
  AVGO: [1649338], // Broadcom Ltd before the 2018 move to the US
};

/** Results of the back-test described at the top of this file (shown in the app). */
const FUND_STUDY = {
  asOf: "2026-12",
  from: "2019-11",
  through: "2026-11",
  years: 7,
  ratios: 15,
  // rank correlation with the next month's sector-relative return, and its t-stat
  value: { ic: -0.006, t: -0.2 },
  quality: { ic: -0.011, t: -1.0 },
  growth: { ic: 0.014, t: 0.7 },
  conservative: { ic: 0.004, t: 0.3 },
  rankIc: { model: 0.026, withFundamentals: 0.019 },
  horizonsMonths: [1, 3, 6, 12],
};

const contact = () => (process.env.SEC_CONTACT_EMAIL || "").trim();
const enabled = () => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact());

// ---------- parsing: raw companyfacts -> compact facts ----------

const dayNum = (iso) => Math.round(Date.parse(iso + "T00:00:00Z") / DAY_MS);
const isoOf = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const FORMS = new Set(["10-K", "10-Q", "10-K/A", "10-Q/A", "20-F", "40-F"]);

/**
 * One concept across its candidate tags -> [[start|0, end, value, filed]] in
 * day numbers, one row per period, keeping the FIRST time each period was
 * reported (later filings repeat old periods as comparatives; using the first
 * keeps the date the number actually became public).
 */
function mergeTags(gaap, tags, unit, { largest = false } = {}) {
  const seen = new Map();
  const minEnd = dayNum(FIRST_YEAR + "-01-01");
  tags.forEach((tag, priority) => {
    const rows = gaap[tag]?.units?.[unit];
    if (!rows) return;
    const first = new Map(); // this tag's first report of each period
    for (const r of rows) {
      if (!r.end || !r.filed || r.val == null || !FORMS.has(r.form)) continue;
      const e = dayNum(r.end);
      if (e < minEnd) continue;
      const s = r.start ? dayNum(r.start) : 0;
      const f = dayNum(r.filed);
      const key = s + ":" + e;
      const prev = first.get(key);
      if (!prev || f < prev[3]) first.set(key, [s, e, r.val, f, priority]);
    }
    for (const [key, row] of first) {
      const prev = seen.get(key);
      // The earliest filing always wins, whichever tag it used: a company that
      // switches tags re-reports old periods under the new one a year later,
      // and that must not push back the date the number became public. Within
      // one filing the preferred tag wins — except for revenue, where the
      // LARGEST does: some companies tag only part of their sales with the
      // preferred tag (a REIT's non-lease income), and total revenue is by
      // definition the biggest.
      const better =
        !prev || row[3] < prev[3] || (row[3] === prev[3] && largest && row[2] > prev[2]);
      if (better) seen.set(key, row);
    }
  });
  return [...seen.values()].map((r) => r.slice(0, 4)).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/** Share counts implied by profit / earnings-per-share for the same period. */
function impliedShares(gaap, netIncome) {
  const eps = mergeTags(gaap, ["EarningsPerShareDiluted", "EarningsPerShareBasic"], "USD/shares");
  const ni = new Map(netIncome.map((r) => [r[0] + ":" + r[1], r]));
  const out = [];
  for (const e of eps) {
    const n = ni.get(e[0] + ":" + e[1]);
    if (!n || Math.abs(e[2]) < 0.25) continue; // too small to divide by precisely
    const shares = n[2] / e[2];
    if (shares > 0) out.push([e[0], e[1], shares, Math.max(e[3], n[3])]);
  }
  return out;
}

/**
 * Reported share counts, made usable:
 *  - some companies file them in thousands or millions ("711" for 711 million);
 *    the unit is recovered by comparing with profit / earnings-per-share;
 *  - periods with no reported count (several share classes, or a tag the
 *    company dropped) are filled with the implied one.
 */
function reconcileShares(reported, implied) {
  const key = (r) => r[0] + ":" + r[1];
  const imp = new Map(implied.map((r) => [key(r), r]));
  const votes = new Map();
  const scaleOf = (r) => {
    const m = imp.get(key(r));
    if (!m || !(r[2] > 0)) return null;
    const q = m[2] / r[2];
    for (const k of [1, 1e3, 1e6]) if (q / k > 0.5 && q / k < 2) return k;
    return null;
  };
  for (const r of reported) {
    const k = scaleOf(r);
    if (k) votes.set(k, (votes.get(k) || 0) + 1);
  }
  let usual = 1;
  for (const [k, n] of votes) if (n > (votes.get(usual) || 0)) usual = k;
  const fixed = reported.map((r) => {
    const k = scaleOf(r) || usual;
    return k === 1 ? r : [r[0], r[1], r[2] * k, r[3]];
  });
  const have = new Set(fixed.map(key));
  return [...fixed, ...implied.filter((r) => !have.has(key(r)))].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/** Raw companyfacts JSON -> the compact form kept in memory and on disk. */
function extractFacts(json) {
  const gaap = json?.facts?.["us-gaap"] || {};
  const out = { flows: {}, stocks: {}, shares: [] };
  for (const [k, tags] of Object.entries(FLOW_TAGS)) {
    out.flows[k] = mergeTags(gaap, tags, "USD", { largest: k === "revenue" });
  }
  for (const [k, tags] of Object.entries(STOCK_TAGS)) out.stocks[k] = mergeTags(gaap, tags, "USD");
  out.shares = reconcileShares(
    mergeTags(gaap, SHARE_TAGS, "shares"),
    impliedShares(gaap, out.flows.netIncome)
  );
  return out;
}

/** Join two companies' compact facts, keeping the first report of each period. */
function mergeFacts(a, b) {
  const join = (x = [], y = []) => {
    const seen = new Map();
    for (const r of [...x, ...y]) {
      const key = r[0] + ":" + r[1];
      const prev = seen.get(key);
      if (!prev || r[3] < prev[3]) seen.set(key, r);
    }
    return [...seen.values()].sort((p, q) => p[1] - q[1] || p[0] - q[0]);
  };
  const out = { flows: {}, stocks: {}, shares: join(a.shares, b.shares) };
  for (const k of Object.keys(FLOW_TAGS)) out.flows[k] = join(a.flows[k], b.flows[k]);
  for (const k of Object.keys(STOCK_TAGS)) out.stocks[k] = join(a.stocks[k], b.stocks[k]);
  return out;
}

// ---------- point-in-time arithmetic ----------

const near = (a, b, tol) => Math.abs(a - b) <= tol;

/**
 * Single-quarter values from whatever a company reports. Income statements
 * give quarters directly but only the full year for Q4; cash-flow statements
 * give only year-to-date totals. Both are resolved by differencing two periods
 * that share a start date. Returns [{end, v, f}] with f = the day the quarter
 * became knowable (the later of the two filings it needed).
 */
function quarterly(rows) {
  const q = new Map(); // end -> {end, v, f}
  const byStart = new Map();
  for (const r of rows) {
    const len = r[1] - r[0];
    if (!r[0]) continue;
    if (len >= 80 && len <= 100) q.set(r[1], { end: r[1], v: r[2], f: r[3] });
    if (!byStart.has(r[0])) byStart.set(r[0], []);
    byStart.get(r[0]).push(r);
  }
  for (const group of byStart.values()) {
    group.sort((a, b) => a[1] - b[1]);
    for (let i = 1; i < group.length; i++) {
      const cur = group[i], prev = group[i - 1];
      const gap = cur[1] - prev[1];
      if (gap < 80 || gap > 100 || q.has(cur[1])) continue;
      q.set(cur[1], { end: cur[1], v: cur[2] - prev[2], f: Math.max(cur[3], prev[3]) });
    }
  }
  return [...q.values()].sort((a, b) => a.end - b.end);
}

/** Full-year rows [{end, v, f}] (used when four clean quarters are not available). */
function annual(rows) {
  return rows
    .filter((r) => r[0] && r[1] - r[0] >= 350 && r[1] - r[0] <= 380)
    .map((r) => ({ end: r[1], v: r[2], f: r[3] }));
}

const span = (r) => r[1] - r[0];
const isYear = (r) => span(r) >= 350 && span(r) <= 380;

/**
 * Trailing-twelve-month total knowable strictly before `day`, for the year
 * ending at the latest reported period (yearsBack = 0) or a year earlier (1).
 *
 *   TTM = last full year + this year so far - the same stretch a year ago
 *
 * which works whatever a company's quarters look like (12/12/12/16 weeks,
 * 52/53-week years) and for statements that only report year-to-date totals.
 * Falls back to four single quarters, then to the last full year.
 * rows: raw [[start, end, value, filed]]; q / y: quarterly() / annual() of them.
 */
function ttm(rows, q, y, day, yearsBack = 0) {
  const known = rows.filter((r) => r[0] && r[3] < day);
  if (!known.length) return null;
  let lastEnd = 0;
  for (const r of known) if (r[1] > lastEnd) lastEnd = r[1];
  const target = lastEnd - 365 * yearsBack;

  let ytd = null; // the longest period (up to a year) ending at the target
  for (const r of known) {
    if (!near(r[1], target, 20) || span(r) > 380) continue;
    if (!ytd || span(r) > span(ytd)) ytd = r;
  }
  if (ytd) {
    if (isYear(ytd)) return { v: ytd[2], end: ytd[1] };
    const year = known.find((r) => isYear(r) && near(r[1], ytd[0] - 1, 10));
    const prior = known.find(
      (r) => near(r[1], ytd[1] - 365, 20) && near(r[0], ytd[0] - 365, 20) && near(span(r), span(ytd), 20)
    );
    if (year && prior) return { v: year[2] + ytd[2] - prior[2], end: ytd[1] };
  }

  const qs = q.filter((x) => x.f < day && x.end <= target + 20).slice(-4);
  if (
    qs.length === 4 &&
    near(qs[3].end, target, 20) &&
    qs[3].end - qs[0].end >= 250 &&
    qs[3].end - qs[0].end <= 290
  ) {
    return { v: qs.reduce((a, x) => a + x.v, 0), end: qs[3].end };
  }
  const ys = y.filter((x) => x.f < day).sort((a, b) => a.end - b.end);
  const yr = ys[ys.length - 1 - yearsBack];
  return yr ? { v: yr.v, end: yr.end } : null;
}

/** Latest balance-sheet value knowable before `day`, or the one a year before it. */
function instant(rows, day, yearsBack = 0) {
  let best = null;
  for (const r of rows) if (r[3] < day && (!best || r[1] > best[1])) best = r;
  if (!best || !yearsBack) return best ? { v: best[2], end: best[1], f: best[3] } : null;
  let prior = null;
  for (const r of rows) {
    if (r[3] >= day || !near(r[1], best[1] - 365, 40)) continue;
    if (!prior || Math.abs(r[1] - (best[1] - 365)) < Math.abs(prior[1] - (best[1] - 365))) prior = r;
  }
  return prior ? { v: prior[2], end: prior[1], f: prior[3] } : null;
}

/** Share count from the latest period knowable before `day` (prefers the shortest period). */
function sharesAt(rows, day, yearsBack = 0) {
  const known = rows.filter((r) => r[3] < day && r[2] > 0);
  if (!known.length) return null;
  const lastEnd = Math.max(...known.map((r) => r[1])) - yearsBack * 365;
  const cands = known.filter((r) => near(r[1], lastEnd, yearsBack ? 40 : 0));
  if (!cands.length) return null;
  cands.sort((a, b) => Math.abs(a[1] - lastEnd) - Math.abs(b[1] - lastEnd) || (a[1] - a[0]) - (b[1] - b[0]));
  return { v: cands[0][2], end: cands[0][1], f: cands[0][3] };
}

/** Pre-digest a company's compact facts for repeated point-in-time lookups. */
function prepare(facts) {
  const flows = {};
  for (const [k, rows] of Object.entries(facts.flows || {})) flows[k] = { rows, q: quarterly(rows), y: annual(rows) };
  const filed = new Set();
  for (const rows of [...Object.values(facts.flows || {}), ...Object.values(facts.stocks || {})]) {
    for (const r of rows) filed.add(r[3]);
  }
  return { flows, stocks: facts.stocks || {}, shares: facts.shares || [], filedDays: [...filed].sort((a, b) => a - b) };
}

/**
 * Everything knowable about a company strictly before `day` (a day number):
 * trailing-twelve-month flows, latest balance sheet, year-ago comparatives.
 * Money in USD, shares as reported in the filing dated `sharesFiled`.
 */
function snapshot(prep, day) {
  const raw = (k, back = 0) => {
    const f = prep.flows[k];
    return f ? ttm(f.rows, f.q, f.y, day, back) : null;
  };
  const rev0 = raw("revenue"), ni0 = raw("netIncome");
  if (!rev0 && !ni0) return null;
  // A figure that has not been updated for the latest period is left out
  // rather than mixed with fresher ones (a tag the company stopped using).
  const latest = Math.max(rev0 ? rev0.end : 0, ni0 ? ni0.end : 0);
  const fresh = (x, back = 0) => (x && x.end >= latest - 365 * back - STALE_DAYS ? x : null);
  const flow = (k, back = 0) => fresh(raw(k, back), back);
  const val = (x) => (x ? x.v : null);
  const rev = fresh(rev0), ni = fresh(ni0);
  const gp = flow("grossProfit"), cost = flow("costOfRevenue");
  const sh = fresh(sharesAt(prep.shares, day));
  const shPrev = sh ? sharesAt(prep.shares, day, 1) : null;
  const assets = fresh(instant(prep.stocks.assets || [], day));
  const equity = fresh(instant(prep.stocks.equity || [], day));
  const liabilities = fresh(instant(prep.stocks.liabilities || [], day));
  return {
    periodEnd: isoOf(latest),
    revenue: val(rev),
    revenuePrev: val(flow("revenue", 1)),
    netIncome: val(ni),
    netIncomePrev: val(flow("netIncome", 1)),
    grossProfit: gp ? gp.v : rev && cost ? rev.v - cost.v : null,
    opIncome: val(flow("opIncome")),
    cfo: val(flow("cfo")),
    capex: val(flow("capex")),
    assets: val(assets),
    assetsPrev: assets ? val(instant(prep.stocks.assets || [], day, 1)) : null,
    // many filers give total assets and equity but no single "liabilities" line
    liabilities: liabilities ? liabilities.v : assets && equity ? assets.v - equity.v : null,
    equity: val(equity),
    shares: val(sh),
    sharesFiled: sh ? sh.f : null,
    sharesPrev: val(shPrev),
    sharesPrevFiled: shPrev ? shPrev.f : null,
  };
}

/** Product of split ratios that took effect after day number `day`. */
function splitFactorAfter(splits, day) {
  let f = 1;
  for (const s of splits || []) if (dayNum(s.date) > day) f *= s.ratio;
  return f;
}

const ratio = (a, b) => (a == null || b == null || !(b > 0) ? null : a / b);
const growth = (a, b) => (a == null || b == null || !(b > 0) ? null : a / b - 1);

/**
 * The ratios investors actually use, from a snapshot plus the price.
 * `price` must be the split-adjusted close; share counts are brought onto the
 * same (today's) share basis with the splits that happened after each filing.
 * shareScale converts reported shares into the traded class where they differ
 * (see SHARE_SCALE). Missing inputs give null, never a guess.
 */
function ratios(snap, price, splits, shareScale = 1) {
  if (!snap) return null;
  const sharesNow =
    snap.shares != null ? snap.shares * shareScale * splitFactorAfter(splits, snap.sharesFiled) : null;
  const sharesPrev =
    snap.sharesPrev != null ? snap.sharesPrev * shareScale * splitFactorAfter(splits, snap.sharesPrevFiled) : null;
  const mcap = sharesNow != null && price > 0 ? sharesNow * price : null;
  const fcf = snap.cfo != null ? snap.cfo - (snap.capex || 0) : null;
  // beyond this it is a spin-off, merger or reverse split, not buybacks or issuance
  const shareGrowth = growth(sharesNow, sharesPrev);
  return {
    marketCap: mcap,
    earningsYield: ratio(snap.netIncome, mcap), // profit per dollar of price
    salesYield: ratio(snap.revenue, mcap),
    bookYield: snap.equity > 0 ? ratio(snap.equity, mcap) : null,
    fcfYield: ratio(fcf, mcap),
    grossProfitability: ratio(snap.grossProfit, snap.assets), // gross profit per dollar of assets
    roa: ratio(snap.netIncome, snap.assets),
    roe: snap.equity > 0 ? ratio(snap.netIncome, snap.equity) : null,
    netMargin: ratio(snap.netIncome, snap.revenue),
    opMargin: ratio(snap.opIncome, snap.revenue),
    revenueGrowth: growth(snap.revenue, snap.revenuePrev),
    earningsGrowth:
      snap.netIncome != null && snap.netIncomePrev > 0 ? snap.netIncome / snap.netIncomePrev - 1 : null,
    assetGrowth: growth(snap.assets, snap.assetsPrev),
    shareGrowth: shareGrowth != null && Math.abs(shareGrowth) <= 0.3 ? shareGrowth : null, // negative = net buybacks
    accruals: snap.netIncome != null && snap.cfo != null ? ratio(snap.netIncome - snap.cfo, snap.assets) : null,
    leverage: ratio(snap.liabilities, snap.assets),
  };
}

// ---------- fetching ----------

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          "User-Agent": `us-stock-weekly-picks ${contact()}`,
          "Accept-Encoding": "gzip",
          Accept: "application/json",
        },
        timeout: 30000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          if (res.statusCode !== 200) return reject(new Error("HTTP " + res.statusCode));
          try {
            let buf = Buffer.concat(chunks);
            if (res.headers["content-encoding"] === "gzip") buf = zlib.gunzipSync(buf);
            resolve(JSON.parse(buf.toString("utf8")));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("timeout")));
  });
}

async function getJson(url, retries = 2) {
  for (let a = 0; ; a++) {
    try {
      return await httpGetJson(url);
    } catch (e) {
      // 404 = the SEC has nothing for this company; anything else may be transient
      if (a >= retries || /HTTP 404/.test(e.message)) throw e;
      await sleep(1500 * (a + 1));
    }
  }
}

const pad = (cik) => String(cik).padStart(10, "0");

let cikMap = null;
async function getCikMap() {
  if (cikMap) return cikMap;
  const raw = await getJson("https://www.sec.gov/files/company_tickers.json");
  const m = {};
  for (const row of Object.values(raw)) m[row.ticker.toUpperCase()] = row.cik_str;
  cikMap = m;
  return m;
}

const FILING_LABELS = {
  "10-K": "Annual report",
  "10-Q": "Quarterly report",
  "8-K": "Company announcement",
};
// what an 8-K is about, by its item numbers
const ITEM_LABELS = {
  "1.01": "material agreement",
  "2.01": "acquisition or disposal",
  "2.02": "financial results",
  "2.05": "restructuring costs",
  "2.06": "impairment",
  "4.02": "restated financials",
  "5.02": "executive or director change",
  "7.01": "investor update",
  "8.01": "other event",
};

/** Latest annual / quarterly reports and announcements, newest first. */
function parseFilings(json, cik, limit = 6) {
  const r = json?.filings?.recent;
  if (!r) return [];
  const out = [];
  let hasReport = false;
  for (let i = 0; i < r.form.length && !(out.length >= limit && hasReport); i++) {
    const label = FILING_LABELS[r.form[i]];
    if (!label) continue;
    const isReport = r.form[i] !== "8-K";
    // past the limit, keep looking only for the latest annual / quarterly report
    if (out.length >= limit && !isReport) continue;
    hasReport = hasReport || isReport;
    const items = (r.items[i] || "")
      .split(",")
      .map((x) => ITEM_LABELS[x.trim()])
      .filter((x) => x && x !== "other event");
    out.push({
      form: r.form[i],
      label,
      about: [...new Set(items)].slice(0, 2).join(", ") || null,
      filed: r.filingDate[i],
      url: `https://www.sec.gov/Archives/edgar/data/${cik}/${r.accessionNumber[i].replace(/-/g, "")}/${r.primaryDocument[i]}`,
    });
  }
  return out;
}

async function fetchCompany(symbol) {
  const map = await getCikMap();
  const cik = map[symbol.toUpperCase()] ?? map[symbol.toUpperCase().replace("-", ".")];
  if (!cik) throw new Error("no CIK for " + symbol);
  let facts = extractFacts(await getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${pad(cik)}.json`));
  await sleep(REQUEST_GAP_MS);
  for (const old of PREDECESSOR_CIKS[symbol] || []) {
    const prior = await getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${pad(old)}.json`).catch(() => null);
    if (prior) facts = mergeFacts(facts, extractFacts(prior));
    await sleep(REQUEST_GAP_MS);
  }
  const filings = await getJson(`https://data.sec.gov/submissions/CIK${pad(cik)}.json`)
    .then((j) => parseFilings(j, cik))
    .catch(() => []);
  await sleep(REQUEST_GAP_MS);
  return { symbol, cik, facts, filings };
}

// ---------- what the app shows ----------

const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : +(v * 100).toFixed(d));
const mult = (y) => (y > 0 ? +(1 / y).toFixed(1) : null); // a yield -> a price multiple

/**
 * One company's filing-based facts for display: trailing-twelve-month results
 * as of now, the ratios that follow from today's price, and recent filings.
 * entry: {facts, filings}; returns null when nothing usable was filed.
 */
function describe(entry, price, splits, symbol, now = Date.now()) {
  if (!entry || !entry.facts) return null;
  const today = Math.floor(now / DAY_MS) + 1; // everything filed up to and including today
  const snap = snapshot(prepare(entry.facts), today);
  if (!snap || today - dayNum(snap.periodEnd) > 270) return null; // stopped reporting
  const r = ratios(snap, price, splits, SHARE_SCALE[symbol] || 1);
  const report = (entry.filings || []).find((f) => f.form === "10-Q" || f.form === "10-K");
  return {
    periodEnd: snap.periodEnd,
    revenue: snap.revenue,
    netIncome: snap.netIncome,
    freeCashFlow: snap.cfo != null ? snap.cfo - (snap.capex || 0) : null,
    marketCap: r.marketCap,
    revenueGrowthPct: pct(r.revenueGrowth),
    earningsGrowthPct: pct(r.earningsGrowth),
    netMarginPct: pct(r.netMargin),
    opMarginPct: pct(r.opMargin),
    roePct: pct(r.roe),
    pe: mult(r.earningsYield),
    priceToSales: mult(r.salesYield),
    priceToBook: mult(r.bookYield),
    fcfYieldPct: pct(r.fcfYield),
    shareChangePct: pct(r.shareGrowth), // negative = the company bought back stock
    liabilitiesPct: pct(r.leverage, 0), // share of assets funded by liabilities
    lastReport: report
      ? { ...report, daysAgo: Math.max(0, Math.floor((now - Date.parse(report.filed + "T00:00:00Z")) / DAY_MS)) }
      : null,
    recent: (entry.filings || []).slice(0, 5),
  };
}

// ---------- cached layer ----------

let state = { fetchedAt: 0, bySymbol: {}, loaded: false };
let inflight = null;
let retryAt = 0;

function loadFromDisk() {
  if (state.loaded) return;
  state.loaded = true;
  const saved = store.readJson(FACTS_FILE);
  if (saved && saved.bySymbol) state = { ...saved, loaded: true };
}

async function refresh(symbols) {
  const rows = await mapWithConcurrency(symbols, CONCURRENCY, fetchCompany);
  const bySymbol = { ...state.bySymbol };
  let fresh = 0;
  for (const r of rows) {
    if (!r || r.error) continue; // keep the previous copy for a symbol that failed
    bySymbol[r.symbol] = { cik: r.cik, facts: r.facts, filings: r.filings };
    fresh++;
  }
  if (!fresh) throw new Error("no company could be read from EDGAR");
  state = { fetchedAt: Date.now(), bySymbol, loaded: true };
  store.writeJson(FACTS_FILE, { fetchedAt: state.fetchedAt, bySymbol });
}

/**
 * Filing facts for the universe: { fetchedAt, bySymbol: {SYM: {cik, facts, filings}} }.
 * Never throws and never blocks on the network: it returns what is on hand
 * (possibly empty) and refreshes in the background when that is stale, so a
 * slow SEC response cannot delay a ranking. `wait` forces a first load.
 */
async function getFundamentals(symbols, { wait = false } = {}) {
  if (!enabled()) return { fetchedAt: null, bySymbol: {}, enabled: false, refreshing: false, error: null };
  loadFromDisk();
  const now = Date.now();
  if (now - state.fetchedAt > FACTS_TTL_MS && now >= retryAt && !inflight) {
    inflight = refresh(symbols)
      .then(() => {
        lastError = null;
      })
      .catch((e) => {
        lastError = e.message;
        retryAt = Date.now() + RETRY_MS;
      })
      .finally(() => {
        inflight = null;
      });
  }
  if (wait && inflight) await inflight;
  return {
    fetchedAt: state.fetchedAt || null,
    bySymbol: state.bySymbol,
    enabled: true,
    refreshing: !!inflight,
    error: lastError,
  };
}
let lastError = null;

/** Changes whenever new filing data has been loaded (lets callers drop caches). */
const stamp = () => state.fetchedAt || 0;

module.exports = {
  enabled,
  getFundamentals,
  stamp,
  describe,
  FUND_STUDY,
  SHARE_SCALE,
  // pure helpers (engine, server, tests)
  extractFacts,
  reconcileShares,
  mergeFacts,
  quarterly,
  annual,
  ttm,
  instant,
  sharesAt,
  prepare,
  snapshot,
  ratios,
  splitFactorAfter,
  parseFilings,
  dayNum,
  isoOf,
};
