import Box from "@mui/material/Box";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import SearchIcon from "@mui/icons-material/Search";
import { searchStocks } from "../summary.js";

const spokenOnly = { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" };

/** The one search: it narrows the rows below it, and Enter opens the best match. `ranked` = `stocks` before the chosen `field` narrowed them. */
export default function StockSearch({ query, onQuery, stocks, ranked, field, all, failed = [], onSelect }) {
  const typed = query.trim();
  const found = searchStocks(stocks, query);
  // the stock meant, when it is not among those shown
  const best = searchStocks(all, query)[0];
  const exact = best?.symbol.toLowerCase() === typed.toLowerCase();
  const hidden = best && (exact || !found.length) && !stocks.some((s) => s.symbol === best.symbol) ? best : null;
  const leftOut = failed.find((s) => s.toLowerCase() === typed.toLowerCase());
  const note = !typed
    ? null
    : hidden
      ? ranked.some((s) => s.symbol === hidden.symbol)
        ? `${hidden.symbol} is not in “${field}”, chosen in the filter.`
        : `${hidden.symbol} is hidden by the Shariah filter.`
      : leftOut
        ? `${leftOut} is left out for now: its prices could not be loaded.`
        : found.length
          ? null
          : `No match among the ${all.length} stocks shown.${failed.length ? ` Left out for now, prices could not be loaded: ${failed.join(", ")}.` : ""}`;
  return (
    <Box sx={{ flex: "1 1 220px", minWidth: 0 }}>
      <TextField
        size="small"
        fullWidth
        type="search"
        placeholder="Find a stock"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && found.length && !hidden && !leftOut) onSelect(found[0].symbol);
        }}
        sx={{ "& .MuiInputBase-root": { minHeight: 44 } }}
        slotProps={{
          htmlInput: { "aria-label": "Find a stock" },
          input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> },
        }}
      />
      {/* read out while typing: one short line, not the whole list */}
      <Box role="status" sx={{ fontSize: "0.8rem", color: "text.secondary", mt: note ? 0.8 : 0 }}>
        {note}
        {typed && found.length > 0 && <Box component="span" sx={spokenOnly}>{found.length === 1 ? "1 match" : `${found.length} matches`}</Box>}
      </Box>
    </Box>
  );
}
