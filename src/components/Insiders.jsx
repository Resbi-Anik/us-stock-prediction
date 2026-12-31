import { useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Link from "@mui/material/Link";
import { getInsiders } from "../own.js";
import { dateLabel, fmtCap, fmtDollars, fmtPrice, fmtShares } from "../format.js";

const soft = { fontSize: "0.8rem", color: "text.secondary" };
const SHOWN = 8;
const money = (v) => (v < 1e6 ? fmtDollars(v) : fmtCap(v));

/** "3 people bought, for $1.2M" */
function sumOf(trades, side) {
  const of = trades.filter((t) => t.side === side);
  const people = new Set(of.map((t) => t.name)).size;
  const value = of.reduce((a, t) => a + (t.value || 0), 0);
  return { people, value, planned: of.filter((t) => t.planned).length, n: of.length };
}

/** A company's directors and officers buying or selling its shares, read from the SEC when asked for (insiders.js on the server). */
export default function Insiders({ symbol }) {
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [all, setAll] = useState(false);
  const look = async () => {
    setBusy(true);
    setError(null);
    await getInsiders(symbol).then(setFound, (e) => setError(e.message));
    setBusy(false);
  };
  if (!found) {
    return (
      <>
        <Button size="small" variant="outlined" onClick={look} disabled={busy}>{busy ? "Reading the reports…" : "Look them up"}</Button>
        <Box component="span" role="status" sx={{ ...soft, ml: 1 }}>{busy && "Up to 20 seconds, longer when others are asking too."}</Box>
        {error && <Box role="alert" sx={{ fontSize: "0.8rem", color: "error.main", mt: 0.6 }}>{error}</Box>}
      </>
    );
  }
  const { trades } = found;
  const [bought, sold] = [sumOf(trades, "buy"), sumOf(trades, "sell")];
  const people = (n) => `${n} ${n === 1 ? "person" : "people"}`;
  const worth = (s) => (s.value > 0 ? ` for ${money(s.value)}` : "");
  return (
    <>
      <Box sx={{ fontSize: "0.85rem" }}>
        Since {dateLabel(found.since)}{" "}
        {trades.length === 0 ? "nobody at the company bought or sold in the open market." : (
          <>
            <b>{bought.people ? `${people(bought.people)} bought${worth(bought)}` : "nobody bought"}</b> and{" "}
            <b>{sold.people ? `${people(sold.people)} sold${worth(sold)}` : "nobody sold"}</b>.
            {sold.planned > 0 && ` ${sold.planned} of the ${sold.n} sales followed a plan made earlier.`}
          </>
        )}
        {found.read < found.total && ` Read from the latest ${found.read} of ${found.total} reports.`}
      </Box>
      <Box sx={{ mt: 0.6, fontVariantNumeric: "tabular-nums" }}>
        {(all ? trades : trades.slice(0, SHOWN)).map((t, i) => (
          <Box key={i} sx={{ py: 0.4, fontSize: "0.8rem" }}>
            <Box component="span" sx={{ color: "text.secondary" }}>{dateLabel(t.day)}</Box>{" "}
            <Box component="b" sx={{ color: t.side === "buy" ? "success.main" : undefined }}>{t.side === "buy" ? "Bought" : "Sold"}</Box>{" "}
            {fmtShares(t.shares)} share{t.shares === 1 ? "" : "s"}{t.price != null && ` at $${fmtPrice(t.price)}`}{t.value != null && ` (${money(t.value)})`}
            <Box sx={{ ...soft, fontSize: "0.75rem" }}>
              <Link href={t.url} target="_blank" rel="noopener noreferrer" color="inherit">{t.name}</Link>, {t.role}{t.planned && " · planned earlier"}
            </Box>
          </Box>
        ))}
      </Box>
      {!all && trades.length > SHOWN && <Button size="small" onClick={() => setAll(true)}>{trades.length - SHOWN} more</Button>}
    </>
  );
}
