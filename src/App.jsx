import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ThemeProvider } from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Alert from "@mui/material/Alert";
import Paper from "@mui/material/Paper";
import Switch from "@mui/material/Switch";
import CircularProgress from "@mui/material/CircularProgress";
import LinearProgress from "@mui/material/LinearProgress";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import MenuItem from "@mui/material/MenuItem";
import RefreshIcon from "@mui/icons-material/Refresh";
import DarkModeIcon from "@mui/icons-material/DarkMode";
import LightModeIcon from "@mui/icons-material/LightMode";
import ShowChartIcon from "@mui/icons-material/ShowChart";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import SummaryCard from "./components/SummaryCard.jsx";
import ModelReliabilityCard from "./components/ModelReliabilityCard.jsx";
import TrackRecordCard from "./components/TrackRecordCard.jsx";
import StockCard from "./components/StockCard.jsx";
import StockTable from "./components/StockTable.jsx";
import StockDialog from "./components/StockDialog.jsx";
import BasketCard from "./components/BasketCard.jsx";
import NewsCard from "./components/NewsCard.jsx";
import { dayLabel, marketStateLabel } from "./format.js";
import StockSearch from "./components/StockSearch.jsx";
import { rankAndTier, buildSummary, matchesQuery } from "./summary.js";
import { getTheme, BRAND_GRADIENT } from "./theme.js";

const AUTO_REFRESH_SECONDS = 5 * 60;
const MAXW = 1360;
const PARTIAL_REFRESH_SECONDS = 20; // while news or filings are still being fetched
const LIVE_FOR_MS = 10 * 60 * 1000; // older than this is no longer "live"

const RETRY_SECONDS = 60; // after a failed update
const REQUEST_TIMEOUT_MS = 120 * 1000; // a sleeping server needs up to a minute to start

// some browsers refuse site storage: the app then simply forgets the choice
const saved = {
  get: (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key, value) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* not remembered */
    }
  },
};

/** Minutes and seconds until the next update; redraws only itself. */
function Countdown({ until }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, Math.round((until - Date.now()) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

const whenLabel = (iso) =>
  new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });

function initialMode() {
  const last = saved.get("theme");
  if (last === "light" || last === "dark") return last;
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function SectionTitle({ icon, color, children, sub }) {
  return (
    <Box sx={{ mt: 1, mb: 1.4 }}>
      <Typography
        variant="h2"
        sx={{ display: "flex", alignItems: "center", gap: 0.8 }}
      >
        {icon}
        {children}
      </Typography>
      {sub && (
        <Typography
          sx={{ fontSize: "0.72rem", color: "text.secondary", mt: 0.2 }}
        >
          {sub}
        </Typography>
      )}
    </Box>
  );
}

const cardGrid = {
  display: "grid",
  gridTemplateColumns: {
    xs: "minmax(0, 1fr)",
    sm: "repeat(2, minmax(0, 1fr))",
    xl: "repeat(3, minmax(0, 1fr))",
  },
  gap: 1.5,
};

export default function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [nextAt, setNextAt] = useState(() => Date.now() + AUTO_REFRESH_SECONDS * 1000);
  const [, setMinute] = useState(0);
  const [mode, setMode] = useState(initialMode);
  const [shariahOnly, setShariahOnly] = useState(
    () => saved.get("shariahOnly") === "1",
  );
  const [selected, setSelected] = useState(() => window.history.state?.detail || null); // symbol shown in the detail dialog
  const [query, setQuery] = useState("");
  const [sector, setSector] = useState("");
  const loadingRef = useRef(false);

  const theme = useMemo(() => getTheme(mode), [mode]);

  const toggleMode = () =>
    setMode((m) => {
      const next = m === "light" ? "dark" : "light";
      saved.set("theme", next);
      return next;
    });

  const toggleShariah = (e) => {
    const on = e.target.checked;
    saved.set("shariahOnly", on ? "1" : "0");
    setShariahOnly(on);
  };

  const load = useCallback(async (background = false) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    let wait = AUTO_REFRESH_SECONDS;
    if (background) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await fetch("/api/screen", { signal: AbortSignal.timeout?.(REQUEST_TIMEOUT_MS) });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.stocks) throw new Error(body?.error || (res.ok ? "the answer could not be read" : "server error " + res.status));
      setData(body);
      setError(null);
      if (body.freshInfo?.loading || body.filings?.loading || body.staleReason === "refreshing") wait = PARTIAL_REFRESH_SECONDS;
      else if (body.stale) wait = RETRY_SECONDS;
    } catch (e) {
      // shown next to the old data, never hidden
      setError(e.name === "TimeoutError" ? "no answer from the server" : e.message);
      wait = RETRY_SECONDS;
    } finally {
      loadingRef.current = false;
      setLoading(false);
      setRefreshing(false);
      setNextAt(Date.now() + wait * 1000);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const id = setTimeout(() => load(true), Math.max(0, nextAt - Date.now()));
    return () => clearTimeout(id);
  }, [load, nextAt]);

  // so that "live" turns into "old" by itself; and a timer that slept through its time is made up for
  useEffect(() => {
    const id = setInterval(() => {
      setMinute((n) => n + 1);
      if (Date.now() > nextAt + 1000) load(true);
    }, 30 * 1000);
    return () => clearInterval(id);
  }, [load, nextAt]);

  // timers stop while a phone or laptop sleeps: catch up as soon as it wakes
  const madeAt = data?.generatedAt;
  useEffect(() => {
    const onWake = () => {
      if (!document.hidden && madeAt && (error || Date.now() - Date.parse(madeAt) > AUTO_REFRESH_SECONDS * 1000)) load(true);
    };
    window.addEventListener("online", onWake); // the network often returns after the screen does
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    return () => {
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onWake);
    };
  }, [load, madeAt, error]);

  // an open detail is a step in the browser history, so Back closes it
  const closing = useRef(false); // going back takes a moment: a second tap must not go back twice
  useEffect(() => {
    const onBack = (e) => {
      closing.current = false;
      setSelected(e.state?.detail || null);
    };
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);
  const openDetail = useCallback((symbol) => {
    window.history.pushState({ detail: symbol }, "");
    setSelected(symbol);
  }, []);
  const closeDetail = () => {
    if (closing.current) return;
    if (window.history.state?.detail) {
      closing.current = true;
      window.history.back();
    } else setSelected(null);
  };

  const ranked = useMemo(() => {
    if (!data) return [];
    const visible = shariahOnly
      ? data.stocks.filter((s) => s.shariah)
      : data.stocks;
    return rankAndTier(visible);
  }, [data, shariahOnly]);

  const summary = data ? buildSummary(ranked) : null;
  const buys = ranked.filter((s) => s.verdict === "BUY");
  const sells = ranked.filter((s) => s.verdict === "SELL").reverse(); // weakest first

  const sectors = useMemo(
    () => [...new Set(ranked.map((s) => s.sector).filter(Boolean))].sort(),
    [ranked],
  );
  const activeSector = sectors.includes(sector) ? sector : ""; // it may have no stocks after filtering
  const tableRows = useMemo(() => {
    return ranked.filter(
      (s) =>
        (!activeSector || s.sector === activeSector) &&
        matchesQuery(s, query),
    );
  }, [ranked, query, activeSector]);
  // a detail stays open, with its last figures, if an update leaves its stock out
  const lastShown = useRef(null);
  const pick = (list) => list.find((s) => s.symbol === selected);
  // Forward can reopen a stock the Shariah filter hides: show it as ranked among all
  const current = selected && data ? pick(ranked) || pick(rankAndTier(data.stocks)) : null;
  if (current) lastShown.current = current;
  const selectedStock = current || (selected && lastShown.current?.symbol === selected ? lastShown.current : null);
  // a detail restored by a reload, whose stock is not in the answer: forget it
  const gone = !!(selected && data && !selectedStock);
  useEffect(() => {
    if (!gone) return;
    window.history.replaceState(null, "");
    setSelected(null);
  }, [gone]);

  const failed = !!error || (!!data?.stale && data.staleReason !== "refreshing");
  const old = data && (failed || Date.now() - Date.parse(data.generatedAt) > LIVE_FOR_MS);
  const live = data?.marketState === "open" && !old;

  const headerInner = {
    maxWidth: MAXW,
    mx: "auto",
    px: { xs: 2, md: 3 },
    width: "100%",
  };

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />

      {/* Sticky header */}
      <Box
        component="header"
        sx={{
          position: "sticky",
          top: 0,
          zIndex: 20,
          backdropFilter: "blur(14px)",
          WebkitBackdropFilter: "blur(14px)",
          bgcolor:
            mode === "light" ? "rgba(249,249,247,0.82)" : "rgba(13,13,13,0.82)",
          borderBottom: 1,
          borderColor: "divider",
        }}
      >
        <Box
          sx={{
            ...headerInner,
            py: 1.2,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 1,
          }}
        >
          <Box>
            <Typography
              variant="h1"
              sx={{ display: "flex", alignItems: "center", gap: 0.8, whiteSpace: "nowrap", fontSize: { xs: "1.2rem", sm: "1.5rem" } }}
            >
              <ShowChartIcon color="primary" />
              <Box
                component="span"
                sx={{
                  background: BRAND_GRADIENT,
                  WebkitBackgroundClip: "text",
                  WebkitTextFillColor: "transparent",
                  backgroundClip: "text",
                }}
              >
                Weekly Picks
              </Box>
            </Typography>
            <Typography
              sx={{ fontSize: "0.75rem", color: "text.secondary", mt: 0.2 }}
            >
              {data
                ? old
                  ? `Prices from ${whenLabel(data.generatedAt)}, ${failed ? "update failed" : "being updated"}`
                  : `${marketStateLabel(data.marketState, data.liveBar)} (${data.asOf}) · updated ${whenLabel(data.generatedAt)}${shariahOnly ? ` · ${ranked.length} Shariah` : ""}`
                : loading
                  ? "Scanning US stocks…"
                  : "Update failed"}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} alignItems="center">
            <Box
              sx={{
                display: { xs: "none", sm: "inline-flex" },
                alignSelf: "center",
                alignItems: "center",
                gap: 0.7,
                height: 26,
                px: 1.1,
                borderRadius: 999,
                border: 1,
                borderColor: "divider",
                fontSize: "0.7rem",
                fontWeight: 500,
                lineHeight: 1,
                color: "text.primary",
                fontVariantNumeric: "tabular-nums",
                whiteSpace: "nowrap",
              }}
            >
              <Box
                sx={{
                  width: 7,
                  height: 7,
                  borderRadius: "50%",
                  flexShrink: 0,
                  bgcolor: live ? "success.main" : "text.disabled",
                  animation: live ? "pulse 2s ease-in-out infinite" : "none",
                  "@media (prefers-reduced-motion: reduce)": { animation: "none" },
                  "@keyframes pulse": {
                    "0%, 100%": { opacity: 1 },
                    "50%": { opacity: 0.3 },
                  },
                }}
              />
              <Box component="span" sx={{ lineHeight: 1 }}>
                {refreshing
                  ? "Updating…"
                  : <>{failed ? "Update failed · retry" : live ? "Live" : "Next update"} · <Countdown until={nextAt} /></>}
              </Box>
            </Box>
            <IconButton
              onClick={toggleMode}
              aria-label={`Switch to ${mode === "light" ? "dark" : "light"} theme`}
            >
              {mode === "light" ? <DarkModeIcon /> : <LightModeIcon />}
            </IconButton>
            <Button
              variant="outlined"
              size="small"
              startIcon={<RefreshIcon />}
              onClick={() => load(!!data)}
              disabled={loading || refreshing}
            >
              Refresh
            </Button>
          </Stack>
        </Box>
        {refreshing && <LinearProgress sx={{ height: 2 }} />}
      </Box>

      <Box component="main" sx={{ ...headerInner, py: 2 }}>
        <Alert
          severity="warning"
          variant="outlined"
          sx={{ fontSize: "0.76rem", mb: 2 }}
        >
          Educational tool, <b>not financial advice</b>. It ranks stocks
          against each other for the next month and shows what stocks at each
          rank actually went on to do in a 7-year walk-forward test. The measured
          edge is <b>small and may partly be luck</b>: even a top-ranked stock
          has only about a 50% chance of beating the average stock (a typical
          one: about 48%), and any single stock can land far from its
          prediction. Higher-risk stocks can fall much further.
        </Alert>

        {loading && (
          <Box sx={{ textAlign: "center", py: 8, color: "text.secondary" }}>
            <CircularProgress size={30} sx={{ mb: 1.5 }} />
            <Typography>
              Fetching market data, training the model &amp; validating
              out-of-sample…
            </Typography>
          </Box>
        )}

        {error && !loading && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {data
              ? `Prices could not be updated since ${whenLabel(data.generatedAt)} (${error}). Do not rely on them as current.`
              : `Could not load market data (${error}). Check your connection and retry.`}
          </Alert>
        )}

        {data?.stale && !loading && (
          <Alert severity="info" variant="outlined" sx={{ fontSize: "0.76rem", mb: 2 }}>
            Showing the last good scan from{" "}
            {whenLabel(data.generatedAt)} —{" "}
            {data.staleReason === "refreshing"
              ? "a fresh one is still being computed."
              : `the latest refresh failed (${data.staleReason}).`}
          </Alert>
        )}

        {data?.failed?.length > 0 && !loading && (
          <Alert severity="info" variant="outlined" sx={{ fontSize: "0.76rem", mb: 2 }}>
            No current price data for {data.failed.join(", ")} — left out of
            this ranking.
          </Alert>
        )}

        {data?.freshInfo?.loading && !loading && (
          <Alert severity="info" variant="outlined" sx={{ fontSize: "0.76rem", mb: 2 }}>
            News and analyst data are still loading. This page will update by itself.
          </Alert>
        )}

        {data?.stalePrices?.length > 0 && !loading && (
          <Alert severity="warning" variant="outlined" sx={{ fontSize: "0.76rem", mb: 2 }}>
            The price of {data.stalePrices.join(", ")} could not be updated with the others and may be out of date.
          </Alert>
        )}

        {data && !loading && (
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: {
                xs: "minmax(0, 1fr)",
                lg: "minmax(300px, 350px) minmax(0, 1fr)",
              },
              gap: { xs: 2, lg: 3 },
              alignItems: "start",
            }}
          >
            {/* Main content: first in reading and keyboard order */}
            <Box sx={{ minWidth: 0, order: { xs: 1, lg: 2 } }}>
              <Box sx={{ display: "flex", gap: 1.5, mb: 2, flexWrap: "wrap", alignItems: "flex-start" }}>
                <StockSearch stocks={ranked} all={data.stocks} failed={data.failed} onSelect={openDetail} />
                <Paper
                  variant="outlined"
                  sx={{
                    flex: "1 1 260px",
                    px: 1.5,
                    py: 1,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 1.5,
                  }}
                >
                  <Box>
                    <Typography sx={{ fontSize: "0.85rem", fontWeight: 600 }}>
                      ☪ Shariah-compliant only
                    </Typography>
                    <Typography
                      sx={{ fontSize: "0.66rem", color: "text.secondary" }}
                    >
                      approximate — verify with Zoya or Musaffa
                    </Typography>
                  </Box>
                  <Switch
                    checked={shariahOnly}
                    onChange={toggleShariah}
                    color="success"
                    slotProps={{ input: { "aria-label": "Show Shariah-compliant stocks only" } }}
                  />
                </Paper>
              </Box>
              <BasketCard
                adjusted={data.freshInfo?.blendWeight > 0}
                stocks={ranked}
                basket={data.model.basket}
                filtered={shariahOnly}
                onSelect={openDetail}
              />
              <SectionTitle
                icon={
                  <ArrowUpwardIcon
                    fontSize="small"
                    sx={{ color: "success.main" }}
                  />
                }
                sub={`Ranked highest for the next month — top ${buys.length} of ${ranked.length}. Tap a card for the full picture.`}
              >
                Top ranked
              </SectionTitle>
              {buys.length > 0 ? (
                <Box sx={cardGrid}>
                  {buys.map((s) => (
                    <StockCard key={s.symbol} stock={s} onSelect={openDetail} />
                  ))}
                </Box>
              ) : (
                <Paper
                  variant="outlined"
                  sx={{ p: 2, color: "text.secondary", fontSize: "0.85rem" }}
                >
                  Nothing to show.
                </Paper>
              )}

              <Box sx={{ mt: 3 }}>
                <SectionTitle
                  icon={
                    <ArrowDownwardIcon
                      fontSize="small"
                      sx={{ color: "error.main" }}
                    />
                  }
                  sub={`Ranked lowest for the next month — bottom ${sells.length}. In the test these trailed the top group.`}
                >
                  Bottom ranked
                </SectionTitle>
                {sells.length > 0 ? (
                  <Box sx={cardGrid}>
                    {sells.map((s) => (
                      <StockCard key={s.symbol} stock={s} onSelect={openDetail} />
                    ))}
                  </Box>
                ) : (
                  <Paper
                    variant="outlined"
                    sx={{ p: 2, color: "text.secondary", fontSize: "0.85rem" }}
                  >
                    Nothing to show.
                  </Paper>
                )}
              </Box>

              <Box sx={{ mt: 3 }}>
                <SectionTitle sub="Full ranking. Click a column to sort, a row for details.">
                  All {ranked.length}
                  {shariahOnly ? " Shariah-compliant" : ""} stocks
                </SectionTitle>
                <Box sx={{ display: "flex", gap: 1, mb: 1.2, flexWrap: "wrap" }}>
                  <TextField
                    size="small"
                    placeholder="Search symbol or company"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    sx={{ flex: "1 1 200px", maxWidth: 320 }}
                    slotProps={{ htmlInput: { "aria-label": "Search stocks" } }}
                  />
                  <TextField
                    select
                    size="small"
                    value={activeSector}
                    onChange={(e) => setSector(e.target.value)}
                    sx={{ flex: "0 1 220px", minWidth: 160 }}
                    slotProps={{
                      select: { displayEmpty: true },
                      htmlInput: { "aria-label": "Filter by sector" },
                    }}
                  >
                    <MenuItem value="">All sectors</MenuItem>
                    {sectors.map((x) => (
                      <MenuItem key={x} value={x}>
                        {x}
                      </MenuItem>
                    ))}
                  </TextField>
                </Box>
                <Box role="status" sx={{ fontSize: "0.7rem", color: "text.secondary", mb: tableRows.length < ranked.length ? 0.6 : 0 }}>
                  {tableRows.length < ranked.length && `${tableRows.length} of ${ranked.length} stocks match.`}
                </Box>
                <StockTable
                  stocks={tableRows}
                  showShariah={!shariahOnly}
                  onSelect={openDetail}
                />
              </Box>
            </Box>

            {/* Side cards: below on phones, a left column on desktop */}
            <Box
              sx={{
                minWidth: 0,
                order: { xs: 2, lg: 1 }, // on phones the picks come first
                display: "flex",
                flexDirection: "column",
                gap: 2,
              }}
            >
              <SummaryCard
                summary={summary}
                scanned={ranked.length}
                market={data.market}
              />
              <NewsCard news={data.news} loading={data.freshInfo?.loading} />
              <ModelReliabilityCard model={data.model} fresh={data.freshInfo} study={data.news?.study} filings={data.filings} track={data.trackRecord} />
              <TrackRecordCard
                track={data.trackRecord}
                horizonDays={data.horizonDays}
              />
            </Box>
          </Box>
        )}

        <Typography
          sx={{
            fontSize: "0.7rem",
            color: "text.secondary",
            textAlign: "center",
            py: 3,
          }}
        >
          Data: Yahoo Finance (prices{data?.freshInfo?.coverage?.analyst ? ", analyst actions, estimates" : ""}){data?.filings?.covered ? " · SEC EDGAR (company financials and filings)" : ""} · Reuters,
          Bloomberg, WSJ, FT, AP, CNBC, Barron&apos;s, MarketWatch (news; Yahoo Finance headlines where they have few){data?.model?.trainedThrough ? ` · Model retrained each trading day on ${data.model.trainedRows?.toLocaleString()} stock-days through ${data.model.trainedThrough}` : ""}{" "}
          · Live info refreshed every 30 minutes · Prices every 5 minutes
        </Typography>
      </Box>

      {selectedStock && (
        <StockDialog
          stock={selectedStock}
          model={data.model}
          fresh={data.freshInfo}
          stalePrice={data.stalePrices?.includes(selectedStock.symbol)}
          leftOut={!data.stocks.some((s) => s.symbol === selectedStock.symbol)}
          priceDay={data.liveBar ? "price during trading" : `close of ${dayLabel(data.asOf)}`}
          onClose={closeDetail}
        />
      )}
    </ThemeProvider>
  );
}
