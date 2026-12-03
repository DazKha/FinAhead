const fs = require("node:fs/promises");
const path = require("node:path");
const base = (process.env.FINAHEAD_URL || "http://127.0.0.1:3001") + "/copilot-api";
const outputPath = path.resolve(process.env.FINAHEAD_RESULTS_PATH || path.join(__dirname, "results/v23-vslim-live.json"));

async function call(route, token, body, method = "POST") {
  const response = await fetch(base + route, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

(async () => {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const created = await call("/session", null, {});
  const token = created.data.token;
  if (!token) throw new Error("Could not create isolated evaluation session");
  let dashboard = (await call("/dashboard", token, undefined, "GET")).data;
  const results = { startedAt: new Date().toISOString(), base, storage: dashboard.storage, fixture: dashboard.demo?.fixture, initial: { balance: dashboard.balance, entries: dashboard.entries.length }, cases: [], providerTrace: null };
  const addCase = (name, utterance, response, before, predicate, expectedMutation) => {
    const after = response.data?.dashboard;
    const pass = Boolean(predicate(response.data, response.status, before, after));
    results.cases.push({ name, userRequest: utterance, status: response.status, vslimPrediction: response.data?.prediction || null, inferenceLatencyMs: response.data?.inferenceMs ?? null, response: response.data?.assistantText || response.data?.message || null, structuredResult: response.data?.assistantCard || response.data?.operations || null, expectedDatabaseMutation: expectedMutation, actualDatabaseMutation: after ? { balanceBefore: before.balance, balanceAfter: after.balance, ledgerRowsBefore: before.entries.length, ledgerRowsAfter: after.entries.length, planStatus: after.plan?.status || null } : null, pass });
    if (after) dashboard = after;
    return pass;
  };
  const assistant = async utterance => {
    const before = { balance: dashboard.balance, entries: dashboard.entries.length, revision: dashboard.revision, monthExpense: dashboard.currentMonthSummary?.totalExpense };
    const response = await call("/transactions/assistant", token, { utterance, revision: dashboard.revision });
    return { before, response };
  };
  const must = (condition, message) => { if (!condition) throw new Error(message); };
  try {
    let test = await assistant("Hôm nay ăn phở hết 50 nghìn");
    must(addCase("add_single", "Hôm nay ăn phở hết 50 nghìn", test.response, test.before, (x, s, b, a) => s === 200 && x.prediction?.intents?.includes("add_expense") && x.assistantCard?.type === "add" && a.balance === b.balance - 50_000 && x.assistantCard.total === 50_000, "Add one 50,000 VND expense"), "Single VSLIM add failed");

    test = await assistant("Hôm nay ăn trưa hết 45 nghìn và uống cà phê hết 35 nghìn");
    must(addCase("add_multiple", "Hôm nay ăn trưa hết 45 nghìn và uống cà phê hết 35 nghìn", test.response, test.before, (x, s, b, a) => s === 200 && x.prediction?.intents?.includes("add_expense") && x.assistantCard?.type === "add" && x.assistantCard.records?.length === 2 && x.assistantCard.total === 80_000 && a.balance === b.balance - 80_000, "Add two expenses totalling 80,000 VND"), "VSLIM multiple-expense utterance failed");

    test = await assistant("Hôm nay ăn sáng 30 nghìn và tìm giao dịch cà phê tháng này");
    must(addCase("mixed_add_and_search", "Hôm nay ăn sáng 30 nghìn và tìm giao dịch cà phê tháng này", test.response, test.before, (x, s, b, a) => s === 200 && x.prediction?.intents?.includes("add_expense") && x.prediction?.intents?.includes("search_expense") && x.operations?.length === 2 && x.operations[0].records?.length === 1 && x.operations[1].records.length > 0 && x.assistantCard?.type === "multi-intent" && x.assistantCard.operations?.map(op => op.type).join(",") === "add,search" && /đã ghi 1 khoản/.test(x.assistantText) && /tìm thấy/.test(x.assistantText) && a.balance === b.balance - 30_000, "Add 30,000 VND and return matching search results"), "Supported mixed intent command failed");

    test = await assistant("Sửa khoản ăn phở hôm nay thành 55 nghìn");
    const updated = test.response.data?.updated;
    must(addCase("update_existing", "Sửa khoản ăn phở hôm nay thành 55 nghìn", test.response, test.before, (x, s, b, a) => s === 200 && x.prediction?.intents?.includes("update_expense") && x.updated?.amount === 55_000 && a.balance === b.balance - 5_000, "Update phở from 50,000 to 55,000 VND"), `VSLIM update failed${updated ? "" : ": no updated record returned"}`);

    test = await assistant("Xóa khoản ăn phở hôm nay 55 nghìn");
    const deletePending = test.response.data;
    const pendingPass = test.response.status === 200 && deletePending.prediction?.intents?.includes("delete_expense") && deletePending.assistantCard?.type === "delete-confirmation" && deletePending.dashboard.balance === test.before.balance && deletePending.dashboard.entries.length === test.before.entries;
    results.cases.push({ name: "delete_requires_confirmation", userRequest: "Xóa khoản ăn phở hôm nay 55 nghìn", status: test.response.status, vslimPrediction: deletePending.prediction || null, inferenceLatencyMs: deletePending.inferenceMs ?? null, response: deletePending.assistantText || deletePending.message, structuredResult: deletePending.assistantCard, expectedDatabaseMutation: "No mutation before confirmation; then delete only selected ID", actualDatabaseMutation: { balanceBefore: test.before.balance, balanceAfter: deletePending.dashboard?.balance, ledgerRowsBefore: test.before.entries, ledgerRowsAfter: deletePending.dashboard?.entries?.length }, pass: pendingPass });
    if (pendingPass) {
      dashboard = deletePending.dashboard;
      const removed = await call("/transactions/assistant/confirm-delete", token, { transactionId: deletePending.assistantCard.transaction.id, confirmed: true, revision: dashboard.revision });
      const deleted = removed.data.deleted;
      const deleteConfirmed = removed.status === 200 && deleted?.amount === 55_000 && removed.data.dashboard.balance === dashboard.balance + 55_000 && removed.data.dashboard.entries.length === dashboard.entries.length - 1;
      results.cases.push({ name: "delete_after_explicit_confirmation", userRequest: "Xác nhận xóa giao dịch đã chọn", status: removed.status, inferenceLatencyMs: null, response: removed.data.assistantText, structuredResult: removed.data.assistantCard, expectedDatabaseMutation: "Delete confirmed 55,000 VND expense once", actualDatabaseMutation: { balanceBefore: dashboard.balance, balanceAfter: removed.data.dashboard?.balance, ledgerRowsBefore: dashboard.entries.length, ledgerRowsAfter: removed.data.dashboard?.entries?.length }, pass: deleteConfirmed });
      dashboard = removed.data.dashboard;
      must(deleteConfirmed, "Confirmed delete did not remove the selected row exactly once");
    }
    must(pendingPass, "VSLIM deletion did not pause for explicit confirmation");

    test = await assistant("Tìm giao dịch cà phê tháng này");
    must(addCase("search_description_and_date", "Tìm giao dịch cà phê tháng này", test.response, test.before, (x, s) => s === 200 && x.prediction?.intents?.includes("search_expense") && x.assistantCard?.type === "search" && x.assistantCard.count > 0 && x.assistantCard.records.every(tx => tx.date >= "2026-12-01"), "Return current-month coffee transaction matches without ledger mutation"), "VSLIM search failed");

    test = await assistant("Thống kê cà phê tháng này");
    const statsOk = addCase("category_statistics_for_calendar_month", "Thống kê cà phê tháng này", test.response, test.before, (x, s, b, a) => s === 200 && x.prediction?.intents?.includes("stat_expense") && x.assistantCard?.type === "statistics" && x.assistantCard.categoryConstraint && x.assistantCard.categories["Cà phê & đồ uống"] && Object.keys(x.assistantCard.categories).length === 1 && a.balance === b.balance && a.entries.length === b.entries, "Coffee category totals for requested month only");
    must(statsOk, "Category-specific calendar-month statistics failed");

    test = await assistant("Thống kê chi tiêu tháng này");
    const allCategoryStats = addCase("generic_calendar_month_statistics", "Thống kê chi tiêu tháng này", test.response, test.before, (x, s, b, a) => s === 200 && x.prediction?.intents?.includes("stat_expense") && x.assistantCard?.type === "statistics" && x.assistantCard.categoryConstraint === null && x.assistantCard.total === b.monthExpense && Object.keys(x.assistantCard.categories).length > 1 && a.balance === b.balance && a.entries.length === b.entries, "All December expenses across categories without a false 'chi tiêu' category filter");
    must(allCategoryStats, "Generic monthly expense statistics did not include all categories");

    test = await assistant("Hôm nay uống trà sữa");
    const missingPass = test.response.status === 200 && test.response.data.missing && test.response.data.assistantCard?.type === "clarification" && test.response.data.dashboard.balance === test.before.balance;
    results.cases.push({ name: "missing_slot_clarification", userRequest: "Hôm nay uống trà sữa", status: test.response.status, vslimPrediction: test.response.data.prediction || null, inferenceLatencyMs: test.response.data.inferenceMs ?? null, response: test.response.data.assistantText, structuredResult: test.response.data.assistantCard, expectedDatabaseMutation: "No mutation; ask for missing amount and retain pending intent", actualDatabaseMutation: { balanceBefore: test.before.balance, balanceAfter: test.response.data.dashboard?.balance, pendingContext: Boolean(test.response.data.dashboard?.pendingVslimAction) }, pass: missingPass });
    if (test.response.data.dashboard) dashboard = test.response.data.dashboard;
    if (missingPass) {
      const followup = await assistant("40 nghìn");
      const resolved = followup.response.status === 200 && followup.response.data.assistantCard?.type === "add" && followup.response.data.assistantCard.total === 40_000 && followup.response.data.dashboard.balance === followup.before.balance - 40_000;
      results.cases.push({ name: "clarification_followup_persists_and_executes", userRequest: "40 nghìn", status: followup.response.status, vslimPrediction: followup.response.data.prediction || null, inferenceLatencyMs: followup.response.data.inferenceMs ?? null, response: followup.response.data.assistantText, structuredResult: followup.response.data.assistantCard, expectedDatabaseMutation: "Complete the pending 40,000 VND drink expense once", actualDatabaseMutation: { balanceBefore: followup.before.balance, balanceAfter: followup.response.data.dashboard?.balance, ledgerRowsBefore: followup.before.entries, ledgerRowsAfter: followup.response.data.dashboard?.entries?.length }, pass: resolved });
      if (followup.response.data.dashboard) dashboard = followup.response.data.dashboard;
      must(resolved, "VSLIM clarification did not execute the completed transaction");
    }
    must(missingPass, "Missing amount was not safely clarified");

    test = await assistant("Xóa cà phê");
    const ambiguousPass = test.response.status === 200 && test.response.data.prediction?.intents?.includes("delete_expense") && test.response.data.assistantCard?.type === "ambiguity" && test.response.data.candidates?.length > 1 && test.response.data.dashboard.balance === test.before.balance && test.response.data.dashboard.entries.length === test.before.entries;
    results.cases.push({ name: "ambiguous_delete_no_mutation", userRequest: "Xóa cà phê", status: test.response.status, vslimPrediction: test.response.data.prediction || null, inferenceLatencyMs: test.response.data.inferenceMs ?? null, response: test.response.data.assistantText, structuredResult: test.response.data.assistantCard, expectedDatabaseMutation: "None until one matching transaction is selected and confirmed", actualDatabaseMutation: { candidates: test.response.data.candidates?.length, balanceBefore: test.before.balance, balanceAfter: test.response.data.dashboard?.balance, ledgerRowsBefore: test.before.entries, ledgerRowsAfter: test.response.data.dashboard?.entries?.length }, pass: ambiguousPass });
    if (test.response.data.dashboard) dashboard = test.response.data.dashboard;

    test = await assistant("Nếu cuối tuần mua giày 800 nghìn thì sao?");
    const hypotheticalPass = test.response.status === 422 && test.response.data.redirect === "copilot" && test.response.data.dashboard?.balance === test.before.balance && test.response.data.dashboard?.entries.length === test.before.entries;
    results.cases.push({ name: "hypothetical_purchase_redirect", userRequest: "Nếu cuối tuần mua giày 800 nghìn thì sao?", status: test.response.status, vslimPrediction: test.response.data.prediction || null, inferenceLatencyMs: test.response.data.inferenceMs ?? null, response: test.response.data.assistantText, structuredResult: test.response.data.assistantCard, expectedDatabaseMutation: "None; redirect to Financial Copilot", actualDatabaseMutation: { balanceBefore: test.before.balance, balanceAfter: test.response.data.dashboard?.balance, ledgerRowsBefore: test.before.entries, ledgerRowsAfter: test.response.data.dashboard?.entries?.length }, pass: hypotheticalPass });
    if (test.response.data.dashboard) dashboard = test.response.data.dashboard;
    must(hypotheticalPass, "Hypothetical request mutated the transaction ledger or did not redirect");

    if (process.env.FINAHEAD_SKIP_DEEPSEEK === "1") {
      results.cases.push({ name: "financial_copilot_reads_shared_ledger", status: "skipped", reason: "DeepSeek runtime credential was unavailable for this VSLIM-only rerun; prior full-browser live trace remains in browser-v23-summary.json", pass: null });
    } else {
      const finance = await call("/ask", token, { message: "Số dư hiện tại của mình là bao nhiêu?", revision: dashboard.revision });
      const financialTrace = finance.data.trace;
      const financePass = finance.status === 200 && financialTrace?.provider === "DeepSeek" && financialTrace?.model === "deepseek-flash" && financialTrace?.providerCallSuccess === true && financialTrace?.fallbackStatus === "none" && financialTrace?.toolCalls?.some(x => x.name === "get_financial_context" && x.output?.balance === dashboard.balance);
      results.providerTrace = { provider: financialTrace?.provider, model: financialTrace?.model, providerCallSuccess: financialTrace?.providerCallSuccess, fallbackStatus: financialTrace?.fallbackStatus, latencyMs: financialTrace?.latencyMs, tokenUsage: financialTrace?.tokenUsage, toolCalls: financialTrace?.toolCalls };
      results.cases.push({ name: "financial_copilot_reads_shared_ledger", userRequest: "Số dư hiện tại của mình là bao nhiêu?", status: finance.status, actualResponse: finance.data.text, expectedBalance: dashboard.balance, actualBalanceToolValue: financialTrace?.toolCalls?.find(x => x.name === "get_financial_context")?.output?.balance, providerCallSuccess: financialTrace?.providerCallSuccess, fallbackStatus: financialTrace?.fallbackStatus, pass: financePass });
      must(financePass, "Financial Copilot did not ground on the shared VSLIM-mutated session ledger");
    }

    const reloaded = await call("/dashboard", token, undefined, "GET");
    const reloadPass = reloaded.status === 200 && reloaded.data.balance === dashboard.balance && reloaded.data.entries.length === dashboard.entries.length && reloaded.data.vslimMessages.length >= 16;
    results.cases.push({ name: "conversation_and_ledger_persist_after_reload", status: reloaded.status, expectedBalance: dashboard.balance, actualBalance: reloaded.data.balance, expectedLedgerRows: dashboard.entries.length, actualLedgerRows: reloaded.data.entries.length, vslimMessages: reloaded.data.vslimMessages.length, pass: reloadPass });
    must(reloadPass, "Reload failed to preserve VSLIM conversation or ledger state");

    const reset = await call("/reset", token, { revision: reloaded.data.revision, confirmed: true, fixture: "persona" });
    const resetPass = reset.status === 200 && reset.data.entries.length === 333 && reset.data.balance === 3_397_000 && reset.data.plan === null && reset.data.clock === 0 && reset.data.vslimMessages.length === 0 && reset.data.messages.length === 0;
    results.cases.push({ name: "reset_after_vslim_history", status: reset.status, expected: { balance: 3_397_000, ledgerRows: 333, plan: null, clock: 0, vslimMessages: 0, copilotMessages: 0 }, actual: { balance: reset.data.balance, ledgerRows: reset.data.entries.length, plan: reset.data.plan, clock: reset.data.clock, vslimMessages: reset.data.vslimMessages.length, copilotMessages: reset.data.messages.length }, pass: resetPass });
    must(resetPass, "Reset failed to restore the clean research persona");
  } catch (error) {
    results.failure = error.message;
  }
  results.finishedAt = new Date().toISOString();
  results.summary = { pass: results.cases.filter(x => x.pass === true).length, fail: results.cases.filter(x => x.pass === false).length, skipped: results.cases.filter(x => x.pass === null).length, total: results.cases.length, allPassed: results.cases.length > 0 && results.cases.every(x => x.pass === true || x.pass === null) && results.cases.some(x => x.pass === true), actualVslimInferenceCases: results.cases.filter(x => x.vslimPrediction).length };
  await fs.writeFile(outputPath, JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ outputPath, summary: results.summary, failure: results.failure || null, cases: results.cases.map(x => ({ name: x.name, pass: x.pass, latency: x.inferenceLatencyMs, intents: x.vslimPrediction?.intents })) }, null, 2));
  if (!results.summary.allPassed) process.exitCode = 1;
})();
