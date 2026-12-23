import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";

/** A titled part of the page, set apart by a line rather than a box. */
export default function Block({ title, children }) {
  return (
    <Box component="section" sx={{ borderTop: 1, borderColor: "divider", pt: 2, minWidth: 0 }}>
      <Typography variant="h2" sx={{ mb: 1 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}
