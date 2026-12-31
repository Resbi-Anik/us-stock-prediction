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
 *   www.sec.gov/Archives/.../<report>_htm.xml     one report's own data file
 *
 * The companyfacts feed sometimes runs months behind for a company (Citigroup
 * and several utilities in 2026), and it leaves out figures reported per share
 * class (Visa, Berkshire). In both cases the newest report's own data file is
 * read directly and joined on.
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
const RETRY_MS = 60 * 60 * 1000; // after a total failure
const PARTIAL_RETRY_MS = 10 * 60 * 1000; // when only some companies failed
const MAX_PARTIAL_RETRIES = 5; // then wait for the next daily refresh
const FILE_VERSION = 4; // bump when the compact form changes, so old copies are re-read
const LAG_DAYS = 20; // figures ending this far before the latest report's period are behind it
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
  capex: [
    "PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets",
    "PaymentsToAcquireMachineryAndEquipment",
    "PaymentsToAcquireOtherProductiveAssets", "PaymentsToAcquireOtherPropertyPlantAndEquipment",
  ],
};
// Oil producers split investment in two; "other property" alone would be a
// small part of it, so the two are added up.
const OIL_CAPEX = "PaymentsToAcquireOilAndGasPropertyAndEquipment";
const OTHER_CAPEX = "PaymentsToAcquireOtherPropertyPlantAndEquipment";
const STOCK_TAGS = {
  assets: ["Assets"],
  liabilities: ["Liabilities"],
  equity: ["StockholdersEquity"],
  // with the share of outside partners in the company's subsidiaries, and that share alone
  equityAll: ["StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
  minority: ["MinorityInterest"],
};
const SHARE_TAGS = [
  "WeightedAverageNumberOfDilutedSharesOutstanding",
  "WeightedAverageNumberOfSharesOutstandingBasic",
];

// Companies whose per-share figures are only reported per share class: which
// class the ticker is. Profit / that class's earnings per share gives the
// share count on the traded class's own basis.
const TRADED_CLASS = { V: "CommonClassAMember", "BRK-B": "EquivalentClassBMember" };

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
  value: { ic: -0.005, t: -0.2 },
  quality: { ic: -0.011, t: -0.9 },
  growth: { ic: 0.016, t: 0.9 },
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
function mergeTags(gaap, tags, unit, { total = null } = {}) {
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
      // one filing the preferred tag wins — except for revenue. There the
      // stated total does; without one, the LARGEST: some companies tag only
      // part of their sales with the preferred tag (a REIT's non-lease
      // income). A figure above the stated total is a gross amount before
      // netting (Williams), not sales.
      const beats = total && (tag === total || (tags[prev?.[4]] !== total && row[2] > prev?.[2]));
      const better = !prev || row[3] < prev[3] || (row[3] === prev[3] && beats);
      if (better) seen.set(key, row);
    }
  });
  // A stated total smaller than an earlier part of the same year is only a part
  // of sales itself (BlackRock's 2024 report): use the other tags for it.
  if (total) {
    const all = [...seen.values()];
    const others = new Map();
    for (const [key, row] of seen) {
      if (tags[row[4]] !== total || !row[0] || !all.some((r) => r[0] === row[0] && r[1] < row[1] && r[2] > row[2])) continue;
      if (!others.size) {
        const rest = tags.filter((t) => t !== total);
        for (const r of mergeTags(gaap, rest, unit, { total: "none" })) others.set(r[0] + ":" + r[1], r);
      }
      const o = others.get(key);
      if (o && o[2] > row[2]) seen.set(key, o);
    }
  }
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
    out.flows[k] = mergeTags(gaap, tags, "USD", { total: k === "revenue" ? "Revenues" : null });
  }
  const oil = mergeTags(gaap, [OIL_CAPEX], "USD");
  if (oil.length) {
    const other = new Map(mergeTags(gaap, [OTHER_CAPEX], "USD").map((r) => [r[0] + ":" + r[1], r[2]]));
    const main = mergeTags(gaap, FLOW_TAGS.capex.filter((t) => t !== OTHER_CAPEX), "USD");
    const have = new Set(main.map((r) => r[0] + ":" + r[1]));
    const added = oil
      .filter((r) => !have.has(r[0] + ":" + r[1]))
      .map((r) => [r[0], r[1], r[2] + (other.get(r[0] + ":" + r[1]) || 0), r[3]]);
    out.flows.capex = [...main, ...added].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  }
  for (const [k, tags] of Object.entries(STOCK_TAGS)) out.stocks[k] = mergeTags(gaap, tags, "USD");
  out.shares = reconcileShares(
    mergeTags(gaap, SHARE_TAGS, "shares"),
    impliedShares(gaap, out.flows.netIncome)
  );
  out.cover = coverShares(json?.facts?.dei);
  out.basis = comparisonBasis(gaap);
  return out;
}

/** Latest share count stated on a report's cover page: [end, value, filed] or null. */
function coverShares(dei) {
  const rows = dei?.EntityCommonStockSharesOutstanding?.units?.shares || [];
  let best = null;
  for (const r of rows) {
    if (!r.end || !r.filed || !(r.val > 0)) continue;
    const row = [dayNum(r.end), r.val, dayNum(r.filed)];
    // several rows on one date are separate share classes: no single usable count
    if (best && row[0] === best[0] && row[1] !== best[1] && row[2] === best[2]) best = [row[0], null, row[2]];
    else if (!best || row[0] > best[0] || (row[0] === best[0] && row[2] > best[2])) best = row;
  }
  return best && best[1] ? best : null;
}

const DISCONTINUED_TAGS = [
  "IncomeLossFromDiscontinuedOperationsNetOfTax",
  "IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity",
];

/**
 * After a spin-off or sale, last year's figures are restated without the
 * business that left. This keeps what is needed to compare like with like:
 *   end   end of the latest period
 *   cur   sales, year to date       prev   the same stretch last year, as first
 *   again the same stretch last year as restated in the newest report
 *   disc  this year's profit from businesses sold or spun off
 */
function comparisonBasis(gaap) {
  const rowsOf = (tag) => (gaap[tag]?.units?.USD || []).filter((r) => r.start && r.filed && FORMS.has(r.form));
  let out = null;
  for (const tag of FLOW_TAGS.revenue) {
    const rows = rowsOf(tag);
    if (!rows.length) continue;
    const end = rows.reduce((m, r) => (r.end > m ? r.end : m), "");
    if (out && dayNum(end) <= out.end) continue;
    const cur = rows.filter((r) => r.end === end).sort((a, b) => (a.start < b.start ? -1 : 1))[0];
    const e = dayNum(cur.end) - 365, s = dayNum(cur.start) - 365;
    const prior = rows
      .filter((r) => near(dayNum(r.end), e, 20) && near(dayNum(r.start), s, 20))
      .sort((a, b) => (a.filed < b.filed ? -1 : 1));
    out = {
      end: dayNum(end),
      cur: cur.val,
      prev: prior.length ? prior[0].val : null,
      again: prior.length ? prior[prior.length - 1].val : null,
      disc: null,
    };
  }
  if (!out) return null;
  for (const tag of DISCONTINUED_TAGS) {
    const rows = rowsOf(tag).filter((r) => dayNum(r.end) === out.end);
    if (!rows.length) continue;
    out.disc = rows.sort((a, b) => (a.start < b.start ? -1 : 1))[0].val;
    break;
  }
  return out;
}

const INSTANCE_TAGS = new Set([
  OIL_CAPEX,
  ...Object.values(FLOW_TAGS).flat(),
  ...Object.values(STOCK_TAGS).flat(),
  ...SHARE_TAGS,
  ...DISCONTINUED_TAGS,
  "EarningsPerShareDiluted",
  "EarningsPerShareBasic",
  "EntityCommonStockSharesOutstanding",
]);

/**
 * One report's own XBRL data file -> the same shape as the companyfacts feed,
 * so everything downstream treats the two alike.
 *
 * Only company-wide figures are taken: a value broken down by segment, or
 * belonging to a subsidiary that files jointly (utilities do this), carries a
 * dimension and is skipped. The one exception is earnings per share of the
 * traded class, for companies that report it no other way.
 */
function parseInstance(xml, { cik, filed, form, tradedClass = null }) {
  const contexts = new Map();
  for (const m of xml.matchAll(/<(?:\w+:)?context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:\w+:)?context>/g)) {
    const body = m[2];
    const who = body.match(/<(?:\w+:)?identifier\b[^>]*>\s*0*(\d+)\s*</);
    if (!who || +who[1] !== +cik) continue;
    const dims = [...body.matchAll(/dimension="([^"]+)"[^>]*>\s*([^<\s]+)/g)];
    let cls = false;
    if (dims.length) {
      cls =
        !!tradedClass &&
        dims.length === 1 &&
        /StatementClassOfStockAxis$/.test(dims[0][1]) &&
        dims[0][2].split(":").pop() === tradedClass;
      if (!cls) continue;
    }
    const start = body.match(/startDate>\s*([\d-]{10})/);
    const end = body.match(/(?:endDate|instant)>\s*([\d-]{10})/);
    if (end) contexts.set(m[1], { start: start ? start[1] : null, end: end[1], cls });
  }
  const facts = { "us-gaap": {}, dei: {} };
  for (const m of xml.matchAll(/<(us-gaap|dei):(\w+)\b([^>]*)>([^<]*)</g)) {
    if (!INSTANCE_TAGS.has(m[2])) continue;
    const ref = m[3].match(/contextRef="([^"]+)"/);
    const ctx = ref && contexts.get(ref[1]);
    const val = m[4].trim() === "" ? NaN : Number(m[4]);
    if (!ctx || !Number.isFinite(val)) continue;
    const perShare = m[2].startsWith("EarningsPerShare");
    if (ctx.cls && !perShare) continue;
    const unit = perShare ? "USD/shares" : /Shares/.test(m[2]) ? "shares" : "USD";
    const tag = (facts[m[1]][m[2]] = facts[m[1]][m[2]] || { units: {} });
    (tag.units[unit] = tag.units[unit] || []).push({
      ...(ctx.start ? { start: ctx.start } : {}),
      end: ctx.end,
      val,
      filed,
      form,
    });
  }
  return { facts };
}

/** End of the latest period with a profit or sales figure (day number, 0 if none). */
function latestEnd(facts) {
  let e = 0;
  for (const k of ["netIncome", "revenue"]) for (const r of facts.flows[k] || []) if (r[1] > e) e = r[1];
  return e;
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
  const newer = (x, y, at) => (!x ? y || null : !y ? x : at(y) > at(x) ? y : x);
  out.cover = newer(a.cover, b.cover, (c) => c[0]);
  out.basis = newer(a.basis, b.basis, (c) => c.end);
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
  const liabilities = fresh(instant(prep.stocks.liabilities || [], day));
  const equityAll = fresh(instant(prep.stocks.equityAll || [], day)); // outside owners' share is not debt
  // Profit is the shareholders' part, so equity must be too: where only the
  // total is filed (AT&T, UnitedHealth), take the outside partners' share off,
  // or the latest one before (some file it once a year).
  let equity = fresh(instant(prep.stocks.equity || [], day));
  if (equityAll && (!equity || equity.end < equityAll.end)) {
    const outside = (prep.stocks.minority || []).filter((r) => r[3] < day && r[1] <= equityAll.end && equityAll.end - r[1] <= 370).at(-1);
    equity = { ...equityAll, v: equityAll.v - (outside ? outside[2] : 0) };
  }
  const allEquity = equityAll && assets && equityAll.end === assets.end ? equityAll : equity;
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
    liabilities: liabilities ? liabilities.v : assets && allEquity ? assets.v - allEquity.v : null,
    equity: val(equity),
    shares: val(sh),
    sharesFiled: sh ? sh.f : null,
    sharesPrev: val(shPrev),
    sharesPrevFiled: shPrev ? shPrev.f : null,
  };
}

/**
 * Yahoo lists spin-offs as odd-ratio "splits" (1.253) because the price was
 * adjusted for them. They change the price, not the number of shares, so only
 * true splits (2:1, 3:2, 1:8 ...) may restate a share count.
 */
function trueSplits(splits) {
  const whole = (x) => Math.abs(x - Math.round(x)) < 0.002 && Math.round(x) >= 1;
  return (splits || []).filter(({ ratio: r }) => r > 0 && (whole(r) || whole(1 / r) || whole(r * 2)));
}

/** Product of split ratios that took effect after day number `day`. */
function splitFactorAfter(splits, day) {
  let f = 1;
  for (const s of splits || []) if (dayNum(s.date) > day) f *= s.ratio;
  return f;
}

/** Operating cash flow less investment; null unless the company reports both. */
const freeCash = (snap) => (snap.cfo != null && snap.capex != null ? snap.cfo - snap.capex : null);

const ratio = (a, b) => (a == null || b == null || !(b > 0) ? null : a / b);
const growth = (a, b) => (a == null || b == null || !(b > 0) ? null : a / b - 1);

/**
 * The ratios investors actually use, from a snapshot plus the price.
 * `price` must be the split-adjusted close; share counts are brought onto the
 * same (today's) share basis with the splits that happened after each filing.
 * Missing inputs give null, never a guess.
 */
function ratios(snap, price, splits) {
  if (!snap) return null;
  const sharesNow =
    snap.shares != null ? snap.shares * splitFactorAfter(splits, snap.sharesFiled) : null;
  const sharesPrev =
    snap.sharesPrev != null ? snap.sharesPrev * splitFactorAfter(splits, snap.sharesPrevFiled) : null;
  const mcap = sharesNow != null && price > 0 ? sharesNow * price : null;
  const fcf = freeCash(snap);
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

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          "User-Agent": `stock-radar ${contact()}`,
          "Accept-Encoding": "gzip",
        },
        timeout: 30000,
      },
      (res) => {
        const chunks = [];
        // a connection cut half-way must fail, or every later company waits for ever
        res.on("error", reject);
        res.on("aborted", () => reject(new Error("connection closed early")));
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          if (res.statusCode !== 200) return reject(new Error("HTTP " + res.statusCode));
          try {
            let buf = Buffer.concat(chunks);
            if (res.headers["content-encoding"] === "gzip") buf = zlib.gunzipSync(buf);
            resolve(buf.toString("utf8"));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    const overall = setTimeout(() => req.destroy(new Error("timeout")), 180000);
    req.on("close", () => clearTimeout(overall));
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("timeout")));
  });
}

async function getText(url, retries = 2) {
  for (let a = 0; ; a++) {
    try {
      return await httpGet(url);
    } catch (e) {
      // 404 = the SEC has nothing for this company; anything else may be transient
      if (a >= retries || /HTTP 404/.test(e.message)) throw e;
      await sleep(1500 * (a + 1));
    }
  }
}

const getJson = async (url) => JSON.parse(await getText(url));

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

/** The SEC's number for a stock, or undefined. */
async function cikOf(symbol) {
  const map = await getCikMap();
  return map[symbol.toUpperCase()] ?? map[symbol.toUpperCase().replace("-", ".")];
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

const isReportForm = (f) => f === "10-Q" || f === "10-K";
const docUrl = (cik, accession, doc) =>
  `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replace(/-/g, "")}/${doc}`;

/** Annual and quarterly reports, newest first: [{form, period, filed, dataUrl}]. */
function listReports(json, cik) {
  const r = json?.filings?.recent;
  if (!r) return [];
  const out = [];
  for (let i = 0; i < r.form.length; i++) {
    if (!isReportForm(r.form[i]) || !r.reportDate[i]) continue;
    out.push({
      form: r.form[i],
      period: r.reportDate[i],
      filed: r.filingDate[i],
      dataUrl: docUrl(cik, r.accessionNumber[i], r.primaryDocument[i].replace(/\.html?$/, "_htm.xml")),
    });
  }
  return out;
}

/**
 * When the next results are likely: the day last year's results for the same
 * quarter were announced (8-K item 2.02), moved on 52 weeks so the weekday
 * matches. If that has already passed (results are out, the report is still to
 * be filed) the quarter after it is used. An estimate — companies confirm the
 * date only weeks ahead. Older registrations' filing lists may be passed too.
 */
function estimateNextResults(lists, now = Date.now()) {
  const subs = (Array.isArray(lists) ? lists : [lists]).filter((x) => x?.filings?.recent);
  const reports = subs.flatMap((x) => listReports(x, 0)).sort((a, b) => (a.period < b.period ? -1 : 1));
  if (!reports.length) return null;
  const announcements = subs.flatMap(({ filings: { recent: r } }) =>
    r.filingDate.filter((_, i) => r.form[i] === "8-K" && /\b2\.02\b/.test(r.items[i] || ""))
  );
  // last year's reports that came after the counterpart of the latest one
  // (the next two quarters only, so a gap in the list never skips one)
  const base = dayNum(reports[reports.length - 1].period) - 365;
  const next = reports.filter((x) => dayNum(x.period) > base + LAG_DAYS && dayNum(x.period) < base + 230);
  for (const rep of next) {
    // the last results announcement up to the report itself
    const said = announcements.filter((d) => d > rep.period && d <= rep.filed).sort().pop();
    const est = dayNum(said || rep.filed) + 364;
    if (est >= Math.floor(now / DAY_MS)) return isoOf(est);
  }
  return null;
}

/** Which reports must be read directly because the feed does not have them. */
function reportsToRead(facts, reports, needsClass) {
  if (!reports.length) return [];
  const have = latestEnd(facts);
  const behind = (r) => dayNum(r.period) > have + LAG_DAYS;
  if (!behind(reports[0])) return needsClass ? [reports[0]] : [];
  // the newest report has this year and the same stretch of last year; a missed
  // annual report is needed too, to complete a trailing twelve months
  return [reports[0], ...reports.slice(1).filter((r) => r.form === "10-K" && behind(r)).slice(0, 1)];
}

async function fetchCompany(symbol) {
  const cik = await cikOf(symbol);
  if (!cik) throw new Error("no CIK for " + symbol);
  let facts = extractFacts(await getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${pad(cik)}.json`));
  await sleep(REQUEST_GAP_MS);
  let complete = true; // false = something failed and is worth another try soon
  const failed = () => {
    complete = false;
    return null;
  };
  for (const old of PREDECESSOR_CIKS[symbol] || []) {
    const prior = await getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${pad(old)}.json`).catch(failed);
    if (prior) facts = mergeFacts(facts, extractFacts(prior));
    await sleep(REQUEST_GAP_MS);
  }
  const sub = await getJson(`https://data.sec.gov/submissions/CIK${pad(cik)}.json`).catch(failed);
  await sleep(REQUEST_GAP_MS);
  const reports = listReports(sub, cik);
  const tradedClass = TRADED_CLASS[symbol] || null;
  for (const rep of reportsToRead(facts, reports, !!tradedClass)) {
    const xml = await getText(rep.dataUrl).catch(failed);
    if (xml) facts = mergeFacts(facts, extractFacts(parseInstance(xml, { cik, filed: rep.filed, form: rep.form, tradedClass })));
    await sleep(REQUEST_GAP_MS);
  }
  let nextResults = estimateNextResults(sub);
  if (!nextResults && sub) {
    const older = [];
    for (const old of PREDECESSOR_CIKS[symbol] || []) {
      older.push(await getJson(`https://data.sec.gov/submissions/CIK${pad(old)}.json`).catch(failed));
      await sleep(REQUEST_GAP_MS);
    }
    if (older.length) nextResults = estimateNextResults([sub, ...older]);
  }
  return {
    symbol,
    cik,
    complete,
    facts,
    filings: parseFilings(sub, cik),
    reportPeriod: reports.length ? reports[0].period : null,
    nextResults,
  };
}

// ---------- what the app shows ----------

// For banks and brokers cash flow follows deposits and trading balances, not
// the health of the business, so it is not shown.
const LENDERS = new Set(["JPM", "BAC", "WFC", "C", "GS", "MS", "SCHW", "AXP"]);

// Where partners own a large part through units exchangeable into shares, the
// filed share count covers only part of the company.
const PARTNER_UNITS = {
  CHTR:
    "Partners also own a large part of Charter through units exchangeable into shares. The filed share count leaves them out, so the multiples that need the company's full value are not calculated from the filings.",
};

const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : +(v * 100).toFixed(d));
const mult = (y) => (y > 0 ? +(1 / y).toFixed(1) : null); // a yield -> a price multiple

/**
 * One company's filing-based facts for display: trailing-twelve-month results
 * as of now, the ratios that follow from today's price, and recent filings.
 * entry: {facts, filings, reportPeriod}; returns null when nothing usable was filed.
 */
// The cover page counts shares the company's own trust holds and that are not
// outstanding for valuation, so the diluted count is used instead.
const COVER_OVERSTATES = new Set(["LLY"]);

/**
 * Twelve-month sales are "last full year + this year so far - the same stretch
 * a year earlier". When that earlier stretch has since been restated, the old
 * figure must not be mixed with the new ones. The restated one is used when the
 * annual report was already on the new basis, i.e. when what is left of last
 * year runs at the same pace as the restated part. Otherwise no valid total
 * can be formed until the next annual report: sales = null.
 * Returns null when nothing was restated by more than 1%.
 */
function restatedSales(facts, total) {
  const b = facts.basis;
  const rows = facts.flows?.revenue || [];
  const cur = rows.filter((r) => r[1] === b?.end).sort((x, y) => x[0] - y[0])[0];
  if (!cur || !(b.again > 0) || !(total > 0)) return null;
  const was = rows.find((r) => near(r[1], cur[1] - 365, 20) && near(r[0], cur[0] - 365, 20));
  // a feed that lags holds the original; the newest report only the restated one
  const prev = was && cur[2] === b.cur ? was[2] : b.prev;
  if (!(prev > 0) || Math.abs(b.again / prev - 1) <= 0.01) return null;
  const change = b.again / prev;
  const out = { growth: b.cur / b.again - 1, change, sales: total };
  const days = cur[1] - cur[0] + 1;
  if (days > 330 || !was) return out; // a full year needs no assembling
  const again = was[2] * change;
  const rest = total - cur[2] + was[2] - again;
  const pace = rest / (365 - days) / (again / days);
  out.sales = pace > 0.8 && pace < 1.2 ? total + was[2] - again : null;
  return out;
}

function describe(entry, price, splits, { symbol = null, now = Date.now() } = {}) {
  if (!entry || !entry.facts) return null;
  const today = Math.floor(now / DAY_MS) + 1; // everything filed up to and including today
  const snap = snapshot(prepare(entry.facts), today);
  if (!snap || today - dayNum(snap.periodEnd) > 270) return null; // stopped reporting
  const real = trueSplits(splits);
  const r = ratios(snap, price, real);
  const report = (entry.filings || []).find((f) => isReportForm(f.form));
  const notes = [];

  // Company value uses the actual share count from the latest cover page when
  // there is one; price / earnings keeps the diluted count, as is usual.
  const pe = mult(r.earningsYield);
  const cover = entry.facts.cover;
  if (cover && !COVER_OVERSTATES.has(symbol) && r.marketCap && dayNum(snap.periodEnd) - cover[0] < STALE_DAYS && price > 0) {
    const mcap = cover[1] * splitFactorAfter(real, cover[2]) * price;
    if (mcap / r.marketCap > 0.7 && mcap / r.marketCap < 1.4) {
      const k = r.marketCap / mcap;
      r.marketCap = mcap;
      for (const y of ["salesYield", "bookYield", "fcfYield"]) if (r[y] != null) r[y] *= k;
    }
  }

  if (PARTNER_UNITS[symbol]) {
    r.marketCap = r.salesYield = r.bookYield = r.fcfYield = null;
    notes.push(PARTNER_UNITS[symbol]);
  }
  const lender = LENDERS.has(symbol);
  let fcf = lender ? null : freeCash(snap);

  // Businesses sold or spun off: compare the ones that remain, and say so.
  const b = entry.facts.basis;
  if (b && near(b.end, dayNum(snap.periodEnd), LAG_DAYS)) {
    const re = restatedSales(entry.facts, snap.revenue);
    if (re) {
      r.revenueGrowth = re.growth;
      if (Math.abs(re.change - 1) > 0.05) {
        // last year's profit and cash flow still include the part that left
        r.earningsGrowth = null;
        fcf = null;
      }
      const k = re.sales ? re.sales / snap.revenue : null;
      snap.revenue = re.sales;
      r.salesYield = k && r.salesYield != null ? r.salesYield * k : null;
      for (const m of ["netMargin", "opMargin"]) r[m] = k && r[m] != null ? r[m] / k : null;
      notes.push(
        `Last year's sales have since been restated${b.disc ? " without businesses sold or spun off" : ""}, so sales growth compares like with like, year to date.${re.sales ? "" : " A comparable 12-month total is not available until the next annual report."}${Math.abs(re.change - 1) > 0.05 ? " Free cash flow is left out: its figures mix the company before and after the change." : ""}`
      );
    }
    if (b.disc && snap.netIncome && Math.abs(b.disc / snap.netIncome) > 0.1) {
      notes.push(
        `Profit includes ${b.disc < 0 ? "a loss of " : ""}$${(Math.abs(b.disc) / 1e9).toFixed(1)}B from businesses since sold or spun off, so price / earnings and margin are not typical.`
      );
    }
  }
  const behind = entry.reportPeriod && dayNum(entry.reportPeriod) > dayNum(snap.periodEnd) + LAG_DAYS;
  if (behind) notes.push(`A newer report (to ${entry.reportPeriod}) has been filed but is not in these figures yet.`);
  return {
    periodEnd: snap.periodEnd,
    revenue: snap.revenue,
    netIncome: snap.netIncome,
    freeCashFlow: fcf,
    marketCap: r.marketCap,
    revenueGrowthPct: pct(r.revenueGrowth),
    earningsGrowthPct: pct(r.earningsGrowth),
    netMarginPct: pct(r.netMargin),
    opMarginPct: pct(r.opMargin),
    roePct: pct(r.roe),
    pe,
    priceToSales: mult(r.salesYield),
    priceToBook: mult(r.bookYield),
    fcfYieldPct: fcf == null ? null : pct(r.fcfYield),
    shareChangePct: pct(r.shareGrowth), // negative = the company bought back stock
    liabilitiesPct: pct(r.leverage, 0), // share of assets funded by liabilities
    behind: !!behind,
    notes,
    lastReport: report
      ? { ...report, daysAgo: Math.max(0, Math.floor((now - Date.parse(report.filed + "T00:00:00Z")) / DAY_MS)) }
      : null,
    recent: (entry.filings || []).slice(0, 5),
  };
}

// ---------- cached layer ----------

let state = { fetchedAt: 0, updatedAt: 0, bySymbol: {}, loaded: false };
let inflight = null;
let retryAt = 0;
let partialTries = 0;
let pending = []; // companies whose last download failed in whole or in part
let lastError = null;

function loadFromDisk(symbols) {
  if (state.loaded) return;
  state.loaded = true;
  const saved = store.readJson(FACTS_FILE);
  if (!saved || saved.version !== FILE_VERSION || !saved.bySymbol) return;
  state = { fetchedAt: saved.fetchedAt, updatedAt: saved.fetchedAt, bySymbol: saved.bySymbol, loaded: true };
  pending = symbols.filter((s) => !state.bySymbol[s] || state.bySymbol[s].complete === false);
}

/** Fold downloaded rows into the previous copy; returns {bySymbol, got, pending}. */
function applyRows(previous, symbols, rows) {
  const bySymbol = { ...previous };
  const again = [];
  let got = 0;
  symbols.forEach((sym, i) => {
    const r = rows[i];
    if (!r || r.error) {
      again.push(sym); // keep the previous copy for a symbol that failed
      return;
    }
    got++;
    if (!r.complete) {
      again.push(sym);
      if (previous[sym]?.complete) return; // a full older copy beats a partial new one
    }
    const { symbol, ...entry } = r;
    bySymbol[sym] = entry;
  });
  return { bySymbol, got, pending: again };
}

async function refresh(symbols, { all }) {
  const rows = await mapWithConcurrency(symbols, CONCURRENCY, fetchCompany);
  const next = applyRows(state.bySymbol, symbols, rows);
  if (!next.got) throw new Error("no company could be read from EDGAR");
  pending = next.pending;
  const now = Date.now();
  state = { fetchedAt: all ? now : state.fetchedAt, updatedAt: now, bySymbol: next.bySymbol, loaded: true };
  store.writeJson(FACTS_FILE, { version: FILE_VERSION, fetchedAt: state.fetchedAt, bySymbol: state.bySymbol });
}

/**
 * Filing facts for the universe: { fetchedAt, bySymbol: {SYM: {cik, facts, filings}} }.
 * Never throws and never blocks on the network: it returns what is on hand
 * (possibly empty) and refreshes in the background when that is stale, so a
 * slow SEC response cannot delay a ranking. Companies that failed are retried
 * within minutes rather than at the next daily refresh. `wait` forces a load.
 */
async function getFundamentals(symbols, { wait = false } = {}) {
  if (!enabled()) return { fetchedAt: null, bySymbol: {}, enabled: false, refreshing: false, error: null };
  loadFromDisk(symbols);
  const now = Date.now();
  const all = now - state.fetchedAt > FACTS_TTL_MS;
  const some = !all && pending.length > 0 && partialTries < MAX_PARTIAL_RETRIES;
  if ((all || some) && now >= retryAt && !inflight) {
    partialTries = all ? 0 : partialTries + 1;
    inflight = refresh(all ? symbols : pending, { all })
      .then(() => {
        lastError = null;
        retryAt = pending.length ? Date.now() + PARTIAL_RETRY_MS : 0;
      })
      .catch((e) => {
        lastError = e.message;
        retryAt = Date.now() + (all ? RETRY_MS : PARTIAL_RETRY_MS);
      })
      .finally(() => {
        inflight = null;
      });
  }
  if (wait && inflight) await inflight;
  return {
    fetchedAt: state.updatedAt || null,
    bySymbol: state.bySymbol,
    enabled: true,
    refreshing: !!inflight,
    error: lastError,
  };
}

/** Changes whenever new filing data has been loaded (lets callers drop caches). */
const stamp = () => state.updatedAt || 0;

module.exports = {
  enabled,
  getFundamentals,
  stamp,
  describe,
  FUND_STUDY,
  // pure helpers (engine, server, tests)
  extractFacts,
  parseInstance,
  coverShares,
  comparisonBasis,
  listReports,
  reportsToRead,
  estimateNextResults,
  trueSplits,
  restatedSales,
  applyRows,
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
  // for reading other filings (insiders.js)
  getJson,
  getText,
  cikOf,
  pad,
  dayNum,
  isoOf,
};
