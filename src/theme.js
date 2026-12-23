import { createTheme } from "@mui/material/styles";

/**
 * App theme in both modes. Colors follow the validated data-viz palette:
 * series blue for neutral data marks, status green/red reserved for
 * good/critical (buy/sell), warm off-white / near-black surfaces.
 */
export function getTheme(mode) {
  const light = mode === "light";
  return createTheme({
    palette: {
      mode,
      primary: { main: light ? "#1f66bd" : "#5b9df0" },
      info: { main: light ? "#1f66bd" : "#6cb0ff" },
      success: {
        // all three keep at least 4.5:1 contrast as text and behind chip labels
        main: light ? "#0a7a0a" : "#4cc04c",
        dark: light ? "#006300" : "#4cc04c",
        contrastText: light ? "#ffffff" : "#0b0b0b",
      },
      error: { main: light ? "#c43030" : "#f28b82", contrastText: light ? "#ffffff" : "#0b0b0b" },
      warning: { main: light ? "#9a4a00" : "#ffb74d", contrastText: light ? "#ffffff" : "#0b0b0b" },
      background: {
        default: light ? "#f9f9f7" : "#0d0d0d",
        paper: light ? "#fcfcfb" : "#1a1a19",
      },
      text: {
        primary: light ? "#0b0b0b" : "#ffffff",
        secondary: light ? "#52514e" : "#c3c2b7",
      },
      divider: light ? "rgba(11,11,11,0.10)" : "rgba(255,255,255,0.10)",
    },
    shape: { borderRadius: 16 },
    typography: {
      fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
      h1: { fontSize: "1.5rem", fontWeight: 800, letterSpacing: "-0.02em" },
      h2: { fontSize: "1rem", fontWeight: 700, letterSpacing: "-0.01em" },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          html: { scrollPaddingTop: 96 }, // a focused control is never under the sticky header
          "a:focus-visible": { outline: `2px solid ${light ? "#1f66bd" : "#5b9df0"}`, outlineOffset: 2, borderRadius: 2 },
        },
      },
      MuiButtonBase: {
        styleOverrides: {
          root: { "&.Mui-focusVisible": { outline: `2px solid ${light ? "#1f66bd" : "#5b9df0"}`, outlineOffset: 2 } },
        },
      },
      MuiInputBase: {
        styleOverrides: { input: { "&::placeholder": { opacity: 1, color: light ? "#52514e" : "#c3c2b7" } } },
      },
      // no grey overlay on dark dialogs: it lowered contrast and split the header
      MuiDialog: { styleOverrides: { paper: { backgroundImage: "none" } } },
      MuiButton: {
        styleOverrides: {
          root: { textTransform: "none", borderRadius: 999, fontWeight: 600 },
        },
      },
      MuiCard: {
        defaultProps: { variant: "outlined" },
        styleOverrides: {
          root: {
            transition: "box-shadow 0.2s ease, transform 0.2s ease",
            "&:hover": {
              boxShadow: light
                ? "0 8px 28px rgba(11, 11, 11, 0.08)"
                : "0 8px 28px rgba(0, 0, 0, 0.55)",
              transform: "translateY(-1px)",
            },
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          label: { fontWeight: 700, letterSpacing: "0.04em" },
        },
      },
      MuiLinearProgress: {
        styleOverrides: {
          root: { borderRadius: 999 },
          bar: { borderRadius: 999 },
        },
      },
    },
  });
}

/** Gradient used for the brand title and accents (blue → aqua). */
export const BRAND_GRADIENT = "linear-gradient(90deg, #2a78d6, #15966a)";

/** Color for positive/negative delta text, readable in the current mode. */
export function deltaColor(theme, value) {
  if (value == null) return "text.secondary";
  return value >= 0 ? theme.palette.success.dark : theme.palette.error.main;
}
