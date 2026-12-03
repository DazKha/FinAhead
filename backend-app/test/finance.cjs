const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../dist/src/copilot/engine");

test("hero fixture derives baseline and stress safe-to-spend from 90-day ledger", () => {
  const h = engine.household(), ctx = engine.getFinancialContext(h), f = engine.forecastCashflow(h);
  assert.equal(ctx.balance, 2_500_000);
  assert.equal(ctx.history.length, 90);
  assert.equal(ctx.protectedReserve, 300_000);
  assert.equal(ctx.essentialDaily, 40_000);
  assert.equal(ctx.spendingDays, 12);
  assert.equal(f.dailyBaseline, 75_000);
  assert.equal(f.dailyStress, 95_000);
  assert.equal(f.baseline.minimumBeforePayday, 800_000);
  assert.equal(f.stress.minimumBeforePayday, 560_000);
  assert.equal(f.baselineSafeToSpend, 500_000);
  assert.equal(f.stressSafeToSpend, 260_000);
  assert.equal(f.totalRemainingBudget, 1_400_000);
  assert.equal(f.days, 12);
  assert.equal(f.baseline.trajectory.length, 12);
  assert.equal(f.baseline.trajectory.at(-1).day, 11);
});

test("agent financial context is compact and does not send the historical ledger", () => {
  const summary = engine.financialContextSummary(engine.household());
  assert.equal(summary.balance, 2_500_000);
  assert.equal(summary.outstandingObligations.length, 1);
  assert.equal("history" in summary, false);
  assert.equal("entries" in summary, false);
});

test("dated simulation preserves hero outcomes and derives alternatives from reserve constraints", () => {
  const h = engine.household(), before = h.entries.length;
  const sim = engine.simulateDecision(h, { description: "Giày chạy bộ", amount: 800_000, day: 3 });
  assert.equal(sim.baseline.minimumBeforePayday, 0);
  assert.equal(sim.stress.minimumBeforePayday, -240_000);
  assert.equal(h.entries.length, before);
  assert.equal(sim.constraints.baselineSafePurchaseAmount, 500_000);
  assert.equal(sim.constraints.stressSafePurchaseAmount, 260_000);
  assert.deepEqual(sim.alternatives.map(a => a.amount), [500_000, 260_000]);
  assert.equal(sim.alternatives[0].baselineMinimum, 300_000);
  assert.equal(sim.alternatives[1].stressMinimum, 300_000);
});

test("goal plan validates every day and adapts after actual transactions", () => {
  const h = engine.household(), sim = engine.simulateDecision(h, { description: "Giày chạy bộ", amount: 800_000, day: 3 });
  h.scenarios[sim.scenario.id] = sim.scenario;
  const proposal = engine.proposePlan(h, sim.scenario);
  assert.equal(proposal.plan.dailyAllowance, 50_000);
  assert.equal(proposal.feasible, true);
  assert.equal(proposal.trajectory.length, 12);
  assert.equal(proposal.trajectory.at(-1).balance, 300_000);
  h.plan = { ...proposal.plan, status: "planned" };
  h.entries.push({ id: "a", day: 0, amount: 50_000, category: "Chi tiêu" }, { id: "b", day: 0, amount: 50_000, category: "Chi tiêu" });
  assert.equal(engine.getFinancialContext(h).balance, 2_400_000);
  engine.advanceSyntheticClock(h, 1);
  const adapted = engine.adaptPlan(h);
  assert.equal(adapted.proposedAllowance, 45_454);
  assert.equal(adapted.remainingDays, 11);
  assert.equal(adapted.feasible, true);
});

test("stress percentile aggregates calendar days and includes known zero-spend days", () => {
  const h = engine.household();
  h.entries = h.entries.filter(e => e.day < -28);
  for (const day of [-25, -21, -17, -13, -9, -5, -1]) h.entries.push({ id: `busy-${day}`, day, amount: 100_000, category: "Ăn uống" });
  const f = engine.forecastCashflow(h);
  const transactionP75 = 100_000;
  assert.notEqual(transactionP75, f.dailyStress);
  assert.equal(f.dailyStress, f.dailyBaseline);
  assert.equal(f.dailyBaseline, Math.round((400_000 / 14) * 0.6 + (700_000 / 28) * 0.4));
});

test("unpaid overdue bill remains a liability and paying it removes exactly one forecast charge", () => {
  const h = engine.household();
  engine.advanceSyntheticClock(h, 4);
  const ctx = engine.getFinancialContext(h);
  assert.equal(ctx.overdueObligations.length, 1);
  assert.equal(ctx.obligations[0].status, "unpaid");
  const before = engine.forecastCashflow(h).baseline.minimumBeforePayday;
  const payment = engine.payObligation(h, "bill-1");
  assert.equal(payment.amount, 800_000);
  assert.equal(payment.obligationId, "bill-1");
  assert.equal(engine.getFinancialContext(h).obligations.length, 0);
  const after = engine.forecastCashflow(h).baseline.minimumBeforePayday;
  assert.equal(after, before);
  assert.throws(() => engine.payObligation(h, "bill-1"), /already been paid/);
  assert.equal(engine.getFinancialContext(h).balance, 1_700_000);
});

test("purchase goal transitions from planned to completed with a single linked ledger transaction", () => {
  const h = engine.household(), sim = engine.simulateDecision(h, { description: "Giày chạy bộ", amount: 800_000, day: 3 });
  h.plan = { ...engine.proposePlan(h, sim.scenario).plan, status: "planned" };
  engine.advanceSyntheticClock(h, 3);
  const tx = { id: "purchase-1", day: 3, amount: 800_000, category: "Mua sắm", description: "Giày chạy bộ" };
  engine.attachTransactionToGoal(h, tx, h.plan.id);
  assert.equal(h.plan.status, "completed");
  assert.equal(h.entries.filter(e => e.goalId === h.plan.id).length, 1);
  assert.equal(engine.adaptPlan(h), null);
  assert.throws(() => engine.attachTransactionToGoal(h, { ...tx, id: "purchase-2" }, h.plan.id), /Only a planned/);
  engine.detachTransactionSideEffects(h, tx);
  assert.equal(h.plan.status, "planned");
  assert.equal(tx.goalId, undefined);
});

test("postponed and cancelled goal states are explicit and expired purchase is never projected silently", () => {
  const h = engine.household(), sim = engine.simulateDecision(h, { description: "Tai nghe", amount: 200_000, day: 3 });
  h.plan = { ...engine.proposePlan(h, sim.scenario).plan, status: "planned" };
  engine.advanceSyntheticClock(h, 4);
  const expired = engine.adaptPlan(h);
  assert.equal(expired.expiredPurchase, true);
  assert.equal(h.plan.status, "expired");
  assert.equal(expired.feasible, false);
  engine.transitionGoal(h, "postponed");
  assert.equal(h.plan.status, "postponed");
  engine.rescheduleGoal(h, 5);
  assert.equal(h.plan.status, "planned");
  assert.equal(h.plan.purchase.day, 5);
  engine.transitionGoal(h, "cancelled");
  assert.equal(h.plan.status, "cancelled");
  assert.equal(engine.adaptPlan(h), null);
});

test("same-day purchases do not consume a second copy of today's daily allowance", () => {
  const h = engine.household(), sim = engine.simulateDecision(h, { description: "Giày chạy bộ", amount: 800_000, day: 3 });
  h.entries.push({ id: "coffee", day: 0, amount: 20_000, category: "Ăn uống" });
  const proposal = engine.proposePlan(h, sim.scenario);
  assert.equal(proposal.plan.dailyAllowance, 50_000);
  assert.equal(proposal.trajectory.at(-1).balance, 300_000);
});

test("same-day bill payment is separate from variable daily spending", () => {
  const h = engine.household();
  engine.advanceSyntheticClock(h, 4);
  const before = engine.forecastCashflow(h).baseline.minimumBeforePayday;
  engine.payObligation(h, "bill-1");
  const f = engine.forecastCashflow(h);
  assert.equal(f.baseline.minimumBeforePayday, before);
});

test("out-of-horizon and expired purchase dates are rejected rather than clamped", () => {
  const h = engine.household();
  assert.equal(engine.resolveCalendarDay(h, "Cuối tuần này"), 3);
  assert.equal(engine.resolveCalendarDay(h, "Thứ bảy này"), 2);
  assert.equal(engine.resolveCalendarDay(h, "2026-12-20"), 17);
  assert.throws(() => engine.simulateDecision(h, { description: "Mua", amount: 1, day: 17 }), /outside the supported/);
  engine.advanceSyntheticClock(h, 4);
  assert.throws(() => engine.simulateDecision(h, { description: "Mua", amount: 1, day: 3 }), /outside the supported/);
});

test("missing history is explicit and yields unknown forecasts, not fabricated safe-to-spend", () => {
  const h = engine.household();
  h.entries = [];
  h.historyCoverage = undefined;
  const ctx = engine.getFinancialContext(h), f = engine.forecastCashflow(h);
  assert.match(ctx.missing.join(" "), /90 days/);
  assert.match(ctx.missing.join(" "), /14-day/);
  assert.ok(Number.isNaN(f.dailyBaseline));
  assert.ok(Number.isNaN(f.baselineSafeToSpend));
  assert.ok(Number.isNaN(f.dailyStress));
});

test("daily averages combine multiple same-day transactions rather than transaction count", () => {
  const h = engine.household();
  engine.advanceSyntheticClock(h, 1);
  h.entries.push({ id: "same1", day: 0, amount: 50_000, category: "Ăn uống" }, { id: "same2", day: 0, amount: 50_000, category: "Di chuyển" });
  const d14 = h.entries.filter(e => e.day >= -13 && e.day < 1).reduce((n, e) => n + e.amount, 0) / 14;
  const d28 = h.entries.filter(e => e.day >= -27 && e.day < 1).reduce((n, e) => n + e.amount, 0) / 28;
  assert.equal(engine.forecastCashflow(h).dailyBaseline, Math.round(d14 * 0.6 + d28 * 0.4));
});

test("actual spending already recorded today replaces only the variable forecast remainder", () => {
  const h = engine.household();
  h.entries.push({ id: "today-a", day: 0, amount: 50_000, category: "Ăn uống" }, { id: "today-b", day: 0, amount: 50_000, category: "Di chuyển" });
  const f = engine.forecastCashflow(h);
  assert.equal(f.baselineSafeToSpend, 475_000);
  assert.equal(f.stressSafeToSpend, 255_000);
});

test("proactive spending insights include comparison periods, evidence and an action", () => {
  const h = engine.household();
  h.entries.push({ id: "new1", day: -1, amount: 100_000, category: "Ăn uống", description: "Bữa tối" });
  const insight = engine.analyzeSpending(h);
  assert.deepEqual(insight.period, { from: -28, to: -1 });
  const driver = insight.categoryDrivers.find(d => d.category === "Ăn uống");
  assert.ok(driver.evidence.some(e => e.id === "new1"));
  assert.ok(insight.reductionOpportunities.some(o => o.category === "Ăn uống" && o.recommendation));
});
