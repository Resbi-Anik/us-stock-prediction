import { useEffect, useMemo, useRef, useState } from "react";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TableSortLabel from "@mui/material/TableSortLabel";
import ButtonBase from "@mui/material/ButtonBase";
import Paper from "@mui/material/Paper";
import Chip from "@mui/material/Chip";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { fmtPct, fmtPrice, verdictMeta, riskMeta, analystMeta, newsMeta, estimatesMeta, targetUpside, runUp, fell } from "../format.js";
import { deltaColor } from "../theme.js";
import { MoveMarks } from "./BasketCard.jsx";

const num = { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
const wide = { display: { xs: "none", md: "table-cell" } }; // columns dropped on narrow screens
// the symbol stays in view while the other columns scroll sideways
const pinned = { position: "sticky", left: 0, zIndex: 1, bgcolor: "background.paper" };

const RISK_ORDER = { Low: 0, Medium: 1, High: 2 };
const GROUP_ORDER = { BUY: 0, HOLD: 1, SELL: 2 };

const signed = (get, digits) => ({
  get,
  text: (s) => fmtPct(get(s), digits),
  color: (theme, s) => (get(s) == null ? undefined : deltaColor(theme, get(s))),
});
const toned = (meta, text) => ({
  text: (s) => (meta(s) ? text(meta(s), s) : "–"),
  color: (theme, s) => {
    const tone = meta(s)?.tone ?? 0;
    return tone > 0 ? deltaColor(theme, 1) : tone < 0 ? theme.palette.error.main : undefined;
  },
});

/**
 * key, label, title; get = sort value (null sorts last); text or cell = what is
 * shown; optional = left out when no stock has a value (e.g. analyst data on a
 * host that cannot get it).
 */
const COLUMNS = [
  { key: "symbol", label: "Symbol", get: (s) => s.symbol, dir: "asc", align: "left", sx: pinned },
  { key: "rank", label: "Rank", get: (s) => s.rank, text: (s) => s.rank, dir: "asc" },
  {
    key: "group", label: "Group", sx: wide, get: (s) => GROUP_ORDER[s.verdict], dir: "asc", align: "center", title: "Top fifth, middle or bottom fifth of the ranking",
    cell: (s) => {
      const v = verdictMeta(s.verdict);
      return <Chip size="small" label={v.label} color={v.color} variant="outlined" sx={{ fontSize: "0.6rem", height: 20 }} />;
    },
  },
  {
    key: "risk", label: "Risk", get: (s) => RISK_ORDER[s.riskTier], dir: "asc", align: "center",
    cell: (s) => <Chip size="small" label={s.riskTier} color={riskMeta(s.riskTier).color} variant="outlined" sx={{ fontSize: "0.6rem", height: 20 }} />,
  },
  { key: "price", label: "Price", get: (s) => s.price, text: (s) => "$" + fmtPrice(s.price) },
  { key: "chg5d", label: "Past wk", ...signed((s) => s.chg5d), sx: wide },
  { key: "chg20d", label: "Past mo", ...signed((s) => s.chg20d) },
  { key: "edge", label: "Next mo vs avg", ...signed((s) => s.prediction?.edgePct, 2), title: "What stocks at this rank went on to earn relative to the average stock over the next month, in the test" },
  {
    key: "pBeat", label: "Odds", get: (s) => s.prediction?.pBeat, title: "Odds of beating the average stock over the next month", sx: wide,
    text: (s) => (s.prediction?.pBeat != null ? s.prediction.pBeat.toFixed(0) + "%" : "–"),
  },
  { key: "range", label: "± Move", get: (s) => s.expectedRangePct, text: (s) => `±${s.expectedRangePct}%`, title: "Typical 1-month move (about 2 months in 3 stay inside it)" },
  {
    key: "analyst", label: "Analysts", optional: true, sx: wide, title: "Analyst consensus (number of analysts)",
    get: (s) => (s.analyst?.recMean != null ? -s.analyst.recMean : null),
    ...toned((s) => analystMeta(s.analyst), (a, s) => `${a.label} (${s.analyst.count})`),
  },
  { key: "target", label: "Target", optional: true, ...signed((s) => targetUpside(s)), title: "Upside to the analyst price target" },
  {
    key: "eps", label: "EPS rev.", optional: true, get: (s) => estimatesMeta(s.estimates)?.order, sx: wide, title: "Analysts' profit-estimate changes in the last 30 days (up / down)",
    ...toned((s) => estimatesMeta(s.estimates), (e) => e.label),
  },
  {
    key: "news", label: "News", optional: true, get: (s) => s.news?.sentiment, sx: wide, title: "News-headline tone over the last week",
    ...toned((s) => newsMeta(s.news), (n) => n.label),
  },
  {
    key: "shariah", label: "☪", get: (s) => (s.shariah ? 0 : 1), dir: "asc", align: "center", sx: wide, title: "Approximate Shariah screening",
    cell: (s) => (
      <Box component="span" role="img" sx={{ fontWeight: 700 }} aria-label={s.shariah ? "Shariah-compliant (approximate)" : "Not marked compliant"}>
        {s.shariah ? "✓" : "–"}
      </Box>
    ),
  },
];

export default function StockTable({ stocks, showShariah = true, onSelect }) {
  const theme = useTheme();
  const [sort, setSort] = useState({ key: "rank", dir: "asc" });

  const columns = COLUMNS.filter(
    (c) => (showShariah || c.key !== "shariah") && (!c.optional || stocks.some((s) => c.get(s) != null))
  );

  const sorted = useMemo(() => {
    const col = COLUMNS.find((c) => c.key === sort.key) || COLUMNS[1];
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

  const box = useRef(null);
  const [wider, setWider] = useState(false); // columns hidden to the right
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const check = () => setWider(el.scrollWidth > el.clientWidth + 1);
    const watch = new ResizeObserver(check);
    watch.observe(el);
    if (el.firstElementChild) watch.observe(el.firstElementChild);
    check();
    return () => watch.disconnect();
  }, []);

  return (
    <>
    {wider && (
      <Typography sx={{ fontSize: "0.7rem", color: "text.secondary", mb: 0.6 }}>Scroll the table sideways for more columns.</Typography>
    )}
    {/* the padding keeps a focused row clear of the sticky headings */}
    <TableContainer ref={box} component={Paper} variant="outlined" sx={{ maxHeight: "75vh", scrollPaddingTop: "48px", scrollPaddingLeft: "130px" }}>
      {/* denser cells: MUI's default 16px side padding wastes width across this many columns */}
      <Table size="small" stickyHeader sx={{ "& .MuiTableCell-root": { px: 0.8 } }}>
        <TableHead>
          <TableRow>
            {columns.map((c) => (
              <TableCell
                key={c.key}
                align={c.align || "right"}
                title={c.title}
                sortDirection={sort.key === c.key ? sort.dir : false}
                sx={{ whiteSpace: "nowrap", ...c.sx, ...(c.key === "symbol" ? { zIndex: 3 } : {}) }}
              >
                <TableSortLabel active={sort.key === c.key} direction={sort.key === c.key ? sort.dir : c.dir || "desc"} onClick={() => onSort(c)}>
                  {c.label}
                </TableSortLabel>
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {sorted.map((s) => (
            <TableRow key={s.symbol} hover onClick={() => onSelect?.(s.symbol)} sx={{ cursor: "pointer", "&:last-child td": { border: 0 } }}>
              {columns.map((c) =>
                c.key === "symbol" ? (
                  <TableCell key={c.key} sx={c.sx} title={s.name}>
                    <ButtonBase
                      onClick={(e) => {
                        e.stopPropagation(); // the row opens it too
                        onSelect?.(s.symbol);
                      }}
                      aria-label={`${s.symbol}, ${s.name}: details`}
                      sx={{
                        font: "inherit", fontWeight: 600, py: 0.4, borderRadius: 1,
                        "&:focus-visible": { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 2 },
                      }}
                    >
                      {s.symbol}
                    </ButtonBase>
                    {(runUp(s) || fell(s)) && (
                      <Box sx={{ fontSize: "0.62rem", ml: -0.6, whiteSpace: "nowrap" }}>
                        <MoveMarks stock={s} />
                      </Box>
                    )}
                  </TableCell>
                ) : (
                  <TableCell key={c.key} align={c.align || "right"} sx={{ ...num, ...c.sx, color: c.color?.(theme, s) }}>
                    {c.cell ? c.cell(s) : c.text(s)}
                  </TableCell>
                )
              )}
            </TableRow>
          ))}
          {sorted.length === 0 && (
            <TableRow>
              <TableCell colSpan={columns.length} sx={{ color: "text.secondary", py: 3, textAlign: "center" }}>
                No stocks match the filter.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </TableContainer>
    </>
  );
}
