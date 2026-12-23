import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Typography from "@mui/material/Typography";
import Paper from "@mui/material/Paper";
import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import { fmtPct } from "../format.js";
import { deltaColor } from "../theme.js";

function Tile({ value, label, color }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.1, textAlign: "center" }}>
      <Typography sx={{ fontSize: "1.25rem", fontWeight: 700, color }}>{value}</Typography>
      <Typography sx={{ fontSize: "0.62rem", color: "text.secondary" }}>{label}</Typography>
    </Paper>
  );
}

const RISK = {
  calm: { label: "Calm", color: "success.main", level: 1 },
  normal: { label: "Normal", color: "info.main", level: 2 },
  stressed: { label: "Stressed", color: "warning.main", level: 3 },
};

/**
 * Market-risk gauge: where S&P 500 volatility sits within its own past year,
 * and what the following month actually looked like after such readings.
 * It describes how rough the month is likely to be — not its direction.
 */
function MarketRisk({ market }) {
  const theme = useTheme();
  const risk = market.risk;
  const meta = risk?.state ? RISK[risk.state] : null;
  const now = meta ? risk.history?.[risk.state] : null;
  const calm = risk?.history?.calm;
  return (
    <Box sx={{ mb: 1.2 }}>
      <Typography sx={{ fontSize: "0.78rem" }}>
        S&amp;P 500:{" "}
        <Box component="b" sx={{ color: market.spyAbove200 ? deltaColor(theme, 1) : theme.palette.error.main }}>
          {market.spyAbove200 ? "above" : "below"} its 200-day average
        </Box>
        {market.spyChg20d != null && (
          <Box component="span" sx={{ color: "text.secondary" }}>
            {" "}· {fmtPct(market.spyChg20d)} past month
          </Box>
        )}
      </Typography>
      {meta && (
        <>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 0.9 }}>
            <Typography sx={{ fontSize: "0.78rem" }}>
              Market risk:{" "}
              <Box component="b" sx={{ color: meta.color }}>
                {meta.label}
              </Box>
            </Typography>
            <Box
              role="img"
              aria-label={`Market risk level ${meta.level} of 3`}
              sx={{ display: "flex", gap: 0.4, flex: 1, maxWidth: 120 }}
            >
              {[1, 2, 3].map((i) => (
                <Box
                  key={i}
                  sx={{ flex: 1, height: 6, borderRadius: 3, bgcolor: i <= meta.level ? meta.color : "action.hover" }}
                />
              ))}
            </Box>
          </Box>
          <Typography sx={{ fontSize: "0.7rem", color: "text.secondary", mt: 0.5 }}>
            Market swings are larger than on {risk.volRank}% of days in the past year.
            {now && (
              <>
                {" "}After readings like this the S&amp;P 500 fell 5% or more at some point in the next month{" "}
                <b>{now.dip5Pct}%</b> of the time
                {calm && risk.state !== "calm" ? <> (vs {calm.dip5Pct}% when calm)</> : null}, and its month usually
                landed between <b>{fmtPct(now.lowPct)}</b> and <b>{fmtPct(now.highPct)}</b>. It still rose{" "}
                {now.upPct}% of the time — this gauges how rough the ride is, not the direction.
              </>
            )}
          </Typography>
        </>
      )}
    </Box>
  );
}

export default function SummaryCard({ summary, scanned, market }) {
  const theme = useTheme();
  return (
    <Card>
      <CardContent>
        <Typography variant="h2" gutterBottom>
          Right now
        </Typography>
        {market && <MarketRisk market={market} />}
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 0.8, my: 1 }}>
          <Tile value={summary.topRanked} label="top ranked" color={deltaColor(theme, 1)} />
          <Tile value={summary.bottomRanked} label="bottom ranked" color="error.main" />
          <Tile value={summary.neutrals} label="mid-pack" />
          <Tile value={summary.avgExpectedRange != null ? "±" + summary.avgExpectedRange + "%" : "–"} label="avg 1-mo move; 2 months in 3 stay inside" />
        </Box>
        <Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
          {scanned} stocks ranked against each other. Avg move, past 5 trading days:{" "}
          <Box component="b" sx={{ color: deltaColor(theme, summary.avgWeekMove) }}>
            {fmtPct(summary.avgWeekMove)}
          </Box>
          {summary.top && (
            <>
              {" "}· Top-ranked: <b>{summary.top.symbol}</b>
            </>
          )}
          .
        </Typography>
      </CardContent>
    </Card>
  );
}
