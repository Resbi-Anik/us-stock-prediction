import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";

const STEPS = [
  ["See what it does", "Each trading day it ranks about 500 large US companies for the next month, best first. Its lead over the average stock was small in the tests, and may be luck."],
  ["Try it with pretend money", "Open Practice and buy the top 10 with $10,000 that is not real. See how it feels when it goes down."],
  ["If you use real money, buy the group", "The test was of the top 10 bought together in equal parts, at your own broker. One stock alone is close to a coin flip."],
  ["Mark what you bought", "Open the stock and press I bought this. The app then shows what it has made, and the day to look at it again."],
  ["Look once a month", "Buy, Hold and Sell follow one tested rule: keep a stock while it ranks high at the monthly look, replace it when it does not. A bad week is not a reason to sell."],
  ["Let it tell you", "Turn on Notifications in the account menu, at the top right. A stock's own page can also wait for a price."],
];

/** How to begin, in six steps: shown once, and again from the line under the header. */
export default function Guide({ onClose, onPractice }) {
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="guide-title">
      <DialogTitle id="guide-title" sx={{ fontSize: "1.25rem", fontWeight: 680, letterSpacing: "-0.02em" }}>How to use Stock Radar</DialogTitle>
      <DialogContent tabIndex={0}>
        <Box component="ol" sx={{ listStyle: "none", counterReset: "step", m: 0, p: 0, display: "grid", gap: 1.6 }}>
          {STEPS.map(([title, text]) => (
            <Box
              component="li"
              key={title}
              sx={{ counterIncrement: "step", display: "grid", gridTemplateColumns: "28px minmax(0, 1fr)", fontSize: "0.9rem", "&::before": { content: "counter(step)", color: "primary.main", fontWeight: 700, fontSize: "1.05rem", lineHeight: 1.35 } }}
            >
              <div>
                <b>{title}</b>
                <Box sx={{ color: "text.secondary", mt: 0.2 }}>{text}</Box>
              </div>
            </Box>
          ))}
        </Box>
        <Box sx={{ mt: 2, fontSize: "0.85rem", color: "text.secondary" }}>This is not financial advice. Do not put in money you cannot afford to lose.</Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button color="inherit" onClick={onPractice}>Open Practice</Button>
        <Button variant="contained" disableElevation onClick={onClose}>Start</Button>
      </DialogActions>
    </Dialog>
  );
}
