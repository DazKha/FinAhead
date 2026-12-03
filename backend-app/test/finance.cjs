const test = require("node:test");
const assert = require("node:assert/strict");
const { household, analyze } = require("../dist/src/copilot/engine");
test("salary cannot hide earlier shortfall; history already in opening balance", () => {
  const h = household(),
    f = analyze(h);
  assert.equal(f.recent, 980000);
  assert.equal(f.previous, 490000);
  assert.equal(f.minimum, -220000);
  assert.equal(f.days.at(-1).balance, 11780000);
  assert.equal(analyze(h, 150000).minimum, f.minimum - 150000);
});
test("plan progress excludes old expenses and actual spending replaces daily estimate", () => {
  const h = household();
  h.plan = { limit: analyze(h).limit, start: h.entries.length };
  h.entries.push({ amount: 50000, day: 0, category: "Ăn uống" });
  const f = analyze(h);
  assert.deepEqual(f.plan, { limit: 600000, spent: 50000 });
  assert.equal(f.minimum, -220000);
  assert.equal(f.limit, 550000);
});
test("paid scheduled bill leaves forecast and discretionary plan allowance intact", () => {
  const h = household(),
    before = analyze(h);
  h.plan = { limit: before.limit, start: h.entries.length };
  h.entries.push({
    day: 0,
    category: "Hóa đơn",
    amount: h.bills[0].amount,
    scheduled: true,
  });
  h.bills[0].amount = 0;
  const after = analyze(h);
  assert.equal(after.minimum, before.minimum);
  assert.equal(after.limit, before.limit);
  assert.equal(after.plan.spent, 0);
});
