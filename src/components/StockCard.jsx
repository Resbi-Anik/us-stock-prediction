import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Typography from "@mui/material/Typography";
import Chip from "@mui/material/Chip";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Stack from "@mui/material/Stack";
import Divider from "@mui/material/Divider";
import LinearProgress from "@mui/material/LinearProgress";
import { useTheme } from "@mui/material/styles";
import Sparkline from "./Sparkline.jsx";
import {
  fmtPct, fmtGrowth, fmtPrice, fmtPriceShort, verdictMeta, riskMeta, analystMeta, newsMeta, estimatesMeta, targetUpside, eventLabel, mainEvent, runUp, fell,
} from "../format.js";
import { deltaColor } from "../theme.js";

export function toneColor(theme, tone) {
  return tone > 0 ? deltaColor(theme, 1) : tone < 0 ? theme.palette.error.main : theme.palette.text.primary;
}

/** The real-world facts behind a rank: analysts, targets, estimate revisions, earnings, news. */
function FreshInfo({ stock }) {
  const theme = useTheme();
  const a = analystMeta(stock.analyst);
  const n = newsMeta(stock.news);
  const e = estimatesMeta(stock.estimates);
  const up = targetUpside(stock);
  const fl = stock.filings;
  const hasFiled = fl && (fl.revenueGrowthPct != null || fl.netMarginPct != null);
  if (!a && !n && !e && up == null && !hasFiled) return null;
  const cell = { fontSize: "0.7rem", color: "text.secondary", whiteSpace: "nowrap" };
  const b = (color) => ({ color, fontVariantNumeric: "tabular-nums" });
  return (
    <Box sx={{ display: "flex", columnGap: 1.4, rowGap: 0.3, mt: 0.9, flexWrap: "wrap" }}>
      {a && (
        <Typography sx={cell}>
          Analysts{" "}
          <Box component="b" sx={b(toneColor(theme, a.tone))}>{a.label}</Box>
          {" "}({stock.analyst.count})
        </Typography>
      )}
      {up != null && (
        <Typography sx={cell}>
          Target <Box component="b" sx={b(deltaColor(theme, up))}>{fmtPct(up)}</Box>
        </Typography>
      )}
      {e && (
        <Typography sx={cell} title="Analyst EPS-estimate revisions in the last 30 days">
          EPS revisions <Box component="b" sx={b(toneColor(theme, e.tone))}>{e.label}</Box>
        </Typography>
      )}
      {stock.surprise && (
        <Typography sx={cell} title={`EPS vs estimate, quarter ended ${stock.surprise.quarter}`}>
          Last EPS vs estimate{" "}
          <Box component="b" sx={b(deltaColor(theme, stock.surprise.lastPct))}>{fmtPct(stock.surprise.lastPct)}</Box>
        </Typography>
      )}
      {hasFiled && (
        <Typography sx={cell} title={`From SEC filings, 12 months to ${fl.periodEnd}`}>
          {fl.revenueGrowthPct != null && (
            <>
              Sales <Box component="b" sx={b(deltaColor(theme, fl.revenueGrowthPct))}>{fmtGrowth(fl.revenueGrowthPct)}</Box>
            </>
          )}
          {fl.revenueGrowthPct != null && fl.netMarginPct != null && " · "}
          {fl.netMarginPct != null && (
            <>
              margin <Box component="b" sx={b(fl.netMarginPct < 0 ? theme.palette.error.main : "text.primary")}>{fl.netMarginPct.toFixed(0)}%</Box>
            </>
          )}
        </Typography>
      )}
      {n && (
        <Typography
          sx={cell}
          title={`${stock.news.pos} positive, ${stock.news.neg} negative headlines this week${
            stock.news.sources?.length ? " — " + stock.news.sources.slice(0, 4).join(", ") : ""
          }`}
        >
          News <Box component="b" sx={b(toneColor(theme, n.tone))}>{n.label}</Box>
          {mainEvent(stock.news) && <> · {eventLabel(mainEvent(stock.news)).toLowerCase()}</>}
        </Typography>
      )}
    </Box>
  );
}

function Stat({ label, value, color }) {
  return (
    <Typography sx={{ fontSize: "0.75rem", color: "text.secondary" }}>
      {label}{" "}
      <Box component="b" sx={{ color: color || "text.primary", fontVariantNumeric: "tabular-nums" }}>
        {value}
      </Box>
    </Typography>
  );
}

/** One number of the prediction, with its plain-language label underneath. */
export function PredTile({ value, label, color, title }) {
  return (
    <Box title={title} sx={{ flex: 1, minWidth: 0, textAlign: "center", px: 0.4 }}>
      <Typography sx={{ fontSize: { xs: "0.84rem", sm: "0.92rem" }, fontWeight: 700, color, fontVariantNumeric: "tabular-nums", lineHeight: 1.35 }}>
        {value}
      </Typography>
      <Typography sx={{ fontSize: "0.6rem", color: "text.secondary", lineHeight: 1.25 }}>{label}</Typography>
    </Box>
  );
}

export function Prediction({ stock }) {
  const theme = useTheme();
  const p = stock.prediction;
  if (!p) return null;
  return (
    <Box sx={{ display: "flex", py: 0.9, borderRadius: 2, bgcolor: "action.hover" }}>
      <PredTile
        value={p.edgePct != null ? fmtPct(p.edgePct, 2) : "–"}
        label="expected vs avg stock, 1 mo"
        color={p.edgePct != null ? deltaColor(theme, p.edgePct) : undefined}
        title="What stocks at this rank went on to earn relative to the average stock over the next month, in the walk-forward test"
      />
      <Divider orientation="vertical" flexItem />
      <PredTile
        value={p.pBeat != null ? p.pBeat.toFixed(0) + "%" : "–"}
        label="odds to beat avg stock"
        title="Share of stocks at this rank that beat the average stock over the next month. The typical stock sits a bit under 50% because a few big winners pull the average up. This is not the chance of making money."
      />
      <Divider orientation="vertical" flexItem />
      <PredTile
        value={`${fmtPriceShort(p.low80)}–${fmtPriceShort(p.high80)}`}
        label="80% price range, 1 mo"
        title="Price band that contained the 1-month outcome about 80% of the time in the walk-forward test"
      />
    </Box>
  );
}

/** Sets the expectation that a dip after buying is normal, sized for this stock. */
export function DipNote({ stock, sx }) {
  const p = stock.prediction;
  if (!p || p.dipTypicalPct == null) return null;
  return (
    <Typography
      sx={{ fontSize: "0.7rem", color: "text.secondary", ...sx }}
      title="How far below the purchase price the stock traded at some point in the following month, in the walk-forward test"
    >
      Typical dip after buying{" "}
      <Box component="b" sx={{ color: "text.primary", fontVariantNumeric: "tabular-nums" }}>
        {p.dipTypicalPct.toFixed(1)}%
      </Box>{" "}
      (half go deeper)
      {p.dipBadPct != null && (
        <>
          {" "}· 1 month in 5:{" "}
          <Box component="b" sx={{ color: "text.primary", fontVariantNumeric: "tabular-nums" }}>
            {p.dipBadPct.toFixed(1)}%
          </Box>{" "}
          or worse
        </>
      )}
    </Typography>
  );
}

export function FactorChips({ factors, max = 3 }) {
  const theme = useTheme();
  if (!factors?.length) return null;
  const helps = factors.filter((f) => f.effect > 0).slice(0, Math.max(1, max - 1));
  const hurts = factors.filter((f) => f.effect < 0).slice(0, max - helps.length);
  return (
    <Stack direction="row" spacing={0.5} useFlexGap sx={{ mt: 1, flexWrap: "wrap" }}>
      {[...helps, ...hurts].map((f, i) => {
        const color = f.effect > 0 ? deltaColor(theme, 1) : theme.palette.error.main;
        return (
          <Chip
            key={i}
            size="small"
            variant="outlined"
            label={`${f.effect > 0 ? "▲" : "▼"} ${f.text}`}
            title={f.effect > 0 ? "Lifts this stock's model rank" : "Lowers this stock's model rank"}
            sx={{ fontSize: "0.62rem", height: 20, color, borderColor: "divider", "& .MuiChip-label": { letterSpacing: 0, fontWeight: 600 } }}
          />
        );
      })}
    </Stack>
  );
}

export default function StockCard({ stock, onSelect }) {
  const theme = useTheme();
  const v = verdictMeta(stock.verdict);
  const risk = riskMeta(stock.riskTier);

  const scoreColor =
    stock.verdict === "BUY"
      ? deltaColor(theme, 1)
      : stock.verdict === "SELL"
      ? theme.palette.error.main
      : theme.palette.text.secondary;

  const up = runUp(stock);
  const down = fell(stock);
  const offHigh = stock.fiftyTwoWeekHigh > 0 ? Math.min(0, (stock.price / stock.fiftyTwoWeekHigh - 1) * 100) : null;
  const open = () => onSelect?.(stock.symbol);

  return (
    <Card
      component="article"
      aria-label={stock.name}
      onClick={open}
      sx={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        cursor: "pointer",
      }}
    >
      <CardContent sx={{ flex: 1 }}>
        <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}>
          <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start", minWidth: 0 }}>
            <Box
              sx={{
                flexShrink: 0,
                width: 34,
                height: 34,
                borderRadius: "10px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "0.8rem",
                fontWeight: 800,
                color: "text.secondary",
                border: 1,
                borderColor: "divider",
              }}
              aria-label={`Rank ${stock.rank} of ${stock.rankTotal}`}
            >
              #{stock.rank}
            </Box>
            <Box sx={{ minWidth: 0 }}>
              {/* the real button; clicking anywhere on the card does the same */}
              <ButtonBase
                onClick={(e) => {
                  e.stopPropagation();
                  open();
                }}
                aria-label={`${stock.symbol}: open details`}
                sx={{ fontSize: "1.05rem", fontWeight: 700, lineHeight: 1.1, borderRadius: 1 }}
              >
                {stock.symbol}
              </ButtonBase>
              <Typography
                sx={{
                  fontSize: "0.72rem",
                  color: "text.secondary",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {stock.name}
              </Typography>
            </Box>
          </Box>
          <Box sx={{ textAlign: "right", flexShrink: 0 }}>
            <Typography sx={{ fontSize: "1.02rem", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
              ${fmtPrice(stock.price)}
            </Typography>
            <Typography sx={{ fontSize: "0.76rem", fontWeight: 600, color: deltaColor(theme, stock.chg1d) }}>
              {fmtPct(stock.chg1d)} day
            </Typography>
          </Box>
        </Box>

        <Stack direction="row" spacing={0.6} useFlexGap sx={{ mt: 1, flexWrap: "wrap" }}>
          <Chip size="small" label={v.label} color={v.color} variant={stock.verdict === "HOLD" ? "outlined" : "filled"} sx={{ fontSize: "0.66rem", height: 22 }} />
          <Chip size="small" label={risk.label} color={risk.color} variant="outlined" sx={{ fontSize: "0.66rem", height: 22 }} />
          {down && (
            <Chip
              size="small"
              label={`Fell ${down.text}`}
              color="error"
              variant="outlined"
              sx={{ fontSize: "0.66rem", height: "auto", minHeight: 22, "& .MuiChip-label": { whiteSpace: "normal", py: 0.25 } }}
              title="Find out why before relying on the rank: a fall can lift the rank by itself"
            />
          )}
          {up && (
            <Chip
              size="small"
              label={`Already up ${up.text}`}
              color="warning"
              variant="outlined"
              sx={{ fontSize: "0.66rem", height: "auto", minHeight: 22, "& .MuiChip-label": { whiteSpace: "normal", py: 0.25 } }}
              title="You would be buying after this rise, and it can fall back"
            />
          )}
          {stock.shariah && (
            <Chip size="small" label="☪" color="success" variant="outlined" sx={{ fontSize: "0.66rem", height: 22 }} title="Approx. Shariah-compliant" />
          )}
          {stock.sector && (
            <Chip size="small" label={stock.sector} variant="outlined" sx={{ fontSize: "0.62rem", height: 22, color: "text.secondary" }} />
          )}
          {stock.earningsInDays != null && stock.earningsInDays <= 14 && (
            <Chip
              size="small"
              label={stock.earningsInDays === 0 ? "Earnings today" : `Earnings ${stock.earningsEstimated ? "~" : ""}${stock.earningsInDays}d`}
              color="warning"
              variant="outlined"
              sx={{ fontSize: "0.62rem", height: 22 }}
              title={`Next earnings ${stock.earningsEstimated ? "expected around " : ""}${stock.earningsDate} — expect extra volatility`}
            />
          )}
        </Stack>

        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mt: 1.2 }}>
          <Sparkline values={stock.spark} />
          <Stack spacing={0.3}>
            <Stat label="past wk" value={fmtPct(stock.chg5d)} color={deltaColor(theme, stock.chg5d)} />
            <Stat label="past mo" value={fmtPct(stock.chg20d)} color={deltaColor(theme, stock.chg20d)} />
            {offHigh != null && <Stat label="vs 1-yr high" value={fmtPct(offHigh)} />}
          </Stack>
        </Box>

        <Divider sx={{ my: 1.1 }} />

        <Prediction stock={stock} />
        <DipNote stock={stock} sx={{ mt: 0.8, textAlign: "center" }} />

        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", mt: 1.1 }}>
          <Typography sx={{ fontSize: "0.74rem", color: "text.secondary" }}>
            {stock.externalScore != null ? "Tested rank + live adjustment" : "Tested rank"}
          </Typography>
          <Typography sx={{ fontSize: "0.78rem", fontWeight: 700, color: scoreColor }}>
            {stock.rankPct}
            <Box component="span" sx={{ fontWeight: 500, color: "text.secondary" }}>
              {" "}pctile · #{stock.rank}/{stock.rankTotal}
            </Box>
          </Typography>
        </Box>
        <LinearProgress
          variant="determinate"
          value={stock.rankPct}
          sx={{ height: 6, borderRadius: 999, mt: 0.6, "& .MuiLinearProgress-bar": { bgcolor: scoreColor } }}
          aria-label="Final rank percentile"
        />

        <FreshInfo stock={stock} />
        <FactorChips factors={stock.factors} />
      </CardContent>
    </Card>
  );
}
