import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import { fmtPct } from "../format.js";
import { deltaColor } from "../theme.js";
import Block from "./Block.jsx";
import More from "./More.jsx";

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
    <Box>
      <Typography sx={{ fontSize: "0.85rem" }}>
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
            <Typography sx={{ fontSize: "0.85rem" }}>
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
          {now && (
            <Typography sx={{ fontSize: "0.8rem", color: "text.secondary", mt: 0.8 }}>
              After readings like this the S&amp;P 500 fell 5% or more at some point in the next month{" "}
              <b>{now.dip5Pct}%</b> of the time
              {calm && risk.state !== "calm" ? <> (vs {calm.dip5Pct}% when calm)</> : null}.
            </Typography>
          )}
          <More label="What this means" sx={{ mt: 0.8 }}>
            <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>
              Market swings are larger than on {risk.volRank}% of days in the past year.
              {now && (
                <>
                  {" "}The month after usually landed between <b>{fmtPct(now.lowPct)}</b> and <b>{fmtPct(now.highPct)}</b>, and it
                  still rose {now.upPct}% of the time: this gauges how rough the ride is, not the direction.
                </>
              )}
            </Typography>
          </More>
        </>
      )}
    </Box>
  );
}

export default function SummaryCard({ summary, scanned, market }) {
  const theme = useTheme();
  return (
    <Block title="Market now">
        {market && <MarketRisk market={market} />}
        <Typography sx={{ fontSize: "0.8rem", color: "text.secondary", mt: 1.2 }}>
          The {scanned} stocks here moved{" "}
          <Box component="b" sx={{ color: deltaColor(theme, summary.avgWeekMove) }}>
            {fmtPct(summary.avgWeekMove)}
          </Box>{" "}
          on average over the past 5 trading days.
          {summary.avgExpectedRange != null && <> A typical one stays within ±{summary.avgExpectedRange}% in 2 months out of 3.</>}
        </Typography>
      </Block>
  );
}
