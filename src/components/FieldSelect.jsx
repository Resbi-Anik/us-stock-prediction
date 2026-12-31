import { useMemo } from "react";
import Box from "@mui/material/Box";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import { FALLEN, FOLLOWING, isFallen } from "../summary.js";

const byName = (a, b) => a[0].localeCompare(b[0]);

/** The stocks followed (null: not known yet), the fallen ones, then what the companies do: every sector with its fields under it, and how many of `stocks` each has. "" = all. */
export default function FieldSelect({ stocks, followed, value, onChange, sx }) {
  const sectors = useMemo(() => {
    const found = new Map();
    for (const s of stocks) {
      if (!s.sector) continue;
      const e = found.get(s.sector) || { n: 0, fields: new Map() };
      e.n++;
      for (const f of s.fields || []) e.fields.set(f, (e.fields.get(f) || 0) + 1);
      found.set(s.sector, e);
    }
    return [...found].sort(byName).map(([sector, e]) => ({ sector, n: e.n, fields: [...e.fields].sort(byName) }));
  }, [stocks]);
  const fallen = useMemo(() => stocks.filter(isFallen).length, [stocks]);
  const count = (n) => <Box component="span" sx={{ ml: "auto", pl: 2, fontWeight: 400, color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>{n}</Box>;
  return (
    <TextField
      select
      size="small"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      sx={{ minWidth: 0, "& .MuiInputBase-root": { minHeight: 44 }, ...sx }}
      slotProps={{
        select: { displayEmpty: true, renderValue: (v) => v || "All fields", MenuProps: { slotProps: { paper: { sx: { maxHeight: "60vh" } } } } },
        htmlInput: { "aria-label": "Filter by field" },
      }}
    >
      <MenuItem value="">All fields</MenuItem>
      {followed != null && <MenuItem value={FOLLOWING} divider={!fallen} sx={{ fontWeight: 650 }}>{FOLLOWING}{count(followed)}</MenuItem>}
      {fallen > 0 && <MenuItem value={FALLEN} divider sx={{ fontWeight: 650 }}>{FALLEN}{count(fallen)}</MenuItem>}
      {sectors.flatMap(({ sector, n, fields }) => [
        <MenuItem key={sector} value={sector} sx={{ fontWeight: 650 }}>{sector}{count(n)}</MenuItem>,
        ...fields.map(([field, m]) => (
          <MenuItem key={field} value={field} sx={{ pl: 4, fontSize: "0.9rem" }}>{field}{count(m)}</MenuItem>
        )),
      ])}
    </TextField>
  );
}
