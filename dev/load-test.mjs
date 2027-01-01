/**
 * Load test, for development: does the app stay within the live host's memory?
 *
 *   npm run load-test                 4 full reloads of every stock, 5 readers
 *   npm run load-test -- --rounds 10 --readers 20
 *   npm run load-test -- --days 0    without past rankings (520 days otherwise: all that are ever kept)
 *   npm run load-test -- --filings    also downloads the SEC filings (slow: uses
 *                                     SEC_CONTACT_EMAIL from .env, as the app does)
 *
 * It runs a copy of the server in a temporary folder, with the start command of
 * render.yaml and without sign-in, so neither the track record nor any account
 * is touched. Prices are downloaded once a day and replayed after that. Memory
 * is this computer's: a Linux host may differ by some tens of MB, and only there
 * do the MALLOC_ settings of render.yaml count: together they save about 100 MB.
 */
import { fork } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIMIT_MB = 512; // Render's free plan
const CLOSE_MB = 470; // nearer than this is not safe
const DAY_MS = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;

const { values: opts } = parseArgs({
  options: { rounds: { type: "string", default: "4" }, readers: { type: "string", default: "5" }, port: { type: "string", default: "3130" }, days: { type: "string", default: "520" }, filings: { type: "boolean", default: false } },
});
const [rounds, readers, port] = [opts.rounds, opts.readers, opts.port].map(Number);
if (![rounds, readers, port].every((n) => Number.isInteger(n) && n > 0)) throw new Error("--rounds, --readers and --port take a whole number above 0");

const require = createRequire(import.meta.url);
const { httpGet, mapWithConcurrency } = require("../yahoo.js");
const { WATCHLIST, LEFT } = require("../universe.js");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- the prices, once a day ----------

const answers = path.join(tmpdir(), "stock-radar-load-test");
mkdirSync(answers, { recursive: true });
const missing = ["SPY", ...WATCHLIST, ...LEFT].filter((s) => {
  const file = path.join(answers, encodeURIComponent(s) + ".json");
  return !existsSync(file) || Date.now() - statSync(file).mtimeMs > DAY_MS;
});
if (missing.length) {
  console.log(`Downloading the prices of ${missing.length} stocks, kept for a day...`);
  await mapWithConcurrency(missing, 6, async (s) => {
    const res = await httpGet(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=10y&interval=1d&events=splits`);
    if (res.status === 200) writeFileSync(path.join(answers, encodeURIComponent(s) + ".json"), res.body);
  });
}

// ---------- a copy of the server that reloads all the time ----------

const app = mkdtempSync(path.join(tmpdir(), "stock-radar-load-"));
for (const f of readdirSync(ROOT)) if ((f.endsWith(".js") && f !== "vite.config.js") || f === "package.json") cpSync(path.join(ROOT, f), path.join(app, f));
let server = readFileSync(path.join(app, "server.js"), "utf8");
for (const [name, ms] of [["FULL_REFRESH_MS", 1500], ["CACHE_TTL_MS", 1000]]) {
  const line = new RegExp(`^const ${name} = [^;]+;`, "m");
  if (!line.test(server)) throw new Error(`server.js has no ${name} any more: update dev/load-test.mjs`);
  server = server.replace(line, `const ${name} = ${ms};`);
}
writeFileSync(path.join(app, "server.js"), server);

const host = readFileSync(path.join(ROOT, "render.yaml"), "utf8");
const flags = /startCommand: node (.*) server\.js/.exec(host)?.[1].split(/\s+/);
const malloc = Object.fromEntries([...host.matchAll(/key: (MALLOC_\w+)\s+value: "(\d+)"/g)].map((m) => [m[1], m[2]])); // counts on Linux only
if (!flags) throw new Error("render.yaml has no start command to copy");
const own = existsSync(path.join(ROOT, ".env")) ? parseEnv(readFileSync(path.join(ROOT, ".env"), "utf8")) : {};
if (opts.filings && !own.SEC_CONTACT_EMAIL) throw new Error("--filings needs SEC_CONTACT_EMAIL in .env");

const child = fork(path.join(app, "server.js"), {
  cwd: app,
  execArgv: ["-r", path.join(ROOT, "dev", "load-hook.cjs"), ...flags],
  // RENDER: as on the live host, prices are not saved to disk
  env: { PATH: process.env.PATH, ...malloc, RENDER: "1", AUTH: "off", PORT: String(port), LOAD_TEST_ANSWERS: answers, LOAD_TEST_DAYS: opts.days, CLOUDFLARE_ACCOUNT_ID: "test", CLOUDFLARE_D1_DATABASE_ID: "test", CLOUDFLARE_API_TOKEN: "test", ...(opts.filings ? { SEC_CONTACT_EMAIL: own.SEC_CONTACT_EMAIL } : {}) },
  stdio: ["ignore", "ignore", "pipe", "ipc"],
});
let errors = "";
let ended = null;
const peak = { rss: 0, heap: 0 };
child.stderr.on("data", (d) => (errors = (errors + d).slice(-3000)));
child.on("message", (m) => {
  peak.rss = Math.max(peak.rss, m.rss / MB);
  peak.heap = Math.max(peak.heap, m.heap / MB);
});
child.on("exit", (code, signal) => (ended = signal || `code ${code}`));
const tidy = () => {
  child.kill();
  rmSync(app, { recursive: true, force: true });
};
process.on("SIGINT", () => {
  tidy();
  process.exit(130);
});

// ---------- readers ----------

const get = (url) =>
  new Promise((resolve, reject) => {
    const at = performance.now();
    const req = http.get({ port, path: url, headers: { "Accept-Encoding": "gzip" }, timeout: 120000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, ms: performance.now() - at, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("no answer in two minutes")));
    req.on("error", reject);
  });
const health = async () => JSON.parse((await get("/api/health")).body);

const times = [];
let failed = 0;
let reading = true;
async function reader() {
  while (reading && !ended) {
    // the ranking, then one stock's ten years of prices, as when its details are opened, and the reader's own pages
    const symbol = WATCHLIST[Math.floor(Math.random() * WATCHLIST.length)];
    for (const url of ["/api/screen", `/api/history?symbol=${encodeURIComponent(symbol)}`, "/api/holdings", "/api/gains", "/api/calls"]) {
      await get(url).then((r) => (r.status === 200 ? times.push(r.ms) : failed++), () => failed++);
    }
    await wait(500);
  }
}

let done = 0;
try {
  console.log(`${WATCHLIST.length} stocks, ${rounds} full reloads, ${readers} readers, node ${flags.join(" ")}`);
  const giveUp = Date.now() + (rounds + 2) * 90000 + (opts.filings ? 30 * 60000 : 0);
  let last = null;
  let jobs = [];
  while (!ended && Date.now() < giveUp) {
    const h = await health().catch(() => null);
    if (h?.generatedAt && h.generatedAt !== last) {
      if (!last) jobs = Array.from({ length: readers }, reader); // the first load has no one waiting, as after a deploy
      else done++;
      last = h.generatedAt;
      console.log(`${done ? `reload ${done}` : "first load"}: peak so far ${peak.rss.toFixed(0)} MB, JavaScript heap ${peak.heap.toFixed(0)} MB${opts.filings ? `, filings of ${h.filings?.covered ?? 0}` : ""}`);
    }
    if (done >= rounds && (!opts.filings || h?.filings?.covered > WATCHLIST.length * 0.9)) break;
    await wait(300);
  }
  reading = false;
  if (!ended) await Promise.all(jobs);
} finally {
  tidy();
}

times.sort((a, b) => a - b);
const at = (p) => (times.length ? (times[Math.min(times.length - 1, Math.floor(times.length * p))] / 1000).toFixed(2) + " s" : "–");
console.log(`\nMemory   ${peak.rss.toFixed(0)} of ${LIMIT_MB} MB at the peak, JavaScript heap ${peak.heap.toFixed(0)} MB`);
console.log(`Answers  ${times.length} (half within ${at(0.5)}, 95% within ${at(0.95)}, slowest ${at(1)}), ${failed} failed`);
const problem = ended
  ? `the server stopped by itself (${ended})\n${errors}`
  : done < rounds
    ? `only ${done} of ${rounds} reloads in the time given`
    : failed
      ? `${failed} requests failed`
      : peak.rss >= CLOSE_MB
        ? `${peak.rss.toFixed(0)} MB is too near the limit of ${LIMIT_MB} MB`
        : null;
console.log(problem ? `FAILED: ${problem}` : "PASSED");
process.exit(problem ? 1 : 0);
