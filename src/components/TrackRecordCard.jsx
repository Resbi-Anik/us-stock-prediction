import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import HistoryIcon from "@mui/icons-material/History";
import { useTheme } from "@mui/material/styles";
import { deltaColor } from "../theme.js";

function Tile({ value, label, color }) {
  return (
    <Paper variant="outlined" sx={{ p: 1, textAlign: "center" }}>
      <Typography sx={{ fontSize: "1.05rem", fontWeight: 700, color }}>{value}</Typography>
      <Typography sx={{ fontSize: "0.6rem", color: "text.secondary" }}>{label}</Typography>
    </Paper>
  );
}

export default function TrackRecordCard({ track, horizonDays = 21 }) {
  const theme = useTheme();
  if (!track || !track.snapshots) return null;

  const fmt = (v) => (v == null ? "–" : (v > 0 ? "+" : "") + v + "%");
  const tone = (v) => (v == null ? undefined : v >= 0 ? deltaColor(theme, 1) : theme.palette.error.main);
  const matured = track.matured > 0;
  const tiltHelps =
    track.untiltedSpread != null && track.avgSpread != null ? track.avgSpread - track.untiltedSpread : null;

  return (
    <Card>
      <CardContent>
        <Typography variant="h2" sx={{ display: "flex", alignItems: "center", gap: 0.8, mb: 0.5 }}>
          <HistoryIcon fontSize="small" color="primary" /> Live track record
        </Typography>

        {matured ? (
          <>
            <Typography sx={{ fontSize: "0.73rem", color: "text.secondary", mb: 1 }}>
              The app's own past rankings, scored {horizonDays} trading days later from real prices. Forward, not
              backtested. Since {track.firstDate} · {track.matured} day{track.matured === 1 ? "" : "s"} matured.
            </Typography>
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 0.8 }}>
              <Tile value={fmt(track.avgSpread)} label="top − bottom / mo" color={tone(track.avgSpread)} />
              <Tile value={track.winRate != null ? track.winRate + "%" : "–"} label="days top beat bottom" />
              <Tile value={fmt(track.avgTopReturn)} label="avg top-fifth return" color={tone(track.avgTopReturn)} />
              <Tile value={fmt(track.avgBottomReturn)} label="avg bottom-fifth return" color={tone(track.avgBottomReturn)} />
            </Box>
            {tiltHelps != null && (
              <Typography sx={{ fontSize: "0.68rem", color: "text.secondary", mt: 1 }}>
                Without the live adjustment the same days would have scored <b>{fmt(track.untiltedSpread)}</b>, so it has so far{" "}
                <Box component="b" sx={{ color: tone(tiltHelps) }}>
                  {tiltHelps >= 0 ? "helped" : "hurt"} by {Math.abs(tiltHelps).toFixed(2)} pts
                </Box>
                . Overlapping days — a small sample is noise.
              </Typography>
            )}
          </>
        ) : track.temporary ? (
          <Typography sx={{ fontSize: "0.75rem", color: "text.secondary" }}>
            <b>Not building up on this site.</b> Scoring a ranking takes {horizonDays} trading days, but this server&apos;s
            storage is erased each time it restarts, so past rankings are lost before they can be scored. A copy running on
            a computer or a server with permanent storage does keep its record.
          </Typography>
        ) : (
          <Typography sx={{ fontSize: "0.75rem", color: "text.secondary" }}>
            Recording live since <b>{track.firstDate}</b> — {track.snapshots} daily ranking
            {track.snapshots === 1 ? "" : "s"} saved. Each one is scored from real prices once{" "}
            <b>{horizonDays} trading days</b> have passed, so the first result appears about a month after the first
            snapshot. It also scores the ranking with and without the live adjustment, to show whether it earns its place.
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}
