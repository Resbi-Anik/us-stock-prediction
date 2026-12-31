/** Talking to the server's sign-in (auth.js). The session itself is a cookie scripts cannot read. */

const UNREACHABLE = "The server did not answer. Check your connection and try again.";

async function send(path, options) {
  let res;
  try {
    res = await fetch(path, options);
  } catch {
    throw new Error(UNREACHABLE);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.error || UNREACHABLE);
  return body;
}

const post = (what, body = {}) =>
  send(`/api/auth/${what}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** { required, user: { email, name } | null, googleClientId, mail: whether it can send email }. A sleeping server needs up to a minute. */
export const getSession = () => send("/api/auth/session", { signal: AbortSignal.timeout?.(120 * 1000) });
export const signUp = (email, password, name) => post("signup", { email, password, name });
export const signIn = (email, password) => post("signin", { email, password });
export const signInWithGoogle = (credential) => post("google", { credential });
/** Asks for a code by email; the answer never tells whether the address has an account. */
export const askForCode = (email) => post("forgot", { email });
export const resetPassword = (email, code, password) => post("reset", { email, code, password });
export const signOut = () => post("signout");
/** { email, password: whether it has one } */
export const getAccount = () => send("/api/auth/account");
/** Deletes the account: { password }, or { email } for one without a password. */
export const removeAccount = (proof) => post("remove", proof);

let script = null;
/** Google's sign-in button comes from Google: loaded once, and only where it is shown. */
export function loadGoogle() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  script ||= new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "https://accounts.google.com/gsi/client";
    el.async = true;
    el.onload = () => (window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error("blocked")));
    el.onerror = () => {
      script = null; // a later visit to the page may try again
      el.remove();
      reject(new Error("blocked"));
    };
    document.head.appendChild(el);
  });
  return script;
}
