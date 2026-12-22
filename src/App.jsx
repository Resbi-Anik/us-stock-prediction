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
import { marketStateLabel } from "./format.js";
import { rankAndTier, buildSummary } from "./summary.js";
import { getTheme, BRAND_GRADIENT } from "./theme.js";

const AUTO_REFRESH_SECONDS = 5 * 60;
const MAXW = 1360;

function initialMode() {
  const saved = localStorage.getItem("theme");
  if (saved === "light" || saved === "dark") return saved;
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
  const [nextIn, setNextIn] = useState(AUTO_REFRESH_SECONDS);
  const [mode, setMode] = useState(initialMode);
  const [shariahOnly, setShariahOnly] = useState(
    () => localStorage.getItem("shariahOnly") === "1",
  );
  const [selected, setSelected] = useState(null); // symbol shown in the detail dialog
  const [query, setQuery] = useState("");
  const [sector, setSector] = useState("");
  const loadingRef = useRef(false);

  const theme = useMemo(() => getTheme(mode), [mode]);

  const toggleMode = () =>
    setMode((m) => {
      const next = m === "light" ? "dark" : "light";
      localStorage.setItem("theme", next);
      return next;
    });

  const toggleShariah = (e) => {
    const on = e.target.checked;
    localStorage.setItem("shariahOnly", on ? "1" : "0");
    setShariahOnly(on);
  };

  const load = useCallback(async (background = false) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    if (background) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/screen");
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Server error " + res.status);
      setData(body);
    } catch (e) {
      if (!background) setError(e.message);
    } finally {
      loadingRef.current = false;
      setLoading(false);
      setRefreshing(false);
      setNextIn(AUTO_REFRESH_SECONDS);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => {
      setNextIn((s) => {
        if (s <= 1) {
          load(true);
          return AUTO_REFRESH_SECONDS;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [load]);

  const countdown = `${Math.floor(nextIn / 60)}:${String(nextIn % 60).padStart(2, "0")}`;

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
  const tableRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ranked.filter(
      (s) =>
        (!sector || s.sector === sector) &&
        (!q || s.symbol.toLowerCase().includes(q) || (s.name || "").toLowerCase().includes(q)),
    );
  }, [ranked, query, sector]);
  const selectedStock = selected ? ranked.find((s) => s.symbol === selected) : null;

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
              sx={{ display: "flex", alignItems: "center", gap: 0.8 }}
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
                ? `${marketStateLabel(data.marketState, data.liveBar)} (${data.asOf}) · updated ${new Date(data.generatedAt).toLocaleTimeString()} · ${ranked.length} ranked${shariahOnly ? " (Shariah)" : ""}`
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
                  bgcolor: data?.marketState === "open" ? "#0ca30c" : "text.disabled",
                  animation: data?.marketState === "open" ? "pulse 2s ease-in-out infinite" : "none",
                  "@keyframes pulse": {
                    "0%, 100%": { opacity: 1 },
                    "50%": { opacity: 0.3 },
                  },
                }}
              />
              <Box component="span" sx={{ lineHeight: 1 }}>
                {refreshing
                  ? "Updating…"
                  : `${data?.marketState === "open" ? "Live" : "Next update"} · ${countdown}`}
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
              onClick={() => load(false)}
              disabled={loading || refreshing}
            >
              Refresh
            </Button>
          </Stack>
        </Box>
        {refreshing && <LinearProgress sx={{ height: 2 }} />}
      </Box>

      <Box sx={{ ...headerInner, py: 2 }}>
        <Alert
          severity="warning"
          variant="outlined"
          sx={{ fontSize: "0.76rem", mb: 2 }}
        >
          Educational tool, <b>not financial advice</b>. It ranks stocks
          against each other for the next month and shows what stocks at each
          rank actually went on to do in a 7-year walk-forward test. The edge
          is real but <b>small</b>: a top-ranked stock is only slightly more
          likely than not to beat the average, and any single stock can land
          far from its prediction. Size positions by the risk tier.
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
          <Alert severity="error">
            Could not load market data ({error}). Check your connection and
            retry.
          </Alert>
        )}

        {data?.stale && !loading && (
          <Alert severity="info" variant="outlined" sx={{ fontSize: "0.76rem", mb: 2 }}>
            Showing the last good scan from{" "}
            {new Date(data.generatedAt).toLocaleTimeString()} —{" "}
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
            {/* Left rail — sticky on desktop */}
            <Box
              sx={{
                minWidth: 0,
                display: "flex",
                flexDirection: "column",
                gap: 2,
                position: { lg: "sticky" },
                top: { lg: 84 },
              }}
            >
              <Paper
                variant="outlined"
                sx={{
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
                  inputProps={{
                    "aria-label": "Show Shariah-compliant stocks only",
                  }}
                />
              </Paper>
              <SummaryCard
                summary={summary}
                scanned={ranked.length}
                market={data.market}
              />
              <NewsCard news={data.news} />
              <ModelReliabilityCard model={data.model} fresh={data.freshInfo} study={data.news?.study} filings={data.filings} track={data.trackRecord} />
              <TrackRecordCard
                track={data.trackRecord}
                horizonDays={data.horizonDays}
              />
            </Box>

            {/* Main content */}
            <Box sx={{ minWidth: 0 }}>
              <BasketCard
                stocks={ranked}
                basket={data.model.basket}
                filtered={shariahOnly}
                onSelect={setSelected}
              />
              <SectionTitle
                icon={
                  <ArrowUpwardIcon
                    fontSize="small"
                    sx={{ color: "success.main" }}
                  />
                }
                sub={`Expected to do best over the next month — top ${buys.length} of ${ranked.length}. Tap a card for the full picture.`}
              >
                Top ranked
              </SectionTitle>
              {buys.length > 0 ? (
                <Box sx={cardGrid}>
                  {buys.map((s) => (
                    <StockCard key={s.symbol} stock={s} onSelect={setSelected} />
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
                  sub={`Expected to lag over the next month — bottom ${sells.length}. In the test these trailed the top group.`}
                >
                  Bottom ranked (avoid)
                </SectionTitle>
                {sells.length > 0 ? (
                  <Box sx={cardGrid}>
                    {sells.map((s) => (
                      <StockCard key={s.symbol} stock={s} onSelect={setSelected} />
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
                    value={sector}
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
                <StockTable
                  stocks={tableRows}
                  showShariah={!shariahOnly}
                  onSelect={setSelected}
                />
              </Box>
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
          Data: Yahoo Finance (prices, analyst actions, estimates){data?.filings?.covered ? " · SEC EDGAR (company financials and filings)" : ""} · Reuters,
          Bloomberg, WSJ, FT, AP, CNBC, Barron&apos;s, MarketWatch (news; Yahoo Finance headlines where they have few){data?.model?.trainedThrough ? ` · Model retrained each trading day on ${data.model.trainedRows?.toLocaleString()} stock-days through ${data.model.trainedThrough}` : ""}{" "}
          · Live info refreshed every 30 minutes · Prices every 5 minutes
        </Typography>
      </Box>

      {selectedStock && (
        <StockDialog
          stock={selectedStock}
          model={data.model}
          fresh={data.freshInfo}
          onClose={() => setSelected(null)}
        />
      )}
    </ThemeProvider>
  );
}
