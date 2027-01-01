const TIER_QUANTILE = 0.2;

/**
 * Re-rank a (possibly filtered) set of stocks by the final score (validated
 * rank blended with the live tilt) and assign rank / percentile / tier
 * locally, so the Shariah filter re-ranks within its own universe instead of
 * showing global ranks. Returns new objects (does not mutate the payload).
 */
export function rankAndTier(stocks) {
  const score = (s) => s.compositeScore ?? s.validatedPct ?? 0;
  const sorted = [...stocks].sort((a, b) => score(b) - score(a));
  const N = sorted.length;
  const cut = Math.max(1, Math.round(N * TIER_QUANTILE));
  return sorted.map((s, i) => ({
    ...s,
    rank: i + 1,
    rankTotal: N,
    rankPct: N > 1 ? Math.round(((N - 1 - i) / (N - 1)) * 100) : 50,
    verdict: i < cut ? "BUY" : i >= N - cut ? "SELL" : "HOLD",
  }));
}

const ALIASES = {
  ANT: "claude", SPCX: "spacex starlink xai", TSM: "tsmc", CART: "instacart", MSTR: "microstrategy bitcoin", NU: "nubank", SE: "shopee garena", TEAM: "jira trello", FWONK: "f1 formula 1",
  NVO: "ozempic wegovy", VYLR: "pioneer corteva", PBR: "petrobras", SHEL: "royal dutch", MDLN: "medline",
  GOOGL: "google youtube", META: "facebook instagram whatsapp", "BRK-B": "berkshire brkb", JPM: "jp morgan chase",
  MCD: "mcdonalds", KO: "coke", JNJ: "johnson and johnson j&j", RTX: "raytheon", GE: "general electric", PG: "procter and gamble",
};
/** Other words for a field (universe.js has the list), so that a search finds it. */
const FIELD_WORDS = {
  "Gold": "miner miners mine mining precious metal metals", "Copper": "miner miners mine mining metal metals", "Steel": "metal metals",
  "Chips": "chip semiconductor semiconductors", "Chip-making equipment": "semiconductor semiconductors", "Cybersecurity": "cyber security",
  "Computers & phones": "computer phone hardware", "Internet & advertising": "ads social media", "TV, film & music": "streaming movies entertainment media",
  "Telecom": "telecoms mobile wireless broadband", "Cars": "car auto autos ev electric vehicles", "Car sales & parts": "auto autos",
  "Online shopping & delivery": "ecommerce retail", "Home improvement & furniture": "diy retail", "Clothing": "clothes fashion shoes retail", "Restaurants": "restaurant coffee fast food",
  "Travel & hotels": "hotel cruise cruises tourism", "Supermarkets & big stores": "supermarket grocery groceries retail", "Food & drinks": "drink beverages soda snacks",
  "Tobacco": "cigarettes", "Banks": "bank banking", "Brokers & trading": "broker brokerage", "Asset managers": "private equity funds", "Cards & payments": "card payment credit fintech",
  "Insurance": "insurer insurers", "Exchanges & market data": "exchange ratings", "Drugmakers": "drug drugs pharma pharmaceutical pharmaceuticals medicine", "Biotech": "biotechnology vaccines",
  "Health insurance": "insurer insurers", "Hospitals & clinics": "hospital", "Pharmacies & medical supply": "pharmacy drug", "Aerospace & defence": "defense weapons military planes aircraft",
  "Airlines": "airline", "Railways": "railway railroad railroads rail trains", "Parcels & freight": "delivery shipping logistics transport trucking", "Taxis & rides": "taxi transport",
  "Machinery & trucks": "machines tractors construction", "Electrical & power equipment": "electric grid automation", "Heating & cooling": "hvac air conditioning",
  "Oil & gas": "petroleum", "Oil refining": "refiner refiners refinery gasoline petrol", "Pipelines & gas export": "pipeline oil lng", "Oilfield services": "oil drilling",
  "Chemicals & gases": "chemical", "Paint & building materials": "cement construction", "Electricity & gas supply": "electric utility", "Power plants": "nuclear electricity",
  "Data centres": "data center centers reit", "Phone towers": "tower reit", "Warehouses & storage": "warehouse reit", "Shops & malls": "mall reit", "Senior housing & clinics": "reit", "Rental homes": "housing apartments reit",
  "Internet infrastructure": "domains hosting cloud", "Solar panels": "renewable energy", "Video games": "gaming", "News & publishing": "newspapers books media", "Home builders": "homebuilder homebuilders housing construction",
  "Speciality shops": "retail specialty", "Casinos": "casino gambling", "Gadgets & appliances": "electronics", "Toys": "games", "Crops & farm products": "agriculture farming grain", "Alcohol": "beer wine spirits drinks", "Beauty": "cosmetics makeup",
  "AI models & computing": "artificial intelligence cloud", "Quantum computing": "computer computers", "Space": "rocket rockets satellite satellites", "Silver": "miner miners mine mining precious metal metals", "Iron ore": "miner miners mine mining metal metals", "Seeds": "agriculture farming crops",
  "Crypto": "bitcoin cryptocurrency", "Mortgages": "mortgage loans", "Animal health": "pets vet veterinary", "Building & engineering": "construction", "Building products": "construction", "Water equipment": "pumps",
  "Lithium": "battery batteries mining", "Fertiliser": "fertilizer agriculture", "Packaging": "paper boxes", "Water supply": "utility", "Property services": "real estate", "Offices": "office reit", "Hotels & casino property": "hotel reit", "Timber": "wood forest reit",
};
/**
 * A choice beside the fields: stocks far below their high of the past year that
 * the ranking still puts in its better half. Neither the rank nor any other sign
 * tested tells which of them come back (README, "Fallen stocks").
 */
export const FALLEN = "Fallen a lot, may recover";
export const FALLEN_BY = 30; // %
export const isFallen = (s) => s.fromHighPct != null && s.fromHighPct <= -FALLEN_BY && s.rankPct >= 50;
/** The other choice beside the fields: the stocks the reader follows (App marks them `followed`). */
export const FOLLOWING = "Following";
// whole words only: "re" or "com" typed on the way to a name must not bring them all up
const FALLEN_WORDS = new Set(["fallen", "beaten", "comeback", "comebacks", "rebound", "recover", "recovery"]);
const fallenWord = (s, w) => FALLEN_WORDS.has(w) && isFallen(s);

/** Whether a stock is in the chosen sector or field, among the fallen or followed ("" = any; no field has a sector's name). */
export const inField = (s, choice) => !choice || (choice === FOLLOWING ? !!s.followed : choice === FALLEN ? isFallen(s) : s.sector === choice || !!s.fields?.includes(choice));

const plain = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const wordsOf = (v) => String(v || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const FILLER = new Set(["stock", "stocks", "share", "shares", "price", "inc", "corp", "co", "company", "nasdaq", "nyse", "the", "and"]);
const fieldWords = (s) => (s.fields || []).flatMap((f) => wordsOf(f + " " + (FIELD_WORDS[f] || "")));
/**
 * Symbol, company name or everyday name, ignoring spaces and punctuation; or
 * several of them together ("Apple (AAPL)", "NASDAQ:AAPL", "AMZN stock").
 * Or what the company does ("gold", "oil stocks"), or "fallen".
 */
export function matchesQuery(s, query) {
  const q = plain(query);
  const texts = [s.symbol, s.name, ALIASES[s.symbol]];
  if (!q || texts.some((v) => plain(v).includes(q))) return true;
  const typed = wordsOf(query).filter((w) => !FILLER.has(w));
  const own = [...texts.flatMap(wordsOf), ...fieldWords(s)];
  return typed.length > 0 && typed.every((w) => own.some((o) => o.startsWith(w)) || fallenWord(s, w));
}

/** Matches, best first: the exact symbol, a name, a field by its own words, then symbols and words that start with the query. */
export function searchStocks(stocks, query) {
  const q = plain(query);
  if (!q) return [];
  const typed = wordsOf(query).filter((w) => !FILLER.has(w));
  const score = (s) => {
    if (plain(s.symbol) === q || wordsOf(query).includes(plain(s.symbol))) return 0;
    const names = [s.name, ALIASES[s.symbol]].map((v) => String(v || "").toLowerCase());
    if (names.some((v) => plain(v).startsWith(q) || v.split(/\s+/).some((w) => plain(w) === q))) return 1;
    const field = fieldWords(s);
    if (typed.length && typed.every((w) => field.includes(w) || fallenWord(s, w))) return 2; // "gold": the miners before Goldman Sachs
    if (plain(s.symbol).startsWith(q)) return 3;
    if (names.some((v) => v.split(/\s+/).some((w) => plain(w).startsWith(q)))) return 4;
    return 5;
  };
  return stocks
    .filter((s) => matchesQuery(s, query))
    .map((s) => ({ s, k: score(s) }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.s);
}

export function buildSummary(ranked) {
  const buys = ranked.filter((s) => s.verdict === "BUY");
  const sells = ranked.filter((s) => s.verdict === "SELL");
  const avg = (pick) =>
    ranked.length ? +(ranked.reduce((a, s) => a + (pick(s) || 0), 0) / ranked.length).toFixed(1) : null;
  return {
    topRanked: buys.length,
    bottomRanked: sells.length,
    neutrals: ranked.length - buys.length - sells.length,
    avgExpectedRange: avg((s) => s.expectedRangePct),
    avgWeekMove: avg((s) => s.chg5d),
    top: ranked[0] || null,
  };
}
