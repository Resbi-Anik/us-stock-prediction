import { createTheme } from "@mui/material/styles";

/**
 * App theme in both modes. Colors follow the validated data-viz palette:
 * series blue for neutral data marks, status green/red reserved for
 * good/critical. Flat surfaces divided by hairlines; only side panels are tinted.
 */
export function getTheme(mode) {
  const light = mode === "light";
  const accent = light ? "#2b59d9" : "#8fb1ff";
  return createTheme({
    palette: {
      mode,
      primary: { main: accent },
      info: { main: accent },
      success: {
        // all three keep at least 4.5:1 contrast as text and behind chip labels
        main: light ? "#0a7a0a" : "#4cc04c",
        dark: light ? "#006300" : "#4cc04c",
        contrastText: light ? "#ffffff" : "#0b0b0b",
      },
      error: { main: light ? "#c43030" : "#f28b82", contrastText: light ? "#ffffff" : "#0b0b0b" },
      warning: { main: light ? "#9a4a00" : "#ffb74d", contrastText: light ? "#ffffff" : "#0b0b0b" },
      background: {
        default: light ? "#ffffff" : "#0d0f13",
        paper: light ? "#ffffff" : "#14171c",
      },
      surface: { side: light ? "#f6f7f9" : "#13161b" }, // the list beside the page
      text: {
        primary: light ? "#10151c" : "#f3f5f7",
        secondary: light ? "#4d5865" : "#b3bbc6",
      },
      divider: light ? "rgba(16,21,28,0.09)" : "rgba(255,255,255,0.09)",
    },
    shape: { borderRadius: 12 },
    typography: {
      fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
      h1: { fontSize: "1.05rem", fontWeight: 700, letterSpacing: "-0.02em" },
      h2: { fontSize: "1.1rem", fontWeight: 650, letterSpacing: "-0.015em" },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          html: { scrollPaddingTop: 90, scrollPaddingBottom: 80 }, // a focused control is never under the bars
          "a:focus-visible, summary:focus-visible": { outline: `2px solid ${accent}`, outlineOffset: 2, borderRadius: 2 },
        },
      },
      MuiButtonBase: {
        styleOverrides: {
          root: { fontFamily: "inherit", "&.Mui-focusVisible": { outline: `2px solid ${accent}`, outlineOffset: 2 } },
        },
      },
      MuiInputBase: {
        styleOverrides: { root: { backgroundColor: light ? "#ffffff" : "#15181d" }, input: { "&::placeholder": { opacity: 1, color: light ? "#4d5865" : "#b3bbc6" } } },
      },
      // no grey overlay on dark dialogs: it lowered contrast and split the header
      MuiDialog: { styleOverrides: { paper: { backgroundImage: "none" } } },
      MuiButton: {
        styleOverrides: {
          root: { textTransform: "none", borderRadius: 10, fontWeight: 600 },
        },
      },
      MuiToggleButtonGroup: {
        styleOverrides: { root: { padding: 3, gap: 3, borderRadius: 10, backgroundColor: light ? "#e9ecf1" : "#1f242c" } },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            textTransform: "none", fontWeight: 600, fontSize: "0.85rem", padding: "5px 12px", color: light ? "#4d5865" : "#b3bbc6",
            "&&": { border: 0, margin: 0, borderRadius: 8 },
            "&.Mui-selected, &.Mui-selected:hover": {
              color: light ? "#10151c" : "#f3f5f7", backgroundColor: light ? "#ffffff" : "#343b45", boxShadow: "0 1px 2px rgba(16, 21, 28, 0.12)",
            },
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          label: { fontWeight: 600 },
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

/** Color for positive/negative delta text, readable in the current mode. */
export function deltaColor(theme, value) {
  if (value == null) return "text.secondary";
  return value >= 0 ? theme.palette.success.dark : theme.palette.error.main;
}
