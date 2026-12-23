import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import { deltaColor } from "../theme.js";

/** Good / bad / neutral news as a sign as well as a colour. */
export default function ToneMark({ tone }) {
  const theme = useTheme();
  const [sign, label, color] =
    tone > 0
      ? ["+", "positive", deltaColor(theme, 1)]
      : tone < 0
        ? ["−", "negative", theme.palette.error.main]
        : ["·", "neutral", theme.palette.text.secondary];
  return (
    <Box
      component="span"
      role="img"
      aria-label={label}
      sx={{ flexShrink: 0, width: 10, textAlign: "center", fontWeight: 800, fontSize: "0.85rem", lineHeight: 1, color }}
    >
      {sign}
    </Box>
  );
}
