import { useId } from "react";
import { useTheme } from "@mui/material/styles";

/** Price trend: `quiet` in lists, otherwise in the accent colour over a soft fill. */
export default function Sparkline({ values, width = 132, height = 40, fluid = false, quiet = false }) {
  const theme = useTheme();
  const id = useId();
  if (!values || values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const color = quiet ? theme.palette.text.secondary : theme.palette.primary.main;
  const points = values
    .map((v, i) => `${(i / (values.length - 1)) * (width - 4) + 2},${height - 3 - ((v - min) / range) * (height - 6)}`)
    .join(" ");
  return (
    <svg
      width={fluid ? "100%" : width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`${values.length}-day price trend`}
      style={fluid ? { display: "block" } : { flex: `0 0 ${width}px` }}
    >
      {!quiet && (
        <>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.2" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
          <polygon points={`2,${height} ${points} ${width - 2},${height}`} fill={`url(#${id})`} />
        </>
      )}
      <polyline points={points} fill="none" stroke={color} strokeWidth={quiet ? 1.4 : 2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
