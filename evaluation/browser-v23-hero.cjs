const fs = require("node:fs/promises");
const path = require("node:path");
let playwright;
try { playwright = require("playwright"); }
catch { playwright = require("/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright"); }

const base = process.env.FINAHEAD_URL || "http://127.0.0.1:3001";
const out = path.resolve(__dirname, "screenshots/v2.3");
const money = n => `${Math.round(n).toLocaleString("vi-VN")} ₫`;

(async () => {
  await fs.mkdir(out, { recursive: true });
  const browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await desktop.newPage();
  const evidence = { startedAt: new Date().toISOString(), browser: "Chromium", desktopViewport: "1440x1000", mobileViewport: "390x844", traces: [], assertions: [], failures: [] };
  page.on("response", async response => {
    if (!response.url().includes("/copilot-api/ask") && !response.url().includes("/copilot-api/transactions/assistant")) return;
    try {
      const data = await response.json();
      if (response.url().includes("/ask")) evidence.traces.push({ kind: "deepseek", status: response.status(), trace: data.trace });
      else evidence.traces.push({ kind: "vslim", status: response.status(), prediction: data.prediction, inferenceMs: data.inferenceMs, assistantText: data.assistantText, card: data.assistantCard, mutation: { entryCount: data.dashboard?.entries?.length, balance: data.dashboard?.balance } });
    } catch { }
  });
  const snap = async name => page.screenshot({ path: path.join(out, `${name}.png`), fullPage: false });
  const assert = (condition, message) => { if (!condition) throw new Error(message); evidence.assertions.push(message); };
  const byRole = (role, name) => page.getByRole(role, { name, exact: true });
  const waitIdle = async () => page.waitForFunction(() => !document.querySelector(".loading"), { timeout: 20_000 });
  try {
    await page.goto(base, { waitUntil: "networkidle" }); await waitIdle();
    const overview = await page.locator(".hero-amount").innerText();
    const dashboardBalance = await page.locator(".hero-bottom").innerText();
    assert(overview.includes("527.316"), "default persona baseline safe-to-spend is 527,316 VND");
    assert(dashboardBalance.includes("3.397.000"), "default persona opening wallet balance is 3,397,000 VND");
    await snap("overview");

    await page.locator('a[href="/copilot"]').first().click();
    await page.locator('textarea[placeholder^="Ví dụ: Cuối tuần"]').fill("Cuối tuần này mua đôi giày chạy bộ 800k có ổn k nhỉ?");
    await page.getByRole("button", { name: "Gửi", exact: true }).click();
    await page.getByText("MÔ PHỎNG KHOẢN MUA", { exact: true }).waitFor({ timeout: 45_000 });
    const purchaseCard = await page.locator(".result-card").last().innerText();
    assert(purchaseCard.includes("227.316") && purchaseCard.includes("102.000"), "DeepSeek Copilot rendered baseline/stress purchase outcomes 227,316 and 102,000 VND");
    await page.locator('textarea[placeholder^="Ví dụ: Cuối tuần"]').fill("Mình vẫn muốn mua đôi đó, lên kế hoạch giúp mình.");
    await page.getByRole("button", { name: "Gửi", exact: true }).click();
    await page.locator(".result-card.plan-card").waitFor({ timeout: 45_000 });
    await snap("financial-copilot-purchase");
    const planButton = page.getByRole("button", { name: "Xác nhận và lưu kế hoạch", exact: true });
    await planButton.click();
    await page.getByText("Kế hoạch đã được lưu trong phiên của bạn.", { exact: true }).waitFor({ timeout: 10_000 });
    assert((await page.locator(".result-card.plan-card").innerText()).includes("124.833"), "confirmed plan proposal is 124,833 VND per day");

    await page.locator('a[href="/transactions"]').first().click();
    await page.getByText("VSLIM · TRỢ LÝ GIAO DỊCH", { exact: true }).waitFor();
    await page.locator('textarea[placeholder^="Ví dụ: Hôm nay ăn phở"]').fill("Hôm nay ăn trưa hết 65 nghìn, uống cà phê hết 55 nghìn và ăn tối hết 100 nghìn");
    await page.getByRole("button", { name: "Gửi cho VSLIM", exact: true }).click();
    await page.getByText("Mình đã ghi lại 3 khoản chi, tổng cộng 220.000đ nhé.", { exact: true }).waitFor({ timeout: 30_000 });
    assert((await page.locator(".vslim-card").last().innerText()).includes("220.000"), "actual VSLIM inference added three variable expenses totalling 220,000 VND");
    await page.locator(".vslim-conversation").evaluate(el => { el.scrollTop = el.scrollHeight; });
    await snap("vslim-three-expense-add");
    await snap("transaction-history");

    await page.locator('a[href="/copilot"]').first().click();
    await page.locator('textarea[placeholder^="Ví dụ: Cuối tuần"]').fill("Số dư hiện tại của mình là bao nhiêu?");
    await page.getByRole("button", { name: "Gửi", exact: true }).click();
    const sharedReply = page.locator(".turn.assistant .turn-content").last();
    await sharedReply.waitFor({ timeout: 45_000 });
    await page.getByText("TÀI CHÍNH PHIÊN NÀY", { exact: true }).last().waitFor({ timeout: 15_000 });
    const sharedText = await sharedReply.innerText();
    const sharedTrace = evidence.traces.filter(trace => trace.kind === "deepseek").at(-1)?.trace;
    assert(sharedText.includes("3.177.000"), "Financial Copilot reads the 3,177,000 VND balance after VSLIM recorded 220,000 VND");
    assert(sharedTrace?.providerCallSuccess === true && sharedTrace?.fallbackStatus === "none" && sharedTrace.toolCalls?.some(call => call.name === "get_financial_context" && call.output?.balance === 3_177_000), "live DeepSeek tool trace confirms it read the shared VSLIM-mutated ledger without fallback");
    await snap("financial-copilot-shared-ledger");

    await page.locator('a[href="/plans"]').first().click();
    await page.getByRole("button", { name: "Tiến đồng hồ mô phỏng 1 ngày", exact: true }).click();
    await page.getByText("116.181", { exact: false }).waitFor({ timeout: 10_000 });
    assert((await page.locator(".adaptation-card").innerText()).includes("11 ngày còn lại"), "plan adaptation spans the remaining 11 days");
    assert((await page.locator(".adaptation-card").innerText()).includes("116.181"), "proposed adapted allowance is 116,181 VND per day");
    await snap("adapted-plan");
    await page.getByRole("button", { name: "Xác nhận điều chỉnh", exact: true }).click();
    await page.getByText("116.181", { exact: false }).waitFor();

    await page.locator('a[href="/transactions"]').first().click();
    await page.locator('textarea[placeholder^="Ví dụ: Hôm nay ăn phở"]').fill("Tìm giao dịch cà phê tháng này");
    await page.getByRole("button", { name: "Gửi cho VSLIM", exact: true }).click();
    await page.getByText(/giao dịch phù hợp/).last().waitFor({ timeout: 30_000 });
    assert((await page.locator(".vslim-card").last().innerText()).includes("giao dịch phù hợp"), "VSLIM search returned matching ledger rows");
    await page.locator(".vslim-conversation").evaluate(el => { el.scrollTop = el.scrollHeight; });
    await snap("vslim-search-result");
    await page.locator('textarea[placeholder^="Ví dụ: Hôm nay ăn phở"]').fill("Thống kê cà phê tháng này");
    await page.getByRole("button", { name: "Gửi cho VSLIM", exact: true }).click();
    await page.getByText(/Tổng chi/).last().waitFor({ timeout: 30_000 });
    assert((await page.locator(".vslim-card").last().innerText()).includes("Kỳ:"), "VSLIM category statistics show requested calendar period");
    await page.locator(".vslim-conversation").evaluate(el => { el.scrollTop = el.scrollHeight; });
    await snap("vslim-statistics-result");

    await page.reload({ waitUntil: "networkidle" }); await waitIdle();
    await page.locator('a[href="/plans"]').first().click();
    await page.getByText("116.181", { exact: false }).waitFor();
    await page.locator('a[href="/transactions"]').first().click();
    const persistedDashboard = await page.evaluate(async () => { const token=sessionStorage.getItem("finahead-session"); return fetch("/copilot-api/dashboard",{headers:{Authorization:`Bearer ${token}`}}).then(r=>r.json()); });
    const persistedRows = persistedDashboard.entries;
    const recordedAfterReload = [["ăn trưa",65_000],["uống cà phê",55_000],["ăn tối",100_000]].map(([description,amount])=>persistedRows.filter(row=>row.description===description&&row.amount===amount).map(row=>({description:row.description,amount:row.amount,date:row.date,day:row.day})));
    evidence.ledgerAfterReload = { visibleEntries: persistedRows.length, recordedAfterReload };
    assert(persistedRows.length >= 333 && recordedAfterReload.every(rows=>rows.some(row=>row.day===0)), "reload retained the in-window ledger rows created by VSLIM (older events may roll out of the 90-day view)");
    assert(persistedDashboard.vslimMessages.some(message=>message.text.includes("Tìm giao dịch cà phê tháng này")), "reload retained VSLIM conversation history");
    await snap("vslim-persisted-after-reload");

    const independent = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const independentPage = await independent.newPage();
    await independentPage.goto(base, { waitUntil: "networkidle" }); await independentPage.waitForSelector(".hero-amount");
    assert((await independentPage.locator(".hero-amount").innerText()).includes("527.316"), "independent browser context starts with isolated default financial state");
    assert((await independentPage.locator(".goal-panel").innerText()).includes("Chưa có kế hoạch"), "independent browser context cannot see adapted plan");
    await independent.close();

    await page.goto(base, { waitUntil: "networkidle" }); await waitIdle();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Đặt lại demo", exact: true }).click();
    await page.locator(".hero-amount").waitFor();
    await page.waitForFunction(() => document.querySelector(".hero-bottom")?.innerText.includes("3.397.000"));
    const resetData = await page.evaluate(async () => {
      const token = sessionStorage.getItem("finahead-session");
      const response = await fetch("/copilot-api/dashboard", { headers: { Authorization: `Bearer ${token}` } });
      return response.json();
    });
    assert(resetData.entries.length === 333 && !resetData.plan && resetData.clock === 0 && resetData.vslimMessages.length === 0 && resetData.messages.length === 0, "confirmed reset restored 333 events and cleared plan, clock and both conversations");
    await snap("overview-after-complete-reset");

    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const mobilePage = await mobile.newPage();
    mobilePage.on("response", async response => {
      if (!response.url().includes("/transactions/assistant")) return;
      try { const data = await response.json(); evidence.traces.push({ kind: "vslim-mobile", status: response.status(), prediction: data.prediction, inferenceMs: data.inferenceMs, assistantText: data.assistantText }); } catch { }
    });
    await mobilePage.goto(base + "/transactions", { waitUntil: "networkidle" });
    await mobilePage.waitForSelector(".transaction-month-summary");
    const toggle = mobilePage.getByRole("button", { name: "Mở trợ lý", exact: true });
    await toggle.click();
    await mobilePage.locator('textarea[placeholder^="Ví dụ: Hôm nay ăn phở"]').fill("Thống kê chi tiêu tháng này");
    await mobilePage.getByRole("button", { name: "Gửi cho VSLIM", exact: true }).click();
    await mobilePage.getByText(/Tổng chi/).last().waitFor({ timeout: 30_000 });
    const mobileStats = await mobilePage.locator(".vslim-card").last().innerText();
    assert(mobileStats.includes("2.370.000"), "generic mobile monthly statistics include all December expense categories");
    await mobilePage.locator(".vslim-conversation").evaluate(el => { el.scrollTop = el.scrollHeight; });
    await mobilePage.screenshot({ path: path.join(out, "mobile-vslim-assistant-390.png"), fullPage: false });
    const overflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert(!overflow, "390px VSLIM assistant has no horizontal overflow");
    await mobile.close();

    evidence.completedAt = new Date().toISOString();
    evidence.result = "pass";
  } catch (error) {
    evidence.failures.push(error.message);
    evidence.result = "fail";
    evidence.completedAt = new Date().toISOString();
    await page.screenshot({ path: path.join(out, "failure-current-page.png"), fullPage: true }).catch(() => {});
  } finally {
    await fs.writeFile(path.join(out, "browser-v23-summary.json"), JSON.stringify(evidence, null, 2));
    await browser.close();
  }
  console.log(JSON.stringify({ result: evidence.result, assertions: evidence.assertions, failures: evidence.failures, traceCount: evidence.traces.length, screenshots: out }, null, 2));
  if (evidence.result !== "pass") process.exitCode = 1;
})();
