import { useState } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { resultWeeks } from "../results.js";
import { dayLabel } from "../format.js";

const SHOWN = 12; // companies on a day before the rest are folded away
const soft = { fontSize: "0.85rem", color: "text.secondary" };
const weekday = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
const weekName = (w) => (w.inWeeks === 0 ? "This week" : w.inWeeks === 1 ? "Next week" : `In ${w.inWeeks} weeks`);

/** The companies of one day, each of which opens its details. */
function Day({ day, stocks, mine, onOpen }) {
  const [all, setAll] = useState(false);
  const always = stocks.filter((s) => mine.has(s.symbol)).length;
  const shown = all ? stocks : stocks.slice(0, Math.max(SHOWN, always));
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { "@": "minmax(0, 1fr)", "@600": "130px minmax(0, 1fr)" }, columnGap: 2, py: 1.2, borderTop: 1, borderColor: "divider" }}>
      <Box sx={{ fontSize: "0.9rem", fontWeight: 600, pt: 0.6 }}>
        {weekday(day)} <Box component="span" sx={{ ...soft, fontWeight: 400, whiteSpace: "nowrap" }}>{dayLabel(day)}</Box>
      </Box>
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(150px, 45%), 1fr))", columnGap: 1.5 }}>
        {shown.map((s) => (
          <ButtonBase
            key={s.symbol}
            onClick={() => onOpen(s.symbol)}
            aria-label={`${s.symbol}, ${s.name}${s.earningsEstimated ? ", expected date" : ""}${mine.has(s.symbol) ? ", yours" : ""}: open details`}
            sx={{ display: "block", textAlign: "left", minWidth: 0, minHeight: 44, py: 0.4, borderRadius: "6px", "&:hover b": { textDecoration: "underline" } }}
          >
            <Box sx={{ fontSize: "0.88rem", whiteSpace: "nowrap" }}>
              <Box component="b" sx={{ fontWeight: 650, color: mine.has(s.symbol) ? "primary.main" : undefined }}>{s.symbol}</Box>
              {mine.has(s.symbol) && <Box component="span" sx={{ ml: 0.6, fontSize: "0.75rem", color: "primary.main" }}>yours</Box>}
              {s.earningsEstimated && <Box component="span" sx={{ ml: 0.6, fontSize: "0.75rem", color: "text.secondary" }}>expected</Box>}
            </Box>
            <Box sx={{ fontSize: "0.75rem", color: "text.secondary", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.name}</Box>
          </ButtonBase>
        ))}
        {stocks.length > shown.length && (
          <ButtonBase onClick={() => setAll(true)} sx={{ justifyContent: "flex-start", minHeight: 44, fontSize: "0.85rem", fontWeight: 600, color: "primary.main", borderRadius: "6px" }}>
            {stocks.length - shown.length} more
          </ButtonBase>
        )}
      </Box>
    </Box>
  );
}

/** The page that says which companies report when. `today` is the reader's own day. */
export default function ResultsCalendar({ stocks, mine, today, onOpen }) {
  const [only, setOnly] = useState("all");
  const list = only === "mine" ? stocks.filter((s) => mine.has(s.symbol)) : stocks;
  const weeks = resultWeeks(list, mine, today);
  return (
    <Box component="section">
      <Typography component="h2" sx={{ fontSize: { "@": "1.6rem", "@600": "2rem" }, fontWeight: 680, letterSpacing: "-0.03em", lineHeight: 1.15 }}>Who reports when</Typography>
      <Typography sx={{ ...soft, mt: 1, mb: 1.8, maxWidth: "72ch" }}>
        Four times a year a company tells its sales and profit, and the price can jump either way that day. The ranking does not foresee
        it. <b>Expected</b> means worked out from last year&apos;s dates: it can be off by days.
      </Typography>
      <ToggleButtonGroup exclusive value={only} onChange={(e, next) => next && setOnly(next)} aria-label="Companies to show">
        <ToggleButton value="all">All companies</ToggleButton>
        <ToggleButton value="mine">Mine only</ToggleButton>
      </ToggleButtonGroup>
      {weeks.map((w) => (
        <Box component="section" key={w.monday} sx={{ mt: 3 }}>
          <Typography variant="h2" sx={{ mb: 0.8 }}>
            {weekName(w)} <Box component="span" sx={{ ...soft, fontWeight: 400 }}>{dayLabel(w.monday)} to {dayLabel(w.friday)} · {w.n} {w.n === 1 ? "company" : "companies"}</Box>
          </Typography>
          {w.days.map((d) => <Day key={d.day} {...d} mine={mine} onOpen={onOpen} />)}
        </Box>
      ))}
      {!weeks.length && (
        <Typography sx={{ ...soft, mt: 3, maxWidth: "72ch" }}>
          {only === "mine" && !mine.size
            ? "You hold and follow no stock yet. Open one and choose Follow or I bought this."
            : only === "mine"
              ? "None of your stocks has a date in the next six weeks."
              : "No dates are known just now. After a restart they take some minutes to load."}
        </Typography>
      )}
    </Box>
  );
}
