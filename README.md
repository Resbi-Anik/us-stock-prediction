# 📈 Weekly Picks — US Stocks

A React + Material UI web app (responsive, installable as a home-screen PWA)
that ranks **~126 liquid US large-caps across all 11 GICS sectors** for the
next month and turns each rank into a **calibrated prediction built from real
data**:

- **expected 1-month return vs the average stock**, and the **odds of beating
  it** — read from what stocks at that rank *actually went on to do* in a
  7-year walk-forward test;
- an **80% price range** sized so it really did hold 80% of the time;
- a **risk tier**, and the **real-world facts** behind the rank: analyst
  consensus and price targets, recent broker upgrades/downgrades, EPS-estimate
  revisions, the latest earnings surprise, short interest, valuation, and
  headlines.

It auto-updates every 5 minutes (live prices while the market is open),
retrains once per trading day, has a light/dark theme, a Shariah-compliant
filter, and keeps a forward-only **live track record** of its own picks.

> ⚠️ **Not financial advice, and deliberately honest about its limits.** The
> edge is real but small: the top-ranked fifth beat the bottom fifth by roughly
> 1% a month in testing, and a top-ranked stock is only slightly more likely
> than not to beat the average. Any single stock can land far from its
> prediction. Past performance never guarantees future results.

## What the evidence says (the honest part)

Every design choice was decided by an out-of-sample test, not by taste. The
study used 10 years of daily data and a **purged, expanding walk-forward**:
each of 7 test years is ranked by a model trained only on labels that had
fully matured before that year began.

| Ranking | Rank IC | Top − bottom fifth | Years positive |
| --- | --- | --- | --- |
| Previous engine (pooled logistic, 14 raw features) | 0.005 | −0.03 %/mo | — |
| **Price model** (this version) | 0.026 (t 2.4) | +0.81 %/mo (t 2.2) | 6 of 7 |
| **Price model + analyst targets/ratings** (live rank) | 0.028 (t 2.6) | +0.94 %/mo (t 2.3) | 6 of 7 |

(Figures as measured when this version shipped; the app recomputes and
displays the current ones on every retrain.)

What that taught us:

1. **The old model's edge did not survive a proper test.** It looked fine on
   its single 12-month holdout but was ~zero across seven walk-forward years.
   Two causes: features were standardised across the whole pool (so
   market-wide moves leaked into a stock-vs-stock target), and the
   train/holdout split let 21-day labels overlap the boundary.
2. **Comparing each stock with its peers on the same day works better.** Every
   feature is now rank-normalised within the day's cross-section.
3. **Analyst data can be back-tested after all.** Yahoo exposes every *dated*
   broker rating and price-target change (≈60,000 events for this universe
   since 2012), so the app rebuilds what analysts thought on any past day.
   Upside to the median price target carries a small signal; rating-change
   counts and target-revision momentum carried none. As a blended layer it
   improved the ranking slightly, so it is used — and the app re-checks that on
   every retrain and drops it if it stops helping.
4. **Size/liquidity features were removed on purpose.** They showed the
   strongest "signal" of all (t > 3), but it is pure survivorship bias: the
   universe is today's large caps, so "was smaller in the past" trivially
   predicts "grew a lot".
5. **Absolute up/down is not predicted.** ~57% of these stocks rose in an
   average month regardless of rank; the app predicts which stocks do *better
   than others*.

### Stronger techniques that were tested and rejected

Before adding anything "more powerful", each candidate was run through the
same walk-forward test. None beat the simple model, so none is used:

| Technique | Out-of-sample result (vs rank IC 0.026 for the price model) |
| --- | --- |
| Gradient-boosted trees (depth 3–4, 100–150 trees) | IC 0.000–0.009 |
| Training on ~450 S&P 500 stocks instead of 126 | IC 0.020 |
| Ensemble of models trained on 5/10/21/63-day horizons | IC 0.025 |
| Market-regime interaction terms | IC 0.028, but t-stat fell from 2.4 to 0.9 |
| Post-earnings drift (≈40,000 dated EPS surprises + price reaction) | IC ≈ 0.00; no gain when blended |
| Penalising "already ran up" stocks (high RSI, far above 20-day average) | they did not do worse afterwards |

Two sobering side results are worth knowing. On the wider 450-stock universe
the same model still ranked positively but more weakly (IC ≈ 0.01,
top-minus-bottom ≈ 0.6 %/month), so the numbers above are an upper bound. And
weighting picks by lower risk, or capping sectors, *reduced* returns: much of
the edge comes from volatile names, which is exactly why position size
matters.

What did hold up, and was added:

- **A top-10 basket back-test.** The edge only exists across a group of
  picks. Re-forming an equal-weight top-10 basket every month out-of-sample,
  net of 0.1% costs per trade, it beat the average stock by about 1 %/month
  and did so in ~58% of months — while still losing money in about one month
  in three, with a worst month near −31%.
- **A market-risk gauge.** Where S&P 500 volatility sits within its own past
  year reliably predicts how rough the next month is (a 5%+ fall happened
  after 27% of "stressed" readings vs 13% of "calm" ones). It says little
  about direction, and the app shows both facts.

**Known limitation — survivorship.** Because the universe is today's large
companies, past losers that shrank or were delisted are missing from the
history. That flatters any backtest (especially of volatile names), so treat
the numbers above as an upper bound. The live track record exists precisely
to measure the real thing going forward.

## Run it

```bash
npm install        # first time only
npm run build      # build the React app into dist/
node server.js     # serve app + API
```

**Company financials (optional, free).** The SEC asks automated clients to
identify themselves with a contact address. Copy `.env.example` to `.env` and
put your email in it:

```bash
SEC_CONTACT_EMAIL=you@example.com
```

`.env` is git-ignored and the address is sent only to sec.gov. Without it the
app runs exactly as before, just without the filings section. On a host such
as Render, set `SEC_CONTACT_EMAIL` as an environment variable instead.

Then open **http://localhost:3000**. The first scan takes ~15–30 s (10 years of
prices and the analyst history are downloaded once, then cached); later
refreshes take a couple of seconds.

**On your phone:** same Wi-Fi network, find this computer's IP
(`ipconfig getifaddr en0` on macOS) and open `http://<that-ip>:3000`. Use
"Add to Home Screen" for an app-like experience.

**Development** (hot reload): run `node server.js` in one terminal and
`npm run dev` in another, then open the Vite URL (proxies `/api` to :3000).

**Tests:** `npm test` (Node's built-in runner, no dependencies). They cover the
numerics, the no-look-ahead guarantee of the analyst features and of the
SEC-filing figures, the headline reader, live-bar merging, and two end-to-end checks on synthetic markets: the model recovers a
planted signal out-of-sample, and reports *no* edge on pure noise.

## What's on screen

- **Header** — market state (open with live prices / pre-market / closed), the
  data date, and a countdown to the next update.
- **How much to trust this** — the walk-forward results: average next-month
  return by ranked fifth, the top-minus-bottom spread **in each test year**
  (including the losing one), the t-stat, and a plain verdict (modest / weak /
  no edge). Then how each layer is treated: volatility forecast (reliable),
  analyst layer (tested), live tilt (untested), absolute direction (not
  predicted), and the survivorship caveat.
- **In the news** — market headlines from the listed newsrooms with their
  tone, and which sectors the week's company news has been unkind or kind to
  (a sector-wide shock shows up as many companies turning negative at once).
- **Right now** — the market-risk gauge (calm / normal / stressed) with what
  the following month actually looked like after such readings, plus how many
  stocks sit in each tier.
- **Top-10 basket** — the top picks as one equally weighted basket, its sector
  mix (with a warning when most of it is one sector), and what that basket
  did in the walk-forward test: advantage over the average stock, share of
  winning and losing months, worst month and deepest fall.
- **Live track record** — the app's own daily rankings scored 21 trading days
  later from real prices, with the same days re-scored *without* the live tilt
  so you can see whether the tilt earns its place.
- **Top ranked / Bottom ranked cards** — price and day change, sparkline, the
  three prediction numbers, the final-rank percentile, the real-world facts
  (analysts, target upside, EPS revisions, last earnings surprise, news tone),
  an earnings-soon chip, and the factors lifting (▲) or lowering (▼) the rank.
- **Stock detail** (tap any card or row) — the prediction in words, how the
  rank is built layer by layer, every model factor with its share, analyst
  consensus / target range / the latest broker actions, estimate revisions,
  key facts (market cap, P/E, growth, margins, short interest, 52-week range)
  and linked headlines with their tone.
- **Full table** — all stocks, sortable by any column, with search and a
  sector filter.
- **Shariah-compliant only toggle** — filters the whole app and re-ranks within
  the filtered set. Classification lives in `universe.js` and is **approximate
  and informational — not a religious ruling**; verify with a screening service
  such as Zoya or Musaffa.

## How a rank is built

**1. Price model (validated).** 25 technical features per stock per day, all
computed on dividend-adjusted prices: 1-week to 12-month returns (including
6-1 and 12-1 "skip-month" momentum), RSI-14/RSI-2, MACD, distance from the
20/50/200-day averages, Bollinger position, distance from the 52-week high,
1-month price dispersion, 1- and 3-month volatility, market beta,
stock-specific volatility, largest recent up-day, volume surge and trend,
sector-relative momentum, and market-adjusted momentum. Each is
rank-normalised across that day's stocks. A **ridge regression** (closed form)
predicts the cross-sectional rank of the stock's **sector-relative forward
return per unit of risk**, so a volatile stock must out-earn a calm one
proportionally to rank as high.

**2. Analyst layer (validated, conditional).** From the dated broker history:
each firm's latest price target (past 180 days) vs price → median upside, and
each firm's latest rating (past year) → consensus. Old targets are restated
for later splits, and a day only ever sees events published before its open.
The model percentile and this analyst percentile are blended 80/20 **only if
the blend ranked at least as well in the same walk-forward test**.

**3. Live tilt (up to 15%).** EPS-estimate revisions over the last 30 days
(breadth and size — no free history to test) and news tone (tested, weak —
see *News* below). The weight is scaled down for a stock that has only part of
this information, and the live track record scores the ranking with and
without the tilt. (The latest earnings
surprise used to be part of this tilt; once it could be tested it showed no
predictive value here, so it is displayed but no longer moves the rank.)

### News

**Where it comes from.** First, established newsrooms: Reuters, Bloomberg, WSJ,
Financial Times, AP, CNBC, Barron's and MarketWatch. Company headlines come
from a Google News search restricted to those publishers (every item carries
its publisher; anything else is dropped). When fewer than three of those
headlines actually name the company — common for quieter names — Yahoo
Finance's ticker feed is added, labelled as such and **for reading only**: it
mixes in promotional pieces and was not part of the back-test, so it never
counts towards the tone or the rank. Market headlines come from the CNBC and WSJ Markets feeds and the
Google News business section, filtered the same way. Quote pages and
automated "stock outperforms competitors" recaps are discarded.

**How a headline is read** (`news.js`). Events first — earnings versus
expectations, guidance changes, analyst actions, regulatory and legal news,
contracts, buybacks and dividends, management exits — then price commentary
("shares slide") and general tone. Details that matter:

- In "Intel wins China orders as Nvidia falters" only the clause naming the
  company counts, so it is good news for one and bad for the other.
- A real event in an article that *mentions* the company without naming it in
  the headline (a sector-wide export rule, a tariff) counts at half weight.
- A bank quoted as an analyst ("JPMorgan upgrades X") is not news about the
  bank; a probe *ending* is good news; questions and "could/might" headlines
  are discounted.

**What it is worth — tested.** Google News can be searched by date, so the
scorer was back-tested on 60 monthly snapshots over five years (≈333,000
headlines, 7,558 stock-months), using only headlines dated *before* each
ranking day:

| Question | Result |
| --- | --- |
| Does tone match what the stock did that same week? | Yes, strongly: rank correlation 0.15 (t 6.6) |
| Does tone predict the *next* month? | Barely: 0.03 (t 1.1, not significant) |
| Does adding it to the rank help? | No real change: IC 0.036 → 0.037 |
| Did top-ranked picks under negative news do worse? | No: +1.5% vs the average stock (t 1.3) |
| Stocks that rose with *no* news | Faded: −0.5% vs average next month (t −2.0) |

In plain words: reputable news is in the price within a day. It explains why
a stock just moved far better than it predicts where it goes next. So the app
uses news mainly to **show and explain** — the "In the news" card, sector
roll-up and per-stock headlines with publisher and event type — and lets it
nudge the rank only slightly. (Caveat: Google's index of older articles is
thinner than today's feed, so the test saw fewer headlines per stock than the
live app does.)

A keyword reader will still misjudge some headlines; irony, multi-company
stories and unusual phrasing are beyond it.

### Company financials (SEC filings)

**Where they come from.** SEC EDGAR, the US regulator's own database: every
figure a listed company reports in its annual (10-K) and quarterly (10-Q)
filings, as structured data, free. It is the primary source — what data
vendors resell — and unlike Yahoo it is not blocked on cloud hosts.

**What the app shows** (`edgar.js`). For each company: sales, profit and free
cash flow over the latest twelve months, their growth, margins, return on
equity, price multiples at today's price, how many shares were bought back or
issued, and links to the latest reports and announcements.

**Built point-in-time.** Every fact carries the date it was *filed*, so the
app can rebuild what was publicly known on any past day: the first filing of
each period is the one used (later restatements are ignored), twelve-month
totals are assembled as *last full year + this year so far − the same stretch
a year earlier* (which survives odd fiscal calendars), share counts are put on
today's split basis, and a company's pre-reorganisation history is joined on.

**When the SEC's summary feed is not enough.** For some companies that feed
runs months behind the filings (in late 2026: Citigroup, NextEra, Duke,
Southern, Dominion, Prologis, Williams), and it omits figures reported per
share class (Visa, Berkshire). The app then reads the newest report's own data
file directly. If figures are ever still behind the latest report, the stock's
page says so. Companies whose download failed are retried every ten minutes.

**Restated sales, spin-offs.** When last year's sales have since been restated,
growth compares like with like, and the 12-month total uses the restated figure
(Bank of America, Occidental in 2026). If the last annual report was still on
the old basis no valid total exists, so sales, margin and price/sales stay
blank until the next one (Honeywell, S&P Global). A note says so, and also when
profit includes businesses that left.

**Results dates.** Where Yahoo's calendar is unavailable, the next results date
is estimated from last year's announcement for the same quarter and shown with
a "~". Checked against Yahoo's dates for 126 companies: usually the same day,
within a week for all but a handful.

**Why some figures are blank.** No price/earnings for a company that made a
loss; no return on equity or price/book when liabilities exceed assets; no
profit growth when last year was a loss or included a business since sold; no
free cash flow for banks and brokers (theirs follows deposits and trading) or
where investment spending is not reported in a standard form; no company value
for Charter, where partners hold a large stake outside the filed share count.

**What they are worth for the rank — tested.** Fifteen ratios were rebuilt as
they stood on each past day and run through the same 7-year walk-forward test
as the price model (rank correlation with the next month's return, measured
within sectors):

| Signal | Rank IC | t |
| --- | --- | --- |
| Value (earnings, cash flow, book, sales vs price) | −0.005 | −0.2 |
| Quality (profitability, returns on capital) | −0.011 | −0.9 |
| Growth (sales, profit) | +0.016 | +0.9 |
| Conservative (low asset growth, buybacks, low accruals) | +0.004 | +0.3 |
| Price model alone | +0.026 | +2.4 |
| Price model + all 15 ratios | +0.019 | +1.6 |

Nothing was significant at 1, 3, 6 or 12 months, and adding the ratios made
the ranking worse. That is what research would lead you to expect for 126 of
the most heavily analysed companies in a period when expensive growth stocks
kept winning — it is not proof that fundamentals never matter, and a broader
or longer sample could differ. So the financials are **shown for context and
not ranked on**: they tell you what you would be buying, not whether it will
beat the others next month.

**The prediction.** In the walk-forward test, every out-of-sample stock-day is
bucketed by rank decile; the app records what each decile went on to do
relative to the average stock, forces the curve monotone, and reads each
live stock's expected edge and odds from it. Most of the edge sits at the
extremes, which is why mid-ranked stocks show close to zero.

**Expect a dip after buying.** A stock trading below the purchase price soon
after you buy is common: in the test about 54% of all stock-months traded 3%
or more below the entry price at some point, and about 30% of those still
finished the month above it (the app shows the current figures). Each stock shows its own typical dip and the 1-in-5 bad
case, scaled to its volatility. Whether a stock had *already run up* (high
RSI, far above its 20-day average, big 1-month gain) was tested as a warning
signal and did **not** predict worse returns here, so no such penalty is
applied.

**Risk and range.** Predicted volatility is the average of 1- and 3-month
realised volatility (out-of-sample R² ≈ 0.38). Because returns are fat-tailed,
the "typical move" and the 80% price range use multipliers measured in the
test so they cover the stated share of outcomes, rather than assuming a
normal distribution.

## Data and refresh

Prices, analyst data and estimates come from free, keyless Yahoo Finance
endpoints; company financials from SEC EDGAR; news from the newsrooms listed
above.

| Data | Refresh | Used for |
| --- | --- | --- |
| 10 years of daily bars + splits | every ~12 h | training, validation |
| Last 5 bars (live price when open) | every 5 min | re-scoring today's cross-section |
| Dated analyst rating / target history | ~daily, cached on disk | validated analyst layer |
| Consensus, estimates, earnings, key stats | every 30 min | live tilt + displayed facts |
| Company and market headlines (listed newsrooms only) | every 30 min | news card, per-stock headlines, small tilt |
| SEC filings: reported financials and recent filings | daily, in the background | per-stock financials (shown, not ranked on) |

The model retrains whenever a new trading day has completed (a couple of
seconds). While the market is open the last bar is the live price; its
partial-day volume is ignored. If a refresh is slow or fails, the last good
scan is served and flagged rather than an error.

**Datacenter-IP fallback.** Some hosts (e.g. Render/AWS) get 429 from Yahoo's
crumb endpoint, which blocks consensus, estimates and the analyst history. On
such hosts the engine ranks on the price model alone (still validated), the
live tilt uses news tone only, and analyst ratings and estimates are left
blank. (Yahoo's *insights* endpoint used to offer one provider's rating
without a crumb; it no longer returns ratings.) Company financials, news and
estimated results dates still work there.

**Persistence.** The track record and analyst-history cache live in `data/`
(git-ignored), or in `DATA_DIR` if set. On hosts with an ephemeral filesystem
(Render's free plan) that directory is wiped on every restart, so the live
track record will not accumulate there, and the app says so — attach a persistent disk and point
`DATA_DIR` at it, or run the app somewhere with a real disk.

## Architecture

- `server.js` — zero-dependency Node server: orchestrates refreshes, builds the
  per-stock payload, serves `/api/screen`, `/api/health` and the built app.
- `engine.js` — the model, pure functions with no I/O: indicators, feature
  panel, point-in-time analyst features, ridge fit, walk-forward validation,
  calibration, live scoring.
- `yahoo.js` — shared Yahoo client: retries with host failover, the
  cookie+crumb session, daily-bar history.
- `sources.js` — real-world info: dated analyst history (back-testable) and the
  live snapshot (consensus, estimates, earnings, key stats).
- `edgar.js` — company financials from SEC filings, rebuilt point-in-time, and
  the results of their back-test.
- `news.js` — company and market headlines from established newsrooms, the
  event-aware headline scorer, and the results of its back-test.
- `track.js` — the forward-only live track record.
- `store.js` — tiny JSON file store for `data/`.
- `universe.js` — the universe with sector and approximate Shariah tags.
- `src/` — React app (Vite + Material UI): `App.jsx`, `components/`
  (ModelReliabilityCard, TrackRecordCard, SummaryCard, StockCard, StockDialog,
  StockTable, Sparkline), `theme.js`, `format.js`, `summary.js`.
- `test/` — unit and end-to-end tests (`npm test`).
- `public/` — PWA manifest and icons.

## Customize

- **Universe / sectors / Shariah tags:** edit `universe.js`.
- **Horizon, walk-forward folds, ridge strength, analyst blend weight:**
  constants at the top of `engine.js` (`HORIZON`, `FOLD_BARS`, `MAX_FOLDS`,
  `RIDGE_LAMBDA`, `ANALYST_BLEND`).
- **Live-tilt weight and lean size:** `LIVE_TILT` (default 0.15; set 0 to rank
  on validated layers only) and `TIER_QUANTILE` in `server.js`.
- **Refresh cadence:** `CACHE_TTL_MS` / `FULL_REFRESH_MS` in `server.js`,
  `AUTO_REFRESH_SECONDS` in `src/App.jsx`, and the TTLs in `sources.js`.
- **Port / data directory:** `PORT=8080 DATA_DIR=/var/data node server.js`.
- **SEC filings:** set `SEC_CONTACT_EMAIL` (see *Run it*); unset turns the
  layer off.
