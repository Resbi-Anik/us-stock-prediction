import { useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import StarIcon from "@mui/icons-material/StarRounded";
import StarOutlineIcon from "@mui/icons-material/StarOutlineRounded";

/** Follows a stock without buying it, or lets it go. onChange(follow) returns a promise; a failure carries the message to show. */
export default function Follow({ on, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const toggle = async () => {
    setBusy(true);
    setError(null);
    await onChange(!on).catch((e) => setError(e.message));
    setBusy(false);
  };
  return (
    <>
      <Button variant="outlined" size="small" aria-pressed={on} disabled={busy} onClick={toggle} startIcon={on ? <StarIcon /> : <StarOutlineIcon />}>
        {on ? "Following" : "Follow"}
      </Button>
      {error && <Box role="alert" sx={{ flexBasis: "100%", fontSize: "0.8rem", color: "error.main" }}>{error}</Box>}
    </>
  );
}
