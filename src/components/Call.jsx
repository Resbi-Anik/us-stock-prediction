import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import { CALLS } from "../call.js";
import { analystMeta, dateLabel, newsMeta } from "../format.js";
import { deltaColor } from "../theme.js";

const signed = (v) => (v > 0 ? "+" : "") + v + "%";
const small = { fontSize: "0.85rem", color: "text.secondary" };

/** What to do and when. */
function action({ call, holding, rule, look, replaceBy, insteadOf, none, nextDay, mine }) {
  if (call === "buy") {
    const how = insteadOf ? `in place of ${insteadOf}` : none ? `in equal parts with the other ${rule.n - 1}` : `with ${Math.round(100 / rule.n)}% of your money`;
    return `Buy on ${dateLabel(look.buyDay)}, ${how}, and look again on ${dateLabel(look.reviewDay)}.`;
  }
  if (call === "pick") return `In today's top ${rule.n}, but you hold ${rule.n} or more already: nothing to buy until one is sold.${nextDay ? ` Next look: ${dateLabel(nextDay)}.` : ""}`;
  if (call === "sell") return `The month is up and it is not in the top ${rule.keepTop}.${replaceBy.length ? ` Buy the best-ranked you do not hold instead: ${replaceBy.join(", ")}.` : ""}`;
  if (call === "none") return `Only the top ${rule.n} are bought.`;
  if (!mine) return `Keep it if you own it: it is in the top ${rule.keepTop}. To buy, only the top ${rule.n}.`;
  return holding.act === "wait"
    ? `Nothing to do until ${dateLabel(holding.reviewDay)}, a month of trading days after buying.`
    : `${holding.place > rule.keepTop ? `It ranked ${holding.lookPlace} at its last look, so the routine keeps it until the next one, whatever happens in between` : `Still in the top ${rule.keepTop}`}. Look again on ${dateLabel(holding.reviewDay)}.`;
}

/** What the word is worth. */
function worth({ call, basket, model, added }) {
  if (call === "buy") {
    const { strictPct, strict, costBps, pickLostPct } = basket;
    const luck = strictPct <= 0 ? "nothing gained" : strict.t < 2 ? "too little to tell from luck" : "more than luck explains";
    return `In a test that counts companies which later failed, buying the top ${basket.n} together every month, at ${costBps / 100}% a trade, made ${signed(strictPct)} a month against the average stock: ${luck}.${
      pickLostPct != null ? ` One pick alone lost money in ${pickLostPct}% of months.` : ""
    }${added ? " This stock was not in that test: it is one of the 100 added for being new or popular, and with those in it the picks swung more and fell deeper." : ""}`;
  }
  const q = model?.qMeans;
  if ((call === "none" || call === "sell") && q?.length === 5 && q.every((v) => v != null)) {
    const all = +(q.reduce((a, v) => a + v, 0) / 5).toFixed(2);
    return `This does not say it will fall: in the test the lowest-ranked fifth made ${signed(q[0])} a month, the average stock ${signed(all)}.`;
  }
  return null;
}

/** Before buying: what others say against it, and results that may move it. None of it changes the call. */
function checks(stock) {
  const a = analystMeta(stock.analyst);
  const n = newsMeta(stock.news);
  return [
    stock.earningsInDays != null && stock.earningsInDays <= 14 &&
      `quarterly results are due ${stock.earningsInDays === 0 ? "today" : `in ${stock.earningsEstimated ? "about " : ""}${stock.earningsInDays} day${stock.earningsInDays === 1 ? "" : "s"}`}`,
    a && a.tone <= 0 && `analysts together say ${a.label}`,
    n?.tone < 0 && "this week's headlines are mostly negative",
  ].filter(Boolean);
}

function List({ title, list, color, mark }) {
  if (!list.length) return null;
  return (
    <Box sx={{ minWidth: 0 }}>
      <Box sx={{ fontSize: "0.78rem", fontWeight: 600, color: "text.secondary" }}>{title}</Box>
      {list.map((f) => (
        <Box key={f.text} sx={{ display: "flex", gap: 0.8, fontSize: "0.85rem", py: 0.2 }} title={`${f.share}% of the price model's score`}>
          <Box component="span" aria-hidden sx={{ color, fontSize: "0.75rem", lineHeight: "1.7" }}>{mark}</Box>
          {f.text}
        </Box>
      ))}
    </Box>
  );
}

/** What moves the price model's rank of a stock most, for and against. */
export function Reasons({ stock }) {
  const theme = useTheme();
  const of = (effect) => (stock.factors || []).filter((f) => Math.sign(f.effect) === effect);
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { "@": "minmax(0, 1fr)", "@520": "repeat(2, minmax(0, 1fr))" }, columnGap: 3, rowGap: 1, mt: 1.2, maxWidth: 760 }}>
      <List title="Lifts its rank" list={of(1)} color={deltaColor(theme, 1)} mark="▲" />
      <List title="Lowers its rank" list={of(-1)} color="error.main" mark="▼" />
    </Box>
  );
}

/**
 * One word for what the tested routine does with this stock today (call.js),
 * what to do and when, the price model's reasons, and what the word is worth.
 *   call, place, total  of callsOf
 *   mine                whether it is held; holding = its row of the plan
 *   look                { buyDay, reviewDay } for one bought today
 *   replaceBy           what is bought for what is sold; insteadOf = what it is bought for
 *   none, nextDay       whether nothing is held; the next day to look at what is
 */
export default function Call({ stock, call, place, total, holding, rule, basket, model, look, replaceBy = [], insteadOf, none, nextDay, filtered }) {
  const { label, color } = CALLS[call];
  const mine = !!holding;
  const check = call === "buy" ? checks(stock) : [];
  const evidence = worth({ call, basket, model, added: stock.added });
  const noGain = call === "buy" && basket.strictPct <= 0; // at the cost a trade the reader chose
  return (
    <Box component="section" aria-label="What the tested routine does" sx={{ mt: 1.6 }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 1.4, rowGap: 0.2, alignItems: "baseline" }}>
        <Box component="h3" sx={{ m: 0, fontSize: "1.7rem", fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.2, color: color ? `${color}.main` : "text.primary" }}>{label}</Box>
        <Box sx={small}>tested rank {place} of {total}{filtered && " in this filtered list, which was not tested on its own"}</Box>
      </Box>
      <Box sx={{ fontSize: "0.95rem", mt: 0.3, maxWidth: "70ch" }}>{action({ call, holding, rule, look, replaceBy, insteadOf, none, nextDay, mine })}</Box>
      {check.length > 0 && (
        <Box sx={{ fontSize: "0.85rem", mt: 0.6, maxWidth: "70ch" }}>
          <Box component="b" sx={{ color: "warning.main" }}>Check first:</Box> {check.join("; ")}.
        </Box>
      )}
      <Reasons stock={stock} />
      {evidence && <Box sx={{ ...small, mt: 1, maxWidth: "80ch", ...(noGain && { color: "warning.main" }) }}>{evidence}</Box>}
    </Box>
  );
}
