import { useMemo, useState } from "react";
import Box from "@mui/material/Box";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import StockTable from "./StockTable.jsx";
import { matchesQuery } from "../summary.js";

/** Every stock with all its figures, to sort and compare. `search`, `filter` and `notes` come from the page. */
export default function AllStocks({ stocks, query, search, filter, notes, showShariah, selected, onSelect, fill }) {
  const [sector, setSector] = useState("");
  const sectors = useMemo(() => [...new Set(stocks.map((s) => s.sector).filter(Boolean))].sort(), [stocks]);
  const activeSector = sectors.includes(sector) ? sector : ""; // it may have no stocks after filtering
  const rows = useMemo(
    () => stocks.filter((s) => (!activeSector || s.sector === activeSector) && matchesQuery(s, query)),
    [stocks, query, activeSector],
  );
  return (
    <Box sx={fill ? { height: "100%", display: "flex", flexDirection: "column" } : undefined}>
      <Box sx={{ display: "flex", columnGap: 2, rowGap: 1, flexWrap: "wrap", alignItems: "flex-start" }}>
        {search}
        <TextField
          select
          size="small"
          value={activeSector}
          onChange={(e) => setSector(e.target.value)}
          sx={{ flex: "0 1 200px", minWidth: 150, "& .MuiInputBase-root": { minHeight: 44 } }}
          slotProps={{ select: { displayEmpty: true }, htmlInput: { "aria-label": "Filter by sector" } }}
        >
          <MenuItem value="">All sectors</MenuItem>
          {sectors.map((x) => (
            <MenuItem key={x} value={x}>
              {x}
            </MenuItem>
          ))}
        </TextField>
        {filter}
      </Box>
      <Box sx={{ fontSize: "0.78rem", lineHeight: 1.5, color: "text.secondary", my: 1.2 }}>
        <Box role="status">{rows.length < stocks.length ? `${rows.length} of ${stocks.length} stocks.` : `${stocks.length} stocks.`} Select a heading to sort, a row for details.</Box>
        {notes}
      </Box>
      <StockTable stocks={rows} showShariah={showShariah} selected={selected} onSelect={onSelect} fill={fill} />
    </Box>
  );
}
