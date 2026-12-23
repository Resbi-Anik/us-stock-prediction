import Box from "@mui/material/Box";

/** Longer explanations, folded away behind one line. */
export default function More({ label, children, color = "primary.main", sx }) {
  return (
    <Box
      component="details"
      sx={{
        mt: 1.5,
        "& > summary": {
          cursor: "pointer", width: "fit-content", py: 0.4, fontSize: "0.8rem", fontWeight: 600, color, borderRadius: "6px", listStyle: "none",
          "&::-webkit-details-marker": { display: "none" },
          "&::after": { content: '"+"', ml: 0.7, fontWeight: 500 },
          "&:hover": { textDecoration: "underline" },
        },
        "&[open] > summary::after": { content: '"−"' },
        ...sx,
      }}
    >
      <summary>{label}</summary>
      <Box sx={{ mt: 0.8 }}>{children}</Box>
    </Box>
  );
}
