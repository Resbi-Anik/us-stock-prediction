/**
 * Ranking universe: the 250 largest S&P 500 companies by market value (one
 * share class each), as of 2026-12-30, across all 11 GICS sectors. A company
 * listed for less than about a year cannot be ranked yet and is left out
 * (Honeywell Aerospace, HONA, at the time). Each is tagged with its sector
 * (for sector-neutral ranking) and an approximate Shariah-compliance flag.
 * Within a sector, largest first.
 *
 * Shariah flags follow the spirit of common Islamic index screens
 * (exclude conventional banking/insurance, alcohol, tobacco, gambling,
 * pork, adult media, and heavily interest-leveraged balance sheets: debt
 * of about 30% of market value or more).
 * They are APPROXIMATE and informational — NOT a religious ruling. Verify
 * individual names with a screening service such as Zoya or Musaffa.
 *
 * Each entry: [symbol, sector, shariahCompliant]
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

const RAW = [
  // Technology
  ["AAPL", SEC.TECH, true], ["MSFT", SEC.TECH, true], ["NVDA", SEC.TECH, true],
  ["AVGO", SEC.TECH, false], ["MU", SEC.TECH, true], ["AMD", SEC.TECH, true],
  ["CSCO", SEC.TECH, true], ["PLTR", SEC.TECH, true], ["PANW", SEC.TECH, true],
  ["ORCL", SEC.TECH, false], ["INTC", SEC.TECH, true], ["ANET", SEC.TECH, true],
  ["CRWD", SEC.TECH, true], ["IBM", SEC.TECH, false], ["TXN", SEC.TECH, true],
  ["AMAT", SEC.TECH, true], ["LRCX", SEC.TECH, true], ["DELL", SEC.TECH, true],
  ["APH", SEC.TECH, true], ["KLAC", SEC.TECH, true], ["QCOM", SEC.TECH, true],
  ["ADI", SEC.TECH, true], ["FTNT", SEC.TECH, true], ["MRVL", SEC.TECH, true],
  ["STX", SEC.TECH, true], ["ACN", SEC.TECH, true], ["WDC", SEC.TECH, true],
  ["CRM", SEC.TECH, true], ["SNDK", SEC.TECH, true], ["MSI", SEC.TECH, true],
  ["GLW", SEC.TECH, true], ["NOW", SEC.TECH, true], ["SNPS", SEC.TECH, true],
  ["ADBE", SEC.TECH, true], ["CDNS", SEC.TECH, true], ["INTU", SEC.TECH, true],
  ["DDOG", SEC.TECH, true], ["MPWR", SEC.TECH, true], ["NXPI", SEC.TECH, true],
  ["HPE", SEC.TECH, false], ["TEL", SEC.TECH, true], ["LITE", SEC.TECH, true],
  ["KEYS", SEC.TECH, true], ["COHR", SEC.TECH, true], ["ADSK", SEC.TECH, true],
  ["ROP", SEC.TECH, true],
  // Communication Services
  ["GOOGL", SEC.COMM, true], ["META", SEC.COMM, true], ["NFLX", SEC.COMM, false],
  ["DIS", SEC.COMM, false], ["VZ", SEC.COMM, false], ["TMUS", SEC.COMM, false],
  ["T", SEC.COMM, false], ["APP", SEC.COMM, true], ["CMCSA", SEC.COMM, false],
  ["LYV", SEC.COMM, false],
  // Consumer Discretionary
  ["AMZN", SEC.DISC, true], ["TSLA", SEC.DISC, true], ["HD", SEC.DISC, true],
  ["MCD", SEC.DISC, false], ["TJX", SEC.DISC, true], ["LOW", SEC.DISC, true],
  ["SBUX", SEC.DISC, true], ["BKNG", SEC.DISC, false], ["ABNB", SEC.DISC, false],
  ["MAR", SEC.DISC, false], ["CVNA", SEC.DISC, false], ["RCL", SEC.DISC, false],
  ["HLT", SEC.DISC, false], ["GM", SEC.DISC, false], ["DASH", SEC.DISC, true],
  ["ORLY", SEC.DISC, true], ["ROST", SEC.DISC, true], ["GRMN", SEC.DISC, true],
  ["F", SEC.DISC, false], ["NKE", SEC.DISC, true], ["AZO", SEC.DISC, true],
  ["CMG", SEC.DISC, true],
  // Consumer Staples
  ["WMT", SEC.STAP, false], ["COST", SEC.STAP, false], ["KO", SEC.STAP, true],
  ["PG", SEC.STAP, true], ["PM", SEC.STAP, false], ["PEP", SEC.STAP, true],
  ["MO", SEC.STAP, false], ["MNST", SEC.STAP, true], ["MDLZ", SEC.STAP, true],
  ["CL", SEC.STAP, true], ["TGT", SEC.STAP, false], ["KMB", SEC.STAP, true],
  ["KDP", SEC.STAP, false],
  // Financials (conventional finance -> not compliant; V/MA payments kept)
  ["BRK-B", SEC.FIN, false], ["V", SEC.FIN, true], ["JPM", SEC.FIN, false],
  ["MA", SEC.FIN, true], ["BAC", SEC.FIN, false], ["MS", SEC.FIN, false],
  ["WFC", SEC.FIN, false], ["GS", SEC.FIN, false], ["AXP", SEC.FIN, false],
  ["C", SEC.FIN, false], ["BLK", SEC.FIN, false], ["SCHW", SEC.FIN, false],
  ["BX", SEC.FIN, false], ["CB", SEC.FIN, false], ["IBKR", SEC.FIN, false],
  ["SPGI", SEC.FIN, false], ["PGR", SEC.FIN, false], ["CME", SEC.FIN, false],
  ["MRSH", SEC.FIN, false], ["COF", SEC.FIN, false], ["ICE", SEC.FIN, false],
  ["BNY", SEC.FIN, false], ["KKR", SEC.FIN, false], ["MCO", SEC.FIN, false],
  ["USB", SEC.FIN, false], ["PNC", SEC.FIN, false], ["TRV", SEC.FIN, false],
  ["AJG", SEC.FIN, false], ["AON", SEC.FIN, false], ["APO", SEC.FIN, false],
  ["ALL", SEC.FIN, false], ["HOOD", SEC.FIN, false], ["NDAQ", SEC.FIN, false],
  ["MET", SEC.FIN, false], ["AFL", SEC.FIN, false], ["TFC", SEC.FIN, false],
  ["PYPL", SEC.FIN, false], ["MSCI", SEC.FIN, false],
  // Health Care (insurers and heavy debt -> not compliant)
  ["LLY", SEC.HLTH, true], ["JNJ", SEC.HLTH, true], ["ABBV", SEC.HLTH, true],
  ["MRK", SEC.HLTH, true], ["UNH", SEC.HLTH, false], ["TMO", SEC.HLTH, true],
  ["AMGN", SEC.HLTH, true], ["GILD", SEC.HLTH, true], ["ABT", SEC.HLTH, true],
  ["DHR", SEC.HLTH, true], ["PFE", SEC.HLTH, true], ["ISRG", SEC.HLTH, true],
  ["VRTX", SEC.HLTH, true], ["MCK", SEC.HLTH, true], ["BMY", SEC.HLTH, true],
  ["MDT", SEC.HLTH, true], ["SYK", SEC.HLTH, true], ["REGN", SEC.HLTH, true],
  ["HCA", SEC.HLTH, false], ["CVS", SEC.HLTH, false], ["MRNA", SEC.HLTH, true],
  ["ELV", SEC.HLTH, false], ["CI", SEC.HLTH, false], ["COR", SEC.HLTH, true],
  ["BSX", SEC.HLTH, true], ["CAH", SEC.HLTH, true], ["EW", SEC.HLTH, true],
  ["BDX", SEC.HLTH, true], ["IDXX", SEC.HLTH, true], ["HUM", SEC.HLTH, false],
  ["A", SEC.HLTH, true], ["WAT", SEC.HLTH, true], ["IQV", SEC.HLTH, false],
  // Industrials (defence, airlines and heavy debt -> not compliant)
  ["GE", SEC.INDU, false], ["RTX", SEC.INDU, false], ["CAT", SEC.INDU, true],
  ["GEV", SEC.INDU, true], ["UNP", SEC.INDU, true], ["DE", SEC.INDU, true],
  ["LMT", SEC.INDU, false], ["ETN", SEC.INDU, true], ["BA", SEC.INDU, false],
  ["ADP", SEC.INDU, false], ["PH", SEC.INDU, true], ["UBER", SEC.INDU, true],
  ["GD", SEC.INDU, false], ["PWR", SEC.INDU, true], ["HWM", SEC.INDU, false],
  ["UPS", SEC.INDU, true], ["MMM", SEC.INDU, true], ["WM", SEC.INDU, true],
  ["CSX", SEC.INDU, true], ["CTAS", SEC.INDU, true], ["EMR", SEC.INDU, true],
  ["TT", SEC.INDU, true], ["JCI", SEC.INDU, true], ["NOC", SEC.INDU, false],
  ["ITW", SEC.INDU, true], ["RSG", SEC.INDU, true], ["NSC", SEC.INDU, true],
  ["HON", SEC.INDU, true], ["FDX", SEC.INDU, false], ["TDG", SEC.INDU, false],
  ["VRT", SEC.INDU, true], ["URI", SEC.INDU, true], ["GWW", SEC.INDU, true],
  ["CMI", SEC.INDU, true], ["BE", SEC.INDU, true], ["FAST", SEC.INDU, true],
  ["PCAR", SEC.INDU, true], ["AME", SEC.INDU, true], ["DAL", SEC.INDU, false],
  ["LHX", SEC.INDU, false], ["WAB", SEC.INDU, true], ["FERG", SEC.INDU, true],
  // Energy
  ["XOM", SEC.ENER, true], ["CVX", SEC.ENER, true], ["COP", SEC.ENER, true],
  ["VLO", SEC.ENER, true], ["MPC", SEC.ENER, true], ["PSX", SEC.ENER, true],
  ["WMB", SEC.ENER, false], ["EOG", SEC.ENER, true], ["KMI", SEC.ENER, false],
  ["SLB", SEC.ENER, true], ["TRGP", SEC.ENER, true], ["LNG", SEC.ENER, false],
  ["OKE", SEC.ENER, false], ["OXY", SEC.ENER, false], ["FANG", SEC.ENER, true],
  ["DVN", SEC.ENER, true], ["BKR", SEC.ENER, false],
  // Materials
  ["LIN", SEC.MATL, true], ["NEM", SEC.MATL, true], ["ECL", SEC.MATL, true],
  ["SHW", SEC.MATL, true], ["FCX", SEC.MATL, true], ["APD", SEC.MATL, true],
  ["NUE", SEC.MATL, true], ["CRH", SEC.MATL, false],
  // Utilities (interest-leveraged -> not compliant, except where debt is light)
  ["NEE", SEC.UTIL, false], ["SO", SEC.UTIL, false], ["DUK", SEC.UTIL, false],
  ["CEG", SEC.UTIL, true], ["AEP", SEC.UTIL, false], ["D", SEC.UTIL, false],
  ["SRE", SEC.UTIL, false], ["XEL", SEC.UTIL, false], ["ETR", SEC.UTIL, false],
  ["VST", SEC.UTIL, false], ["EXC", SEC.UTIL, false],
  // Real Estate (REIT interest income -> not compliant)
  ["WELL", SEC.RE, false], ["PLD", SEC.RE, false], ["EQIX", SEC.RE, false],
  ["AMT", SEC.RE, false], ["SPG", SEC.RE, false], ["DLR", SEC.RE, false],
  ["PSA", SEC.RE, false], ["O", SEC.RE, false], ["VMRK", SEC.RE, false],
  ["VTR", SEC.RE, false],
];

const UNIVERSE = RAW.map(([symbol, sector, shariah]) => ({ symbol, sector, shariah }));
const WATCHLIST = UNIVERSE.map((u) => u.symbol);
const SECTOR_BY_SYMBOL = Object.fromEntries(UNIVERSE.map((u) => [u.symbol, u.sector]));
const SHARIAH_BY_SYMBOL = Object.fromEntries(UNIVERSE.map((u) => [u.symbol, u.shariah]));

module.exports = { UNIVERSE, WATCHLIST, SECTOR_BY_SYMBOL, SHARIAH_BY_SYMBOL, SEC };
