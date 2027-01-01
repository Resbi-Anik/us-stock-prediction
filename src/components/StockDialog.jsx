import Dialog from "@mui/material/Dialog";
import DialogContent from "@mui/material/DialogContent";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import Link from "@mui/material/Link";
import Alert from "@mui/material/Alert";
import useMediaQuery from "@mui/material/useMediaQuery";
import CloseIcon from "@mui/icons-material/Close";
import { useTheme } from "@mui/material/styles";
import PriceChart from "./PriceChart.jsx";
import Grades from "./Grades.jsx";
import Follow from "./Follow.jsx";
import Tag from "./Tag.jsx";
import Call, { Reasons } from "./Call.jsx";
import {
  dateLabel, fmtPct, fmtPrice, fmtPriceShort, fmtCap, fmtMoney, riskMeta, analystMeta, estimatesMeta, newsMeta, actionLabel, summarize, eventLabel, runUp, fell, fmtGrowth, fmtWeight, tiltInputs,
} from "../format.js";
import { deltaColor } from "../theme.js";
import ToneMark from "./ToneMark.jsx";
import Hold from "./Hold.jsx";
import PriceAlert from "./PriceAlert.jsx";
import Insiders from "./Insiders.jsx";

function toneColor(theme, tone) {
  return tone > 0 ? deltaColor(theme, 1) : tone < 0 ? theme.palette.error.main : theme.palette.text.primary;
}

function Section({ title, note, children }) {
  return (
    <Box component="section" sx={{ borderTop: 1, borderColor: "divider", pt: 1.6 }}>
      <Typography component="h3" sx={{ fontSize: "0.98rem", fontWeight: 650, letterSpacing: "-0.01em" }}>
        {title}
      </Typography>
      {note && <Typography sx={{ fontSize: "0.75rem", color: "text.secondary", mb: 0.6 }}>{note}</Typography>}
      <Box sx={{ mt: 0.7 }}>{children}</Box>
    </Box>
  );
}

function Fact({ label, value, color }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: "0.75rem", color: "text.secondary" }}>{label}</Typography>
      <Typography sx={{ fontSize: "0.85rem", fontWeight: 600, color, fontVariantNumeric: "tabular-nums" }}>{value}</Typography>
    </Box>
  );
}

/** The main figures of a section, large, each with its meaning underneath. */
function Figures({ items }) {
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 3.5, rowGap: 1.4 }}>
      {items.map(({ value, label, color, title }) => (
        <Box key={label} title={title}>
          <Box sx={{ fontSize: "1.35rem", fontWeight: 650, letterSpacing: "-0.02em", lineHeight: 1.25, color, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{value}</Box>
          <Box sx={{ fontSize: "0.78rem", color: "text.secondary" }}>{label}</Box>
        </Box>
      ))}
    </Box>
  );
}
const prose = { fontSize: "0.85rem", color: "text.secondary", mt: 1 };

const grid = { display: "grid", gridTemplateColumns: { "@": "repeat(2, minmax(0, 1fr))", "@520": "repeat(4, minmax(0, 1fr))" }, gap: 1.2 };

/** A 0-100 percentile shown as a labelled bar. */
function Layer({ label, value, note, color }) {
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, 150px) 1fr 34px", alignItems: "center", gap: 1, py: 0.35 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: "0.8rem", fontWeight: 600 }}>{label}</Typography>
        {note && <Typography sx={{ fontSize: "0.75rem", color: "text.secondary" }}>{note}</Typography>}
      </Box>
      <Box sx={{ height: 6, borderRadius: 999, bgcolor: "action.hover", overflow: "hidden" }}>
        {value != null && <Box sx={{ width: `${value}%`, height: "100%", borderRadius: 999, bgcolor: color || "primary.main" }} />}
      </Box>
      <Typography sx={{ fontSize: "0.78rem", fontWeight: 700, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
        {value != null ? Math.round(value) : "–"}
      </Typography>
    </Box>
  );
}

/** Everything about one stock: over the page, or `inline` as part of it. */
export default function StockDialog({ stock, model, fresh, stalePrice, leftOut, priceDay, asOf, call, hold, follow, alert, insiders, grades, onClose, inline }) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  if (!stock) return null;
  const Frame = inline ? Box : Dialog;
  const frame = inline
    ? { component: "section", "aria-labelledby": "stock-dialog-title" }
    : { open: true, onClose, fullScreen, maxWidth: "sm", fullWidth: true, scroll: "paper", "aria-labelledby": "stock-dialog-title" };
  const risk = riskMeta(stock.riskTier);
  const a = analystMeta(stock.analyst);
  const e = estimatesMeta(stock.estimates);
  const n = newsMeta(stock.news);
  const st = stock.stats || {};
  const fl = stock.filings;
  const marketCap = st.marketCap ?? fl?.marketCap;
  const pit = stock.analystPit;
  const p = stock.prediction;
  const stack = { display: "grid", gap: 2.4, minWidth: 0 };
  const good = deltaColor(theme, 1);
  const bad = theme.palette.error.main;
  const up = runUp(stock);
  const down = fell(stock);
  const bare = stock.unranked; // no rank: { days, needs } when too new, { left: true } when off the list
  const newsRead = fresh?.coverage?.news > 0 && !fresh.loading && (stock.news || !fresh.newsFailed) && !stock.news?.searchFailed && !bare?.left;
  // company headlines cover one week, so they can only speak for a move within it
  const noNews = up?.week && newsRead && !stock.news?.total;

  return (
    <Frame {...frame}>
      <DialogContent sx={{ p: { xs: 2, sm: 3 }, containerType: "inline-size", ...(inline && { overflow: "visible" }) }}>
        {/* stays in view, so the name and the way out are always on screen */}
        <Box
          sx={{
            display: "flex", justifyContent: "space-between", gap: 1, alignItems: "flex-start",
            position: "sticky", top: { xs: -16, sm: -24 }, zIndex: 2, bgcolor: inline ? "background.default" : "background.paper", backgroundImage: "inherit",
            mx: { xs: -2, sm: -3 }, px: { xs: 2, sm: 3 }, mt: { xs: -2, sm: -3 }, pt: { xs: 2, sm: 3 }, pb: 1,
          }}
        >
          <Box sx={{ minWidth: 0 }}>
            <Typography id="stock-dialog-title" component="h2" sx={{ fontSize: "1.7rem", fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.1 }}>
              {stock.symbol}
            </Typography>
            <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>{stock.name}</Typography>
          </Box>
          <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}>
            <Box sx={{ textAlign: "right" }}>
              <Typography sx={{ fontSize: "1.5rem", fontWeight: 650, letterSpacing: "-0.02em", lineHeight: 1.2, fontVariantNumeric: "tabular-nums" }}>${fmtPrice(stock.price)}</Typography>
              <Typography sx={{ fontSize: "0.78rem", fontWeight: 600, color: deltaColor(theme, stock.chg1d) }}>{fmtPct(stock.chg1d)} day</Typography>
              {priceDay && !leftOut && !stalePrice && <Typography sx={{ fontSize: "0.75rem", color: "text.secondary" }}>{priceDay}</Typography>}
            </Box>
            <IconButton onClick={onClose} aria-label="Close" size="small" sx={{ mt: -0.5, mr: -1 }}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </Box>
        </Box>

        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.7, mt: 1 }}>
          {!bare && (!call || leftOut || call.place !== stock.rank) && <Tag>Rank {stock.rank} of {stock.rankTotal}{call && !leftOut && ", with the live adjustment"}</Tag>}
          {!bare && <Tag color={risk.color}>{risk.label}</Tag>}
          {stock.sector && <Tag>{stock.sector}</Tag>}
          {stock.fields?.map((f) => <Tag key={f}>{f}</Tag>)}
          {stock.shariah && <Tag>☪ approx. Shariah</Tag>}
          {stock.earningsDate && stock.earningsInDays != null && (
            <Tag color={stock.earningsInDays <= 14 ? "warning" : undefined}>
              Earnings {stock.earningsEstimated ? "expected ~" : ""}{stock.earningsDate}
            </Tag>
          )}
        </Box>

        {call && !leftOut && <Call stock={stock} model={model} {...call} />}

        {bare && (
          <Box component="section" aria-label="Why it has no rank" sx={{ mt: 1.6, maxWidth: "70ch" }}>
            <Box component="h3" sx={{ m: 0, fontSize: "1.3rem", fontWeight: 700, letterSpacing: "-0.02em" }}>{bare.left ? "No longer ranked" : "Not ranked yet"}</Box>
            <Box sx={{ fontSize: "0.9rem", mt: 0.3 }}>
              {bare.left
                ? `${stock.symbol} is no longer on the app's list. Its price is still kept for you, but the routine says nothing about it: to keep it or to sell it is your own choice.`
                : `${stock.symbol} has traded for ${bare.days} days, and a rank needs ${bare.needs}: about a year. Until then the app says neither Buy nor Sell. After that it gets its rank by itself.`}
            </Box>
          </Box>
        )}

        {(hold || follow || alert) && (
          <Box sx={{ mt: 1.5, display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
            {hold && <Hold key={stock.symbol} {...hold} />}
            {follow && <Follow key={`follow ${stock.symbol}`} {...follow} />}
            {alert && <PriceAlert key={`alert ${stock.symbol}`} symbol={stock.symbol} price={stock.price} {...alert} />}
          </Box>
        )}

        <Box sx={{ mt: 1.5 }}>
          <PriceChart key={stock.symbol} symbol={stock.symbol} asOf={asOf} price={leftOut || stalePrice ? null : stock.price} spark={stock.spark} />
          <Box sx={{ fontSize: "0.75rem", color: "text.secondary", mt: 0.8 }}>
            Past week <Box component="b" sx={{ color: deltaColor(theme, stock.chg5d) }}>{fmtPct(stock.chg5d)}</Box>
            {stock.rsi != null && <> · RSI {stock.rsi} {stock.rsi >= 70 ? "(risen fast)" : stock.rsi <= 30 ? "(fallen fast)" : ""}</>}
          </Box>
        </Box>

        {leftOut && (
          <Alert severity="warning" variant="outlined" sx={{ mt: 1.5, fontSize: "0.78rem" }}>
            {stock.symbol} is missing from the latest update because its prices could not be loaded. These are its last figures.
          </Alert>
        )}

        {stalePrice && (
          <Alert severity="warning" variant="outlined" sx={{ mt: 1.5, fontSize: "0.78rem" }}>
            This price could not be updated with the others and may be out of date.
          </Alert>
        )}

        {down && (
          <Alert severity="error" variant="outlined" sx={{ mt: 1.5, fontSize: "0.78rem" }}>
            <b>
              {stock.symbol} fell {down.text}.
            </b>{" "}
            {bare
              ? "Find out why before you act."
              : `Find out why before relying on this rank. The model sees only prices${stock.analystPct != null ? " and analyst ratings" : ""}, not the reason, and a fall can lift the rank by itself.`}{" "}
            Analyst targets may be older than the fall.
            {newsRead && !stock.news?.total && " No headline from the listed newsrooms explains it."}
          </Alert>
        )}

        {up && (
          <Alert severity="warning" variant="outlined" sx={{ mt: 1.5, fontSize: "0.78rem" }}>
            <b>
              {stock.symbol} is already up {up.text}.
            </b>{" "}
            You would be buying after that rise, and it can fall back.
            {!bare && " In the test, stocks that had run up did not do worse on average, so there is no separate penalty, though recent gains can lower the rank."}
            {noNews && " No headline from the listed newsrooms explains this week's rise."}
          </Alert>
        )}

        <Box sx={{ display: "grid", gridTemplateColumns: { "@": "minmax(0, 1fr)", "@820": bare ? "minmax(0, 90ch)" : "repeat(2, minmax(0, 1fr))" }, columnGap: 5, rowGap: 2.4, mt: 2.4, alignItems: "start" }}>
          {/* without a rank there is nothing to say on this side */}
          <Box sx={{ ...stack, ...(bare && { display: "none" }) }}>
            {p && (
              <Section title="The next month" note={`How stocks with this tested rank did in the ${model?.yearsTotal ? `${model.yearsTotal}-year ` : ""}walk-forward test${stock.added ? ", which was made on other stocks: this one is ranked by what was learned from them" : ""}.`}>
                <Figures
                  items={[
                    { value: p.edgePct != null ? fmtPct(p.edgePct, 2) : "–", label: "against the average stock", color: p.edgePct != null ? deltaColor(theme, p.edgePct) : undefined },
                    { value: p.pBeat != null ? p.pBeat.toFixed(0) + "%" : "–", label: "odds of beating it" },
                    { value: `${fmtPriceShort(p.low80)}–${fmtPriceShort(p.high80)}`, label: "price range, 8 months in 10" },
                  ]}
                />
                <Typography sx={prose}>
                  {model?.baseRateUp != null &&
                    `The odds are for beating the average stock, not for making a profit: ${Math.round(100 - model.baseRateUp)}% of all stock-months in the test lost money. `}
                  {summarize(stock)}
                  {stock.earningsInDays != null && stock.earningsInDays <= 31 &&
                    " Quarterly results are due within the month: in such months the price range held only about 3 times in 4."}
                </Typography>
              </Section>
            )}

            {p?.dipTypicalPct != null && (
              <Section title="After you buy: expect a dip" note="How far below the purchase price such a stock traded at some point in the month.">
                <Figures
                  items={[
                    { value: `${p.dipTypicalPct.toFixed(1)}%`, label: `to $${fmtPrice(stock.price * (1 + p.dipTypicalPct / 100))} or lower, half the time` },
                    p.dipBadPct != null && { value: `${p.dipBadPct.toFixed(1)}%`, label: `to $${fmtPrice(stock.price * (1 + p.dipBadPct / 100))} or lower, 1 month in 5` },
                  ].filter(Boolean)}
                />
                {model?.dip?.dippedPct != null && (
                  <Typography sx={prose}>
                    This is common, so plan for it: <b>{model.dip.dippedPct}%</b> of all stock-months in the test traded at least{" "}
                    {model.dip.thresholdPct}% below the entry price at some point, and <b>{model.dip.recoveredPct}%</b> of those still
                    finished the month above it.
                  </Typography>
                )}
              </Section>
            )}

            {grades && (
              <Section title={`Against its sector: ${stock.sector}`} note="A is the best fifth of the sector's companies here, E the last. For orientation: the rank does not use these grades.">
                <Grades grades={grades} />
              </Section>
            )}

            {!bare && <Section title="Why this rank">
          <Layer label="Price model" note="tested walk-forward" value={stock.modelPct} />
          {stock.analystPct != null && (
            <Layer
              label="Analyst targets + ratings"
              note={model?.compare?.adopted ? "tested walk-forward" : "shown for reference — did not improve the test"}
              value={stock.analystPct}
            />
          )}
          <Layer label="Tested rank" note="what the predictions are read from" value={stock.validatedPct} />
          <Layer
            label="Live adjustment"
            note={
              stock.externalScore == null
                ? fresh?.loading
                  ? "still loading, so no effect yet"
                  : "profit estimates are not available on this server, so no effect"
                : `${tiltInputs(fresh?.tiltInputs)} — ${fmtWeight(stock.tiltWeight)} of the rank${
                    stock.tiltKnown ? "" : "; nothing recent on this stock, so counted as average"
                  }`
            }
            value={stock.externalScore}
            color="text.disabled"
          />
          <Layer
            label="Final rank"
            value={stock.rankPct}
            color={stock.verdict === "BUY" ? good : stock.verdict === "SELL" ? bad : "text.secondary"}
          />
              <Typography sx={{ ...prose, fontSize: "0.78rem" }}>
                {`100 = strongest. The first layers compare all the stocks the app covers; the final rank is the place among the ${stock.rankTotal} shown, so it is not an average of the layers.`}
              </Typography>
              {(!call || leftOut) && <Reasons stock={stock} />}
            </Section>}
          </Box>

          <Box sx={stack}>
        {stock.news?.headlines?.length > 0 && (
          <Section
            title="Recent headlines"
            note={
              [
                n && `Tone over the last week: ${n.label} (${stock.news.pos} positive, ${stock.news.neg} negative of ${stock.news.total}).`,
                !n &&
                  (stock.news.searchFailed
                    ? "The newsroom search did not respond, so the tone could not be judged."
                    : "Too little from the listed newsrooms to judge the tone this week."),
                stock.news.sources?.length > 0 && `From ${stock.news.sources.slice(0, 5).join(", ")}.`,
              ]
                .filter(Boolean)
                .join(" ") || undefined
            }
          >
            {stock.news.headlines.map((h, i) => (
              <Box key={i} sx={{ display: "flex", gap: 0.8, alignItems: "baseline", py: 0.3 }}>
                <ToneMark tone={h.tone} />
                <Typography sx={{ fontSize: "0.8rem" }}>
                  {h.link ? (
                    <Link href={h.link} target="_blank" rel="noopener noreferrer" underline="always" color="inherit">
                      {h.title}
                    </Link>
                  ) : (
                    h.title
                  )}
                  <Box component="span" sx={{ color: "text.secondary", fontSize: "0.75rem" }}>
                    {h.named === false && <> · wider story, not counted</>}
                    {h.source && <> · {h.source}</>}
                    {h.event && <> · {eventLabel(h.event)}</>}
                    {h.published && <> · {h.published}</>}
                  </Box>
                </Typography>
              </Box>
            ))}
          </Section>
        )}

        {(a || pit || stock.analystActions?.length > 0) && (
          <Section title={stock.analystDay ? `Analysts, as of ${dateLabel(stock.analystDay)}` : "Analysts"}>
            <Box sx={grid}>
              {a && (
                <Fact
                  label={`Consensus (${stock.analyst.count} analysts)`}
                  value={a.label}
                  color={toneColor(theme, a.tone)}
                />
              )}
              {stock.analyst?.targetMeanPrice != null && (
                <Fact
                  label="Mean price target"
                  value={`$${fmtPrice(stock.analyst.targetMeanPrice)} (${fmtPct(stock.analyst.targetUpsidePct)})`}
                  color={deltaColor(theme, stock.analyst.targetUpsidePct)}
                />
              )}
              {stock.analyst?.targetLowPrice != null && stock.analyst?.targetHighPrice != null && (
                <Fact label="Target range" value={`$${fmtPrice(stock.analyst.targetLowPrice)} – $${fmtPrice(stock.analyst.targetHighPrice)}`} />
              )}
              {pit?.upsidePct != null && (
                <Fact label="Median recent target" value={pit.upsidePct >= 80 ? "+80% or more" : pit.upsidePct <= -50 ? "−50% or lower" : fmtPct(pit.upsidePct)} color={deltaColor(theme, pit.upsidePct)} />
              )}
              {pit?.targetChg90Pct != null && (
                <Fact label="Target changes, 3 mo" value={fmtPct(pit.targetChg90Pct)} color={deltaColor(theme, pit.targetChg90Pct)} />
              )}
            </Box>
            {stock.analystActions?.length > 0 && (
              <Box sx={{ mt: 1.1 }}>
                {stock.analystActions.map((x, i) => (
                  <Typography key={i} sx={{ fontSize: "0.8rem", py: 0.2 }}>
                    <Box component="span" sx={{ color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>{x.date}</Box>{" "}
                    <b>{x.firm}</b>{" "}
                    <Box component="span" sx={{ color: x.action === "up" ? good : x.action === "down" ? bad : "text.secondary" }}>
                      {actionLabel(x.action)}
                    </Box>
                    {x.grade ? ` · ${x.grade}` : ""}
                    {x.pt ? (
                      <>
                        {" · target "}
                        {x.prior && x.prior !== x.pt ? `$${x.prior} → ` : ""}
                        <Box component="b" sx={{ color: x.prior && x.prior !== x.pt ? deltaColor(theme, x.pt - x.prior) : undefined }}>${x.pt}</Box>
                      </>
                    ) : null}
                  </Typography>
                ))}
              </Box>
            )}
          </Section>
        )}

        {(stock.estimates || stock.surprise) && (
          <Section title="Earnings & estimates">
            <Box sx={grid}>
              {e && stock.estimates.up30 + stock.estimates.down30 > 0 && (
                <Fact label="EPS revisions, 30 days" value={e.label} color={toneColor(theme, e.tone)} />
              )}
              {stock.estimates?.chg30Pct != null && (
                <Fact label="EPS estimate change, 30d" value={fmtPct(stock.estimates.chg30Pct)} color={deltaColor(theme, stock.estimates.chg30Pct)} />
              )}
              {stock.estimates?.growthNextYearPct != null && (
                <Fact label="Est. EPS growth next FY" value={stock.estimates.growthNextYearPct > 300 ? fmtGrowth(stock.estimates.growthNextYearPct) : fmtPct(stock.estimates.growthNextYearPct)} color={deltaColor(theme, stock.estimates.growthNextYearPct)} />
              )}
              {stock.surprise && (
                <Fact
                  label={`Last EPS surprise (${stock.surprise.beats}/${stock.surprise.quarters} beats)`}
                  value={fmtPct(stock.surprise.lastPct)}
                  color={deltaColor(theme, stock.surprise.lastPct)}
                />
              )}
            </Box>
          </Section>
        )}

        {insiders && (
          <Section title="Insiders buying and selling" note="The company's own directors and officers, from their reports to the US regulator. Sales are common, as much of their pay is in shares. Not tested, and not used in the rank.">
            <Insiders key={stock.symbol} symbol={stock.symbol} />
          </Section>
        )}

        {fl && (
          <Section
            title="From the company's SEC filings"
            note={`Official figures for the 12 months to ${fl.periodEnd}, as filed with the US regulator. Shown for context — tested, and not used in the rank.`}
          >
            <Box sx={grid}>
              {fl.revenue != null && <Fact label="Sales, 12 months" value={fmtMoney(fl.revenue)} />}
              {fl.revenueGrowthPct != null && (
                <Fact label="Sales growth (yoy)" value={fmtGrowth(fl.revenueGrowthPct)} color={deltaColor(theme, fl.revenueGrowthPct)} />
              )}
              {fl.netIncome != null && (
                <Fact label="Profit, 12 months" value={fmtMoney(fl.netIncome)} color={fl.netIncome < 0 ? bad : undefined} />
              )}
              {fl.earningsGrowthPct != null && (
                <Fact label="Profit growth (yoy)" value={fmtGrowth(fl.earningsGrowthPct)} color={deltaColor(theme, fl.earningsGrowthPct)} />
              )}
              {fl.netMarginPct != null && <Fact label="Profit margin" value={fl.netMarginPct.toFixed(1) + "%"} />}
              {fl.roePct != null && <Fact label="Return on equity" value={Math.abs(fl.roePct) > 200 ? "not meaningful (little equity)" : fl.roePct.toFixed(1) + "%"} />}
              {fl.freeCashFlow != null && (
                <Fact label="Free cash flow" value={fmtMoney(fl.freeCashFlow)} color={fl.freeCashFlow < 0 ? bad : undefined} />
              )}
              {fl.fcfYieldPct != null && <Fact label="Cash flow / price" value={fl.fcfYieldPct.toFixed(1) + "%"} />}
              {fl.pe != null && <Fact label="Price / earnings" value={fl.pe} />}
              {fl.priceToSales != null && <Fact label="Price / sales" value={fl.priceToSales} />}
              {fl.shareChangePct != null && Math.abs(fl.shareChangePct) >= 0.1 && (
                <Fact
                  label={fl.shareChangePct < 0 ? "Shares bought back (yoy)" : "Shares issued (yoy)"}
                  value={Math.abs(fl.shareChangePct).toFixed(1) + "%"}
                />
              )}
              {fl.liabilitiesPct != null && <Fact label="Liabilities / assets" value={fl.liabilitiesPct + "%"} />}
            </Box>
            {fl.notes?.map((note) => (
              <Typography key={note} sx={{ fontSize: "0.75rem", color: "text.secondary", mt: 0.8 }}>
                Note: {note}
              </Typography>
            ))}
            {fl.recent?.length > 0 && (
              <Box sx={{ mt: 1 }}>
                {fl.recent.map((f, i) => (
                  <Typography key={i} sx={{ fontSize: "0.8rem", py: 0.2 }}>
                    <Link href={f.url} target="_blank" rel="noopener noreferrer" underline="always" color="inherit">
                      {f.label}
                      {f.about ? `: ${f.about}` : ""}
                    </Link>
                    <Box component="span" sx={{ color: "text.secondary", fontSize: "0.75rem" }}>
                      {" "}· {f.form} · {f.filed}
                    </Box>
                  </Typography>
                ))}
              </Box>
            )}
          </Section>
        )}

        {(marketCap != null || stock.fiftyTwoWeekHigh != null) && (
          <Section title="Key facts">
            <Box sx={grid}>
              {marketCap != null && <Fact label={st.marketCap != null ? "Market cap (Yahoo)" : "Market cap"} value={fmtCap(marketCap)} />}
              {st.forwardPE != null && <Fact label="Forward P/E" value={st.forwardPE} />}
              {st.trailingPE != null && fl?.pe == null && <Fact label="Trailing P/E (Yahoo)" value={st.trailingPE} />}
              {st.revenueGrowthPct != null && fl?.revenueGrowthPct == null && <Fact label="Sales growth, last quarter (Yahoo)" value={fmtPct(st.revenueGrowthPct)} color={deltaColor(theme, st.revenueGrowthPct)} />}
              {st.profitMarginPct != null && fl?.netMarginPct == null && !fl?.notes?.length && <Fact label="Profit margin (Yahoo)" value={fmtPct(st.profitMarginPct).replace("+", "")} />}
              {st.dividendYieldPct != null && <Fact label="Dividend yield" value={st.dividendYieldPct.toFixed(1) + "%"} />}
              {st.shortPctFloat != null && <Fact label="Short interest (float)" value={st.shortPctFloat.toFixed(1) + "%"} />}
              {st.beta != null && <Fact label="Beta" value={st.beta} />}
              {stock.fiftyTwoWeekLow != null && stock.fiftyTwoWeekHigh != null && (
                <Fact label="52-week range" value={`$${fmtPrice(stock.fiftyTwoWeekLow)} – $${fmtPrice(stock.fiftyTwoWeekHigh)}`} />
              )}
              {stock.fiftyTwoWeekHigh > 0 && <Fact label="Compared with 1-year high" value={fmtPct(Math.min(0, (stock.price / stock.fiftyTwoWeekHigh - 1) * 100))} />}
            </Box>
          </Section>
        )}

          </Box>
        </Box>

        {/* over the page, the warning at its top is out of sight */}
        {!inline && (
          <Typography sx={{ fontSize: "0.78rem", color: "text.secondary", mt: 2.4 }}>
            <b>Not financial advice.</b> The prediction is a statistical tendency measured across many stocks and months: any single
            stock can and will land far from it.
          </Typography>
        )}
      </DialogContent>
    </Frame>
  );
}
