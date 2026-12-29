import { useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import Link from "@mui/material/Link";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import DarkModeIcon from "@mui/icons-material/DarkMode";
import LightModeIcon from "@mui/icons-material/LightMode";
import ShowChartIcon from "@mui/icons-material/ShowChart";
import VisibilityIcon from "@mui/icons-material/VisibilityOutlined";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOffOutlined";
import { loadGoogle, signIn, signInWithGoogle, signUp } from "../session.js";

const PASSWORD_MIN = 8; // the server checks it too (auth.js)

// Google's script is set up once per page, however often the button is drawn again
let setUpFor = null;
let whenChosen = () => {};

/** Google's own button, drawn by Google's script. Nothing is shown if that script is blocked. */
function GoogleButton({ clientId, mode, onCredential, onShown }) {
  const holder = useRef(null);
  whenChosen = onCredential;
  const [google, setGoogle] = useState(null);
  useEffect(() => {
    let here = true;
    loadGoogle().then((g) => here && setGoogle(g), () => {});
    return () => {
      here = false;
    };
  }, []);
  useEffect(() => {
    if (!google || !holder.current) return;
    if (setUpFor !== clientId) {
      google.initialize({ client_id: clientId, callback: (answer) => whenChosen(answer.credential), ux_mode: "popup" });
      setUpFor = clientId;
    }
    google.renderButton(holder.current, {
      type: "standard",
      theme: mode === "dark" ? "filled_black" : "outline",
      size: "large",
      text: "continue_with",
      shape: "rectangular",
      logo_alignment: "center",
      locale: "en", // like the rest of the page, whatever the browser's language
      width: Math.min(400, Math.round(holder.current.getBoundingClientRect().width)), // Google's limit
    });
    onShown(true);
  }, [google, clientId, mode, onShown]);
  return <Box ref={holder} sx={{ display: "flex", justifyContent: "center", minHeight: google ? 44 : 0, colorScheme: "light" }} />;
}

/** The only page a visitor sees before signing in. */
export default function SignIn({ googleClientId, mode, onToggleMode, onSignedIn }) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [googleShown, setGoogleShown] = useState(false);

  const enter = async (work) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onSignedIn((await work()).user);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    enter(() => (creating ? signUp(email, password, name) : signIn(email, password)));
  };
  const field = { fullWidth: true, disabled: busy, sx: { "& .MuiInputBase-root": { minHeight: 48 } } };

  return (
    <Box sx={{ minHeight: "100dvh", display: "flex", flexDirection: "column", px: 2, pb: "max(24px, env(safe-area-inset-bottom))" }}>
      <Box sx={{ display: "flex", justifyContent: "flex-end", minHeight: 56, alignItems: "center" }}>
        <IconButton onClick={onToggleMode} aria-label={`Switch to ${mode === "light" ? "dark" : "light"} theme`}>
          {mode === "light" ? <DarkModeIcon fontSize="small" /> : <LightModeIcon fontSize="small" />}
        </IconButton>
      </Box>
      <Box component="main" sx={{ width: "100%", maxWidth: 380, mx: "auto", my: "auto", py: 3, display: "grid", gap: 2.5 }}>
        <Box>
          <Typography variant="h1" sx={{ display: "flex", alignItems: "center", gap: 0.8, fontSize: "1.6rem" }}>
            <ShowChartIcon color="primary" sx={{ fontSize: 28 }} />
            Stock Radar
          </Typography>
          <Typography sx={{ color: "text.secondary", mt: 0.8, fontSize: "0.95rem", lineHeight: 1.45 }}>
            Large US stocks ranked for the next month, with how such rankings did in a 7-year test.
          </Typography>
        </Box>

        <ToggleButtonGroup
          exclusive
          fullWidth
          value={creating ? "create" : "enter"}
          onChange={(e, next) => {
            if (!next || busy) return;
            setCreating(next === "create");
            setError(null);
          }}
          aria-label="Sign in or create an account"
        >
          <ToggleButton value="enter">Sign in</ToggleButton>
          <ToggleButton value="create">Create account</ToggleButton>
        </ToggleButtonGroup>

        {error && <Alert severity="error" sx={{ py: 0.2, alignItems: "center" }}>{error}</Alert>}

        {googleClientId && (
          <>
            <GoogleButton clientId={googleClientId} mode={mode} onCredential={(credential) => enter(() => signInWithGoogle(credential))} onShown={setGoogleShown} />
            {googleShown && (
              <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, color: "text.secondary", fontSize: "0.8rem", "&::before, &::after": { content: '""', flex: 1, borderTop: 1, borderColor: "divider" } }}>
                or with your email
              </Box>
            )}
          </>
        )}

        <Box component="form" onSubmit={submit} sx={{ display: "grid", gap: 1.8 }}>
          {creating && (
            <TextField {...field} label="Name (optional)" name="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
          )}
          <TextField {...field} required label="Email" type="email" name="email" autoComplete={creating ? "email" : "username"} value={email} onChange={(e) => setEmail(e.target.value)} slotProps={{ htmlInput: { maxLength: 254, inputMode: "email", autoCapitalize: "none" } }} />
          <TextField
            {...field}
            required
            label="Password"
            type={visible ? "text" : "password"}
            name="password"
            autoComplete={creating ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            helperText={creating ? `At least ${PASSWORD_MIN} characters.` : undefined}
            slotProps={{
              htmlInput: { minLength: creating ? PASSWORD_MIN : undefined, maxLength: 200 },
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton edge="end" onClick={() => setVisible(!visible)} aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible}>
                      {visible ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
          />
          <Button type="submit" variant="contained" disableElevation disabled={busy} sx={{ height: 48, fontSize: "0.95rem" }}>
            {busy ? <CircularProgress size={20} color="inherit" /> : creating ? "Create account" : "Sign in"}
          </Button>
        </Box>

        <Typography sx={{ fontSize: "0.78rem", color: "text.secondary", lineHeight: 1.5 }}>
          An educational tool, not financial advice.{creating && " Your password is stored only as a one-way hash, and your email is used for nothing but signing in."}{" "}
          <Link href="/privacy.html" color="inherit">Privacy and terms</Link>
        </Typography>
      </Box>
    </Box>
  );
}
