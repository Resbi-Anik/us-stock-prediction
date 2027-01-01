import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import { headline, patientOf, verdictOf, WITH_ADDED, word } from "../basket.js";
import { dateLabel } from "../format.js";
import More from "./More.jsx";

const signed = (v) => (v == null ? "–" : (v > 0 ? "+" : "") + v + "%");
const small = { fontSize: "0.85rem", color: "text.secondary" };

function Stat({ value, label, color, first }) {
  return (
    <Box sx={{ gridColumn: first ? { "@": "1 / -1", "@600": "auto" } : undefined }}>
      <Box sx={{ fontSize: { "@": first ? "2.4rem" : "1.7rem", "@600": "1.7rem", "@900": "2.1rem" }, fontWeight: 650, letterSpacing: "-0.03em", lineHeight: 1.15, color, fontVariantNumeric: "tabular-nums" }}>{value}</Box>
      <Box sx={{ ...small, fontSize: "0.8rem", lineHeight: 1.35, mt: 0.4 }}>{label}</Box>
    </Box>
  );
}

/**
 * Today's picks as ONE basket: the edge exists across the group, and a single
 * stock is close to a coin flip.
 *   basket  the basket test at the cost a trade the reader chose (atCost, in basket.js)
 *   onCost(bps)  another cost is chosen
 *   tested  how many of the stocks ranked the test was made on
 *   look  { buyDay, reviewDay, days }: the first day they can be bought, and the day the tested routine looks at them again
 */
export default function Briefing({ found, basket, onCost, filtered, look, tested = 400 }) {
  const added = found?.picks.filter((s) => s.added).length || 0;
  // holding on to a pick that slipped a little did at least as well in the test
  const patient = patientOf(basket);
  return (
    <Box component="section">
      <Typography component="h2" sx={{ fontSize: { "@": "1.75rem", "@600": "2.2rem", "@900": "2.7rem" }, fontWeight: 680, lineHeight: 1.1, letterSpacing: "-0.035em", textWrap: "balance", maxWidth: "36ch" }}>
        {headline(found, basket)}
      </Typography>
      {found ? (
        <>
          <Typography sx={{ fontSize: "1rem", color: "text.secondary", mt: 1.5, maxWidth: "62ch" }}>
            Bought together in equal parts ({found.weight}% each) and held for a month, the top {found.picks.length} did this in{" "}
            {Math.round(basket.months / 12)}-year tests, not real trading:
          </Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: { "@": "repeat(2, minmax(0, 1fr))", "@600": "repeat(5, minmax(0, 1fr))" }, columnGap: 2.5, rowGap: 2.2, mt: 3, maxWidth: 1100 }}>
            <Stat first value={signed(basket.strictPct)} label="a month against the average stock, counting companies that later shrank or failed" color={basket.strictPct > 0 ? "success.main" : "error.main"} />
            <Stat value={signed(basket.excessPct)} label={`the same among today's ${tested} largest S&P 500 companies only, which is hindsight`} />
            <Stat value={`${basket.lossMonthsPct}%`} label="of months it lost money" />
            <Stat value={`${basket.worstMonthPct}%`} label="in its worst month" color="error.main" />
            {basket.pickLostPct != null && <Stat value={`${basket.pickLostPct}%`} label="of months a single pick lost money" />}
          </Box>
          {basket.costs?.length > 1 && (
            <Typography component="label" sx={{ ...small, display: "block", mt: 2.2, maxWidth: "80ch" }}>
              <b>What a trade costs you:</b>{" "}
              <Box
                component="select"
                value={basket.costBps}
                onChange={(e) => onCost(Number(e.target.value))}
                sx={{ font: "inherit", fontWeight: 600, color: "text.primary", bgcolor: "transparent", border: 1, borderColor: "divider", borderRadius: "6px", px: 0.5, py: 0.2, mx: 0.3 }}
              >
                {basket.costs.map((bps) => (
                  <option key={bps} value={bps}>
                    {bps / 100}%{bps === basket.testedCostBps ? " (as tested)" : ""}
                  </option>
                ))}
              </Box>{" "}
              of the amount, each time you buy or sell: the fee, the gap between buying and selling price, and any currency
              exchange together. The figures here are counted with it.
              {" "}At {basket.strict.breakEvenCostPct}% nothing was left of the first lead{basket.breakEvenCostPct > 0 && <>, at {basket.breakEvenCostPct}% of the second</>}.
            </Typography>
          )}
          <Typography sx={{ ...small, mt: basket.costs?.length > 1 ? 0.6 : 2.2, maxWidth: "80ch" }}>
            {added > 0 && (
              <>
                <b>This test does not cover {added === found.picks.length ? "any" : word(added)} of today&apos;s {word(found.picks.length)} picks</b>: {added === 1 ? "it is" : "they are"} among the 100
                stocks added for being new or popular. With those in the test the basket&apos;s months swung ±{WITH_ADDED.volPct[1]}% instead of
                ±{WITH_ADDED.volPct[0]}%, and its deepest fall averaged {-WITH_ADDED.maxDrawdownPct[1]}% instead of {-WITH_ADDED.maxDrawdownPct[0]}%.{" "}
              </>
            )}
            {verdictOf(basket)}
            {basket.momentumPct > basket.excessPct && (
              <>
                {" "}Among the same large companies, simply buying the {basket.n} that rose most in a year did {signed(basket.momentumPct)}
                {basket.wildPct > basket.excessPct && <> and the {basket.n} most volatile {signed(basket.wildPct)}</>}: hindsight flatters any such
                list, and this ranking did no better than those.
              </>
            )}
            {patient && (
              <> A pick need not be sold the moment it leaves the top {basket.n}: kept until it left the top {patient.top}, the basket did {signed(patient.excessPct)} with fewer trades.</>
            )}
            {filtered && <b> These figures are for all the stocks, not for this filtered list.</b>}
          </Typography>
          {look && (
            <Typography sx={{ ...small, mt: 0.6, maxWidth: "80ch" }}>
              <b>When to sell:</b> the model names no day. Bought on {dateLabel(look.buyDay)}, the picks are looked at again on{" "}
              <b>{dateLabel(look.reviewDay)}</b>, {look.days} trading days later: one that still ranks in the top {patient ? patient.top : basket.n} is
              kept for another month, one that does not is sold and replaced.
            </Typography>
          )}
          {patient && !filtered && found.kept.length > 0 && (
            <Typography sx={{ ...small, mt: 0.6, maxWidth: "80ch" }}>
              Ranked {basket.n + 1} to {patient.top} today, so kept if already held: {found.kept.map((s) => s.symbol).join(", ")}.
            </Typography>
          )}
          <More label="How this was tested" sx={{ mt: 0.6 }}>
            <Typography sx={{ ...small, maxWidth: "80ch" }}>
              Walk-forward test over {basket.months} months, re-formed monthly, after {basket.costBps / 100}% trading costs per trade:
              among the {tested} largest of today&apos;s S&amp;P 500 companies the basket averaged <b>{signed(basket.avgPct)}</b> a month against <b>{signed(basket.universeAvgPct)}</b> for the average
              stock and <b>{signed(basket.marketAvgPct)}</b> for the S&amp;P 500, and beat the average stock in {basket.beatUniversePct}% of
              months. For each 1% that its months swung it returned {basket.perSwing}%, the average stock {basket.universePerSwing}%, the
              S&amp;P 500 {basket.marketPerSwing}%. Its months swung more (typically ±{basket.volPct}% vs ±
              {basket.universeVolPct}%), and its deepest fall from a peak averaged <b>{basket.maxDrawdownPct}%</b> (average stock{" "}
              {basket.universeMaxDrawdownPct}%)
              {basket.worstDrawdownPct < basket.maxDrawdownPct && <>, and <b>{basket.worstDrawdownPct}%</b> from the unluckiest start day</>}.
              {basket.pickLost10Pct != null && <> One pick on its own lost more than 10% in <b>{basket.pickLost10Pct}%</b> of months.</>}{" "}
              About {basket.turnoverPct}% of the names changed each month. Changing them every week did no better after costs,
              waiting two months or more did worse, and so did selling a pick early because it had fallen.
              {basket.keep && <> Kept until they left the top {basket.keep.top}, {basket.keep.turnoverPct}% changed.</>}
              {basket.late && <> Bought a day late, at the next close, the advantage was <b>{signed(basket.late.excessPct)}</b>.</>} Taxes
              are not counted. The first figure at the top was measured once, in {basket.strict.measured}, over {basket.strict.years} years on the
              S&amp;P 500 as it was on each day. Some of the companies it dropped have no prices left, so even that is kinder than the
              truth; ranked with this app&apos;s own weights the lead there was larger (+0.99% before costs, t 1.3), and still not beyond luck. Sectors now: {found.sectors.map(([name, n]) => `${n} ${name}`).join(", ")}.
            </Typography>
          </More>
        </>
      ) : (
        <Typography sx={{ ...small, mt: 1 }}>
          {basket ? "Too few stocks are shown to form the tested basket." : "There is no test of a basket to show right now."}
        </Typography>
      )}
    </Box>
  );
}
