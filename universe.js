/**
 * The stocks of the app, as of 2027-01-01: 500, in two parts.
 *
 *   SP500   the 400 largest S&P 500 companies by market value, one share class
 *           each. The model is trained and tested on these alone.
 *   ADDED   100 stocks that are new or traded a lot. They are ranked beside the
 *           others, by what was learned from them, but are no part of the test:
 *           a list of what is popular today is a list of what has already risen,
 *           and a test on it would promise too much (README, "400 and 100").
 *
 * How the 100 were chosen, from all US-listed shares on 2026-12-31, each worth
 * $10 billion or more and not in the other part:
 *   new      first traded in 2023 or later, and $100 million or more changes
 *            hands a day: 33
 *   popular  the others with the most money changing hands a day, down to $275
 *            million, until there were 100
 * Left out: a second share class of a company that is here (GOOG).
 *
 * A stock needs about a year of prices to be ranked (MIN_BARS in engine.js). One
 * that is newer is listed without a rank, and gets one by itself.
 *
 * LEFT are the S&P 500 companies that were in the list until 2027-01-01. Their
 * prices are still loaded, for whoever holds, follows or waits for one of them;
 * they are not ranked and not listed.
 *
 * Each stock is tagged with its sector (for sector-neutral ranking) and a
 * Shariah-compliance flag. Within a sector, largest first.
 *
 * Shariah flags: true for what SPUS held in its own file of 2026-12-31. That fund
 * (SP Funds S&P 500 Sharia Industry Exclusions ETF) follows an S&P index of the
 * S&P 500 companies that pass S&P's Shariah screen: no forbidden business, and
 * debt under 33% of the average market value of the past 36 months, so a stock
 * whose price fell or rose lately may look out of place by today's figures. It
 * also leaves out some whole industries, so `false` means "not held by that
 * fund", not "proven forbidden". Screens disagree with each other, and this one
 * changes: https://www.sp-funds.com/spus/ has today's file. The fund looks at
 * S&P 500 companies only, so the 100 added stocks are not screened at all: null.
 * They are APPROXIMATE and informational — NOT a religious ruling. Verify
 * individual names with a screening service such as Zoya or Musaffa.
 *
 * Each entry: [symbol, sector, shariahCompliant]
 *
 * FIELDS, further down, says more plainly what each company does. It is for
 * finding stocks only: the ranking is made within sectors and never reads it.
 */
const SEC = {
  TECH: "Technology",
  COMM: "Communication",
  DISC: "Consumer Discretionary",
  STAP: "Consumer Staples",
  FIN: "Financials",
  HLTH: "Health Care",
  INDU: "Industrials",
  ENER: "Energy",
  MATL: "Materials",
  UTIL: "Utilities",
  RE: "Real Estate",
};

// the S&P 500 companies, LEFT included
const RAW = [
  // Technology
  ["AAPL", SEC.TECH, true], ["MSFT", SEC.TECH, true], ["NVDA", SEC.TECH, true],
  ["AVGO", SEC.TECH, true], ["MU", SEC.TECH, true], ["AMD", SEC.TECH, true],
  ["CSCO", SEC.TECH, true], ["PLTR", SEC.TECH, false], ["PANW", SEC.TECH, true],
  ["ORCL", SEC.TECH, true], ["INTC", SEC.TECH, false], ["ANET", SEC.TECH, true],
  ["CRWD", SEC.TECH, true], ["IBM", SEC.TECH, true], ["TXN", SEC.TECH, true],
  ["AMAT", SEC.TECH, true], ["DELL", SEC.TECH, false], ["LRCX", SEC.TECH, true],
  ["APH", SEC.TECH, false], ["KLAC", SEC.TECH, true], ["QCOM", SEC.TECH, true],
  ["ADI", SEC.TECH, true], ["FTNT", SEC.TECH, true], ["MRVL", SEC.TECH, true],
  ["STX", SEC.TECH, true], ["ACN", SEC.TECH, true], ["WDC", SEC.TECH, false],
  ["CRM", SEC.TECH, true], ["SNDK", SEC.TECH, true], ["MSI", SEC.TECH, false],
  ["GLW", SEC.TECH, true], ["NOW", SEC.TECH, true], ["ADBE", SEC.TECH, true],
  ["SNPS", SEC.TECH, true], ["CDNS", SEC.TECH, true], ["DDOG", SEC.TECH, false],
  ["INTU", SEC.TECH, false], ["MPWR", SEC.TECH, true], ["NXPI", SEC.TECH, true],
  ["HPE", SEC.TECH, false], ["TEL", SEC.TECH, true], ["LITE", SEC.TECH, true],
  ["KEYS", SEC.TECH, false], ["COHR", SEC.TECH, true], ["P", SEC.TECH, true],
  ["ROP", SEC.TECH, true], ["ADSK", SEC.TECH, true], ["OKTA", SEC.TECH, true],
  ["NTAP", SEC.TECH, true], ["WDAY", SEC.TECH, true], ["CIEN", SEC.TECH, true],
  ["MCHP", SEC.TECH, true], ["TER", SEC.TECH, true], ["FLEX", SEC.TECH, true],
  ["VRSN", SEC.TECH, true], ["TDY", SEC.TECH, false], ["JBL", SEC.TECH, true],
  ["HPQ", SEC.TECH, false], ["TWLO", SEC.TECH, true], ["CTSH", SEC.TECH, true],
  ["FFIV", SEC.TECH, true], ["ON", SEC.TECH, true], ["CDW", SEC.TECH, false],
  ["Q", SEC.TECH, true], ["PTC", SEC.TECH, true], ["GEN", SEC.TECH, false],
  ["SWKS", SEC.TECH, true], ["AKAM", SEC.TECH, false], ["SMCI", SEC.TECH, false],
  ["TYL", SEC.TECH, true], ["FSLR", SEC.TECH, true], ["ZBRA", SEC.TECH, true],
  ["TRMB", SEC.TECH, true], ["FICO", SEC.TECH, true], ["GDDY", SEC.TECH, true],
  ["IT", SEC.TECH, true],
  // Communication Services
  ["GOOGL", SEC.COMM, true], ["META", SEC.COMM, false], ["NFLX", SEC.COMM, false],
  ["DIS", SEC.COMM, false], ["VZ", SEC.COMM, false], ["TMUS", SEC.COMM, false],
  ["APP", SEC.COMM, false], ["T", SEC.COMM, false], ["CMCSA", SEC.COMM, false],
  ["LYV", SEC.COMM, false], ["TKO", SEC.COMM, false], ["FOXA", SEC.COMM, false],
  ["SKYD", SEC.COMM, false], ["TTWO", SEC.COMM, false], ["CHTR", SEC.COMM, false],
  ["ECHO", SEC.COMM, false], ["OMC", SEC.COMM, false], ["RDDT", SEC.COMM, true],
  ["NWSA", SEC.COMM, false],
  // Consumer Discretionary
  ["AMZN", SEC.DISC, false], ["TSLA", SEC.DISC, true], ["HD", SEC.DISC, true],
  ["MCD", SEC.DISC, false], ["TJX", SEC.DISC, true], ["SBUX", SEC.DISC, false],
  ["LOW", SEC.DISC, true], ["BKNG", SEC.DISC, true], ["ABNB", SEC.DISC, false],
  ["MAR", SEC.DISC, false], ["CVNA", SEC.DISC, false], ["RCL", SEC.DISC, false],
  ["HLT", SEC.DISC, false], ["GM", SEC.DISC, false], ["DASH", SEC.DISC, true],
  ["ORLY", SEC.DISC, true], ["ROST", SEC.DISC, true], ["GRMN", SEC.DISC, true],
  ["F", SEC.DISC, false], ["AZO", SEC.DISC, true], ["NKE", SEC.DISC, true],
  ["CMG", SEC.DISC, false], ["YUM", SEC.DISC, false], ["EBAY", SEC.DISC, true],
  ["CCL", SEC.DISC, false], ["SN", SEC.DISC, true], ["DHI", SEC.DISC, true],
  ["DRI", SEC.DISC, false], ["EXPE", SEC.DISC, true], ["TPR", SEC.DISC, true],
  ["ULTA", SEC.DISC, true], ["RL", SEC.DISC, true], ["LVS", SEC.DISC, false],
  ["PHM", SEC.DISC, true], ["WSM", SEC.DISC, true], ["BBY", SEC.DISC, true],
  ["TSCO", SEC.DISC, true], ["GPC", SEC.DISC, true], ["HAS", SEC.DISC, false],
  ["LEN", SEC.DISC, false], ["NVR", SEC.DISC, false], ["DPZ", SEC.DISC, false],
  ["LULU", SEC.DISC, true], ["DECK", SEC.DISC, true], ["NCLH", SEC.DISC, false],
  ["WYNN", SEC.DISC, false], ["MGM", SEC.DISC, false], ["APTV", SEC.DISC, false],
  // Consumer Staples
  ["WMT", SEC.STAP, false], ["COST", SEC.STAP, false], ["KO", SEC.STAP, false],
  ["PG", SEC.STAP, true], ["PM", SEC.STAP, false], ["PEP", SEC.STAP, true],
  ["MO", SEC.STAP, false], ["MNST", SEC.STAP, true], ["MDLZ", SEC.STAP, true],
  ["CL", SEC.STAP, true], ["TGT", SEC.STAP, true], ["KMB", SEC.STAP, true],
  ["KDP", SEC.STAP, false], ["KR", SEC.STAP, false], ["SYY", SEC.STAP, false],
  ["EL", SEC.STAP, true], ["HSY", SEC.STAP, true], ["DG", SEC.STAP, false],
  ["ADM", SEC.STAP, true], ["CASY", SEC.STAP, false], ["KHC", SEC.STAP, false],
  ["DLTR", SEC.STAP, false], ["CHD", SEC.STAP, true], ["TSN", SEC.STAP, false],
  ["STZ", SEC.STAP, false], ["BG", SEC.STAP, false], ["GIS", SEC.STAP, false],
  ["SJM", SEC.STAP, false], ["MKC", SEC.STAP, true], ["CLX", SEC.STAP, false],
  ["BF-B", SEC.STAP, false], ["HRL", SEC.STAP, false],
  // Financials (conventional finance -> not compliant; V/MA payments kept)
  ["BRK-B", SEC.FIN, false], ["V", SEC.FIN, false], ["JPM", SEC.FIN, false],
  ["MA", SEC.FIN, false], ["BAC", SEC.FIN, false], ["MS", SEC.FIN, false],
  ["WFC", SEC.FIN, false], ["GS", SEC.FIN, false], ["AXP", SEC.FIN, false],
  ["C", SEC.FIN, false], ["BLK", SEC.FIN, false], ["SCHW", SEC.FIN, false],
  ["BX", SEC.FIN, false], ["CB", SEC.FIN, false], ["IBKR", SEC.FIN, false],
  ["SPGI", SEC.FIN, false], ["PGR", SEC.FIN, false], ["CME", SEC.FIN, false],
  ["MRSH", SEC.FIN, false], ["ICE", SEC.FIN, false], ["COF", SEC.FIN, false],
  ["BNY", SEC.FIN, false], ["KKR", SEC.FIN, false], ["MCO", SEC.FIN, false],
  ["USB", SEC.FIN, false], ["PNC", SEC.FIN, false], ["TRV", SEC.FIN, false],
  ["AJG", SEC.FIN, false], ["AON", SEC.FIN, false], ["APO", SEC.FIN, false],
  ["ALL", SEC.FIN, false], ["NDAQ", SEC.FIN, false], ["HOOD", SEC.FIN, false],
  ["MET", SEC.FIN, false], ["AFL", SEC.FIN, false], ["TFC", SEC.FIN, false],
  ["MSCI", SEC.FIN, false], ["PYPL", SEC.FIN, false], ["XYZ", SEC.FIN, false],
  ["STT", SEC.FIN, false], ["ARES", SEC.FIN, false], ["FITB", SEC.FIN, false],
  ["RKT", SEC.FIN, false], ["AMP", SEC.FIN, false], ["AIG", SEC.FIN, false],
  ["CBOE", SEC.FIN, false], ["PRU", SEC.FIN, false], ["HIG", SEC.FIN, false],
  ["ACGL", SEC.FIN, false], ["WTW", SEC.FIN, false], ["CPAY", SEC.FIN, false],
  ["RJF", SEC.FIN, false], ["NTRS", SEC.FIN, false], ["WRB", SEC.FIN, false],
  ["CINF", SEC.FIN, false], ["MTB", SEC.FIN, false], ["HBAN", SEC.FIN, false],
  ["FISV", SEC.FIN, false], ["COIN", SEC.FIN, false], ["BRO", SEC.FIN, false],
  ["GPN", SEC.FIN, false], ["CFG", SEC.FIN, false], ["L", SEC.FIN, false],
  ["PFG", SEC.FIN, false], ["RF", SEC.FIN, false], ["TROW", SEC.FIN, false],
  ["SYF", SEC.FIN, false], ["KEY", SEC.FIN, false], ["BEN", SEC.FIN, false],
  ["EG", SEC.FIN, false], ["AIZ", SEC.FIN, false], ["ERIE", SEC.FIN, false],
  ["FIS", SEC.FIN, false], ["IVZ", SEC.FIN, false], ["FDS", SEC.FIN, false],
  ["JKHY", SEC.FIN, false], ["GL", SEC.FIN, false],
  // Health Care (insurers and heavy debt -> not compliant)
  ["LLY", SEC.HLTH, true], ["JNJ", SEC.HLTH, true], ["ABBV", SEC.HLTH, true],
  ["MRK", SEC.HLTH, true], ["UNH", SEC.HLTH, false], ["TMO", SEC.HLTH, true],
  ["AMGN", SEC.HLTH, false], ["GILD", SEC.HLTH, true], ["ABT", SEC.HLTH, true],
  ["DHR", SEC.HLTH, true], ["PFE", SEC.HLTH, false], ["ISRG", SEC.HLTH, true],
  ["VRTX", SEC.HLTH, true], ["MCK", SEC.HLTH, true], ["BMY", SEC.HLTH, false],
  ["MDT", SEC.HLTH, true], ["SYK", SEC.HLTH, true], ["REGN", SEC.HLTH, true],
  ["HCA", SEC.HLTH, false], ["MRNA", SEC.HLTH, false], ["CVS", SEC.HLTH, false],
  ["ELV", SEC.HLTH, false], ["COR", SEC.HLTH, true], ["CI", SEC.HLTH, false],
  ["BSX", SEC.HLTH, true], ["CAH", SEC.HLTH, true], ["EW", SEC.HLTH, true],
  ["BDX", SEC.HLTH, true], ["IDXX", SEC.HLTH, true], ["HUM", SEC.HLTH, false],
  ["A", SEC.HLTH, true], ["WAT", SEC.HLTH, true], ["VEEV", SEC.HLTH, false],
  ["IQV", SEC.HLTH, false], ["BIIB", SEC.HLTH, true], ["GEHC", SEC.HLTH, true],
  ["ILMN", SEC.HLTH, true], ["ZTS", SEC.HLTH, false], ["RMD", SEC.HLTH, true],
  ["MTD", SEC.HLTH, true], ["CNC", SEC.HLTH, false], ["LH", SEC.HLTH, true],
  ["ROIV", SEC.HLTH, false], ["DXCM", SEC.HLTH, true], ["DGX", SEC.HLTH, false],
  ["WST", SEC.HLTH, true], ["STE", SEC.HLTH, true], ["INCY", SEC.HLTH, true],
  ["VTRS", SEC.HLTH, false], ["ZBH", SEC.HLTH, false], ["RVTY", SEC.HLTH, true],
  ["CRL", SEC.HLTH, true], ["SOLV", SEC.HLTH, false], ["BAX", SEC.HLTH, false],
  ["UHS", SEC.HLTH, false], ["COO", SEC.HLTH, true], ["DVA", SEC.HLTH, false],
  ["ALGN", SEC.HLTH, true], ["PODD", SEC.HLTH, true], ["HSIC", SEC.HLTH, false],
  // Industrials (defence, airlines and heavy debt -> not compliant)
  ["GE", SEC.INDU, false], ["RTX", SEC.INDU, false], ["CAT", SEC.INDU, false],
  ["GEV", SEC.INDU, true], ["UNP", SEC.INDU, true], ["DE", SEC.INDU, false],
  ["LMT", SEC.INDU, false], ["ETN", SEC.INDU, false], ["BA", SEC.INDU, false],
  ["ADP", SEC.INDU, false], ["PH", SEC.INDU, false], ["UBER", SEC.INDU, true],
  ["GD", SEC.INDU, false], ["PWR", SEC.INDU, true], ["HWM", SEC.INDU, false],
  ["UPS", SEC.INDU, true], ["MMM", SEC.INDU, true], ["WM", SEC.INDU, true],
  ["CSX", SEC.INDU, true], ["CTAS", SEC.INDU, true], ["EMR", SEC.INDU, true],
  ["TT", SEC.INDU, true], ["JCI", SEC.INDU, true], ["NOC", SEC.INDU, false],
  ["ITW", SEC.INDU, true], ["RSG", SEC.INDU, true], ["NSC", SEC.INDU, true],
  ["HON", SEC.INDU, false], ["FDX", SEC.INDU, false], ["TDG", SEC.INDU, false],
  ["VRT", SEC.INDU, true], ["URI", SEC.INDU, true], ["GWW", SEC.INDU, true],
  ["BE", SEC.INDU, true], ["CMI", SEC.INDU, true], ["FAST", SEC.INDU, true],
  ["PCAR", SEC.INDU, false], ["DAL", SEC.INDU, false], ["AME", SEC.INDU, false],
  ["LHX", SEC.INDU, false], ["WAB", SEC.INDU, true], ["FERG", SEC.INDU, true],
  ["ROK", SEC.INDU, true], ["FIX", SEC.INDU, true], ["PAYX", SEC.INDU, false],
  ["CARR", SEC.INDU, true], ["UAL", SEC.INDU, false], ["AXON", SEC.INDU, false],
  ["ODFL", SEC.INDU, true], ["IR", SEC.INDU, true], ["EME", SEC.INDU, false],
  ["CPRT", SEC.INDU, true], ["VLTO", SEC.INDU, true], ["VRSK", SEC.INDU, false],
  ["OTIS", SEC.INDU, true], ["EXPD", SEC.INDU, true], ["DOV", SEC.INDU, true],
  ["HUBB", SEC.INDU, true], ["BR", SEC.INDU, false], ["XYL", SEC.INDU, true],
  ["LUV", SEC.INDU, false], ["JBHT", SEC.INDU, true], ["DD", SEC.INDU, true],
  ["EFX", SEC.INDU, true], ["FTV", SEC.INDU, false], ["ROL", SEC.INDU, true],
  ["SNA", SEC.INDU, false], ["NDSN", SEC.INDU, true], ["LDOS", SEC.INDU, false],
  ["CHRW", SEC.INDU, true], ["IEX", SEC.INDU, true], ["J", SEC.INDU, false],
  ["ALLE", SEC.INDU, true], ["SWK", SEC.INDU, false], ["MAS", SEC.INDU, true],
  ["GNRC", SEC.INDU, true], ["TXT", SEC.INDU, false], ["HII", SEC.INDU, false],
  ["LII", SEC.INDU, true], ["PNR", SEC.INDU, true], ["AOS", SEC.INDU, true],
  // Energy
  ["XOM", SEC.ENER, true], ["CVX", SEC.ENER, false], ["COP", SEC.ENER, true],
  ["VLO", SEC.ENER, false], ["MPC", SEC.ENER, false], ["PSX", SEC.ENER, false],
  ["WMB", SEC.ENER, false], ["EOG", SEC.ENER, true], ["KMI", SEC.ENER, false],
  ["SLB", SEC.ENER, true], ["TRGP", SEC.ENER, false], ["LNG", SEC.ENER, false],
  ["OKE", SEC.ENER, false], ["OXY", SEC.ENER, true], ["FANG", SEC.ENER, true],
  ["DVN", SEC.ENER, false], ["BKR", SEC.ENER, false], ["EQT", SEC.ENER, false],
  ["HAL", SEC.ENER, true], ["TPL", SEC.ENER, true], ["EXE", SEC.ENER, false],
  ["APA", SEC.ENER, false],
  // Materials
  ["LIN", SEC.MATL, true], ["NEM", SEC.MATL, true], ["ECL", SEC.MATL, true],
  ["SHW", SEC.MATL, true], ["FCX", SEC.MATL, true], ["APD", SEC.MATL, true],
  ["NUE", SEC.MATL, true], ["CRH", SEC.MATL, true], ["MLM", SEC.MATL, false],
  ["VMC", SEC.MATL, true], ["STLD", SEC.MATL, true], ["PPG", SEC.MATL, true],
  ["PKG", SEC.MATL, true], ["SW", SEC.MATL, false], ["IFF", SEC.MATL, false],
  ["DOW", SEC.MATL, false], ["AMCR", SEC.MATL, false], ["BALL", SEC.MATL, false],
  ["CF", SEC.MATL, true], ["IP", SEC.MATL, false], ["LYB", SEC.MATL, false],
  ["AVY", SEC.MATL, true], ["ALB", SEC.MATL, true],
  // Utilities (interest-leveraged -> not compliant, except where debt is light)
  ["NEE", SEC.UTIL, false], ["SO", SEC.UTIL, false], ["DUK", SEC.UTIL, false],
  ["CEG", SEC.UTIL, true], ["AEP", SEC.UTIL, false], ["D", SEC.UTIL, false],
  ["SRE", SEC.UTIL, false], ["XEL", SEC.UTIL, false], ["ETR", SEC.UTIL, false],
  ["VST", SEC.UTIL, false], ["EXC", SEC.UTIL, false], ["ED", SEC.UTIL, false],
  ["WEC", SEC.UTIL, false], ["PEG", SEC.UTIL, false], ["PCG", SEC.UTIL, false],
  ["AWK", SEC.UTIL, false], ["AEE", SEC.UTIL, false], ["DTE", SEC.UTIL, false],
  ["ATO", SEC.UTIL, false], ["FE", SEC.UTIL, false], ["CNP", SEC.UTIL, false],
  ["ES", SEC.UTIL, false], ["PPL", SEC.UTIL, false], ["EIX", SEC.UTIL, false],
  ["NRG", SEC.UTIL, false], ["CMS", SEC.UTIL, false], ["NI", SEC.UTIL, false],
  ["EVRG", SEC.UTIL, false], ["LNT", SEC.UTIL, false], ["PNW", SEC.UTIL, false],
  // Real Estate (REIT interest income -> not compliant)
  ["WELL", SEC.RE, true], ["PLD", SEC.RE, false], ["EQIX", SEC.RE, true],
  ["AMT", SEC.RE, false], ["SPG", SEC.RE, false], ["DLR", SEC.RE, false],
  ["PSA", SEC.RE, false], ["O", SEC.RE, false], ["VMRK", SEC.RE, false],
  ["VTR", SEC.RE, false], ["CBRE", SEC.RE, false], ["CCI", SEC.RE, false],
  ["IRM", SEC.RE, false], ["EXR", SEC.RE, false], ["VICI", SEC.RE, false],
  ["SBAC", SEC.RE, false], ["ESS", SEC.RE, false], ["HST", SEC.RE, false],
  ["KIM", SEC.RE, false], ["INVH", SEC.RE, false], ["DOC", SEC.RE, false],
  ["MAA", SEC.RE, false], ["UDR", SEC.RE, false], ["REG", SEC.RE, false],
  ["WY", SEC.RE, true], ["CSGP", SEC.RE, true], ["BXP", SEC.RE, false],
  ["CPT", SEC.RE, false], ["FRT", SEC.RE, false],
];

const words = (text) => text.trim().split(/\s+/);
const LEFT = words(`
  EVRG IFF SYF SBAC DOW EXE TPL FTV ESS KEY AMCR ROL TSCO LNT SWKS SNA AKAM NDSN BG RVTY CHRW CRL LDOS SMCI BALL IEX
  J TYL HST KIM GIS CF GPC FSLR INVH BEN IP LYB ZBRA ALLE SOLV EG AIZ HAS DOC SWK LEN MAS APA MAA NWSA GNRC SJM UDR
  TXT REG WY BAX ERIE TRMB AVY FICO HII MKC DPZ CSGP BF-B FIS NVR CLX GDDY IVZ PNW LII UHS IT BXP FDS COO JKHY LULU
  GL HRL PNR DVA ALGN CPT DECK PODD ALB FRT HSIC WYNN AOS MGM NCLH APTV`);
const ADDED = {
  [SEC.TECH]: `
    ANT TSM SKHY ASML SAP SHOP ARM NET SNOW ASX ZS NOK STM RBRK ALAB TEAM CRWV CLS MSTR BSP CBRS ZM NBIS LSCC U MDB
    ENTG NTSK MTSI SAIL CRDO DT FROG QNT IONQ TSEM S FN NXT`,
  [SEC.COMM]: `
    SPOT RBLX FWONK`,
  [SEC.DISC]: `
    BABA PDD MELI SE VIK RIVN AS BURL CART DKS`,
  [SEC.STAP]: `
    JBS`,
  [SEC.FIN]: `
    NU AFRM SOFI CHYM CRCL`,
  [SEC.HLTH]: `
    NVS AZN NVO ARGX MDLN TEVA NTRA INSM RVMD GH UTHR ALNY GKOS BTSG TEM HNGE`,
  [SEC.INDU]: `
    SPCX HONA WCN RKLB SUNB ATI NVT FTAI FDXF CRS MTZ MOD`,
  [SEC.ENER]: `
    SHEL BP PBR CNQ VG`,
  [SEC.MATL]: `
    AEM B VYLR VALE AMRZ CDE SOLS`,
  [SEC.UTIL]: `
    TLN`,
  [SEC.RE]: `
    AHR`,
};

/**
 * The line of business, for browsing: { field: symbols }. A company can be in
 * several, all of a field's companies are in one sector, and no field has a
 * sector's name. Other words people search for are in FIELD_WORDS, src/summary.js.
 */
const FIELDS = {
  // Technology
  "Chips": ["NVDA", "AVGO", "MU", "AMD", "INTC", "TXN", "QCOM", "ADI", "MRVL", "MPWR", "NXPI", "MCHP", "ON", "SWKS", "TSM", "SKHY", "ARM", "ALAB", "CBRS", "STM", "LSCC", "CRDO", "MTSI", "TSEM", "ASX"],
  "Chip-making equipment": ["AMAT", "LRCX", "KLAC", "TER", "Q", "ASML", "ENTG"],
  "Memory & storage": ["MU", "STX", "WDC", "SNDK", "P", "NTAP", "SKHY"],
  "Software": ["MSFT", "PLTR", "PANW", "ORCL", "CRWD", "FTNT", "CRM", "NOW", "ADBE", "SNPS", "CDNS", "DDOG", "INTU", "ROP", "ADSK", "OKTA", "WDAY", "TWLO", "PTC", "GEN", "TYL", "TRMB", "FICO", "ANT", "SAP", "SHOP", "NET", "SNOW", "ZS", "RBRK", "TEAM", "BSP", "MSTR", "ZM", "MDB", "U", "NTSK", "SAIL", "DT", "FROG", "S"],
  "Cybersecurity": ["PANW", "CRWD", "FTNT", "OKTA", "GEN", "AKAM", "NET", "ZS", "RBRK", "NTSK", "SAIL", "S"],
  "Computers & phones": ["AAPL", "DELL", "HPE", "HPQ", "SMCI"],
  "Networking": ["CSCO", "ANET", "MSI", "HPE", "CIEN", "FFIV", "NOK"],
  "IT services": ["IBM", "ACN", "CTSH", "CDW", "IT"],
  "Electronic parts": ["APH", "GLW", "TEL", "LITE", "KEYS", "COHR", "FLEX", "TDY", "JBL", "ZBRA", "CLS", "FN"],
  "AI models & computing": ["ANT", "CRWV", "NBIS", "CBRS"],
  "Quantum computing": ["IONQ", "QNT"],
  "Internet infrastructure": ["VRSN", "AKAM", "GDDY", "NET"],
  "Solar panels": ["FSLR", "NXT"],
  // Communication Services
  "Internet & advertising": ["GOOGL", "META", "APP", "OMC", "RDDT"],
  "TV, film & music": ["NFLX", "DIS", "CMCSA", "LYV", "TKO", "FOXA", "SKYD", "SPOT", "FWONK"],
  "Telecom": ["VZ", "TMUS", "T", "CMCSA", "CHTR", "ECHO"],
  "Video games": ["TTWO", "RBLX"],
  "News & publishing": ["FOXA", "NWSA"],
  // Consumer Discretionary
  "Online shopping & delivery": ["AMZN", "DASH", "EBAY", "BABA", "PDD", "MELI", "SE", "CART"],
  "Cars": ["TSLA", "GM", "F", "RIVN"],
  "Car sales & parts": ["CVNA", "ORLY", "AZO", "GPC", "APTV"],
  "Home improvement & furniture": ["HD", "LOW", "WSM"],
  "Clothing": ["TJX", "ROST", "NKE", "TPR", "RL", "LULU", "DECK", "AS", "BURL"],
  "Restaurants": ["MCD", "SBUX", "CMG", "YUM", "DRI", "DPZ"],
  "Travel & hotels": ["BKNG", "ABNB", "MAR", "RCL", "HLT", "CCL", "EXPE", "NCLH", "VIK"],
  "Gadgets & appliances": ["GRMN", "SN"],
  "Home builders": ["DHI", "PHM", "LEN", "NVR"],
  "Speciality shops": ["ULTA", "BBY", "TSCO", "DKS"],
  "Casinos": ["LVS", "WYNN", "MGM"],
  "Toys": ["HAS"],
  // Consumer Staples
  "Supermarkets & big stores": ["WMT", "COST", "TGT", "KR", "DG", "CASY", "DLTR"],
  "Food & drinks": ["KO", "PEP", "MNST", "MDLZ", "KDP", "SYY", "HSY", "KHC", "TSN", "GIS", "SJM", "MKC", "HRL", "JBS"],
  "Household goods": ["PG", "CL", "KMB", "CHD", "CLX"],
  "Tobacco": ["PM", "MO"],
  "Crops & farm products": ["ADM", "BG"],
  "Alcohol": ["STZ", "BF-B"],
  "Beauty": ["EL"],
  // Financials
  "Banks": ["JPM", "BAC", "MS", "WFC", "GS", "C", "COF", "BNY", "USB", "PNC", "TFC", "STT", "FITB", "NTRS", "MTB", "HBAN", "CFG", "RF", "KEY", "NU", "SOFI"],
  "Brokers & trading": ["MS", "GS", "SCHW", "IBKR", "HOOD", "RJF", "COIN"],
  "Asset managers": ["BLK", "BX", "BNY", "KKR", "APO", "STT", "ARES", "AMP", "NTRS", "TROW", "BEN", "IVZ"],
  "Cards & payments": ["V", "MA", "AXP", "COF", "PYPL", "XYZ", "CPAY", "FISV", "GPN", "SYF", "FIS", "JKHY", "AFRM", "CHYM", "CRCL"],
  "Insurance": ["BRK-B", "CB", "PGR", "MRSH", "TRV", "AJG", "AON", "ALL", "MET", "AFL", "AIG", "PRU", "HIG", "ACGL", "WTW", "WRB", "CINF", "BRO", "L", "PFG", "EG", "AIZ", "ERIE", "GL"],
  "Exchanges & market data": ["SPGI", "CME", "ICE", "MCO", "NDAQ", "MSCI", "CBOE", "FDS"],
  "Crypto": ["COIN", "CRCL"],
  "Mortgages": ["RKT"],
  // Health Care
  "Drugmakers": ["LLY", "JNJ", "ABBV", "MRK", "AMGN", "GILD", "PFE", "VRTX", "BMY", "REGN", "MRNA", "BIIB", "ZTS", "ROIV", "INCY", "VTRS", "NVS", "AZN", "NVO", "ARGX", "TEVA", "INSM", "RVMD", "UTHR", "ALNY"],
  "Biotech": ["AMGN", "GILD", "VRTX", "REGN", "MRNA", "BIIB", "ROIV", "INCY", "ARGX", "INSM", "RVMD", "UTHR", "ALNY"],
  "Medical devices": ["JNJ", "ABT", "ISRG", "MDT", "SYK", "BSX", "EW", "BDX", "GEHC", "RMD", "DXCM", "WST", "STE", "ZBH", "SOLV", "BAX", "COO", "ALGN", "PODD", "GKOS"],
  "Lab tools & testing": ["TMO", "DHR", "IDXX", "A", "WAT", "IQV", "ILMN", "MTD", "LH", "DGX", "RVTY", "CRL", "NTRA", "GH", "TEM"],
  "Health insurance": ["UNH", "CVS", "ELV", "CI", "HUM", "CNC"],
  "Hospitals & clinics": ["HCA", "UHS", "DVA"],
  "Pharmacies & medical supply": ["MCK", "CVS", "COR", "CAH", "HSIC", "MDLN", "BTSG"],
  "Animal health": ["IDXX", "ZTS"],
  "Health software": ["VEEV", "TEM", "HNGE"],
  // Industrials
  "Aerospace & defence": ["GE", "RTX", "LMT", "BA", "GD", "HWM", "NOC", "TDG", "LHX", "AXON", "LDOS", "TXT", "HII", "SPCX", "HONA", "RKLB", "ATI", "FTAI", "CRS"],
  "Space": ["SPCX", "RKLB"],
  "Airlines": ["DAL", "UAL", "LUV"],
  "Railways": ["UNP", "CSX", "NSC", "WAB"],
  "Parcels & freight": ["UPS", "FDX", "ODFL", "EXPD", "JBHT", "CHRW", "FDXF"],
  "Machinery & trucks": ["CAT", "DE", "PH", "ITW", "URI", "CMI", "PCAR", "IR", "OTIS", "DOV", "XYL", "SNA", "NDSN", "IEX", "SWK", "PNR", "SUNB"],
  "Electrical & power equipment": ["GEV", "ETN", "PWR", "EMR", "HON", "VRT", "BE", "AME", "ROK", "HUBB", "FTV", "GNRC", "NVT"],
  "Heating & cooling": ["TT", "JCI", "CARR", "LII", "AOS", "MOD"],
  "Waste & recycling": ["WM", "RSG", "WCN"],
  "Business services": ["ADP", "CTAS", "PAYX", "CPRT", "VRSK", "BR", "EFX", "ROL"],
  "Industrial supplies": ["MMM", "GWW", "FAST", "FERG", "DD"],
  "Taxis & rides": ["UBER"],
  "Building & engineering": ["PWR", "FIX", "EME", "J", "MTZ"],
  "Building products": ["ALLE", "MAS"],
  "Water equipment": ["VLTO", "XYL", "PNR"],
  // Energy
  "Oil & gas": ["XOM", "CVX", "COP", "EOG", "OXY", "FANG", "DVN", "EQT", "TPL", "EXE", "APA", "SHEL", "BP", "PBR", "CNQ"],
  "Oil refining": ["VLO", "MPC", "PSX"],
  "Pipelines & gas export": ["WMB", "KMI", "TRGP", "LNG", "OKE", "VG"],
  "Oilfield services": ["SLB", "BKR", "HAL"],
  "Natural gas": ["EQT", "EXE"],
  // Materials
  "Gold": ["NEM", "FCX", "AEM", "B", "CDE"], // Freeport is mainly copper, with gold from the same mines
  "Silver": ["CDE"],
  "Iron ore": ["VALE"],
  "Seeds": ["VYLR"],
  "Copper": ["FCX"],
  "Steel": ["NUE", "STLD"],
  "Chemicals & gases": ["LIN", "ECL", "APD", "IFF", "DOW", "LYB", "ALB", "SOLS"],
  "Paint & building materials": ["SHW", "CRH", "MLM", "VMC", "PPG", "AMRZ"],
  "Lithium": ["ALB"],
  "Fertiliser": ["CF"],
  "Packaging": ["PKG", "SW", "AMCR", "BALL", "IP", "AVY"],
  // Utilities
  "Electricity & gas supply": ["NEE", "SO", "DUK", "AEP", "D", "SRE", "XEL", "ETR", "EXC", "ED", "WEC", "PEG", "PCG", "AEE", "DTE", "ATO", "FE", "CNP", "ES", "PPL", "EIX", "CMS", "NI", "EVRG", "LNT", "PNW"],
  "Power plants": ["CEG", "VST", "NRG", "TLN"],
  "Water supply": ["AWK"],
  // Real Estate
  "Data centres": ["EQIX", "DLR", "IRM"],
  "Phone towers": ["AMT", "CCI", "SBAC"],
  "Warehouses & storage": ["PLD", "PSA", "IRM", "EXR"],
  "Shops & malls": ["SPG", "O", "KIM", "REG", "FRT"],
  "Senior housing & clinics": ["WELL", "VTR", "DOC", "AHR"],
  "Rental homes": ["VMRK", "ESS", "INVH", "MAA", "UDR", "CPT"],
  "Property services": ["CBRE", "CSGP"],
  "Offices": ["BXP"],
  "Hotels & casino property": ["VICI", "HST"],
  "Timber": ["WY"],
};

const gone = new Set(LEFT);
const SP500 = RAW.filter(([symbol]) => !gone.has(symbol)).map(([symbol]) => symbol);
const LISTED = [
  ...RAW.filter(([symbol]) => !gone.has(symbol)),
  ...Object.entries(ADDED).flatMap(([sector, text]) => words(text).map((symbol) => [symbol, sector, null])),
];
const UNIVERSE = LISTED.map(([symbol, sector, shariah]) => ({ symbol, sector, shariah }));
const WATCHLIST = UNIVERSE.map((u) => u.symbol);
const SECTOR_BY_SYMBOL = Object.fromEntries([...RAW, ...LISTED].map(([symbol, sector]) => [symbol, sector]));
const SHARIAH_BY_SYMBOL = Object.fromEntries(UNIVERSE.map((u) => [u.symbol, u.shariah]));
const FIELDS_BY_SYMBOL = Object.fromEntries(
  [...WATCHLIST, ...LEFT].map((s) => [s, Object.keys(FIELDS).filter((f) => FIELDS[f].includes(s))]),
);

module.exports = { UNIVERSE, WATCHLIST, SP500, LEFT, SECTOR_BY_SYMBOL, SHARIAH_BY_SYMBOL, FIELDS, FIELDS_BY_SYMBOL, SEC };
