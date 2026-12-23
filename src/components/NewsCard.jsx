import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import Link from "@mui/material/Link";
import NewspaperIcon from "@mui/icons-material/Newspaper";
import { useTheme } from "@mui/material/styles";
import { deltaColor } from "../theme.js";
import { timeAgo } from "../format.js";
import ToneMark from "./ToneMark.jsx";

/**
 * What the market is reading right now: headlines from established newsrooms
 * only, and which sectors the week's company news has been kind or unkind to.
 */
export default function NewsCard({ news, loading }) {
  const theme = useTheme();
  if (!news) return null;
  if (!news.market && !news.sectors?.length)
    return (
      <Card>
        <CardContent>
          <Typography variant="h2" sx={{ display: "flex", alignItems: "center", gap: 0.8, mb: 0.4 }}>
            <NewspaperIcon fontSize="small" color="primary" /> In the news
          </Typography>
          <Typography sx={{ fontSize: "0.74rem", color: "text.secondary" }}>
            {loading ? "Headlines are still loading." : "Headlines could not be loaded right now. The ranking does not use them."}
          </Typography>
        </CardContent>
      </Card>
    );
  const good = deltaColor(theme, 1);
  const bad = theme.palette.error.main;
  const m = news.market;
  const sectors = (news.sectors || []).filter((s) => Math.abs(s.tone) >= 0.08);
  const worst = sectors.filter((s) => s.tone < 0).slice(0, 3);
  const best = sectors.filter((s) => s.tone > 0).slice(-3).reverse();
  const span = Math.max(0.3, ...sectors.map((s) => Math.abs(s.tone)));

  const SectorRow = ({ s }) => (
    <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 70px", alignItems: "center", gap: 1, py: 0.25 }}>
      <Typography sx={{ fontSize: "0.72rem", minWidth: 0 }} noWrap>
        {s.sector}
        <Box component="span" sx={{ color: "text.secondary", fontSize: "0.64rem" }}>
          {" "}
          · {s.tone < 0 ? s.neg : s.pos} of {s.n} {s.tone < 0 ? "negative" : "positive"}
        </Box>
      </Typography>
      <Box
        role="img"
        aria-label={`${s.sector} news tone ${s.tone > 0 ? "positive" : "negative"}`}
        sx={{ height: 6, borderRadius: 3, bgcolor: "action.hover", position: "relative", overflow: "hidden" }}
      >
        <Box
          sx={{
            position: "absolute",
            top: 0,
            bottom: 0,
            width: `${Math.min(50, (Math.abs(s.tone) / span) * 50)}%`,
            bgcolor: s.tone > 0 ? good : bad,
            ...(s.tone > 0 ? { left: "50%" } : { right: "50%" }),
          }}
        />
      </Box>
    </Box>
  );

  return (
    <Card>
      <CardContent>
        <Typography variant="h2" sx={{ display: "flex", alignItems: "center", gap: 0.8, mb: 0.4 }}>
          <NewspaperIcon fontSize="small" color="primary" /> In the news
        </Typography>
        <Typography sx={{ fontSize: "0.68rem", color: "text.secondary", mb: 1 }}>
          Market headlines from {(news.publishers || []).join(", ")}. Only these count
          towards the tone.
          {m && m.pos + m.neg >= 3 && (
            <>
              {" "}
              Market headlines in the last 36 hours:{" "}
              <Box component="b" sx={{ color: m.neg > m.pos ? bad : m.pos > m.neg ? good : "text.primary" }}>
                {m.neg} negative, {m.pos} positive
              </Box>
              .
            </>
          )}
        </Typography>

        {m?.headlines?.map((h, i) => (
          <Box key={i} sx={{ display: "flex", gap: 0.8, alignItems: "baseline", py: 0.3 }}>
            <ToneMark tone={h.tone} />
            <Typography sx={{ fontSize: "0.74rem", minWidth: 0 }}>
              <Link href={h.link} target="_blank" rel="noopener noreferrer" underline="always" color="inherit">
                {h.title}
              </Link>
              <Box component="span" sx={{ color: "text.secondary", fontSize: "0.64rem" }}>
                {" "}
                · {h.source} · {timeAgo(h.published)}
              </Box>
            </Typography>
          </Box>
        ))}

        {(worst.length > 0 || best.length > 0) && (
          <Box sx={{ mt: 1.3 }}>
            <Typography sx={{ fontSize: "0.7rem", fontWeight: 700, color: "text.secondary", mb: 0.3 }}>
              Company news by sector, past week
            </Typography>
            {worst.map((s) => (
              <SectorRow key={s.sector} s={s} />
            ))}
            {best.map((s) => (
              <SectorRow key={s.sector} s={s} />
            ))}
          </Box>
        )}
      </CardContent>
    </Card>
  );
}
