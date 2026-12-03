const fs = require("node:fs/promises");
const path = require("node:path");
let playwright;
try { playwright = require("playwright"); }
catch { playwright = require("/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright"); }

const base = process.env.FINAHEAD_URL || "http://127.0.0.1:3001";
const outputDir = path.resolve(__dirname, "screenshots/v2.3");

(async () => {
  await fs.mkdir(outputDir, { recursive: true });
  const browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const liveResponses = [];
  page.on("response", async response => {
    if (!response.url().includes("/copilot-api/transactions/assistant")) return;
    try { liveResponses.push({ status: response.status(), body: await response.json() }); } catch { }
  });
  try {
    await page.goto(`${base}/transactions`, { waitUntil: "networkidle" });
    await page.getByText("VSLIM · TRỢ LÝ GIAO DỊCH", { exact: true }).waitFor();
    await page.locator('textarea[placeholder^="Ví dụ: Hôm nay ăn phở"]').fill("Hôm nay uống cà phê 35 nghìn");
    await page.getByRole("button", { name: "Gửi cho VSLIM", exact: true }).click();
    await page.getByText(/đã ghi lại 1 khoản chi, tổng cộng 35\.000đ/).waitFor({ timeout: 30_000 });
    await page.locator('textarea[placeholder^="Ví dụ: Hôm nay ăn phở"]').fill("Hôm nay ăn sáng 30 nghìn và tìm giao dịch cà phê tháng này");
    await page.getByRole("button", { name: "Gửi cho VSLIM", exact: true }).click();
    await page.getByText(/đã ghi 1 khoản, tổng 30\.000đ/).waitFor({ timeout: 30_000 });
    await page.getByText(/tìm thấy \d+ giao dịch phù hợp/).waitFor({ timeout: 10_000 });
    await page.locator(".vslim-conversation").evaluate(el => { el.scrollTop = el.scrollHeight; });
    const response = liveResponses.at(-1);
    if (!response || response.status !== 200 || !response.body.prediction?.intents?.includes("add_expense") || !response.body.prediction?.intents?.includes("search_expense")) throw new Error("Expected an actual successful VSLIM mixed-intent inference.");
    if (response.body.assistantCard?.type !== "multi-intent" || response.body.assistantCard.operations?.map(x => x.type).join(",") !== "add,search") throw new Error("Mixed-intent response card did not preserve each operation result.");
    if (response.body.dashboard?.balance !== 3_397_000 - 35_000 - 30_000 || response.body.operations?.[1]?.records?.length !== 1) throw new Error(`The ledger or search result did not match: ${JSON.stringify({ balance: response.body.dashboard?.balance, operations: response.body.operations })}`);
    const screenshot = path.join(outputDir, "vslim-mixed-intent-final.png");
    await page.screenshot({ path: screenshot });
    const evidence = {
      result: "pass",
      browser: "Chromium",
      viewport: "1440x1000",
      userRequest: "Hôm nay ăn sáng 30 nghìn và tìm giao dịch cà phê tháng này",
      actualInference: { status: response.status, provider: "VSLIM /parse", prediction: response.body.prediction, inferenceMs: response.body.inferenceMs, seedInferenceMs: liveResponses.at(-2)?.body?.inferenceMs },
      actualOperations: response.body.operations,
      assistantText: response.body.assistantText,
      structuredCard: response.body.assistantCard,
      openingBalance: 3_397_000,
      endingBalance: response.body.dashboard.balance,
      screenshot
    };
    await fs.writeFile(path.join(__dirname, "results/v23-vslim-ui-mixed.json"), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify({ result: evidence.result, inferenceMs: evidence.actualInference.inferenceMs, operations: evidence.structuredCard.operations.map(x => x.type), screenshot }, null, 2));
  } catch (error) {
    console.error(error.message);
    await page.screenshot({ path: path.join(outputDir, "vslim-mixed-intent-failure.png") }).catch(() => {});
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
