import { Fragment } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import { alpha, useTheme } from "@mui/material/styles";
import StarIcon from "@mui/icons-material/StarRounded";
import Sparkline from "./Sparkline.jsx";
import { MoveMarks } from "./MoveMarks.jsx";
import NextRows, { useBatch } from "./NextRows.jsx";
import { fmtPct, fmtPrice, riskMeta } from "../format.js";
import { deltaColor } from "../theme.js";
import { CALLS } from "../call.js";

const GROUPS = { BUY: "Top fifth", HOLD: "Middle", SELL: "Bottom fifth", NEW: "Too new to be ranked", LEFT: "Yours, and no longer on the list" };

/**
 * The stocks as rows, the same on every screen. `ranks` adds the rank numbers, `groups` the fifths, `risk` each risk tier,
 * `held` (a Set of symbols) a mark on the ones the reader holds, `fromHigh` how far each is below its high of the past year.
 * `calls` (callsOf, in call.js) the word on the ones to buy, keep or sell.
 * A long list is drawn a batch at a time, the rest as the reader gets to it.
 */
export default function StockList({ stocks: all, selected, onSelect, ranks, groups, risk, held, calls, fromHigh }) {
  const theme = useTheme();
  const accent = theme.palette.primary.main;
  const { shown, left, more } = useBatch(all.length, selected ? all.findIndex((s) => s.symbol === selected) : -1);
  const stocks = left > 0 ? all.slice(0, shown) : all;
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { "@": "minmax(0, 1fr)", "@700": "repeat(2, minmax(0, 1fr))" }, columnGap: 4 }}>
      {stocks.map((s, i) => {
        const active = s.symbol === selected;
        const call = calls?.get(s.symbol)?.call;
        const word = call && call !== "none" ? CALLS[call] : null;
        const soon = s.earningsInDays != null && s.earningsInDays <= 14;
        return (
          <Fragment key={s.symbol}>
            {groups && s.verdict !== stocks[i - 1]?.verdict && (
              <Box component="h3" sx={{ gridColumn: "1 / -1", m: 0, px: 2, pt: 2, pb: 0.6, fontSize: "0.75rem", fontWeight: 600, color: "text.secondary" }}>
                {GROUPS[s.verdict]}
                {s.verdict === "SELL" && ", which trailed the top group in the test"}
              </Box>
            )}
            <ButtonBase
              data-row={s.symbol}
              onClick={() => onSelect(s.symbol)}
              aria-current={active ? "true" : undefined}
              aria-label={`${s.symbol}, ${s.rank ? `rank ${s.rank} of ${s.rankTotal}` : "without a rank"}${held?.has(s.symbol) ? ", held" : ""}${s.followed ? ", followed" : ""}${word ? `, ${word.label}` : ""}: open details`}
              sx={{
                display: "grid", gridTemplateColumns: `${ranks ? "24px " : ""}minmax(0, 1fr) 56px 76px`, gap: 1.2, alignItems: "center", textAlign: "left",
                px: 2, py: 1, minHeight: 56, fontVariantNumeric: "tabular-nums",
                bgcolor: active ? alpha(accent, 0.07) : undefined, boxShadow: active ? `inset 3px 0 ${accent}` : undefined,
                "&:hover": { bgcolor: active ? alpha(accent, 0.07) : "action.hover" },
                "&.Mui-focusVisible": { outlineOffset: "-2px" },
              }}
            >
              {ranks && <Box sx={{ fontSize: "0.78rem", color: "text.secondary" }}>{s.rank ?? "–"}</Box>}
              <Box sx={{ minWidth: 0 }}>
                <Box sx={{ fontSize: "0.92rem", display: "flex", flexWrap: "wrap", columnGap: 0.8, alignItems: "baseline" }}>
                  <Box component="span" sx={{ fontWeight: 650 }}>{s.symbol}</Box>
                  {word && <Box component="span" sx={{ fontSize: "0.75rem", fontWeight: 650, color: word.color ? `${word.color}.main` : "text.secondary" }}>{word.label}</Box>}
                  {held?.has(s.symbol) && <Box component="span" sx={{ fontSize: "0.75rem", fontWeight: 600, color: "primary.main" }}>held</Box>}
                  {s.followed && <StarIcon aria-hidden sx={{ fontSize: 14, alignSelf: "center", color: "primary.main" }} />}
                  {fromHigh && s.fromHighPct != null && <Box component="span" sx={{ fontSize: "0.75rem", color: "text.secondary" }}>{fmtPct(s.fromHighPct, 0)} from high</Box>}
                  <MoveMarks stock={s} sx={{ fontSize: "0.75rem", fontWeight: 600 }} />
                </Box>
                <Box sx={{ fontSize: "0.78rem", color: "text.secondary", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {soon && (
                    <Box component="span" sx={{ color: "warning.main" }}>
                      {s.earningsInDays === 0 ? "Earnings today" : `Earnings in ${s.earningsEstimated ? "~" : ""}${s.earningsInDays}d`} ·{" "}
                    </Box>
                  )}
                  {risk && <Box component="span" sx={{ color: `${riskMeta(s.riskTier).color}.main` }}>{riskMeta(s.riskTier).label} · </Box>}
                  {s.name}
                </Box>
              </Box>
              <Sparkline values={s.spark} width={56} height={24} fluid quiet />
              <Box sx={{ textAlign: "right" }}>
                <Box sx={{ fontSize: "0.9rem", fontWeight: 600 }}>${fmtPrice(s.price)}</Box>
                <Box sx={{ fontSize: "0.78rem", color: deltaColor(theme, s.chg1d) }}>{fmtPct(s.chg1d)}</Box>
              </Box>
            </ButtonBase>
          </Fragment>
        );
      })}
      <NextRows left={left} onMore={more} sx={{ gridColumn: "1 / -1" }} />
    </Box>
  );
}
