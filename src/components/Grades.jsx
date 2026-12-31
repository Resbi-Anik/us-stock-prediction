import Box from "@mui/material/Box";
import { GRADES } from "../grades.js";

/** A company's grades against its sector (gradesOf, in grades.js), one line each. */
export default function Grades({ grades }) {
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { "@": "minmax(0, 1fr)", "@520": "repeat(2, minmax(0, 1fr))" }, columnGap: 3, rowGap: 0.8 }}>
      {GRADES.map(({ key, label, what }) => (
        <Box key={key} sx={{ display: "flex", gap: 1.2, alignItems: "baseline" }}>
          <Box sx={{ fontSize: "1.35rem", fontWeight: 650, lineHeight: 1.25, width: "1.1em", textAlign: "center", color: grades[key] ? "text.primary" : "text.secondary" }}>{grades[key] || "–"}</Box>
          <Box sx={{ minWidth: 0 }}>
            <Box sx={{ fontSize: "0.85rem", fontWeight: 600 }}>{label}</Box>
            <Box sx={{ fontSize: "0.75rem", color: "text.secondary" }}>{grades[key] ? what : "too little is known"}</Box>
          </Box>
        </Box>
      ))}
    </Box>
  );
}
