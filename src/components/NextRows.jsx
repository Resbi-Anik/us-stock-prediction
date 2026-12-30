import { useEffect, useRef, useState } from "react";
import ButtonBase from "@mui/material/ButtonBase";

export const BATCH = 50;

/**
 * How many rows of a long list to draw: a first batch, then one more each time
 * `more` is called. `must` is the place of a row that has to be drawn whatever
 * the count (the selected one), or -1.
 */
export function useBatch(total, must = -1) {
  const [asked, setAsked] = useState(BATCH);
  const shown = Math.min(total, Math.max(asked, Math.ceil((must + 1) / BATCH) * BATCH));
  return { shown, left: total - shown, more: () => setAsked(shown + BATCH) };
}

/** The end of a list drawn a batch at a time: draws the next batch when scrolled to, or when pressed. */
export default function NextRows({ left, onMore, sx }) {
  const button = useRef(null);
  const more = useRef(onMore);
  more.current = onMore;
  useEffect(() => {
    const el = button.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    // a screen early, so the rows are there before the reader is
    const watch = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && more.current(), { rootMargin: "600px 0px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, [left]); // watched afresh after each batch: the end may still be in view
  if (left <= 0) return null;
  return (
    <ButtonBase
      ref={button}
      onClick={onMore}
      sx={{ width: "100%", minHeight: 44, px: 2, justifyContent: "flex-start", fontSize: "0.8rem", fontWeight: 600, color: "primary.main", "&:hover": { textDecoration: "underline" }, ...sx }}
    >
      Show {Math.min(BATCH, left)} more ({left} not shown)
    </ButtonBase>
  );
}
