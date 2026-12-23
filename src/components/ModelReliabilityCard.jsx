import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import InsightsIcon from "@mui/icons-material/Insights";
import { useTheme } from "@mui/material/styles";
import { deltaColor } from "../theme.js";
import { fmtWeight, tiltInputs } from "../format.js";

const signed = (v, d = 2) => (v == null ? "–" : (v > 0 ? "+" : "") + v.toFixed(d));

/** Small bar chart around a zero line: bars up for gains, down for losses. */
function Bars({ values, labels, caption, colorOf }) {
  const theme = useTheme();
  const max = Math.max(...values.map((v) => Math.abs(v ?? 0)), 0.1);
  const H = 46;
  // room below the zero line, only as deep as the worst loss needs
  const negH = Math.ceil((Math.max(0, ...values.map((v) => -(v ?? 0))) / max) * H);
  return (
    <Box sx={{ mt: 1.4 }}>
      <Box sx={{ display: "flex", gap: 0.7 }}>
        {values.map((v, i) => {
          const h = Math.max(3, (Math.abs(v ?? 0) / max) * H);
          const color = colorOf ? colorOf(v, i) : v >= 0 ? deltaColor(theme, 1) : theme.palette.error.main;
          return (
            <Box key={i} sx={{ flex: 1, minWidth: 0, textAlign: "center" }}>
              <Box sx={{ height: H, display: "flex", alignItems: "flex-end" }}>
                {v >= 0 && <Box sx={{ width: "100%", height: h, borderRadius: "4px 4px 0 0", bgcolor: color }} />}
              </Box>
              <Box sx={{ height: "1px", bgcolor: "divider" }} />
              {negH > 0 && (
                <Box sx={{ height: negH }}>
                  {v < 0 && <Box sx={{ width: "100%", height: Math.min(h, negH), borderRadius: "0 0 4px 4px", bgcolor: color }} />}
                </Box>
              )}
              <Typography sx={{ fontSize: "0.58rem", fontVariantNumeric: "tabular-nums", mt: 0.3, fontWeight: 600 }}>
                {signed(v, 1)}
              </Typography>
              <Typography sx={{ fontSize: "0.54rem", color: "text.secondary" }}>{labels[i]}</Typography>
            </Box>
          );
        })}
      </Box>
      <Typography sx={{ fontSize: "0.62rem", color: "text.secondary", mt: 0.5, textAlign: "center" }}>{caption}</Typography>
    </Box>
  );
}

function Metric({ label, value, color, help }) {
  return (
    <Box>
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 1 }}>
        <Typography sx={{ fontSize: "0.76rem", fontWeight: 600 }}>{label}</Typography>
        <Typography sx={{ fontSize: "0.76rem", fontWeight: 700, color, textAlign: "right" }}>{value}</Typography>
      </Box>
      <Typography sx={{ fontSize: "0.65rem", color: "text.secondary" }}>{help}</Typography>
    </Box>
  );
}

export default function ModelReliabilityCard({ model, fresh, study, filings, track }) {
  const theme = useTheme();
  if (!model) return null;
  const good = deltaColor(theme, 1);
  const warn = theme.palette.warning.main;
  const bad = theme.palette.error.main;
  const tested = model.folds?.length > 0;
  // |t| >= 2 is the conventional bar for "unlikely to be luck"
  const strength = !tested ? null : model.rankSpread <= 0 ? "none" : (model.spreadT ?? 0) >= 2 ? "modest" : "weak";
  const edgeColor = strength === "modest" ? good : strength === "weak" ? warn : bad;
  const cmp = model.compare;
  const liveCov = fresh?.coverage;
  const hasLive = liveCov && fresh.blendWeight > 0;

  return (
    <Card>
      <CardContent>
        <Typography variant="h2" sx={{ display: "flex", alignItems: "center", gap: 0.8, mb: 0.5 }}>
          <InsightsIcon fontSize="small" color="primary" /> How much to trust this
        </Typography>

        {!tested ? (
          <Typography sx={{ fontSize: "0.75rem", color: "text.secondary" }}>
            Not enough price history was available to run the walk-forward test, so the ranking is shown without a
            measured track record.
          </Typography>
        ) : (
          <>
            <Typography sx={{ fontSize: "0.73rem", color: "text.secondary", mb: 1.2 }}>
              Walk-forward test over <b>{model.yearsTotal} years</b> ({model.testFrom?.slice(0, 7)} → {model.testTo?.slice(0, 7)}): every
              year was ranked by a model trained only on earlier data. {model.holdoutSamples?.toLocaleString()} stock-days.
            </Typography>

            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <Typography sx={{ fontSize: "0.82rem", fontWeight: 700 }}>Ranking edge</Typography>
              <Typography sx={{ fontSize: "0.82rem", fontWeight: 700, color: edgeColor }}>
                {signed(model.rankSpread)}%/mo · {strength === "none" ? "no edge" : strength}
              </Typography>
            </Box>
            <Typography sx={{ fontSize: "0.68rem", color: "text.secondary", mt: 0.4 }}>
              The top-ranked fifth out-returned the bottom fifth by <b>{signed(model.rankSpread)}% a month</b> on average, and did so in{" "}
              <b>{model.yearsPositive} of {model.yearsTotal} years</b> ({model.monthsPositive} of {model.monthsTotal} months).{" "}
              {strength === "modest" ? "Real but small" : strength === "weak" ? "Small, and could partly be luck" : "No edge"}: rank
              correlation {model.ic}, t-stat {model.spreadT ?? "–"} (2 or more is usually taken as unlikely to be luck).
            </Typography>

            <Bars
              values={model.qMeans}
              labels={["Worst", "", "Mid", "", "Best"]}
              caption="Average next-month return (%) by ranked fifth"
              colorOf={(v, i) => (i === 4 ? good : i === 0 ? bad : theme.palette.text.disabled)}
            />
            <Bars
              values={model.folds.map((f) => f.spread)}
              labels={model.folds.map((f) => f.from.slice(2, 4) + "/" + f.to.slice(2, 4))}
              caption="Top-minus-bottom spread (%/mo) in each test year"
            />
          </>
        )}

        <Box sx={{ mt: 1.6, display: "grid", gap: 0.7 }}>
          {model.vol?.r2 != null && (
            <Metric
              label="Risk / range forecast"
              value={`R² ${model.vol.r2} · reliable`}
              color={good}
              help={`Volatility is far more predictable than direction (corr ${model.vol.corr}). The 80% price range is sized so it actually held 80% of the time in the test.`}
            />
          )}
          {cmp?.blend && (
            <Metric
              label="Analyst targets + ratings"
              value={cmp.adopted ? `${Math.round(cmp.blendWeight * 100)}% of rank · tested` : "shown, not ranked on"}
              color={cmp.adopted ? good : "text.secondary"}
              help={
                cmp.adopted
                  ? `Rebuilt day by day from dated broker actions and tested the same way: with it the spread is ${signed(cmp.blend.rankSpread)}%/mo vs ${signed(cmp.model.rankSpread)}% for prices alone.`
                  : `Tested the same way and it did not improve the ranking (${signed(cmp.blend.rankSpread)}%/mo vs ${signed(cmp.model.rankSpread)}%), so it is displayed but left out of the rank.`
              }
            />
          )}
          {!cmp?.blend && !fresh?.loading && !(liveCov.analyst > 0) && (
            <Metric
              label="Analyst ratings"
              value="not available here"
              color="text.secondary"
              help="Analyst ratings and profit estimates cannot be read from this server, so the rank uses prices only."
            />
          )}
          {hasLive && (
            <Metric
              label="Live adjustment"
              value={`${fmtWeight(fresh.blendWeight)} of rank · untested`}
              color={theme.palette.primary.main}
              help={`Uses ${tiltInputs(fresh.tiltInputs)}${
                liveCov.estimates > 0 ? "" : "; analyst estimates are not available on this server"
              }. A stock with nothing recent counts as average.${
                track?.temporary ? "" : " The live track record scores the ranking with and without it."
              }`}
            />
          )}
          {study && (
            <Metric
              label="News tone"
              value="tested · no edge"
              color="text.secondary"
              help={`Back-tested on ${study.months} months and about ${Math.round(study.headlines / 1000)},000 headlines from the listed newsrooms. Tone matched what a stock had just done (rank correlation ${study.sameWeekIc}) but did not predict the next month (${study.nextMonthIc}, no different from zero): reputable news is in the price within a day. So it is shown to explain moves, and not ranked on.`}
            />
          )}
          {filings?.study && (
            <Metric
              label="Company financials"
              value={filings.enabled ? "tested · no edge" : "tested · off"}
              color="text.secondary"
              help={`Sales, profit, cash flow and valuation come straight from SEC filings${
                !filings.enabled ? "" : filings.covered ? ` (${filings.covered} companies)` : " (still loading)"
              }. Rebuilt as they stood on each past day and run through the same ${filings.study.years}-year test: cheap, profitable or fast-growing companies did not go on to beat the others over ${filings.study.horizonsMonths.join(", ")} months, and adding all ${filings.study.ratios} ratios made the ranking worse (${filings.study.rankIc.withFundamentals} vs ${filings.study.rankIc.model}). So they are shown for context, not ranked on.`}
            />
          )}
          <Metric
            label="Earnings surprise"
            value={liveCov.surprise > 0 ? "shown, not ranked on" : "tested, not used"}
            color="text.secondary"
            help="Tested on about 40,000 dated earnings reports: beating or missing estimates did not predict the following month for these stocks, so it no longer moves the rank."
          />
          <Metric
            label="Stronger models"
            value="tested, rejected"
            color="text.secondary"
            help="Gradient-boosted trees, training on ~450 stocks, multi-horizon ensembles and market-regime terms were each run through the same walk-forward test. None ranked reliably better than the simple model, so none is used."
          />
          <Metric
            label="Absolute up/down call"
            value="not predicted"
            color="text.secondary"
            help={`${model.baseRateUp ?? "Most"}% of these stocks rose in an average month regardless of rank. The app predicts which stocks do better than others, not whether the market rises. A low rank does not mean a fall: ${model.qMeans ? `even the bottom fifth averaged ${signed(model.qMeans[0])}% a month` : "it means less than the others"}.`}
          />
        </Box>

        <Typography sx={{ fontSize: "0.64rem", color: "text.secondary", mt: 1.3 }}>
          Caveat: the universe is today's large companies, so past losers that shrank or vanished are missing. That flatters
          any backtest, so treat these figures as an upper bound. The method was also chosen by looking at these same years, and it was weaker
          on a wider list of about 450 stocks, so expect less{track?.temporary ? "" : " and watch the live track record"}.
        </Typography>
      </CardContent>
    </Card>
  );
}
