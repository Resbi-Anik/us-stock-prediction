import { useState } from "react";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import { deltaColor } from "../theme.js";
import Block from "./Block.jsx";
import PastCalls from "./PastCalls.jsx";

function Tile({ value, label, color }) {
  return (
    <Box sx={{ borderLeft: 2, borderColor: "divider", pl: 1.3 }}>
      <Typography sx={{ fontSize: "1.1rem", fontWeight: 650, color, fontVariantNumeric: "tabular-nums", lineHeight: 1.3 }}>{value}</Typography>
      <Typography sx={{ fontSize: "0.8rem", color: "text.secondary", lineHeight: 1.35 }}>{label}</Typography>
    </Box>
  );
}

export default function TrackRecordCard({ track, horizonDays = 21 }) {
  const theme = useTheme();
  const [listing, setListing] = useState(false); // every past call
  if (!track || !(track.snapshots || track.leftOut)) return null;

  const fmt = (v) => (v == null ? "–" : (v > 0 ? "+" : "") + v + "%");
  const tone = (v) => (v == null ? undefined : v >= 0 ? deltaColor(theme, 1) : theme.palette.error.main);
  const matured = track.matured > 0;
  const tiltHelps =
    track.untiltedSpread != null && track.avgSpread != null ? track.avgSpread - track.untiltedSpread : null;
  const basket = track.basket;
  // days on file that the ranking of today did not make: they are not this record
  const leftOut = track.leftOut > 0 && (
    <>
      {" "}
      {track.leftOut} other day{track.leftOut === 1 ? " is" : "s are"} left out: ranked differently, or from a different list
      of stocks.
    </>
  );

  return (
    <Block title="Live track record">

        {matured ? (
          <>
            <Typography sx={{ fontSize: "0.8rem", color: "text.secondary", mb: 1 }}>
              The app's own past rankings, scored {horizonDays} trading days later from real prices. Forward, not
              backtested. Since {track.firstDate} · {track.matured} day{track.matured === 1 ? "" : "s"} matured
              {track.months != null && (
                <>
                  , which is <b>{track.months} separate month{track.months === 1 ? "" : "s"}</b>: the days in between overlap them
                </>
              )}
              .{leftOut}
            </Typography>
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 0.8 }}>
              {basket && (
                <>
                  <Tile value={fmt(basket.excessPct)} label={`top ${basket.n} vs the average stock / mo`} color={tone(basket.excessPct)} />
                  <Tile value={basket.beatPct + "%"} label={`days the top ${basket.n} beat it`} />
                </>
              )}
              <Tile value={fmt(track.avgSpread)} label="top − bottom fifth / mo" color={tone(track.avgSpread)} />
              <Tile value={track.winRate != null ? track.winRate + "%" : "–"} label="days top beat bottom" />
              <Tile value={fmt(track.avgTopReturn)} label="avg top-fifth return" color={tone(track.avgTopReturn)} />
              <Tile value={fmt(track.avgBottomReturn)} label="avg bottom-fifth return" color={tone(track.avgBottomReturn)} />
            </Box>
            {basket && (
              <Typography sx={{ fontSize: "0.75rem", color: "text.secondary", mt: 1 }}>
                The top {basket.n} as on this page: the tested ranking, in equal parts, after {basket.costBps / 100}% a trade. Kept
                until they left the top {basket.keep.top}, they did <b>{fmt(basket.keep.excessPct)}</b>.{" "}
                {basket.indexExcessPct != null && (
                  <>
                    Against an S&amp;P 500 fund: <b>{fmt(basket.indexExcessPct)}</b>, of which {fmt(basket.averageVsIndexPct)} is the list of
                    stocks and not the picking.{" "}
                  </>
                )}
                {basket.excessT == null
                  ? "Too few months yet to tell this from luck."
                  : basket.excessT >= 2
                    ? "So far the advantage is statistically visible."
                    : basket.excessT <= -2
                      ? "So far they did worse than the average stock by more than luck explains."
                      : "So far this cannot be told from luck."}
              </Typography>
            )}
            {tiltHelps != null && (
              <Typography sx={{ fontSize: "0.75rem", color: "text.secondary", mt: 1 }}>
                Without the live adjustment the same days would have scored <b>{fmt(track.untiltedSpread)}</b>, so it has so far{" "}
                <Box component="b" sx={{ color: tone(tiltHelps) }}>
                  {tiltHelps >= 0 ? "helped" : "hurt"} by {Math.abs(tiltHelps).toFixed(2)} pts
                </Box>
                . Overlapping days — a small sample is noise.
              </Typography>
            )}
          </>
        ) : !track.snapshots ? (
          <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>
            <b>Starting again.</b> No day has been saved yet with today&apos;s ranking and list of stocks: the first is saved on
            the next trading day.{leftOut}
          </Typography>
        ) : track.temporary ? (
          <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>
            <b>Not building up on this site.</b> Scoring a ranking takes {horizonDays} trading days, but this server&apos;s
            storage is erased each time it restarts, so past rankings are lost before they can be scored. A copy running on
            a computer or a server with permanent storage does keep its record.
          </Typography>
        ) : (
          <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>
            Recording live since <b>{track.firstDate}</b> — {track.snapshots} daily ranking
            {track.snapshots === 1 ? "" : "s"} saved. Each one is scored from real prices once{" "}
            <b>{horizonDays} trading days</b> have passed, so the first result appears about a month after the first
            snapshot. It also scores the ranking with and without the live adjustment, to show whether it earns its place.
            {leftOut}
          </Typography>
        )}
        {track.snapshots > 0 && <Button size="small" onClick={() => setListing(true)} sx={{ ml: -0.6, mt: 0.6 }}>See every past Buy and Sell</Button>}
        {listing && <PastCalls onClose={() => setListing(false)} />}
      </Block>
  );
}
