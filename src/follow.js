/** The stocks the signed-in person follows (follow.js on the server), as a list of symbols. */

const UNREACHABLE = "The server did not answer. Check your connection and try again.";

async function ask(options) {
  let res;
  try {
    res = await fetch("/api/follow", options);
  } catch {
    throw new Error(UNREACHABLE);
  }
  const body = await res.json().catch(() => null);
  if (res.ok && Array.isArray(body?.symbols)) return body.symbols;
  throw Object.assign(new Error(body?.error || UNREACHABLE), { signedOut: res.status === 401 });
}

export const getFollowed = () => ask();
export const saveFollow = (symbol, follow) =>
  ask({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ symbol, follow }) });
