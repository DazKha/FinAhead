const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../dist/src/copilot/engine");
const { researchHousehold } = require("../dist/src/copilot/demoData");
const { resetSessionState, statisticsVslimTransactions, searchVslimTransactions, confirmVslimDelete, mergeVslimClarification, vslimAssistantResult } = require("../dist/src/copilot/router");

test("demo reset clears adapted plan, scenarios, history and both assistant states while retaining session metadata", () => {
  const h = researchHousehold();
  const scenario = engine.simulateDecision(h, { description: "Giày", amount: 800_000, day: 3 });
  h.scenarios[scenario.scenario.id] = scenario.scenario;
  h.plan = { ...engine.proposePlan(h, scenario.scenario).plan, status: "planned" };
  h.entries.push({ id: "overspend", day: 0, amount: 220_000, category: "Ăn uống", kind: "expense", spendClass: "variable" });
  engine.advanceSyntheticClock(h, 1);
  h.conversation.push({ role: "user", text: "old copilot" });
  h.vslimConversation = [{ role: "user", text: "old vslim" }];
  h.pendingTransaction = { description: "pending" };
  h.pendingVslimClarification = { intent: "add_expense", description: "pending" };
  h.pendingVslimAction = { kind: "delete", candidateIds: ["old"], selectedId: "old", frame: { intent: "delete_expense" } };
  const expires = new Date("2026-12-04T00:00:00Z");
  const reset = resetSessionState({ _id: "session-hash", expires, revision: 42 }, "persona");
  assert.equal(reset._id, "session-hash");
  assert.equal(reset.expires, expires);
  assert.equal(reset.revision, 43);
  assert.equal(reset.entries.length, 333);
  assert.equal(reset.clock, 0);
  assert.equal(reset.plan, undefined);
  assert.deepEqual(reset.scenarios, {});
  assert.deepEqual(reset.conversation, []);
  assert.equal(reset.vslimConversation, undefined);
  assert.equal(reset.pendingTransaction, undefined);
  assert.equal(reset.pendingVslimClarification, undefined);
  assert.equal(reset.pendingVslimAction, undefined);
  assert.equal(engine.getFinancialContext(reset).balance, 3_397_000);
});

test("linking an existing expense reuses its ledger row; non-expenses cannot complete goals", () => {
  const h = engine.household();
  const sim = engine.simulateDecision(h, { description: "Giày", amount: 800_000, day: 3 });
  h.plan = { ...engine.proposePlan(h, sim.scenario).plan, status: "planned" };
  const tx = { id: "existing-ledger-row", day: 0, amount: 800_000, category: "Mua sắm", description: "Giày", kind: "expense" };
  h.entries.push(tx);
  const before = h.entries.length;
  engine.attachTransactionToGoal(h, tx, h.plan.id);
  assert.equal(h.entries.length, before);
  assert.equal(h.entries.filter(e => e.id === tx.id).length, 1);
  assert.equal(h.entries.filter(e => e.goalId === h.plan.id).length, 1);
  assert.equal(h.plan.status, "completed");

  const other = engine.household();
  const scenario2 = engine.simulateDecision(other, { description: "Tai nghe", amount: 800_000, day: 3 });
  other.plan = { ...engine.proposePlan(other, scenario2.scenario).plan, status: "planned" };
  assert.throws(() => engine.attachTransactionToGoal(other, { ...tx, id: "income", kind: "income" }, other.plan.id), /Only expense transactions/);
  assert.equal(other.entries.some(e => e.id === "income"), false);
});

test("VSLIM search is read-only and category-specific statistics respect the requested calendar period", () => {
  const h = researchHousehold();
  const before = h.entries.length;
  const results = searchVslimTransactions(h, { intent: "search_expense", description: "cà phê" });
  assert.ok(results.length > 0);
  assert.ok(results.every(e => e.description.toLocaleLowerCase("vi-VN").includes("cà phê")));
  assert.equal(h.entries.length, before);
  const range = engine.resolveCalendarRange(h, "tháng trước");
  const stats = statisticsVslimTransactions(h, { intent: "stat_expense", date: "tháng trước", category: "Cà phê & đồ uống" });
  const expected = h.entries.filter(e => e.kind === "expense" && e.category === "Cà phê & đồ uống" && e.day >= range.from && e.day <= range.to);
  assert.equal(stats.total, expected.reduce((sum, e) => sum + e.amount, 0));
  assert.equal(Object.keys(stats.categories).length, expected.length ? 1 : 0);
  assert.equal(Object.values(stats.categories).reduce((sum, e) => sum + e.count, 0), expected.length);
  assert.equal(h.entries.length, before);
});

test("generic VSLIM monthly spending statistics include all expense categories", () => {
  const h = researchHousehold();
  const range = engine.resolveCalendarRange(h, "tháng này");
  const expected = h.entries.filter(e => e.kind === "expense" && e.day >= range.from && e.day <= range.to).reduce((sum, e) => sum + e.amount, 0);
  const stats = statisticsVslimTransactions(h, { intent: "stat_expense", description: "chi tiêu", date: "tháng này" });
  assert.equal(stats.categoryConstraint, null);
  assert.equal(stats.total, expected);
  assert.equal(stats.total, 2_370_000);
  assert.equal(Object.keys(stats.categories).length > 1, true);
});

test("VSLIM deletion requires a selected, explicitly confirmed transaction", () => {
  const h = engine.household();
  const tx = { id: "delete-me", day: 0, amount: 45_000, category: "Ăn uống", description: "Phở", kind: "expense", balanceEffect: -45_000 };
  h.entries.push(tx);
  h.pendingVslimAction = { kind: "delete", candidateIds: [tx.id], frame: { intent: "delete_expense" } };
  const before = engine.getFinancialContext(h).balance;
  assert.throws(() => confirmVslimDelete(h, tx.id), /confirmation/);
  assert.equal(h.entries.includes(tx), true);
  h.pendingVslimAction.selectedId = tx.id;
  assert.equal(confirmVslimDelete(h, tx.id), tx);
  assert.equal(h.entries.includes(tx), false);
  assert.equal(engine.getFinancialContext(h).balance, before + 45_000);
  assert.equal(h.pendingVslimAction, undefined);
});

test("VSLIM clarification merges parsed follow-up slots and preserves the pending intent", () => {
  const pending = { intent: "add_expense", description: "trà sữa" };
  const merged = mergeVslimClarification(pending, [{ intent: "add_expense", price: "35 nghìn" }], "35 nghìn");
  assert.equal(merged.intent, "add_expense");
  assert.equal(merged.description, "trà sữa");
  assert.equal(merged.price, "35 nghìn");
  const stillPending = mergeVslimClarification({ intent: "stat_expense", category: "Cà phê" }, [], "");
  assert.equal(stillPending.intent, "stat_expense");
  assert.equal(stillPending.category, "Cà phê");
});

test("mixed VSLIM result keeps distinct operation cards and reports actual outcomes", () => {
  const outcome = vslimAssistantResult({ operations: [
    { intent: "add_expense", records: [{ amount: 30_000, description: "ăn sáng" }] },
    { intent: "search_expense", records: [{ amount: 45_000, description: "cà phê" }] },
  ] }, 200);
  assert.match(outcome.text, /đã ghi 1 khoản, tổng 30\.000đ/);
  assert.match(outcome.text, /tìm thấy 1 giao dịch phù hợp/);
  assert.equal(outcome.card.type, "multi-intent");
  assert.equal(outcome.cards.length, 2);
  assert.deepEqual(outcome.cards.map(card => card.type), ["add", "search"]);
});
