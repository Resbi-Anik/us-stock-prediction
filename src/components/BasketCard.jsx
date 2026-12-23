import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Chip from "@mui/material/Chip";
import WorkspacesIcon from "@mui/icons-material/Workspaces";
import { useTheme } from "@mui/material/styles";
import { fell, runUp } from "../format.js";
import { deltaColor } from "../theme.js";

function Tile({ value, label, color }) {
  return (
    <Paper variant="outlined" sx={{ p: 1, textAlign: "center" }}>
      <Typography sx={{ fontSize: "1.05rem", fontWeight: 700, color, fontVariantNumeric: "tabular-nums" }}>
        {value}
      </Typography>
      <Typography sx={{ fontSize: "0.6rem", color: "text.secondary" }}>{label}</Typography>
    </Paper>
  );
}

/** Marks a stock that has just fallen, or would be bought after a big rise. */
export function MoveMarks({ stock }) {
  const down = fell(stock);
  const up = runUp(stock);
  return (
    <>
      {down && (
        <Box component="span" sx={{ color: "error.main", ml: 0.6 }} aria-label={`fell ${down.text}`} role="img">
          {down.short}
        </Box>
      )}
      {up && (
        <Box component="span" sx={{ color: "warning.main", ml: 0.6 }} aria-label={`already up ${up.text}`} role="img">
          {up.short}
        </Box>
      )}
    </>
  );
}

const signed = (v, unit = "%") => (v == null ? "–" : (v > 0 ? "+" : "") + v + unit);

/**
 * The top picks as ONE diversified basket, with what that basket did when it
 * was re-formed every month in the walk-forward test. The edge exists across a
 * group of picks; a single stock is close to a coin flip.
 */
export default function BasketCard({ stocks, basket, filtered, adjusted, onSelect }) {
  const theme = useTheme();
  if (!basket || !stocks?.length) return null;
  // the ranking that was tested, i.e. before the live adjustment
  const picks = [...stocks].sort((a, b) => b.validatedPct - a.validatedPct).slice(0, basket.n);
  if (picks.length < 3) return null;
  const weight = Math.round(100 / picks.length);

  const bySector = {};
  for (const s of picks) bySector[s.sector] = (bySector[s.sector] || 0) + 1;
  const mix = Object.entries(bySector).sort((a, b) => b[1] - a[1]);
  const crowded = mix[0][1] >= Math.ceil(picks.length * 0.4) ? mix[0] : null;

  const up = deltaColor(theme, 1);
  const tone = (v) => (v == null ? undefined : v >= 0 ? up : theme.palette.error.main);

  return (
    <Card sx={{ mb: 3 }}>
      <CardContent>
        <Typography variant="h2" sx={{ display: "flex", alignItems: "center", gap: 0.8 }}>
          <WorkspacesIcon fontSize="small" color="primary" /> Top-{picks.length} basket
        </Typography>
        <Typography sx={{ fontSize: "0.74rem", color: "text.secondary", mt: 0.3, mb: 1.2 }}>
          The edge only shows across a <b>group</b> of picks — any single stock is close to a coin flip. Spreading the
          same money equally over the top {picks.length} and holding for a month is what was actually tested.
          {basket.pickLostPct != null && (
            <>
              {" "}One pick on its own lost money in <b>{basket.pickLostPct}%</b> of months, and more than 10% in{" "}
              <b>{basket.pickLost10Pct}%</b>.
            </>
          )}
          {adjusted && " This list uses the tested rank, without the live adjustment, so it can differ a little from the cards below."}
        </Typography>

        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.7, mb: 1 }}>
          {picks.map((s) => (
            <Chip
              key={s.symbol}
              size="small"
              variant="outlined"
              onClick={() => onSelect?.(s.symbol)}
              label={
                <>
                  <b>{s.symbol}</b>{" "}
                  <Box component="span" sx={{ color: "text.secondary" }}>
                    {weight}%
                  </Box>
                  <MoveMarks stock={s} />
                </>
              }
            />
          ))}
        </Box>
        {picks.some(fell) && (
          <Typography sx={{ fontSize: "0.7rem", color: "error.main", mb: 0.6 }}>
            ▼ = just fell 10% or more in a day or a week. A fall can lift the rank by itself, so find out why it fell first.
          </Typography>
        )}
        {picks.some(runUp) && (
          <Typography sx={{ fontSize: "0.7rem", color: "warning.main", mb: 0.6 }}>
            ▲ = already up 10% or more in the past week or month. You would be buying after that rise, and it can fall back.
          </Typography>
        )}
        <Typography sx={{ fontSize: "0.7rem", color: "text.secondary", mb: 1.4 }}>
          {mix.map(([name, n]) => `${n} ${name}`).join(" · ")}
          {crowded && (
            <Box component="span" sx={{ color: "warning.main" }}>
              {" "}
              — {crowded[1]} of {picks.length} are {crowded[0]}; they tend to fall together.
            </Box>
          )}
        </Typography>

        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "repeat(2, 1fr)", sm: "repeat(4, 1fr)" },
            gap: 0.8,
          }}
        >
          <Tile value={signed(basket.excessPct)} label="per month vs the average stock" color={tone(basket.excessPct)} />
          <Tile value={basket.beatUniversePct + "%"} label="of months it beat the average stock" />
          <Tile value={basket.lossMonthsPct + "%"} label="of months it lost money" color="warning.main" />
          <Tile value={basket.worstMonthPct + "%"} label="worst single month" color="error.main" />
        </Box>

        <Typography sx={{ fontSize: "0.7rem", color: "text.secondary", mt: 1.2 }}>
          Walk-forward test over {basket.months} months, re-formed monthly, after {basket.costBps / 100}% trading costs
          per trade: the basket averaged <b>{signed(basket.avgPct)}</b> a month against{" "}
          <b>{signed(basket.universeAvgPct)}</b> for the average stock and <b>{signed(basket.marketAvgPct)}</b> for the
          S&amp;P 500. Its months swung more (typically ±{basket.volPct}% vs ±{basket.universeVolPct}%), and its deepest
          fall from a peak averaged <b>{basket.maxDrawdownPct}%</b> (average stock {basket.universeMaxDrawdownPct}%)
          {basket.worstDrawdownPct < basket.maxDrawdownPct && <>, and <b>{basket.worstDrawdownPct}%</b> from the unluckiest start day</>}.
          About {basket.turnoverPct}% of the names changed each month; changing them every week was not tested and costs
          more. Taxes and currency fees are not counted.{" "}
          {basket.excessT != null && basket.excessT < 2
            ? "The advantage is suggestive, not statistically conclusive, "
            : "The advantage is statistically visible, "}
          and the basket and average-stock returns are flattered by testing on today&apos;s surviving large companies.
          {filtered && " The test used the full universe, not this filtered list."}
        </Typography>
      </CardContent>
    </Card>
  );
}
