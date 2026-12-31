const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

/** public/sw.js with a browser played around it. */
function worker({ key = "AQID" } = {}) {
  const on = {};
  const sent = [];
  const shown = [];
  const subscribed = [];
  const self = {
    addEventListener: (what, f) => (on[what] = f),
    registration: {
      showNotification: async (title, options) => shown.push([title, options.body]),
      pushManager: { subscribe: async (o) => (subscribed.push([...o.applicationServerKey]), { toJSON: () => ({ endpoint: "made anew" }) }) },
    },
  };
  const fetch = async (url, options) => {
    if (!options) return { json: async () => (key ? { key } : { error: "Sign in first." }) };
    sent.push([url, options.method, JSON.parse(options.body)]);
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../public/sw.js"), "utf8"), { self, fetch, atob, Uint8Array });
  const fire = async (what, event = {}) => {
    let work;
    on[what]({ ...event, waitUntil: (p) => (work = p) });
    await work;
  };
  return { fire, sent, shown, subscribed };
}

test("a changed address for notifications is handed to the server", async () => {
  const w = worker();
  await w.fire("pushsubscriptionchange", { newSubscription: { toJSON: () => ({ endpoint: "given" }) } });
  await w.fire("pushsubscriptionchange");
  assert.deepEqual(w.subscribed, [[1, 2, 3]], "with the app's key, when the browser gave none");
  assert.deepEqual(JSON.parse(JSON.stringify(w.sent)), [["/api/push", "PUT", { add: { endpoint: "given" } }], ["/api/push", "PUT", { add: { endpoint: "made anew" } }]]);
});

test("where nobody is signed in, no new address is made", async () => {
  const w = worker({ key: null });
  await w.fire("pushsubscriptionchange");
  assert.deepEqual([w.subscribed, w.sent], [[], []]);
});

test("a message is shown, one that cannot be read as well", async () => {
  const w = worker();
  await w.fire("push", { data: { json: () => ({ title: "AMD fell to $400", body: "You asked." }) } });
  await w.fire("push", { data: null });
  assert.deepEqual(w.shown, [["AMD fell to $400", "You asked."], ["Stock Radar", "There is something new about your stocks."]]);
});
