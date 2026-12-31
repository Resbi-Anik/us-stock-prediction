const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../price-alerts.js");
const sqlite = require("./sqlite.js");
const files = require("./files.js");

const shown = (status, text) => (e) => e.shown === true && e.status === status && (!text || text.test(e.message));
const about = { known: (s) => s !== "NOPE", priceOf: (s) => (s === "KO" ? 100 : null), day: "2026-12-30" };

test("an alert waits below or above, from where the price is now", () => {
  const a = P.make({ symbol: " ko ", price: "90" }, [], about);
  assert.deepEqual({ ...a, id: "" }, { id: "", symbol: "KO", side: "below", price: 90, setDay: "2026-12-30", hitAt: 0, hitPrice: null });
  assert.equal(P.make({ symbol: "KO", price: 110 }, [a], about).side, "above");
  assert.throws(() => P.make({ symbol: "KO", price: 100.001 }, [], about), shown(400, /at that price now/));
  assert.throws(() => P.make({ symbol: "KO", price: 90 }, [a], about), shown(409));
  assert.throws(() => P.make({ symbol: "NOPE", price: 90 }, [], about), shown(400));
  assert.throws(() => P.make({ symbol: "PEP", price: 90 }, [], about), shown(503));
  for (const price of [0, -1, "x", null, undefined, 1e9, NaN]) assert.throws(() => P.make({ symbol: "KO", price }, [], about), shown(400), String(price));
  assert.throws(() => P.make(null, [], about), shown(400));
  assert.throws(() => P.make({ symbol: "KO", price: 90 }, Array(P.MAX_ALERTS).fill({ symbol: "X" }), about), shown(400, /At most/));
});

test("after a share split the price asked for moves with it", () => {
  const a = { symbol: "KO", side: "below", price: 90, setDay: "2026-12-30" };
  assert.equal(P.reached(a, 90, []), true);
  assert.equal(P.reached(a, 90.01, []), false);
  const split = [{ date: "2027-01-05", ratio: 10 }];
  assert.equal(P.askedNow(a, split), 9);
  assert.equal(P.reached(a, 10, split), false, "a tenth of the price, but not a fall");
  assert.equal(P.reached(a, 9, split), true);
  assert.equal(P.askedNow(a, [{ date: "2026-12-30", ratio: 10 }]), 90, "a split it was set after");
  assert.equal(P.askedNow({ ...a, hitAt: Date.parse(split[0].date) - 86400000 }, split), 90, "reached before the split: as it was then");
  assert.equal(P.askedNow({ ...a, hitAt: Date.parse(split[0].date) + 86400000 }, split), 9);
  assert.equal(P.reached({ ...a, side: "above" }, 90, []), true);
  assert.equal(P.reached(a, null, []), false);
});

test("each is told once, also by two servers at the same time, and stays on the list as reached", async () => {
  const { options } = sqlite();
  const disk = files();
  for (const open of [() => P.filePrices(disk), () => P.d1Prices(options)]) {
    const store = open();
    const [low, high] = [P.make({ symbol: "KO", price: 90 }, [], about), P.make({ symbol: "KO", price: 110 }, [], about)];
    await store.add("ada", low);
    await store.add("bob", high);
    assert.deepEqual(await store.get("ada"), [low]);
    const told = [];
    let price = 100;
    const watch = () => P.createWatch({ store, pricesOf: async () => new Map([["KO", price]]), splitsOf: () => [], tell: async (id, m) => void told.push([id, m]), now: () => 5000 });
    assert.equal(await watch()(), 0);
    price = 89.5;
    await Promise.all([watch()(), watch()()]);
    assert.equal(await watch()(), 0);
    assert.equal(told.length, 1);
    assert.equal(told[0][0], "ada");
    assert.equal(told[0][1].title, "KO fell to $89.50");
    assert.match(told[0][1].body, /told at \$90\.00/);
    assert.deepEqual((await open().get("ada")).map((a) => [a.hitAt, a.hitPrice]), [[5000, 89.5]]);
    assert.equal((await store.waiting()).length, 1);
    await store.remove("bob", low.id);
    assert.equal((await store.get("ada")).length, 1, "nobody can remove another's");
    await store.clear("ada");
    await store.remove("bob", high.id);
    assert.deepEqual([await store.get("ada"), await store.get("bob"), await store.waiting()], [[], [], []]);
  }
});

test("a stock without a current price is left waiting", async () => {
  const store = P.filePrices(files());
  await store.add("ada", P.make({ symbol: "KO", price: 90 }, [], about));
  assert.equal(await P.createWatch({ store, pricesOf: async () => new Map(), splitsOf: () => [], tell: assert.fail })(), 0);
  assert.equal((await store.waiting()).length, 1);
});
