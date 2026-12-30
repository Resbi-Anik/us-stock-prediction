import { useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import TextField from "@mui/material/TextField";
import { fmtShares } from "../format.js";

const number = (v) => (v.trim() === "" ? null : Number(v));

/**
 * Asks when, at what price and how many shares of a holding were sold.
 *   holding  { symbol, day, sharesNow }
 *   asOf     the trading day the prices on screen are from
 *   live     whether that day is still trading: its price is then the one now, not a close
 *   onSave({ day, price, shares }): a promise; a failure carries the message to show
 */
export default function SoldForm({ holding, asOf, live, onSave, onRemove, onCancel }) {
  const today = new Date().toLocaleDateString("en-CA");
  const [day, setDay] = useState(asOf > holding.day ? asOf : holding.day);
  const [price, setPrice] = useState("");
  const [shares, setShares] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (work) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work(); // this form is gone once it worked
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const field = { size: "small", disabled: busy };
  const unpriced = day > asOf; // sold on a day that has no price here yet: the last close would be a guess
  const slots = (htmlInput) => ({ inputLabel: { shrink: true }, htmlInput });
  return (
    <Box
      component="form"
      aria-label={`${holding.symbol}: record a sale`}
      onSubmit={(e) => {
        e.preventDefault();
        run(() => onSave({ day, price: number(price), shares: number(shares) }));
      }}
      sx={{ gridColumn: "1 / -1", display: "flex", flexWrap: "wrap", gap: 1.2, alignItems: "flex-start", pt: 1.2 }}
    >
      <TextField {...field} required autoFocus type="date" label="Day sold" value={day} onChange={(e) => setDay(e.target.value)} slotProps={slots({ min: holding.day, max: today })} sx={{ width: 170 }} />
      <TextField {...field} required={unpriced} type="number" label="Price got, a share" value={price} onChange={(e) => setPrice(e.target.value)} helperText={unpriced ? "No price for that day yet" : live && day === asOf ? "Empty: the price now" : "Empty: that day's close"} slotProps={slots({ min: 0.0001, step: "any", inputMode: "decimal" })} sx={{ width: 170 }} />
      <TextField {...field} type="number" label="Shares sold" value={shares} onChange={(e) => setShares(e.target.value)} helperText={holding.sharesNow ? `Empty: all ${fmtShares(holding.sharesNow)}` : "Empty: all of them"} slotProps={slots({ min: 0.000001, step: "any", inputMode: "decimal" })} sx={{ width: 170 }} />
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.8, minHeight: 40, alignItems: "center" }}>
        <Button type="submit" variant="contained" disableElevation disabled={busy}>Record the sale</Button>
        <Button color="inherit" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button color="inherit" disabled={busy} onClick={() => run(onRemove)} sx={{ color: "text.secondary" }}>Never bought it: remove</Button>
      </Box>
      {error && <Box role="alert" sx={{ flexBasis: "100%", fontSize: "0.8rem", color: "error.main" }}>{error}</Box>}
    </Box>
  );
}
