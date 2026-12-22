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
      return { label: "BUY LEAN", color: "success" };
    case "SELL":
      return { label: "AVOID", color: "error" };
    default:
      return { label: "NEUTRAL", color: "default" };
  }
}

/** Risk tier -> label + MUI color (always paired with the text label). */
export function riskMeta(tier) {
  switch (tier) {
    case "Low":
      return { label: "Low risk", color: "success" };
    case "High":
      return { label: "High risk", color: "error" };
    default:
      return { label: "Medium risk", color: "warning" };
  }
}

/** Analyst recommendation mean (1 strong buy … 5 sell) -> label + tone. */
export function analystMeta(a) {
  if (!a || a.recMean == null) return null;
  const m = a.recMean;
  const label =
    m <= 1.6 ? "Strong Buy" : m <= 2.4 ? "Buy" : m <= 3.4 ? "Hold" : m <= 4.2 ? "Sell" : "Strong Sell";
  return { label, tone: m <= 2.4 ? 1 : m <= 3.4 ? 0 : -1 };
}

/** News sentiment (−1…1) -> short label + tone for coloring. */
export function newsMeta(n) {
  if (!n || n.sentiment == null) return null;
  const s = n.sentiment;
  const label = s > 0.15 ? "positive" : s < -0.15 ? "negative" : "mixed";
  return { label, tone: s > 0.15 ? 1 : s < -0.15 ? -1 : 0 };
}

/** 30-day EPS-estimate revisions -> "12↑ 3↓" + tone. */
export function estimatesMeta(e) {
  if (!e) return null;
  const hasCounts = e.up30 + e.down30 > 0;
  const lean = e.breadth ?? (e.chg30Pct != null ? Math.sign(e.chg30Pct) * 0.5 : 0);
  return {
    label: hasCounts ? `${e.up30}↑ ${e.down30}↓` : fmtPct(e.chg30Pct),
    tone: lean > 0.2 ? 1 : lean < -0.2 ? -1 : 0,
  };
}

/** Best available price-target upside: live consensus, else point-in-time median. */
export function targetUpside(s) {
  return s.analyst?.targetUpsidePct ?? s.analystPit?.upsidePct ?? null;
}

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
  const evidence =
    p.edgePct != null && p.pBeat != null
      ? ` In the ${years ? years + "-year " : ""}walk-forward test, stocks ranked like this went on to ${
          p.edgePct >= 0 ? "beat" : "trail"
        } the average stock by about ${Math.abs(p.edgePct).toFixed(2)}% over the next month, beating it ${p.pBeat.toFixed(0)}% of the time.`
      : "";
  return `${where}${evidence} A typical month moves it about ±${s.expectedRangePct}% (${s.riskTier.toLowerCase()} risk).`;
}
