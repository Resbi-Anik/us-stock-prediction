import { useMemo, useState } from "react";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TableSortLabel from "@mui/material/TableSortLabel";
import Paper from "@mui/material/Paper";
import Chip from "@mui/material/Chip";
import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import { fmtPct, fmtPrice, verdictMeta, riskMeta, analystMeta, newsMeta, estimatesMeta, targetUpside } from "../format.js";
import { deltaColor } from "../theme.js";

const num = { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
const wide = { display: { xs: "none", md: "table-cell" } }; // columns dropped on narrow screens

function toneColor(theme, tone) {
  return tone > 0 ? deltaColor(theme, 1) : tone < 0 ? theme.palette.error.main : undefined;
}

const RISK_ORDER = { Low: 0, Medium: 1, High: 2 };

// key, header, how to read the sort value, default direction, alignment, extra sx
const COLUMNS = [
  { key: "rank", label: "#", get: (s) => s.rank, dir: "asc", align: "left" },
  { key: "symbol", label: "Symbol", get: (s) => s.symbol, dir: "asc", align: "left" },
  { key: "price", label: "Price", get: (s) => s.price },
  { key: "chg5d", label: "1 wk", get: (s) => s.chg5d, sx: wide },
  { key: "chg20d", label: "1 mo", get: (s) => s.chg20d },
  { key: "rankPct", label: "Rank pctile", get: (s) => -s.rank, title: "Final rank percentile (validated rank + live tilt)" },
  { key: "edge", label: "Exp. vs avg", get: (s) => s.prediction?.edgePct, title: "Expected 1-month return relative to the average stock (walk-forward calibrated)" },
  { key: "pBeat", label: "Odds", get: (s) => s.prediction?.pBeat, title: "Odds of beating the average stock over the next month", sx: wide },
  { key: "analyst", label: "Analysts", get: (s) => (s.analyst?.recMean != null ? -s.analyst.recMean : null), title: "Analyst consensus (number of analysts)", sx: wide },
  { key: "target", label: "Target", get: (s) => targetUpside(s), title: "Upside to the analyst price target" },
  { key: "eps", label: "EPS rev.", get: (s) => s.estimates?.breadth, title: "EPS-estimate revisions in the last 30 days (up / down)", sx: wide },
  { key: "news", label: "News", get: (s) => s.news?.sentiment, title: "News-headline tone over the last week", sx: wide },
  { key: "range", label: "± Move", get: (s) => s.expectedRangePct, title: "Typical 1-month move (covers ~68% of outcomes)" },
  { key: "risk", label: "Risk", get: (s) => RISK_ORDER[s.riskTier], align: "center", dir: "asc" },
];

export default function StockTable({ stocks, showShariah = true, onSelect }) {
  const theme = useTheme();
  const [sort, setSort] = useState({ key: "rank", dir: "asc" });

  const sorted = useMemo(() => {
    const col = COLUMNS.find((c) => c.key === sort.key) || COLUMNS[0];
    const sign = sort.dir === "asc" ? 1 : -1;
    return [...stocks].sort((a, b) => {
      const x = col.get(a);
      const y = col.get(b);
      if (x == null && y == null) return a.rank - b.rank;
      if (x == null) return 1; // blanks always last
      if (y == null) return -1;
      if (x === y) return a.rank - b.rank;
      return (x < y ? -1 : 1) * sign;
    });
  }, [stocks, sort]);

  const onSort = (col) =>
    setSort((s) => (s.key === col.key ? { key: col.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: col.key, dir: col.dir || "desc" }));

  return (
    <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: { md: "75vh" } }}>
      {/* denser cells: MUI's default 16px side padding wastes width across this many columns */}
      <Table size="small" stickyHeader sx={{ "& .MuiTableCell-root": { px: 0.8 } }}>
        <TableHead>
          <TableRow>
            {COLUMNS.map((c) => (
              <TableCell
                key={c.key}
                align={c.align || "right"}
                title={c.title}
                sortDirection={sort.key === c.key ? sort.dir : false}
                sx={{ whiteSpace: "nowrap", ...c.sx }}
              >
                <TableSortLabel active={sort.key === c.key} direction={sort.key === c.key ? sort.dir : c.dir || "desc"} onClick={() => onSort(c)}>
                  {c.label}
                </TableSortLabel>
              </TableCell>
            ))}
            {showShariah && <TableCell align="center" title="Approximate Shariah screening" sx={wide}>☪</TableCell>}
            <TableCell align="right">Lean</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {sorted.map((s) => {
            const v = verdictMeta(s.verdict);
            const risk = riskMeta(s.riskTier);
            const a = analystMeta(s.analyst);
            const n = newsMeta(s.news);
            const e = estimatesMeta(s.estimates);
            const up = targetUpside(s);
            const scoreColor =
              s.verdict === "BUY" ? deltaColor(theme, 1) : s.verdict === "SELL" ? theme.palette.error.main : undefined;
            return (
              <TableRow
                key={s.symbol}
                hover
                tabIndex={0}
                onClick={() => onSelect?.(s.symbol)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter") onSelect?.(s.symbol);
                }}
                sx={{ cursor: "pointer", "&:last-child td": { border: 0 } }}
              >
                <TableCell sx={{ color: "text.secondary", ...num }}>{s.rank}</TableCell>
                <TableCell sx={{ fontWeight: 600 }} title={s.name}>{s.symbol}</TableCell>
                <TableCell align="right" sx={num}>${fmtPrice(s.price)}</TableCell>
                <TableCell align="right" sx={{ ...num, ...wide, color: deltaColor(theme, s.chg5d) }}>{fmtPct(s.chg5d)}</TableCell>
                <TableCell align="right" sx={{ ...num, color: deltaColor(theme, s.chg20d) }}>{fmtPct(s.chg20d)}</TableCell>
                <TableCell align="right" sx={{ ...num, color: scoreColor, fontWeight: 600 }}>{s.rankPct}</TableCell>
                <TableCell align="right" sx={{ ...num, color: deltaColor(theme, s.prediction?.edgePct) }}>
                  {s.prediction?.edgePct != null ? fmtPct(s.prediction.edgePct, 2) : "–"}
                </TableCell>
                <TableCell align="right" sx={{ ...num, ...wide }}>
                  {s.prediction?.pBeat != null ? s.prediction.pBeat.toFixed(0) + "%" : "–"}
                </TableCell>
                <TableCell align="right" sx={{ ...num, ...wide, color: toneColor(theme, a?.tone ?? 0) }}>
                  {a ? `${a.label} (${s.analyst.provider || s.analyst.count})` : "–"}
                </TableCell>
                <TableCell align="right" sx={{ ...num, color: deltaColor(theme, up) }}>{up != null ? fmtPct(up) : "–"}</TableCell>
                <TableCell align="right" sx={{ ...num, ...wide, color: toneColor(theme, e?.tone ?? 0) }}>{e ? e.label : "–"}</TableCell>
                <TableCell align="right" sx={{ ...num, ...wide, color: toneColor(theme, n?.tone ?? 0) }}>{n ? n.label : "–"}</TableCell>
                <TableCell align="right" sx={num}>±{s.expectedRangePct}%</TableCell>
                <TableCell align="center">
                  <Chip size="small" label={s.riskTier} color={risk.color} variant="outlined" sx={{ fontSize: "0.6rem", height: 20 }} />
                </TableCell>
                {showShariah && (
                  <TableCell align="center" sx={wide}>
                    <Box component="span" sx={{ color: deltaColor(theme, 1), fontWeight: 700 }} aria-label={s.shariah ? "Shariah-compliant (approximate)" : "Not screened"}>
                      {s.shariah ? "✓" : "–"}
                    </Box>
                  </TableCell>
                )}
                <TableCell align="right">
                  <Chip size="small" label={v.label} color={v.color} variant="outlined" sx={{ fontSize: "0.58rem", height: 20 }} />
                </TableCell>
              </TableRow>
            );
          })}
          {sorted.length === 0 && (
            <TableRow>
              <TableCell colSpan={COLUMNS.length + 2} sx={{ color: "text.secondary", py: 3, textAlign: "center" }}>
                No stocks match the filter.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
