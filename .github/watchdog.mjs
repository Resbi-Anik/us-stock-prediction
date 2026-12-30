/**
 * Looks at the live app's /api/health and says what is wrong, if anything.
 * Run by .github/workflows/watchdog.yml: prints one line for each problem and
 * nothing when all is well. It always exits normally: a failed run would count
 * as a failed check on the latest commit, and could hold back the very deploy
 * that repairs the app.
 */

const HOUR = 3600 * 1000;

/** What is wrong with this answer: a list of sentences, empty when nothing is. */
export function problems(health, now = Date.now()) {
  if (!health) return ["The app does not answer."];
  const out = [];
  if (!health.hasData) out.push(`There is no ranking to show${health.lastError ? `: ${health.lastError}` : ""}.`);
  else {
    // a long weekend is four days, and prices for a day arrive the same day
    const old = (now - Date.parse(health.asOf + "T21:00:00Z")) / (24 * HOUR);
    if (old > 4.5) out.push(`The latest prices are from ${health.asOf}.`);
    if (health.lastError) out.push(`The latest update failed: ${health.lastError}.`);
  }
  const t = health.trackRecord;
  if (t?.error) out.push(`The track record could not be saved or read: ${t.error}.`);
  if (t && t.kept === "memory") out.push("The track record is not being kept: the database settings are missing.");
  if (health.signIn?.accounts === "file" && t?.kept !== "file") out.push("Accounts are kept on a disk that is wiped at each restart.");
  if (health.signIn?.accountsReachable === false) out.push("The accounts database does not answer.");
  return out;
}

if (process.argv[1]?.endsWith("watchdog.mjs")) {
  const url = process.argv[2];
  let found = [];
  // asleep, it takes a minute to start and more to scan: only what is still wrong after that counts
  for (let i = 0; i < 8; i++) {
    const health = await fetch(url, { signal: AbortSignal.timeout(100 * 1000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    found = problems(health);
    if (!found.length && !health.refreshing) break;
    await new Promise((r) => setTimeout(r, 30 * 1000));
  }
  for (const p of found) console.log("- " + p);
}
