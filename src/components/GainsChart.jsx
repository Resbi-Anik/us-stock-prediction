import { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import { getGains } from "../own.js";
import { ticksOf } from "./PriceChart.jsx";
import { dateLabel, fmtDollars } from "../format.js";
import { deltaColor } from "../theme.js";

const HEIGHT = 170;
const GUTTER = 58; // for the amounts at the right

function Key({ dashed, color }) {
  return (
    <svg width="18" height="8" aria-hidden style={{ verticalAlign: "middle", marginRight: 6 }}>
      <line x1="1" x2="17" y1="4" y2="4" stroke={color} strokeWidth="2" strokeDasharray={dashed ? "4 3" : undefined} />
    </svg>
  );
}

/**
 * What the reader's stocks have made in dollars, day by day, beside the same
 * money in the S&P 500 fund (gains.js on the server).
 *   book   "practice" for the pretend ones
 *   stamp  changes when the lists or the prices do: read again then
 */
export default function GainsChart({ book, stamp }) {
  const theme = useTheme();
  const [gains, setGains] = useState(null);
  const [at, setAt] = useState(null); // the day pointed at
  useEffect(() => {
    let mine = true;
    getGains(book).then((g) => mine && setGains(g.gains), () => {}); // the lists say what is wrong
    return () => {
      mine = false;
    };
  }, [book, stamp]);
  // one day is not a line yet
  if (!gains || gains.dates.length < 2) return null;

  const { dates, gain, index } = gains;
  const n = dates.length - 1;
  const i = at == null ? n : Math.min(at, n);
  const low = Math.min(0, ...gain, ...index);
  const high = Math.max(0, ...gain, ...index);
  const room = (high - low) * 0.06 || 1;
  const y = (v) => ((high + room - v) / (high - low + 2 * room)) * 100; // percent from the top
  const x = (k) => (k / n) * 100;
  const line = (values) => values.map((v, k) => `${x(k).toFixed(3)},${y(v).toFixed(3)}`).join(" ");
  const accent = theme.palette.primary.main;
  const other = theme.palette.text.secondary;
  const follow = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(Math.round(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * n));
  };
  const onKeyDown = (e) => {
    const step = e.shiftKey ? 10 : 1;
    const to = { ArrowLeft: i - step, ArrowRight: i + step, Home: 0, End: n }[e.key];
    if (to == null) return;
    e.preventDefault();
    setAt(Math.max(0, Math.min(n, to)));
  };
  const line2 = { fill: "none", strokeWidth: 2, strokeLinejoin: "round", strokeLinecap: "round", vectorEffect: "non-scaling-stroke" };
  return (
    <Box sx={{ mt: 1.5, maxWidth: 760 }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 2, fontSize: "0.8rem", color: "text.secondary", minHeight: 22, fontVariantNumeric: "tabular-nums" }}>
        <span>Gain by {dateLabel(dates[i])}</span>
        <span><Key color={accent} />Your stocks <Box component="b" sx={{ color: deltaColor(theme, gain[i]) }}>{fmtDollars(gain[i], true)}</Box></span>
        <span><Key color={other} dashed />Same money in an S&amp;P 500 fund <Box component="b" sx={{ color: deltaColor(theme, index[i]) }}>{fmtDollars(index[i], true)}</Box></span>
      </Box>
      <Box sx={{ position: "relative", height: HEIGHT, mr: `${GUTTER}px`, mt: 0.5 }}>
        {ticksOf(low, high).map((v) => (
          <Box key={v} aria-hidden sx={{ position: "absolute", left: 0, right: 0, top: `${y(v)}%`, borderTop: 1, borderColor: Math.abs(v) < 1e-9 ? "text.disabled" : "divider" }}>
            <Box sx={{ position: "absolute", left: "100%", top: 0, transform: "translateY(-50%)", pl: 0.8, fontSize: "0.72rem", color: "text.secondary", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
              {Math.abs(v) < 1e-9 ? "$0" : fmtDollars(v, true)}
            </Box>
          </Box>
        ))}
        <Box
          role="slider"
          tabIndex={0}
          aria-label="Gain over time. Arrow keys go through the days."
          aria-valuemin={0}
          aria-valuemax={n}
          aria-valuenow={i}
          aria-valuetext={`${dateLabel(dates[i])}: your stocks ${fmtDollars(gain[i], true)}, the same money in an S&P 500 fund ${fmtDollars(index[i], true)}`}
          onPointerMove={follow}
          onPointerDown={follow}
          onPointerLeave={() => setAt(null)}
          onBlur={() => setAt(null)}
          onKeyDown={onKeyDown}
          sx={{ position: "absolute", inset: 0, cursor: "crosshair", touchAction: "pan-y", borderRadius: "4px", "&:focus-visible": { outline: `2px solid ${accent}`, outlineOffset: 2 } }}
        >
          <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden style={{ display: "block", overflow: "visible" }}>
            <polyline points={line(index)} {...line2} stroke={other} strokeDasharray="4 4" />
            <polyline points={line(gain)} {...line2} stroke={accent} />
          </svg>
          {at != null && <Box sx={{ position: "absolute", top: 0, bottom: 0, left: `${x(i)}%`, borderLeft: 1, borderColor: "text.secondary", opacity: 0.6 }} />}
          {[[index[i], other], [gain[i], accent]].map(([v, color]) => (
            <Box key={color} sx={{ position: "absolute", left: `${x(i)}%`, top: `${y(v)}%`, width: 10, height: 10, transform: "translate(-50%, -50%)", borderRadius: "50%", bgcolor: color, border: 2, borderColor: "background.default" }} />
          ))}
        </Box>
      </Box>
      <Box aria-hidden sx={{ display: "flex", justifyContent: "space-between", mr: `${GUTTER}px`, mt: 0.4, fontSize: "0.72rem", color: "text.secondary" }}>
        <span>{dateLabel(dates[0])}</span>
        <span>{dateLabel(dates[n])}</span>
      </Box>
      <Box sx={{ fontSize: "0.75rem", color: "text.secondary", mt: 0.6 }}>
        With dividends, and with what was sold.{gains.left > 0 && ` Without ${gains.left} whose number of shares or prices are not known.`}
      </Box>
    </Box>
  );
}
