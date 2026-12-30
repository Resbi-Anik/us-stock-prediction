import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// the page's source is ES modules without a package type: load it as one, without the one thing it imports
const src = readFileSync(new URL("../src/basket.js", import.meta.url), "utf8").replace(/^import .*$/m, "const riskMeta = () => ({ label: '' });");
const { atCost, patientOf } = await import("data:text/javascript," + encodeURIComponent(src));

const tested = {
  n: 10,
  months: 84,
  costBps: 10,
  excessPct: 1.09,
  turnoverPct: 82,
  keep: { top: 30, excessPct: 1.03 },
  atCost: [
    { costBps: 50, excessPct: 0.43, keep: { top: 30, excessPct: 0.52 } },
    { costBps: 100, excessPct: -0.39, keep: { top: 30, excessPct: -0.11 } },
  ],
};

test("the basket test is shown at the cost a reader chose, and as tested otherwise", () => {
  const asTested = atCost(tested, null);
  assert.equal(asTested.costBps, 10);
  assert.equal(asTested.excessPct, 1.09);
  assert.deepEqual(asTested.costs, [10, 50, 100]);
  assert.equal(atCost(tested, 75).excessPct, 1.09, "a cost that was not worked out leaves the test's own");

  const dear = atCost(tested, 50);
  assert.equal(dear.costBps, 50);
  assert.equal(dear.testedCostBps, 10);
  assert.equal(dear.excessPct, 0.43);
  assert.equal(dear.months, 84, "what the cost does not change stays");
  assert.equal(dear.turnoverPct, 82);
  // dearer trades favour the basket that trades less: the page then advises keeping a pick longer
  assert.equal(patientOf(asTested), null);
  assert.equal(patientOf(dear).top, 30);

  assert.equal(atCost(null, 50), null);
  assert.deepEqual(atCost({ costBps: 10, excessPct: 1 }, 50).costs, [10], "an older server names one cost only");
});
