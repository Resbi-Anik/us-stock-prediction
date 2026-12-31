import TextField from "@mui/material/TextField";

/** For the code sent by email. */
export default function CodeField({ onChange, ...rest }) {
  return (
    <TextField
      fullWidth
      required
      label="Code from the email"
      name="code"
      autoComplete="one-time-code"
      onChange={(e) => onChange(e.target.value)}
      slotProps={{ htmlInput: { maxLength: 20, autoCapitalize: "characters", spellCheck: false } }}
      {...rest}
    />
  );
}
