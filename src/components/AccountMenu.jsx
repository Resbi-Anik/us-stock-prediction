import { useState } from "react";
import Box from "@mui/material/Box";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import AccountIcon from "@mui/icons-material/AccountCircleOutlined";
import LogoutIcon from "@mui/icons-material/LogoutOutlined";
import DeleteIcon from "@mui/icons-material/DeleteOutlined";
import DeleteAccount from "./DeleteAccount.jsx";

/** Who is signed in, and the two ways out: for now, and for good. Nothing where the app runs without sign-in. */
export default function AccountMenu({ user, onSignOut, onRemoved }) {
  const [deleting, setDeleting] = useState(false);
  const [anchor, setAnchor] = useState(null);
  if (!user) return null;
  return (
    <>
      <IconButton onClick={(e) => setAnchor(e.currentTarget)} aria-label={`Account, signed in as ${user.email}`} aria-haspopup="menu" aria-expanded={anchor ? "true" : undefined}>
        <AccountIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: "bottom", horizontal: "right" }} transformOrigin={{ vertical: "top", horizontal: "right" }}>
        <Box sx={{ px: 2, pt: 0.5, pb: 1.2, maxWidth: 280, overflowWrap: "anywhere" }}>
          {user.name && <Box sx={{ fontWeight: 600, fontSize: "0.9rem" }}>{user.name}</Box>}
          <Box sx={{ color: "text.secondary", fontSize: "0.82rem" }}>{user.email}</Box>
        </Box>
        <Divider />
        <MenuItem
          onClick={() => {
            setAnchor(null);
            onSignOut();
          }}
          sx={{ gap: 1.2, fontSize: "0.9rem", mt: 0.5 }}
        >
          <LogoutIcon fontSize="small" />
          Sign out
        </MenuItem>
        <MenuItem
          onClick={() => {
            setAnchor(null);
            setDeleting(true);
          }}
          sx={{ gap: 1.2, fontSize: "0.9rem" }}
        >
          <DeleteIcon fontSize="small" />
          Delete account
        </MenuItem>
      </Menu>
      {deleting && <DeleteAccount onClose={() => setDeleting(false)} onRemoved={onRemoved} />}
    </>
  );
}
