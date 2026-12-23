import Box from "@mui/material/Box";
import { fell, runUp } from "../format.js";

/** Marks a stock that has just fallen a lot, or has already risen a lot. */
export function MoveMarks({ stock, sx }) {
  const up = runUp(stock);
  const down = fell(stock);
  return (
    <>
      {down && (
        <Box component="span" sx={{ color: "error.main", whiteSpace: "nowrap", ...sx }} aria-label={`fell ${down.text}`} role="img">
          {down.short}
        </Box>
      )}
      {up && (
        <Box component="span" sx={{ color: "warning.main", whiteSpace: "nowrap", ...sx }} aria-label={`already up ${up.text}`} role="img">
          {up.short}
        </Box>
      )}
    </>
  );
}

/** What the marks mean, for the marks that appear among these stocks. Shown once per screen. */
export function MoveNotes({ stocks }) {
  const down = stocks.some(fell);
  const up = stocks.some(runUp);
  if (!down && !up) return null;
  return (
    <Box>
      {down && (
        <>
          <Box component="b" sx={{ color: "error.main" }}>▼ just fell 10% or more:</Box> that alone can lift the rank, find out why.{" "}
        </>
      )}
      {up && (
        <>
          <Box component="b" sx={{ color: "warning.main" }}>▲ already up 10% or more:</Box> it can fall back after you buy.
        </>
      )}
    </Box>
  );
}
