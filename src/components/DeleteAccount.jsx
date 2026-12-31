import { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import TextField from "@mui/material/TextField";
import { getAccount, removeAccount } from "../session.js";

/** Deletes the account for good, after its password, or its address typed out when it signs in with Google. */
export default function DeleteAccount({ onClose, onRemoved }) {
  const [account, setAccount] = useState(null); // { email, password: whether it has one }
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    getAccount().then(setAccount, (e) => setError(e.message));
  }, []);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await removeAccount(account.password ? { password: typed } : { email: typed });
      onRemoved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="delete-account-title">
      <form onSubmit={submit}>
        <DialogTitle id="delete-account-title" sx={{ fontSize: "1.1rem", fontWeight: 650 }}>Delete your account?</DialogTitle>
        <DialogContent sx={{ fontSize: "0.9rem" }}>
          This deletes {account ? <b>{account.email}</b> : "the account"} with everything kept for it: the stocks you hold, sold and follow, your alerts and your practice money. It cannot be undone.
          {account && (
            <TextField
              key={account.password ? "password" : "email"}
              autoFocus
              fullWidth
              required
              size="small"
              type={account.password ? "password" : "email"}
              autoComplete={account.password ? "current-password" : "off"}
              label={account.password ? "Your password" : "Type your email address to confirm"}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              disabled={busy}
              sx={{ mt: 2 }}
            />
          )}
          {error && <Box role="alert" sx={{ mt: 1.2, color: "error.main", fontSize: "0.85rem" }}>{error}</Box>}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button color="inherit" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" color="error" variant="contained" disableElevation disabled={busy || !account || !typed}>Delete account</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
