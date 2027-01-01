# 📈 Stock Radar

A React + Material UI web app (responsive, installable as a home-screen PWA)
that ranks **500 stocks across all 11 GICS sectors: the 400 largest S&P 500
companies, and 100 more that are new or much traded,**
for the next month and turns each rank into a **calibrated prediction built from real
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
The ranking is shown after **signing in**, with an email and password or with
Google (see *Sign-in*).

> ⚠️ **Not financial advice, and deliberately honest about its limits.** The
> measured edge is small and may partly be luck: the top-ranked fifth beat the
> bottom fifth by a little under 1% a month in testing (t about 1.3), and even a
> top-ranked stock has only about a 50% chance of beating the average stock (a
> typical one: about 48%). Any single stock can land far from its
> prediction. Past performance never guarantees future results.

## What the evidence says (the honest part)

Every design choice was decided by an out-of-sample test, not by taste. The
study used 10 years of daily data and a **purged, expanding walk-forward**:
each of 7 test years is ranked by a model trained only on labels that had
fully matured before that year began.

| Ranking | Rank IC | Top − bottom fifth | Years positive |
| --- | --- | --- | --- |
| Previous engine (pooled logistic, 14 raw features) | 0.005 | −0.03 %/mo | — |
| **Price model** (this version) | 0.026 (t 1.8) | +0.81 %/mo (t 1.5) | 6 of 7 |
| **Price model + analyst targets/ratings** (live rank) | 0.028 (t 1.9) | +0.94 %/mo (t 1.7) | 6 of 7 |

(Figures as measured when this version shipped, on the 126 stocks the app then
ranked; *400 and 100* has the ones for today's list. The app
recomputes and displays the current ones on every retrain. The t-values average all 21
possible start days of a monthly test; an earlier version used a single start
day, which happened to look better, at 2.2 to 2.6. A value of 2 or more is
usually taken as unlikely to be luck.)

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
| Market-regime interaction terms | IC 0.028, but t-stat fell to 0.9 (from 2.4, on the start day used then) |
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
  net of 0.1% costs per trade, it beat the average stock by 0.8–0.9 %/month
  (t 1.5–1.8) and did so in 56–58% of months, while still losing money in about
  one month in three, with a worst month of −32% and a deepest fall from a peak
  of about −34%, much like the average stock and the index.
- **A market-risk gauge.** Where S&P 500 volatility sits within its own past
  year reliably predicts how rough the next month is (a 5%+ fall happened
  after 32% of "stressed" readings vs 16% of "calm" ones). It says little
  about direction, and the app shows both facts.

**Known limitation — survivorship.** Because the universe is today's S&P 500
companies, past losers that shrank or were delisted are missing from the
history. That flatters any backtest (especially of volatile names), so treat
the numbers above as an upper bound. The next section puts a number on it. The
live track record exists precisely to measure the real thing going forward.

### A second round: harder tests, and what they changed (December 2026)

The question was whether the ranking could be made more accurate. Three
harder yardsticks were built first, because on 126 stocks and seven test years
almost any idea can look good by luck:

- **The same stocks since 2000**: 24 test years instead of 7.
- **374 other S&P 500 stocks**, which the model was never designed on.
- **The S&P 500 as it really was**: membership rebuilt day by day from the
  published list of index changes, so a stock counts only while it was in the
  index. 93 of the 210 companies dropped since mid-2016 still have a price
  history and are included; the other 117 were mostly taken over or went
  bankrupt and have none, so even this is kinder than the truth.

What the yardsticks say about the model as it stood (top-10 basket against the
average stock, a month):

| Test | Rank IC within sectors | Top 10, before costs | After costs |
| --- | --- | --- | --- |
| The app's 126 stocks, 7 years (price model alone) | 0.027 (t 1.9) | +0.92% (t 1.8) | +0.76% |
| The same stocks, 24 years | 0.016 (t 2.1) | +0.76% (t 3.1) | +0.63% |
| … of which 2003–2010 | 0.015 (t 1.1) | +0.47% (t 1.2) | |
| … of which 2011–2019 | 0.012 (t 0.9) | +0.69% (t 2.2) | |
| S&P 500 with dropped companies, 7 years | 0.011 (t 0.7) | +0.45% (t 0.8) | +0.27% |
| … ranked with the app's own weights | 0.011 (t 0.8) | +0.99% (t 1.3) | |

So the edge is real enough to show up in 22 of 25 calendar years on the app's
own stocks, and it points the same way on a universe it never saw. But once
dropped companies are counted it is a half to a third of the headline figure
and cannot be told from luck. How much survivorship flatters volatile names
can be seen directly: simply buying the ten most volatile of today's other
S&P 500 stocks "earned" +3.7% a month in the test; with the dropped companies
back in, +1.4% (t 1.2).

**Tried on the ranking, and not adopted.** Each was measured on the app's
stocks first and then on the yardsticks above:

| Idea | What happened |
| --- | --- |
| Stronger smoothing of the weights (ridge 0.01 to 1) | basket fell from +0.96% to about +0.5% |
| Letting recent years count for more (half-life 1.5 to 8 years) | +1.10% on 10 years, but worse on 24 years (rank IC 0.027 → 0.012–0.025) |
| Training on 15 to 25 years instead of 10 | the picks only leaned further towards volatile stocks; against stocks of the same risk they did no better (+0.50% → +0.3–0.4%) |
| 17 more price and volume signals (1-, 3-, 10-day and 12-month returns, the same month a year ago, share of up days, distance from the 52-week low, downside volatility, skew, worst day, price-volume link, place in the 20-day range, close above the day's low, 5-day volatility and its change) | none moved the basket by more than 0.07%; the best one failed on the other S&P 500 stocks |
| Momentum per unit of risk (6 and 12 months), the month's and the week's move that the market does not explain, the week against the sector | none carried anything alone (rank IC within ±0.01 on four data sets); together they lowered the basket (+0.92% → +0.75%) |
| Squares and products of the signals | no change, or worse (rank IC 0.031 → 0.021) |
| Ranking every signal inside its sector | basket +0.37% instead of +0.92% |
| Judging over 10, 42 or 63 days instead of 21 | weaker each way (t 1.9, 0.8, 0.0): the signal is gone after about a month |
| Averaging the score over the last 3 to 21 days | no gain; 21 days hurt |
| At most 2 or 3 picks from one sector | lower on every data set |
| Weights learned on the whole S&P 500 with dropped companies | worse on the app's stocks (+0.27%) |
| Shrinking the "expected edge" shown per stock | right on 10 years, wrong on 24: left alone |
| A target whose extremes count more (the rank cubed), since only the top ten are bought | the top ten earned more on all four data sets (+0.92% → +1.00% here), but only by being more volatile stocks (lean 0.59 → 0.67): against stocks of the same risk +0.48% → +0.44%, and the gain itself has t 0.3 |
| A target that only asks "in the best fifth or not" | the ranking fell apart (rank IC 0.027 → 0.006) |
| What the stock did in the same month of the last five years | carried nothing on any data set (rank IC 0.003) |
| Leaning towards the sectors that did best lately (1 week to 12 months) | sectors that led did not keep leading: rank IC between −0.05 and +0.03, none with t above 1.2, on 24 years and on the whole S&P 500 |
| A results announcement expected in the coming month, read from volume spikes that recur each quarter | the strongest single signal of all from 2001 to 2017 (rank IC 0.03 to 0.06, t up to 4.0), then gone: 0.005 in 2017–2019, −0.003 since 2023, and in 2020–2022 it cut the basket from +1.23% to +0.62% |

**What held on all three yardsticks, and was added:**

- **A better volatility forecast.** A fitted mix of five windows (1 week to
  1 year) plus how stressed the market is, trained and tested walk-forward
  like the ranking, now decides how a stock's volatility compares with the
  others that day. The long window gets the largest weight: after a wild month
  a stock drifts back to its usual level. The day's overall level is still the
  plain average of 1- and 3-month volatility. A forecast now misses the
  realised figure by typically 33.5% instead of 35.5% (24 years: 31.3% instead
  of 33.7%; S&P 500 with dropped companies: 33.4% instead of 35.8%), the risk
  tier is the right one 60% of the time instead of 58%, and a "Low risk" stock
  ends among the wildest third 7.3% of the time instead of 8.3%. Every price
  range, risk tier and "expect a dip" figure is built on it.

  Taking the level from the fit as well looked better still (32.2%) and was
  **rejected** by a check on what the page actually shows: with range
  multipliers set on earlier years, its "80% range" held in 75% of cases in one
  year and 91% in another. With the level left alone the ranges hold in 77% to
  84% of cases each year, as before (24 years: 74% to 87%). Letting the VIX
  move the level failed the same check: 65% to 90% of cases a year.
- **A patient basket.** A pick is kept until it leaves the top 30, instead of
  being replaced the moment it leaves the top 10. After costs: +1.06% a month
  instead of +0.96%, with 57% of the names replaced each month instead of 79%
  (24 years: +0.76% instead of +0.63%, 33% instead of 65%; S&P 500 with dropped
  companies: no difference). The page reports both.
- **Bought a day late.** The test assumed buying at the very close the ranking
  was made from, which nobody can do. Bought at the next close instead, the
  basket did +0.97% against +0.96%: nothing is lost by acting the next day.

**How to handle the basket.** Simulated day by day from the out-of-sample
scores, top 10 in equal parts, 0.1% a trade, against the average stock:

| A month, after costs | App's stocks, 7 years | Same stocks, 24 years | S&P 500 with dropped companies |
| --- | --- | --- | --- |
| Re-formed every week | +0.92% | +0.67% | +0.64% |
| Every two weeks | +0.97% | +0.77% | +0.45% |
| **Every month** | +0.91% | +0.76% | +0.31% |
| Every two months | +0.54% | +0.59% | −0.03% |
| Every three months | +0.67% | +0.47% | −0.09% |
| Every month, a pick kept while in the top 30 | +1.05% | +0.81% | +0.30% |
| … and sold once 8% below its buying price, kept as cash | +0.31% | +0.13% | −0.14% |
| … sold at −12%, cash | +0.60% | +0.39% | −0.05% |
| … sold at −20%, cash | +0.88% | +0.64% | +0.04% |
| … sold at −8%, the next best pick bought instead | +0.93% | +0.60% | +0.11% |
| … sold at −12%, next best bought | +1.03% | +0.73% | +0.15% |
| … sold 15% below its peak, next best bought | +0.87% | +0.74% | +0.21% |

How many of the picks to buy (before costs, against the average stock):

| Bought | App's stocks, 7 years | Same stocks, 24 years | Its months swing by | One month in ten is worse than |
| --- | --- | --- | --- | --- |
| The top 1 | +1.86% (t 1.3) | +1.70% (t 2.4) | ±13.1% | −11.4% |
| The top 3 | +1.43% (t 1.6) | +1.27% (t 3.0) | ±7.9% | −7.2% |
| The top 5 | +1.17% (t 1.7) | +1.12% (t 3.3) | ±6.4% | −5.8% |
| **The top 10** | +0.92% (t 1.8) | +0.76% (t 3.1) | ±4.6% | −4.2% |
| The top 20 | +0.64% (t 1.8) | +0.54% (t 3.1) | ±3.3% | −3.1% |
| The top 30 | +0.48% (t 1.7) | +0.42% (t 3.1) | ±2.6% | −2.6% |

(The swings are of the advantage over the average stock, on the app's stocks.)
Fewer picks earned more on average and swung far more; the advantage per unit
of swing is about the same from five picks to thirty, so ten stays.

So: look again about once a month (more often adds trades, not return; the
ranking is stale after two months), keep what still ranks in the top 30, and
do not sell a pick just because it fell. No stop-loss rule did better than
none on any of the three data sets, because the stocks that drop are, more
often than not, the ones that come back.

### From 126 stocks to 250 (30 December 2026)

The list grew from 126 hand-picked large companies to the 250 largest S&P 500
companies by market value (one share class each; a company listed for under
about a year cannot be ranked yet and waits). Everything above this section
was measured on the 126. **More stocks made the list longer, not the ranking
better**, as the wider tests above had warned:

| The app's own 7-year test | 126 stocks | 250 stocks |
| --- | --- | --- |
| Rank IC | 0.029 (t 2.0) | 0.012 (t 0.7) |
| Top 10 against the average stock, a month | +0.96% (t 1.8) | +0.65% (t 0.8) |
| ...kept while in the top 30 | +1.06% (t 1.9) | +0.76% (t 1.0) |
| Top 10's monthly swing | 7.5% | 10.3% |
| Deepest fall of the top 10 | −35% | −51% |
| Volatility forecast: typical miss (plain: 35.5%) | 33.5% | 33.6% |

The 124 stocks that stayed still rank as before on their own (in-sector IC
0.027, price model); the 126 added ones show no skill on their own (−0.004),
and the top 10 now leans to the most volatile of them. Leaving out the dozen
with under eight years of prices changed nothing. The risk figures (ranges,
tiers) are as good on 250 as on 126; the ranking's edge on 250 cannot be told
from luck, and the page says so. One more caution: "the largest today" selects
companies that did well, so the history flatters this list more than the old
one (its average stock made 1.8% a month against 1.5%).

**What the live app shows is another figure.** The 250 column was measured on a
computer that can get the analyst ratings, which Yahoo refuses to Render
(*Datacenter-IP fallback*). The live app therefore ranks on the price model
alone, and its page shows that ranking's own test: +1.11% a month (t 1.4), kept
while in the top 30 +1.04% (t 1.2), a monthly swing of 10.2%, a deepest fall of
−48%, and nothing left at a cost of 0.78% a trade. So on this list the ratings
did not help the top 10, although they raised the rank IC a little; with t-values
this low neither ranking can be told from the other, or from luck.

**Two lists that take no model** (30 December 2026). On the same 250 stocks,
days and costs, against the average stock a month:

| Top 10 by | Lead | t | Return per 1% of swing | Changed a month |
| --- | --- | --- | --- | --- |
| The app's ranking, with analyst ratings | +0.65% | 0.8 | 0.24% | 77% |
| The app's ranking, prices alone (the live app) | +1.11% | 1.4 | 0.28% | 82% |
| Rise over 12 months, without the latest | +2.93% | 2.7 | 0.38% | 27% |
| Forecast volatility, the wildest first | +4.26% | 3.1 | 0.38% | 23% |
| (the average stock) | | | 0.33% | |
| (S&P 500 fund) | | | 0.25% | |

This is not a reason to rank by either. The list is today's largest companies,
so whatever rose a lot, or could, is on it because it did; the companies that
rose and then fell away are missing. On the S&P 500 with its dropped companies
the wildest ten fell from +3.7% to +1.4% (*A second round*). It does mean that
on this list the app's ranking has shown no skill beyond what such a list gives
for free, and the page says so.

**Smaller positions in wilder stocks: tried, not adopted.** Each pick sized by
one over its forecast volatility instead of equal parts. The rule was set
before looking: more return per unit of swing overall and in at least five of
the seven years, and a t-value no lower. The months swung less (9.4% instead of
10.3%), but the lead fell (+0.56% instead of +0.65%) and its t-value with it
(0.79 instead of 0.82). So the picks stay in equal parts. This was tried on the
ranking with analyst ratings, not on the live app's.

**Memory.** Render's free plan stops a service above 512 MB, and 250 stocks
did not fit as the code stood: in a container with that limit, with the
12-hourly re-download forced every three minutes, it peaked at 471 MB with the
JavaScript heap at 215 of its 224 MB. Three changes brought that to 401 to
416 MB and 177 to 192 MB over three runs:

- **Training a year of days at a time** (`prepareLazy` and `pages` in
  `engine.js`). The features of every stock for all ten years were the largest
  thing the app ever held (86 MB); a page of them is a quarter of that. Each
  page carries the bars before it that its first day's windows need and the
  bars after it that its last day is judged against. On the real data the
  ranking weights come out identical and the test results the same to the last
  digit, with or without analyst data; a test holds that in place.
- **A re-download replaces each stock's history as it arrives**, so the old and
  the new history of every stock are never in memory together.
- **One string per calendar day**, shared by every stock's history, where each
  history used to keep its own copy of the same 2,500 dates.

### 400 and 100 (1 January 2027)

The list is now the 400 largest S&P 500 companies by market value and 100 stocks
from outside them: 33 that are **new** (first traded in 2023 or later, $100
million or more a day changing hands) and the 67 most traded of the others. Each
is worth $10 billion or more. The owner of the app asked for it, to have
Anthropic, SpaceX, TSMC, Shopify and the like in it, and for the 100 to be ranked
with the rest. `universe.js` has the rule and the names.

**The model learns from the 400 and is tested on the 400 alone.** What is popular
today has risen, or it would not be: a test on such a list flatters itself. This
is what the test says on each list (prices alone, as on the live app; ten years
of prices of 31 December, after costs, a month):

| The app's own 7-year test | 497 (before) | The 400 (shown) | 400 and the 100 |
| --- | --- | --- | --- |
| Rank IC | 0.004 (t 0.2) | 0.005 (t 0.3) | 0.003 (t 0.2) |
| Top 10 against the average stock | +0.82% (t 1.1) | +0.57% (t 0.7) | +1.36% (t 1.4), hindsight |
| ...kept while in the top 30 | +0.71% (t 0.9) | +0.52% (t 0.7) | +1.41% (t 1.4), hindsight |
| Top 10's monthly swing | 9.5% | 9.6% | 11.6% |
| Deepest fall of the top 10 | −50% | −50% | −58% |
| The average stock itself | +1.47% | +1.62% | +1.78% |

None of these leads can be told from luck, and the last column is no better at
ranking (its IC is the lowest). What is real in it is the risk: **with the 100
among them the picks swing more and fall deeper.** On 31 December half of the top
10 by prices alone came from the 100. The page says how many of today's picks the
test does not cover, and the page of each such stock says so too.

- **Too new to be ranked.** A rank needs 253 trading days of prices (`MIN_BARS`).
  Ten of the 100 have fewer, Anthropic (29) and SpaceX (140) among them. They are
  listed with price, chart, news and filings, and can be followed, held and waited
  for, but get no Buy, no Sell and no order. Each gets its rank by itself once it
  has the days.
- **The 97 that left** (`LEFT`) are loaded but neither ranked nor listed: whoever
  holds or follows one still sees its price, and the page says that the routine has
  nothing to say about it.
- **Risk tiers** are cut where the 400 are cut, because how well each tier's range
  held was measured on them. Most of the 100 fall in the higher-risk tier.
- **Foreign companies** (TSMC, ASML, SAP, Shell and about thirty others) report to
  the SEC in another form: their filings section stays empty rather than mix
  currencies or count an American share certificate as a whole share.
- **The live record starts again** (`RANKING_REVISION` 2): it had three days.

### From 250 stocks to 497 (31 December 2026)

The list was then the whole S&P 500: 500 companies, one share class each, less
three listed for under a year that cannot be ranked yet (`universe.js` names
them). It was done to have **information on more stocks, not a better ranking**.
On the ten years of prices of 31 December, after costs, a month:

| The app's own 7-year test | 250 stocks | 497 stocks |
| --- | --- | --- |
| *Prices alone (the live app)* | | |
| Rank IC | 0.012 (t 0.7) | 0.004 (t 0.2) |
| Top 10 against the average stock | +1.11% (t 1.4) | +0.81% (t 1.1) |
| ...kept while in the top 30 | +1.05% (t 1.2) | +0.70% (t 0.9) |
| Top 10's monthly swing | 10.2% | 9.5% |
| Deepest fall of the top 10 | −48% | −50% |
| Cost of a trade that leaves nothing | 0.78% | 0.57% |
| Volatility forecast: typical miss | 33.6% | 33.6% |
| *With analyst ratings (a computer Yahoo answers)* | | |
| Top 10 against the average stock | +0.65% (t 0.8) | +0.23% (t 0.3) |

None of these leads can be told from luck. The risk figures are as good as before.

**Memory.** As the code stood, 497 stocks took 491 MB at the peak where 250 took
391 MB, too near the 512 MB limit. Two changes brought it back, with the test
results the same to the last digit:

- **One block of memory for the features** of every page of training, used again
  and again. With a new one each, two or three waited to be cleared at once.
- **Price histories hold no spare room** (`compact` in `yahoo.js`). A list that
  grows by one day keeps room for half as many again, 23 MB over all stocks;
  and stocks with the same days now share one list of them.

Measured with the live app's memory settings and no analyst ratings (what Render
gets), over 14 full re-downloads in a row with the news loaded: a peak of 446 MB,
the JavaScript heap at 185 of its 224 MB, neither growing from one to the next.
Two limits to that: it was on a Mac, not in a container as above, and the SEC
filings were stand-ins held in memory, so their downloads are not in it.

In the browser, the stock list and the Compare table draw 50 rows at a time and
the rest as the reader scrolls to them (`NextRows.jsx`).

### One word for each stock: Buy, Hold, Sell (31 December 2026)

Rating sites put one word on every stock. Here the word is the tested routine
and nothing else (`src/call.js`), so it always agrees with *What you hold*:

- **Buy**: the best-ranked for each free place. With nothing held that is the top
  10, bought together in equal parts; with ten held, only what replaces a stock to
  sell. More buying than that was not tested.
- **Top pick**: in the top 10, but every place is taken.
- **Hold**: held and nothing to sell; or not held and ranked 11 to 30, when keeping
  such a pick did at least as well in the test. That depends on the day's test and on
  the cost of a trade the reader chose, and so does whether a held stock says Sell.
- **Sell**: held for a month or more and no longer ranked high enough. A stock that
  is not held never says Sell.
- **Not a buy**: all the others. It is not a forecast of a fall.

There is no "Avoid", because the test gives no reason for one. By place in the
ranking, prices alone, 497 stocks, before costs:

| Place that day | Next month against the average stock | Lost money |
| --- | --- | --- |
| 1 to 10 | +0.99% (t 1.3) | 44% |
| 11 to 30 | +0.57% (t 1.3) | 44% |
| 31 to the last fifth | −0.06% (t −1.2) | 44% |
| The last fifth | −0.01% (t 0.0) | 44% |

Left out on purpose: stop-loss and profit-taking prices (no such rule beat having
none, see above); a score mixing in analysts, news or grades (untested as one, and
analyst ratings made the top 10 worse); past Buy and Sell marks on the price chart
(marking the past with today's model would be hindsight). Poor analyst ratings,
bad headlines and results due within two weeks are named beside a Buy as things to
check, and do not change the word.

### Fallen stocks: which ones come back? (31 December 2026)

Looked at once a month from January 2018, 107 times: every stock then in the
S&P 500, with 86 of the 200 companies dropped since (the other 114 have no usable
prices, so the truth is worse than this). "Fallen" is against the highest close of
the past year.

| In the next 12 months | All stocks | Down 30%+ | Down 50%+ |
| --- | --- | --- | --- |
| Return against the average stock | 0 | −1.1% (t −0.3) | −2.0% (t −0.3) |
| Higher a year later | 63% | 64% | 67% |
| Back at the old high at some point | 68% | 23% | 13% |
| Fell another 20% or more at some point | 37% | 46% | 48% |
| Fell another 40% or more at some point | 10% | 18% | 21% |

So a fallen stock is not a bargain by itself. On today's S&P 500 companies alone,
the same stocks seem to beat the average by 4.5%: that is only hindsight, the ones
that did not come back being gone from the list.

Signs tried for telling the ones that recover, among stocks down 30% or more:

| Sign | What happened |
| --- | --- |
| Above the 50-day average, or that average rising | no better: −0.7% and −0.9% in the next month, −2.0% and −2.9% in 12 |
| 15% or more off the low | no better: −0.7% in a month, −2.4% in 12 |
| The calmer half of stocks | fell another 40% far less often (6% against 19%), but earned no more |
| The whole market down 10% or more as well | the only clear one: +8.8% in 12 months (t 3.2), but from a few market falls, and it says when, not which |
| Analysts' targets 30% or more above the price | nothing: 0.0% against the other fallen stocks in the next month (today's companies) |
| A profit, or growing sales | nothing usable: loss-makers did better, on 126 of today's large companies, which is hindsight again |
| Top half of the app's ranking | +0.8% in the next month against the bottom half (t 1.4; today's companies), which may be luck. It is not a sign of recovery: 71% were higher a year later and 25% back at their high, against 78% and 34% of the bottom half |

The list uses the ranking because that is what the app orders everything by, for the
next month, and says beside it that no sign tells which ones recover.

## Run it

```bash
npm install        # first time only
npm run build      # build the React app into dist/
node server.js     # serve app + API
```

**Load test (for development).** `npm run load-test` checks that the app stays
within the live host's 512 MB. It runs a copy of the server in a temporary folder
with the start command of `render.yaml`, reloads every stock several times while
readers keep asking for the ranking and for price histories, prints the peak memory and the answer times,
and fails above 470 MB. Nothing it does reaches the track record, the accounts or
the live site. `-- --rounds 10 --readers 20` makes it harder, and `-- --filings`
adds the SEC downloads. Run it after changing the list of stocks or how data is
kept. It measures this computer; the live host may differ by some tens of MB.

**Company financials (optional, free).** The SEC asks automated clients to
identify themselves with a contact address. Copy `.env.example` to `.env` and
put your email in it:

```bash
SEC_CONTACT_EMAIL=you@example.com
```

`.env` is git-ignored and the address is sent only to sec.gov. Without it the
app runs exactly as before, just without the filings section. On a host such
as Render, set `SEC_CONTACT_EMAIL` as an environment variable instead.

**Sign-in** works out of the box on your own computer (accounts are kept in the
data directory). A deployed copy needs a few settings: see *Sign-in*.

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
  analyst layer (tested), live adjustment (untested), absolute direction (not
  predicted), and the survivorship caveat.
- **In the news** — market headlines from the listed newsrooms with their
  tone, and which sectors the week's company news has been unkind or kind to
  (a sector-wide shock shows up as many companies turning negative at once).
- **Market now** — the market-risk gauge (calm / normal / stressed) with what
  the following month actually looked like after such readings.
- **Briefing** — the first page: the top picks as one equally weighted basket, its sector
  mix (with a warning when most of it is one sector), and what that basket
  did in the tests. The first figure is its lead over the average stock with the
  companies the S&P 500 later dropped counted (`STRICT_TEST` in `engine.js`:
  measured once, see *A second round*); beside it the same among today's S&P 500
  companies, which is hindsight; then the share of losing months, the worst
  month and how often one pick on its own lost money. It also says what two
  lists that take no model did on the same stocks (see *Two lists that take no
  model*). A stock that just fell 10% or more in a day or a week is
  marked ▼ in the list, the table and its details (a fall can lift the rank by
  itself, and the model cannot see the reason); one already up 10% or more is
  marked ▲. **What a trade costs you** can be set to 0.1% (as tested), 0.25%,
  0.5%, 1% or 2% of the amount: the test's figures, the live track record's
  basket, the list of trades and the advice on what to keep are then counted with that cost, and
  the page says at what cost nothing was left of the advantage. The choice
  stays in the browser.
- **What changed since you looked** — on the briefing, from the second trading day
  you open it: which stocks came into the top picks and which left, which of the
  stocks you hold or follow moved by a tenth of the ranking or more, and whose
  results are due within a week. The browser remembers the tested ranking of the
  last trading day it showed (`src/changes.js`); nothing about it is sent. Two
  rankings are compared only when they were made the same way (`RANKING_ID`) from
  nearly the same list of stocks.
- **What you hold** — the stocks you marked as bought (open a stock and choose
  *I bought this*, or mark all the picks at once), each with the day and price,
  what it has done since beside the average stock, its place in the tested
  ranking, and what the tested routine does with it: nothing until a month of
  trading days after buying, then keep it while it still ranks high enough, and
  sell and replace it when it does not. The model names no day to sell on; the
  day shown is that monthly look. A stock kept at its look is not judged again before
  the next one, also when it falls out of the top 30 in between: its place on the
  look day is read from the track record (`placeSince` in `track.js`). Kept with your account (see *Sign-in*).
  Enter the **number of shares** too and it is shown in money: what it is worth,
  the gain, and what the same money in the average stock would have made.
  *Sold* records a sale, of all or some of the shares, with what it came to;
  *Sold so far* adds those up. *Save my list as a file* gives all of it as a table
  for a spreadsheet, made in the browser. Below the total: **how rough a month** the whole
  may have, its swing in a month from each stock's volatility forecast and how
  they moved together over the past year (`risk.js`; on 84 past months of
  random baskets, with a plain volatility forecast, the actual move stayed within
  it 71% to 73% of the time), and a sector or a stock that
  is a large part of it. *Add these days to my calendar* makes a calendar file
  with the look days and the results dates; the browser tab shows how many are to
  be sold.
- **Stress test** — what a fall of the S&P 500 by 10, 20 or 30% may do to what
  you hold, in money when the numbers of shares are entered, or to the top picks,
  so it can be tried with nothing marked as bought. Below it, what the same stocks
  did in the market's real falls of 15% or more in the past ten years. The estimate
  (`guess` in `src/stress.js`) uses how each stock moved with the market over the
  past year. In the four falls of 2018 to 2025 random tens of today's stocks came
  on average to −23, −40, −22 and −24%, and it said −21, −37, −27 and −22%; eight
  in ten were within 10 points, except in 2022, when it was up to 16 too gloomy.
  Plain beta times the fall missed the wildest stocks by 12 points on average, this by 3.
  A **chart** shows the gain in dollars day by day, with what was sold, beside the
  same money put into an S&P 500 fund on the same days (`gains.js`). Its last point
  is the gain the lists show.
- **Practice** — the same routine with $10,000 that is not real (`practice.js`). The
  server sets the day and the price of every trade, the latest it has, so nobody
  can buy yesterday what rose today; no trading costs are taken off. Its lists are
  kept apart from the real ones, and alerts never read them.
- **Results** — which companies report their quarterly results on which day of the
  next six weeks, your own first. *Expected* marks a date worked out from last
  year's filings.
- **Price alerts** — on a stock's page: be told once when it falls or rises to a
  price (`price-alerts.js`). Checked at every scan, so about every half hour of the
  trading day with nobody looking: a price touched only between two scans is missed. A
  reached one is shown on the briefing, and sent
  as a notification or an email where those are on. The price asked for moves with a
  share split. All that still wait are listed on the briefing.
- **Guide** — six steps for someone new: shown once, and again from the line under
  the header.
- **What the routine would trade** — on a look day the sales and what their
  money buys, or an amount spread over the picks to begin with: in shares, in
  equal parts, with the cost you chose, for whole shares or parts of one. It can
  be saved as a file and recorded with one button. Nothing is sent to a broker.
- **Live track record** — the app's own daily rankings scored 21 trading days
  later from real prices. First the thing the page advises, measured the way the
  test measures it: the top 10 as one basket against the average stock, after
  costs, and the same basket with a pick kept while it ranks in the top 30. Then
  the same against an S&P 500 fund, and how much of that is the list of stocks
  and not the picking. Then the top fifth against the bottom fifth, with the same days re-scored *without*
  the live adjustment so you can see whether it earns its place. It says how
  many separate months the record covers: a ranking is saved every day, but days
  less than a month apart overlap and are not more evidence. Each day keeps the last
  ranking made while the market was open. One first seen after the close is
  scored from the next day's close, the first price anyone could have paid.
  Each day also says how it was ranked. Only the days ranked as stocks are
  ranked now, from nearly the same list of stocks (nine in ten shared), are
  scored: change the list or the ranking and the record starts again, with the
  other days counted as left out. *See every past Buy and Sell* lists each call a
  reader who held nothing was shown, with its day, price and result, good or bad
  (`past-calls.js`): bought on entering the top 10, looked at after 21 trading days,
  sold if it then left the places kept that day. The ranking is named by its features and
  settings (`RANKING_ID` in `engine.js`); raise `RANKING_REVISION` there by
  hand after a change those do not show.
- **Stock list** — the top picks, or all stocks by rank in fifths (strongest or
  weakest first), drawn 50 rows at a time as you scroll. Each row has the price and day change, a sparkline, results
  due within two weeks, and a mark when the stock just fell or has already
  risen 10% or more. It stays beside the page on wide screens. One search
  and one field filter narrow the list or the table, whichever is on screen.
- **Fields** — what a company does, in plain words: Gold, Banks, Chips, Oil & gas
  and so on, listed under the 11 sectors. Pick one from the filter, or type it in the
  search. Stocks keep their rank among all. Fields are only for finding stocks:
  the ranking is made within sectors and never reads them. Gold has two, Newmont
  and Freeport-McMoRan (mainly copper): other large gold miners are not in the
  S&P 500, and a gold fund has no company results to rank.
- **Following** — the first choice in the same filter: the stocks you chose
  *Follow* on, without having bought them. Up to 100, kept with your account.
- **Fallen a lot, may recover** — a choice at the top of the same filter: stocks
  30% or more below their highest close of the past year (dividends and splits
  counted) that are in the top half of the ranking, best rank first, each with its
  distance from the high. Searching for "fallen" or "comeback" finds them too. The
  page says how such stocks went on; see *Fallen stocks*.
- **Stock detail** (tap any row) — a price chart from 1 month to 10 years, with what
  the S&P 500 fund did over the same days (prices alone, without dividends; point
  at a day, or use the arrow keys, to read it), the prediction in words, how the
  rank is built layer by layer, the largest model factors with their share, analyst
  consensus / target range / the latest broker actions, estimate revisions,
  key facts (market cap, P/E, growth, margins, short interest, 52-week range)
  and linked headlines with their tone. **Grades** from A to E for value, growth,
  profitability and momentum place the company in its own sector (A is the best
  fifth of it, `src/grades.js`). They are for orientation: the rank does not use
  them, and the company ratios they are made of did not improve it when tested
  (see *Company financials*). **Insiders buying and selling** reads, when asked, the
  company's Form 4 reports of the past 90 days from the SEC (`insiders.js`): only
  purchases and sales in the open market, with sales planned earlier marked. It was
  not tested and is not used in the rank; it needs `SEC_CONTACT_EMAIL`.
- **Compare** — every stock with all its figures in a table, sortable by any
  column, with the same search and field filter.
- **Shariah-compliant only toggle** — filters the whole app and re-ranks within
  the filtered set. A stock is marked compliant when the Shariah fund SPUS, which
  picks from the S&P 500 by S&P's Shariah screen, held it on 31 December 2026. The 100 added stocks are
  not screened by it and never marked. The fund also leaves out some whole industries, and other screens
  disagree on some names, so an unmarked stock is not proven forbidden. The marks
  live in `universe.js` and do not update by themselves. They are **approximate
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

**3. Live adjustment (up to 15%).** EPS-estimate revisions over the last 30
days (breadth and size — no free history to test). The weight is the same for
every stock, and one without recent revisions counts as average, so a failed
request never lifts a stock past its peers. The live track record scores the
ranking with and without it. Where estimates are unavailable (see
*Datacenter-IP fallback*) there is no adjustment, and the tested ranking is
shown unchanged. The latest earnings surprise and news tone used to be part of
this; once properly tested neither predicted the next month, so both are
displayed but no longer move the rank. The top-10 basket always uses the tested
ranking, without the adjustment.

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
automated "stock outperforms competitors" recaps are discarded, and so are paid
company announcements.

**How a headline is read** (`news.js`). Events first — earnings versus
expectations, guidance changes, analyst actions, regulatory and legal news,
contracts, buybacks and dividends, management exits — then price commentary
("shares slide") and general tone. Details that matter:

- In "Intel wins China orders as Nvidia falters" only the clause naming the
  company counts, so it is good news for one and bad for the other.
- Only headlines that *name* the company count. Stories that merely mention it
  said little about its share price, so they are listed (as "wider story")
  only when there is little else, and never scored.
- Names that are also ordinary words are checked: a travel visa is not Visa,
  the rainforest is not Amazon, and "ups" in lower case is not UPS.
- A bank giving its opinion ("JPMorgan upgrades X", "Citi sees...") is not news
  about the bank; winning a lawsuit or a probe *ending* is good news; "to buy"
  is a deal unless someone is rating the stock; questions and "could/might"
  headlines are discounted.

**What it is worth — tested.** Google News can be searched by date, so the
reader was back-tested on monthly snapshots over five years. Google ignored the
date range for many searches, so of 333,000 headlines collected only the 88,000
dated within the seven days *before* each ranking day are used (about
12,700 of them name the company). 54 months had at least 15 companies with a
tone, 1,387 company-months in all:

| Question | Result |
| --- | --- |
| Does tone match what the stock did that same week? | Yes: rank correlation 0.21 (t 7.9), or 0.13 (t 4.4) without headlines that only report the price move |
| Does tone predict the *next* month? | No: −0.02 (t −0.8) |
| Does adding it to the rank help? | No: IC 0.054 with or without it (37 months) |
| Did top-ranked picks under negative news do worse? | No: +0.9% vs the average stock (t 0.8) |

(Figures published earlier, 0.15 and 0.03, counted headlines more loosely. So
did a claim that stocks rising *without* news faded afterwards; it did not hold
up, t −1.0, and has been withdrawn.)

In plain words: reputable news is in the price within a day. It explains why a
stock just moved, not where it goes next. So the app uses news to **show and
explain**: the "In the news" card, the sector roll-up and per-stock headlines
with publisher and event type. It does not move the rank. (Caveat: Google's
index of older articles is thinner than today's feed, so the test saw fewer
headlines per stock than the live app does.)

A keyword reader still misjudges some headlines; irony, multi-company stories
and unusual phrasing are beyond it. On 300
headlines it had not been tuned on it read about 8 in 10 correctly, and where it
named the kind of event, about 7 in 10 of those labels were right.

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
where investment spending is not reported in a standard form, or after a
spin-off that makes its yearly figures inconsistent; no multiples
of company value for Charter, where partners hold a large stake outside the filed share count.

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
| Price model alone | +0.026 | +2.4 * |
| Price model + all 15 ratios | +0.019 | +1.6 * |

(\* measured from a single start day per month; averaged over all start days the
price model alone is 1.8.)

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
after you buy is common: in the test about 64% of all stock-months traded 3%
or more below the entry price at some point (counting intraday lows), and about
37% of those still
finished the month above it (the app shows the current figures). Each stock shows its own typical dip and the 1-in-5 bad
case, scaled to its volatility. Whether a stock had *already run up* (high
RSI, far above its 20-day average, big 1-month gain) was tested as a warning
signal and did **not** predict worse returns here, so no such penalty is
applied.

**Risk and range.** Predicted volatility starts from the average of 1- and
3-month realised volatility, which sets the day's overall level. How one stock
compares with the others comes from a fitted mix of its volatility over
1 week, 1, 3 and 6 months and 1 year, plus how stressed the market is
(`predictVols` in `engine.js`; out-of-sample R² ≈ 0.38, typically 33.5% off the
realised figure, against 35.5% for the plain average alone, which is also the
fallback when history is short). Because returns are fat-tailed,
the "typical move" and the 80% price range use multipliers measured in the
test so they cover the stated share of outcomes, separately for low, medium and
high-risk stocks, rather than assuming a normal distribution.

## Data and refresh

Prices, analyst data and estimates come from free, keyless Yahoo Finance
endpoints; company financials from SEC EDGAR; news from the newsrooms listed
above.

| Data | Refresh | Used for |
| --- | --- | --- |
| 10 years of daily bars + splits | every ~12 h | training, validation |
| Last 5 bars (live price when open) | every 5 min | re-scoring today's cross-section |
| Dated analyst rating / target history | ~daily, cached on disk | validated analyst layer |
| Consensus, estimates, earnings, key stats | every 30 min | live adjustment + displayed facts |
| Company and market headlines (listed newsrooms only) | every 30 min | news card, per-stock headlines (shown, not ranked on) |
| SEC filings: reported financials and recent filings | daily, in the background | per-stock financials (shown, not ranked on) |

The model retrains whenever a new trading day has completed (a couple of
seconds). While the market is open the last bar is the live price; its
partial-day volume is ignored. If a refresh is slow or fails, the last good
scan is served and flagged rather than an error. Prices never wait more than a
few seconds for news; it is filled in when it arrives. (Only the very first
start, or one after days off, waits for the rating history, up to a minute.) A stock whose download
failed keeps its last good history, is marked, and is retried; one whose history
was restated by a split or spin-off is downloaded again on its own, and left out
while its prices contradict each other. No ranking is made with current prices
for fewer than 80% of the stocks.

**Days Yahoo has not filled in.** For hours after the close Yahoo returns the
day's bar without a closing price. The close then comes from the quote of the
same day, and a missing *yesterday* from the quote's change for the day. A day is
only added when Yahoo has a row for it, never next to a market holiday by
guesswork (a dividend lowers the previous close too). Where a day cannot be
recovered, changes that would span it are left blank. No trade in
any stock for half an hour is read as an early close.

**Backup prices.** When Yahoo does not answer, the latest prices come from CNBC
(`cnbc.js`): one request for all stocks, no key. Yahoo is tried first at every
refresh, with one quick request for the index, so a stalled Yahoo costs seconds,
not minutes. If only some stocks fail, only those use the backup. The long
history stays Yahoo's: from memory, or from the last full download saved in
`prices.json` in the data directory (up to 30 days old, the days since filled in
by CNBC). Each price is checked against the close before it, so a split or a
wrong history leaves the stock out instead of ranking it wrongly.

Only a start with no saved history (every restart on Render's free plan) takes
all 10 years from CNBC, in about a minute and a half. That history has no
dividends and does not adjust for spin-offs; a stock is used only from its last
one-day move above 40%, so one with too little history left is not ranked.
Compared on 2026-12-23 with a ranking built on Yahoo's history: rank correlation
0.98, 9 of the same top 10, and equally modest test results. The app says when
such a history is in use, does not add its rankings to the track record, and goes
back to Yahoo as soon as it answers. CNBC's service is public but unofficial, like
Yahoo's: this is a second source, not a guarantee. `/api/health` shows whether it
can be reached from the host (`backupPrices`).

**Datacenter-IP fallback.** Some hosts (e.g. Render/AWS) get 429 from Yahoo's
crumb endpoint, which blocks consensus, estimates and the analyst history. On
such hosts the engine ranks on the price model alone (still validated),
so what it shows is exactly the tested ranking, and profit estimates are left
blank. Analyst ratings can still be shown, from a daily copy (next paragraph). (Yahoo's *insights* endpoint used to offer one provider's rating
without a crumb; it no longer returns ratings.) Company financials, news and
estimated results dates still work there.

**Ratings from another computer** (`relay.js`). Yahoo does answer an ordinary
computer. One that runs the app each trading day can send what the host lacks (the
consensus, price targets, latest broker actions and dates of results) to the
accounts' D1 database, a table `relay` with one row:
`node --env-file=<file with the three CLOUDFLARE_ settings> relay.js http://localhost:3000/api/screen`
(with `--check` it only tries the settings). The live app asks for a newer copy
once an hour, shows it with its day, and drops it after ten days without a new one.
It is attached after the stocks are ranked and the ranking recorded, so it cannot
move them. A target is compared with the price now, and left out when the
price is 40% or more from the copy's, as after a split. `/api/health` shows the
copy in use under `ratingsCopy`. The token can change the whole database, so keep
that file readable by you alone.

**Persistence.** The track record and analyst-history cache live in `data/`
(git-ignored), or in `DATA_DIR` if set. On hosts with an ephemeral filesystem
(Render's free plan) that directory is wiped on every restart. There the
track record is kept in the Cloudflare D1 database of the accounts as well (a
table `track`, one row a trading day, see `cloudCopy` in `track.js`): each
day's ranking is sent to it, and it is read back at every start, so the record
grows old enough to be scored. `/api/health` says under `trackRecord` whether
it came back. Without the three `CLOUDFLARE_…` settings the record does not
accumulate on such a host, and the app says so — attach a persistent disk and
point `DATA_DIR` at it, or run the app somewhere with a real disk.

## Sign-in

Nobody sees the ranking without signing in. Anyone may create an account: with
an email address and a password, or with a Google account. The account button
at the top right shows who is signed in and signs out. A session lasts 30 days
and is extended while the app is in use.

**Where the accounts are kept.** In a **Cloudflare D1** database, which the
server reaches over Cloudflare's HTTPS API (no package needed), so accounts
outlive a restart on a host that wipes its disk. Without the three Cloudflare
settings below, accounts go to `users.json` in the data directory: right for
your own computer, and for nothing else (on Render's free plan they would
vanish at every restart). `/api/health` says which is in use (`signIn`).

| Setting | What it is |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Your Cloudflare account ID |
| `CLOUDFLARE_D1_DATABASE_ID` | The ID of the D1 database for the accounts |
| `CLOUDFLARE_API_TOKEN` | A token allowed to edit D1 (secret) |
| `GOOGLE_CLIENT_ID` | Google's ID for this app; without it the Google button is not shown |
| `SESSION_SECRET` | Signs the sign-in cookie (secret). Render makes one from `render.yaml`. Without it one is made and kept in the data directory |
| `AUTH=off` | Runs the app without sign-in: only for a copy no visitor can reach |

Locally they go in `.env`; on Render in the service's Environment tab.

**Setting up Cloudflare (once).**

1. In the Cloudflare dashboard: *Storage & Databases → D1 SQL Database →
   Create*. Any name will do. Copy its **Database ID**.
2. The **Account ID** is on the account's overview page (and in the
   dashboard's address).
3. *My Profile → API Tokens → Create Token → Custom token*, with the
   permission **Account · D1 · Edit**. Copy the token: it is shown once.

The app makes its `users` table itself the first time someone signs up.

**Setting up Google sign-in (once).**

1. In the Google Cloud console: *APIs & Services → Credentials → Create
   credentials → OAuth client ID*, application type **Web application**. (The
   first time, Google asks for the consent screen: an app name and a contact
   address are enough.)
2. Under **Authorized JavaScript origins** add every address the app is opened
   at: `https://mystockradar.onrender.com`, and for your own computer
   `http://localhost` and `http://localhost:3000` (Google wants both).
3. Set the consent screen to **In production**, or only the test users you
   list can sign in. Only the name and email are asked for, which needs no
   review by Google.
4. Copy the **Client ID**. There is a client secret too; the app does not use it.

**How it is kept safe** (`auth.js`). A password is never stored, only a salted
scrypt hash of it. Being signed in is a cookie that scripts cannot read and
another site's page cannot use, signed with `SESSION_SECRET`; nothing is kept on the
server. A Google sign-in is accepted only when its token carries Google's
signature, was issued for this app, and names a confirmed address. Eight wrong
passwords close an address for 15 minutes, and new accounts are limited to 60
an hour.

**What a signed-in person can keep** (`holdings.js`). The stocks they marked
as bought, each with the day and, if they gave them, the price and the number
of shares; and the sales they recorded, each with what it came to, worked out
once when it is recorded. They are kept beside the accounts: in the same D1
database (a table `holdings`, one row a person, the sales in its column `sold`,
both made on first use), or in `holdings.json` in the data directory.
`/api/holdings` reads both lists (`GET`), replaces them, or records trades
(`PUT`), only for whoever is signed in and only from the app's own page, and
answers each holding with what it has done since it was bought, dividends
included, beside the average stock over the same days. The stocks they follow
are a list of symbols of its own (`follow.js`, `/api/follow`, table `follows` or
`follows.json`).
A page that replaces the lists names the state it started from (`version`): when another
device changed them meanwhile nothing is replaced, and the page shows them anew. A sale
is recorded only once the prices are in, as it is worked out once and kept. A
share split multiplies the shares held; a spin-off, which Yahoo lists as an odd split
(1.241 to 1), does not: its worth is in the gain, like a dividend. When both came on
one day (Honeywell in June 2026) the list in `holdings.js` says what the shares did.

**Deleting an account.** *Delete account* in the account menu removes the
account and all its lists at once, after the password, or the address typed out
for an account that signs in with Google. A session still open on another device
can read the ranking until it runs out, but can store nothing any more. To remove
an account by hand, delete its rows from `holdings` (also the one named `practice:` and
the id), `follows`, `alerts`, `push` and `price_alerts` as well as from
`users` (the `user_id` there is the `id` here).

**Unconfirmed addresses.** Nobody confirms the address of a password account
at sign-up. So the first Google sign-in with that address takes the account over
and removes its password: whoever registered someone else's address first gains
nothing.

## Notifications

On a phone or computer, also while the app is closed: *Notifications* in the account
menu (`push.js`, `public/sw.js`). They follow the Web Push standard and need **no
account and no setting**: the app's key is made from `SESSION_SECRET`. If that secret
changes, everyone has to turn them on again. An iPhone allows them only for an app
added to the home screen.

What is sent: a price alert that was reached, and after a trading day the same news as
the email alerts below, at most once a day. A message is encrypted for the one browser
it goes to (RFC 8291; the test runs the standard's own example), so the push service
that carries it cannot read it. The address a browser hands over is a place the server
sends requests to, so only those of Google, Mozilla, Apple and Microsoft are accepted.
An address its service no longer knows is dropped; signing out drops it too, and a new
password drops those of every device. When the app is opened on a device where the same
person had turned them on, they are turned on again if they had stopped. A service that
does not answer is asked again: after a minute and after five for a price, every half
hour up to six times for the day's news. Kept in the
table `push`, or `push.json`. `/api/health` says under `push` when one was last accepted.

## Email

Off until it is set up: without a mail service there are no *Email alerts* in the
page, and no code can be sent to someone who forgot a password. *Forgot password?*
then says what is left: signing in with Google, if the address is a Google account,
opens the same account. The sign-up form says so beforehand.

**Setting it up (once).**

1. Make an account at [Brevo](https://www.brevo.com) (the free plan sends 300
   emails a day) and confirm a sender address there. Without a domain of your own
   an ordinary address works too, but Brevo then replaces it with one of its
   own when it sends, and such emails land in the spam folder more easily.
2. Make an API key there. If Brevo is set to accept calls only from known IP
   addresses, turn that off: Render's change.
3. In the Render dashboard set `BREVO_API_KEY` and `MAIL_FROM` (the confirmed
   address). `/api/health` then says `mail: { on: true }`, and after the first
   email whether it was accepted.

Links in emails use `APP_URL`, or else the address Render gives the service.

**A forgotten password.** A code of eight letters is sent to the address. It works
for 15 to 30 minutes and once, and it is not stored anywhere (`auth.js`). The
answer is the same whether or not the address has an account. A new password ends
every session begun before it for all that is kept about the person; the ranking
itself can be read with an old one until it runs out. Limits: 8 wrong codes in 15
minutes, 3 emails an hour for an address, 80 codes a day for everyone together.

**Alerts** (`alerts.js`). Off until someone turns them on in the account menu, and
sent only to a confirmed address: Google's word for it, or a code typed in. At
most one email after each trading day, only when there is something new about a
stock they hold or follow: the monthly look of the tested routine says to sell, it
fell 10% or more in a day or a week, its results are due within a week, or it
came into the top picks, left them or moved a tenth of the ranking in a day. The
last is told only when the day before was ranked by the same method from nearly
the same stocks. Dates of results are Yahoo's where it gives them, else estimated from
past filings; after a start the emails wait for those to load, an hour at most.
Each email has a link that turns them off without signing in.
They are sent by the first scan after the close, or, when the host has put the app
to sleep by then, once it wakes. The day is claimed in the store before sending, so
a restart does not send it twice. Kept in the table `alerts`, or `alerts.json`.

## Going live, and staying up

- **Tests before a deploy** (`.github/workflows/test.yml`). Every push and pull
  request runs the tests and builds the page; Render puts a push to `main` live
  only once both pass (`autoDeployTrigger: checksPass` in `render.yaml`). If the
  service is not managed by the blueprint, set it by hand: *Settings →
  Auto-Deploy → After CI Checks Pass*.
- **It scans by itself** every half hour while the US market is open
  (`scanDue` in `server.js`), so a day on which nobody opens the app is in the
  live track record too, as long as the server is awake.
- **Watching it** (`.github/workflows/watchdog.yml`). Twice each trading day a
  job asks the live app whether it has current prices and is saving its track
  record. If not, it opens an issue, and closes it once all is well.
- **Node** is pinned in `.node-version`, for Render and for the tests.

- **Staying awake.** Render's free plan puts the app to sleep after 15 minutes
  without a request, and asleep it misses the prices people wait for. A job on
  GitHub wakes it (`keep-awake.yml`); once awake it asks for its own address every
  nine minutes from 08:00 to 04:00 in Bangladesh (`stayAwake` in `server.js`),
  which covers the US trading day and takes at most 620 of the 750 free hours a
  month. `/api/health` says under `awake` whether that works. Under `memory` it
  gives the most the server has used since it started, and when that was: the host
  stops one that needs more than 512 MB. `tuned` says whether the `MALLOC_`
  settings of `render.yaml` arrived, which save some 100 MB on Linux. `earlier` lists the servers before
  this one (`runs.js`, table `server_runs`): "asked to stop" is a deploy or a restart by
  the host, "failed" an error of the app, and no ending means that it was cut off.
- **After a restart** the page shows the last ranking made before it, marked with
  its time, until the new one is ready some minutes later (`last-scan.js`, table
  `last_scan`, one row). Nothing is recorded or sent from it.

GitHub leaves out most runs of a scheduled job, so on the free plan the app can
still be asleep when the market opens; it then starts with the first visitor or
the next run. A paid plan does not sleep.

## Architecture

- `server.js` — zero-dependency Node server: orchestrates refreshes, builds the
  per-stock payload, serves `/api/screen`, `/api/history` (one stock's
  daily closes), `/api/health` and the built app.
- `auth.js` — sign-up, sign-in (password or Google), the session cookie, and
  the accounts in Cloudflare D1 or the data directory.
- `holdings.js` — the stocks a signed-in person marked as bought or sold: where
  they are kept, what each has done against the average stock, and what a sale
  came to.
- `follow.js` — the stocks a signed-in person follows.
- `practice.js`, `gains.js` — the pretend book, and what a book made day by day.
- `price-alerts.js`, `push.js` — prices someone waits for, and notifications.
- `last-scan.js` — the last ranking, for the first minutes after a restart.
- `runs.js` — how the servers before this one ended.
- `past-calls.js` — every past buy and sell with its result.
- `insiders.js` — insiders' purchases and sales, from SEC Form 4.
- `tables.js` — a table in the accounts' database, made on first use.
- `alerts.js` — what an email alert says, who gets one, and sending each once.
- `mail.js` — sends an email through Brevo.
- `relay.js` — analyst ratings and dates of results, copied from a computer Yahoo
  answers to a host it refuses.
- `risk.js` — how rough a month what someone holds may have, all together.
- `engine.js` — the model, pure functions with no I/O: indicators, feature
  panel, point-in-time analyst features, ridge fit, walk-forward validation,
  calibration, live scoring. Training builds the features a year of days at a
  time (`prepareLazy`), not all ten years at once.
- `cnbc.js` — backup prices for when Yahoo does not answer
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
- `universe.js` — the universe with sector, field and approximate Shariah tags.
- `src/` — React app (Vite + Material UI): `Root.jsx` (theme, and the sign-in
  page until someone is signed in), `App.jsx`, `components/`
  (SignIn, AccountMenu, Briefing, StockList, StockSearch, FieldSelect, AllStocks, StockTable,
  NextRows, StockDialog, SummaryCard, NewsCard, ModelReliabilityCard, TrackRecordCard,
  Holdings, Hold, StressTest, FallenNote, SoldForm, Orders, Sparkline, PriceChart, Grades, Follow,
  Changes, DeleteAccount, GainsChart, Practice, ResultsCalendar, PastCalls, PriceAlert, Insiders,
  NotifyDialog, Guide, Crash), `session.js`, `own.js`, `push.js`, `results.js`, `follow.js`, `changes.js`, `grades.js`, `basket.js`, `holdings.js`,
  `stress.js`, `orders.js` (the list of trades), `calendar.js`, `theme.js`, `format.js`, `summary.js`. Below 1000 px wide (or
  600 px high) it is one column with Briefing, Stocks, Compare, Results and Practice pages, below
  820 px from a bar at the bottom; above that the list stays beside the briefing
  or a stock's details; from 1800 px all three show at once.
- `test/` — unit and end-to-end tests (`npm test`).
- `dev/` — the load test (`npm run load-test`, see *Load test*).
- `public/` — PWA manifest, icons, the service worker that shows notifications, the privacy page.

## Customize

- **Universe / sectors / fields / Shariah tags:** edit `universe.js` (other words to
  search a field by: `FIELD_WORDS` in `src/summary.js`). More stocks need
  more memory: see *From 250 stocks to 497* for what they take. A stock that leaves
  the list goes into `LEFT` as long as someone may hold it.
- **Horizon, walk-forward folds, ridge strength, analyst blend weight:**
  constants at the top of `engine.js` (`HORIZON`, `FOLD_BARS`, `MAX_FOLDS`,
  `RIDGE_LAMBDA`, `ANALYST_BLEND`).
- **Basket size, how long a pick is kept, volatility windows:** `BASKET_N`,
  `BASKET_KEEP`, `VOL_WINDOWS` in `engine.js`. The cost of a trade the test
  uses is `BASKET_COST`, and the others a reader can choose are
  `BASKET_OTHER_COSTS`.
- **Live-adjustment weight and group size:** `LIVE_TILT` (default 0.15; set 0 to rank
  on validated layers only) in `server.js`, and
  `TIER_QUANTILE` in both `server.js` and `src/summary.js`.
- **Refresh cadence:** `CACHE_TTL_MS` / `FULL_REFRESH_MS` in `server.js`,
  `AUTO_REFRESH_SECONDS` in `src/App.jsx`, and the TTLs in `sources.js`.
- **Port / data directory:** `PORT=8080 DATA_DIR=/var/data node server.js`.
- **SEC filings:** set `SEC_CONTACT_EMAIL` (see *Run it*); unset turns the
  layer off.
- **Sign-in:** the settings under *Sign-in*; session length, password rules
  and limits are constants at the top of `auth.js`.
