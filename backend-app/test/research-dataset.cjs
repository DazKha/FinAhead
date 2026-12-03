const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const engine = require("../dist/src/copilot/engine");
const { researchDataset, researchHousehold } = require("../dist/src/copilot/demoData");
const { expenseClassification, inferCategory } = require("../dist/src/copilot/router");

const source = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../finahead_demo_data/young_professional_90d.json"), "utf8"));
const reference = source.expectedReference;

test("research adapter preserves the 333 source events in the canonical session ledger", () => {
  const h = researchHousehold();
  assert.equal(h.entries.length, reference.transactionCount);
  assert.equal(h.entries.filter(engine.isExpense).length, reference.expenseCount);
  assert.equal(h.entries.filter(e => e.kind === "income").length, reference.incomeCount);
  assert.equal(h.entries.filter(e => e.kind === "transfer_out").length, reference.transferCount);
  for (let i = 0; i < source.historicalTransactions.length; i++) {
    const original = source.historicalTransactions[i], mapped = h.entries.find(e => e.id === original.id);
    for (const field of ["day", "date", "time", "amount", "description", "category", "kind", "spendClass", "essential", "channel"]) {
      assert.equal(mapped[field], original[field], `${original.id}.${field}`);
    }
  }
  assert.equal(h.openingBalance, reference.openingBalance);
  assert.equal(engine.getFinancialContext(h).balance, reference.openingBalance);
  assert.equal(engine.forecastCashflow(h).dailyBaseline, reference.dailyBaseline);
});

test("persona forecast, dated purchase and goal allowance match the independent fixture oracle", () => {
  const h = researchHousehold(), context = engine.getFinancialContext(h), f = engine.forecastCashflow(h);
  assert.equal(context.currentDate, "2026-12-03");
  assert.equal(context.upcomingIncome.amount, 11_000_000);
  assert.equal(context.upcomingIncome.date, "2026-12-15");
  assert.equal(context.spendingDays, 12);
  assert.equal(context.protectedReserve, 500_000);
  assert.equal(context.essentialDaily, 65_000);
  assert.equal(context.obligations.reduce((n, o) => n + o.amount, 0), reference.obligationsTotal);
  assert.equal(f.dailyBaseline, reference.dailyBaseline);
  assert.equal(f.dailyStress, reference.dailyStress);
  assert.equal(f.baseline.minimumBeforePayday, reference.baselineMinimum);
  assert.equal(f.stress.minimumBeforePayday, reference.stressMinimum);
  assert.equal(f.baselineSafeToSpend, reference.baselineSafeToSpend);
  assert.equal(f.stressSafeToSpend, reference.stressSafeToSpend);

  const purchase = engine.simulateDecision(h, { description: "Giày chạy bộ", amount: reference.purchaseAmount, day: reference.purchaseDay });
  assert.equal(purchase.baseline.minimumBeforePayday, reference.purchaseBaselineMinimum);
  assert.equal(purchase.stress.minimumBeforePayday, reference.purchaseStressMinimum);
  assert.equal(purchase.constraints.baselineSafePurchaseAmount, reference.baselineSafeToSpend);
  assert.equal(purchase.constraints.stressSafePurchaseAmount, reference.stressSafeToSpend);
  assert.equal(h.entries.length, reference.transactionCount, "simulation must not add a purchase transaction");
  h.scenarios[purchase.scenario.id] = purchase.scenario;
  const proposal = engine.proposePlan(h, purchase.scenario);
  assert.equal(proposal.plan.dailyAllowance, reference.goalDailyAllowance);
  assert.equal(proposal.feasible, reference.goalFeasible);
  h.plan = { ...proposal.plan, status: "planned" };

  for (const [i, amount] of [65_000, 55_000, 100_000].entries()) {
    h.entries.push({ id: `actual-${i}`, day: h.clock, amount, category: "Chi tiêu", description: `Actual ${i}`, kind: "expense", spendClass: "variable", balanceEffect: -amount });
  }
  assert.equal(engine.getFinancialContext(h).balance, reference.openingBalance - reference.overspendDay0);
  engine.advanceSyntheticClock(h, 1);
  const adaptation = engine.adaptPlan(h);
  assert.equal(adaptation.proposedAllowance, reference.adaptedDailyAllowance);
  assert.equal(adaptation.remainingDays, reference.adaptedRemainingDays);
  assert.match(adaptation.reason, /220/);
});

test("calendar-month analytics include actual expenses, income and savings transfers separately", () => {
  const h = researchHousehold();
  const thisMonth = engine.analyzePeriod(h, engine.resolveCalendarRange(h, "tháng này"), "current calendar month");
  assert.equal(thisMonth.totalExpense, 2_370_000);
  assert.equal(thisMonth.topCategory.category, "Nhà ở");
  assert.equal(thisMonth.topCategory.amount, 2_100_000);
  assert.equal(thisMonth.categories["Nhà ở"].classifications.fixed, 2_100_000);
  assert.equal(thisMonth.income, 0);
  assert.equal(thisMonth.savingsTransfers, 0);
  const previousMonth = engine.analyzePeriod(h, engine.resolveCalendarRange(h, "tháng trước"), "previous calendar month");
  assert.equal(previousMonth.totalExpense, 8_352_000);
  assert.equal(previousMonth.savingsTransfers, 3_000_000);
  assert.equal(engine.getFinancialContext(h).balance, reference.openingBalance, "historical snapshot events are not deducted twice");
});

test("rolling fourteen-day insights expose delivery increase and coffee decrease with dated evidence", () => {
  const insight = engine.analyzeSpending(researchHousehold());
  assert.equal(insight.prior14, reference.prior14VariableTotal);
  assert.equal(insight.recent14, reference.recent14VariableTotal);
  assert.equal(insight.categoryChanges.find(x => x.category === "Đặt đồ ăn").change, 158_000);
  assert.equal(insight.categoryChanges.find(x => x.category === "Cà phê & đồ uống").change, -71_000);
  assert.ok(insight.categoryChanges.find(x => x.category === "Đặt đồ ăn").evidence.every(x => x.date));
});

test("backdated natural-language fuel expenses keep a variable transport classification", () => {
  assert.equal(inferCategory("xăng"), "Di chuyển");
  assert.equal(expenseClassification("xăng", "Di chuyển"), "variable");
});

test("new backdated expense, correction and deletion each reconcile once against opening snapshot", () => {
  const h = researchHousehold();
  const entry = { id: "backdated", day: h.clock - 1, amount: 100_000, category: "Di chuyển", kind: "expense", spendClass: "variable", reflectedInOpeningBalance: false, balanceEffect: -100_000 };
  h.entries.push(entry);
  assert.equal(engine.getFinancialContext(h).balance, reference.openingBalance - 100_000);
  engine.updateTransaction(h, entry, { amount: 80_000 });
  assert.equal(engine.getFinancialContext(h).balance, reference.openingBalance - 80_000);
  engine.removeTransactionBalanceEffect(h, entry);
  h.entries = h.entries.filter(e => e.id !== entry.id);
  assert.equal(engine.getFinancialContext(h).balance, reference.openingBalance);

  const historic = h.entries.find(e => e.kind === "expense" && e.reflectedInOpeningBalance);
  const baseline = engine.getFinancialContext(h).balance;
  engine.updateTransaction(h, historic, { amount: historic.amount - 20_000 });
  assert.equal(engine.getFinancialContext(h).balance, baseline + 20_000);
  engine.removeTransactionBalanceEffect(h, historic);
  h.entries = h.entries.filter(e => e.id !== historic.id);
  assert.equal(engine.getFinancialContext(h).balance, baseline, "deleting a source event does not create cash from the historical snapshot");
});

test("fixed, one-off, income and savings events never enter the recurring variable daily model", () => {
  const h = researchHousehold(), before = engine.forecastCashflow(h).dailyBaseline;
  h.entries.push(
    { id: "fixed-test", day: -1, amount: 5_000_000, category: "Hóa đơn", spendClass: "fixed", kind: "expense" },
    { id: "oneoff-test", day: -1, amount: 3_000_000, category: "Mua sắm", spendClass: "one_off", kind: "expense" },
    { id: "income-test", day: -1, amount: 50_000_000, category: "Thu nhập", spendClass: "none", kind: "income" },
    { id: "transfer-test", day: -1, amount: 20_000_000, category: "Tiết kiệm", spendClass: "none", kind: "transfer_out" },
  );
  assert.equal(engine.forecastCashflow(h).dailyBaseline, before);
});

test("overdue liabilities remain payable once and synthetic weekdays resolve from the current date", () => {
  const h = researchHousehold();
  engine.advanceSyntheticClock(h, 4);
  const bill = h.obligations.find(o => o.id === "bill-utilities-dec");
  assert.equal(bill.status, "unpaid");
  assert.ok(engine.getFinancialContext(h).overdueObligations.some(o => o.id === bill.id));
  const before = engine.forecastCashflow(h).baseline.minimumBeforePayday;
  engine.payObligation(h, bill.id);
  assert.equal(engine.forecastCashflow(h).baseline.minimumBeforePayday, before);
  assert.throws(() => engine.payObligation(h, bill.id), /already been paid/);
  assert.equal(engine.resolveCalendarDay(h, "cuối tuần này"), 10);
  assert.equal(engine.resolveCalendarDay(h, "sau ngày lương"), h.payday);
  assert.throws(() => engine.simulateDecision(h, { description: "Mua sau payday", amount: 100_000, day: h.payday }), /outside the supported/);
});

test("hypothetical daily saving reduction calculates a conditional future path", () => {
  const result = engine.simulateSpendingReduction(researchHousehold(), 20_000);
  assert.equal(result.days, 12);
  assert.equal(result.totalReduction, 240_000);
  assert.equal(result.conditionalBaselineSafeToSpend, 767_316);
  assert.equal(result.conditionalStressSafeToSpend, 642_000);
  assert.match(result.assumption, /total variable spending/);
});
