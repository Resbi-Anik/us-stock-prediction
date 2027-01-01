import { useCallback, useEffect, useRef, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import GainsChart from "./GainsChart.jsx";
import More from "./More.jsx";
import { plan } from "../holdings.js";
import { getPractice, savePractice } from "../own.js";
import { dateLabel, fmtDollars, fmtPct, fmtPrice, fmtShares } from "../format.js";
import { deltaColor } from "../theme.js";

const soft = { fontSize: "0.85rem", color: "text.secondary" };
const note = { fontSize: "0.78rem", color: "text.secondary", lineHeight: 1.4 };

/** What the tested routine does with one of them. */
const saying = (r, rule) =>
  r.act === "sell" ? `Sell: rank ${r.place}, out of the top ${rule.keepTop}` : r.act ? `${r.act === "keep" ? "Keep" : "Nothing to do"} until ${dateLabel(r.reviewDay)}${r.place ? ` · rank ${r.place}` : ""}` : "Not ranked today";

/**
 * The tested routine with pretend money, on lists of their own (practice.js on
 * the server): nothing here touches what the reader really holds.
 *   newOnes      the symbols listed without a rank, which can be bought too
 *   order, rule  as plan (holdings.js) takes them;  picks  today's, or null
 *   stamp        changes with each scan: the prices are read again then
 *   priceDay     what the prices are: "close of 29 Dec"
 */
export default function Practice({ order, newOnes = [], rule, picks, stockOf, filtered, stamp, priceDay, onOpen, onSignedOut }) {
  const theme = useTheme();
  const [book, setBook] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [symbol, setSymbol] = useState("");
  const [amount, setAmount] = useState("");
  const [asking, setAsking] = useState(false); // whether to start again
  const asked = useRef(0); // only the answer to the latest request counts
  const [changes, setChanges] = useState(0);
  const run = useCallback(async (request) => {
    const mine = ++asked.current;
    try {
      const b = await request;
      if (mine === asked.current) {
        setBook(b);
        setError(null);
      }
      return true;
    } catch (e) {
      if (e.signedOut) onSignedOut();
      else if (mine === asked.current) setError(e.message);
      return false;
    }
  }, [onSignedOut]);
  useEffect(() => {
    run(getPractice());
  }, [run, stamp]);
  const change = async (what) => {
    setBusy(true);
    const done = await run(savePractice(what));
    if (done) setChanges((n) => n + 1);
    setBusy(false);
    return done;
  };

  const { rows, sell, replacements } = plan(book?.holdings || [], order, rule);
  // a stock without usable prices is counted at what it cost
  const worth = (h) => (h.cost ?? h.shares * h.price) + (h.gain ?? 0);
  const total = book && book.cash + book.holdings.reduce((a, h) => a + worth(h), 0);
  const gain = book && total - book.start;
  const begun = book && (book.holdings.length > 0 || book.sold.length > 0);
  const wanted = symbol.trim().toUpperCase();
  return (
    <Box component="section" sx={{ maxWidth: 900 }}>
      <Box sx={{ display: "inline-block", fontSize: "0.78rem", fontWeight: 650, color: "warning.main", border: 1, borderColor: "warning.main", borderRadius: "6px", px: 1, py: 0.2 }}>Pretend money</Box>
      <Typography component="h2" sx={{ fontSize: { "@": "1.6rem", "@600": "2rem" }, fontWeight: 680, letterSpacing: "-0.03em", lineHeight: 1.15, mt: 1 }}>
        {begun ? book.waiting ? "Loading prices…" : <>{fmtDollars(total)} <Box component="span" sx={{ fontSize: "0.6em", color: deltaColor(theme, gain) }}>{fmtDollars(gain, true)}</Box></> : "Practise without risk"}
      </Typography>
      {error && <Box role="alert" sx={{ mt: 1, fontSize: "0.85rem", color: "error.main" }}>{error}</Box>}
      {!book && !error && <Box role="status" sx={{ ...soft, mt: 1 }}>Loading…</Box>}
      {book?.waiting && begun && (
        <Box role="status" sx={{ ...soft, mt: 1, maxWidth: "72ch" }}>
          Your practice money is safe. The app has just started and is still loading prices: what it is worth now appears here by itself in a few minutes.
        </Box>
      )}
      {book && !(book.waiting && begun) && (
        <>
          <Typography sx={{ ...soft, mt: 1, maxWidth: "72ch" }}>
            {begun
              ? <>Started with {fmtDollars(book.start)}. {book.cash >= 0.01 ? `${fmtDollars(book.cash)} is still in cash.` : "All of it is in stocks."}</>
              : <>You have {fmtDollars(book.start)} that is not real. Buy the picks with it and see how it goes, before you use your own money. Nothing here changes what you really hold.</>}
          </Typography>
          {!begun && picks?.length > 0 && (
            <Button variant="contained" disableElevation disabled={busy} onClick={() => change({ buy: picks.map((s) => s.symbol) })} sx={{ mt: 1.5 }}>
              Buy today&apos;s top {picks.length} with all of it
            </Button>
          )}
          {begun && <GainsChart book="practice" stamp={`${stamp} ${changes}`} />}

          {sell.length > 0 && (
            <Box sx={{ mt: 2, fontSize: "0.9rem", maxWidth: "72ch" }}>
              <b>The monthly look:</b> the routine sells {sell.join(", ")} and buys {replacements.join(", ")}.
              <Button size="small" variant="outlined" disabled={busy} onClick={() => change({ sell, buy: replacements })} sx={{ ml: 1 }}>Do that</Button>
            </Box>
          )}

          {rows.length > 0 && (
            <Box sx={{ mt: 2, borderTop: 1, borderColor: "divider", fontVariantNumeric: "tabular-nums" }}>
              {rows.map((r) => (
                <Box key={r.symbol} sx={{ display: "flex", alignItems: "center", gap: 2, py: 0.9, borderBottom: 1, borderColor: "divider" }}>
                  <ButtonBase onClick={() => onOpen(r.symbol)} aria-label={`${r.symbol}: open details`} sx={{ flex: 1, display: "block", textAlign: "left", minWidth: 0, borderRadius: "6px", "&:hover b": { textDecoration: "underline" } }}>
                    <Box component="b" sx={{ fontSize: "0.92rem", fontWeight: 650 }}>{r.symbol}</Box>
                    <Box sx={note}>{fmtShares(r.sharesNow ?? r.shares)} shares, bought {dateLabel(r.day)} at ${fmtPrice(r.price)}</Box>
                    <Box sx={{ ...note, ...(r.act === "sell" && { color: "warning.main", fontWeight: 600 }) }}>{saying(r, rule)}</Box>
                  </ButtonBase>
                  <Box sx={{ textAlign: "right" }}>
                    <Box sx={{ fontSize: "0.92rem", fontWeight: 600 }}>{fmtDollars(worth(r))}</Box>
                    <Box sx={{ fontSize: "0.8rem", color: deltaColor(theme, r.retPct) }}>{r.retPct == null ? "no prices" : `${fmtPct(r.retPct)} ${fmtDollars(r.gain, true)}`}</Box>
                  </Box>
                  <Button size="small" color="inherit" disabled={busy} onClick={() => change({ sell: [r.symbol] })} aria-label={`Sell ${r.symbol}, with pretend money`} sx={{ minWidth: 0, color: "text.secondary" }}>Sell</Button>
                </Box>
              ))}
            </Box>
          )}

          {book.cash >= 1 && <Box
            component="form"
            aria-label="Buy a stock with pretend money"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await change({ buy: [wanted], amount: amount.trim() === "" ? null : Number(amount) })) {
                setSymbol("");
                setAmount("");
              }
            }}
            sx={{ mt: 2.5, display: "flex", flexWrap: "wrap", gap: 1.2, alignItems: "flex-start" }}
          >
            <TextField size="small" required label="Stock, as in AAPL" value={symbol} disabled={busy} onChange={(e) => setSymbol(e.target.value)} error={!!wanted && order.length > 0 && wanted.length > 1 && ![...order, ...newOnes].some((s) => s.startsWith(wanted))} helperText={stockOf(wanted)?.name || " "} slotProps={{ inputLabel: { shrink: true }, htmlInput: { maxLength: 10, autoCapitalize: "characters", autoComplete: "off" } }} sx={{ width: 190 }} />
            <TextField size="small" type="number" label="Dollars" value={amount} disabled={busy} onChange={(e) => setAmount(e.target.value)} helperText="Empty: all the cash" slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: 1, step: "any", inputMode: "decimal" } }} sx={{ width: 160 }} />
            <Button type="submit" variant="outlined" disabled={busy} sx={{ height: 40 }}>Buy</Button>
          </Box>}

          {book.sold.length > 0 && (
            <More label={`Sold so far: ${book.sold.length}`}>
              {[...book.sold].reverse().map((x, i) => (
                <Box key={i} sx={{ display: "flex", gap: 2, py: 0.6, borderBottom: 1, borderColor: "divider", fontVariantNumeric: "tabular-nums" }}>
                  <Box sx={{ flex: 1 }}>
                    <Box component="b" sx={{ fontSize: "0.88rem" }}>{x.symbol}</Box>
                    <Box sx={note}>{dateLabel(x.day)} at ${fmtPrice(x.price)} to {dateLabel(x.soldDay)} at ${fmtPrice(x.soldPrice)}</Box>
                  </Box>
                  <Box sx={{ fontSize: "0.88rem", fontWeight: 600, color: deltaColor(theme, x.retPct) }}>{fmtPct(x.retPct)} {fmtDollars(x.gain, true)}</Box>
                </Box>
              ))}
            </More>
          )}
          <Typography sx={{ ...note, mt: 1.5, maxWidth: "72ch" }}>
            Bought and sold at {priceDay}, without trading costs: with real money you would do a little worse. Dividends are counted.
            {filtered && " The picks come from the filtered list, which was not tested on its own."}
          </Typography>
          {begun && (
            <Box sx={{ mt: 1, fontSize: "0.85rem" }}>
              {asking ? (
                <>
                  Forget all of this and start with {fmtDollars(book.start)} again?
                  <Button size="small" color="error" disabled={busy} onClick={async () => (await change({ reset: true })) && setAsking(false)} sx={{ ml: 0.5 }}>Start again</Button>
                  <Button size="small" color="inherit" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
                </>
              ) : (
                <Button size="small" color="inherit" onClick={() => setAsking(true)} sx={{ ml: -0.6, color: "text.secondary" }}>Start again</Button>
              )}
            </Box>
          )}
        </>
      )}
    </Box>
  );
}
