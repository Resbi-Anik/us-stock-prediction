export function fmtPct(v, digits = 1) {
  if (v == null) return "–";
  return (v > 0 ? "+" : "") + v.toFixed(digits) + "%";
}

export function fmtPrice(v) {
  if (v == null) return "–";
  return v.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Compact dollar price for ranges: $1,234 above 1000, $12.3 below. */
export function fmtPriceShort(v) {
  if (v == null) return "–";
  return "$" + (v >= 1000 ? Math.round(v).toLocaleString("en-US") : v >= 100 ? v.toFixed(0) : v.toFixed(1));
}

/** Dollar amounts from filings, which can be negative (a loss). */
export function fmtMoney(v) {
  if (v == null) return "–";
  return (v < 0 ? "−" : "") + fmtCap(Math.abs(v));
}

export function fmtCap(v) {
  if (v == null) return "–";
  if (v >= 1e12) return "$" + (v / 1e12).toFixed(2) + "T";
  if (v >= 1e9) return "$" + (v / 1e9).toFixed(1) + "B";
  return "$" + (v / 1e6).toFixed(0) + "M";
}

/** Verdict -> label + MUI color. Verdicts come from final-rank tiers. */
export function verdictMeta(verdict) {
  switch (verdict) {
    case "BUY":
      return { label: "TOP RANKED", color: "success" };
    case "SELL":
      return { label: "LOW RANKED", color: "error" };
    default:
      return { label: "MIDDLE", color: "default" };
  }
}

const RUN_UP_PCT = 10;
/** A stock that has just fallen a lot, in a day or a week: { text, short }, or null. */
export function fell(s) {
  if (s.chg1d <= -RUN_UP_PCT) {
    const n = Math.round(-s.chg1d);
    return { text: `${n}% in one day`, short: `▼${n}% day` };
  }
  if (s.chg5d <= -RUN_UP_PCT) {
    const n = Math.round(-s.chg5d);
    return { text: `${n}% in the past week`, short: `▼${n}% wk` };
  }
  return null;
}

/** A stock that has already risen a lot: { text, short, week: only within the week }, or null. */
export function runUp(s) {
  if (s.chg20d >= RUN_UP_PCT) {
    const n = Math.round(s.chg20d);
    return { text: `${n}% in the past month`, short: `▲${n}% mo` };
  }
  if (s.chg5d >= RUN_UP_PCT) {
    const n = Math.round(s.chg5d);
    return { text: `${n}% in the past week${s.chg20d < 0 ? ", after a fall over the month" : ""}`, short: `▲${n}% wk`, week: true };
  }
  return null;
}

/** Yearly growth of a figure that was positive a year earlier; extreme percentages are put in words. */
export const fmtGrowth = (v) =>
  v < -100 ? "fell to a loss" : v > 300 ? `${(1 + v / 100).toFixed(v > 1000 ? 0 : 1)}× the year before` : fmtPct(v);

/** 0.035 -> "3.5%", 0.15 -> "15%". */
export const fmtWeight = (w) => +((w || 0) * 100).toFixed(1) + "%";

const TILT_INPUTS = { estimates: "changes in profit estimates", news: "news tone", analysts: "analyst ratings" };
/** What the live adjustment is made of on this server. */
export const tiltInputs = (keys) => (keys || []).map((k) => TILT_INPUTS[k]).filter(Boolean).join(", ");

/** Risk tier -> label + MUI color (always paired with the text label). */
export function riskMeta(tier) {
  switch (tier) {
    case "Low":
      return { label: "Lower risk", color: "success" };
    case "High":
      return { label: "Higher risk", color: "error" };
    default:
      return { label: "Medium risk", color: "warning" };
  }
}

/** Analyst recommendation mean (1 strong buy … 5 sell) -> label + tone, cut where Yahoo cuts it. */
export function analystMeta(a) {
  if (!a || a.recMean == null) return null;
  const m = a.recMean;
  const label =
    m <= 1.5 ? "Strong Buy" : m <= 2.5 ? "Buy" : m <= 3.5 ? "Hold" : m <= 4.5 ? "Sell" : "Strong Sell";
  return { label, tone: m <= 2.5 ? 1 : m <= 3.5 ? 0 : -1 };
}

/** News sentiment (−1…1) -> short label + tone for coloring. */
export function newsMeta(n) {
  if (!n || n.sentiment == null) return null;
  const s = n.sentiment;
  const label = s > 0.15 ? "positive" : s < -0.15 ? "negative" : "mixed";
  return { label, tone: s > 0.15 ? 1 : s < -0.15 ? -1 : 0 };
}

const EVENT_LABELS = {
  earnings: "Earnings",
  guidance: "Guidance",
  analyst: "Analyst call",
  regulatory: "Regulatory / legal",
  deal: "Deal",
  business: "Business",
  capital: "Buyback / dividend",
  management: "Management",
};
/** Headline event type -> reader-facing label. */
export const eventLabel = (e) => EVENT_LABELS[e] || "";

/** The event type most of a company's toned headlines were about, if any. */
export function mainEvent(n) {
  const top = Object.entries(n?.events || {}).sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= 2 ? top[0] : null;
}

/** ISO time -> "3h ago" / "2d ago". */
export function timeAgo(iso) {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m ago`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)}h ago`;
  return `${Math.round(mins / 1440)}d ago`;
}

/** 30-day EPS-estimate revisions -> "12↑ 3↓" + tone. */
export function estimatesMeta(e) {
  if (!e) return null;
  const hasCounts = e.up30 + e.down30 > 0;
  const lean = e.breadth ?? (e.chg30Pct != null ? Math.sign(e.chg30Pct) * 0.5 : 0);
  return {
    // for sorting: the balance of the counts shown, or the direction when there are none
    order: hasCounts ? (e.up30 - e.down30) / (e.up30 + e.down30) : lean,
    label: hasCounts ? `${e.up30}↑ ${e.down30}↓` : fmtPct(e.chg30Pct),
    tone: lean > 0.2 ? 1 : lean < -0.2 ? -1 : 0,
  };
}

/** Best available price-target upside: live consensus, else point-in-time median (unless capped for ranking). */
export function targetUpside(s) {
  const pit = s.analystPit?.upsidePct;
  return s.analyst?.targetUpsidePct ?? (pit != null && pit < 80 && pit > -50 ? pit : null);
}

/** "2026-12-22" -> "22 Dec". */
export const dayLabel = (iso) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function marketStateLabel(state, liveBar) {
  if (state === "open") return liveBar ? "Market open — live prices" : "Market open";
  if (state === "pre") return "Pre-market — last close";
  return "Market closed — last close";
}

/** "Upgrade", "Downgrade", "Initiated" … for a broker action code. */
export function actionLabel(a) {
  switch (a) {
    case "up":
      return "Upgrade";
    case "down":
      return "Downgrade";
    case "init":
      return "Initiated";
    case "reit":
      return "Reiterated";
    default:
      return "Maintained";
  }
}

/** One-line, honest read for a stock, grounded in the walk-forward results. */
export function summarize(s, model) {
  const p = s.prediction || {};
  const years = model?.yearsTotal;
  const where =
    s.verdict === "BUY"
      ? `Ranked #${s.rank} of ${s.rankTotal}, in the top fifth.`
      : s.verdict === "SELL"
      ? `Ranked #${s.rank} of ${s.rankTotal}, in the bottom fifth.`
      : `Ranked #${s.rank} of ${s.rankTotal}, mid-pack.`;
  // the figures belong to the TESTED rank, which can differ from the final one
  const outcome =
    p.edgePct == null
      ? ""
      : Math.abs(p.edgePct) < 0.1
      ? "did about the same as the average stock"
      : `${p.edgePct > 0 ? "beat" : "trailed"} the average stock by about ${Math.abs(p.edgePct).toFixed(2)}%`;
  const evidence =
    outcome && p.pBeat != null
      ? ` Its tested rank is ${Math.round(s.validatedPct)} out of 100: in the ${years ? years + "-year " : ""}walk-forward test, stocks with that rank ${outcome} over the next month, and came out ahead of it ${p.pBeat.toFixed(0)}% of the time.${
          p.pBeat < 50 ? " (A few big winners pull the average up, so fewer than half of all stocks beat it.)" : ""
        }`
      : "";
  return `${where}${evidence} In about 2 months out of 3 it moves less than ±${s.expectedRangePct}%. Risk is relative to the other stocks here: even a lower-risk one can lose a lot.`;
}
