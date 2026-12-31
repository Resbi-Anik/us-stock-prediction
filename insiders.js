/**
 * When a company's own directors and officers bought or sold its shares, from
 * the reports they must file with the SEC within two business days (Form 4).
 *
 * WHAT IS SHOWN
 *
 *   Only purchases and sales in the open market, with their own money and at
 *   the market's price (codes P and S). Shares given as pay, options used and
 *   shares withheld for tax say nothing about what someone thinks of the price.
 *   A sale under a plan made months before (rule 10b5-1) is marked: its day was
 *   not chosen now.
 *
 *   It is shown, not ranked on: it was not tested here.
 *
 * WHEN IT IS READ
 *
 *   When someone opens it, one stock at a time, and kept for half a day. The
 *   SEC takes 10 requests a second from everyone at this address together: the
 *   financials (edgar.js) may be loading at the same time, so this keeps to
 *   four. No dependencies; needs the same contact address as edgar.js.
 */

const edgar = require("./edgar.js");

const SPAN_DAYS = 90;
const MAX_REPORTS = 25;
const GAP_MS = 250;
const KEEP_MS = 12 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000; // after a failure
const MAX_WAITING = 20; // stocks in the queue
const MAX_EACH = 3; // of them asked for by one person
const DAY_MS = 86400000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (t) => t.replace(/&(amp|lt|gt|quot|apos);/g, (_, k) => ENTITIES[k]).replace(/\s+/g, " ").trim();
/** The text of the first such element, with or without a <value> in it. */
function read(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}>\\s*(?:<value>)?([^<]*)`));
  return m ? plain(m[1]) : null;
}
const yes = (v) => v === "1" || /^true$/i.test(v || "");
const blocks = (xml, tag) => xml.match(new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`, "g")) || [];

/** "COOK TIMOTHY D" as "Cook Timothy D": filed with the family name first. */
const nameOf = (raw) => (/[a-z]/.test(raw) ? raw : raw.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (c) => c.toUpperCase()));

function roleOf(owner) {
  const title = read(owner, "officerTitle");
  if (yes(read(owner, "isOfficer"))) return title && !/^see remarks/i.test(title) ? title : "Officer";
  if (yes(read(owner, "isDirector"))) return "Director";
  if (yes(read(owner, "isTenPercentOwner"))) return "Owns over 10%";
  return title || "Insider";
}

/**
 * One report: [{ day, name, role, side, shares, price, value, planned }], a
 * line for each person's purchases and each person's sales. Empty when the
 * report is about another company (a bank also files as an owner of others).
 */
function parseReport(xml, cik) {
  if (Number(read(xml, "issuerCik")) !== Number(cik)) return [];
  const owner = blocks(xml, "reportingOwner")[0] || "";
  const planned = yes(read(xml, "aff10b5One"));
  const sides = {};
  for (const t of blocks(xml, "nonDerivativeTransaction")) {
    const side = { P: "buy", S: "sell" }[read(t, "transactionCode")];
    const day = (read(t, "transactionDate") || "").slice(0, 10);
    const shares = Number(read(t, "transactionShares"));
    const price = Number(read(t, "transactionPricePerShare"));
    if (!side || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !(shares > 0)) continue;
    const s = (sides[side] ||= { day, shares: 0, value: 0, priced: 0 });
    if (day > s.day) s.day = day;
    s.shares += shares;
    if (price > 0) {
      s.value += shares * price;
      s.priced += shares;
    }
  }
  return Object.entries(sides).map(([side, s]) => ({
    day: s.day,
    name: nameOf(read(owner, "rptOwnerName") || "Not named"),
    role: roleOf(owner),
    side,
    shares: Math.round(s.shares),
    price: s.priced ? +(s.value / s.priced).toFixed(2) : null,
    value: s.priced === s.shares ? Math.round(s.value) : null,
    planned,
  }));
}

/** The reports to read: [{ filed, url, page }], newest first, and how many there are in all. */
function reportsIn(json, cik, now = Date.now()) {
  const r = json?.filings?.recent;
  const since = new Date(now - SPAN_DAYS * DAY_MS).toISOString().slice(0, 10);
  const all = [];
  for (let i = 0; i < (r?.form.length || 0); i++) {
    if (r.form[i] !== "4" || r.filingDate[i] < since || !/\.xml$/i.test(r.primaryDocument[i])) continue;
    const base = `https://www.sec.gov/Archives/edgar/data/${cik}/${r.accessionNumber[i].replace(/-/g, "")}/`;
    // the list names the page made for reading; the data is the same file without its folder
    all.push({ filed: r.filingDate[i], url: base + r.primaryDocument[i].split("/").pop(), page: base + r.primaryDocument[i] });
  }
  return { since, total: all.length, reports: all.slice(0, MAX_REPORTS) };
}

function createInsiders({ source = edgar, now = Date.now, gap = GAP_MS } = {}) {
  const kept = new Map(); // symbol -> { at, out } or { at, error }
  const going = new Map(); // symbol -> promise
  const askedBy = new Map(); // of those going: symbol -> who asked first
  let last = Promise.resolve();

  async function load(symbol) {
    const cik = await source.cikOf(symbol);
    if (!cik) throw new Error("no CIK for " + symbol);
    const json = await source.getJson(`https://data.sec.gov/submissions/CIK${source.pad(cik)}.json`);
    const { since, total, reports } = reportsIn(json, cik, now());
    const trades = [];
    let failed = 0;
    for (const rep of reports) {
      await sleep(gap);
      try {
        for (const t of parseReport(await source.getText(rep.url), cik)) trades.push({ ...t, url: rep.page });
      } catch {
        failed++;
      }
    }
    if (reports.length && failed === reports.length) throw new Error("no report could be read");
    trades.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
    return { symbol, since, total, read: reports.length - failed, trades };
  }

  /** { symbol, since, total, read, trades }, for one person (`by`); fails with a message to show. */
  function get(symbol, by = null) {
    const have = kept.get(symbol);
    if (have && now() - have.at < (have.error ? RETRY_MS : KEEP_MS)) return have.error ? Promise.reject(have.error) : Promise.resolve(have.out);
    if (going.has(symbol)) return going.get(symbol);
    if (going.size >= MAX_WAITING) return Promise.reject(Object.assign(new Error("Many people are asking just now. Try again in a minute."), { status: 503, shown: true }));
    if ([...askedBy.values()].filter((x) => x === by).length >= MAX_EACH) return Promise.reject(Object.assign(new Error("The reports you asked for before are still being read. Try again in a minute."), { status: 429, shown: true }));
    askedBy.set(symbol, by);
    const mine = last
      .then(() => load(symbol))
      .then((out) => {
        // some reports missing: asked again sooner
        kept.set(symbol, { at: out.read < Math.min(out.total, MAX_REPORTS) ? now() - KEEP_MS + RETRY_MS : now(), out });
        return out;
      })
      .catch((e) => {
        console.error(`insider trades of ${symbol} not read:`, e.message);
        const error = Object.assign(new Error("The SEC did not answer. Try again in a few minutes."), { status: 502, shown: true });
        kept.set(symbol, { at: now(), error });
        throw error;
      })
      .finally(() => {
        going.delete(symbol);
        askedBy.delete(symbol);
      });
    going.set(symbol, mine);
    last = mine.catch(() => {}); // one at a time
    return mine;
  }
  return { get, enabled: () => source.enabled() };
}

module.exports = { createInsiders, parseReport, reportsIn, MAX_REPORTS };
