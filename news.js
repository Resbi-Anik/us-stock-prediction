/**
 * News layer — headlines from established financial newsrooms.
 *
 * Sources
 *   Company news  Google News search restricted to the publishers below (each
 *                 item carries its publisher, so anything else is dropped).
 *                 When those name the company fewer than three times, Yahoo
 *                 Finance's per-ticker feed is added FOR READING ONLY: it mixes
 *                 in promotional pieces and was not part of the back-test, so
 *                 it never counts towards the tone or the rank.
 *   Market news   CNBC top news + WSJ Markets feeds, plus the Google News
 *                 business section filtered to the same publishers.
 *
 * Scoring (scoreHeadline)
 *   A headline is read for EVENTS first — earnings vs expectations, guidance
 *   changes, analyst actions, regulatory / legal, contracts, capital returns,
 *   management exits — and only then for price commentary ("shares slide") and
 *   general tone. In a headline with several clauses, only the clauses naming
 *   the company count: "Intel wins China orders as Nvidia falters" is good
 *   news for one and bad news for the other.
 *
 * HOW MUCH NEWS TONE IS WORTH (NEWS_STUDY below)
 *   Google News can be searched by date, so the scorer was back-tested on five
 *   years of monthly snapshots: for each stock, the listed publishers'
 *   headlines from the seven days BEFORE the ranking day (never the day
 *   itself), read exactly as the app reads them. Tone matched what the stock
 *   had just done and said nothing about the following month: reputable news
 *   is in the price within a day. It is therefore shown, and not ranked on.
 */

const { httpGet } = require("./yahoo.js");

// Offline back-test of the reader (cannot be re-run live: ~7,500 dated
// searches). Google ignored the date range for many of them, so only headlines
// dated inside the week before each ranking day are counted. Rank correlations
// are cross-sectional, averaged over the months with enough companies in the news.
const NEWS_STUDY = {
  asOf: "2026-12",
  months: 54, // with at least 15 companies whose news had a tone
  headlines: 88000,
  scoredStockMonths: 1387, // in those months
  sameWeekIc: 0.21, // tone vs the stock's own move that week (t 7.9)
  sameWeekNoPriceIc: 0.13, // the same without headlines that only report the move (t 4.4)
  nextMonthIc: -0.02, // tone vs next month's relative return (t -0.8: nothing)
  nextMonthT: -0.8,
  blendIc: { model: 0.054, withNews: 0.054 }, // ranking without / with a 5% or 15% news weight
  topPickBadNewsPct: 0.9, // top-fifth picks under negative news, next month vs average (t 0.8)
};

const NEWS_WINDOW_DAYS = 7;
const NEWS_HALF_LIFE_DAYS = 3;
const MIN_NAMED = 3; // fewer headlines naming the company than this -> also read Yahoo's ticker feed
const SEARCH_RETRY_MS = [2000, 6000];
const SEARCH_GIVE_UP = 6; // this many companies in a row without an answer = blocked
const SEARCH_PAUSE_MS = 10 * 60000;
const MARKET_WINDOW_HOURS = 36;
const DAY_MS = 86400000;

// name: how it is shown; site: the search restriction; match: the feed's own label
const PUBLISHERS = [
  { name: "Reuters", site: "reuters.com", match: /^reuters/i },
  { name: "Bloomberg", site: "bloomberg.com", match: /^bloomberg/i },
  { name: "WSJ", site: "wsj.com", match: /^(wsj|the wall street journal)/i },
  { name: "Financial Times", site: "ft.com", match: /^(financial times|ft\b)/i },
  { name: "AP", site: "apnews.com", match: /^(ap news|associated press|ap\b)/i },
  { name: "CNBC", site: "cnbc.com", match: /^cnbc/i },
  { name: "Barron's", site: "barrons.com", match: /^barron/i },
  { name: "MarketWatch", site: "marketwatch.com", match: /^marketwatch/i },
];
const SITE_FILTER = "(" + PUBLISHERS.map((p) => "site:" + p.site).join(" OR ") + ")";

/** Canonical publisher name for a feed's source label, or null if not on the list. */
function publisherOf(label) {
  if (!label) return null;
  const p = PUBLISHERS.find((x) => x.match.test(label.trim()));
  return p ? p.name : null;
}

// ---------- which company is a headline about ----------

// The name the press actually uses, where it differs from the listed name.
// First entry is the search phrase; all entries mark a headline as relevant.
const PRESS_NAMES = {
  ANT: ["anthropic"], SPCX: ["spacex"], HONA: ["honeywell aerospace"], TLN: ["talen energy"], CRCL: ["circle internet", "usdc"], TEM: ["tempus ai"],
  VIK: ["viking holdings", "viking cruises"], CART: ["instacart", "maplebear"], HNGE: ["hinge health"], AHR: ["american healthcare reit"],
  NXT: ["nextpower", "nextracker"], SAIL: ["sailpoint"], AS: ["amer sports", "arc'teryx"], FDXF: ["fedex freight"], VG: ["venture global"],
  BSP: ["bending spoons"], SUNB: ["sunbelt rentals"], SOLS: ["solstice advanced"], TSM: ["tsmc", "taiwan semiconductor"], SHOP: ["shopify"],
  NET: ["cloudflare"], MSTR: ["microstrategy", "mstr", "saylor"], SNOW: ["snowflake"], NU: ["nubank", "nu holdings"], SPOT: ["spotify"],
  MOD: ["modexus"], CRDO: ["credo technology"], CLS: ["celestica"], LSCC: ["lattice semiconductor"], U: ["unity software"], SE: ["sea limited", "sea ltd", "shopee", "garena"],
  NVO: ["novo nordisk", "novo"], RVMD: ["revolution medicines"], CDE: ["coeur mining"], PBR: ["petrobras"], TEAM: ["atlassian"], ATI: ["ati inc", "allegheny technologies"],
  BP: ["bp"], TSEM: ["tower semiconductor"], CRS: ["carpenter technology"], ASX: ["ase technology"], CNQ: ["canadian natural"], FROG: ["jfrog"],
  BURL: ["burlington stores"], ZM: ["zoom communications", "zoom video"], DKS: ["dick's sporting"], FWONK: ["formula one", "formula 1", "liberty media"],
  AAPL: ["apple"], MSFT: ["microsoft"], NVDA: ["nvidia"], AMD: ["amd", "advanced micro"],
  GOOGL: ["google", "alphabet"], META: ["meta", "facebook", "instagram"], AMZN: ["amazon"],
  TSLA: ["tesla"], NFLX: ["netflix"], DIS: ["disney"], CRM: ["salesforce"], ORCL: ["oracle"],
  INTC: ["intel"], CSCO: ["cisco"], QCOM: ["qualcomm"], TXN: ["texas instruments"], IBM: ["ibm"],
  MU: ["micron"], KLAC: ["kla corp", "kla"], ANET: ["arista"], CDNS: ["cadence design", "cadence"],
  "BRK-B": ["berkshire hathaway", "berkshire", "buffett"], T: ["at&t"], VZ: ["verizon"],
  TMUS: ["t-mobile"], CHTR: ["charter communications", "charter"],
  JNJ: ["johnson & johnson", "j&j"], PG: ["procter & gamble", "procter", "p&g"], KO: ["coca-cola", "coke"],
  PEP: ["pepsico", "pepsi"], WMT: ["walmart"], COST: ["costco"], TGT: ["target corp", "target"],
  PM: ["philip morris"], MDLZ: ["mondelez"], CL: ["colgate-palmolive", "colgate"], XOM: ["exxon"], CVX: ["chevron"],
  SLB: ["schlumberger", "slb"], OXY: ["occidental"], EOG: ["eog resources", "eog"],
  WMB: ["williams companies", "williams cos"], JPM: ["jpmorgan", "jp morgan", "j.p. morgan"],
  BAC: ["bank of america", "bofa"], WFC: ["wells fargo"], GS: ["goldman sachs", "goldman"],
  MS: ["morgan stanley"], C: ["citigroup", "citi"], AXP: ["american express", "amex"],
  BLK: ["blackrock"], SCHW: ["schwab"], SPGI: ["s&p global"], V: ["visa"], MA: ["mastercard"],
  UNH: ["unitedhealth"], LLY: ["eli lilly", "lilly"], PFE: ["pfizer"], MRK: ["merck"],
  ABBV: ["abbvie"], TMO: ["thermo fisher"], ABT: ["abbott"], BMY: ["bristol myers", "bristol-myers"],
  GILD: ["gilead"], CVS: ["cvs"], VRTX: ["vertex pharmaceuticals", "vertex"],
  BA: ["boeing"], CAT: ["caterpillar"], GE: ["ge aerospace", "general electric", "ge"],
  HON: ["honeywell"], UNP: ["union pacific"], UPS: ["ups", "united parcel"], LMT: ["lockheed"],
  DE: ["deere"], MMM: ["3m"], GD: ["general dynamics"], NOC: ["northrop"], ETN: ["eaton"],
  EMR: ["emerson electric", "emerson"], GM: ["general motors", "gm"], F: ["ford"],
  HD: ["home depot"], MCD: ["mcdonald's", "mcdonald"], NKE: ["nike"], LOW: ["lowe's", "lowes"],
  BKNG: ["booking holdings", "booking.com"], TJX: ["tjx"], ORLY: ["o'reilly automotive", "o'reilly"],
  CMG: ["chipotle"], MAR: ["marriott"], LIN: ["linde"], APD: ["air products"],
  FCX: ["freeport-mcmoran", "freeport"], DOW: ["dow inc", "dow chemical"], NEE: ["nextera"],
  SO: ["southern co", "southern company"], AMT: ["american tower"], PLD: ["prologis"],
  XYZ: ["block inc", "cash app", "jack dorsey"], BALL: ["ball corp"], FOXA: ["fox corp", "fox news", "fox sports"], NWSA: ["news corp"],
  FLEX: ["flex ltd"], HPQ: ["hp inc", "hp"], GEN: ["gen digital"], UAL: ["united airlines"], LUV: ["southwest airlines"],
  SMCI: ["super micro", "supermicro"], P: ["everpure", "pure storage"], FFIV: ["f5"], L: ["loews corp"], J: ["jacobs solutions"],
  DD: ["dupont"], EL: ["estée lauder", "estee lauder"], BEN: ["franklin templeton", "franklin resources"],
  HIG: ["hartford insurance", "the hartford"], EG: ["everest group", "everest re"], WTW: ["willis towers watson", "wtw"],
  FIS: ["fidelity national information", "fis"], CARR: ["carrier global"], DOV: ["dover corp"], TSN: ["tyson foods"],
  SKYD: ["skydance", "paramount"], SJM: ["j.m. smucker", "smucker"], EIX: ["edison international", "southern california edison"],
  EQT: ["eqt corp"], KEY: ["keycorp", "keybank"], AOS: ["a.o. smith", "a. o. smith"], WRB: ["w.r. berkley", "w. r. berkley"],
  TROW: ["t. rowe price", "t. rowe"], JBHT: ["j.b. hunt", "jb hunt"], DHI: ["d.r. horton", "dr horton"], CHRW: ["c.h. robinson", "ch robinson"],
  ADM: ["archer daniels", "archer-daniels", "adm"], LULU: ["lululemon"], BG: ["bunge"], FICO: ["fico", "fair isaac"], GEHC: ["ge healthcare"],
  MGM: ["mgm resorts"], COIN: ["coinbase"], PKG: ["packaging corp"], SW: ["smurfit westrock"], ON: ["on semiconductor", "onsemi"],
  RKT: ["rocket companies", "rocket mortgage"], PEG: ["public service enterprise", "pseg"], DOC: ["healthpeak"], RF: ["regions financial", "regions bank"],
  EXPD: ["expeditors"], MTD: ["mettler-toledo"], ERIE: ["erie indemnity", "erie insurance"], COO: ["cooper companies", "coopercompanies"], ALL: ["allstate"],
};
// Tickers that are also words, first names or something else's initials ("dow", "key", "has").
const WORD_TICKERS = new Set(
  ("all now low cost fast ice met well app cat dash mar tel lin dow ter flex gen echo yum has len deck ball key ben ares amp coin bro ste coo fix luv " +
    "rol mas txt hal exe peg doc kim reg ess erie eqt cms cnc alb iff dri hig a on it " +
    "ant shop net snow spot team mod sail cart frog asx cls tem ati").split(" "),
);
// First words that say little about which company is meant: "Federal Realty" is not "Federal Reserve".
const ORDINARY = new Set(
  ("bank first fair super general texas american international global federal public state fifth united universal news best genuine tractor dollar church " +
    "constellation rocket arch willis raymond northern cincinnati huntington brown citizens principal regions franklin fidelity jack globe quest west charles " +
    "cooper align henry comfort carrier crown iron extra essex host invitation regency camden martin vulcan steel packaging consolidated edison pinnacle expand " +
    "stanley jacobs tyler zebra ralph norwegian everest avery capital digital realty boston simon applied interactive automatic royal live waste cardinal intuitive " +
    "marathon phillips baker williams dominion johnson parker illinois republic norfolk analog").split(" "),
);
const GENERIC = new Set(["the", "inc", "corp", "corporation", "company", "group", "holdings", "plc", "and"]);
const SUFFIX = /[,.]? (Inc|Incorporated|Corporation|Corp|Company|Co|plc|PLC|Ltd|Limited|Holdings|Holding|Group|N\.V|NV|S\.A|SE|L\.P)\.?(?=$|,| )/g;

/** The listed name without its corporate suffixes ("Applied Materials, Inc." -> "Applied Materials"). */
function cleanName(name) {
  return (name || "")
    .replace(/^The /, "")
    .replace(SUFFIX, "")
    .replace(/\s*\(.*\)$/, "")
    .replace(/[\s,.&]+$/, "")
    .trim();
}

/** The phrase to search the press for. */
function searchName(symbol, name) {
  return (PRESS_NAMES[symbol] && PRESS_NAMES[symbol][0]) || cleanName(name) || symbol;
}

/** Lower-case phrases that mark a headline as being about this company. */
function relevanceKeys(symbol, name) {
  const keys = new Set(PRESS_NAMES[symbol] || []);
  if (symbol.length >= 3 && !WORD_TICKERS.has(symbol.toLowerCase())) keys.add(symbol.toLowerCase());
  if (!PRESS_NAMES[symbol] && name) {
    const clean = cleanName(name).toLowerCase();
    if (clean.length >= 3) keys.add(clean);
    const first = clean.split(/[\s,.]+/).filter((w) => w && !GENERIC.has(w))[0];
    if (first && first.length >= 4 && !ORDINARY.has(first)) keys.add(first);
  }
  return [...keys];
}

const plain = (s) => " " + s.toLowerCase().replace(/['’]s\b/g, "").replace(/[^a-z0-9&\-]+/g, " ") + " ";

// Company names that are also ordinary words or other people's names. A
// headline is about something else when `not` matches, or `only` does not.
const NAMESAKES = {
  honeywell: { not: /\bhoneywell aerospace\b/i }, // separate companies since 2026
  fedex: { not: /\bfedex freight\b/i },
  arm: { only: /^Arm(?:['’]s)?\b(?! (?:Wrestl|Race|Of|of)\w*)|\bArm (?:Holdings|CEO|Shares|Stock|shares|stock)\b|\bSoftBank\b|\bchip/i },
  sap: { only: /\bSAP\b/ }, // "sap" is also a verb
  shell: { only: /\bShell\b(?! (?:[Cc]ompan|[Oo]ut|[Ss]hock|[Cc]asing|[Gg]ame|[Ee]nters?\b))/ },
  affirm: { only: /\bAffirm(?:['’]s)?\b|\baffirm holdings\b/ }, // ratings are affirmed every day
  chime: { only: /\bChime\b/ },
  visa: { only: /^(?!.*(?:gold card|immigra))visa\b(?![- ](?:ban|free|fees?|holders?|applica|rules?|restrict|process|program|delays?|halts?|policy|curbs?|waiver|barriers?|overstay|revoc|bonds?|issu))|\bvisa['’]s\b|\bvisa inc\b|\b(?:sues?|sued|suing) visa\b|mastercard|american express|amex|^(?!.*(?:gold card|immigra)).*\bcards?\b|payments?|\bstocks?\b|\bshares\b/i },
  ups: { only: /\bUPS\b|[Uu]nited [Pp]arcel/ }, // "ups" is also a verb
  amazon: { not: /\b(?:rain ?forest|deforest\w*|amazon (?:river|basin|jungle|region|tribe\w*|fund|soy)|brazil(?:ian|['’]s)? amazon|amazonas|indigenous)\b/i },
  intel: { not: /^(?!.*\bintel\b).*\bintelligence\b|\bintel (?:agenc|official|committee|sharing|leak|community|brief)\w*|\b(?:military|russian|us|u\.s\.|israeli|ukrain\w+) intel\b(?! (?:stake|deal))/i },
  ford: { not: /\b(?:harrison|doug|gerald|tom|rob|christine|betty) ford\b|\bford (?:foundation|theat\w+)\b|^(?!.*\b(?:plants?|factory|assembly|oakville|windsor|motor)\b).*\bontario\b/i },
  merck: { not: /\bmerck kgaa\b|german\w*(?:'s)? merck|\bdarmstadt\b/i },
  ge: { not: /\bGE (?:Vernova|HealthCare|Appliances)\b/i }, // separate companies now
  schwab: { not: /\bklaus\b|\bdavos\b|\bwef\b|world economic forum/i },
  abbott: { not: /\bgov(?:ernor|\.)? (?:greg )?abbott\b|\bgreg abbott\b|\btexas\b/i },
  colgate: { not: /\b\d+[- ]points?\b|\b\d{2,3}-\d{2,3}\b|\b(?:university|college|raiders|basketball|hockey|football|ncaa|patriot league|coach|rebounds|victory|defeats?|scor(?:es|ed|ing)|clemson|syracuse|bucknell|lehigh|lafayette|holy cross)\b/i },
  eaton: { not: /\beaton (?:fire|vance|centre|center|canyon)\b|altadena/i },
};

/** The headline uses the company's name for something else. */
function isNamesake(title, keys) {
  const rule = keys.map((k) => NAMESAKES[k]).find(Boolean);
  if (!rule) return false;
  return rule.only ? !rule.only.test(title) : rule.not.test(title);
}

function isRelevant(title, keys) {
  if (!keys.length) return true;
  const t = plain(title);
  keys = keys.map((k) => plain(k).trim()); // "lowe's" is "lowe" in a cleaned title
  // long keys may be a prefix ("exxon" in "exxonmobil"); short ones must be whole words
  return keys.some((k) => (k.length >= 5 ? t.includes(" " + k) : t.includes(" " + k + " ")));
}

// ---------- headline -> tone and event ----------

const G = "(?:guidance|forecasts?|outlook|view|estimates?|targets?|projections?)";
const FIN = "(?:profit|revenue|sales|earnings|income|margins?|results|bookings|deliveries|shipments|production|subscribers|demand|orders)";
const UP = "(?:rais|lift|boost|hik|increas|upp|improv)\\w*";
const DOWN = "(?:cut|lower|slash|trim|reduc|pull|withdr|suspend)\\w*";

// [pattern, tone, event] — what happened, in the order a reader would weigh it
const RULES = [
  [/\bstocks? (?:[^ ,]+ )?to buy\b|\btime to buy\b|\bis a buy\b/, 0.4, "analyst"],
  [new RegExp(`\\b${UP}\\b[^,;:]{0,40}\\b${G}\\b`), 1, "guidance"],
  [new RegExp(`\\b${DOWN}\\b[^,;:]{0,40}\\b${G}\\b`), -1, "guidance"],
  [new RegExp(`\\b${G}\\b[^,;:]{0,25}\\b(?:beats?|tops?|above|ahead of|exceeds?)\\b`), 0.8, "guidance"],
  [new RegExp(`\\b${G}\\b[^,;:]{0,25}\\b(?:miss\\w*|below|short of|disappoint\\w*|underwhelm\\w*)\\b`), -0.8, "guidance"],
  [/\bprofit warning\b|\bwarns? (?:of|on|about) (?:lower |weaker |slower |falling )?(?:profit|sales|revenue|earnings|demand|outlook|margins?|loss)/, -0.9, "guidance"],
  [/\b(?:beats?|tops?|exceed(?:s|ed)?|crush(?:es|ed)?|smash(?:es|ed)?|surpass(?:es|ed)?)\b[^,;:]{0,40}\b(?:estimates?|expectations?|forecasts?|views?|targets?|wall street|street)\b/, 1, "earnings"],
  [/\b(?:miss(?:es|ed)?|falls? short of|lags?|trails?|below)\b[^,;:]{0,40}\b(?:estimates?|expectations?|forecasts?|views?|targets?|wall street|street)\b/, -1, "earnings"],
  [/\bbetter[- ]than[- ](?:expected|feared)\b/, 0.8, "earnings"],
  [/\b(?:worse|weaker|lower)[- ]than[- ]expected\b/, -0.8, "earnings"],
  [new RegExp(`\\b${FIN}\\b[^,;:]{0,30}\\b(?:ris(?:e|es|ing)|rose|jump\\w*|surg(?:e|es|ed|ing)|soar\\w*|climb\\w*|grow\\w*|grew|doubl\\w*|tripl\\w*|record|beats?|tops?)\\b`), 0.7, "earnings"],
  [new RegExp(`\\b${FIN}\\b[^,;:]{0,30}\\b(?:fall\\w*|fell|drop\\w*|declin\\w*|slump\\w*|plung\\w*|tumbl\\w*|shr[iau]nk\\w*|slid\\w*|dip(?:s|ped)?|slow\\w*|weak\\w*|miss\\w*|halv\\w*)\\b`), -0.7, "earnings"],
  [/\b(?:record|strong|robust|blowout|stellar|solid)\b[^,;:]{0,20}\b(?:quarter|results|earnings|profit|revenue|sales|demand|orders)\b/, 0.7, "earnings"],
  [/\b(?:weak|soft|disappointing|dismal|poor|sluggish)\b[^,;:]{0,20}\b(?:quarter|results|earnings|profit|revenue|sales|demand|orders)\b/, -0.7, "earnings"],
  [/\bupgrad(?:e|es|ed)\b|\b(?:rais|lift|boost|hik)\w* (?:its |their )?price target\b|\bprice target (?:raised|lifted|hiked|boosted)\b|\binitiat\w+ (?:at|with) (?:buy|overweight|outperform)\b|\b(?:top|best) pick\b|\b(?:to|at) (?:overweight|outperform)\b|\b(?:raised|lifted|moved|initiated|started|reiterated|rated) (?:to|at) buy\b/, 0.8, "analyst"],
  [/\bdowngrad(?:e|es|ed)\b|\b(?:cut|lower|slash|trim|reduc)\w* (?:its |their )?price target\b|\bprice target (?:cut|lowered|slashed|trimmed)\b|\b(?:to|at) (?:underweight|underperform)\b|\b(?:cut|lowered|moved|initiated|started|rated) (?:to|at) sell\b/, -0.8, "analyst"],
  [/\b(?:fda|regulators?|eu|ec|doj|ftc|court|judge)\b[^,;:]{0,30}\b(?:approv\w*|clear\w*|greenlight\w*|back(?:s|ed)?|sides? with|dismiss\w*)\b|\bwins? (?:fda |eu |regulatory |court |antitrust )?(?:approval|clearance|ruling|case|appeal)\b|\bapproval for\b/, 0.8, "regulatory"],
  [/\b(?:lawsuit|sued|sues|suing|probe[sd]?|investigat\w+|subpoena\w*|antitrust|indict\w+|fraud|scandal|fine[sd]?|penalt\w+|recall\w*|ban(?:s|ned)?|block(?:s|ed)?|reject\w*|export (?:curbs?|controls?|restrictions?|ban)|sanction\w*|tariffs?|crackdown|whistleblower|class action|violat(?:es|ed|ing|ions?)|breach(?:es|ed) (?!tv|\$)|guilty|unlawful(?:ly)?|decepti\w+|misled|discriminat\w+|settle\w* (?:charges|claims|lawsuit))\b/, -0.7, "regulatory"],
  [/\b(?:to acquire|(?<!\b(?:stocks?|shares?|names?|time|ways?|reasons?|chance|need|want|wants|confirmation|you|opportunity|place|cheaper|stocks? \w+|time \w+) )to buy|acquir(?:es|ed|ing)|agrees to (?:buy|acquire|sell)|takeover|merger|merges?|buyout|bid for|offer for|deal to (?:buy|acquire))\b/, 0.2, "deal"],
  [/\b(?:wins?|lands?|secures?|awarded|signs?|inks?|strikes?|struck)\b[^,;:]{0,30}\b(?:contract|deal|order|agreement|partnership|pact)\b|\b(?:partnership|collaboration|pact|supply deal) with\b/, 0.6, "business"],
  [/\b(?:(?:loses?|lost)(?! (?:weight|up to|\d+% of|an average))|cancels?|cancelled|canceled|scraps?|terminat\w+|delays?|delayed|postpon\w+|halts?|halted|suspends?|suspended|shuts?|clos(?:es|ing) (?:plant|stores?|factor\w+))\b/, -0.6, "business"],
  [/\b(?:layoffs?|lay(?:s|ing)? off|job cuts|cut(?:s|ting)? (?:\d[\d,]* )?jobs|restructuring|bankrupt\w*|chapter 11|default\w*|data breach|hack(?:ed)?|outage|strike(?!(?: (?!ends?|after|over|by|at|as|in|threat)[^ ,;:]+){0,5} (?:deals?|agreement|pact|partnership|accord)\b)|walkout|short[- ]seller|writedown|write-down|impairment|charge of)\b/, -0.7, "business"],
  [/\b(?:wins?|gets?|secures?|receives?|gains?|granted)\b[^,;:]{0,30}\b(?:approval|clearance|go-ahead)\b|\bapproved (?:by|in|for)\b|\bapproves? [^,;:]{0,40}\b(?:drug|pill|shot|vaccine|treatment|therapy|jet|plane)\b/, 0.7, "regulatory"],
  [/\b(?:drug|pill|vaccine|therapy|treatment|shot|combo)\b[^;:]{0,60}\b(?:fails?|failed|did not|does not)\b|\b(?:drops?|ends?|abandons?|scraps?) (?:the )?development\b/, -0.7, "business"],
  [/(?<!\bfrom )\b(?:cut(?:s|ting)?|fir(?:es|ing)|axes?|eliminat\w+) [^,;:]{0,25}\b(?:workers?|workforce|jobs|staff|employees)\b/, -0.7, "business"],
  [/\b(?:buyback|repurchase\w*|(?:rais|boost|hik|increas)\w* (?:its |quarterly )?dividend|special dividend|stock split)\b/, 0.6, "capital"],
  [/\b(?:cuts?|suspends?|slash(?:es|ed)?|scraps?) (?:its |quarterly )?dividend\b|\b(?:share|stock|equity) (?:sale|offering)\b|\bdilut\w+/, -0.7, "capital"],
  [/\b(?:ceo|cfo|chief executive|chief financial officer|chairman|founder)\b[^,;:]{0,30}\b(?:resign\w*|steps? down|ousted|fired|departs?|leav(?:es|ing)|quits?|exit(?:s|ing)?)\b|\b(?:resign\w*|steps? down|ousted|fired)\b[^,;:]{0,30}\b(?:ceo|cfo|chief executive)\b/, -0.5, "management"],
];
// price commentary: what the stock already did — not new information by itself
const MOVE_UP = /\b(?:soar\w*|surg(?:e|es|ed|ing)|skyrocket\w*|rocket\w*|jump\w*|spik\w*|rall(?:y|ies|ied|ying)|climb\w*|gain(?:s|ed|ing)?|ris(?:e|es|ing)|rose|advanc(?:e|es|ing)|rebound\w*|recover\w*|pop(?:s|ped)?|record high|all-time high|higher|best (?:day|week|month|quarter|year)|winning streak|roar(?:s|ed|ing))\b/;
const MOVE_DN = /\b(?:plung\w*|plummet\w*|crash\w*|tumbl\w*|sink(?:s|ing)?|sank|slump\w*|collaps\w*|tank(?:s|ed|ing)?|sell-?off|rout|fall(?:s|ing)?|fell|drop(?:s|ped|ping)?|slip(?:s|ped|ping)?|slid(?:e|es|ing)?|declin\w*|dip(?:s|ped)?|los(?:es|ing|t) (?:ground|value)|lower|wipe(?:s|d)? out|worst (?:day|week|month|quarter|year)|losing streak)\b/;
const STOCKY = /\b(?:stock|stocks|shares?|market value|market cap)\b/;
const SOFT_POS = /\b(?:strong|robust|bullish|upbeat|optimis\w+|boom\w*|momentum|breakthrough|milestone|outperform\w*|accelerat\w*|expands?|expansion|wins?|won(?!'t)|tailwinds?|confident|record)\b/;
const SOFT_NEG = /\b(?:warn(?:s|ed|ing)?|weak\w*|soft(?!ware|bank)\w*|bearish|gloom\w*|pessimis\w+|concerns?|worr(?:y|ies|ied)|fears?|risks?|threats?|pressure[sd]?|struggl\w+|falter\w*|troubl\w+|headwinds?|slowdown|slowing|uncertain\w*|crisis|turmoil|woes|setback|blow|hit by|hurt\w*|disappoint\w*|cautious|caution|glut|shortage)\b/;
// asking for a case to be dropped is not winning it
const PLEA = /\b(?:seeks?|moves?|argues?|asks?|wants?|urges?|bid)\b[^,;:]{0,60}\b(?:dismiss\w*|tossed|thrown out|dropped?)\b/;
// an outage or strike that is over is no longer bad news
const ENDED = /\b(?:resolv(?:es|ed)|restor(?:es|ed)|recover(?:s|ed|y)|eases|eased|fixed|ended|ends|back online)\b/;
const SPECULATION = /\b(?:could|might|may|should you|is it time|what to (?:know|watch|expect))\b/;
const CLAUSE = / as | while | but |; | even as | though /;
// a ban or tariff being eased is good news for the company in the headline
const RELIEF = /\b(?:exempt\w*|eas(?:es|ed|ing)|lift(?:s|ed)|paus(?:es|ed)|refunds?|relief|spar(?:es|ed)|rolls? back|waiv\w+)\b[^,;:]{0,40}\b(?:tariffs?|export (?:curbs?|controls?|restrictions?|ban)|sanctions?|(?:delivery|sales) ban)\b|\b(?:tariffs?|export (?:curbs?|controls?|restrictions?|ban)|sanctions?|(?:delivery|sales) ban)\b[^,;:]{0,25}\b(?:exempt\w*|eas(?:es|ed|ing)|lifted|paus(?:es|ed)|refunds?|relief|waiv\w+)\b|\b(?:end(?:s|ed|ing)|lift(?:s|ed|ing)|overturn(?:s|ed)) (?:the |its |a )?ban\b/;
const HOPED = /\b(?:urges?|unless|calls? (?:on|for)|asks?|seeks?|wants?|may|could|might)\b/;
const RESOLVED = /\b(?:overturns?|lifts?|lifted|strikes? down) (?:an? |the )?(?:\w+ )?(?:ban|curbs?|restrictions?|tariffs?)\b|\b(?:averts?|averted|avoids?|avoided|prevent(?:s|ed|ing)?) (?:an? )?(?:\w+ )?strike\b|\b(?:end(?:s|ed|ing)? (?:to |of )?|drop(?:s|ped)? |dismiss\w* |clear(?:s|ed)? (?:of |in )?|settles? |wins? dismissal of |closes? )[^,;:]{0,25}\b(?:probes?|investigations?|lawsuits?|charges|case|suit|inquiry)\b/;

const escapeRe = (k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const nameRe = (keys) => keys.map((k) => escapeRe(plain(k).trim())).join("|");

/** The company itself beat a lawsuit, or the case was thrown out (not just asked to be). */
function wonCase(text, keys) {
  if (/\b(?:lawsuits?|suit|charges|class action)\b[^,;:]{0,50}\b(?:dismissed|tossed|thrown out|dropped|withdrawn|decertified)\b/.test(text)) {
    return !/\b(?:seeks?|moves?|argues?|asks?|wants?|should|bid)\b/.test(text);
  }
  if (!keys || !keys.length) return false;
  return new RegExp(` (?:${nameRe(keys)})[a-z]*(?: [^ ]+){0,3} (?:defeats?|prevails?|beats|wins) (?:[^ ]+ ){0,8}(?:lawsuits?|suit|case|appeal|challenge|claims?|import ban|bid for)\\b`).test(plain(text));
}

/**
 * Where to look for a price move. "Shares fall" can be anywhere, but without a
 * stock word the move must follow the name ("Boeing slides", "Tesla and Ford
 * are falling"): "Coke this fall" and "higher costs" are not price moves.
 */
function moveScope(t, keys) {
  t = t.replace(/\b(?:this|next|last|in|by) (?:the )?fall\b/g, " "); // the season
  if (STOCKY.test(t) || !keys || !keys.length) return t;
  const near = [...plain(t).matchAll(new RegExp(` (?:${nameRe(keys)})[a-z]*((?: [^ ]+){1,2})`, "g"))].map((m) => m[1]);
  const trailing = t.match(/\b(?:is|are) (?:falling|rising|soaring|tumbling|plunging|surging|sinking|jumping)\b/);
  return ` ${near.join(" ")} ${trailing ? trailing[0] : ""} `;
}

/** Drops worries that belong to something else ("a buy amid Nvidia uncertainty") or are called unfounded. */
const ownMood = (t) =>
  t
    .replace(/\b(?:cut|lower|reduc|slash)\w* (?:the )?risks?\b/g, " ") // a drug that "cuts risk of death"
    .replace(/\b(?:amid|despite|without|shrugs? off|(?:don't|not) worry|no)\b(?: [^ ,;:]+){0,4}/g, (m) => m.replace(SOFT_NEG, " "))
    .replace(/\b(?:fears?|concerns?|worries)\b(?=[^;:]{0,40}\b(?:misplaced|overblown|overdone|unfounded|exaggerated|ease[sd]?|fade[sd]?)\b)/g, " ");

/**
 * Read one headline. Returns
 *   tone         -1..1 (0 = nothing directional found)
 *   event        earnings | guidance | analyst | regulatory | deal | business |
 *                capital | management | price | tone | null
 *   fundamental  true when an event rule matched (new information), false for
 *                price commentary and general tone
 * keys: lower-case names of the company the tone should be about (optional).
 */
function scoreHeadline(title, keys) {
  let text = title.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
  if (keys && keys.length) {
    const parts = text.split(CLAUSE);
    if (parts.length > 1) {
      const mine = parts.filter((p) => isRelevant(p, keys) || /^(?:the |its )?(?:stock|shares?)\b/.test(p.trim()));
      if (mine.length && mine.length < parts.length) text = mine.join(" ; ");
    }
  }
  const t = " " + text + " ";

  let sum = 0, hits = 0, event = null, best = 0;
  // a probe or lawsuit ENDING is good news, though it uses all the bad words
  const over = /\b(?:outage|strike)\b/.test(t) && ENDED.test(t) ? t.replace(/\b(?:outage|strike)\b/g, " ") : t;
  const plea = PLEA.test(t);
  const resolved = !plea && (RESOLVED.test(t) || wonCase(text, keys) || (RELIEF.test(t) && !HOPED.test(t)));
  if (resolved) {
    sum += 0.6;
    hits++;
    best = 0.6;
    event = "regulatory";
  }
  for (const [re, tone, ev] of RULES) {
    if (ev === "regulatory" && ((resolved && tone < 0) || (plea && tone > 0))) continue;
    if (!re.test(ev === "business" ? over : t)) continue;
    sum += tone;
    hits++;
    if (Math.abs(tone) > best) {
      best = Math.abs(tone);
      event = ev;
    }
  }
  let move = 0;
  if (STOCKY.test(t) || hits === 0) {
    const near = moveScope(t, keys);
    const up = MOVE_UP.test(near), dn = MOVE_DN.test(near);
    if (up && !dn) move = 0.6;
    else if (dn && !up) move = -0.6;
  }
  let soft = 0;
  const sp = SOFT_POS.test(t), sn = SOFT_NEG.test(ownMood(t));
  if (sp && !sn) soft = 0.4;
  else if (sn && !sp) soft = -0.4;

  // events carry the tone; price commentary and soft words only reinforce an
  // event they agree with, or fill in when no event matched
  let tone;
  if (hits) {
    const extra = Math.sign(move || soft);
    tone = sum / hits + (extra && extra === Math.sign(sum) ? 0.25 * extra : 0);
  } else {
    tone = move || soft;
  }
  if (!event) event = move ? "price" : soft ? "tone" : null;
  // questions and conditionals are speculation, not news
  if (/\?\s*$/.test(title.trim()) || SPECULATION.test(t)) tone *= 0.5;
  return { tone: Math.max(-1, Math.min(1, +tone.toFixed(2))), event, fundamental: hits > 0 };
}

// Banks are quoted as analysts all day: "JPMorgan upgrades X", "Goldman cuts
// its S&P 500 target". That is the bank's opinion of something else, not news
// about the bank.
const BROKERS = new Set(["JPM", "BAC", "WFC", "GS", "MS", "C", "BLK", "SCHW", "SPGI"]);
const RATED = /\b(?:stock|shares?|analysts?|rating|price target|overweight|underweight|outperform|underperform|buy|sell|hold|neutral|pick)\b|\b(?:up|down)graded\b|\bdowngrades?\b|\b(?:goldman|jpmorgan|morgan stanley|citi|bofa|bank of america|barclays|ubs|deutsche|wells fargo|jefferies|bernstein|mizuho|hsbc|evercore|keybanc|oppenheimer|rbc|raymond james|wedbush|piper|cowen|moody|fitch|s&p|street|broker\w*)\b/i;
const BROKER_VERBS =
  "(?:upgrades|downgrades|initiates|reiterates|raises|lifts|boosts|hikes|cuts|slashes|lowers|trims|says|sees|names|picks|expects|warns|strategists?|analysts?|economists?)";

/**
 * True when the company is the one giving the opinion ("Citi sees Africa bond
 * sales topping record"). Only meaningful for BROKERS: when any other company
 * "raises its forecast" that is its own news, and the most important kind.
 */
function isBrokerVoice(title, keys) {
  if (!keys || !keys.length) return false;
  const t = title.toLowerCase().replace(/[’‘]/g, "'");
  const re = new RegExp(`\\b(?:${keys.map(escapeRe).join("|")})(?:'s)?\\b[^,;:]{0,25}\\b${BROKER_VERBS}\\b`);
  if (!re.test(t)) return false;
  // "JPMorgan raises its dividend / profit forecast" is the bank's own news
  return !/\b(?:its|own) (?:dividend|profit|revenue|earnings|full-year|annual|quarterly|outlook|guidance|forecast)\b|\b(?:net )?interest income\b/.test(t);
}

// ---------- feeds ----------

function decodeEntities(s) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&(#39|apos);/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&amp;/g, "&");
}

function rssField(item, tag) {
  const m = item.match(new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`));
  return m ? decodeEntities(m[1].trim()) : null;
}

/** Parse an RSS body into [{title, link, ts, source}] (source = the feed's own label, may be null). */
function parseRss(body) {
  const out = [];
  for (const m of body.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1];
    let title = rssField(it, "title");
    if (!title) continue;
    const source = rssField(it, "source");
    // Google News appends " - Publisher" to every title
    if (source && title.endsWith(" - " + source)) title = title.slice(0, -(3 + source.length)).trim();
    const ts = Date.parse(rssField(it, "pubDate") || "");
    out.push({ title, link: rssField(it, "link"), ts: Number.isNaN(ts) ? null : ts, source });
  }
  return out;
}

async function getFeed(url) {
  const res = await httpGet(url, { timeout: 15000 });
  if (res.status !== 200 || !res.body.includes("<rss")) throw new Error("HTTP " + res.status);
  return parseRss(res.body);
}

/** Stops asking a service that has failed `limit` times in a row, for `pauseMs`. */
function circuit(limit, pauseMs, clock = Date.now) {
  let misses = 0, until = 0;
  return async (fn) => {
    if (clock() < until) throw new Error("paused after repeated failures");
    try {
      const out = await fn();
      misses = 0;
      return out;
    } catch (err) {
      if (++misses >= limit) {
        until = clock() + pauseMs;
        misses = 0;
      }
      throw err;
    }
  };
}
const viaSearch = circuit(SEARCH_GIVE_UP, SEARCH_PAUSE_MS);

/** Run `fn`, trying again after each pause in `waits` (ms) when it fails. */
async function withRetry(fn, waits) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= waits.length) throw err;
      await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
}

const googleSearchUrl = (query) =>
  "https://news.google.com/rss/search?q=" + encodeURIComponent(query) + "&hl=en-US&gl=US&ceid=US:en";
const yahooTickerUrl = (symbol) =>
  `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(symbol)}&region=US&lang=en-US`;

// Not journalism: quote / profile pages and automated daily price recaps.
const JUNK = [
  /^download \S+ data\b|\bresearch & ratings\b|\bcharts? - ft\.com|, [a-z0-9]{8,12}(?::[a-z]{3})? (?:ratings|charts)\b|\boverview \([a-z.]+\)|\b(?:market|industry)\b.*\breport 20\d\d-/i, // data pages, report sellers
  /[–-] company announcement\s*$|\bnet asset value/i, // paid press releases
  /\b(?:stock price|stock quote|share price|financials|sec filings|latest news|stock analysis|historical prices|options chain|company profile|price target & |stock forecast|earnings date)\b/i,
  /\b(?:outperforms?|underperforms?) (?:competitors|the market|market)\b|\bwhen compared to competitors\b|\bon (?:strong|losing|mixed|weak) trading (?:day|session)\b|\bstock (?:rises|falls|sinks|climbs) (?:monday|tuesday|wednesday|thursday|friday), (?:still )?(?:out|under)performs\b/i,
  /^[a-z0-9.\-]{1,12}$/i, // bare ticker pages such as "amat.o"
  /^[A-Z0-9.\-]{1,12} \| /, // "TICKER | Company ..." data pages
  /\b(?:advanced charts?|interactive chart|stock chart|company overview|key statistics|analyst estimates|insider (?:activity|transactions))\b/i,
];
const isJunk = (title) => title.trim().split(/\s+/).length < 4 || JUNK.some((re) => re.test(title));

const normTitle = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Score raw feed items for one company and drop duplicates / stale / off-list items. */
function prepareHeadlines(items, keys, { now = Date.now(), requirePublisher = true, broker = false } = {}) {
  const cutoff = now - NEWS_WINDOW_DAYS * DAY_MS;
  const seen = new Set();
  const heads = [];
  for (const it of items) {
    const publisher = publisherOf(it.source);
    if (requirePublisher && !publisher) continue;
    if (it.ts != null && it.ts < cutoff) continue;
    if (isJunk(it.title) || isNamesake(it.title, keys)) continue;
    const norm = normTitle(it.title);
    if (!norm || seen.has(norm)) continue; // syndicated duplicates
    seen.add(norm);
    let s = scoreHeadline(it.title, keys);
    const opinion = broker
      ? isBrokerVoice(it.title, keys)
      : s.event === "analyst" && !RATED.test(it.title); // "AI-powered upgrades" is a product
    if (opinion) s = { tone: 0, event: null, fundamental: false };
    heads.push({
      title: it.title,
      link: it.link,
      ts: it.ts,
      source: publisher || it.source || null,
      listed: !!publisher,
      tone: s.tone,
      event: s.event,
      fundamental: s.fundamental,
      relevant: isRelevant(it.title, keys),
    });
  }
  return heads;
}

/**
 * Summarise a company's headlines: recency-weighted tone in [-1, 1], dampened
 * when only a couple of headlines carried any signal.
 *
 * Only headlines that NAME the company count. The search also returns stories
 * that mention it somewhere in the article; over five years their tone said
 * little about the stock (correlation 0.05 with the same week's move, against
 * 0.21 for named ones). When a company has little news of its own, the events
 * among them are listed as "wider story", without a tone.
 *
 * heads: [{title, link, ts, source, tone, event, fundamental, relevant}]
 */
function summariseNews(heads, now = Date.now()) {
  const rel = heads.filter((h) => h.relevant);
  const context = rel.length < MIN_NAMED ? heads.filter((h) => !h.relevant && h.fundamental && h.tone) : [];
  const used = [...rel, ...context];
  if (!used.length) return null;
  const weight = (h) => {
    const ageDays = h.ts ? Math.max(0, (now - h.ts) / DAY_MS) : NEWS_WINDOW_DAYS / 2;
    return Math.pow(0.5, ageDays / NEWS_HALF_LIFE_DAYS);
  };
  const tally = (list) => {
    let wNet = 0, wAbs = 0, n = 0;
    for (const h of list) {
      if (!h.tone) continue;
      const w = weight(h);
      wNet += w * h.tone;
      wAbs += w;
      n++;
    }
    return n ? round((wNet / wAbs) * Math.min(1, n / 3)) : null;
  };
  // only the listed newsrooms count towards the tone
  const trusted = rel.filter((h) => h.listed !== false);
  const toned = trusted.filter((h) => h.tone);
  const events = {};
  for (const h of toned) if (h.fundamental) events[h.event] = (events[h.event] || 0) + 1;
  const bySource = {};
  for (const h of used) if (h.source) bySource[h.source] = (bySource[h.source] || 0) + 1;

  // most material first: events about this company, then by how recent
  const rank = (h) => (h.listed !== false ? 0.5 : 0) + (h.relevant ? 4 : 0) + (h.fundamental ? 2 : 0) + (h.tone ? 1 : 0);
  const ordered = [...used].sort((a, b) => rank(b) - rank(a) || (b.ts || 0) - (a.ts || 0));
  const counts = (h) => h.relevant && h.listed !== false;
  return {
    sentiment: tally(trusted),
    // tone of real events only (earnings, guidance, analyst, legal, deals ...)
    eventSentiment: tally(trusted.filter((h) => h.fundamental)),
    pos: toned.filter((h) => h.tone > 0).length,
    neg: toned.filter((h) => h.tone < 0).length,
    total: trusted.length,
    relevant: rel.length,
    events,
    sources: Object.entries(bySource).sort((a, b) => b[1] - a[1]).map(([name]) => name),
    headlines: ordered.slice(0, 6).map((h) => ({
      title: h.title,
      link: h.link,
      published: h.ts ? new Date(h.ts).toISOString().slice(0, 10) : null,
      tone: !counts(h) ? 0 : h.tone > 0 ? 1 : h.tone < 0 ? -1 : 0,
      source: h.source,
      event: counts(h) && h.fundamental ? h.event : null,
      named: h.relevant, // false = a wider story whose article mentions the company
    })),
  };
}

const round = (v) => +v.toFixed(2);

/**
 * A company's news from the listed publishers; when they name it fewer than
 * MIN_NAMED times, Yahoo's ticker feed is added for reading (never scored).
 * null = nothing found; { failed: true } = nothing, and the search was down.
 */
async function fetchCompanyNews(symbol, name) {
  const keys = relevanceKeys(symbol, name);
  let heads = [];
  let via = "publishers";
  let searchFailed = false;
  try {
    // one dropped request must not leave a much-covered company without news
    const url = googleSearchUrl(`"${searchName(symbol, name)}" ${SITE_FILTER} when:${NEWS_WINDOW_DAYS}d`);
    const items = await viaSearch(() => withRetry(() => getFeed(url), SEARCH_RETRY_MS));
    heads = prepareHeadlines(items, keys, { broker: BROKERS.has(symbol) });
  } catch {
    searchFailed = true;
  }
  // Many of a search's hits only mention the company deep in the article, so
  // what counts is how many are actually about it.
  if (heads.filter((h) => h.relevant).length < MIN_NAMED) {
    try {
      const items = await getFeed(yahooTickerUrl(symbol));
      const more = prepareHeadlines(
        items.map((it) => ({ ...it, source: it.source || "Yahoo Finance" })),
        keys,
        { requirePublisher: false, broker: BROKERS.has(symbol) }
      );
      const seen = new Set(heads.map((h) => normTitle(h.title)));
      for (const h of more) if (!seen.has(normTitle(h.title))) heads.push(h);
      if (more.length) via = heads.length > more.length ? "publishers+yahoo" : "yahoo";
    } catch {
      /* keep whatever the search returned */
    }
  }
  const summary = summariseNews(heads);
  if (!summary) return searchFailed ? { failed: true } : null;
  return { ...summary, via, searchFailed };
}

// ---------- market-wide news ----------

const MARKET_FEEDS = [
  { url: "https://www.cnbc.com/id/100003114/device/rss/rss.html", source: "CNBC" },
  { url: "https://feeds.content.dowjones.io/public/rss/RSSMarketsMain", source: "WSJ" },
  { url: "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en", source: null },
];
// keeps the section on markets and the economy rather than lifestyle pieces
const MARKET_TOPIC = /\b(?:stocks?|shares|market|markets|wall street|s&p|nasdaq|dow|fed|federal reserve|powell|rates?|inflation|jobs|payrolls|economy|economic|recession|gdp|tariffs?|trade|treasur\w+|yields?|bonds?|dollar|oil|crude|opec|gold|earnings|profit|chips?|semiconductors?|banks?|export (?:curbs?|controls?)|sanctions?|ipo|merger|bitcoin|crypto)\b/i;

/**
 * What the market as a whole is reading: recent headlines from the listed
 * publishers, newest first, with their tone. Never throws.
 */
async function fetchMarketNews(now = Date.now()) {
  const cutoff = now - MARKET_WINDOW_HOURS * 3600000;
  const results = await Promise.all(
    MARKET_FEEDS.map((f) =>
      getFeed(f.url)
        .then((items) => items.map((it) => ({ ...it, source: f.source || it.source })))
        .catch(() => [])
    )
  );
  const seen = new Set();
  const heads = [];
  for (const it of results.flat()) {
    const publisher = publisherOf(it.source);
    if (!publisher || it.ts == null || it.ts < cutoff || it.ts > now + 3600000) continue;
    if (!MARKET_TOPIC.test(it.title)) continue;
    const norm = normTitle(it.title);
    if (seen.has(norm)) continue;
    seen.add(norm);
    const s = scoreHeadline(it.title);
    heads.push({ title: it.title, link: it.link, ts: it.ts, source: publisher, tone: s.tone, event: s.event });
  }
  if (!heads.length) return null;
  heads.sort((a, b) => b.ts - a.ts);
  const toned = heads.filter((h) => h.tone);
  return {
    at: now,
    tone: toned.length >= 3 ? round(toned.reduce((a, h) => a + h.tone, 0) / toned.length) : null,
    pos: toned.filter((h) => h.tone > 0).length,
    neg: toned.filter((h) => h.tone < 0).length,
    total: heads.length,
    sources: [...new Set(heads.map((h) => h.source))],
    headlines: heads.slice(0, 8).map((h) => ({
      title: h.title,
      link: h.link,
      published: new Date(h.ts).toISOString(),
      tone: h.tone > 0 ? 1 : h.tone < 0 ? -1 : 0,
      source: h.source,
    })),
  };
}

module.exports = {
  PUBLISHERS,
  NEWS_STUDY,
  NEWS_WINDOW_DAYS,
  fetchCompanyNews,
  fetchMarketNews,
  // pure helpers (also used by tests)
  publisherOf,
  cleanName,
  searchName,
  isJunk,
  relevanceKeys,
  isRelevant,
  isNamesake,
  scoreHeadline,
  isBrokerVoice,
  withRetry,
  circuit,
  parseRss,
  prepareHeadlines,
  summariseNews,
};
