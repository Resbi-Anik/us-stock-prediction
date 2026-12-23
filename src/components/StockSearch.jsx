import { useState } from "react";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { RunUpMark } from "./BasketCard.jsx";
import { runUp } from "../format.js";
import { searchStocks } from "../summary.js";

const MAX = 8;
const spokenOnly = { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" };

/** Find one stock from the top of the page and open its details. */
export default function StockSearch({ stocks, all, failed = [], onSelect }) {
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const found = searchStocks(stocks, query);
  const hits = found.slice(0, MAX);
  // the stock meant, when it is not among those shown
  const best = searchStocks(all, query)[0];
  const exact = best?.symbol.toLowerCase() === typed.toLowerCase();
  const hidden = best && (exact || !hits.length) && !stocks.some((s) => s.symbol === best.symbol) ? best : null;
  const leftOut = failed.find((s) => s.toLowerCase() === typed.toLowerCase());
  const note = !typed
    ? null
    : hidden
      ? `${hidden.symbol} is hidden by the Shariah filter.`
      : leftOut
        ? `${leftOut} is left out for now: its prices could not be loaded.`
        : hits.length
          ? null
          : `No match among the ${all.length} stocks shown.${failed.length ? ` Left out for now, prices could not be loaded: ${failed.join(", ")}.` : ""}`;
  return (
    <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
      <TextField
        size="small"
        fullWidth
        placeholder="Find a stock, e.g. Apple or AAPL"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && hits.length && !hidden && !leftOut) onSelect(hits[0].symbol);
        }}
        slotProps={{ htmlInput: { "aria-label": "Find a stock" } }}
      />
      {/* read out while typing: one short line, not the whole list */}
      <Box role="status" sx={{ mt: note ? 0.8 : 0 }}>
        {note && <Typography sx={{ fontSize: "0.75rem", color: "text.secondary" }}>{note}</Typography>}
        {typed && hits.length > 0 && <Box component="span" sx={spokenOnly}>{found.length === 1 ? "1 match" : `${found.length} matches`}</Box>}
      </Box>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.6, mt: hits.length ? 0.8 : 0 }}>
        {hits.map((s) => (
          <Chip key={s.symbol} size="small" variant="outlined" onClick={() => onSelect(s.symbol)} label={<>{s.symbol} · #{s.rank} · {s.name}{runUp(s) && <RunUpMark up={runUp(s)} />}</>} />
        ))}
      </Box>
    </Box>
  );
}
