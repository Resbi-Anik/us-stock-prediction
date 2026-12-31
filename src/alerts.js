/** Email alerts of the signed-in person (/api/alerts on the server). Every call answers { on, codeSent? }. */

const UNREACHABLE = "The server did not answer. Check your connection and try again.";

async function ask(options) {
  let res;
  try {
    res = await fetch("/api/alerts", options);
  } catch {
    throw new Error(UNREACHABLE);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || typeof body?.on !== "boolean") throw new Error(body?.error || UNREACHABLE);
  return body;
}

export const getAlerts = () => ask();
/** { on: false }, { on: true }, or { on: true, code } with the code sent to the address. */
export const saveAlerts = (change) => ask({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
