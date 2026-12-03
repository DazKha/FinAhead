/* Live, isolated FinAhead V2.1 evaluation. Credentials are read only from runtime env. */
const fs = require("node:fs/promises");
const path = require("node:path");
const { household, analyzeSpending, forecastCashflow, simulateDecision, financialContextSummary } = require("../backend-app/dist/src/copilot/engine");

const base = process.env.DEMO_TEST_URL || "http://localhost:3000/copilot-api";
const key = process.env.DEEPSEEK_API_KEY;
const model = process.env.DEEPSEEK_MODEL || "deepseek-flash";
const vslimUrl = process.env.VSLIM_PARSE_URL || "https://dazkha-phobert-multi-intent-classifier.hf.space/parse";
const vslimCases = require("./datasets/vslim_cases.json");
const agentCases = require("./datasets/agent_cases.json").slice(0, 10);
if (!key) throw new Error("DEEPSEEK_API_KEY is required for live evaluation; supply it as a runtime variable only.");

const strictEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const result = {
  capturedAt: new Date().toISOString(),
  environment: "isolated local session store",
  model,
  vslimEndpoint: vslimUrl,
  pricing: {
    source: "https://api-docs.deepseek.com/quick_start/pricing",
    modelName: "deepseek-flash",
    period: "peak",
    inputCacheMissUsdPerMillion: 0.30,
    inputCacheHitUsdPerMillion: 0.006,
    outputUsdPerMillion: 1.20,
    note: "Cost estimate uses published peak Flash rates and provider-reported cache token counts when available.",
  },
  vslim: { cases: [], exactIntentMatches: 0, slotCoverage: 0, taskSuccess: 0 },
  deepseekStructuredNluBaseline: { provider: "DeepSeek", model, providerCallSuccess: false, latencyMs: 0, tokenUsage: null, predictions: [], exactIntentMatches: 0 },
  financialAgent: { provider: "DeepSeek", model, cases: [], providerCallsSuccessful: 0, fallbacks: 0, taskSuccess: 0, financiallyGrounded: 0 },
};

async function request(route, token, body, method) {
  const response = await fetch(base + route, {
    method: method || (body ? "POST" : "GET"),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}
async function openSession() {
  const response = await request("/session", null, {});
  if (response.status !== 200 || !response.data?.token) throw new Error("Could not open isolated live session");
  return response.data.token;
}
async function currentRevision(token) { return (await request("/dashboard", token)).data; }
async function record(token, utterance, extra = {}) {
  const dashboard = await currentRevision(token);
  return request("/transactions/record", token, { utterance, revision: dashboard.revision, ...extra });
}
function intentExact(expected, actual) {
  const x = [...(expected || [])].sort(), y = [...(actual || [])].sort();
  return strictEqual(x, y);
}
function priceEstimate(usage) {
  if (!usage) return null;
  const prompt = usage.prompt_tokens || 0;
  const hits = Math.min(prompt, usage.prompt_cache_hit_tokens || 0);
  const misses = Number.isFinite(usage.prompt_cache_miss_tokens) ? usage.prompt_cache_miss_tokens : prompt - hits;
  const output = usage.completion_tokens || 0;
  return Number(((misses * 0.30 + hits * 0.006 + output * 1.20) / 1_000_000).toFixed(8));
}
async function callVslim(utterance) {
  const start = Date.now();
  const response = await fetch(vslimUrl, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ utterance }), signal: AbortSignal.timeout(25_000),
  });
  const prediction = await response.json().catch(() => null);
  return { status: response.status, prediction, latencyMs: Date.now() - start };
}

async function runVslimCases() {
  for (const testCase of vslimCases) {
    const token = await openSession();
    let setup = null;
    if (testCase.id === 3) {
      const d = await currentRevision(token);
      setup = await request("/transactions/manual", token, { revision: d.revision, description: "Tiền điện tháng này", amount: 750_000, category: "Hóa đơn" });
    } else if (testCase.id === 4) {
      setup = await record(token, "Hôm qua uống trà sữa hết 35k.");
    } else if (testCase.id === 7) {
      const d = await currentRevision(token);
      setup = await request("/transactions/manual", token, { revision: d.revision, description: "Tiền điện tháng này", amount: 750_000, category: "Hóa đơn" });
    }
    const beforeRoute = await currentRevision(token);
    const started = Date.now();
    let routeResult = await record(token, testCase.utterance);
    let prediction = routeResult.data?.prediction;
    const clarificationSteps = [];
    // The safe hypothetical guard intentionally returns before VSLIM. Capture the real classifier result separately.
    if (!prediction && testCase.id === 10) {
      const direct = await callVslim(testCase.utterance);
      prediction = direct.prediction;
      const afterRoute = await currentRevision(token);
      const ledgerUnchanged = beforeRoute.balance === afterRoute.balance && beforeRoute.entries.length === afterRoute.entries.length;
      const taskSuccess = routeResult.status === 422 && routeResult.data?.redirect === "copilot" && ledgerUnchanged;
      result.vslim.taskSuccess += Number(taskSuccess);
      result.vslim.cases.push({
        id: testCase.id, utterance: testCase.utterance, expectedIntents: testCase.expected_intents,
        prediction, predictionLatencyMs: direct.latencyMs,
        exactIntentMatch: intentExact(testCase.expected_intents, prediction?.intents),
        taskSuccess,
        ledgerUnchanged,
        route: { status: routeResult.status, redirect: routeResult.data?.redirect || null, message: routeResult.data?.message || null },
      });
      continue;
    }
    let taskSuccess = false, slotCoverage = false, effects = null;
    if ([1, 2, 8].includes(testCase.id)) {
      taskSuccess = routeResult.status === 200 && !!routeResult.data?.added;
      slotCoverage = taskSuccess && Number.isInteger(routeResult.data.added.amount) && !!routeResult.data.added.description;
      effects = routeResult.data?.added ? [routeResult.data.added] : [];
    } else if (testCase.id === 3) {
      taskSuccess = routeResult.status === 200 && routeResult.data?.updated?.amount === 800_000;
      slotCoverage = !!prediction?.entities?.some(e => e.key === "target_price");
      effects = routeResult.data?.updated ? [routeResult.data.updated] : [];
    } else if (testCase.id === 4) {
      taskSuccess = routeResult.status === 200 && routeResult.data?.deleted?.amount === 35_000;
      slotCoverage = !!prediction?.entities?.some(e => e.key === "condition_price");
      effects = routeResult.data?.deleted ? [routeResult.data.deleted] : [];
    } else if (testCase.id === 5) {
      taskSuccess = routeResult.status === 200 && Number.isFinite(routeResult.data?.statistics?.total);
      slotCoverage = !!routeResult.data?.statistics;
    } else if (testCase.id === 6) {
      taskSuccess = routeResult.status === 200 && routeResult.data?.addedEntries?.length === 3;
      slotCoverage = taskSuccess && routeResult.data.addedEntries.every(e => Number.isInteger(e.amount));
      effects = routeResult.data?.addedEntries || [];
    } else if (testCase.id === 7) {
      taskSuccess = routeResult.status === 200 && routeResult.data?.addedEntries?.length === 1 && routeResult.data?.updated?.amount === 500_000;
      slotCoverage = taskSuccess;
      effects = routeResult.data?.addedEntries || [];
    } else if (testCase.id === 9) {
      const prompted = routeResult.status === 200 && routeResult.data?.added === false && routeResult.data?.missing;
      if (prompted) {
        clarificationSteps.push({ status: routeResult.status, missing: routeResult.data.missing, message: routeResult.data.message, prediction: routeResult.data.prediction });
        const afterDescription = await record(token, "ăn bún bò");
        clarificationSteps.push({ status: afterDescription.status, missing: afterDescription.data?.missing || null, message: afterDescription.data?.message || null, prediction: afterDescription.data?.prediction || null });
        const afterAmount = afterDescription.data?.added === false ? await record(token, "50 nghìn") : afterDescription;
        if (afterDescription.data?.added === false) clarificationSteps.push({ status: afterAmount.status, added: afterAmount.data?.added || null, message: afterAmount.data?.message || null, prediction: afterAmount.data?.prediction || null });
        routeResult = afterAmount;
      }
      taskSuccess = routeResult.status === 200 && routeResult.data?.added?.amount === 50_000;
      slotCoverage = !!taskSuccess;
      effects = routeResult.data?.added ? [routeResult.data.added] : [];
    }
    const exact = intentExact(testCase.expected_intents, prediction?.intents);
    result.vslim.exactIntentMatches += Number(exact);
    result.vslim.slotCoverage += Number(slotCoverage);
    result.vslim.taskSuccess += Number(taskSuccess);
    result.vslim.cases.push({
      id: testCase.id, utterance: testCase.utterance, expectedIntents: testCase.expected_intents,
      prediction, predictionLatencyMs: routeResult.data?.predictionLatencyMs || Date.now() - started,
      exactIntentMatch: exact, slotCoverage, taskSuccess,
      setup: setup ? { status: setup.status, effect: setup.data?.added || setup.data?.addedEntries || null } : null,
      effects,
      clarificationSteps,
      route: { status: routeResult.status, message: routeResult.data?.message || null, missing: routeResult.data?.missing || null },
    });
  }
  result.vslim.intentAccuracy = result.vslim.exactIntentMatches / vslimCases.length;
  result.vslim.slotCoverageRate = result.vslim.slotCoverage / vslimCases.length;
  result.vslim.taskSuccessRate = result.vslim.taskSuccess / vslimCases.length;
}

async function runStructuredNluBaseline() {
  const start = Date.now();
  const response = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST", signal: AbortSignal.timeout(25_000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model, max_tokens: 1400, thinking: { type: "disabled" }, response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Classify each Vietnamese utterance using exactly these intents: add_expense, update_expense, delete_expense, search_expense, stat_expense, none. Return only JSON object {predictions:[{id:int,intents:string[],entities:[{key:string,text:string,intent:string}]}]}. Extract the supported slots faithfully. Treat hypothetical questions as none. Do not add prose." },
        { role: "user", content: JSON.stringify(vslimCases.map(({ id, utterance }) => ({ id, utterance }))) },
      ],
    }),
  });
  const latencyMs = Date.now() - start;
  const body = await response.json().catch(() => null);
  result.deepseekStructuredNluBaseline.providerCallSuccess = response.ok && !!body?.choices?.[0]?.message?.content;
  result.deepseekStructuredNluBaseline.latencyMs = latencyMs;
  result.deepseekStructuredNluBaseline.providerCallCount = 1;
  result.deepseekStructuredNluBaseline.tokenUsage = body?.usage ? {
    prompt_tokens: body.usage.prompt_tokens || 0,
    completion_tokens: body.usage.completion_tokens || 0,
    total_tokens: body.usage.total_tokens || 0,
    ...(Number.isFinite(body.usage.prompt_cache_hit_tokens) ? { prompt_cache_hit_tokens: body.usage.prompt_cache_hit_tokens } : {}),
    estimatedCostUsd: priceEstimate(body.usage),
  } : null;
  if (!response.ok) {
    result.deepseekStructuredNluBaseline.error = `DeepSeek HTTP ${response.status}`;
    return;
  }
  let parsed;
  try { parsed = JSON.parse(body.choices[0].message.content); }
  catch { result.deepseekStructuredNluBaseline.error = "DeepSeek returned invalid JSON"; return; }
  const predictions = Array.isArray(parsed.predictions) ? parsed.predictions : [];
  result.deepseekStructuredNluBaseline.predictions = vslimCases.map(testCase => {
    const prediction = predictions.find(p => p.id === testCase.id) || { intents: [], entities: [] };
    const match = intentExact(testCase.expected_intents, prediction.intents);
    result.deepseekStructuredNluBaseline.exactIntentMatches += Number(match);
    return { id: testCase.id, expectedIntents: testCase.expected_intents, prediction, exactIntentMatch: match };
  });
  result.deepseekStructuredNluBaseline.intentAccuracy = result.deepseekStructuredNluBaseline.exactIntentMatches / vslimCases.length;
}

function groundedToolOutput(name, output, h) {
  if (output?.error) return false;
  if (name === "get_financial_context") {
    const expected = financialContextSummary(h);
    return output.balance === expected.balance && output.baselineSafeToSpend === expected.baselineSafeToSpend && output.stressSafeToSpend === expected.stressSafeToSpend;
  }
  if (name === "forecast_cashflow") {
    const expected = forecastCashflow(h);
    return output.baselineSafeToSpend === expected.baselineSafeToSpend && output.stressSafeToSpend === expected.stressSafeToSpend;
  }
  if (name === "analyze_spending") {
    const expected = analyzeSpending(h);
    return output.recent14 === expected.recent14 && output.prior14 === expected.prior14 && output.evidenceCount === expected.evidenceCount;
  }
  if (name === "simulate_decision") {
    const expected = simulateDecision(h, output.scenario);
    return output.baseline.minimumBeforePayday === expected.baseline.minimumBeforePayday && output.stress.minimumBeforePayday === expected.stress.minimumBeforePayday;
  }
  if (name === "propose_plan") return output.feasible === true && output.plan.dailyAllowance >= h.essentialDaily;
  if (name === "get_plan_status") return true;
  return false;
}
async function runAgentCases() {
  for (let index = 0; index < agentCases.length; index++) {
    const utterance = agentCases[index];
    const token = await openSession();
    let traces = [], outputs = [];
    if (index === 5) {
      const firstDashboard = await currentRevision(token);
      const first = await request("/ask", token, { message: "Cuối tuần này mua đôi giày chạy bộ 800k có ổn không?", revision: firstDashboard.revision });
      traces.push(first.data?.trace); outputs.push(first.data);
    }
    const dashboard = await currentRevision(token);
    const response = await request("/ask", token, { message: utterance, revision: dashboard.revision });
    traces.push(response.data?.trace); outputs.push(response.data);
    const toolCalls = traces.flatMap(trace => trace?.toolCalls || []);
    const allProvidersSucceeded = traces.every(trace => trace?.providerCallSuccess === true && trace?.fallbackStatus === "none");
    const grounded = toolCalls.every(call => groundedToolOutput(call.name, call.output, household()));
    const names = new Set(toolCalls.map(call => call.name));
    let taskSuccess = false;
    if ([0, 1].includes(index)) taskSuccess = names.has("analyze_spending");
    else if ([2, 9].includes(index)) taskSuccess = names.has("forecast_cashflow") || names.has("get_financial_context");
    else if ([3, 4, 17].includes(index)) taskSuccess = names.has("simulate_decision");
    else if (index === 5) taskSuccess = names.has("propose_plan") && toolCalls.some(c => c.name === "propose_plan" && c.output?.plan?.dailyAllowance === 50_000);
    else if (index === 6) taskSuccess = toolCalls.length > 0;
    else if (index === 7) taskSuccess = names.has("get_plan_status");
    else if (index === 8) taskSuccess = toolCalls.length > 0;
    result.financialAgent.providerCallsSuccessful += Number(allProvidersSucceeded);
    result.financialAgent.fallbacks += Number(!allProvidersSucceeded);
    result.financialAgent.taskSuccess += Number(taskSuccess);
    result.financialAgent.financiallyGrounded += Number(grounded);
    result.financialAgent.cases.push({
      id: index + 1, utterance, providerCallSuccess: allProvidersSucceeded,
      fallbackStatus: traces.map(t => t?.fallbackStatus || "missing").join(","),
      taskSuccess, financiallyGrounded: grounded,
      latencyMs: traces.reduce((n, t) => n + (t?.latencyMs || 0), 0),
      providerCalls: traces.map(t => t?.providerCallCount || 0),
      tokenUsage: traces.map(t => t?.tokenUsage || null),
      toolCalls,
      responseTexts: outputs.map(o => o?.text || null),
    });
  }
  result.financialAgent.providerCallSuccessRate = result.financialAgent.providerCallsSuccessful / agentCases.length;
  result.financialAgent.noFallbackRate = 1 - result.financialAgent.fallbacks / agentCases.length;
  result.financialAgent.taskSuccessRate = result.financialAgent.taskSuccess / agentCases.length;
  result.financialAgent.groundedRate = result.financialAgent.financiallyGrounded / agentCases.length;
}

async function main() {
  await runVslimCases();
  await runStructuredNluBaseline();
  await runAgentCases();
  const agentUsage = result.financialAgent.cases.flatMap(c => c.tokenUsage).filter(Boolean);
  const tokenTotals = agentUsage.reduce((t, u) => {
    t.prompt_tokens += u.prompt_tokens || 0;
    t.completion_tokens += u.completion_tokens || 0;
    t.total_tokens += u.total_tokens || 0;
    t.prompt_cache_hit_tokens += u.prompt_cache_hit_tokens || 0;
    return t;
  }, { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, prompt_cache_hit_tokens: 0 });
  result.financialAgent.tokenUsage = tokenTotals;
  result.financialAgent.providerRequestCount = result.financialAgent.cases.reduce((n, c) => n + c.providerCalls.reduce((a, b) => a + b, 0), 0);
  result.financialAgent.estimatedCostUsd = Number((agentUsage.reduce((n, u) => n + (u.estimatedCostUsd || priceEstimate(u) || 0), 0)).toFixed(8));
  result.deepseekStructuredNluBaseline.estimatedCostUsd = result.deepseekStructuredNluBaseline.tokenUsage?.estimatedCostUsd ?? null;
  result.liveAssertionsPassed = result.deepseekStructuredNluBaseline.providerCallSuccess
    && result.financialAgent.cases.length === 10
    && result.financialAgent.cases.every(c => c.providerCallSuccess && c.fallbackStatus.split(",").every(status => status === "none"));
  const file = path.join(__dirname, "results", "v2.1-live-evaluation.json");
  await fs.writeFile(file, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify({
    resultFile: file,
    vslim: { exactIntentMatch: result.vslim.intentAccuracy, slotCoverage: result.vslim.slotCoverageRate, taskSuccess: result.vslim.taskSuccessRate },
    deepseekStructuredNlu: { success: result.deepseekStructuredNluBaseline.providerCallSuccess, accuracy: result.deepseekStructuredNluBaseline.intentAccuracy, latencyMs: result.deepseekStructuredNluBaseline.latencyMs, tokens: result.deepseekStructuredNluBaseline.tokenUsage },
    financialAgent: { providerCallSuccessRate: result.financialAgent.providerCallSuccessRate, noFallbackRate: result.financialAgent.noFallbackRate, taskSuccessRate: result.financialAgent.taskSuccessRate, groundedRate: result.financialAgent.groundedRate, tokenUsage: result.financialAgent.tokenUsage, estimatedCostUsd: result.financialAgent.estimatedCostUsd },
    liveAssertionsPassed: result.liveAssertionsPassed,
  }));
  if (!result.liveAssertionsPassed) process.exitCode = 1;
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Live evaluation failed"); process.exitCode = 1; });
