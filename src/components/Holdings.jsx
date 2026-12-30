import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import { useTheme } from "@mui/material/styles";
import More from "./More.jsx";
import { dateLabel, fmtPct, fmtPrice } from "../format.js";
import { deltaColor } from "../theme.js";

const small = { fontSize: "0.85rem", color: "text.secondary" };
const note = { fontSize: "0.78rem", color: "text.secondary", lineHeight: 1.4 };

/** What to do with one holding, and why, in two short lines. */
function verdict(r, rule, total) {
  const rank = r.place ? `Tested rank ${r.place} of ${total}` : "Not ranked today";
  switch (r.act) {
    case "sell":
      return { head: "Sell and replace", color: "warning.main", why: `${rank}: out of the top ${rule.keepTop}, and the month is up` };
    case "keep":
      return { head: "Keep", why: `${rank} · look again ${dateLabel(r.reviewDay)}` };
    case "wait":
      return { head: `Hold until ${dateLabel(r.reviewDay)}`, why: `${rank} · ${r.held} of ${rule.horizon} trading days held` };
    default:
      return { head: "Nothing to say", why: r.place ? rank : "Not among the stocks ranked here today" };
  }
}

/**
 * The stocks this person marked as bought: what each has done since, and what
 * the tested routine says to do with it today (plan, in holdings.js).
 *
 *   plan     the holdings with their advice, or null until the server has answered: nothing is shown then
 *   rule     { horizon, keepTop } of the routine
 *   total    how many stocks are ranked
 *   undo     { text, run } after a change that can be taken back
 *   buyAll   { n, day, run } while nothing is held: marks today's picks as bought
 */
export default function Holdings({ plan, rule, total, filtered, error, busy, undo, buyAll, onOpen, onSold }) {
  const theme = useTheme();
  if (!plan) return null;
  const { rows } = plan;
  return (
    <Box component="section" sx={{ mt: 4 }}>
      <Typography variant="h2" sx={{ mb: 0.6 }}>
        What you hold
      </Typography>
      {error && (
        <Typography role="alert" sx={{ ...small, color: "error.main", mb: 0.6 }}>
          {error}
        </Typography>
      )}
      {rows.length === 0 && (
        <Typography sx={{ ...small, maxWidth: "80ch" }}>
          Nothing yet. Open a stock and choose <b>I bought this</b>: it is then listed here with the day to look at it again, and
          whether to keep or sell it on that day.
          {buyAll && (
            <Button size="small" onClick={buyAll.run} disabled={busy} sx={{ ml: 0.5, verticalAlign: "baseline" }}>
              I bought all {buyAll.n} picks on {dateLabel(buyAll.day)}
            </Button>
          )}
        </Typography>
      )}
      {rows.length > 0 && (
        <>
          <Typography sx={{ ...small, maxWidth: "80ch" }}>
            {plan.sell.length > 0 ? (
              <>
                <Box component="b" sx={{ color: "text.primary" }}>
                  {plan.sell.length} to sell
                </Box>
                : held a month or more and no longer in the top {rule.keepTop}
                {filtered && " of this filtered list"}.
                {plan.replacements.length > 0 && <> The best-ranked you do not hold: {plan.replacements.join(", ")}.</>}
              </>
            ) : plan.nextDay ? (
              <>
                Nothing to sell today. The next look is on{" "}
                <Box component="b" sx={{ color: "text.primary" }}>
                  {dateLabel(plan.nextDay)}
                </Box>
                .
              </>
            ) : (
              "The routine has nothing to say about these today."
            )}
          </Typography>
          <Box sx={{ mt: 1, borderTop: 1, borderColor: "divider", fontVariantNumeric: "tabular-nums" }}>
            {rows.map((r) => {
              const v = verdict(r, rule, total);
              return (
                <Box
                  key={r.symbol}
                  sx={{
                    display: "grid", alignItems: "center", columnGap: 2, rowGap: 0.5, py: 1, borderBottom: 1, borderColor: "divider",
                    gridTemplateColumns: { "@": "minmax(0, 1fr) auto", "@640": "minmax(0, 1fr) 124px minmax(0, 1.5fr) auto" },
                    gridTemplateAreas: { "@": '"name ret" "act sold"', "@640": '"name ret act sold"' },
                  }}
                >
                  <ButtonBase
                    onClick={() => onOpen(r.symbol)}
                    aria-label={`${r.symbol}: open details`}
                    sx={{ gridArea: "name", display: "block", textAlign: "left", minWidth: 0, borderRadius: "6px", "&:hover b": { textDecoration: "underline" } }}
                  >
                    <Box component="b" sx={{ display: "block", fontSize: "0.92rem", fontWeight: 650 }}>
                      {r.symbol}
                    </Box>
                    <Box sx={note}>
                      Bought {dateLabel(r.day)}
                      {r.price != null && ` at $${fmtPrice(r.price)}`}
                      {r.priceFar && (
                        <Box component="span" sx={{ color: "warning.main" }}>
                          {" "}
                          · check the price: it is far from that day&apos;s close
                        </Box>
                      )}
                    </Box>
                  </ButtonBase>
                  <Box sx={{ gridArea: "ret", textAlign: "right" }}>
                    <Box sx={{ fontSize: "0.92rem", fontWeight: 600, color: deltaColor(theme, r.retPct) }}>{fmtPct(r.retPct)}</Box>
                    <Box sx={note}>{r.retPct == null ? "no prices" : r.avgPct == null ? "since bought" : `average ${fmtPct(r.avgPct)}`}</Box>
                  </Box>
                  <Box sx={{ gridArea: "act", minWidth: 0 }}>
                    <Box sx={{ fontSize: "0.9rem", fontWeight: 650, color: v.color }}>{v.head}</Box>
                    <Box sx={note}>{v.why}</Box>
                  </Box>
                  <Button size="small" color="inherit" onClick={() => onSold(r)} disabled={busy} aria-label={`${r.symbol}: sold, remove it from this list`} sx={{ gridArea: "sold", minWidth: 0, color: "text.secondary" }}>
                    Sold
                  </Button>
                </Box>
              );
            })}
          </Box>
          <More label="How the returns are measured" sx={{ mt: 0.8 }}>
            <Typography sx={{ ...small, maxWidth: "80ch" }}>
              Since the day you bought, with dividends: from the price you entered, or else from that day&apos;s close. Beside it,
              what the average ranked stock did over the same days. Taxes and fees are not counted, and the rank knows nothing
              about your purchase: a stock you hold is ranked like any other.
            </Typography>
          </More>
        </>
      )}
      {undo && (
        <Typography role="status" sx={{ ...small, mt: 0.8 }}>
          {undo.text}
          <Button size="small" onClick={undo.run} disabled={busy} sx={{ ml: 0.5, verticalAlign: "baseline" }}>
            Undo
          </Button>
        </Typography>
      )}
    </Box>
  );
}
