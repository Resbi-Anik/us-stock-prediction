import { useMemo } from "react";
import Box from "@mui/material/Box";
import StockTable from "./StockTable.jsx";
import { inField, matchesQuery } from "../summary.js";

/** Every stock with all its figures, to sort and compare. `search`, `fieldSelect`, `filter` and `notes` come from the page; `calls` is callsOf (call.js). */
export default function AllStocks({ stocks, query, field, calls, search, fieldSelect, filter, notes, showShariah, selected, onSelect, fill }) {
  const rows = useMemo(() => stocks.filter((s) => inField(s, field) && matchesQuery(s, query)).map((s) => ({ ...s, call: calls?.get(s.symbol)?.call })), [stocks, query, field, calls]);
  return (
    <Box sx={fill ? { height: "100%", display: "flex", flexDirection: "column" } : undefined}>
      <Box sx={{ display: "flex", columnGap: 2, rowGap: 1, flexWrap: "wrap", alignItems: "flex-start" }}>
        {search}
        {fieldSelect}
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
