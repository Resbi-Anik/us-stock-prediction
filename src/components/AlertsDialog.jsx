import { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import CodeField from "./CodeField.jsx";
import { getAlerts, saveAlerts } from "../alerts.js";

/**
 * Turns the email alerts on or off; an address nobody has confirmed yet gets a
 * code first. `resultsKnown`: the server has dates of quarterly results, which
 * its source does not give every host.
 */
export default function AlertsDialog({ email, resultsKnown, onClose }) {
  const [state, setState] = useState(null); // { on, codeSent }, null until the server has answered
  const [code, setCode] = useState("");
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
    run(getAlerts);
  }, []);
  const confirming = !!state?.codeSent;
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="alerts-title">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(() => saveAlerts(state.on ? { on: false } : confirming ? { on: true, code } : { on: true }));
        }}
      >
        <DialogTitle id="alerts-title" sx={{ fontSize: "1.1rem", fontWeight: 650 }}>Email alerts{state ? (state.on ? " are on" : confirming ? "" : " are off") : ""}</DialogTitle>
        <DialogContent sx={{ fontSize: "0.9rem" }}>
          {confirming ? (
            <>
              A code was sent to <b>{email}</b>. Type it here to show the address is yours. If it does not come, look in the spam folder.
              <CodeField autoFocus value={code} onChange={setCode} disabled={busy} sx={{ mt: 2 }} />
            </>
          ) : (
            <>
              At most one email after each US trading day, to <b>{email}</b>, and only when there is news about a stock you hold or follow:
              <Box component="ul" sx={{ pl: 2.5, my: 1, "& li": { my: 0.3 } }}>
                <li>the monthly look says to sell it</li>
                <li>it fell 10% or more</li>
                {resultsKnown && <li>its quarterly results are due within a week</li>}
                <li>it came into the top picks, left them, or moved far in the ranking</li>
              </Box>
            </>
          )}
          {error && <Box role="alert" sx={{ mt: 1.2, color: "error.main", fontSize: "0.85rem" }}>{error}</Box>}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          {confirming && (
            <Button sx={{ mr: "auto" }} disabled={busy} onClick={() => run(() => saveAlerts({ on: true }))}>Send another</Button>
          )}
          <Button color="inherit" onClick={onClose} disabled={busy}>Close</Button>
          <Button type="submit" variant="contained" disableElevation disabled={busy || !state || (confirming && !code.trim())}>
            {confirming ? "Confirm" : state?.on ? "Turn off" : "Turn on"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
