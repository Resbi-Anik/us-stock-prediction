const test = require("node:test");
const assert = require("node:assert/strict");
const N = require("../news.js");

test("only established newsrooms count as publishers", () => {
  assert.equal(N.publisherOf("Reuters"), "Reuters");
  assert.equal(N.publisherOf("Bloomberg.com"), "Bloomberg");
  assert.equal(N.publisherOf("The Wall Street Journal"), "WSJ");
  assert.equal(N.publisherOf("AP News"), "AP");
  assert.equal(N.publisherOf("The Motley Fool"), null);
  assert.equal(N.publisherOf("Benzinga"), null);
  assert.equal(N.publisherOf(null), null);
});

test("headline events: what happened decides the tone", () => {
  const s = (t, k) => N.scoreHeadline(t, k);
  assert.deepEqual(
    [s("Apple beats estimates as iPhone sales surge").event, s("Apple beats estimates as iPhone sales surge").tone > 0.5],
    ["earnings", true]
  );
  const cut = s("Tesla cuts full-year delivery forecast, shares slide");
  assert.equal(cut.event, "guidance");
  assert.equal(cut.tone, -1);
  assert.equal(s("Pfizer raises 2027 profit forecast after strong quarter").tone, 1);
  assert.equal(s("Morgan Stanley upgrades Boeing to overweight").event, "analyst");
  assert.ok(s("Morgan Stanley upgrades Boeing to overweight").tone > 0);
  assert.equal(s("Chip stocks fall after House passes bill tightening AI export controls").event, "regulatory");
  assert.ok(s("Meta fined $1.3 billion by EU").tone < 0);
  assert.ok(s("FDA approves Eli Lilly's weight-loss pill").tone > 0);
  assert.ok(s("Costco declares special dividend").tone > 0);
  // a probe ending is good news despite the vocabulary
  assert.ok(s("Trump Officials Signal End to Debanking Probes Into JPMorgan, Other Big Banks").tone > 0);
  assert.ok(s("Regulators open antitrust probe into Google").tone < 0);
  // a mixed report nets out between the two
  const mixed = s("Walmart revenue rises 5% but profit misses estimates").tone;
  assert.ok(mixed < 0.5 && mixed > -1);
  // nothing directional
  assert.deepEqual(s("Company to present at investor conference"), { tone: 0, event: null, fundamental: false });
});

test("price commentary is separated from real events, and speculation is discounted", () => {
  const move = N.scoreHeadline("Nvidia stock sinks, leading the chip sector lower");
  assert.equal(move.event, "price");
  assert.equal(move.fundamental, false);
  assert.ok(move.tone < 0);
  // "a Buy" in a question is not an acquisition, and a question is not news
  const q = N.scoreHeadline("Is Nvidia Stock a Buy for 2027?");
  assert.equal(q.fundamental, false);
  assert.ok(Math.abs(q.tone) <= 0.3);
  const sure = N.scoreHeadline("Boeing shares fall after 737 delivery delay").tone;
  const maybe = N.scoreHeadline("Boeing shares could fall after 737 delivery delay").tone;
  assert.ok(Math.abs(maybe) < Math.abs(sure));
});

test("tone is about the named company, not the other one in the headline", () => {
  const title = "Intel wins major China AI chip commitments as Nvidia falters";
  assert.ok(N.scoreHeadline(title, ["intel"]).tone > 0);
  assert.ok(N.scoreHeadline(title, ["nvidia"]).tone < 0);
});

test("a bank quoted as an analyst is not news about the bank", () => {
  const jpm = ["jpmorgan", "jp morgan"];
  const voice = (t) => N.isBrokerVoice(t, jpm, N.scoreHeadline(t, jpm).event);
  assert.ok(voice("JPMorgan upgrades this lawn stock on cheap valuation"));
  assert.ok(voice("JPMorgan Slashes S&P 500 Target to Street-Low 7,700 for 2027"));
  assert.ok(!voice("JPMorgan raises its profit forecast after strong quarter"));
  assert.ok(!voice("Analysts upgrade JPMorgan to overweight"));
  // and for the company on the receiving end it still counts
  assert.ok(!N.isBrokerVoice("JPMorgan upgrades Boeing to overweight", ["boeing"], "analyst"));
});

test("relevance: whole words for short names, prefixes for long ones", () => {
  const ups = N.relevanceKeys("UPS", "United Parcel Service, Inc.");
  assert.ok(N.isRelevant("UPS raises guidance", ups));
  assert.ok(!N.isRelevant("Analysts see upside in chip stocks", ups));
  const xom = N.relevanceKeys("XOM", "Exxon Mobil Corporation");
  assert.ok(N.isRelevant("ExxonMobil's new field comes online", xom));
  const aapl = N.relevanceKeys("AAPL", "Apple Inc.");
  assert.ok(N.isRelevant("Apple's services revenue hits record", aapl));
  assert.ok(!N.isRelevant("Stocks slide as yields jump", aapl));
  // companies without a press-name entry fall back to the cleaned listed name
  assert.equal(N.cleanName("Applied Materials, Inc."), "Applied Materials");
  assert.equal(N.cleanName("The Sherwin-Williams Company"), "Sherwin-Williams");
  assert.equal(N.searchName("AMAT", "Applied Materials, Inc."), "Applied Materials");
  assert.equal(N.searchName("GOOGL", "Alphabet Inc."), "google");
  assert.ok(N.isRelevant("Applied Materials lifts outlook", N.relevanceKeys("AMAT", "Applied Materials, Inc.")));
});

test("quote pages and automated price recaps are not news", () => {
  assert.ok(N.isJunk("amat.o"));
  assert.ok(N.isJunk("Applied Materials Inc. (AMAT) Financials - The Wall Street Journal"));
  assert.ok(N.isJunk("PepsiCo Inc. stock outperforms competitors on strong trading day"));
  assert.ok(N.isJunk("AMD Stock Price | Advanced Micro Devices Inc. Stock Quote (U.S.: Nasdaq)"));
  assert.ok(N.isJunk("GASU33 | Low Sulphur Gasoil Sep 2033 Advanced Charts"));
  assert.ok(!N.isJunk("Congress Moves to Tighten AI Chip Export Restrictions on China"));
  // "Advanced" is a word, not a rally
  assert.equal(N.scoreHeadline("Advanced packaging plant opens in Arizona").tone, 0);
});

test("feed parsing: strips the publisher suffix, drops off-list and stale items", () => {
  const now = Date.parse("2026-01-10T12:00:00Z");
  const item = (title, source, date) =>
    `<item><title>${title}</title><link>https://example.test/a</link><pubDate>${date}</pubDate><source url="https://x.test">${source}</source></item>`;
  const rss =
    "<rss><channel>" +
    item("Apple beats estimates as iPhone sales surge - Reuters", "Reuters", "Fri, 09 Jan 2026 14:00:00 GMT") +
    item("Apple beats estimates as iPhone sales surge - Reuters", "Reuters", "Fri, 09 Jan 2026 15:00:00 GMT") + // duplicate
    item("5 Reasons Apple Stock Will Soar - The Motley Fool", "The Motley Fool", "Fri, 09 Jan 2026 14:00:00 GMT") +
    item("Apple &amp; Google face new EU antitrust probe - Bloomberg.com", "Bloomberg.com", "Thu, 08 Jan 2026 09:00:00 GMT") +
    item("Apple cuts iPhone forecast - CNBC", "CNBC", "Mon, 01 Dec 2025 09:00:00 GMT") + // older than the window
    "</channel></rss>";
  const items = N.parseRss(rss);
  assert.equal(items.length, 5);
  assert.equal(items[0].title, "Apple beats estimates as iPhone sales surge");
  const heads = N.prepareHeadlines(items, ["apple"], { now });
  assert.deepEqual(heads.map((h) => h.source), ["Reuters", "Bloomberg"]);
  assert.equal(heads[1].title, "Apple & Google face new EU antitrust probe");
  assert.equal(heads[1].event, "regulatory");
});

test("news summary: recent, on-topic headlines dominate; a lone headline is dampened", () => {
  const now = Date.parse("2026-01-10T00:00:00Z");
  const day = 86400000;
  const h = (tone, ageDays, relevant = true, fundamental = false) => ({
    title: "t" + ageDays + tone + relevant, link: null, ts: now - ageDays * day, source: "Reuters",
    tone, event: fundamental ? "earnings" : tone ? "price" : null, fundamental, relevant,
  });
  // three on-topic headlines: fresh positive x2 outweighs an old negative
  const a = N.summariseNews([h(1, 0, true, true), h(1, 1), h(-1, 6), h(-1, 0, false), h(-1, 0, false)], now);
  assert.ok(a.sentiment > 0.5, `got ${a.sentiment}`);
  assert.equal(a.relevant, 3);
  assert.deepEqual(a.events, { earnings: 1 });
  assert.deepEqual(a.sources, ["Reuters"]);
  assert.equal(a.headlines[0].event, "earnings"); // the real event is listed first
  // a single toned headline is dampened, not reported as certainty
  const b = N.summariseNews([h(1, 0), h(0, 0), h(0, 1)], now);
  assert.ok(b.sentiment > 0 && b.sentiment < 0.5, `got ${b.sentiment}`);
  assert.equal(b.eventSentiment, null);
  assert.equal(N.summariseNews([], now), null);
  // a sector-wide event that only mentions the company counts at half weight;
  // someone else's price move does not count at all
  const wide = N.summariseNews([h(-1, 0, false, true), h(1, 0, false, false)], now);
  assert.ok(wide.sentiment < 0 && wide.total === 1 && wide.relevant === 0);
  assert.equal(wide.headlines[0].named, false);
  assert.equal(N.summariseNews([h(1, 0, false, false)], now), null);
  const both = N.summariseNews([h(1, 0, true, true), h(-1, 0, false, true)], now);
  assert.ok(both.sentiment > 0, "a named positive outweighs an equally strong unnamed negative");
});

test("headlines from outside the listed newsrooms are shown but never scored", () => {
  const now = Date.parse("2026-12-22T00:00:00Z");
  const item = (title, source) => ({ title, link: "l", ts: now - 3600000, source });
  const heads = N.prepareHeadlines(
    [item("Honeywell beats profit estimates and raises outlook", "Yahoo Finance"), item("Honeywell stock soars on record quarter results", "Yahoo Finance")],
    ["honeywell"],
    { now, requirePublisher: false }
  );
  const only = N.summariseNews(heads, now);
  assert.equal(only.sentiment, null);
  assert.equal(only.pos + only.neg, 0);
  assert.equal(only.headlines.length, 2);
  assert.ok(only.headlines.every((h) => h.tone === 0));
  const mixed = N.summariseNews([...heads, ...N.prepareHeadlines([item("Honeywell cuts full-year outlook on weak demand", "Reuters")], ["honeywell"], { now })], now);
  assert.ok(mixed.sentiment < 0);
  assert.equal(mixed.total, 1);
});

test("a company changing its own forecast is news; a bank changing one is an opinion", () => {
  const now = Date.parse("2026-12-22T00:00:00Z");
  const read = (title, keys, broker) =>
    N.prepareHeadlines([{ title, link: "l", ts: now - 3600000, source: "Reuters" }], keys, { now, broker })[0];
  for (const [title, key, sign] of [
    ["UnitedHealth raises 2025 profit forecast", "unitedhealth", 1],
    ["Philip Morris trims annual profit forecast amid nicotine pouch uncertainty", "philip morris", -1],
    ["ConocoPhillips cuts outlook, logs lower earnings", "conocophillips", -1],
  ]) {
    const h = read(title, [key], false);
    assert.equal(Math.sign(h.tone), sign, title);
    assert.equal(h.event, "guidance");
  }
  assert.equal(read("Goldman cuts oil price forecast", ["goldman"], true).tone, 0);
  // "upgrades" to a product is not an analyst upgrade
  assert.equal(read("Apple unveils AI-powered upgrades to its devices", ["apple"], false).tone, 0);
});

test("a failed search is tried again before giving up", async () => {
  let calls = 0;
  const flaky = (failures) => async () => {
    if (calls++ < failures) throw new Error("dropped");
    return "ok";
  };
  assert.equal(await N.withRetry(flaky(2), [1, 1]), "ok");
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(N.withRetry(flaky(9), [1, 1]), /dropped/);
  assert.equal(calls, 3);
});

test("a search that keeps failing is left alone for a while", async () => {
  let now = 0, calls = 0, up = false;
  const ask = N.circuit(2, 1000, () => now);
  const fn = async () => { calls++; if (!up) throw new Error("down"); return "ok"; };
  for (let i = 0; i < 5; i++) await assert.rejects(ask(fn));
  assert.equal(calls, 2);
  now = 1001; up = true;
  assert.equal(await ask(fn), "ok");
});
