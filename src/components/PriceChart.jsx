import { useEffect, useId, useMemo, useState } from "react";
import Box from "@mui/material/Box";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import { useTheme } from "@mui/material/styles";
import Sparkline from "./Sparkline.jsx";
import { dateLabel, fmtPct, fmtPrice } from "../format.js";
import { deltaColor } from "../theme.js";
import { saved } from "../saved.js";

// trading days back from the last one
const RANGES = [
  { key: "1M", days: 20, name: "1 month" },
  { key: "3M", days: 63, name: "3 months" },
  { key: "6M", days: 126, name: "6 months" },
  { key: "1Y", days: 252, name: "1 year" },
  { key: "5Y", days: 1260, name: "5 years" },
  { key: "10Y", days: Infinity, name: "10 years" },
];
const HEIGHT = 170;
const GUTTER = 52; // for the prices at the right

/** Two to four round prices between the lowest and the highest. */
export function ticksOf(low, high) {
  const rough = (high - low) / 3 || high / 10 || 1;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((k) => k * ten).find((s) => s >= rough);
  const out = [];
  for (let v = Math.ceil(low / step) * step; v <= high; v += step) out.push(v);
  return out;
}

/**
 * The price of one stock over a month to ten years, beside what the S&P 500
 * fund did over the same days. The history is fetched when the stock is opened;
 * until then, and when it cannot be had, `spark` (the last 60 closes) is shown.
 * Give it a `key` of the symbol: it belongs to one stock.
 */
export default function PriceChart({ symbol, asOf, price, spark }) {
  const theme = useTheme();
  const fill = useId();
  const [history, setHistory] = useState(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [range, setRange] = useState(() => (RANGES.some((r) => r.key === saved.get("chartRange")) ? saved.get("chartRange") : "1Y"));
  const [at, setAt] = useState(null); // the day pointed at, as its place in `view`

  useEffect(() => {
    const stop = new AbortController();
    let again;
    fetch(`/api/history?symbol=${encodeURIComponent(symbol)}`, { signal: stop.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(res.status))))
      .then((h) => {
        const rows = h.dates.map((day, i) => ({ day, close: h.closes[i], index: h.index[i] })).filter((r) => r.close != null);
        if (rows.length < 2) throw new Error("no prices");
        setHistory(rows);
        setFailed(false);
      })
      .catch((e) => {
        if (stop.signal.aborted) return;
        setFailed(true);
        // the server has just started and is still reading its prices
        if (e.message === "503") again = setTimeout(() => setTries((n) => n + 1), 20000);
      });
    return () => {
      stop.abort();
      clearTimeout(again);
    };
  }, [symbol, asOf, tries]);

  const chosen = RANGES.find((r) => r.key === range);
  const view = useMemo(() => {
    if (!history) return null;
    const rows = history.slice(-(chosen.days + 1));
    const last = rows.at(-1);
    // the page's own price is newer than the history's while the market trades
    return last.day === asOf && price > 0 ? [...rows.slice(0, -1), { ...last, close: price }] : rows;
  }, [history, chosen, asOf, price]);

  if (!view) {
    return (
      <Box sx={{ minHeight: HEIGHT }}>
        <Sparkline values={spark} width={520} height={96} fluid />
        <Box role="status" sx={{ fontSize: "0.75rem", color: "text.secondary", mt: 0.3 }}>
          Last {spark?.length} trading days. {failed ? "The longer history could not be loaded." : "Loading the longer history…"}
        </Box>
      </Box>
    );
  }

  const first = view[0];
  const last = view.at(-1);
  const n = view.length - 1;
  const i = at == null ? null : Math.min(at, n);
  const point = i == null ? last : view[i];
  const change = (row, key) => (row[key] != null && first[key] ? (row[key] / first[key] - 1) * 100 : null);
  const closes = view.map((r) => r.close);
  const low = Math.min(...closes);
  const high = Math.max(...closes);
  const room = (high - low) * 0.06 || high * 0.02;
  const y = (v) => ((high + room - v) / (high - low + 2 * room)) * 100; // percent from the top
  const x = (k) => (k / n) * 100;
  const line = view.map((r, k) => `${x(k).toFixed(3)},${y(r.close).toFixed(3)}`).join(" ");
  const accent = theme.palette.primary.main;
  const index = change(point, "index");
  // a listing younger than the range is shown whole, and says since when
  const whole = Number.isFinite(chosen.days) ? view.length > chosen.days : false;

  const onKeyDown = (e) => {
    const from = i ?? n;
    const step = e.shiftKey ? 10 : 1;
    const to = { ArrowLeft: from - step, ArrowRight: from + step, Home: 0, End: n }[e.key];
    if (to != null) {
      e.preventDefault();
      setAt(Math.max(0, Math.min(n, to)));
    } else if (e.key === "Escape" && at != null) {
      e.stopPropagation(); // leaves the day pointed at, not the stock
      setAt(null);
    }
  };
  const follow = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(Math.round(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * n));
  };
  const said = `${dateLabel(point.day)}: $${fmtPrice(point.close)}, ${fmtPct(change(point, "close"))} since ${dateLabel(first.day)}`;

  return (
    <Box>
      <ToggleButtonGroup
        exclusive
        value={range}
        onChange={(e, next) => {
          if (!next) return;
          saved.set("chartRange", next);
          setRange(next);
          setAt(null);
        }}
        aria-label="Time shown"
        sx={{ "& .MuiToggleButton-root": { px: 1.2, minWidth: 42 } }}
      >
        {RANGES.map((r) => <ToggleButton key={r.key} value={r.key} aria-label={r.name}>{r.key}</ToggleButton>)}
      </ToggleButtonGroup>

      <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 1.4, alignItems: "baseline", fontSize: "0.8rem", color: "text.secondary", mt: 1, minHeight: 22, fontVariantNumeric: "tabular-nums" }}>
        {i != null && <Box component="b" sx={{ color: "text.primary", fontSize: "0.95rem" }}>${fmtPrice(point.close)}</Box>}
        <span>{i != null ? dateLabel(point.day) : whole ? `Past ${chosen.name}` : `Since ${dateLabel(first.day)}`}</span>
        <span>
          {symbol} <Box component="b" sx={{ color: deltaColor(theme, change(point, "close")) }}>{fmtPct(change(point, "close"))}</Box>
        </span>
        {index != null && (
          <span>
            S&amp;P 500 fund <Box component="b" sx={{ color: deltaColor(theme, index) }}>{fmtPct(index)}</Box>
          </span>
        )}
      </Box>

      <Box sx={{ position: "relative", height: HEIGHT, mr: `${GUTTER}px`, mt: 0.5 }}>
        {ticksOf(low, high).map((v) => (
          <Box key={v} aria-hidden sx={{ position: "absolute", left: 0, right: 0, top: `${y(v)}%`, borderTop: 1, borderColor: "divider" }}>
            <Box sx={{ position: "absolute", left: "100%", top: 0, transform: "translateY(-50%)", pl: 0.8, fontSize: "0.72rem", color: "text.secondary", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
              ${v >= 10 && Number.isInteger(+v.toFixed(6)) ? Math.round(v).toLocaleString("en-US") : v.toFixed(2)}
            </Box>
          </Box>
        ))}
        <Box
          role="slider"
          tabIndex={0}
          aria-label={`${symbol} price, ${chosen.name}. Arrow keys go through the days.`}
          aria-valuemin={0}
          aria-valuemax={n}
          aria-valuenow={i ?? n}
          aria-valuetext={said}
          onPointerMove={follow}
          onPointerDown={follow}
          onPointerLeave={() => setAt(null)}
          onBlur={() => setAt(null)}
          onKeyDown={onKeyDown}
          sx={{ position: "absolute", inset: 0, cursor: "crosshair", touchAction: "pan-y", borderRadius: "4px", "&:focus-visible": { outline: `2px solid ${accent}`, outlineOffset: 2 } }}
        >
          <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden style={{ display: "block", overflow: "visible" }}>
            <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={accent} stopOpacity="0.16" />
              <stop offset="1" stopColor={accent} stopOpacity="0" />
            </linearGradient>
            <polygon points={`0,100 ${line} 100,100`} fill={`url(#${fill})`} />
            <polyline points={line} fill="none" stroke={accent} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {i != null && (
            <>
              <Box sx={{ position: "absolute", top: 0, bottom: 0, left: `${x(i)}%`, borderLeft: 1, borderColor: "text.secondary", opacity: 0.6 }} />
              <Box sx={{ position: "absolute", left: `${x(i)}%`, top: `${y(point.close)}%`, width: 10, height: 10, transform: "translate(-50%, -50%)", borderRadius: "50%", bgcolor: accent, border: 2, borderColor: "background.default" }} />
            </>
          )}
        </Box>
      </Box>
      <Box aria-hidden sx={{ display: "flex", justifyContent: "space-between", mr: `${GUTTER}px`, mt: 0.4, fontSize: "0.72rem", color: "text.secondary" }}>
        <span>{dateLabel(first.day)}</span>
        <span>{dateLabel(last.day)}</span>
      </Box>
    </Box>
  );
}
