const test = require("node:test");
const assert = require("node:assert/strict");
const { createInsiders, parseReport, reportsIn, MAX_REPORTS } = require("../insiders.js");

const trade = (code, day, shares, price) =>
  `<nonDerivativeTransaction><transactionDate><value>${day}</value></transactionDate><transactionCoding><transactionFormType>4</transactionFormType><transactionCode>${code}</transactionCode></transactionCoding>
   <transactionAmounts><transactionShares><value>${shares}</value></transactionShares><transactionPricePerShare>${price == null ? '<footnoteId id="F1"/>' : `<value>${price}</value>`}</transactionPricePerShare></transactionAmounts></nonDerivativeTransaction>`;
const report = (body, { cik = "0000320193", planned = "0", role = "<isOfficer>1</isOfficer><officerTitle>SVP, GC &amp; Secretary</officerTitle>" } = {}) =>
  `<?xml version="1.0"?><ownershipDocument><issuer><issuerCik>${cik}</issuerCik></issuer><reportingOwner><reportingOwnerId><rptOwnerCik>1</rptOwnerCik><rptOwnerName>O'NEIL ANN-MARIE</rptOwnerName></reportingOwnerId>
   <reportingOwnerRelationship>${role}</reportingOwnerRelationship></reportingOwner><aff10b5One>${planned}</aff10b5One><nonDerivativeTable>${body}</nonDerivativeTable></ownershipDocument>`;

test("only purchases and sales in the open market are read, one line a person and side", () => {
  const xml = report(trade("M", "2026-12-01", 5000, 0) + trade("S", "2026-12-01", 100, 10) + trade("S", "2026-12-02", 300, 20) + trade("F", "2026-12-02", 50, 20) + trade("P", "2026-12-03", 7, null), { planned: "1" });
  assert.deepEqual(parseReport(xml, 320193), [
    { day: "2026-12-02", name: "O'Neil Ann-Marie", role: "SVP, GC & Secretary", side: "sell", shares: 400, price: 17.5, value: 7000, planned: true },
    { day: "2026-12-03", name: "O'Neil Ann-Marie", role: "SVP, GC & Secretary", side: "buy", shares: 7, price: null, value: null, planned: true },
  ]);
  assert.deepEqual(parseReport(xml, 999), [], "a report about another company");
  assert.deepEqual(parseReport("not xml", 320193), []);
  assert.equal(parseReport(report(trade("S", "2026-12-01", 1, 1), { role: "<isDirector>true</isDirector>" }), 320193)[0].role, "Director");
  assert.equal(parseReport(report(trade("S", "2026-12-01", 1, 1), { role: "<isTenPercentOwner>1</isTenPercentOwner>" }), 320193)[0].role, "Owns over 10%");
});

const NOW = Date.UTC(2026, 11, 31);
const listOf = (rows) => ({ filings: { recent: { form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), accessionNumber: rows.map((_, i) => `0001-26-00000${i}`), primaryDocument: rows.map((r) => r[2] || "xslF345X05/form4.xml") } } });

test("the reports of the last three months are found, at the address of their data", () => {
  const got = reportsIn(listOf([["4", "2026-12-20"], ["8-K", "2026-12-19"], ["4/A", "2026-12-18"], ["4", "2026-12-01", "old.txt"], ["4", "2026-01-01"]]), 5, NOW);
  assert.deepEqual([got.total, got.reports[0].url, got.reports[0].page], [1, "https://www.sec.gov/Archives/edgar/data/5/000126000000/form4.xml", "https://www.sec.gov/Archives/edgar/data/5/000126000000/xslF345X05/form4.xml"]);
  assert.equal(reportsIn(listOf(Array(40).fill(["4", "2026-12-20"])), 5, NOW).reports.length, MAX_REPORTS);
  assert.equal(reportsIn(null, 5, NOW).total, 0);
});

test("asked for once while it loads and for half a day after; a failure is not asked again at once", async () => {
  let t = NOW;
  let asked = 0;
  let down = false;
  const source = {
    enabled: () => true, pad: String, cikOf: async (s) => (s === "NONE" ? undefined : 320193),
    getJson: async () => {
      asked++;
      if (down) throw new Error("HTTP 503");
      return listOf([["4", "2026-12-20"], ["4", "2026-12-19"]]);
    },
    getText: async (url) => report(trade("S", url.includes("000000/") ? "2026-12-18" : "2026-12-19", 1, 1)),
  };
  const I = createInsiders({ source, now: () => t, gap: 0 });
  const [a, b] = await Promise.all([I.get("AAPL"), I.get("AAPL")]);
  assert.equal(a, b);
  assert.deepEqual([a.read, a.total, a.trades.map((x) => x.day)], [2, 2, ["2026-12-19", "2026-12-18"]]);
  await I.get("AAPL");
  assert.equal(asked, 1);
  t += 13 * 3600e3;
  down = true;
  const quiet = console.error;
  console.error = () => {};
  try {
    await assert.rejects(I.get("AAPL"), (e) => e.shown && e.status === 502);
    await assert.rejects(I.get("AAPL"), (e) => e.shown);
    assert.equal(asked, 2);
    await assert.rejects(I.get("NONE"), (e) => e.shown);
  } finally {
    console.error = quiet;
  }
});

test("one person asking for many stocks does not shut out the others", async () => {
  let go;
  const gate = new Promise((r) => (go = r));
  const source = { enabled: () => true, pad: String, cikOf: async () => 320193, getJson: async () => (await gate, listOf([["4", "2026-12-20"]])), getText: async () => report(trade("S", "2026-12-18", 1, 1)) };
  const I = createInsiders({ source, now: () => Date.UTC(2026, 11, 31), gap: 0 });
  const mine = ["A", "B", "C"].map((s) => I.get(s, "ada"));
  await assert.rejects(I.get("D", "ada"), (e) => e.shown && e.status === 429);
  const same = I.get("A", "ada"); // asked for already: the same answer
  const bobs = I.get("D", "bob");
  go();
  await Promise.all([...mine, same, bobs]);
  await I.get("E", "ada");
});
