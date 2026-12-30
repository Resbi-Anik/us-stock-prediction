import { useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import TextField from "@mui/material/TextField";
import { dateLabel, fmtDollars, fmtPrice, fmtShares } from "../format.js";

const today = () => new Date().toLocaleDateString("en-CA"); // the reader's own date, as 2026-12-30

/** What the tested routine says about a stock that is held (plan, in holdings.js), in a sentence. */
function advice(holding, rule) {
  switch (holding.act) {
    case "wait":
      return `The tested routine does nothing until ${dateLabel(holding.reviewDay)}, a month of trading days after buying.`;
    case "keep":
      return `It still ranks in the top ${rule.keepTop}, so the routine keeps it. Next look: ${dateLabel(holding.reviewDay)}.`;
    case "sell":
      return `The month is up and it no longer ranks in the top ${rule.keepTop}: the routine sells it and buys the best-ranked stock not yet held.`;
    default:
      return null;
  }
}

/**
 * Marks a stock as bought, or shows since when it is held and what the tested
 * routine does with it now. The day and the price are what the page measures
 * it from; the price and the number of shares may be left empty.
 *   holding  { day, price, shares, value, gain, act, reviewDay } when it is held, else null
 *   rule     { keepTop } of the routine
 *   asOf     the trading day the prices on screen are from
 *   onSave(day, price, shares), onRemove()  each returns a promise; a failure carries the message to show
 */
export default function Hold({ holding, rule, asOf, onSave, onRemove }) {
  const [editing, setEditing] = useState(false);
  const [day, setDay] = useState("");
  const [price, setPrice] = useState("");
  const [shares, setShares] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const edit = () => {
    setDay(holding?.day || asOf || today());
    setPrice(holding?.price != null ? String(holding.price) : "");
    setShares(holding?.shares != null ? String(holding.shares) : "");
    setError(null);
    setEditing(true);
  };
  const run = async (work) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
      setEditing(false);
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };
  const failed = error && (
    <Box role="alert" sx={{ flexBasis: "100%", fontSize: "0.8rem", color: "error.main" }}>
      {error}
    </Box>
  );

  if (editing) {
    const field = { size: "small", disabled: busy, slotProps: { inputLabel: { shrink: true } } };
    return (
      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          const number = (v) => (v.trim() === "" ? null : Number(v));
          run(() => onSave(day, number(price), number(shares)));
        }}
        sx={{ display: "flex", flexWrap: "wrap", gap: 1.2, alignItems: "flex-start" }}
      >
        <TextField
          {...field}
          required
          type="date"
          label="Day bought"
          value={day}
          onChange={(e) => setDay(e.target.value)}
          slotProps={{ ...field.slotProps, htmlInput: { min: "2000-01-01", max: today() } }}
          sx={{ width: 170 }}
        />
        <TextField
          {...field}
          type="number"
          label="Price paid, a share"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          helperText="Empty: that day's close"
          slotProps={{ ...field.slotProps, htmlInput: { min: 0.01, step: "any", inputMode: "decimal" } }}
          sx={{ width: 170 }}
        />
        <TextField
          {...field}
          type="number"
          label="Shares bought"
          value={shares}
          onChange={(e) => setShares(e.target.value)}
          helperText="Empty: percentages only"
          slotProps={{ ...field.slotProps, htmlInput: { min: 0.000001, step: "any", inputMode: "decimal" } }}
          sx={{ width: 170 }}
        />
        <Box sx={{ display: "flex", gap: 0.8, minHeight: 40, alignItems: "center" }}>
          <Button type="submit" variant="contained" disableElevation disabled={busy}>Save</Button>
          <Button color="inherit" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>
        </Box>
        {failed}
      </Box>
    );
  }
  if (!holding) {
    return (
      <Button variant="outlined" size="small" onClick={edit}>
        I bought this
      </Button>
    );
  }
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 1.2, rowGap: 0.4, alignItems: "center", fontSize: "0.85rem" }}>
      <span>
        <b>You hold this</b> since {dateLabel(holding.day)}
        {holding.price != null && ` at $${fmtPrice(holding.price)}`}.{" "}
        {holding.value != null && `${fmtShares(holding.sharesNow)} share${holding.sharesNow === 1 ? "" : "s"}, worth ${fmtDollars(holding.value)} (${fmtDollars(holding.gain, true)}). `}
        {advice(holding, rule)}
      </span>
      <Box sx={{ display: "flex", gap: 0.4 }}>
        <Button size="small" disabled={busy} onClick={edit}>Change</Button>
        <Button size="small" color="inherit" disabled={busy} onClick={() => run(onRemove)}>Remove</Button>
      </Box>
      {failed}
    </Box>
  );
}
