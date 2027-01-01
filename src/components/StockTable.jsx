import { useEffect, useMemo, useRef, useState } from "react";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TableSortLabel from "@mui/material/TableSortLabel";
import ButtonBase from "@mui/material/ButtonBase";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { alpha, useTheme } from "@mui/material/styles";
import { fmtPct, fmtPrice, fmtPriceShort, riskMeta, analystMeta, newsMeta, estimatesMeta, targetUpside, runUp, fell } from "../format.js";
import { deltaColor } from "../theme.js";
import { CALLS } from "../call.js";
import { MoveMarks } from "./MoveMarks.jsx";
import NextRows, { useBatch } from "./NextRows.jsx";

const num = { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
const wide = { display: { "@": "none", "@840": "table-cell" } }; // columns dropped where the table is narrow
// the symbol stays in view while the other columns scroll sideways
const pinned = { position: "sticky", left: 0, zIndex: 1, bgcolor: "background.default" };

const byRank = (a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.symbol.localeCompare(b.symbol); // those without one last

const RISK_ORDER = { Low: 0, Medium: 1, High: 2 };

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
  { key: "rank", label: "Rank", get: (s) => s.rank, text: (s) => s.rank ?? "–", dir: "asc" },
  {
    key: "call", label: "Call", optional: true, get: (s) => CALLS[s.call]?.order, dir: "asc", align: "center", title: "What the tested routine does today: sells what no longer ranks high enough after a month, and buys the best-ranked for each free place",
    text: (s) => (CALLS[s.call]?.order != null ? CALLS[s.call].label : "–"), color: (theme, s) => theme.palette[CALLS[s.call]?.color]?.main,
  },
  {
    key: "risk", label: "Risk", get: (s) => RISK_ORDER[s.riskTier], dir: "asc", align: "center",
    text: (s) => s.riskTier ?? "–", color: (theme, s) => (s.riskTier ? theme.palette[riskMeta(s.riskTier).color].main : undefined),
  },
  { key: "price", label: "Price", get: (s) => s.price, text: (s) => "$" + fmtPrice(s.price) },
  { key: "chg5d", label: "Past wk", ...signed((s) => s.chg5d), sx: wide },
  { key: "chg20d", label: "Past mo", ...signed((s) => s.chg20d) },
  { key: "fromHigh", label: "From high", optional: true, dir: "asc", ...signed((s) => s.fromHighPct, 0), title: "Compared with the highest close of the past year" },
  { key: "edge", label: "Next mo vs avg", ...signed((s) => s.prediction?.edgePct, 2), title: "What stocks at this rank went on to earn relative to the average stock over the next month, in the test" },
  {
    key: "pBeat", label: "Odds", get: (s) => s.prediction?.pBeat, title: "Odds of beating the average stock over the next month", sx: wide,
    text: (s) => (s.prediction?.pBeat != null ? s.prediction.pBeat.toFixed(0) + "%" : "–"),
  },
  { key: "range", label: "± Move", get: (s) => s.expectedRangePct, text: (s) => (s.expectedRangePct != null ? `±${s.expectedRangePct}%` : "–"), title: "Typical 1-month move (about 2 months in 3 stay inside it)" },
  {
    key: "low", label: "80% range", get: (s) => s.prediction?.low80 / s.price || null, sx: wide, title: "Price band that held the 1-month outcome about 80% of the time in the test; sorted by how far down it reaches",
    text: (s) => (s.prediction?.low80 != null ? `${fmtPriceShort(s.prediction.low80)}–${fmtPriceShort(s.prediction.high80)}` : "–"),
  },
  {
    key: "dip", label: "Typical dip", get: (s) => s.prediction?.dipTypicalPct, dir: "asc", sx: wide, title: "How far below the purchase price such a stock traded at some point in the month, in half of all cases",
    text: (s) => (s.prediction?.dipTypicalPct != null ? s.prediction.dipTypicalPct.toFixed(0) + "%" : "–"),
  },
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

export default function StockTable({ stocks, showShariah = true, selected, onSelect, fill }) {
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
      if (x == null && y == null) return byRank(a, b);
      if (x == null) return 1; // blanks always last
      if (y == null) return -1;
      if (x === y) return byRank(a, b);
      return (x < y ? -1 : 1) * sign;
    });
  }, [stocks, sort]);

  // drawn a batch at a time: every row of a long table at once is slow to sort and to scroll on a phone
  const { shown, left, more } = useBatch(sorted.length, selected ? sorted.findIndex((s) => s.symbol === selected) : -1);

  const onSort = (col) =>
    setSort((s) => (s.key === col.key ? { key: col.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: col.key, dir: col.dir || "desc" }));

  const tint = alpha(theme.palette.primary.main, theme.palette.action.selectedOpacity); // as on the rest of a selected row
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
    <Box sx={{ containerType: "inline-size", ...(fill && { flex: 1, minHeight: 260, display: "flex", flexDirection: "column" }) }}>
    {wider && (
      <Typography sx={{ fontSize: "0.75rem", color: "text.secondary", mb: 0.6 }}>Scroll the table sideways for more columns.</Typography>
    )}
    {/* the padding keeps a focused row clear of the sticky headings */}
    <TableContainer ref={box} sx={{ maxHeight: fill ? undefined : "75vh", minHeight: fill ? 240 : undefined, borderTop: 1, borderColor: "divider", scrollPaddingTop: "48px", scrollPaddingLeft: "130px" }}>
      {/* denser cells: MUI's default 16px side padding wastes width across this many columns */}
      <Table size="small" stickyHeader sx={{ "& .MuiTableCell-root": { px: { "@": 0.8, "@840": 1.2 }, borderColor: "divider" }, "& .Mui-selected td:first-of-type": { backgroundImage: `linear-gradient(${tint}, ${tint})` }, "& thead .MuiTableCell-root": { fontSize: "0.78rem", color: "text.secondary" }, "& tbody .MuiTableCell-root": { height: 46 } }}>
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
          {(left > 0 ? sorted.slice(0, shown) : sorted).map((s) => (
            <TableRow key={s.symbol} hover selected={s.symbol === selected} onClick={() => onSelect?.(s.symbol)} sx={{ cursor: "pointer", "&:last-child td": { border: 0 } }}>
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
                        font: "inherit", fontWeight: 650, py: 0.2, borderRadius: 1,
                        "&:focus-visible": { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 2 },
                      }}
                    >
                      {s.symbol}
                    </ButtonBase>
                    {(runUp(s) || fell(s)) && (
                      <Box sx={{ display: "flex", gap: 0.6, fontSize: "0.75rem" }}>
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
          {left > 0 && (
            <TableRow>
              <TableCell colSpan={columns.length} sx={{ p: "0 !important", border: 0 }}>
                <NextRows left={left} onMore={more} sx={{ position: "sticky", left: 0, width: "auto" }} />
              </TableCell>
            </TableRow>
          )}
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
    </Box>
  );
}
