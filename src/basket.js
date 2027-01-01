import { riskMeta } from "./format.js";

/** The stocks by the ranking that was tested, best first: before the live adjustment. */
export const testedOrder = (stocks) => [...stocks].sort((a, b) => b.validatedPct - a.validatedPct);

/** The patient basket of the test, when keeping a pick that slipped a little did at least as well: { top, excessPct, ... }, or null. */
export const patientOf = (basket) => (basket?.keep?.excessPct >= basket?.excessPct ? basket.keep : null);

/**
 * A basket test as it comes out when a trade costs `costBps` hundredths of a
 * percent: the server works it out at a few costs (atCost) beside the one it
 * was tested with. `costs` lists them all. An unknown cost leaves the test's own.
 */
export function atCost(basket, costBps) {
  if (!basket) return basket;
  const costs = [basket.costBps, ...(basket.atCost || []).map((c) => c.costBps)];
  const other = basket.atCost?.find((c) => c.costBps === costBps);
  return { ...basket, ...other, costs, testedCostBps: basket.costBps };
}

/**
 * The basket test on the 400 tested stocks, and run once more with the 100 added
 * ones among them (universe.js). Their return is left out on purpose: they are in
 * the list because they have risen, so any test of them looks good.
 */
export const WITH_ADDED = { measured: "2027-01-01", volPct: [9.6, 11.6], maxDrawdownPct: [-50, -58] };

/** The top picks as they were tested: the ranking before the live adjustment, in equal parts. */
export function basketPicks(stocks, basket) {
  if (!basket || !stocks?.length) return null;
  const order = testedOrder(stocks);
  const picks = order.slice(0, basket.n);
  if (picks.length < 3) return null;
  const count = {};
  for (const s of picks) count[s.sector] = (count[s.sector] || 0) + 1;
  const sectors = Object.entries(count).sort((a, b) => b[1] - a[1]);
  const [sector, n] = sectors[0];
  return {
    picks,
    // no longer a pick, but ranked high enough that the patient basket of the test keeps it
    kept: basket.keep ? order.slice(basket.n, basket.keep.top) : [],
    sectors,
    weight: Math.round(100 / picks.length),
    crowded: n >= Math.ceil(picks.length * 0.4) ? { sector, n } : null,
  };
}

const WORDS = ["none", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const word = (n) => WORDS[n] ?? String(n);

/** What matters most about today's picks, in one line that promises nothing. */
export function headline(found, basket) {
  if (!found) return "Today's ranking";
  const { picks, crowded } = found;
  if (crowded) {
    const n = word(crowded.n);
    const who = crowded.n === picks.length ? `All ${word(picks.length)}` : `${n[0].toUpperCase()}${n.slice(1)} of the ${word(picks.length)}`;
    return `${who} top picks are ${crowded.sector}, so they tend to fall together`;
  }
  if (!(basket.excessPct > 0)) return "In the test, the top picks did not beat the average stock";
  return basket.excessT >= 2
    ? "In the test, the top picks beat the average stock only as a group"
    : "In the test, the top picks' lead was small enough to be luck";
}

/** Whether the test's leads can be told from luck, at the chosen cost, in a sentence. */
export function verdictOf(basket) {
  const { strictPct, strict, excessPct, excessT } = basket;
  if (strictPct <= 0 && excessPct <= 0) return "At this cost nothing is left of either lead.";
  if (strictPct <= 0) return "At this cost nothing is left of the lead once companies that later failed are counted.";
  if (strict.t >= 2 && excessT >= 2) return "Both leads are statistically visible.";
  if (strict.t < 2 && excessT < 2) return `Neither lead can be told from luck (t ${strict.t} before costs, and ${excessT}; 2 is the usual bar).`;
  return `Only ${strict.t >= 2 ? "the first" : "the second"} lead can be told from luck.`;
}

/** Whether the risk tier differs between these stocks, so each row should name its own. */
export const mixedRisk = (stocks) => new Set(stocks.map((s) => s.riskTier)).size > 1;

/** What the picks have in common, said once instead of on every one of them. */
export function shared(picks) {
  const odds = picks.map((s) => s.prediction?.pBeat).filter((v) => v != null).map(Math.round);
  const low = Math.min(...odds);
  const high = Math.max(...odds);
  const count = {};
  for (const s of picks) count[s.riskTier] = (count[s.riskTier] || 0) + 1;
  const tiers = Object.entries(count).sort((a, b) => b[1] - a[1]);
  const risk =
    tiers.length === 1
      ? `All are ${riskMeta(tiers[0][0]).label.toLowerCase()}.`
      : `${tiers.map(([tier, n]) => `${n} ${riskMeta(tier).label.toLowerCase()}`).join(", ")}.`;
  if (!odds.length) return risk;
  return `Each has ${low === high ? low : `${low}–${high}`}% odds of beating the average stock. ${risk}`;
}
