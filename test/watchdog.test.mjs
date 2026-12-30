import test from "node:test";
import assert from "node:assert/strict";
import { problems } from "../.github/watchdog.mjs";

const NOW = Date.parse("2026-12-30T19:23:00Z");
const well = {
  ok: true, hasData: true, asOf: "2026-12-30", lastError: null,
  signIn: { required: true, accounts: "cloudflare-d1", accountsReachable: null },
  trackRecord: { kept: "cloudflare-d1", restored: true, error: null },
};
const said = (change) => problems({ ...well, ...change }, NOW);

test("an app that is well gives nothing to say, also after a long weekend", () => {
  assert.deepEqual(said({}), []);
  assert.deepEqual(said({ asOf: "2026-12-26" }), []);
});

test("each thing that needs someone is named", () => {
  assert.match(problems(null, NOW)[0], /does not answer/);
  assert.match(said({ hasData: false, asOf: null, lastError: "could not load market index (SPY)" })[0], /no ranking.*SPY/);
  assert.match(said({ asOf: "2026-12-24" })[0], /2026-12-24/);
  assert.match(said({ lastError: "HTTP 429" })[0], /429/);
  assert.match(said({ trackRecord: { kept: "cloudflare-d1", error: "HTTP 500" } })[0], /track record.*500/);
  assert.match(said({ trackRecord: { kept: "memory" } })[0], /not being kept/);
  assert.match(said({ signIn: { accounts: "cloudflare-d1", accountsReachable: false } })[0], /accounts database/);
});
