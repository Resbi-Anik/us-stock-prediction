import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { alpha, useTheme } from "@mui/material/styles";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Alert from "@mui/material/Alert";
import Switch from "@mui/material/Switch";
import CircularProgress from "@mui/material/CircularProgress";
import LinearProgress from "@mui/material/LinearProgress";
import ButtonBase from "@mui/material/ButtonBase";
import useMediaQuery from "@mui/material/useMediaQuery";
import RefreshIcon from "@mui/icons-material/Refresh";
import DarkModeIcon from "@mui/icons-material/DarkMode";
import LightModeIcon from "@mui/icons-material/LightMode";
import ShowChartIcon from "@mui/icons-material/ShowChart";
import ArticleIcon from "@mui/icons-material/ArticleOutlined";
import ListIcon from "@mui/icons-material/FormatListBulleted";
import CalendarIcon from "@mui/icons-material/CalendarMonthOutlined";
import PracticeIcon from "@mui/icons-material/SchoolOutlined";
import TableIcon from "@mui/icons-material/TableChartOutlined";
import SwapVertIcon from "@mui/icons-material/SwapVert";
import WarningIcon from "@mui/icons-material/WarningAmberRounded";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import SummaryCard from "./components/SummaryCard.jsx";
import ModelReliabilityCard from "./components/ModelReliabilityCard.jsx";
import TrackRecordCard from "./components/TrackRecordCard.jsx";
import StockList from "./components/StockList.jsx";
import AllStocks from "./components/AllStocks.jsx";
import StockDialog from "./components/StockDialog.jsx";
import Briefing from "./components/Briefing.jsx";
import { MoveNotes } from "./components/MoveMarks.jsx";
import NewsCard from "./components/NewsCard.jsx";
import { dayLabel, marketStateLabel } from "./format.js";
import StockSearch from "./components/StockSearch.jsx";
import FallenNote from "./components/FallenNote.jsx";
import FieldSelect from "./components/FieldSelect.jsx";
import StressTest from "./components/StressTest.jsx";
import { atCost, basketPicks, mixedRisk, patientOf, shared, testedOrder } from "./basket.js";
import { FALLEN, FOLLOWING, inField, rankAndTier, buildSummary, searchStocks } from "./summary.js";
import { saved } from "./saved.js";
import More from "./components/More.jsx";
import AccountMenu from "./components/AccountMenu.jsx";
import Holdings from "./components/Holdings.jsx";
import Changes from "./components/Changes.jsx";
import { changesSince, remember, resultsSoon } from "./changes.js";
import { gradesOf } from "./grades.js";
import { getFollowed, saveFollow } from "./follow.js";
import { callsOf } from "./call.js";
import { getPriceAlerts, savePriceAlert } from "./own.js";
import { Reached, Waiting } from "./components/PriceAlert.jsx";
import { keepPush } from "./push.js";
import ResultsCalendar from "./components/ResultsCalendar.jsx";
import Practice from "./components/Practice.jsx";
import Guide from "./components/Guide.jsx";
import { getHoldings, saveHoldings, saveTrades, plan } from "./holdings.js";

const AUTO_REFRESH_SECONDS = 5 * 60;
// side by side only where there is room for it, in both directions
const PANES = "(min-width:1000px) and (min-height:600px)";
const THREE_PANES = "(min-width:1800px) and (min-height:600px)";
// clear of the notch when a phone is held sideways
const sides = { pl: "max(16px, env(safe-area-inset-left))", pr: "max(16px, env(safe-area-inset-right))" };
const PARTIAL_REFRESH_SECONDS = 20; // while news or filings are still being fetched
const LIVE_FOR_MS = 10 * 60 * 1000; // older than this is no longer "live"

const RETRY_SECONDS = 60; // after a failed update
const REQUEST_TIMEOUT_MS = 120 * 1000; // a sleeping server needs up to a minute to start

const SEEN = "rankingsSeen"; // the two rankings of changes.js
function seenBefore() {
  try {
    return JSON.parse(saved.get(SEEN));
  } catch {
    return null;
  }
}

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

const PAGES = [
  { key: "briefing", label: "Briefing", Icon: ArticleIcon },
  { key: "stocks", label: "Stocks", Icon: ListIcon },
  { key: "compare", label: "Compare", Icon: TableIcon },
  { key: "results", label: "Results", Icon: CalendarIcon },
  { key: "practice", label: "Practice", Icon: PracticeIcon },
];
/** The pages: in the header, or as a bar along the bottom of a phone. */
function Nav({ pages, value, onChange, bottom }) {
  return (
    <Box
      component="nav"
      aria-label="Pages"
      sx={bottom
        ? { position: "fixed", insetInline: 0, bottom: 0, zIndex: 20, display: "flex", bgcolor: "background.default", borderTop: 1, borderColor: "divider", pb: "env(safe-area-inset-bottom)" }
        : { display: "flex", gap: 0.5 }}
    >
      {pages.map(({ key, label, Icon }) => {
        const active = key === value;
        return (
          <ButtonBase
            key={key}
            onClick={() => onChange(key)}
            aria-current={active ? "page" : undefined}
            sx={{
              fontSize: bottom ? "0.75rem" : "0.88rem", fontWeight: 600, color: active ? (bottom ? "primary.main" : "text.primary") : "text.secondary",
              ...(bottom
                ? { flex: 1, flexDirection: "column", gap: 0.2, height: 58, "&.Mui-focusVisible": { outlineOffset: "-3px" } }
                : { px: 1.5, height: 36, borderRadius: "9px", bgcolor: active ? "action.selected" : undefined, "&:hover": { bgcolor: active ? "action.selected" : "action.hover" } }),
            }}
          >
            {bottom && <Icon sx={{ fontSize: 22 }} />}
            {label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

const whenLabel = (iso) =>
  new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });

/**
 * The app, for someone who is signed in (Root.jsx decides that and owns the theme).
 * user: { email, name }, or null where the server runs without sign-in.
 */
export default function App({ mode, onToggleMode, user, mail, onSignOut, onRemoved, onSignedOut }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [nextAt, setNextAt] = useState(() => Date.now() + AUTO_REFRESH_SECONDS * 1000);
  const [, setMinute] = useState(0);
  const [shariahOnly, setShariahOnly] = useState(
    () => saved.get("shariahOnly") === "1",
  );
  // what a trade costs this reader, in hundredths of a percent: the basket test is shown at it (null: as tested)
  const [costBps, setCostBps] = useState(() => Number(saved.get("costBps")) || null);
  const chooseCost = (bps) => {
    saved.set("costBps", String(bps));
    setCostBps(bps);
  };
  const [selected, setSelected] = useState(() => window.history.state?.detail || null); // symbol shown in the detail dialog
  const [view, setView] = useState("picks"); // which stocks the side list shows: "picks" or "all"
  const [weakest, setWeakest] = useState(false); // the whole ranking from its other end
  const [query, setQuery] = useState("");
  const [fieldChosen, setField] = useState(""); // a sector, a field of one or FALLEN, "" = all
  const [page, setPage] = useState("briefing"); // a key of PAGES
  const phone = useMediaQuery("(max-width:599px)", { noSsr: true });
  const narrow = useMediaQuery("(max-width:819px)", { noSsr: true }); // no room for the pages in the header
  const [guiding, setGuiding] = useState(() => saved.get("guideSeen") !== "1");
  const closeGuide = () => {
    saved.set("guideSeen", "1");
    setGuiding(false);
  };
  const panes = useMediaQuery(PANES, { noSsr: true });
  const three = useMediaQuery(THREE_PANES, { noSsr: true });
  const loadingRef = useRef(false);

  const theme = useTheme();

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
      // the session ran out, or was ended elsewhere: back to the sign-in page
      if (res.status === 401) return onSignedOut();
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
  }, [onSignedOut]);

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

  // what the reader holds is kept with the account; its returns move with the prices, so it is read again with each scan
  const [book, setBook] = useState(null); // { holdings, sold, risk }, null until the server has answered
  const holdings = book?.holdings;
  const empty = !!book && !book.holdings.length && !book.sold.length;
  const noneHeld = holdings?.length === 0;
  const booksAsked = useRef(0); // only the answer to the latest request counts: a change is not undone by an older reading
  useEffect(() => {
    if (!madeAt || empty) return;
    const mine = ++booksAsked.current;
    getHoldings().then((b) => mine === booksAsked.current && setBook(b), (e) => e.signedOut && onSignedOut());
  }, [madeAt, empty, onSignedOut]);
  /** Runs a change (saveHoldings or saveTrades), shows what the server made of it and gives it back. */
  const change = useCallback(async (request) => {
    const mine = ++booksAsked.current;
    try {
      const b = await request;
      if (mine === booksAsked.current) setBook(b);
      return b;
    } catch (e) {
      if (e.signedOut) onSignedOut();
      if (e.changed) {
        const latest = ++booksAsked.current;
        await getHoldings().then((b) => latest === booksAsked.current && setBook(b), () => {});
        setListNote(null); // its Undo would bring back lists from before the other change
      }
      throw e; // shown where the change was asked for
    }
  }, [onSignedOut]);
  const held = useMemo(() => new Set(holdings?.map((h) => h.symbol)), [holdings]);
  const [follows, setFollows] = useState(null); // symbols, null until the server has answered
  const followsAsked = useRef(0);
  useEffect(() => {
    if (!madeAt || follows) return;
    const mine = ++followsAsked.current;
    getFollowed().then((list) => mine === followsAsked.current && setFollows(list), (e) => e.signedOut && onSignedOut());
  }, [madeAt, follows, onSignedOut]);
  const changeFollow = async (symbol, on) => {
    const mine = ++followsAsked.current;
    try {
      const list = await saveFollow(symbol, on);
      if (mine === followsAsked.current) setFollows(list);
    } catch (e) {
      if (e.signedOut) onSignedOut();
      throw e; // shown beside the button
    }
  };
  useEffect(() => {
    keepPush().catch(() => {});
  }, []);
  const [priceAlerts, setPriceAlerts] = useState(null); // null until the server has answered
  const alertsAsked = useRef(0);
  useEffect(() => {
    if (!madeAt) return;
    const mine = ++alertsAsked.current;
    getPriceAlerts().then((a) => mine === alertsAsked.current && setPriceAlerts(a.alerts), (e) => e.signedOut && onSignedOut());
  }, [madeAt, onSignedOut]);
  const changePriceAlert = async (what) => {
    const mine = ++alertsAsked.current;
    try {
      const { alerts } = await savePriceAlert(what);
      if (mine === alertsAsked.current) setPriceAlerts(alerts);
    } catch (e) {
      if (e.signedOut) onSignedOut();
      throw e; // shown beside the button
    }
  };
  // a change made in the list itself: what it says afterwards, { error } or { text, back: both lists before, for Undo }
  const [listNote, setListNote] = useState(null);
  const [listBusy, setListBusy] = useState(false);
  // an Undo is for the lists as this change left them: not over what another device did since
  const undoTo = (back, { version }) => ({ ...back, version });
  /** The same, with an Undo; a failure is shown above the list. */
  const changeInList = async (request, text) => {
    const back = book;
    setListBusy(true);
    try {
      const after = await change(request);
      setListNote(text ? { text, back: undoTo(back, after) } : null);
    } catch (e) {
      setListNote({ error: e.message });
    }
    setListBusy(false);
  };
  /** ... or in the form it was asked for in. */
  const changeInForm = (request, text) => {
    const back = book;
    return change(request).then((after) => setListNote({ text, back: undoTo(back, after) }));
  };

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
  const opener = useRef(null); // what a stock was opened from, to give the keyboard back to it
  const openDetail = useCallback((symbol) => {
    opener.current = document.activeElement;
    // going from one open stock to the next is not another step for the Back button
    window.history[window.history.state?.detail ? "replaceState" : "pushState"]({ detail: symbol }, "");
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
    const mine = new Set(follows);
    return rankAndTier(visible).map((s) => (mine.has(s.symbol) ? { ...s, followed: true } : s));
  }, [data, shariahOnly, follows]);
  const grades = useMemo(() => data && gradesOf(data.stocks), [data]);
  // without a rank: too new, or off the list, which only someone who has to do with it is shown
  const unranked = useMemo(() => {
    const mine = new Set([...held, ...(follows || [])]);
    return (data?.unranked || [])
      .filter((s) => !shariahOnly && (!s.unranked.left || mine.has(s.symbol)))
      .map((s) => ({ ...s, verdict: s.unranked.left ? "LEFT" : "NEW", followed: !!follows?.includes(s.symbol) }))
      .sort((a, b) => a.verdict.localeCompare(b.verdict) * -1 || a.symbol.localeCompare(b.symbol));
  }, [data, shariahOnly, follows, held]);
  const everything = useMemo(() => [...ranked, ...unranked], [ranked, unranked]);

  // what changed since the trading day this browser showed before: all stocks are remembered, whatever is filtered
  const [memory, setMemory] = useState(seenBefore);
  const ranking = useMemo(
    // a history without dividends ranks a little differently: not to be compared with one that has them
    () => data && !data.backupPrices?.noDividends && { day: data.asOf, rankingId: data.rankingId, order: testedOrder(data.stocks).map((s) => s.symbol) },
    [data],
  );
  useEffect(() => {
    if (!ranking) return;
    // read again: another tab may have shown a newer one
    const next = remember(seenBefore(), ranking);
    saved.set(SEEN, JSON.stringify(next));
    setMemory(next);
  }, [ranking]);

  const summary = data ? buildSummary(ranked) : null;
  // a detail stays open, with its last figures, if an update leaves its stock out
  const lastShown = useRef(null);
  const pick = (list) => list.find((s) => s.symbol === selected);
  // Forward can reopen a stock the Shariah filter hides: show it as ranked among all
  const current = selected && data ? pick(everything) || pick(rankAndTier(data.stocks)) || pick(data.unranked || []) : null;
  if (current) lastShown.current = current;
  const selectedStock = current || (selected && lastShown.current?.symbol === selected ? lastShown.current : null);
  // a detail restored by a reload, whose stock is not in the answer: forget it
  const gone = !!(selected && data && !selectedStock);
  useEffect(() => {
    if (!gone) return;
    window.history.replaceState(null, "");
    setSelected(null);
  }, [gone]);

  // the tested routine, applied to what is held: looked at a month after buying, kept while it still ranks high
  const basket = useMemo(() => atCost(data?.model.basket, costBps), [data?.model.basket, costBps]);
  const n = basket?.n;
  const horizon = data?.horizonDays;
  const keepTop = basket && (patientOf(basket)?.top ?? n);
  const rule = useMemo(() => (n ? { horizon, n, keepTop } : null), [horizon, n, keepTop]);
  const order = useMemo(() => testedOrder(ranked).map((s) => s.symbol), [ranked]);
  const holdingPlan = useMemo(() => holdings && plan(holdings, order, rule), [holdings, order, rule]);
  // the same routine as one word a stock: none while a basket cannot be formed (as in basketPicks), nor
  // before it is known what is held, or a stock to sell could say Buy
  const calls = useMemo(() => callsOf(order, holdingPlan && order.length >= 3 ? rule : null, holdingPlan?.rows), [order, rule, holdingPlan]);

  const mine = useMemo(() => new Set([...held, ...(follows || [])]), [held, follows]);
  const changes = useMemo(
    () => (ranking && basket ? changesSince(memory?.base, ranking, { shown: new Set(ranked.map((s) => s.symbol)), mine, n: basket.n }) : null),
    [memory, ranking, ranked, mine, basket?.n],
  );

  // a look day is noticed from another tab as well
  const toSell = holdingPlan?.sell.length || 0;
  useEffect(() => {
    document.title = (toSell ? `(${toSell}) ` : "") + "Stock Radar";
  }, [toSell]);
  const stockOf = useMemo(() => {
    const by = new Map([...(data?.unranked || []), ...(data?.stocks || [])].map((s) => [s.symbol, s]));
    return (symbol) => by.get(symbol);
  }, [data]);

  const failed = !!error || (!!data?.stale && data.staleReason !== "refreshing");
  const old = data && (failed || Date.now() - Date.parse(data.generatedAt) > LIVE_FOR_MS);
  const live = data?.marketState === "open" && !old;

  // with two panes the details take the place of the page; come back to where it was
  const shownPage = panes && page === "stocks" ? "briefing" : page; // there the list is always beside the page
  const comparing = shownPage === "compare";
  const covered = panes && !three && !comparing && !!selectedStock;
  const pagePane = useRef(null);
  const pageScroll = useRef(0);
  useLayoutEffect(() => {
    if (!covered && pagePane.current) pagePane.current.scrollTop = pageScroll.current;
  }, [covered]);
  const showPage = (next) => {
    if (next !== shownPage) {
      pageScroll.current = 0;
      if (pagePane.current) pagePane.current.scrollTop = 0;
      if (!panes) window.scrollTo(0, 0);
    }
    setPage(next);
    if (covered || (selectedStock && panes && !three && next !== shownPage)) closeDetail(); // it would cover the page asked for
  };

  // the keyboard follows: into the pane when it hides what was clicked, and back again after closing
  const detailPane = useRef(null);
  const wasOpen = useRef(null);
  const openSymbol = selectedStock?.symbol || null;
  useEffect(() => {
    const before = wasOpen.current;
    wasOpen.current = openSymbol;
    if (!panes) return;
    if (openSymbol) {
      if (covered && pagePane.current?.contains(opener.current)) detailPane.current?.focus({ preventScroll: true });
    } else if (before && document.activeElement === document.body) {
      const row = document.querySelector(`[data-row="${CSS.escape(before)}"]`);
      (row || (opener.current?.isConnected ? opener.current : pagePane.current))?.focus({ preventScroll: true });
    }
  }, [openSymbol, panes, covered]);
  const inPane = panes && !!selectedStock;
  const onEscape = (e) => {
    if (e.key === "Escape" && inPane && e.target.tagName !== "INPUT") closeDetail();
  };

  // a stock the Shariah filter hides has its place among all, as its rank has
  const selectedCall = selectedStock && (calls.get(selectedStock.symbol) || callsOf(testedOrder(data.stocks).map((s) => s.symbol), holdingPlan && rule, holdingPlan?.rows).get(selectedStock.symbol));
  const priceDay = data && (data.liveBar ? "price during trading" : `close of ${dayLabel(data.asOf)}`);
  const detail = selectedStock && (
    <StockDialog
      inline={panes}
      stock={selectedStock}
      model={data.model}
      fresh={data.freshInfo}
      stalePrice={data.stalePrices?.includes(selectedStock.symbol)}
      leftOut={![...data.stocks, ...(data.unranked || [])].some((s) => s.symbol === selectedStock.symbol)}
      priceDay={priceDay}
      asOf={data.asOf}
      grades={grades.get(selectedStock.symbol)}
      call={selectedCall?.call && {
        ...selectedCall,
        rule,
        basket,
        holding: holdingPlan.rows.find((h) => h.symbol === selectedStock.symbol) || null,
        look: { buyDay: data.buyDay, reviewDay: data.reviewDay },
        replaceBy: holdingPlan.replacements.slice(holdingPlan.sell.indexOf(selectedStock.symbol)).slice(0, 1),
        none: noneHeld,
        nextDay: holdingPlan.nextDay,
        filtered: shariahOnly && calls.has(selectedStock.symbol),
      }}
      follow={follows && { on: follows.includes(selectedStock.symbol), onChange: (on) => changeFollow(selectedStock.symbol, on) }}
      alert={priceAlerts && { alerts: priceAlerts.filter((a) => a.symbol === selectedStock.symbol), onChange: changePriceAlert }}
      insiders={!!data.filings?.enabled}
      hold={holdings && {
        holding: holdingPlan.rows.find((h) => h.symbol === selectedStock.symbol) || null,
        asOf: data.asOf,
        // a change made here leaves nothing in the list to take back
        onSave: (day, price, shares) =>
          change(saveHoldings({ version: book.version, holdings: [...holdings.filter((h) => h.symbol !== selectedStock.symbol), { symbol: selectedStock.symbol, day, price, shares }] })).then(() => setListNote(null)),
        onRemove: () => change(saveHoldings({ version: book.version, holdings: holdings.filter((h) => h.symbol !== selectedStock.symbol) })).then(() => setListNote(null)),
      }}
      onClose={closeDetail}
    />
  );

  // full-width lines under the header, for what must not be missed
  const notice = { borderRadius: 0, py: 0, alignItems: "center", fontSize: "0.82rem", borderBottom: 1, borderColor: "divider", ...sides, "& .MuiAlert-message": { py: 0.8 } };
  const messages = (
    <>
      {error && !loading && (
        <Alert severity="error" sx={notice}>
          {data
            ? `Prices could not be updated since ${whenLabel(data.generatedAt)} (${error}). Do not rely on them as current.`
            : `Could not load market data (${error}). Check your connection and retry.`}
        </Alert>
      )}
      {data?.stale && !loading && (
        <Alert severity="info" sx={notice}>
          Showing the last good scan from{" "}
          {whenLabel(data.generatedAt)} —{" "}
          {data.staleReason === "refreshing"
            ? "a fresh one is still being computed."
            : `the latest refresh failed (${data.staleReason}).`}
        </Alert>
      )}
      {data?.failed?.length > 0 && !loading && (
        <Alert severity="info" sx={notice}>
          No current price data for {data.failed.join(", ")} — left out of
          this ranking.
        </Alert>
      )}
      {data?.backupPrices && !loading && (data.backupPrices.noDividends || data.backupPrices.symbols.length > data.scanned / 5) && (
        <Alert severity="info" sx={notice}>
          Yahoo Finance is not answering, so prices come from the backup source, {data.backupPrices.source}.
          {data.backupPrices.noDividends && " Its history leaves out dividends, so ranks can differ slightly, and this ranking is not added to the track record."}
        </Alert>
      )}
      {data?.freshInfo?.loading && !loading && (
        <Alert severity="info" sx={notice}>
          News and analyst data are still loading. This page will update by itself.
        </Alert>
      )}
      {data?.stalePrices?.length > 0 && !loading && (
        <Alert severity="warning" sx={notice}>
          The price of {data.stalePrices.join(", ")} could not be updated with the others and may be out of date.
        </Alert>
      )}
    </>
  );

  const footer = (
    <Typography
      sx={{
        fontSize: "0.75rem",
        color: "text.secondary",
        mt: 5,
        py: 2,
        borderTop: 1,
        borderColor: "divider",
        maxWidth: "110ch",
      }}
    >
      Data: Yahoo Finance (prices, with {data?.backupPrices?.source || "CNBC"} as backup{data?.freshInfo?.coverage?.analyst ? ", analyst actions, estimates" : data?.freshInfo?.ratingsCopy ? "; analyst ratings and dates of results copied once a trading day" : ""}){data?.filings?.covered ? " · SEC EDGAR (company financials and filings)" : ""} · Reuters,
      Bloomberg, WSJ, FT, AP, CNBC, Barron&apos;s, MarketWatch (news; Yahoo Finance headlines where they have few){data?.model?.trainedThrough ? ` · Model retrained each trading day on ${data.model.trainedRows?.toLocaleString()} stock-days through ${data.model.trainedThrough}` : ""}{" "}
      · Live info refreshed every 30 minutes · Prices every 5 minutes{data ? `, last ${whenLabel(data.generatedAt)}` : ""}
    </Typography>
  );

  const found = data ? basketPicks(ranked, basket) : null;
  // narrowed after ranking, so a stock keeps its rank among all
  const field = fieldChosen === FOLLOWING || everything.some((s) => inField(s, fieldChosen)) ? fieldChosen : ""; // the Shariah filter may leave it empty
  const inChoice = (list) => (field ? list.filter((s) => inField(s, field)) : list);
  const listed = inChoice(ranked);
  const unlisted = inChoice(unranked); // after the others, in every list
  const fieldSelect = data && <FieldSelect stocks={everything} followed={follows && everything.filter((s) => s.followed).length} value={field} onChange={setField} sx={comparing ? { flex: "0 1 230px", minWidth: 150 } : undefined} />;
  const search = data && <StockSearch query={query} onQuery={setQuery} stocks={[...listed, ...unlisted]} ranked={everything} field={field} all={[...data.stocks, ...(data.unranked || []).filter((s) => !s.unranked.left || mine.has(s.symbol))]} failed={data.failed} onSelect={openDetail} />;
  const shariahSwitch = (
    <Box component="label" sx={{ flex: "0 1 auto", minHeight: { xs: 44, md: comparing ? 44 : 36 }, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, cursor: "pointer" }}>
      <Box>
        <Box sx={{ fontSize: "0.85rem", fontWeight: 600, lineHeight: 1.3 }}>☪ Shariah-compliant only</Box>
        {shariahOnly && <Box sx={{ fontSize: "0.75rem", color: "text.secondary", lineHeight: 1.3 }}>held on 31 Dec 2026 by the Shariah fund SPUS, which screens S&P 500 companies only; verify with Zoya or Musaffa</Box>}
      </Box>
      <Switch size="small" checked={shariahOnly} onChange={toggleShariah} color="success" slotProps={{ input: { "aria-label": "Show Shariah-compliant stocks only" } }} />
    </Box>
  );
  const noteText = { fontSize: "0.78rem", lineHeight: 1.5, color: "text.secondary", display: "grid", gap: 0.4 };
  const followNote = field === FOLLOWING && !listed.length && !unlisted.length && (
    <Box>{follows?.length ? "The Shariah filter hides the stocks you follow." : "You follow no stock yet. Open one and choose Follow: it is then listed here, and the Briefing says when it moves far or its results are due."}</Box>
  );
  const picksNote = found && <Box>Judge these as a group{shariahOnly ? "" : ", as tested"}. {shared(found.picks)}</Box>;

  // the one list: the tested picks, or everything by rank, or one field, or what was searched for
  const typed = query.trim();
  const onlyPicks = panes && !!found && view === "picks" && !typed && !field;
  const inOrder = [...(weakest ? [...listed].reverse() : listed), ...unlisted];
  const rows = typed ? searchStocks([...listed, ...unlisted], query) : onlyPicks ? found.picks : inOrder;
  const listHead = data && (
    <>
      {fieldSelect}
      {panes && found && !typed && !field && (
        <ToggleButtonGroup exclusive fullWidth value={view} onChange={(e, next) => next && setView(next)} aria-label="Stocks to list">
          <ToggleButton value="picks">Top {found.picks.length} picks</ToggleButton>
          <ToggleButton value="all">All {everything.length}</ToggleButton>
        </ToggleButtonGroup>
      )}
      {shariahSwitch}
      <Box sx={noteText}>
        {onlyPicks
          ? picksNote
          : !typed && !followNote && (
              <Box>
                {field ? `${listed.length} of ${ranked.length} stocks` : `${ranked.length} stocks`} by rank for the next month{data.freshInfo?.blendWeight > 0 && ", with a small untested live adjustment"}{unlisted.length > 0 && `, then ${unlisted.length} without a rank`}.{" "}
                <ButtonBase onClick={() => setWeakest(!weakest)} sx={{ fontSize: "inherit", fontWeight: 600, color: "primary.main", verticalAlign: "baseline", borderRadius: "4px" }}>
                  <SwapVertIcon sx={{ fontSize: 16, mr: 0.2 }} />
                  {weakest ? "Strongest first" : "Weakest first"}
                </ButtonBase>
              </Box>
            )}
        {field === FALLEN && <FallenNote />}
        {followNote}
        <MoveNotes stocks={rows} />
      </Box>
    </>
  );
  const list = <StockList stocks={rows} selected={selectedStock?.symbol} onSelect={openDetail} ranks={!onlyPicks} groups={!onlyPicks && !typed} risk={onlyPicks && mixedRisk(rows)} held={held} calls={onlyPicks ? null : calls} fromHigh={field === FALLEN} />;

  const briefing = data && (
    <>
      {priceAlerts && <Reached alerts={priceAlerts} onOpen={openDetail} onChange={changePriceAlert} />}
      <Briefing found={found} basket={basket} onCost={chooseCost} filtered={shariahOnly} tested={data.tested} look={data.reviewDay && { buyDay: data.buyDay, reviewDay: data.reviewDay, days: data.horizonDays }} />
      {found && <Changes changes={changes} soon={resultsSoon(everything, mine)} n={basket.n} any={mine.size > 0} onOpen={openDetail} />}
      <Holdings
        plan={holdingPlan}
        sold={book?.sold || []}
        risk={book?.risk}
        waiting={book?.waiting}
        rule={rule}
        total={ranked.length}
        filtered={shariahOnly}
        stockOf={stockOf}
        orders={found && { picks: found.picks.map(({ symbol, price }) => ({ symbol, price })), costBps: basket.costBps, priceDay: data.liveBar ? "the prices on this page" : `the ${priceDay}` }}
        asOf={data.asOf}
        live={live && data.liveBar}
        error={listNote?.error}
        busy={listBusy}
        stamp={book}
        undo={listNote?.back && { text: listNote.text, run: () => changeInList(saveHoldings(listNote.back)) }}
        buyAll={found && noneHeld && {
          n: found.picks.length,
          day: data.asOf,
          run: () => changeInList(saveTrades({ buy: found.picks.map((s) => ({ symbol: s.symbol, day: data.asOf })) }), `${found.picks.length} stocks marked as bought.`),
        }}
        onOpen={openDetail}
        onSell={(h, sale) => changeInForm(saveTrades({ sell: [{ symbol: h.symbol, ...sale }] }), `Sale of ${h.symbol} recorded.`)}
        onDrop={(h) => changeInForm(saveHoldings({ version: book.version, holdings: holdings.filter((x) => x.symbol !== h.symbol) }), `${h.symbol} taken off the list.`)}
        onPlaced={(list) => {
          const of = (side) => list.filter((o) => o.side === side).map(({ symbol, shares, price }) => ({ symbol, day: data.asOf, price, shares }));
          changeInList(saveTrades({ sell: of("Sell"), buy: of("Buy") }), `${list.length} orders recorded at the prices shown. If you got other prices, choose Undo and enter each one yourself.`);
        }}
        onForget={(i) => changeInList(saveHoldings({ version: book.version, holdings, sold: book.sold.filter((_, j) => j !== i) }), "Sale removed from the record.")}
      />
      {priceAlerts && <Waiting alerts={priceAlerts} stockOf={stockOf} onOpen={openDetail} onChange={changePriceAlert} />}
      <StressTest holdings={holdings} picks={found?.picks} stockOf={stockOf} falls={data.market?.falls} />
      {/* beside the page on wide screens */}
      {!panes && found && (
        <Box component="section" sx={{ mt: 4 }}>
          <Typography variant="h2" sx={{ mb: 0.6 }}>The top {found.picks.length} picks</Typography>
          <Box sx={noteText}>
            {picksNote}
            <MoveNotes stocks={found.picks} />
          </Box>
          <Box sx={{ mx: -2, mt: 1 }}>
            <StockList stocks={found.picks} onSelect={openDetail} risk={mixedRisk(found.picks)} held={held} />
          </Box>
        </Box>
      )}
      <Box sx={{ mt: 5, display: "grid", columnGap: 5, rowGap: 4, alignItems: "start", gridTemplateColumns: { "@": "minmax(0, 1fr)", "@760": "repeat(2, minmax(0, 1fr))", "@1400": "repeat(4, minmax(0, 1fr))" }, "& > div": { display: "grid", gap: 4, minWidth: 0 } }}>
        <Box sx={{ gridColumn: { "@1400": "span 2" }, gridTemplateColumns: { "@1400": "repeat(2, minmax(0, 1fr))" }, columnGap: 5 }}>
          <SummaryCard summary={summary} scanned={ranked.length} market={data.market} />
          <NewsCard news={data.news} loading={data.freshInfo?.loading} />
        </Box>
        <Box sx={{ gridColumn: { "@1400": "span 2" }, gridTemplateColumns: { "@1400": "repeat(2, minmax(0, 1fr))" }, columnGap: 5 }}>
          <ModelReliabilityCard model={data.model} fresh={data.freshInfo} study={data.news?.study} filings={data.filings} track={data.trackRecord} />
          <TrackRecordCard track={{ ...data.trackRecord, basket: atCost(data.trackRecord.basket, costBps) }} horizonDays={data.horizonDays} />
        </Box>
      </Box>
      {footer}
    </>
  );
  const compare = data && (
    <AllStocks
      stocks={everything}
      calls={calls}
      query={query}
      field={field}
      search={search}
      fieldSelect={fieldSelect}
      filter={shariahSwitch}
      notes={<>{field === FALLEN && <FallenNote />}{followNote}<MoveNotes stocks={everything} /></>}
      showShariah={!shariahOnly}
      selected={selectedStock?.symbol}
      onSelect={openDetail}
      fill={panes}
    />
  );

  const results = data && <ResultsCalendar stocks={everything} mine={mine} today={new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })} onOpen={openDetail} />;
  const practice = data && (
    <Practice order={order} newOnes={(data.unranked || []).filter((s) => !s.unranked.left).map((s) => s.symbol)} rule={rule} picks={found?.picks} stockOf={stockOf} filtered={shariahOnly} stamp={data.generatedAt} priceDay={data.liveBar ? "the latest price" : `the ${priceDay}`} onOpen={openDetail} onSignedOut={onSignedOut} />
  );
  const pageShown = { compare, results, practice }[shownPage] || briefing;

  const pane = { minHeight: 0, minWidth: 0, overflowY: "auto", overscrollBehavior: "contain" };
  const side = { ...pane, bgcolor: "surface.side", borderRight: 1, borderColor: "divider" };
  const fixed = panes && !!data && !loading; // the window itself does not scroll, only the panes
  const columns = comparing
    ? selectedStock ? "minmax(0, 1fr) minmax(460px, 42%)" : "minmax(0, 1fr)"
    : three && selectedStock ? "340px minmax(0, 1fr) minmax(560px, 32%)" : "clamp(300px, 26%, 350px) minmax(0, 1fr)";
  const status = !data
    ? loading ? "Scanning US stocks…" : "Update failed"
    : old
      ? `Prices from ${whenLabel(data.generatedAt)}, ${failed ? "update failed" : "being updated"}`
      : `${marketStateLabel(data.marketState, data.liveBar)}, ${dayLabel(data.asOf)}`;
  const nav = data && !loading && <Nav pages={panes ? PAGES.filter((x) => x.key !== "stocks") : PAGES} value={covered ? null : shownPage} onChange={showPage} bottom={narrow} />;

  return (
      <Box onKeyDown={onEscape} sx={fixed ? { height: "100dvh", display: "flex", flexDirection: "column", overflow: "hidden" } : undefined}>
        <Box
          component="header"
          sx={{
            position: "sticky",
            top: 0,
            zIndex: 20,
            flexShrink: 0,
            backdropFilter: "blur(14px)",
            WebkitBackdropFilter: "blur(14px)",
            bgcolor: alpha(theme.palette.background.default, 0.9),
            borderBottom: 1,
            borderColor: "divider",
          }}
        >
          <Box sx={{ ...sides, minHeight: 56, display: "flex", alignItems: "center", gap: { xs: 1, md: 3 } }}>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="h1" sx={{ display: "flex", alignItems: "center", gap: 0.7, whiteSpace: "nowrap" }}>
                <ShowChartIcon color="primary" sx={{ fontSize: 20 }} />
                Stock Radar
              </Typography>
              <Typography sx={{ fontSize: "0.75rem", color: "text.secondary", lineHeight: 1.35 }}>
                {live && <Box component="span" sx={{ display: "inline-block", width: 7, height: 7, borderRadius: "50%", bgcolor: "success.main", mr: 0.6 }} />}
                {status}
              </Typography>
            </Box>
            {!narrow && nav}
            <Box sx={{ ml: "auto", display: "flex", alignItems: "center", gap: 0.5 }}>
              <IconButton onClick={onToggleMode} aria-label={`Switch to ${mode === "light" ? "dark" : "light"} theme`}>
                {mode === "light" ? <DarkModeIcon fontSize="small" /> : <LightModeIcon fontSize="small" />}
              </IconButton>
              {/* the countdown to the next update sits on the button that does it now */}
              <Button
                color="inherit"
                onClick={() => load(!!data)}
                disabled={loading || refreshing}
                aria-label="Refresh"
                title="Refresh now. The time is until the next automatic update."
                sx={{ minWidth: 40, height: 36, px: 1.2, fontSize: "0.82rem", fontVariantNumeric: "tabular-nums", bgcolor: "action.hover" }}
              >
                <RefreshIcon fontSize="small" />
                {!phone && !loading && <Box component="span" sx={{ ml: 0.7 }}>{refreshing ? "Updating…" : <>{failed && "Retry "}<Countdown until={nextAt} /></>}</Box>}
              </Button>
              <AccountMenu user={user} mail={mail} resultsKnown={!!data?.stocks?.some((s) => s.earningsInDays != null)} onSignOut={onSignOut} onRemoved={onRemoved} />
            </Box>
          </Box>
          {refreshing && <LinearProgress sx={{ height: 2 }} />}
        </Box>

        <Box sx={{ flexShrink: 0, ...(fixed && { maxHeight: "36dvh", overflowY: "auto" }) }}>
          <Alert severity="warning" icon={<WarningIcon fontSize="small" />} sx={{ ...notice, alignItems: "flex-start" }}>
            <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 2, alignItems: "baseline" }}>
              <span>
                <b>Not financial advice.</b> The measured edge is <b>small and may partly be luck</b>: even a top-ranked stock has only
                about a 50% chance of beating the average stock, and any one can lose a lot.
              </span>
              <More label="How to read this page" color="inherit" sx={{ mt: 0, "&[open]": { flexBasis: "100%" }, "&& > summary": { py: 0 } }}>
                <Box sx={{ maxWidth: "110ch" }}>
                  Educational tool. It ranks stocks against each other for the next month and shows what stocks at each rank actually
                  went on to do in a 7-year walk-forward test. A typical stock beats the average about 48% of the time. Any single
                  stock can land far from its prediction, and higher-risk stocks can fall much further.
                </Box>
              </More>
              <Button size="small" color="inherit" onClick={() => setGuiding(true)} sx={{ p: 0, minWidth: 0, fontSize: "0.8rem", fontWeight: 600, lineHeight: 1.5 }}>Guide</Button>
            </Box>
          </Alert>
          {messages}
        </Box>
        {guiding && (
          <Guide
            onClose={closeGuide}
            onPractice={() => {
              closeGuide();
              showPage("practice");
            }}
          />
        )}
        {loading && (
          <Box sx={{ textAlign: "center", py: 10, px: 2, color: "text.secondary" }}>
            <CircularProgress size={30} sx={{ mb: 1.5 }} />
            <Typography>Fetching market data, training the model &amp; validating out-of-sample…</Typography>
          </Box>
        )}

        {fixed && (
          <Box component="main" sx={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: columns, gridTemplateRows: "minmax(0, 1fr)" }}>
            {!comparing && (
              <Box component="section" aria-label="Stocks" sx={{ ...side, scrollPaddingTop: "80px" }}>
                <Box sx={{ position: "sticky", top: 0, zIndex: 2, bgcolor: "surface.side", pl: sides.pl, pr: 2, pt: 2, pb: 1 }}>{search}</Box>
                <Box sx={{ pl: sides.pl, pr: 2, pb: 1.2, display: "grid", gap: 1, borderBottom: 1, borderColor: "divider" }}>{listHead}</Box>
                {list}
              </Box>
            )}
            <Box
              ref={pagePane}
              onScroll={(e) => {
                if (!covered) pageScroll.current = e.currentTarget.scrollTop;
              }}
              tabIndex={0}
              role="region"
              aria-label={comparing ? "Compare all stocks" : PAGES.find((x) => x.key === shownPage).label}
              sx={{ ...pane, display: covered ? "none" : "block" }}
            >
              <Box sx={{ containerType: "inline-size", px: comparing ? 2 : { md: 4, xl: 5 }, pt: comparing ? 2 : 4, ...(comparing ? { height: "100%" } : { maxWidth: 2100 }) }}>
                {pageShown}
              </Box>
            </Box>
            {selectedStock && (
              <Box key={selectedStock.symbol} ref={detailPane} tabIndex={0} role="region" aria-label={`${selectedStock.symbol} details`} sx={{ ...pane, borderLeft: covered ? 0 : 1, borderColor: "divider" }}>
                <Box sx={{ maxWidth: 1240 }}>{detail}</Box>
              </Box>
            )}
          </Box>
        )}

        {!fixed && data && !loading && (
          <Box component="main" sx={{ ...sides, pt: 3, pb: narrow ? "calc(74px + env(safe-area-inset-bottom))" : "env(safe-area-inset-bottom)" }}>
            <Box sx={{ containerType: "inline-size", maxWidth: 1200, mx: "auto" }}>
              {shownPage !== "stocks" ? pageShown : (
                <>
                  <Box sx={{ display: "grid", gap: 1 }}>
                    {search}
                    {listHead}
                  </Box>
                  <Box sx={{ mx: -2, mt: 1 }}>{list}</Box>
                </>
              )}
            </Box>
            {detail}
          </Box>
        )}
        {narrow && nav}
      </Box>
  );
}
