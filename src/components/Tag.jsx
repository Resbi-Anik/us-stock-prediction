import Box from "@mui/material/Box";
import { alpha, useTheme } from "@mui/material/styles";

/** A short fact on a soft tint; coloured only when the colour means something. */
export default function Tag({ color, children, title }) {
  const theme = useTheme();
  const main = color ? theme.palette[color].main : null;
  return (
    <Box component="span" title={title} sx={{ display: "inline-block", px: 1, py: 0.35, borderRadius: "7px", fontSize: "0.78rem", fontWeight: 600, lineHeight: 1.4, color: main || "text.secondary", bgcolor: main ? alpha(main, 0.09) : "action.hover" }}>
      {children}
    </Box>
  );
}
