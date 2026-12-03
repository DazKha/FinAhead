const fs = require("node:fs/promises");
const path = require("node:path");
const base = (process.env.FINAHEAD_URL || "http://127.0.0.1:3006") + "/copilot-api";

async function call(route, token, body, method = "POST") {
  const response = await fetch(base + route, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

(async () => {
  const session = await call("/session", null, {});
  const token = session.data.token;
  if (!token) throw new Error("Could not create isolated outage-test session");
  const before = await call("/dashboard", token, undefined, "GET");
  const result = await call("/transactions/assistant", token, { utterance: "Hôm nay ăn trưa hết 50 nghìn", revision: before.data.revision });
  const after = result.data.dashboard;
  const reloaded = await call("/dashboard", token, undefined, "GET");
  const pass = result.status === 502 && result.data.error === "VSLIM inference failed" && result.data.manualEntryAvailable === true
    && result.data.prediction === undefined && after.balance === before.data.balance && after.entries.length === before.data.entries.length
    && after.vslimMessages.at(-1)?.cards?.[0]?.type === "error" && reloaded.data.vslimMessages.length === after.vslimMessages.length;
  const evidence = {
    result: pass ? "pass" : "fail",
    configuredTestCondition: "VSLIM endpoint intentionally unavailable on isolated local test server",
    request: "Hôm nay ăn trưa hết 50 nghìn",
    status: result.status,
    error: result.data.error,
    manualEntryAvailable: result.data.manualEntryAvailable,
    inferenceMs: result.data.inferenceMs,
    predictionReturned: Boolean(result.data.prediction),
    mutation: { balanceBefore: before.data.balance, balanceAfter: after?.balance, entriesBefore: before.data.entries.length, entriesAfter: after?.entries.length },
    assistantCard: after?.vslimMessages?.at(-1)?.cards?.[0],
    conversationPersistedAfterReload: reloaded.data.vslimMessages.length === after?.vslimMessages?.length
  };
  const output = path.resolve(__dirname, "results/v23-vslim-outage.json");
  await fs.writeFile(output, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ result: evidence.result, status: evidence.status, inferenceMs: evidence.inferenceMs, ledgerUnchanged: evidence.mutation.balanceBefore === evidence.mutation.balanceAfter && evidence.mutation.entriesBefore === evidence.mutation.entriesAfter, conversationPersisted: evidence.conversationPersistedAfterReload, output }, null, 2));
  if (!pass) process.exitCode = 1;
})();
