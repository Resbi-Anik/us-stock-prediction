import { useState } from "react";
import Box from "@mui/material/Box";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { fmtDollars, fmtPct } from "../format.js";
import { deltaColor } from "../theme.js";
import { stressTest } from "../stress.js";

const small = { fontSize: "0.85rem", lineHeight: 1.6, color: "text.secondary" };
const month = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** What a fall of the market may do: to what is held, or to the top picks, which need nothing marked as bought. */
export default function StressTest({ holdings = [], picks = [], stockOf, falls }) {
  const theme = useTheme();
  const [chosen, setChosen] = useState("held");
  const on = holdings.length && (chosen === "held" || !picks.length) ? "held" : "picks";
  const test = stressTest(on === "held" ? holdings : picks, stockOf, falls);
  if (!holdings.length && !picks.length) return null;
  const what = on === "held" ? "What you hold" : `Top ${picks.length} picks`;
  const cell = { py: 0.8, px: 0, borderBottom: 1, borderColor: "divider", textAlign: "right", fontWeight: 400 };
  const first = { ...cell, textAlign: "left", pr: 1 };
  const row = (key, label, market, pct, note) => (
    <tr key={key}>
      <Box component="th" scope="row" sx={first}>
        {label}
        {note && <Box sx={{ fontSize: "0.75rem", color: "text.secondary" }}>{note}</Box>}
      </Box>
      <Box component="td" sx={cell}>{fmtPct(market, 0)}</Box>
      <Box component="td" sx={{ ...cell, fontWeight: 600, color: deltaColor(theme, pct) }}>
        {fmtPct(pct, 0)}
        {test.value != null && <Box sx={{ fontSize: "0.75rem", fontWeight: 400 }}>{fmtDollars((test.value * pct) / 100, true)}</Box>}
      </Box>
    </tr>
  );
  const group = (text) => (
    <tr>
      <Box component="th" scope="colgroup" colSpan={3} sx={{ textAlign: "left", pt: 1.6, pb: 0.4, fontSize: "0.75rem", fontWeight: 600, color: "text.secondary" }}>{text}</Box>
    </tr>
  );
  return (
    <Box component="section" aria-label="Stress test" sx={{ mt: 4 }}>
      <Typography variant="h2" sx={{ mb: 0.6 }}>Stress test: if the market falls</Typography>
      {holdings.length > 0 && picks.length > 0 && (
        <ToggleButtonGroup exclusive size="small" value={on} onChange={(e, next) => next && setChosen(next)} aria-label="Stocks to test" sx={{ my: 0.8 }}>
          <ToggleButton value="held">What I hold</ToggleButton>
          <ToggleButton value="picks">Top {picks.length} picks</ToggleButton>
        </ToggleButtonGroup>
      )}
      {!test ? (
        <Typography sx={small}>These stocks have too little history to go by.</Typography>
      ) : (
        <>
          <Box component="table" sx={{ width: "100%", maxWidth: 560, borderCollapse: "collapse", fontSize: "0.88rem", fontVariantNumeric: "tabular-nums" }}>
            <thead>
              <Box component="tr" sx={{ fontSize: "0.78rem", color: "text.secondary" }}>
                <Box component="th" scope="col" sx={first}>The fall</Box>
                <Box component="th" scope="col" sx={cell}>S&amp;P 500</Box>
                <Box component="th" scope="col" sx={cell}>{what}</Box>
              </Box>
            </thead>
            <tbody>
              {group("Estimate")}
              {test.guesses.map((g) => row(g.market, `A fall of ${-g.market}%`, g.market, g.pct))}
              {test.real.length > 0 && group("What the same stocks did in real falls")}
              {test.real.map((f) => row(f.from, `${month(f.from)} to ${month(f.to)}`, f.market, f.pct, f.n < test.n && `${f.n} of ${test.n} had prices then`))}
            </tbody>
          </Box>
          <Typography sx={{ ...small, fontSize: "0.78rem", maxWidth: "80ch", mt: 1 }}>
            The estimate comes from how these stocks moved with the market over the past year. In four real falls it was usually within 10 points for
            ten stocks together; a single stock can lose far more. The real falls flatter: companies that never recovered are not on today&apos;s list.
            {test.leftOut.length > 0 && <> Without {test.leftOut.join(", ")}: too little history.</>}
          </Typography>
        </>
      )}
    </Box>
  );
}
