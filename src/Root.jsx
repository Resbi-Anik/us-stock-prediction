import { useCallback, useEffect, useMemo, useState } from "react";
import { ThemeProvider } from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Typography from "@mui/material/Typography";
import App from "./App.jsx";
import SignIn from "./components/SignIn.jsx";
import { getTheme } from "./theme.js";
import { saved } from "./saved.js";
import { getSession, signOut } from "./session.js";
import { forgetDevice } from "./push.js";

const SLOW_AFTER_MS = 4000; // the host puts an unused server to sleep; say so instead of looking stuck

function initialMode() {
  const last = saved.get("theme");
  if (last === "light" || last === "dark") return last;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** The theme, and the door: the app itself is shown only to someone who is signed in. */
export default function Root() {
  const [mode, setMode] = useState(initialMode);
  const theme = useMemo(() => getTheme(mode), [mode]);
  const toggleMode = () =>
    setMode((m) => {
      const next = m === "light" ? "dark" : "light";
      saved.set("theme", next);
      return next;
    });

  const [session, setSession] = useState(null); // null until the server has said who this is
  const [error, setError] = useState(null);
  const [slow, setSlow] = useState(false);
  const ask = useCallback(() => {
    setError(null);
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    getSession()
      .then(setSession, (e) => setError(e.message))
      .finally(() => clearTimeout(timer));
  }, []);
  useEffect(ask, [ask]);

  const leave = useCallback(() => setSession((s) => s && { ...s, user: null }), []);
  /** On purpose, so Google must not sign the same person straight in again. */
  const leaveForGood = useCallback(() => {
    window.google?.accounts?.id?.disableAutoSelect?.();
    leave();
  }, [leave]);
  const onSignOut = useCallback(async () => {
    await forgetDevice().catch(() => {}); // while the session still counts
    await signOut().catch(() => {}); // the cookie could not be removed: the page still closes
    leaveForGood();
  }, [leaveForGood]);

  const inside = session && (!session.required || session.user);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {inside ? (
        <App mode={mode} onToggleMode={toggleMode} user={session.user} mail={session.mail} onSignOut={onSignOut} onRemoved={leaveForGood} onSignedOut={leave} />
      ) : session ? (
        <SignIn googleClientId={session.googleClientId} mail={session.mail} mode={mode} onToggleMode={toggleMode} onSignedIn={(user) => setSession({ ...session, user })} />
      ) : (
        <Box role="status" sx={{ minHeight: "100dvh", display: "grid", placeContent: "center", justifyItems: "center", gap: 1.5, px: 3, textAlign: "center", color: "text.secondary" }}>
          {error ? (
            <>
              <Typography>{error}</Typography>
              <Button variant="outlined" onClick={ask}>Try again</Button>
            </>
          ) : (
            <>
              <CircularProgress size={30} />
              {slow && <Typography>Waking the server. This can take up to a minute.</Typography>}
            </>
          )}
        </Box>
      )}
    </ThemeProvider>
  );
}
