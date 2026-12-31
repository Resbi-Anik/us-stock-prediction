import { useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import TextField from "@mui/material/TextField";
import BellIcon from "@mui/icons-material/NotificationsNoneOutlined";
import { dateLabel, fmtPrice } from "../format.js";

export const said = (a) => (a.hitAt ? `${a.side === "below" ? "fell" : "rose"} to $${fmtPrice(a.hitPrice)} on ${dateLabel(a.hitAt.slice(0, 10))}` : `waiting for $${fmtPrice(a.price)} or ${a.side === "below" ? "less" : "more"}`);

/**
 * "Tell me when this stock reaches a price".
 *   alerts  the reader's for this stock;  price  the stock's now
 *   onChange({ add } or { remove })  a promise; a failure carries the message to show
 */
export default function PriceAlert({ symbol, price, alerts, onChange }) {
  const [asking, setAsking] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (change) => {
    setBusy(true);
    setError(null);
    try {
      await onChange(change);
      setAsking(false);
      setValue("");
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };
  const wanted = Number(value);
  return (
    <>
      {!asking && (
        <Button variant="outlined" size="small" onClick={() => setAsking(true)} startIcon={<BellIcon />}>Price alert</Button>
      )}
      {asking && (
        <Box
          component="form"
          onSubmit={(e) => {
            e.preventDefault();
            run({ add: { symbol, price: wanted } });
          }}
          sx={{ flexBasis: "100%", display: "flex", flexWrap: "wrap", gap: 1.2, alignItems: "flex-start" }}
        >
          <TextField
            autoFocus required size="small" type="number" label="Tell me at, in dollars" value={value} disabled={busy}
            onChange={(e) => setValue(e.target.value)}
            helperText={wanted > 0 && price > 0 ? `When it ${wanted < price ? "falls" : "rises"} to that: ${Math.abs((wanted / price - 1) * 100).toFixed(1)}% ${wanted < price ? "below" : "above"} now` : `Now $${fmtPrice(price)}`}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: 0.01, step: "any", inputMode: "decimal" } }}
            sx={{ width: 230 }}
          />
          <Box sx={{ display: "flex", gap: 0.8, minHeight: 40, alignItems: "center" }}>
            <Button type="submit" variant="contained" disableElevation disabled={busy}>Save</Button>
            <Button color="inherit" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
          </Box>
          <Box sx={{ flexBasis: "100%", fontSize: "0.78rem", color: "text.secondary", maxWidth: "70ch" }}>
            Prices are checked about every half hour while the US market is open, so it can come late, and a price touched only in between
            is missed. You see it here in the app, and as a
            notification if you turn those on in the account menu.
          </Box>
        </Box>
      )}
      {alerts.map((a) => (
        <Box key={a.id} sx={{ flexBasis: "100%", fontSize: "0.85rem" }}>
          <b>Price alert:</b> {said(a)}
          <Button size="small" color="inherit" disabled={busy} onClick={() => run({ remove: a.id })} aria-label={`Remove the price alert at $${fmtPrice(a.price)}`} sx={{ ml: 0.5, minWidth: 0, color: "text.secondary" }}>Remove</Button>
        </Box>
      ))}
      {error && <Box role="alert" sx={{ flexBasis: "100%", fontSize: "0.8rem", color: "error.main" }}>{error}</Box>}
    </>
  );
}

/** On the first page: the prices that were reached, until the reader puts them away. */
export function Reached({ alerts, onOpen, onChange }) {
  const [busy, setBusy] = useState(false);
  const reached = alerts.filter((a) => a.hitAt);
  if (!reached.length) return null;
  return (
    <Box role="status" sx={{ mb: 3, borderLeft: 3, borderColor: "primary.main", pl: 1.5, display: "grid", gap: 0.4, fontSize: "0.9rem" }}>
      {reached.map((a) => (
        <Box key={a.id}>
          <Button size="small" onClick={() => onOpen(a.symbol)} sx={{ minWidth: 0, px: 0.6, ml: -0.6, fontSize: "inherit", fontWeight: 700 }}>{a.symbol}</Button>
          {said(a)}. You asked at ${fmtPrice(a.price)}.
          <Button
            size="small" color="inherit" disabled={busy} aria-label={`${a.symbol}: put this price alert away`} sx={{ ml: 0.5, minWidth: 0, color: "text.secondary" }}
            onClick={() => {
              setBusy(true);
              onChange({ remove: a.id }).catch(() => {}).finally(() => setBusy(false)); // it stays in the list then
            }}
          >
            OK
          </Button>
        </Box>
      ))}
    </Box>
  );
}
