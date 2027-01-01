/**
 * Email alerts about the stocks someone holds or follows — no dependencies.
 *
 * WHEN ONE IS SENT
 *
 *   At most one a trading day, made from its closing prices, and only when
 *   there is something new (digest, below). What was told is remembered, so
 *   the same results date or sale is not repeated every day.
 *
 * TO WHOM
 *
 *   Only to someone who turned them on, at an address known to be theirs:
 *   Google has confirmed it, or a code sent to it was typed in. Every email
 *   has a link that turns them off without signing in.
 *
 * NEVER TWICE
 *
 *   The day is claimed in the store before anything is sent, so neither a
 *   restart nor a second copy of the server during a deploy sends it again.
 *   The claim is given back only when the mail service is refusing everything, or
 *   when no device of someone could be reached: that is tried a few times more.
 *
 * Kept where the accounts are: the table `alerts`, one row a person who has
 * them on, or alerts.json in the data directory.
 */

const { d1Client } = require("./auth.js");

const FILE = "alerts.json";
const FALL = -10; // %, in a day or a week
const SOON_DAYS = 7;
const FAR = 0.1; // of all places in the ranking
const DAY_MS = 86400000;
const AGAIN = { fell: 7, results: 30, look: 60 }; // days until the same thing may be told again
const MAX_A_DAY = 200; // of the mail service's 300: the rest is for sign-in codes
const RETRY_MS = 30 * 60 * 1000;
const MAX_TRIES = 6; // a day, for one whose devices cannot be reached

const signed = (v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY_MS;
const dayName = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * What is new for one person after a trading day.
 *   day       that day
 *   held      their holdings as holdings.js describes them ({ symbol, day, held }), with
 *             `lookPlace` for one that was looked at before today (server.js)
 *   followed  symbols
 *   stocks    the day's ranking, as the page gets it;  unranked  the stocks without a rank, which
 *             are told of too, but never to be sold or as having moved
 *   before    the symbols by the tested ranking of an earlier day, best first; null when none compares
 *   rule      { n, keepTop, horizon } of the tested routine, or null
 *   told      { key: the day it was told }
 * Returns { lines: [{ symbol, text }], told }.
 */
function digest({ day, held, followed, stocks, unranked = [], before, rule, told = {} }) {
  const next = Object.fromEntries(Object.entries(told).filter(([k, d]) => daysBetween(d, day) < (AGAIN[k.split(":")[0]] ?? 0)));
  const isNew = (key) => {
    if (next[key]) return false;
    next[key] = day;
    return true;
  };
  const by = new Map([...unranked, ...stocks].map((s) => [s.symbol, s]));
  const place = new Map([...stocks].sort((a, b) => b.validatedPct - a.validatedPct).map((s, i) => [s.symbol, i + 1]));
  const was = before && new Map(before.map((s, i) => [s, i + 1]));
  const far = Math.max(10, Math.round(stocks.length * FAR));
  const lines = [];

  for (const h of held) {
    const at = place.get(h.symbol);
    const month = rule && h.held != null ? Math.floor(h.held / rule.horizon) : 0;
    // looked at once a month, like the routine that was tested: a stock kept then is not judged again the day after
    if (at && month > 0 && !(h.lookPlace <= rule.keepTop) && isNew(`look:${h.symbol}:${h.day}:${month}`) && at > rule.keepTop) {
      lines.push({ symbol: h.symbol, text: `${h.symbol}: held a month and now ranked ${at}, out of the top ${rule.keepTop}. The tested routine sells it and buys the best-ranked stock you do not hold. (If you set your own trading cost in the app, go by what the app says.)` });
    }
  }
  for (const symbol of new Set([...held.map((h) => h.symbol), ...followed])) {
    const s = by.get(symbol);
    if (!s) continue;
    const [fall, span] = s.chg1d <= FALL ? [s.chg1d, "in a day"] : s.chg5d <= FALL ? [s.chg5d, "in a week"] : [];
    if (fall != null && isNew(`fell:${symbol}`)) lines.push({ symbol, text: `${symbol} fell: ${signed(fall)} ${span}. Find out why before ${s.unranked ? "you act" : "relying on its rank"}.` });
    if (s.earningsInDays != null && s.earningsInDays >= 0 && s.earningsInDays <= SOON_DAYS && isNew(`results:${symbol}`)) {
      lines.push({ symbol, text: `${symbol} has quarterly results ${s.earningsEstimated ? "expected around" : "on"} ${dayName(s.earningsDate)}. Prices can jump either way.` });
    }
    const [from, to] = [was?.get(symbol), place.get(symbol)];
    if (!from || !rule) continue;
    if (to <= rule.n && from > rule.n) lines.push({ symbol, text: `${symbol} came into the top ${rule.n}: ${from} to ${to}.` });
    else if (from <= rule.n && to > rule.n) lines.push({ symbol, text: `${symbol} left the top ${rule.n}: ${from} to ${to}.` });
    else if (Math.abs(to - from) >= far) lines.push({ symbol, text: `${symbol} moved from ${from} to ${to} in the ranking.` });
  }
  return { lines, told: next };
}

/** The same as a notification: the first few, and how many more. */
function note(day, lines) {
  const some = lines.slice(0, 4);
  return {
    title: `Stock Radar: ${lines.length === 1 ? lines[0].symbol : `${lines.length} things about your stocks`}`,
    body: [...some.map((l) => l.text), ...(lines.length > some.length ? [`And ${lines.length - some.length} more in the app.`] : [])].join("\n"),
    tag: `day-${day}`,
  };
}

/** The email for some lines. */
function letter(day, lines, { appUrl, offUrl }) {
  const names = [...new Set(lines.map((l) => l.symbol))];
  return {
    subject: `Stock Radar, ${dayName(day)}: ${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""}`,
    text: [
      `After the close of ${dayName(day)}, about the stocks you hold or follow:`,
      ...lines.map((l) => `- ${l.text}`),
      `The app: ${appUrl}`,
      "Not financial advice. The ranking's edge is small and may be luck, and a change of rank is not by itself a reason to trade.",
      `Turn these emails off: ${offUrl}`,
    ].join("\n\n"),
  };
}

// ---------- where it is kept ----------
// a row: { userId, email, lastDay, told }

const parse = (text) => {
  try {
    const v = JSON.parse(text || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {}; // a damaged row
  }
};

/** alerts.json in the data directory. */
function fileAlerts(files) {
  let all = null;
  const load = () => (all ||= new Map((files.readJson(FILE)?.rows || []).map((r) => [r.userId, r])));
  const save = () => files.writeJson(FILE, { rows: [...load().values()] });
  const edit = (id, patch) => {
    const r = load().get(id);
    if (r) Object.assign(r, patch);
    save();
  };
  return {
    kind: "file",
    get: async (id) => (load().has(id) ? { ...load().get(id) } : null),
    list: async () => [...load().values()].map((r) => ({ ...r })),
    async add(userId, email) {
      if (!load().has(userId)) load().set(userId, { userId, email, lastDay: "", told: {} });
      save();
    },
    async remove(id) {
      load().delete(id);
      save();
    },
    /** Takes the day for this person: false when it was taken already. */
    async claim(id, day) {
      const r = load().get(id);
      if (!r || r.lastDay >= day) return false;
      edit(id, { lastDay: day });
      return true;
    },
    release: async (id, day, before) => load().get(id)?.lastDay === day && edit(id, { lastDay: before }),
    told: async (id, told) => edit(id, { told }),
  };
}

const D1_TABLE = `CREATE TABLE IF NOT EXISTS alerts (
  user_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  last_day TEXT NOT NULL,
  told TEXT NOT NULL,
  created_at INTEGER NOT NULL
)`;

/** A table in the accounts' Cloudflare D1 database, made on first use. `options` as for d1Client in auth.js. */
function d1Alerts(options, now = Date.now) {
  const run = d1Client({ what: "alerts database", ...options });
  let table = null;
  const query = async (sql, params) => {
    await (table ||= run(D1_TABLE).catch((e) => {
      table = null; // ask again next time
      throw e;
    }));
    return run(sql, params);
  };
  const row = (r) => r && { userId: r.user_id, email: r.email, lastDay: r.last_day, told: parse(r.told) };
  return {
    kind: "cloudflare-d1",
    get: async (id) => row((await query("SELECT * FROM alerts WHERE user_id = ? LIMIT 1", [id]))[0]) || null,
    list: async () => (await query("SELECT * FROM alerts ORDER BY created_at")).map(row),
    add: async (id, email) => void (await query("INSERT INTO alerts (user_id, email, last_day, told, created_at) VALUES (?, ?, '', '{}', CAST(? AS INTEGER)) ON CONFLICT(user_id) DO NOTHING", [id, email, now()])),
    remove: async (id) => void (await query("DELETE FROM alerts WHERE user_id = ?", [id])),
    claim: async (id, day) => (await query("UPDATE alerts SET last_day = ? WHERE user_id = ? AND last_day < ? RETURNING user_id", [day, id, day])).length > 0,
    release: async (id, day, before) => void (await query("UPDATE alerts SET last_day = ? WHERE user_id = ? AND last_day = ?", [before, id, day])),
    told: async (id, told) => void (await query("UPDATE alerts SET told = ? WHERE user_id = ?", [JSON.stringify(told), id])),
  };
}

/** The app's own setup, from its settings: beside the accounts. `files` is store.js. */
function fromEnv(files, env = process.env) {
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_D1_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN: token } = env;
  return accountId && databaseId && token ? d1Alerts({ accountId, databaseId, token }) : fileAlerts(files);
}

// ---------- sending ----------

/**
 * Sends a day's messages, once. `run(day, about)` may be called as often as one
 * likes: it does nothing while at work, once the day is done, or for half an
 * hour after a failure.
 *   store   where the rows are;  mail  mail.js;  urls(userId) -> { appUrl, offUrl }
 *   about(userId) -> what digest needs about a person, besides `told`
 *   deliver(row, day, lines)  sends them another way than by email (push.js); `most` messages a day
 */
function createSender({ store, mail, urls, deliver, most = MAX_A_DAY, now = Date.now }) {
  const send = deliver || ((row, day, lines) => mail.send({ to: row.email, ...letter(day, lines, urls(row.userId)) }));
  let busy = false;
  let doneDay = null;
  let notBefore = 0;
  let sent = { day: null, n: 0 };
  let tries = { day: null, by: new Map() };
  const mailed = new Map(); // person -> the day of their last email: turning alerts off and on again forgets the row
  async function run(day, about) {
    if ((!deliver && !mail.on) || busy || doneDay === day || now() < notBefore) return 0;
    busy = true;
    let n = 0;
    let later = false;
    if (tries.day !== day) tries = { day, by: new Map() };
    try {
      for (const row of await store.list()) {
        if (row.lastDay >= day || mailed.get(row.userId) === day) continue;
        const today = new Date(now()).toISOString().slice(0, 10);
        if (sent.day !== today) sent = { day: today, n: 0 };
        if (sent.n >= most) throw new Error("enough messages for today");
        const { lines, told } = digest({ day, told: row.told, ...(await about(row.userId)) });
        if (!(await store.claim(row.userId, day))) continue;
        if (lines.length) {
          sent.n++;
          try {
            await send(row, day, lines);
            n++;
            mailed.set(row.userId, day);
          } catch (e) {
            // it may have gone out, and one missing is better than two; and one
            // address that is refused must not keep the emails from everyone else
            if (e.refused && !e.letter) {
              await store.release(row.userId, day, row.lastDay);
              throw e;
            }
            if (e.later) {
              const tried = (tries.by.get(row.userId) || 0) + 1;
              tries.by.set(row.userId, tried);
              if (tried < MAX_TRIES) {
                await store.release(row.userId, day, row.lastDay);
                later = true;
              }
              continue;
            }
            if (e.letter) continue; // not told: say it another day
            mailed.set(row.userId, day);
          }
        }
        await store.told(row.userId, told);
      }
      if (later) notBefore = now() + RETRY_MS;
      else doneDay = day;
    } catch (e) {
      notBefore = now() + RETRY_MS;
      throw e;
    } finally {
      busy = false;
    }
    return n;
  }
  /** Someone new turned them on: look at the day again. */
  const again = () => {
    doneDay = null;
  };
  return { run, again };
}

/** The page behind the link in an email. Turning off takes a button: some mail services open every link by themselves. */
function offPage(done) {
  const body = done
    ? "<h1>Email alerts are off</h1><p>You can turn them on again in the account menu of the app.</p>"
    : '<h1>Turn off email alerts?</h1><form method="post"><button>Turn off</button></form>';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Stock Radar</title>
<style>:root{color-scheme:light dark}body{font:16px/1.6 system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 20px}h1{font-size:1.4rem}button{font:inherit;font-weight:600;padding:10px 18px;border-radius:10px;cursor:pointer}</style>
${body}<p><a href="/">Stock Radar</a></p></html>`;
}

module.exports = { digest, letter, note, fileAlerts, d1Alerts, fromEnv, createSender, offPage };
