import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Typography from "@mui/material/Typography";
import { dateLabel } from "../format.js";

/** One kind of change: what it is, and the stocks, each of which opens its details. */
function Line({ label, rows, note, onOpen }) {
  if (!rows.length) return null;
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 1.6, rowGap: 0.2, alignItems: "baseline", fontSize: "0.9rem" }}>
      <Box sx={{ color: "text.secondary", minWidth: { "@600": 190 } }}>{label}</Box>
      {rows.map((r) => (
        <ButtonBase key={r.symbol} onClick={() => onOpen(r.symbol)} sx={{ fontSize: "inherit", borderRadius: "4px", minHeight: 28, "&:hover": { textDecoration: "underline" } }}>
          <Box component="b" sx={{ color: "primary.main" }}>{r.symbol}</Box>
          <Box component="span" sx={{ ml: 0.6, color: "text.secondary", fontSize: "0.8rem", fontVariantNumeric: "tabular-nums" }}>{note(r)}</Box>
        </ButtonBase>
      ))}
    </Box>
  );
}

/**
 * What is new for this reader.
 *   changes  changesSince, in changes.js; null when there is nothing to compare with
 *   soon     the stocks held or followed whose results are due within a week
 *   n        how many picks there are;  any  whether something is held or followed
 */
export default function Changes({ changes, soon, n, any, onOpen }) {
  if (!changes && !soon.length) return null;
  const places = (r) => `${r.from} → ${r.to}`;
  const same = changes && !changes.into.length && !changes.moved.length && !changes.out.length;
  return (
    <Box component="section" sx={{ borderTop: 1, borderColor: "divider", pt: 2, mt: 4 }}>
      <Typography variant="h2" sx={{ mb: 1 }}>{changes ? `What changed since you looked on ${dateLabel(changes.day)}` : "Coming up"}</Typography>
      <Box sx={{ display: "grid", gap: 0.5 }}>
        {same && <Box sx={{ fontSize: "0.9rem" }}>The top {n} are the same{any && ", and nothing you hold or follow moved far"}.</Box>}
        {changes && (
          <>
            <Line label={`Into the top ${n}`} rows={changes.into} note={places} onOpen={onOpen} />
            <Line label={`Out of the top ${n}`} rows={changes.out} note={places} onOpen={onOpen} />
            <Line label="Yours that moved far" rows={changes.moved} note={places} onOpen={onOpen} />
          </>
        )}
        <Line label="Yours with results soon" rows={soon} note={(s) => `${s.earningsEstimated ? "~" : ""}${dateLabel(s.earningsDate)}`} onOpen={onOpen} />
      </Box>
      {changes && !same && (
        <Typography sx={{ fontSize: "0.78rem", color: "text.secondary", mt: 0.8, maxWidth: "80ch" }}>
          Places in the tested ranking. The tested routine looks once a month, so a change here is not by itself a reason to trade.
        </Typography>
      )}
    </Box>
  );
}
