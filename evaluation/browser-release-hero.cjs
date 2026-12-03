/* Browser-driven release journey against the real locally running app. */
const { chromium } = require("playwright");
const fs = require("node:fs/promises");
const path = require("node:path");

const base = process.env.DEMO_BROWSER_URL || "http://127.0.0.1:3001/";
const output = path.resolve(__dirname, "screenshots/v2.2");
const rounds = [];
const moneyText = (amount) => Math.round(amount).toLocaleString("vi-VN");

async function runHero(browser, label, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: viewport.width <= 500 ? 2 : 1 });
  const page = await context.newPage();
  const vslim = [];
  const failures = [];
  page.on("pageerror", error => failures.push(error.message));
  page.on("response", async response => {
    if (response.url().includes("/transactions/record")) {
      try { vslim.push({ status: response.status(), ...await response.json() }); } catch {}
    }
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Tổng quan tài chính" }).waitFor();
  await page.getByText("3.397.000 ₫", { exact: true }).first().waitFor();
  await page.getByText("527.316 ₫", { exact: true }).first().waitFor();
  await page.getByText("402.000 ₫", { exact: true }).first().waitFor();
  await page.screenshot({ path: path.join(output, `${label}-overview.png`), fullPage: true });

  await page.getByRole("link", { name: "AI Copilot" }).first().click();
  await page.locator(".composer textarea").fill("Cuối tuần này mình tính mua đôi giày chạy bộ 800k, ổn k nhỉ?");
  await page.locator('.composer button[aria-label="Gửi"]').click();
  await page.getByText("MÔ PHỎNG KHOẢN MUA", { exact: true }).waitFor({ timeout: 40_000 });
  await page.getByText("227.316 ₫", { exact: true }).waitFor();
  await page.getByText("102.000 ₫", { exact: true }).waitFor();
  await page.screenshot({ path: path.join(output, `${label}-purchase.png`), fullPage: true });

  await page.locator(".composer textarea").fill("Mình vẫn muốn mua đôi đó, có cách nào không? Lên kế hoạch giúp mình nhé.");
  await page.locator('.composer button[aria-label="Gửi"]').click();
  const confirmPlan = page.getByRole("button", { name: "Xác nhận và lưu kế hoạch" });
  await confirmPlan.waitFor({ timeout: 40_000 });
  await page.getByText("124.833 ₫ / ngày", { exact: false }).first().waitFor();
  await confirmPlan.click();
  await page.getByRole("button", { name: "Kế hoạch đã được lưu" }).waitFor();
  await page.screenshot({ path: path.join(output, `${label}-plan-confirmed.png`), fullPage: true });

  await page.getByRole("link", { name: "Giao dịch" }).first().click();
  for (const utterance of ["Hôm nay ăn trưa hết 65k", "Hôm nay uống cà phê hết 55k", "Hôm nay ăn tối hết 100k"]) {
    await page.locator(".tx-entry textarea").fill(utterance);
    await page.getByRole("button", { name: "Phân tích và ghi giao dịch" }).click();
    await page.getByText(/VSLIM đã ghi/).waitFor({ timeout: 30_000 });
  }
  const vslimAmounts = vslim.filter(x => x.source === "VSLIM").map(x => x.added?.amount);
  if (JSON.stringify(vslimAmounts) !== JSON.stringify([65000, 55000, 100000])) throw new Error(`${label}: actual VSLIM amount mismatch ${JSON.stringify(vslimAmounts)}`);
  await page.screenshot({ path: path.join(output, `${label}-transactions.png`), fullPage: true });

  await page.getByRole("link", { name: "Kế hoạch" }).first().click();
  await page.getByRole("button", { name: "Tiến đồng hồ mô phỏng 1 ngày" }).click();
  await page.getByText(/116\.181/).waitFor();
  await page.screenshot({ path: path.join(output, `${label}-adaptation-proposal.png`), fullPage: true });
  await page.getByRole("button", { name: "Xác nhận điều chỉnh" }).click();
  await page.locator(".plan-allowance").filter({ hasText: "116.181" }).waitFor();
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".plan-allowance").filter({ hasText: "116.181" }).waitFor();
  await page.screenshot({ path: path.join(output, `${label}-adapted-persisted.png`), fullPage: true });

  await page.getByRole("link", { name: "Giao dịch" }).first().click();
  await page.locator(".transaction-row").first().waitFor({ timeout: 30_000 });
  const ledgerRows = await page.locator(".transaction-row").count();
  const persistedActuals = await Promise.all(["ăn trưa", "cà phê", "ăn tối"].map(description => page.getByText(description, { exact: true }).count()));
  if (ledgerRows !== 333 || persistedActuals.some(count => count < 1)) throw new Error(`${label}: persisted ledger mismatch rows=${ledgerRows}, actuals=${JSON.stringify(persistedActuals)}`);
  await page.screenshot({ path: path.join(output, `${label}-ledger-reloaded.png`), fullPage: true });

  const measured = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth }));
  if (measured.scrollWidth > measured.width) throw new Error(`${label}: horizontal overflow ${JSON.stringify(measured)}`);
  await page.getByRole("link", { name: "AI Copilot" }).first().click();
  await page.getByText("MÔ PHỎNG KHOẢN MUA", { exact: true }).waitFor();
  const persistedConversation = await page.locator(".turn.assistant").count();
  if (persistedConversation < 2) throw new Error(`${label}: conversation cards did not survive reload`);
  await page.screenshot({ path: path.join(output, `${label}-conversation-reloaded.png`), fullPage: true });

  const outcome = { label, viewport, syntheticPersonaLoaded: true, purchaseCardRendered: true, planConfirmed: true, vslimPredictions: vslimAmounts, adaptationConfirmed: true, reloadPreservedPlan: true, reloadPreservedTransactions: ledgerRows === 333 && persistedActuals.every(count => count > 0), rolling90DayCountAfterAdvance: ledgerRows, reloadPreservedConversationCards: persistedConversation >= 2, layout: measured, pageErrors: failures };
  rounds.push(outcome);
  await context.close();
  return outcome;
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", headless: true, args: ["--no-sandbox"] });
  const desktop = await runHero(browser, "desktop", { width: 1440, height: 1000 });
  const mobile = await runHero(browser, "mobile-390", { width: 390, height: 844 });
  const isolated = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const separate = await isolated.newPage();
  await separate.goto(base, { waitUntil: "networkidle" });
  await separate.getByText("3.397.000 ₫", { exact: true }).first().waitFor();
  await separate.getByRole("heading", { name: "Chưa có kế hoạch mục tiêu" }).waitFor();
  await separate.screenshot({ path: path.join(output, "independent-session.png"), fullPage: true });
  const isolation = { freshBalance: "3.397.000 ₫", noPlan: true };
  await isolated.close();
  await browser.close();
  const result = { capturedAt: new Date().toISOString(), environment: "local real Chromium, isolated file-backed session store, live DeepSeek and VSLIM", rounds: [desktop, mobile], isolation };
  await fs.writeFile(path.join(output, "browser-journey-summary.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify({ rounds: result.rounds.map(x => ({ label: x.label, viewport: x.viewport, result: "pass", vslimAmounts: x.vslimPredictions, overflow: x.layout.scrollWidth > x.layout.width })), isolation, screenshots: output }, null, 2));
})().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
