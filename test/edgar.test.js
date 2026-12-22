const test = require("node:test");
const assert = require("node:assert/strict");
const ED = require("../edgar.js");

const d = ED.dayNum;
const row = (start, end, val, filed, form = "10-Q") => ({ start, end, val, filed, form });
const usd = (rows) => ({ units: { USD: rows } });

// A calendar-year company: quarterly income statement (3-month + year-to-date
// columns), cash flow reported year-to-date only, Q4 only inside the 10-K.
function company() {
  const rev = [];
  const cfo = [];
  const q = [
    ["01-01", "03-31", "05-01"],
    ["04-01", "06-30", "08-01"],
    ["07-01", "09-30", "11-01"],
  ];
  const per = { 2023: 100, 2024: 110, 2025: 130 }; // revenue per quarter
  for (const y of [2023, 2024, 2025]) {
    q.forEach(([s, e, f], i) => {
      rev.push(row(`${y}-${s}`, `${y}-${e}`, per[y], `${y}-${f}`));
      if (i) rev.push(row(`${y}-01-01`, `${y}-${e}`, per[y] * (i + 1), `${y}-${f}`));
      cfo.push(row(`${y}-01-01`, `${y}-${e}`, 20 * (i + 1), `${y}-${f}`));
      // next year's filing repeats this quarter as a comparative
      rev.push(row(`${y}-${s}`, `${y}-${e}`, per[y], `${y + 1}-${f}`));
    });
    rev.push(row(`${y}-01-01`, `${y}-12-31`, per[y] * 4, `${y + 1}-02-15`, "10-K"));
    cfo.push(row(`${y}-01-01`, `${y}-12-31`, 80, `${y + 1}-02-15`, "10-K"));
  }
  const inst = (end, val, filed, form = "10-Q") => ({ end, val, filed, form });
  return {
    facts: {
      "us-gaap": {
        Revenues: usd(rev),
        NetIncomeLoss: usd(rev.map((r) => ({ ...r, val: r.val / 10 }))),
        NetCashProvidedByUsedInOperatingActivities: usd(cfo),
        Assets: usd([inst("2024-09-30", 900, "2024-11-01"), inst("2025-09-30", 1000, "2025-11-01")]),
        StockholdersEquity: usd([inst("2025-09-30", 400, "2025-11-01")]),
        WeightedAverageNumberOfDilutedSharesOutstanding: {
          units: {
            shares: [
              row("2024-07-01", "2024-09-30", 50, "2024-11-01"),
              row("2025-07-01", "2025-09-30", 48, "2025-11-01"),
            ],
          },
        },
      },
    },
  };
}

test("EDGAR is off without a contact address and on with one", () => {
  const saved = process.env.SEC_CONTACT_EMAIL;
  delete process.env.SEC_CONTACT_EMAIL;
  assert.equal(ED.enabled(), false);
  process.env.SEC_CONTACT_EMAIL = "not-an-address";
  assert.equal(ED.enabled(), false);
  process.env.SEC_CONTACT_EMAIL = "someone@example.com";
  assert.equal(ED.enabled(), true);
  if (saved == null) delete process.env.SEC_CONTACT_EMAIL;
  else process.env.SEC_CONTACT_EMAIL = saved;
});

test("with EDGAR off nothing is fetched and the result is empty", async () => {
  const saved = process.env.SEC_CONTACT_EMAIL;
  delete process.env.SEC_CONTACT_EMAIL;
  const r = await ED.getFundamentals(["AAPL"]);
  assert.equal(r.enabled, false);
  assert.deepEqual(r.bySymbol, {});
  if (saved != null) process.env.SEC_CONTACT_EMAIL = saved;
});

test("the first filing of a period is the one kept", () => {
  const f = ED.extractFacts(company());
  const q1 = f.flows.revenue.filter((r) => r[0] === d("2024-01-01") && r[1] === d("2024-03-31"));
  assert.equal(q1.length, 1);
  assert.equal(q1[0][3], d("2024-05-01")); // not the 2025 comparative
});

test("a tag adopted later does not push back when a number became public", () => {
  const json = {
    facts: {
      "us-gaap": {
        // original filing used the old tag; a year later the period is
        // re-reported under the preferred tag with a restated value
        SalesRevenueNet: usd([row("2023-01-01", "2023-12-31", 400, "2024-02-15", "10-K")]),
        RevenueFromContractWithCustomerExcludingAssessedTax: usd([
          row("2023-01-01", "2023-12-31", 410, "2025-02-15", "10-K"),
        ]),
      },
    },
  };
  const rev = ED.extractFacts(json).flows.revenue;
  assert.equal(rev.length, 1);
  assert.equal(rev[0][2], 400);
  assert.equal(rev[0][3], d("2024-02-15"));
});

test("total revenue is the largest figure tagged in a filing", () => {
  const json = {
    facts: {
      "us-gaap": {
        RevenueFromContractWithCustomerExcludingAssessedTax: usd([
          row("2023-01-01", "2023-12-31", 30, "2024-02-15", "10-K"), // only part of sales
        ]),
        Revenues: usd([row("2023-01-01", "2023-12-31", 400, "2024-02-15", "10-K")]),
      },
    },
  };
  assert.equal(ED.extractFacts(json).flows.revenue[0][2], 400);
});

test("facts from forms other than periodic reports are ignored", () => {
  const json = {
    facts: { "us-gaap": { Revenues: usd([row("2023-01-01", "2023-12-31", 400, "2024-02-15", "8-K")]) } },
  };
  assert.equal(ED.extractFacts(json).flows.revenue.length, 0);
});

test("single quarters are recovered from year-to-date and full-year figures", () => {
  const f = ED.extractFacts(company());
  const rev = ED.quarterly(f.flows.revenue).filter((x) => x.end >= d("2024-01-01") && x.end <= d("2024-12-31"));
  assert.deepEqual(rev.map((x) => x.v), [110, 110, 110, 110]);
  // Q4 exists only as full year minus nine months, known when the 10-K lands
  assert.equal(rev[3].f, d("2025-02-15"));
  // cash flow is reported year-to-date only
  const cfo = ED.quarterly(f.flows.cfo).filter((x) => x.end >= d("2024-01-01") && x.end <= d("2024-12-31"));
  assert.deepEqual(cfo.map((x) => x.v), [20, 20, 20, 20]);
});

test("trailing twelve months uses only what had been filed by that day", () => {
  const prep = ED.prepare(ED.extractFacts(company()));
  const at = (iso) => ED.snapshot(prep, d(iso));
  // the day the Q3-2025 report is filed it is not yet known (strictly before)
  assert.equal(at("2025-11-01").periodEnd, "2025-06-30");
  assert.equal(at("2025-11-01").revenue, 440 + 260 - 220);
  // the day after: full 2024 + nine months of 2025 - nine months of 2024
  const s = at("2025-11-02");
  assert.equal(s.periodEnd, "2025-09-30");
  assert.equal(s.revenue, 440 + 390 - 330);
  assert.equal(s.revenuePrev, 400 + 330 - 300);
  assert.equal(s.cfo, 80 + 60 - 60);
  // right after an annual report the year itself is the trailing figure
  assert.equal(at("2025-02-16").revenue, 440);
  assert.equal(at("2025-02-16").periodEnd, "2024-12-31");
});

test("odd fiscal calendars (12/12/12/16 weeks) still give a twelve-month total", () => {
  // year = 52 weeks starting early September; quarters of 12, 12, 12, 16 weeks
  const rows = [];
  const add = (start, weeks, val, filedLag, form) => {
    const s = d(start);
    const e = s + weeks * 7 - 1;
    rows.push(row(ED.isoOf(s), ED.isoOf(e), val, ED.isoOf(e + filedLag), form));
  };
  for (const [y, per] of [["2023-09-04", 10], ["2024-09-02", 12]]) {
    add(y, 12, per * 12, 30); // Q1
    add(y, 24, per * 24, 30); // first half, year-to-date
    add(y, 36, per * 36, 30); // three quarters, year-to-date
    add(y, 52, per * 52, 40, "10-K");
  }
  add("2025-09-01", 12, 15 * 12, 30); // Q1 of the next year
  const prep = ED.prepare(ED.extractFacts({ facts: { "us-gaap": { Revenues: usd(rows), NetIncomeLoss: usd(rows) } } }));
  const s = ED.snapshot(prep, d("2026-01-15"));
  // last full year + this Q1 - last year's Q1
  assert.equal(s.revenue, 12 * 52 + 15 * 12 - 12 * 12);
});

test("a figure the company stopped reporting is dropped, not mixed in", () => {
  const json = company();
  // gross profit was last reported two years ago
  json.facts["us-gaap"].GrossProfit = usd([row("2023-01-01", "2023-12-31", 200, "2024-02-15", "10-K")]);
  const s = ED.snapshot(ED.prepare(ED.extractFacts(json)), d("2025-11-02"));
  assert.equal(s.grossProfit, null);
  assert.equal(s.revenue, 500);
});

test("ratios put share counts on today's split basis", () => {
  const prep = ED.prepare(ED.extractFacts(company()));
  const snap = ED.snapshot(prep, d("2025-11-02"));
  assert.equal(snap.shares, 48);
  assert.equal(snap.sharesPrev, 50);
  // no split since the filings
  let r = ED.ratios(snap, 10, []);
  assert.equal(r.marketCap, 480);
  assert.ok(Math.abs(r.earningsYield - 50 / 480) < 1e-9);
  assert.ok(Math.abs(r.shareGrowth - (48 / 50 - 1)) < 1e-9);
  assert.ok(Math.abs(r.revenueGrowth - (500 / 430 - 1)) < 1e-9);
  assert.ok(Math.abs(r.leverage - 0.6) < 1e-9); // (assets - equity) / assets
  // a 4-for-1 split after both filings: 4x the shares at a quarter of the price
  r = ED.ratios(snap, 2.5, [{ date: "2025-12-01", ratio: 4 }]);
  assert.equal(r.marketCap, 480);
  assert.ok(Math.abs(r.shareGrowth - (48 / 50 - 1)) < 1e-9);
  // a split between the two filings only restates the older count
  r = ED.ratios(snap, 10, [{ date: "2025-03-01", ratio: 1.2 }]);
  assert.ok(Math.abs(r.shareGrowth - (48 / 60 - 1)) < 1e-9);
  // share-class conversion (e.g. Berkshire A -> B)
  assert.equal(ED.ratios(snap, 10, [], 1500).marketCap, 480 * 1500);
});

test("share counts filed in millions are put back into single shares", () => {
  const json = {
    facts: {
      "us-gaap": {
        NetIncomeLoss: usd([
          row("2024-01-01", "2024-12-31", 7.1e9, "2025-02-15", "10-K"),
          row("2025-01-01", "2025-03-31", 1.8e9, "2025-05-01"),
          row("2025-04-01", "2025-06-30", 2.0e9, "2025-08-01"),
        ]),
        EarningsPerShareDiluted: {
          units: {
            "USD/shares": [
              row("2024-01-01", "2024-12-31", 10, "2025-02-15", "10-K"),
              row("2025-01-01", "2025-03-31", 2.5, "2025-05-01"),
              row("2025-04-01", "2025-06-30", 2.8, "2025-08-01"),
            ],
          },
        },
        WeightedAverageNumberOfDilutedSharesOutstanding: {
          units: {
            shares: [
              row("2024-01-01", "2024-12-31", 711, "2025-02-15", "10-K"), // "711" = 711 million
              row("2025-01-01", "2025-03-31", 718, "2025-05-01"),
              // no count reported for Q2: implied from profit / EPS
            ],
          },
        },
      },
    },
  };
  const sh = ED.extractFacts(json).shares;
  assert.deepEqual(sh.map((r) => Math.round(r[2] / 1e6)), [711, 718, 714]);
});

test("a share count that halves or doubles is a corporate action, not a buyback", () => {
  const snap = { netIncome: 10, revenue: 100, shares: 50, sharesFiled: 1, sharesPrev: 100, sharesPrevFiled: 1 };
  assert.equal(ED.ratios(snap, 10, []).shareGrowth, null);
  assert.ok(Math.abs(ED.ratios({ ...snap, sharesPrev: 55 }, 10, []).shareGrowth - (50 / 55 - 1)) < 1e-9);
});

test("missing inputs give null ratios, never a guess", () => {
  const r = ED.ratios({ revenue: 100, netIncome: -5, equity: -20, assets: null, shares: null }, 10, []);
  assert.equal(r.marketCap, null);
  assert.equal(r.earningsYield, null);
  assert.equal(r.roe, null); // negative equity makes the ratio meaningless
  assert.equal(r.roa, null);
  assert.ok(Math.abs(r.netMargin + 0.05) < 1e-9);
});

test("a predecessor registration's history is joined on", () => {
  const old = ED.extractFacts({
    facts: { "us-gaap": { Revenues: usd([row("2022-01-01", "2022-12-31", 300, "2023-02-15", "10-K")]) } },
  });
  const cur = ED.extractFacts(company());
  const merged = ED.mergeFacts(cur, old);
  assert.equal(merged.flows.revenue[0][1], d("2022-12-31"));
  assert.equal(merged.flows.revenue.length, cur.flows.revenue.length + 1);
});

test("filings list keeps reports and announcements and always the latest report", () => {
  const n = 12;
  const json = {
    filings: {
      recent: {
        form: ["4", ...Array(n).fill("8-K"), "10-Q"],
        filingDate: ["2026-12-01", ...Array(n).fill("2026-11-20"), "2026-10-30"],
        items: ["", "2.02,9.01", "5.02", ...Array(n - 2).fill("8.01"), ""],
        accessionNumber: Array(n + 2).fill("0000320193-26-000026"),
        primaryDocument: Array(n + 2).fill("doc.htm"),
      },
    },
  };
  const out = ED.parseFilings(json, 320193, 6);
  assert.equal(out.length, 7); // six announcements + the quarterly report
  assert.equal(out[0].about, "financial results");
  assert.equal(out[1].about, "executive or director change");
  assert.equal(out[2].about, null);
  assert.equal(out[6].form, "10-Q");
  assert.equal(out[0].url, "https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/doc.htm");
});

test("describe() turns filings into the figures the app shows", () => {
  const entry = {
    facts: ED.extractFacts(company()),
    filings: [{ form: "10-Q", label: "Quarterly report", about: null, filed: "2025-11-01", url: "u" }],
  };
  const now = Date.parse("2025-11-21T12:00:00Z");
  const x = ED.describe(entry, 10, [], "TEST", now);
  assert.equal(x.periodEnd, "2025-09-30");
  assert.equal(x.revenue, 500);
  assert.equal(x.pe, 9.6); // 480 / 50
  assert.equal(x.netMarginPct, 10);
  assert.equal(x.shareChangePct, -4);
  assert.equal(x.lastReport.daysAgo, 20);
  // a company that stopped filing long ago shows nothing
  assert.equal(ED.describe(entry, 10, [], "TEST", Date.parse("2027-06-01T00:00:00Z")), null);
  assert.equal(ED.describe(null, 10, [], "TEST", now), null);
});
