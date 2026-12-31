import { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import { getPush, testPush, turnOffPush, turnOnPush } from "../push.js";

/** Notifications on this phone or computer: on, off, and a test. `resultsKnown`: the server has dates of quarterly results. */
export default function NotifyDialog({ resultsKnown, onClose }) {
  const [state, setState] = useState(null); // as in getPush, null until the server has answered
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try {
      setState(await work());
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };
  useEffect(() => {
    run(getPush);
  }, []);
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="notify-title">
      <DialogTitle id="notify-title" sx={{ fontSize: "1.1rem", fontWeight: 650 }}>Notifications{state?.possible ? (state.on ? " are on" : " are off") : ""}</DialogTitle>
      <DialogContent sx={{ fontSize: "0.9rem" }}>
        On this device, also while the app is closed:
        <Box component="ul" sx={{ pl: 2.5, my: 1, "& li": { my: 0.3 } }}>
          <li>a price you asked for is reached</li>
          <li>the monthly look says to sell a stock you hold</li>
          <li>a stock you hold or follow fell 10% or more{resultsKnown && ", has results within a week,"} or moved far in the ranking</li>
        </Box>
        The last two come together, at most once after each US trading day.
        {state && !state.possible && (
          <Box sx={{ mt: 1.5 }}>
            {state.homeScreen ? (
              <><b>On an iPhone or iPad</b> this works only from the home screen: in Safari press Share, then <b>Add to Home Screen</b>, open Stock Radar from there and come back to this window.</>
            ) : (
              <b>This browser cannot show notifications.</b>
            )}
          </Box>
        )}
        {state?.blocked && <Box sx={{ mt: 1.5 }}><b>Your browser blocks notifications from this site.</b> Allow them in its settings for this site first.</Box>}
        {state?.others > 0 && <Box sx={{ mt: 1.5, color: "text.secondary", fontSize: "0.82rem" }}>Also on for {state.others} other device{state.others === 1 ? "" : "s"}.</Box>}
        {state?.sent != null && (
          <Box role="status" sx={{ mt: 1.5 }}>
            {state.sent > 0 ? "Sent. If nothing appears in a minute, look in the notification settings of your phone or computer." : "The test could not be sent. Turn notifications off and on again."}
          </Box>
        )}
        {error && <Box role="alert" sx={{ mt: 1.2, color: "error.main", fontSize: "0.85rem" }}>{error}</Box>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {state?.on && <Button sx={{ mr: "auto" }} disabled={busy} onClick={() => run(testPush)}>Send a test</Button>}
        <Button color="inherit" onClick={onClose} disabled={busy}>Close</Button>
        {state?.possible && (
          <Button variant="contained" disableElevation disabled={busy || (state.blocked && !state.on)} onClick={() => run(state.on ? turnOffPush : turnOnPush)}>
            {state.on ? "Turn off" : "Turn on"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
