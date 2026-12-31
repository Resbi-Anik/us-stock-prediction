import Box from "@mui/material/Box";
import { FALLEN_BY } from "../summary.js";

/** What the list of fallen stocks is, and how such stocks went on (README, "Fallen stocks"). */
export default function FallenNote() {
  return (
    <Box>
      Down {FALLEN_BY}% or more from the past year&apos;s high, and in the top half of the ranking for the next month. Of all S&amp;P 500 stocks down that far
      since 2018, 64% stood higher a year later (63% of any stock did) and 23% got back to the old high within it, but{" "}
      <b>46% fell another 20% or more</b> along the way.
      Failed companies without prices are not counted, so the truth is worse. No sign tested tells which ones recover.
    </Box>
  );
}
