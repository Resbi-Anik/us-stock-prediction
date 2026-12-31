import { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import { getCalls } from "../own.js";
import { dateLabel, fmtPct, fmtPrice } from "../format.js";
import { deltaColor } from "../theme.js";

const soft = { fontSize: "0.85rem", color: "text.secondary" };
const note = { fontSize: "0.78rem", color: "text.secondary", lineHeight: 1.4 };

/** What some calls came to together, in one sentence. */
function Totals({ sum, what }) {
  if (!sum.judged) return null;
  return (
    <div>
      <Box component="b" sx={{ color: "text.primary" }}>{sum.n} {what}:</Box> {fmtPct(sum.retPct)} on average, the average stock {fmtPct(sum.avgPct)}
      {sum.indexPct != null && <>, an S&amp;P 500 fund {fmtPct(sum.indexPct)}</>} over the same days. {sum.beat} of {sum.judged} did better than the average stock.
    </div>
  );
}

/** Every buy and sell the page has shown (past-calls.js on the server), good or bad. */
export default function PastCalls({ onClose }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [only, setOnly] = useState("all");
  useEffect(() => {
    getCalls().then(setData, (e) => setError(e.message));
  }, []);
  const calls = data?.calls;
  const shown = calls?.filter((c) => only === "all" || (only === "sold") === !!c.sold);
  return (
    <Dialog open onClose={onClose} fullScreen={phone} maxWidth="sm" fullWidth aria-labelledby="calls-title">
      <DialogTitle id="calls-title" sx={{ fontSize: "1.1rem", fontWeight: 650 }}>Every past Buy and Sell</DialogTitle>
      <DialogContent>
        {error && <Box role="alert" sx={{ color: "error.main", fontSize: "0.9rem" }}>{error}</Box>}
        {!data && !error && <Box role="status" sx={soft}>Loading…</Box>}
        {data && !calls?.length && <Box sx={soft}>None yet: the first are there after the next trading day.</Box>}
        {calls?.length > 0 && (
          <>
            <Box sx={{ ...soft, display: "grid", gap: 0.8 }}>
              <div>
                What someone who held nothing was told, since {dateLabel(data.since)}: Buy when a stock comes into the top {data.n}, a look after{" "}
                {data.horizon} trading days, and Sell if it has then left the top {data.keepTop}. The bad ones are here too.
              </div>
              <Totals sum={data.closed} what="sold" />
              <Totals sum={data.open} what="still open" />
              <div>
                {data.closed.n === 0 ? `No Sell yet: the first can come ${data.horizon} trading days after the first Buy. ` : ""}
                {data.closed.judged < 100 && "This is far too little to tell skill from luck. "}
                Dividends are counted, trading costs are not.
                {data.leftOut > 0 && ` ${data.leftOut} day${data.leftOut === 1 ? "" : "s"} ranked in an older way ${data.leftOut === 1 ? "is" : "are"} left out.`}
              </div>
            </Box>
            {data.closed.n > 0 && (
              <ToggleButtonGroup exclusive value={only} onChange={(e, next) => next && setOnly(next)} aria-label="Calls to show" sx={{ mt: 1.5 }}>
                <ToggleButton value="all">All</ToggleButton>
                <ToggleButton value="sold">Sold</ToggleButton>
                <ToggleButton value="open">Still open</ToggleButton>
              </ToggleButtonGroup>
            )}
            <Box component="ul" sx={{ listStyle: "none", p: 0, m: 0, mt: 1.5, borderTop: 1, borderColor: "divider", fontVariantNumeric: "tabular-nums" }}>
              {shown.map((c) => (
                <Box component="li" key={`${c.symbol} ${c.day}`} sx={{ display: "flex", gap: 2, py: 0.8, borderBottom: 1, borderColor: "divider" }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Box component="b" sx={{ fontSize: "0.9rem", fontWeight: 650 }}>{c.symbol}</Box>
                    <Box sx={note}>
                      {c.day ? <>Buy {dateLabel(c.day)}{c.price != null && ` at $${fmtPrice(c.price)}`}, rank {c.place}</> : <>Buy at the next close, rank {c.place}</>}
                    </Box>
                    {c.sold && (
                      <Box sx={note}>
                        {c.sold.day ? <>Sell {dateLabel(c.sold.day)}{c.sold.price != null && ` at $${fmtPrice(c.sold.price)}`}</> : "Sell at the next close"}
                        {c.sold.place ? `, rank ${c.sold.place}` : ", no longer ranked"}
                      </Box>
                    )}
                  </Box>
                  <Box sx={{ textAlign: "right" }}>
                    <Box sx={{ fontSize: "0.9rem", fontWeight: 600, color: deltaColor(theme, c.retPct) }}>{c.retPct == null ? (c.day ? "no prices" : "–") : fmtPct(c.retPct)}</Box>
                    <Box sx={note}>{c.avgPct != null && `average ${fmtPct(c.avgPct)}`}</Box>
                    {!c.sold && c.retPct != null && <Box sx={note}>so far</Box>}
                  </Box>
                </Box>
              ))}
            </Box>
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}><Button color="inherit" onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
