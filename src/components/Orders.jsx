import { useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { orderList, ordersCsv } from "../orders.js";
import { download } from "../download.js";
import { fmtDollars, fmtPrice, fmtShares } from "../format.js";

const small = { fontSize: "0.85rem", color: "text.secondary" };
const cell = { py: 0.6, pr: 2, textAlign: "right", borderBottom: 1, borderColor: "divider", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };

/**
 * What the tested routine would trade, in shares and dollars (orders.js).
 *   sell, buy   as orderList takes them
 *   costBps     of a trade, as the reader chose it for the test's figures
 *   priceDay    what the prices are: "close of 29 Dec"
 *   filtered    whether the list of stocks is narrowed by the Shariah filter
 *   onPlaced(orders)  records them at the prices shown: a sale in what was sold, a purchase in what is held;
 *               null while the market is closed, when nobody could have traded at these prices
 */
export default function Orders({ sell, buy, costBps, priceDay, filtered, busy, onPlaced }) {
  const [cash, setCash] = useState("");
  const [whole, setWhole] = useState(true);
  const { orders, costs, left, unknown, tooDear } = orderList({ sell, buy, cash: Number(cash) || 0, cost: costBps / 1e4, whole });
  const swap = sell.length > 0;
  return (
    <Box sx={{ mt: 2 }}>
      <Typography variant="h3" sx={{ fontSize: "0.95rem", fontWeight: 650, mb: 1 }}>
        What the routine would trade
      </Typography>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 2.5, rowGap: 1 }}>
        <TextField
          size="small"
          type="number"
          label={swap ? "Cash to add, in dollars" : "Amount to invest, in dollars"}
          value={cash}
          onChange={(e) => setCash(e.target.value)}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: 0, step: "any", inputMode: "decimal" } }}
          sx={{ width: 220 }}
        />
        <Box component="label" sx={{ ...small, display: "flex", alignItems: "center", cursor: "pointer" }}>
          <Checkbox size="small" checked={whole} onChange={(e) => setWhole(e.target.checked)} sx={{ ml: -1 }} />
          Whole shares only
        </Box>
      </Box>
      {orders.length > 0 && (
        <>
          <Box sx={{ overflowX: "auto", mt: 1 }}>
            <Box component="table" sx={{ borderCollapse: "collapse", fontSize: "0.85rem", "& th": { ...cell, fontWeight: 500, color: "text.secondary" }, "& td": cell, "& :is(th, td):nth-of-type(-n+2)": { textAlign: "left" } }}>
              <thead>
                <tr>
                  {["Order", "Stock", "Shares", "Price", "Amount"].map((h) => (
                    <th key={h} scope="col">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.side + o.symbol}>
                    <td>{o.side}</td>
                    <Box component="td" sx={{ fontWeight: 650 }}>{o.symbol}</Box>
                    <td>{fmtShares(o.shares)}</td>
                    <td>${fmtPrice(o.price)}</td>
                    <td>{fmtDollars(o.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </Box>
          </Box>
          <Typography sx={{ ...small, mt: 1, maxWidth: "80ch" }}>
            At {priceDay}; your broker&apos;s price will differ. In {whole ? "parts as equal as whole shares allow" : "equal parts"}, with about {fmtDollars(costs)} in costs at{" "}
            {costBps / 100}% a trade and {fmtDollars(left)} left over.
            {tooDear.length > 0 && <> One share of {tooDear.join(", ")} costs more than an equal part, so it is left out: buying parts of a share would include it.</>}
          </Typography>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mt: 1 }}>
            {onPlaced && (
              <Button size="small" variant="outlined" disabled={busy} onClick={() => onPlaced(orders)}>
                I placed these: record them
              </Button>
            )}
            <Button size="small" onClick={() => download("stock-radar-orders.csv", "text/csv", ordersCsv(orders))}>
              Save as a file
            </Button>
          </Box>
          {!onPlaced && (
            <Typography sx={{ ...small, mt: 0.6, maxWidth: "80ch" }}>
              The market is closed, so these prices cannot be had now. Once the orders have gone through, record each at the price you
              got: {swap && <>a sale with <b>Sold</b>, </>}a purchase on the stock&apos;s own page.
            </Typography>
          )}
        </>
      )}
      {unknown.length > 0 && (
        <Typography sx={{ ...small, mt: 1, maxWidth: "80ch" }}>
          {unknown.join(", ")}: enter how many shares you have (open the stock, then <b>Change</b>) to see {unknown.length === 1 ? "its sale" : "their sales"} and
          what the money buys.
        </Typography>
      )}
      <Typography sx={{ ...small, fontSize: "0.78rem", mt: 1, maxWidth: "80ch" }}>
        This is the rule that was tested, worked out for these stocks. It is the same for everyone and knows nothing about you:
        not your other money, your taxes or what you can afford to lose. It is not advice, and nothing is sent to a broker.
        {filtered && " The stocks to buy come from the filtered list, which was not tested on its own."}
      </Typography>
    </Box>
  );
}
