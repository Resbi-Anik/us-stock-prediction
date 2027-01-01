import { useState } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import { useTheme } from "@mui/material/styles";
import More from "./More.jsx";
import GainsChart from "./GainsChart.jsx";
import Orders from "./Orders.jsx";
import SoldForm from "./SoldForm.jsx";
import { bookCsv, mainSector, soldTotals, totals } from "../holdings.js";
import { calendarFile, eventsOf } from "../calendar.js";
import { download } from "../download.js";
import { dateLabel, fmtDollars, fmtPct, fmtPrice, fmtShares } from "../format.js";
import { deltaColor } from "../theme.js";

const small = { fontSize: "0.85rem", color: "text.secondary" };
const note = { fontSize: "0.78rem", color: "text.secondary", lineHeight: 1.4 };

/** What to do with one holding, and why, in two short lines. */
function verdict(r, rule, total, stock) {
  const rank = r.place ? `Tested rank ${r.place} of ${total}` : "Not ranked today";
  switch (r.act) {
    case "sell":
      return { head: "Routine: sell and replace", color: "warning.main", why: `${rank}: out of the top ${rule.keepTop}, and the month is up` };
    case "keep":
      return { head: "Routine: keep", why: `${rank}${r.place > rule.keepTop ? `, but ${r.lookPlace} at its last look` : ""} · look again ${dateLabel(r.reviewDay)}` };
    case "wait":
      return { head: `Nothing to do until ${dateLabel(r.reviewDay)}`, why: `${rank} · ${r.held} of ${rule.horizon} trading days held` };
    default:
      if (stock?.unranked?.left) return { head: "Your own choice", why: "No longer on the app's list, so the routine says nothing about it" };
      if (stock?.unranked) return { head: "Not ranked yet", why: `${stock.unranked.days} of the ${stock.unranked.needs} trading days a rank needs` };
      return { head: "Nothing to say", why: r.place ? rank : "Not among the stocks ranked here today" };
  }
}

/** What is held, in money, and how rough a month all of it together may have. */
function Overview({ rows, risk, sectorOf }) {
  const theme = useTheme();
  const sum = totals(rows);
  const main = mainSector(rows, sectorOf);
  const strong = { color: "text.primary" };
  return (
    <Box sx={{ ...small, maxWidth: "80ch", display: "grid", gap: 0.6, mt: 1 }}>
      {sum && (
        <div>
          Worth <Box component="b" sx={strong}>{fmtDollars(sum.value)}</Box>,{" "}
          <Box component="b" sx={{ color: deltaColor(theme, sum.gain) }}>{fmtDollars(sum.gain, true)}</Box> since bought
          {sum.average != null && <>; the same money in the average stock: {fmtDollars(sum.average, true)}</>}.
          {sum.missing > 0 && <> Without {sum.missing} whose number of shares is not entered.</>}
        </div>
      )}
      {risk && (
        <div>
          {rows.length > 1 ? "Together they" : "It"} typically move{rows.length > 1 ? "" : "s"}{" "}
          <Box component="b" sx={strong}>
            ±{risk.swingPct}%{sum && !sum.missing && ` (${fmtDollars((sum.value * risk.swingPct) / 100)})`}
          </Box>{" "}
          in a month, and one month in three more than that.
          {main && rows.length > 1 && main.pct >= 40 && <> {main.pct}% is in {main.sector}, which tends to fall together.</>}
          {risk.largest && rows.length > 1 && risk.largest.pct >= 20 && <> {risk.largest.symbol} alone is {risk.largest.pct}%.</>}
          {risk.leftOut.length > 0 && <> Without {risk.leftOut.join(", ")}, which the app has no forecast for.</>}
        </div>
      )}
    </Box>
  );
}

/** What was sold, and what it came to. */
function Sold({ sold, busy, onRemove }) {
  const theme = useTheme();
  const sum = soldTotals(sold);
  return (
    <More label={`Sold so far: ${sold.length}`} sx={{ mt: 0.8 }}>
      {sum && (
        <Typography sx={{ ...small, maxWidth: "80ch" }}>
          {sum.gain != null && (
            <>
              Together <Box component="b" sx={{ color: deltaColor(theme, sum.gain) }}>{fmtDollars(sum.gain, true)}</Box>
              {sum.missing > 0 && `, without ${sum.missing} whose number of shares is not known`}.{" "}
            </>
          )}
          {sum.judged > 0 && (
            <>
              A sale made {fmtPct(sum.retPct)} on average, the average stock {fmtPct(sum.avgPct)} over the same days. {sum.beat} of{" "}
              {sum.judged} did better than it{sum.judged < 30 && ": too few to tell skill from luck"}.
            </>
          )}
        </Typography>
      )}
      <Box sx={{ mt: 0.8, fontVariantNumeric: "tabular-nums" }}>
        {sold.map((x, i) => [x, i]).reverse().map(([x, i]) => (
          <Box key={i} sx={{ display: "flex", alignItems: "center", gap: 2, py: 0.6, borderBottom: 1, borderColor: "divider" }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Box component="b" sx={{ fontSize: "0.88rem", fontWeight: 650 }}>{x.symbol}</Box>
              <Box sx={note}>
                {dateLabel(x.day)}{x.price != null && ` at $${fmtPrice(x.price)}`} to {dateLabel(x.soldDay)} at ${fmtPrice(x.soldPrice)}
                {x.shares != null && ` · ${fmtShares(x.shares)} share${x.shares === 1 ? "" : "s"}`}
              </Box>
            </Box>
            <Box sx={{ textAlign: "right" }}>
              <Box sx={{ fontSize: "0.88rem", fontWeight: 600, color: deltaColor(theme, x.retPct) }}>
                {fmtPct(x.retPct)}{x.gain != null && ` (${fmtDollars(x.gain, true)})`}
              </Box>
              {x.avgPct != null && <Box sx={note}>average {fmtPct(x.avgPct)}</Box>}
            </Box>
            <Button size="small" color="inherit" disabled={busy} onClick={() => onRemove(i)} aria-label={`${x.symbol}, sold ${dateLabel(x.soldDay)}: remove this record`} sx={{ minWidth: 0, color: "text.secondary" }}>
              Remove
            </Button>
          </Box>
        ))}
      </Box>
    </More>
  );
}

/**
 * The stocks this person marked as bought: what each has done since, and what
 * the tested routine does with it today (plan, in holdings.js); what they add
 * up to; the trades that follow from it; and what was sold.
 *
 *   plan      the holdings with their advice, or null until the server has answered: nothing is shown then
 *   sold      what was sold, oldest first
 *   waiting   the server has just started and has no prices yet: nothing can be said about any of them
 *   risk      of the whole (risk.js on the server), or null
 *   rule      { horizon, keepTop } of the routine
 *   total     how many stocks are ranked
 *   stockOf   (symbol) -> the stock as it is ranked today, if it is
 *   orders    { picks, costBps, priceDay } for the list of trades, or null when there is no tested routine
 *   live      whether the market is trading, so that the prices shown can be had
 *   stamp     changes with the lists and the prices: the chart of the gains is read again then
 *   undo      { text, run } after a change that can be taken back
 *   buyAll    { n, day, run } while nothing is held: marks today's picks as bought
 *   onSell(holding, { day, price, shares }), onDrop(holding)  each a promise that fails with the message to show
 *   onPlaced(orders), onForget(i)  records trades; removes a sale from the record
 */
export default function Holdings({ plan, waiting, sold, risk, rule, total, filtered, stockOf, orders, asOf, live, error, busy, stamp, undo, buyAll, onOpen, onSell, onDrop, onPlaced, onForget }) {
  const [selling, setSelling] = useState(null); // the symbol whose sale is being entered
  const theme = useTheme();
  if (!plan) return null;
  const { rows } = plan;
  if (waiting && rows.length + sold.length > 0) {
    return (
      <Box component="section" sx={{ mt: 4 }}>
        <Typography variant="h2" sx={{ mb: 0.6 }}>
          What you hold
        </Typography>
        <Typography role="status" sx={{ ...small, maxWidth: "80ch" }}>
          Your list is safe{rows.length > 0 && <>: {rows.map((r) => r.symbol).join(", ")}</>}. The app has just started and is still loading
          prices. What each has done, and whether one is to be sold, appears here by itself in a few minutes.
        </Typography>
      </Box>
    );
  }
  const gains = (rows.length > 0 || sold.length > 0) && <GainsChart stamp={stamp} />;
  const results = rows
    .map((r) => stockOf(r.symbol))
    .filter((x) => x?.earningsDate && x.earningsInDays != null)
    .map((x) => ({ symbol: x.symbol, day: x.earningsDate, estimated: x.earningsEstimated, soon: x.earningsInDays <= 14 }));
  const soon = results.filter((x) => x.soon).sort((a, b) => a.day.localeCompare(b.day));
  const events = eventsOf(rows, results);
  const priced = (symbols) => symbols.map(stockOf).filter(Boolean).map(({ symbol, price }) => ({ symbol, price }));
  // to replace what is to be sold, or the picks to begin with
  const sell = rows.filter((r) => r.act === "sell").map((r) => ({ symbol: r.symbol, shares: r.sharesNow ?? null, price: stockOf(r.symbol)?.price }));
  // one replacement for each sale that can be counted: the others pay for nothing yet
  const buy = rows.length ? priced(plan.replacements.slice(0, sell.filter((x) => x.shares).length)) : orders?.picks || [];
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
          Nothing yet. Open a stock and choose <b>I bought this</b>: it is then listed here with what it has done since, the day to look
          at it again, and what the tested routine does with it then.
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
            {soon.length > 0 && <> Results due soon: {soon.map((x) => `${x.symbol} ${x.estimated ? "about " : ""}${dateLabel(x.day)}`).join(", ")}.</>}
            {events.length > 0 && (
              <Button size="small" onClick={() => download("stock-radar.ics", "text/calendar", calendarFile(events))} sx={{ ml: 0.5, verticalAlign: "baseline" }}>
                Add these days to my calendar
              </Button>
            )}
          </Typography>
          <Overview rows={rows} risk={risk} sectorOf={(symbol) => stockOf(symbol)?.sector} />
          {gains}
          <Box sx={{ mt: 1, borderTop: 1, borderColor: "divider", fontVariantNumeric: "tabular-nums" }}>
            {rows.map((r) => {
              const v = verdict(r, rule, total, stockOf(r.symbol));
              return (
                <Box
                  key={r.symbol}
                  sx={{
                    display: "grid", alignItems: "center", columnGap: 2, rowGap: 0.5, py: 1, borderBottom: 1, borderColor: "divider",
                    gridTemplateColumns: { "@": "minmax(0, 1fr) auto", "@640": "minmax(0, 1.2fr) 140px minmax(0, 1.4fr) auto" },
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
                      {r.value != null && ` · ${fmtShares(r.sharesNow)} share${r.sharesNow === 1 ? "" : "s"}, ${fmtDollars(r.value)}`}
                      {r.priceFar && (
                        <Box component="span" sx={{ color: "warning.main" }}>
                          {" "}
                          · check the price: it is far from that day&apos;s close
                        </Box>
                      )}
                    </Box>
                  </ButtonBase>
                  <Box sx={{ gridArea: "ret", textAlign: "right" }}>
                    <Box sx={{ fontSize: "0.92rem", fontWeight: 600, color: deltaColor(theme, r.retPct) }}>{fmtPct(r.retPct)}{r.gain != null && <Box component="span" sx={{ fontSize: "0.8rem" }}> {fmtDollars(r.gain, true)}</Box>}</Box>
                    <Box sx={note}>{r.retPct == null ? "no prices" : r.avgPct == null ? "since bought" : `average ${fmtPct(r.avgPct)}`}</Box>
                  </Box>
                  <Box sx={{ gridArea: "act", minWidth: 0 }}>
                    <Box sx={{ fontSize: "0.9rem", fontWeight: 650, color: v.color }}>{v.head}</Box>
                    <Box sx={note}>{v.why}</Box>
                  </Box>
                  <Button size="small" color="inherit" onClick={() => setSelling(selling === r.symbol ? null : r.symbol)} disabled={busy} aria-expanded={selling === r.symbol} aria-label={`${r.symbol}: record a sale`} sx={{ gridArea: "sold", minWidth: 0, color: "text.secondary" }}>
                    Sold
                  </Button>
                  {selling === r.symbol && (
                    <SoldForm
                      holding={r}
                      asOf={asOf}
                      live={live}
                      onSave={(sale) => onSell(r, sale).then(() => setSelling(null))}
                      onRemove={() => onDrop(r).then(() => setSelling(null))}
                      onCancel={() => setSelling(null)}
                    />
                  )}
                </Box>
              );
            })}
          </Box>
          <More label="How the returns are measured" sx={{ mt: 0.8 }}>
            <Typography sx={{ ...small, maxWidth: "80ch" }}>
              Since the day you bought, with dividends: from the price you entered, or else from that day&apos;s close. Beside it,
              what the average ranked stock did over the same days. Taxes and fees are not counted, and the rank knows nothing
              about your purchase: a stock you hold is ranked like any other. In money, the gain is that return on what you paid,
              with dividends counted as put back in. How much it all moves comes from each stock&apos;s own forecast and from how
              they moved together over the past year. Tried on random groups of stocks over seven past years, with a simpler forecast of
              each, 71% of months stayed within it.
            </Typography>
          </More>
        </>
      )}
      {orders && (rows.length === 0 ? buy.length > 0 : sell.length > 0) && (
        <Orders sell={sell} buy={buy} costBps={orders.costBps} priceDay={orders.priceDay} filtered={filtered} busy={busy} onPlaced={live ? onPlaced : null} />
      )}
      {rows.length === 0 && gains}
      {sold.length > 0 && <Sold sold={sold} busy={busy} onRemove={onForget} />}
      {(rows.length > 0 || sold.length > 0) && (
        <Button size="small" onClick={() => download("stock-radar-my-stocks.csv", "text/csv", bookCsv(rows, sold))} sx={{ ml: -0.6, mt: 0.6 }}>
          Save my list as a file
        </Button>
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
