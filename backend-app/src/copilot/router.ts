import express from "express";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { MongoClient } from "mongodb";
import { Household, Transaction, household, getFinancialContext, forecastCashflow, analyzeSpending, analyzePeriod, isExpense, isVariableExpense, updateTransaction, removeTransactionBalanceEffect, simulateDecision, simulateSpendingReduction, proposePlan, adaptPlan, validateAmount, advanceSyntheticClock, payObligation, attachTransactionToGoal, detachTransactionSideEffects, transitionGoal, rescheduleGoal, resolveCalendarDay, resolveCalendarRange } from "./engine";
import { researchDataset, researchHousehold } from "./demoData";
import { runAgent } from "./agent";
import type { ExpenseFrame } from "../app/controller/chatController";
import { isFrameEnough } from "../app/utils/utils";
import { parseVietnameseMoney } from "../app/utils/priceConverter";

interface Session extends Household {
  _id: string;
  revision: number;
  expires: Date;
  adaptation?: ReturnType<typeof adaptPlan>;
  pendingTransaction?: Record<string, string>;
  pendingVslimClarification?: ExpenseFrame;
  pendingVslimAction?: { kind: "delete" | "update"; candidateIds: string[]; frame: ExpenseFrame; selectedId?: string };
  vslimConversation?: Array<{ role: "user" | "assistant"; text: string; cards?: unknown[]; technical?: unknown }>;
  fixture?: "persona" | "classic";
}
export function resetSessionState(current: Pick<Session, "_id" | "expires" | "revision">, fixture: "persona" | "classic"): Session {
  const fresh = fixture === "classic" ? household() : researchHousehold();
  return { ...fresh, fixture, _id: current._id, expires: current.expires, revision: current.revision + 1 } as Session;
}
export const copilot = express.Router();
let client: MongoClient | undefined;
let expiryIndex: Promise<void> | undefined;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const localFile = process.env.FINAHEAD_LOCAL_STORE || path.join("/tmp", "finahead-local-sessions.json");
async function localRead(): Promise<Record<string, Session>> {
  try { return JSON.parse(await fs.readFile(localFile, "utf8")); } catch { return {}; }
}
async function localWrite(data: Record<string, Session>) {
  await fs.mkdir(path.dirname(localFile), { recursive: true });
  const temp = localFile + ".tmp";
  await fs.writeFile(temp, JSON.stringify(data));
  await fs.rename(temp, localFile);
}
let localPutQueue: Promise<unknown> = Promise.resolve();
const useMongo = !!process.env.MONGODB_ENDPOINT;
function collection() {
  return getDatabase().collection<Session>("Sessions");
}
function getDatabase() {
  client ??= new MongoClient(process.env.MONGODB_ENDPOINT!, { serverSelectionTimeoutMS: 4000 });
  return client.db(process.env.FINAHEAD_DB_NAME || "FinAheadDemo");
}
async function ensureSessionExpiryIndex() {
  if (!useMongo) return;
  expiryIndex ||= collection().createIndex({ expires: 1 }, { expireAfterSeconds: 0 }).then(() => undefined);
  await expiryIndex;
}
function normalizeSession(session: Session): Session {
  session.balanceAdjustment ||= 0;
  session.obligations ||= [];
  for (const obligation of session.obligations) obligation.status = obligation.status === "paid" ? "paid" : "unpaid";
  session.conversation ||= [];
  session.scenarios ||= {};
  if (session.plan?.status === "active") session.plan.status = "planned";
  if (session.plan?.status === "planned" && session.plan.purchase.day < session.clock) session.plan.status = "expired";
  if (session.historyCoverage === undefined) session.historyCoverage = undefined;
  return session;
}
async function put(session: Session, expectedRevision?: number): Promise<boolean> {
  if (useMongo) {
    const c = collection();
    await ensureSessionExpiryIndex();
    if (expectedRevision === undefined) { await c.insertOne(session); return true; }
    const result = await c.replaceOne({ _id: session._id, revision: expectedRevision }, session);
    return result.modifiedCount === 1;
  }
  const operation = localPutQueue.then(async () => {
    const all = await localRead();
    const current = all[session._id];
    if (expectedRevision === undefined) { if (current) return false; }
    else if (!current || current.revision !== expectedRevision) return false;
    all[session._id] = session;
    await localWrite(all);
    return true;
  });
  localPutQueue = operation.then(() => undefined, () => undefined);
  return operation;
}
async function get(id: string): Promise<Session | null> {
  if (useMongo) {
    await ensureSessionExpiryIndex();
    const found = await collection().findOne({ _id: id, expires: { $gt: new Date() } });
    return found ? normalizeSession(found) : null;
  }
  const all = await localRead();
  const session = all[id];
  return session && new Date(session.expires) > new Date() ? normalizeSession(session) : null;
}
function view(h: Session) {
  const { history: _history, ...context } = getFinancialContext(h);
  const forecast = forecastCashflow(h);
  const entries = h.entries.filter(e => e.day >= h.clock - 90).sort((a, b) => b.day - a.day || String(b.time || "").localeCompare(String(a.time || "")));
  const planPending = h.plan && (h.plan.status === "planned" || h.plan.status === "active") ? h.plan.purchase.amount : 0;
  const planImpact = h.plan ? {
    actualVariableSpending: h.entries.filter(e => isVariableExpense(e) && e.day >= h.plan!.startDay && e.day <= h.clock).reduce((n, e) => n + e.amount, 0),
    ordinaryBaselineSafeToSpend: forecast.baselineSafeToSpend,
    ordinaryStressSafeToSpend: forecast.stressSafeToSpend,
    uncommittedBaselineAfterGoal: Number.isFinite(forecast.baseline.minimumBeforePayday) ? forecast.baseline.minimumBeforePayday - h.reserve - planPending : null,
    uncommittedStressAfterGoal: Number.isFinite(forecast.stress.minimumBeforePayday) ? forecast.stress.minimumBeforePayday - h.reserve - planPending : null,
  } : null;
  const historyTotals = {
    historicalEntries: h.entries.filter(e => e.reflectedInOpeningBalance).length,
    historicalExpenses: h.entries.filter(e => e.reflectedInOpeningBalance && isExpense(e)).reduce((n, e) => n + e.amount, 0),
    historicalIncome: h.entries.filter(e => e.reflectedInOpeningBalance && e.kind === "income").reduce((n, e) => n + e.amount, 0),
    historicalSavingsTransfers: h.entries.filter(e => e.reflectedInOpeningBalance && e.kind === "transfer_out").reduce((n, e) => n + e.amount, 0),
  };
  const currentMonthRange = resolveCalendarRange(h, "tháng này");
  return {
    ...context,
    ...forecast,
    reserve: h.reserve,
    salary: h.salary,
    payday: h.payday,
    spendingDays: context.spendingDays,
    revision: h.revision,
    plan: h.plan || null,
    adaptation: h.adaptation || null,
    spendingInsight: analyzeSpending(h),
    planImpact,
    historyTotals,
    currentMonthSummary: currentMonthRange ? analyzePeriod(h, currentMonthRange, "current calendar month") : null,
    persona: h.persona || null,
    demo: { synthetic: true, calendarStart: h.calendarStart, completeLoggingAssumedAfterAdvance: true, fixture: h.fixture || (h.persona ? "persona" : "classic") },
    entries,
    messages: h.conversation.map(m => ({ role: m.role, text: m.text, cards: m.cards || [] })),
    vslimMessages: h.vslimConversation || [],
    pendingVslimAction: h.pendingVslimAction || null,
    storage: useMongo ? "mongo-demo" : "local-file-isolated",
  };
}
export function groupVslimFrames(prediction: { intents: string[]; entities: Array<{ key: string; text: string; intent: string }> }) {
  const mapKey = (entityKey: string, intent: string) => {
    const target = entityKey.startsWith("target_");
    const condition = entityKey.startsWith("condition_");
    const base = entityKey.replace(/^(target_|condition_)/, "");
    const normalized = base === "amount" ? "price" : base;
    if (intent === "update_expense") return condition ? `condition_${normalized}` : target ? `target_${normalized}` : `target_${normalized}`;
    return normalized;
  };
  const frames: ExpenseFrame[] = [];
  for (const entity of prediction.entities) {
    const key = mapKey(entity.key, entity.intent);
    const last = frames[frames.length - 1];
    if (last && last.intent === entity.intent && last[key] === undefined) last[key] = entity.text;
    else frames.push({ intent: entity.intent as any, [key]: entity.text });
  }
  const applyShared = (group: ExpenseFrame[], key: string) => {
    const positions = group.map((frame, index) => frame[key] ? index : -1).filter(index => index >= 0);
    if (positions.length === 1) {
      const value = group[positions[0]][key];
      group.forEach(frame => { frame[key] ??= value; });
    } else if (positions.length > 1) {
      positions.forEach((current, index) => {
        const previous = positions[index - 1] ?? -1;
        const next = positions[index + 1] ?? group.length;
        for (let cursor = previous + 1; cursor < next; cursor++) group[cursor][key] ??= group[current][key];
      });
    }
  };
  for (let start = 0; start < frames.length;) {
    let end = start + 1;
    while (end < frames.length && frames[end].intent === frames[start].intent) end++;
    const block = frames.slice(start, end);
    applyShared(block, "date");
    applyShared(block, "location");
    start = end;
  }
  const doableFrames = frames.filter(isFrameEnough);
  const incompleteFrames = frames.filter(frame => !isFrameEnough(frame));
  for (const intent of prediction.intents.filter(intent => intent !== "none" && !prediction.entities.some(entity => entity.intent === intent))) incompleteFrames.push({ intent: intent as any });
  return { doableFrames, incompleteFrames };
}
export function mergeVslimClarification(pendingFrame: ExpenseFrame, incomingFrames: ExpenseFrame[], utterance: string): ExpenseFrame {
  const pending = { ...pendingFrame } as ExpenseFrame;
  const incoming = incomingFrames.find(candidate => candidate.intent === pending.intent);
  if (incoming) {
    for (const [key, value] of Object.entries(incoming)) {
      if (key !== "intent" && value !== undefined && pending[key] === undefined) pending[key] = value;
    }
  }
  if (pending.intent === "add_expense") {
    if (!pending.price && parseVietnameseMoney(utterance)?.priceValue) pending.price = utterance;
    else if (!pending.description && !parseVietnameseMoney(utterance)?.priceValue && utterance.length < 100) pending.description = utterance;
  }
  return pending;
}
const clients = new Map<string, number>();
const reset = setInterval(() => clients.clear(), 60_000); reset.unref();
copilot.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  const ip = req.ip || "unknown", n = (clients.get(ip) || 0) + 1; clients.set(ip, n);
  if (n > 90) return res.sendStatus(429);
  next();
});
copilot.post("/session", async (_req, res) => {
  const token = randomBytes(32).toString("hex");
  const h = { ...researchHousehold(), fixture: "persona", _id: hash(token), revision: 0, expires: new Date(Date.now() + 86_400_000) } as Session;
  await put(h);
  res.json({ token });
});
copilot.get("/health", async (_req, res) => {
  let database: Record<string, unknown>;
  if (useMongo) {
    const dbName = process.env.FINAHEAD_DB_NAME || "FinAheadDemo";
    const isolated = /^(FinAheadDemo|FinAheadTest|FinAheadResearch)/.test(dbName);
    try {
      await ensureSessionExpiryIndex();
      await getDatabase().command({ ping: 1 });
      database = { connected: true, kind: "mongodb", isolated, name: dbName };
    } catch {
      database = { connected: false, kind: "mongodb", isolated, name: dbName };
    }
  } else {
    database = { connected: true, kind: "local-file", isolated: true };
  }
  const providerConfigured = Boolean(process.env.DEEPSEEK_API_KEY);
  const production = process.env.NODE_ENV === "production";
  const storageReady = database.connected && (!production || (database.kind === "mongodb" && database.isolated === true));
  const status = storageReady && providerConfigured ? "ok" : "degraded";
  res.status(status === "ok" ? 200 : 503).json({
    status,
    readiness: { storageReady, providerConfigured, production },
    provider: { name: "DeepSeek", model: process.env.DEEPSEEK_MODEL || "deepseek-flash", configured: providerConfigured },
    vslim: { configured: true, endpoint: process.env.VSLIM_PARSE_URL || "https://dazkha-phobert-multi-intent-classifier.hf.space/parse" },
    database,
    defaultFixture: { nature: "synthetic-research-informed", schemaVersion: researchDataset.schemaVersion },
  });
});
copilot.use(async (req, res, next) => {
  const token = req.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) return res.sendStatus(401);
  const h = await get(hash(token));
  if (!h) return res.sendStatus(401);
  res.locals.h = h;
  next();
});
copilot.get("/dashboard", (_req, res) => res.json(view(res.locals.h)));
copilot.post("/reset", async (req, res) => {
  const current: Session = res.locals.h;
  if (req.body?.revision !== current.revision || req.body?.confirmed !== true) return res.status(409).json({ error: "Xác nhận đặt lại phiên demo trước khi xóa lịch sử, kế hoạch và hội thoại." });
  const fixture = req.body?.fixture === "classic" ? "classic" : req.body?.fixture === "persona" ? "persona" : null;
  if (!fixture) return res.status(400).json({ error: "Choose the persona or classic fixture." });
  const previous = current.revision;
  const next = resetSessionState(current, fixture);
  res.locals.h = next;
  if (!await put(next, previous)) return res.sendStatus(409);
  res.json(view(next));
});
copilot.post("/ask", async (req, res) => {
  const h: Session = res.locals.h;
  const message = req.body?.message;
  if (typeof message !== "string" || !message.trim() || message.length > 600) return res.sendStatus(400);
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  const previous = h.revision;
  const result = await runAgent(h, message.trim());
  h.revision++;
  if (!await put(h, previous)) return res.sendStatus(409);
  res.json({ ...result, revision: h.revision });
});
copilot.post("/plans/confirm", async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  const scenario = h.scenarios[String(req.body.scenarioId)];
  if (!scenario) return res.status(400).json({ error: "Tình huống mua không còn trong phiên." });
  if (req.body.confirmed !== true) return res.status(400).json({ error: "Cần xác nhận rõ ràng." });
  const previous = h.revision;
  const proposal = proposePlan(h, scenario);
  h.plan = { ...proposal.plan, status: "planned" };
  h.adaptation = undefined;
  h.revision++;
  if (!await put(h, previous)) return res.sendStatus(409);
  res.json(view(h));
});
copilot.post("/plans/adapt", async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  if (req.body?.confirmed !== true || !h.adaptation) return res.status(400).json({ error: "Cần xác nhận đề xuất điều chỉnh." });
  if (h.adaptation.expiredPurchase) return res.status(422).json({ error: "Ngày mua đã qua. Hãy hoãn hoặc hủy mục tiêu trước khi tính lại." });
  if (!h.adaptation.feasible || h.adaptation.proposedAllowance === null) return res.status(422).json({ error: "Kế hoạch không thể đáp ứng mức chi thiết yếu." });
  const previous = h.revision;
  h.plan!.dailyAllowance = h.adaptation.proposedAllowance;
  h.plan!.remainingDays = h.adaptation.remainingDays;
  h.plan!.revision++;
  h.adaptation = undefined;
  h.revision++;
  if (!await put(h, previous)) return res.sendStatus(409);
  res.json(view(h));
});
copilot.post("/clock/advance", async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  const previous = h.revision;
  try { advanceSyntheticClock(h, req.body?.days ?? 1); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : "Invalid clock advance" }); }
  h.adaptation = adaptPlan(h) || undefined;
  h.revision++;
  if (!await put(h, previous)) return res.sendStatus(409);
  res.json(view(h));
});

export function hypotheticalTransaction(text: string): boolean {
  return /(?:^|\s)(nếu|giả sử|giả định|liệu|có nên|có ổn|có đủ tiền|định mua|muốn mua|mua .* được không|would|should i|what if)(?:\s|$)/i.test(text)
    || /(?:đang tính mua|đang cân nhắc mua|định thử mua|what if i buy|thinking of buying)/i.test(text);
}
function amountFromFrame(frame: ExpenseFrame, key = "price"): number | undefined {
  const raw = frame[key];
  if (typeof raw === "number") return validateAmount(raw) ? raw : undefined;
  const parsed = parseVietnameseMoney(String(raw || ""))?.priceValue;
  return validateAmount(parsed) ? parsed : undefined;
}
function getFrameDate(frame: ExpenseFrame, kind: "condition" | "target" | "base"): string | undefined {
  if (kind === "condition") return frame.condition_date || frame.date;
  if (kind === "target") return frame.target_date || frame.date;
  return frame.target_date || frame.date;
}
function getFrameDescription(frame: ExpenseFrame, kind: "condition" | "target" | "base"): string | undefined {
  if (kind === "condition") return frame.condition_description || frame.description;
  if (kind === "target") return frame.target_description || frame.description;
  return frame.target_description || frame.description;
}
function frameRange(h: Household, frame: ExpenseFrame, kind: "condition" | "target" | "base"): { from: number; to: number } | undefined | null {
  const raw = getFrameDate(frame, kind);
  if (!raw) return undefined;
  const range = resolveCalendarRange(h, raw);
  return range || null;
}
function frameMatches(h: Household, tx: Transaction, frame: ExpenseFrame, kind: "condition" | "base" = "base"): boolean {
  if (!isExpense(tx)) return false;
  const description = getFrameDescription(frame, kind)?.trim();
  if (description && !String(tx.description || "").toLocaleLowerCase().includes(description.toLocaleLowerCase())) return false;
  const rawAmount = kind === "condition" ? frame.condition_price || frame.price : frame.price || frame.condition_price;
  if (rawAmount !== undefined) {
    const amount = typeof rawAmount === "number" ? rawAmount : parseVietnameseMoney(String(rawAmount))?.priceValue;
    if (!validateAmount(amount) || tx.amount !== amount) return false;
  }
  const range = frameRange(h, frame, kind);
  if (range === null) return false;
  if (range && (tx.day < range.from || tx.day > range.to)) return false;
  const category = kind === "condition" ? frame.condition_category : frame.category;
  if (category && tx.category !== category) return false;
  return Boolean(description || rawAmount !== undefined || range || category);
}
export function searchVslimTransactions(h: Household, frame: ExpenseFrame) {
  const normalizedFrame = { ...frame } as ExpenseFrame;
  for (const key of ["description", "condition_description"] as const) {
    if (normalizedFrame[key] && /^(chi tieu|tong chi|khoan chi|cac khoan chi|giao dich|tat ca)$/i.test(folded(String(normalizedFrame[key])))) normalizedFrame[key] = undefined;
  }
  return h.entries.filter(e => !e.scheduled && frameMatches(h, e, normalizedFrame)).map(e => transactionSummary(h, e));
}
export function statisticsVslimTransactions(h: Household, frame: ExpenseFrame) {
  const rawDate = getFrameDate(frame, "base") || frame.condition_date || frame.target_date;
  const range = rawDate ? resolveCalendarRange(h, rawDate) : undefined;
  if (!range) return undefined;
  let categoryConstraint = String(frame.condition_category || frame.category || frame.condition_description || frame.description || "").trim();
  if (/^(chi tieu|tong chi|khoan chi|cac khoan chi|giao dich|tat ca)$/i.test(folded(categoryConstraint))) categoryConstraint = "";
  const categoryName = categoryConstraint ? [...knownCategories].find(category => folded(category).includes(folded(categoryConstraint)) || folded(categoryConstraint).includes(folded(category))) : undefined;
  const categories: Record<string, { total: number; count: number }> = {};
  for (const entry of h.entries.filter(e => isExpense(e) && !e.scheduled && e.day >= range.from && e.day <= range.to && (!categoryConstraint || (categoryName ? e.category === categoryName : folded(e.category).includes(folded(categoryConstraint)) || folded(String(e.description || "")).includes(folded(categoryConstraint)))))) {
    const bucket = categories[entry.category] ||= { total: 0, count: 0 };
    bucket.total += entry.amount;
    bucket.count++;
  }
  const dateFor = (offset: number) => new Date(new Date((h.calendarStart || "2026-12-03") + "T00:00:00.000Z").getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  return { from: range.from, to: range.to, fromDate: dateFor(range.from), toDate: dateFor(range.to), periodLabel: `${dateFor(range.from)} – ${dateFor(range.to)}`, categoryConstraint: categoryConstraint || null, categories, total: Object.values(categories).reduce((n, x) => n + x.total, 0) };
}
export function confirmVslimDelete(h: Session, transactionId: string): Transaction {
  const pending = h.pendingVslimAction;
  if (!pending || pending.kind !== "delete" || !pending.selectedId || pending.selectedId !== transactionId || !pending.candidateIds.includes(transactionId)) throw new Error("A specific delete confirmation is required");
  const index = h.entries.findIndex(entry => entry.id === transactionId && !entry.scheduled);
  if (index < 0) throw new Error("Transaction not found");
  const [transaction] = h.entries.splice(index, 1);
  detachTransactionSideEffects(h, transaction);
  removeTransactionBalanceEffect(h, transaction);
  h.pendingVslimAction = undefined;
  if (h.plan && h.plan.status === "planned") h.adaptation = adaptPlan(h) || undefined;
  return transaction;
}
const knownCategories = new Set([...researchDataset.historicalTransactions.map(row => row.category), "Chi tiêu", "Khác"]);
function folded(text: string): string {
  return text.toLocaleLowerCase("vi-VN").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
}
export function inferCategory(description: string): string {
  const text = folded(description);
  if (/(ca phe|cafe|cold brew|bac xiu|tra trai cay|tra sua|nuoc uong)/.test(text)) return "Cà phê & đồ uống";
  if (/(dat|giao|ship|grabfood|shopeefood).{0,25}(com|bun|pho|do an|mon)|giao tan noi/.test(text)) return "Đặt đồ ăn";
  if (/(tien tro|tien phong|nha o|thue phong|tien thue nha)/.test(text)) return "Nhà ở";
  if (/(dien nuoc|wifi|tien dien|tien nuoc|hoa don|data dien thoai)/.test(text)) return "Hóa đơn";
  if (/(goi nghe nhac|subscription|netflix|spotify|goi data)/.test(text)) return "Đăng ký dịch vụ";
  if (/(di cho|thuc pham|rau cu|thit ca)/.test(text)) return "Thực phẩm";
  if (/(do xe|gui xe|do xang|xe cong nghe|grab|be bike|taxi|bao duong xe)/.test(text)) return "Di chuyển";
  if (/(thuoc|kham benh|suc khoe|khau trang)/.test(text)) return "Sức khỏe";
  if (/(qua tang|mua qua|sinh nhat)/.test(text)) return "Quà tặng";
  if (/(mua sam|online|phu kien|tai nghe|giay|binh nuoc|tat chay bo)/.test(text)) return "Mua sắm online";
  if (/(bun|pho|com|mi quang|banh|xoi|an trua|an toi|an sang)/.test(text)) return "Ăn uống";
  if (/(phu gia dinh|gui tien cho gia dinh|ho tro gia dinh)/.test(text)) return "Gia đình";
  if (/(xang|do xang|gui xe|xe cong nghe|taxi|grab|xe om|di chuyen)/.test(text)) return "Di chuyển";
  return "Chi tiêu";
}
function clarificationQuestion(frame: ExpenseFrame): string {
  if (frame.intent === "add_expense") return frame.description ? "Bạn đã chi bao nhiêu cho khoản này?" : "Bạn muốn ghi khoản chi nào, mô tả giúp mình nhé?";
  if (frame.intent === "update_expense") return "Bạn muốn tìm giao dịch nào và muốn đổi thành thông tin gì? Ví dụ: sửa khoản cà phê hôm qua thành 40 nghìn.";
  if (frame.intent === "delete_expense") return "Bạn muốn xóa giao dịch nào? Cho mình biết mô tả, số tiền hoặc ngày nhé.";
  if (frame.intent === "search_expense") return "Bạn muốn tìm giao dịch theo mô tả, danh mục hay khoảng ngày nào?";
  if (frame.intent === "stat_expense") return "Bạn muốn xem thống kê trong khoảng thời gian nào? Ví dụ: tháng này hoặc hai tuần gần đây.";
  return "Bạn nói rõ hơn giao dịch cần xử lý giúp mình nhé?";
}
export function expenseClassification(description: string, category: string): "variable" | "fixed" | "one_off" {
  const text = folded(description);
  if (["Nhà ở", "Hóa đơn", "Đăng ký dịch vụ", "Gia đình"].includes(category)) return "fixed";
  if (["Quà tặng", "Mua sắm online", "Sức khỏe", "Gặp gỡ & giải trí"].includes(category) || /(mua doi|mua tai nghe|mua qua|ve xem phim|bao duong|sua xe)/.test(text)) return "one_off";
  return ["Ăn uống", "Cà phê & đồ uống", "Đặt đồ ăn", "Thực phẩm", "Di chuyển", "Chăm sóc cá nhân"].includes(category) ? "variable" : "one_off";
}
function entryCategory(frame: ExpenseFrame, description: string): string {
  return typeof frame.category === "string" && knownCategories.has(frame.category) ? frame.category : inferCategory(description);
}
function prepareAddFrames(h: Household, frames: ExpenseFrame[]): { entries?: Transaction[]; error?: string } {
  const prepared: Transaction[] = [];
  for (const frame of frames) {
    if (!isFrameEnough(frame)) return { error: "Thiếu mô tả hoặc số tiền. Không có giao dịch nào được thêm." };
    const amount = amountFromFrame(frame, "price");
    const description = String(frame.description || "").trim();
    if (!amount || description.length < 2 || description.length > 160) return { error: "VSLIM trả về thông tin giao dịch không hợp lệ. Không có thay đổi nào được ghi." };
    const rawDate = getFrameDate(frame, "target");
    const day = rawDate ? resolveCalendarDay(h, rawDate) : h.clock;
    if (day === undefined) return { error: "Không xác định được ngày theo lịch mô phỏng. Không có giao dịch nào được ghi." };
    if (day > h.clock || day < h.clock - 90) return { error: "Ngày giao dịch nằm ngoài lịch ghi nhận hỗ trợ. Không có thay đổi nào được ghi." };
    const category = entryCategory(frame, description);
    prepared.push({ id: randomBytes(8).toString("hex"), day, amount, category, description, kind: "expense", spendClass: expenseClassification(description, category), reflectedInOpeningBalance: false, balanceEffect: -amount });
  }
  return { entries: prepared };
}
function transactionSummary(h: Household, tx: Transaction) {
  const day = new Date(new Date((h.calendarStart || "2026-12-03") + "T00:00:00.000Z").getTime() + tx.day * 86_400_000).toISOString().slice(0, 10);
  return { id: tx.id, description: tx.description, amount: tx.amount, category: tx.category, day, date: tx.date || day, time: tx.time, kind: tx.kind || "expense", spendClass: tx.spendClass || "variable", essential: tx.essential, channel: tx.channel, goalId: tx.goalId };
}
function autoGoalMatch(h: Household, transaction: Transaction): string | undefined {
  const goal = h.plan;
  if (!goal || goal.status !== "planned" || transaction.amount !== goal.purchase.amount) return undefined;
  const fold = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/[^a-z0-9 ]/g, " ").trim();
  const description = fold(String(transaction.description || ""));
  const goalDescription = fold(goal.purchase.description);
  const tokens = goalDescription.split(/\s+/).filter(word => word.length >= 3);
  if (!tokens.length || !tokens.some(word => description.includes(word))) return undefined;
  return goal.id;
}
function intentTypes(frames: ExpenseFrame[]): Set<string> { return new Set(frames.map(f => f.intent)); }
function persistMutation(h: Session, previous: number, res: express.Response, payload: Record<string, unknown>) {
  h.revision++;
  return put(h, previous).then(ok => ok ? res.json({ ...payload, dashboard: view(h) }) : res.sendStatus(409));
}

export function vslimAssistantResult(payload: any, status: number) {
  const records = payload.addedEntries || (payload.added ? [payload.added] : []);
  let text = typeof payload.message === "string" ? payload.message : "Mình chưa thể xử lý yêu cầu này; sổ giao dịch vẫn an toàn nhé.";
  let card: any = { type: "status", status: status >= 400 ? "error" : "info", title: "Kết quả xử lý", message: text };
  let cards: any[] | undefined;
  if (Array.isArray(payload.operations)) {
    cards = payload.operations.map((op: any) => {
      if (op.intent === "add_expense") return { type: "add", records: op.records || [], total: (op.records || []).reduce((n: number, tx: any) => n + Number(tx.amount || 0), 0) };
      if (op.intent === "search_expense") return { type: "search", count: (op.records || []).length, records: op.records || [] };
      const stats = op.statistics || {};
      return { type: "statistics", ...stats, count: Object.values(stats.categories || {}).reduce((n: number, v: any) => n + Number(v.count || 0), 0) };
    });
    const summaries = payload.operations.map((op: any) => {
      if (op.intent === "add_expense") {
        const rows = Array.isArray(op.records) ? op.records : [];
        const total = rows.reduce((n: number, tx: any) => n + Number(tx.amount || 0), 0);
        return `đã ghi ${rows.length} khoản, tổng ${total.toLocaleString("vi-VN")}đ`;
      }
      if (op.intent === "search_expense") return `tìm thấy ${(op.records || []).length} giao dịch phù hợp`;
      const stats = op.statistics || {};
      const count = Object.values(stats.categories || {}).reduce((n: number, v: any) => n + Number((v as any).count || 0), 0);
      return `tổng chi ${stats.periodLabel || "trong kỳ đã chọn"} là ${Number(stats.total || 0).toLocaleString("vi-VN")}đ qua ${count} giao dịch`;
    });
    text = `Mình đã xử lý từng phần: ${summaries.join("; ")}.`;
    card = { type: "multi-intent", operations: cards, partial: false };
  } else if (payload.redirect) {
    text = "Đây là một tình huống giả định nên mình không ghi giao dịch. Bạn có thể chuyển sang AI Copilot để mô phỏng nhé.";
    card = { type: "redirect", message: text };
  } else if (payload.missing) {
    text = payload.message || "Mình cần thêm một thông tin để tiếp tục.";
    card = { type: "clarification", missing: payload.missing, message: text };
  } else if (records.length) {
    const total = records.reduce((sum: number, e: any) => sum + Number(e.amount || 0), 0);
    text = `Mình đã ghi lại ${records.length} khoản chi, tổng cộng ${total.toLocaleString("vi-VN")}đ nhé.`;
    card = { type: "add", records: records.map((e: Transaction) => transactionSummary({ calendarStart: "2026-12-03" } as Household, e)), total };
    if (payload.updated) cards = [card, { type: "update", before: payload.before || {}, after: payload.updated }];
  } else if (payload.deleteConfirmation) {
    const tx = payload.deleteConfirmation;
    text = `Mình tìm thấy “${tx.description}” · ${Number(tx.amount).toLocaleString("vi-VN")}đ. Bạn xác nhận xóa giao dịch này chứ?`;
    card = { type: "delete-confirmation", transaction: tx };
  } else if (payload.deleted) {
    text = `Mình đã xóa “${payload.deleted.description}” · ${Number(payload.deleted.amount).toLocaleString("vi-VN")}đ theo xác nhận của bạn.`;
    card = { type: "delete", transaction: payload.deleted };
  } else if (payload.updated) {
    const before = payload.before || {};
    text = `Mình đã cập nhật giao dịch “${payload.updated.description}”.`;
    card = { type: "update", before, after: payload.updated };
  } else if (payload.found) {
    text = `Mình tìm được ${payload.found.length} giao dịch phù hợp.`;
    card = { type: "search", count: payload.found.length, records: payload.found };
  } else if (payload.statistics) {
    const stats = payload.statistics;
    const count = Object.values(stats.categories || {}).reduce((n: number, v: any) => n + Number(v.count || 0), 0);
    text = `Đây là tổng kết chi tiêu ${stats.periodLabel || "trong khoảng thời gian bạn chọn"}: ${Number(stats.total || 0).toLocaleString("vi-VN")}đ qua ${count} giao dịch.`;
    card = { type: "statistics", ...stats, count };
  } else if (payload.candidates) {
    text = payload.message || "Mình thấy vài giao dịch có thể khớp. Bạn chọn đúng giao dịch để tiếp tục nhé.";
    card = { type: "ambiguity", intent: payload.intent, candidates: payload.candidates, canChoose: true };
  } else if (payload.error || status >= 400) {
    text = payload.error === "VSLIM inference failed" ? "Mình chưa kết nối được VSLIM nên chưa thể phân tích lệnh. Sổ chưa thay đổi; bạn có thể thử lại hoặc nhập tay." : (payload.message || payload.error || text);
    card = { type: "error", message: text, manualEntryAvailable: payload.manualEntryAvailable === true };
  }
  return { text, card, cards: cards || [card] };
}

copilot.post("/obligations/:id/pay", async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision || req.body?.confirmed !== true) return res.status(409).json({ error: "Confirm the bill payment with the current session revision." });
  const previous = h.revision;
  let transaction: Transaction;
  try { transaction = payObligation(h, req.params.id); }
  catch (error) { return res.status(409).json({ error: error instanceof Error ? error.message : "Unable to pay obligation" }); }
  return persistMutation(h, previous, res, { paid: transaction });
});
copilot.post("/goals/:id/status", async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  if (!h.plan || h.plan.id !== req.params.id) return res.sendStatus(404);
  const previous = h.revision;
  try { transitionGoal(h, req.body?.status); }
  catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "Invalid goal transition" }); }
  h.adaptation = undefined;
  return persistMutation(h, previous, res, { goal: h.plan });
});
copilot.post("/goals/:id/reschedule", async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  if (!h.plan || h.plan.id !== req.params.id) return res.sendStatus(404);
  const previous = h.revision;
  try { rescheduleGoal(h, req.body?.day); }
  catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "Invalid reschedule" }); }
  h.adaptation = adaptPlan(h) || undefined;
  return persistMutation(h, previous, res, { goal: h.plan });
});

copilot.post(["/transactions/record", "/transactions/assistant"], async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  const utterance = req.body?.utterance;
  if (typeof utterance !== "string" || !utterance.trim() || utterance.length > 500) return res.sendStatus(400);

  const assistantMode = req.path.endsWith("/assistant");
  let elapsedVslimMs = 0;
  if (assistantMode) {
    const rawJson = res.json.bind(res);
    (res as any).json = (payload: any) => {
      const stateRevision = h.revision;
      const expected = stateRevision;
      const outcome = vslimAssistantResult(payload, res.statusCode);
      h.vslimConversation ||= [];
      h.vslimConversation.push(
        { role: "user", text: utterance.trim() },
        { role: "assistant", text: outcome.text, cards: outcome.cards, technical: { prediction: payload?.prediction, inferenceMs: payload?.inferenceMs ?? elapsedVslimMs } },
      );
      h.vslimConversation = h.vslimConversation.slice(-40);
      h.revision++;
      void put(h, expected).then(ok => {
        if (!ok) { res.status(409); return rawJson({ error: "Session revision changed; reload before continuing." }); }
        return rawJson({ ...payload, assistantText: outcome.text, assistantCard: outcome.card, inferenceMs: payload?.inferenceMs ?? elapsedVslimMs, revision: h.revision, dashboard: view(h) });
      }).catch(() => { res.status(500); return rawJson({ error: "Could not persist VSLIM conversation." }); });
      return res;
    };
  }
  if (hypotheticalTransaction(utterance)) return res.status(422).json({ redirect: "copilot", message: "Đây là tình huống giả định, chưa ghi vào sổ. Hãy hỏi AI Copilot để mô phỏng, không có giao dịch nào được tạo." });

  let prediction: any;
  const inferenceStarted = performance.now();
  try {
    const response = await fetch(process.env.VSLIM_PARSE_URL || "https://dazkha-phobert-multi-intent-classifier.hf.space/parse", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ utterance }), signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error(`VSLIM HTTP ${response.status}`);
    prediction = await response.json();
  } catch (error) {
    elapsedVslimMs = Math.round(performance.now() - inferenceStarted);
    return res.status(502).json({ error: "VSLIM inference failed", detail: error instanceof Error ? error.message : "Endpoint unavailable", manualEntryAvailable: true, inferenceMs: Math.round(performance.now() - inferenceStarted) });
  }
  const inferenceMs = Math.round(performance.now() - inferenceStarted);
  elapsedVslimMs = inferenceMs;
  const validIntents = new Set(["add_expense", "update_expense", "delete_expense", "search_expense", "stat_expense"]);
  const parsed = {
    intents: Array.isArray(prediction.intents) ? prediction.intents.filter((x: unknown) => typeof x === "string" && validIntents.has(x)) : [],
    entities: Array.isArray(prediction.entities) ? prediction.entities.filter((e: any) => e && validIntents.has(e.intent) && typeof e.key === "string" && typeof e.text === "string") : [],
    confidence: prediction.confidence,
  };
  if (!parsed.intents.length && !h.pendingTransaction && !h.pendingVslimClarification) return res.status(422).json({ prediction, inferenceMs, message: "VSLIM không nhận diện được lệnh giao dịch. Không có thay đổi nào được ghi." });

  const grouped = groupVslimFrames(parsed);
  let frames = grouped.doableFrames as ExpenseFrame[];
  const incomplete = grouped.incompleteFrames as ExpenseFrame[];
  if (h.pendingTransaction) {
    const pending = { intent: "add_expense", ...h.pendingTransaction } as ExpenseFrame;
    for (const entity of parsed.entities.filter((e: any) => e.intent === "add_expense")) {
      const key = String(entity.key).replace(/^(target_|condition_)/, "");
      const normalized = key === "amount" ? "price" : key;
      if (!(normalized in pending)) pending[normalized] = entity.text;
    }
    if (!pending.price && parseVietnameseMoney(utterance)?.priceValue) pending.price = utterance;
    else if (!pending.description && !parseVietnameseMoney(utterance)?.priceValue && utterance.length < 100) pending.description = utterance;
    if (!isFrameEnough(pending)) {
      const previous = h.revision;
      h.pendingTransaction = pending;
      h.revision++;
      if (!await put(h, previous)) return res.sendStatus(409);
      return res.json({ prediction, missing: pending.description ? "amount" : "description", message: pending.description ? "Bạn đã chi bao nhiêu?" : "Bạn muốn ghi khoản chi nào?", added: false, dashboard: view(h) });
    }
    h.pendingTransaction = undefined;
    frames = [pending];
  } else if (h.pendingVslimClarification) {
    const pending = mergeVslimClarification(h.pendingVslimClarification, [...frames, ...incomplete], utterance);
    frames = [pending];
    if (isFrameEnough(pending)) {
      h.pendingVslimClarification = undefined;
      incomplete.splice(0, incomplete.length);
    } else {
      h.pendingVslimClarification = pending;
      incomplete.splice(0, incomplete.length, pending);
      return res.json({ prediction, inferenceMs, missing: true, message: clarificationQuestion(pending) });
    }
  } else if (incomplete.length) {
    const incompleteAdds = incomplete.filter(f => f.intent === "add_expense");
    const hasDestructiveOrUpdate = parsed.intents.some((intent: string) => intent === "update_expense" || intent === "delete_expense");
    if (incompleteAdds.length === 1 && frames.every(frame => frame.intent === "stat_expense") && !hasDestructiveOrUpdate) {
      const pending = { ...incompleteAdds[0] };
      const previous = h.revision;
      h.pendingTransaction = pending;
      h.revision++;
      if (!await put(h, previous)) return res.sendStatus(409);
      return res.json({ prediction, missing: pending.description ? "amount" : "description", message: pending.description ? "Bạn đã chi bao nhiêu?" : "Bạn muốn ghi khoản chi nào?", added: false, dashboard: view(h) });
    }
    if (incomplete.length === 1 && frames.length === 0) {
      const pending = { ...incomplete[0] };
      h.pendingVslimClarification = pending;
      return res.json({ prediction, inferenceMs, missing: true, message: clarificationQuestion(pending) });
    }
    return res.status(422).json({ prediction, message: "Lệnh có nhiều phần chưa đủ thông tin. Hãy ghi từng giao dịch rõ ràng hơn; chưa có thay đổi nào được thực hiện." });
  }
  if (!frames.length) return res.status(422).json({ prediction, message: "VSLIM cần thêm thông tin để xử lý lệnh. Không có thay đổi nào được ghi." });
  const types = intentTypes(frames);
  if (types.size > 1) {
    const addFrames = frames.filter(frame => frame.intent === "add_expense");
    const updateFrames = frames.filter(frame => frame.intent === "update_expense");
    const readFrames = frames.filter(frame => frame.intent === "search_expense" || frame.intent === "stat_expense");
    if (types.size > 1 && !updateFrames.length && !frames.some(frame => frame.intent === "delete_expense") && addFrames.length + readFrames.length === frames.length) {
      const preparedResult = addFrames.length ? prepareAddFrames(h, addFrames) : { entries: [] as Transaction[] };
      if (!preparedResult.entries) return res.status(422).json({ prediction, inferenceMs, message: preparedResult.error });
      for (const frame of readFrames) {
        if (frame.intent === "search_expense" && (!isFrameEnough(frame) || frameRange(h, frame, "base") === null)) return res.status(422).json({ prediction, inferenceMs, message: "Tìm kiếm chưa đủ điều kiện; chưa có phần nào được ghi." });
        if (frame.intent === "stat_expense" && !(getFrameDate(frame, "base") || frame.condition_date || frame.target_date)) {
          h.pendingVslimClarification = frame;
          return res.json({ prediction, inferenceMs, missing: true, message: clarificationQuestion(frame) });
        }
        if (frame.intent === "stat_expense" && !statisticsVslimTransactions(h, frame)) return res.status(422).json({ prediction, inferenceMs, message: "Không xác định được khoảng ngày; chưa có thay đổi nào được ghi." });
      }
      const previous = h.revision;
      const goalId = req.body?.goalId || (preparedResult.entries.length === 1 ? autoGoalMatch(h, preparedResult.entries[0]) : undefined);
      if (goalId && preparedResult.entries.length !== 1) return res.status(422).json({ prediction, inferenceMs, message: "Chỉ có thể liên kết một giao dịch với mục tiêu." });
      if (goalId) {
        try { attachTransactionToGoal(h, preparedResult.entries[0], String(goalId)); }
        catch (error) { return res.status(422).json({ prediction, inferenceMs, error: error instanceof Error ? error.message : "Cannot link to goal" }); }
      } else h.entries.push(...preparedResult.entries);
      const operations: any[] = [];
      if (addFrames.length) operations.push({ intent: "add_expense", records: preparedResult.entries.map(tx => transactionSummary(h, tx)) });
      for (const frame of readFrames) {
        if (frame.intent === "search_expense") operations.push({ intent: frame.intent, records: searchVslimTransactions(h, frame) });
        else operations.push({ intent: frame.intent, statistics: statisticsVslimTransactions(h, frame) });
      }
      if (h.plan && h.plan.status === "planned" && addFrames.length) h.adaptation = adaptPlan(h) || undefined;
      const output = { prediction, inferenceMs, operations, source: "VSLIM" };
      return addFrames.length ? persistMutation(h, previous, res, output) : res.json({ ...output, revision: h.revision });
    }
    if (addFrames.length && updateFrames.length === 1 && types.size === 2 && addFrames.length + updateFrames.length === frames.length) {
      const preparedResult = prepareAddFrames(h, addFrames);
      if (!preparedResult.entries) return res.status(422).json({ prediction, message: preparedResult.error });
      const update = updateFrames[0];
      if (!isFrameEnough(update) || frameRange(h, update, "condition") === null) return res.status(422).json({ prediction, message: "Lệnh cập nhật thiếu điều kiện rõ ràng. Không có thay đổi nào được thực hiện." });
      const matches = h.entries.filter(e => !e.scheduled && frameMatches(h, e, update, "condition"));
      if (matches.length !== 1) {
        if (matches.length > 1) h.pendingVslimAction = { kind: "update", candidateIds: matches.map(e => e.id), frame: update };
        return res.json({ prediction, inferenceMs, intent: "update_expense", updated: false, requiresChoice: matches.length > 1, candidates: matches.map(e => transactionSummary(h, e)), message: matches.length ? "Tìm thấy nhiều giao dịch để cập nhật. Chọn đúng giao dịch; mình chưa thay đổi gì." : "Không tìm thấy giao dịch cần cập nhật. Sổ vẫn giữ nguyên.", revision: h.revision });
      }
      const transaction = matches[0];
      if (transaction.obligationId) return res.status(422).json({ prediction, message: "Khoản thanh toán hóa đơn không thể đổi bằng lệnh giao dịch." });
      const nextAmount = update.target_price !== undefined ? amountFromFrame(update, "target_price") : undefined;
      const nextDescription = getFrameDescription(update, "target");
      const rawDate = getFrameDate(update, "target");
      const nextDay = rawDate ? resolveCalendarDay(h, rawDate) : undefined;
      if (update.target_price !== undefined && !nextAmount) return res.status(422).json({ prediction, message: "Số tiền cập nhật không hợp lệ." });
      if (rawDate && (nextDay === undefined || nextDay > h.clock || nextDay < h.clock - 90)) return res.status(422).json({ prediction, message: "Ngày cập nhật nằm ngoài lịch giao dịch hỗ trợ." });
      if (transaction.goalId && nextAmount !== undefined && h.plan?.purchase.amount !== nextAmount) return res.status(422).json({ prediction, message: "Giao dịch liên kết mục tiêu không thể đổi số tiền bằng lệnh ghép." });
      const goalId = req.body?.goalId || (preparedResult.entries.length === 1 ? autoGoalMatch(h, preparedResult.entries[0]) : undefined);
      if (goalId && preparedResult.entries.length !== 1) return res.status(422).json({ prediction, message: "Chỉ có thể liên kết một giao dịch với mục tiêu." });
      const previous = h.revision;
      if (goalId) {
        try { attachTransactionToGoal(h, preparedResult.entries[0], String(goalId)); }
        catch (error) { return res.status(422).json({ prediction, error: error instanceof Error ? error.message : "Cannot link to goal" }); }
      }
      const changes: Partial<Pick<Transaction, "amount" | "description" | "category" | "day">> = {};
      if (nextAmount !== undefined) changes.amount = nextAmount;
      if (nextDescription) changes.description = nextDescription.slice(0, 160);
      if (nextDay !== undefined) changes.day = nextDay;
      if (update.category && knownCategories.has(update.category)) changes.category = String(update.category).slice(0, 50);
      if (changes.description && !changes.category) changes.category = inferCategory(changes.description);
      const before = transactionSummary(h, transaction);
      updateTransaction(h, transaction, changes);
      if (!goalId) h.entries.push(...preparedResult.entries);
      if (h.plan && h.plan.status === "planned") h.adaptation = adaptPlan(h) || undefined;
      return persistMutation(h, previous, res, { prediction, inferenceMs, addedEntries: preparedResult.entries, updated: transactionSummary(h, transaction), before, source: "VSLIM" });
    }
      return res.status(422).json({ prediction, inferenceMs, message: "Lệnh ghép này chưa thể được xử lý nguyên tử. Hãy tách thành các thao tác riêng; chưa có thay đổi nào được thực hiện." });
  }
  const intent = frames[0].intent;
  if (frames.some(frame => frame.intent !== intent)) return res.status(422).json({ prediction, message: "Các khung giao dịch không đồng nhất. Không có thay đổi nào được thực hiện." });

  if (intent === "add_expense") {
    const prepared: Transaction[] = [];
    for (const frame of frames) {
      if (!isFrameEnough(frame)) return res.status(422).json({ prediction, message: "Thiếu mô tả hoặc số tiền. Không có giao dịch nào được thêm." });
      const amount = amountFromFrame(frame, "price");
      const description = String(frame.description || "").trim();
      if (!amount || description.length < 2 || description.length > 160) return res.status(422).json({ prediction, message: "VSLIM trả về thông tin giao dịch không hợp lệ. Không có thay đổi nào được ghi." });
      const rawDate = getFrameDate(frame, "target");
      const day = rawDate ? resolveCalendarDay(h, rawDate) : h.clock;
      if (day === undefined) return res.status(422).json({ prediction, message: "Không xác định được ngày theo lịch mô phỏng. Không có giao dịch nào được ghi." });
      if (day > h.clock || day < h.clock - 90) return res.status(422).json({ prediction, message: "Ngày giao dịch nằm ngoài lịch ghi nhận hỗ trợ. Không có thay đổi nào được ghi." });
      const category = entryCategory(frame, description);
      prepared.push({ id: randomBytes(8).toString("hex"), day, amount, category, description, kind: "expense", spendClass: expenseClassification(description, category), reflectedInOpeningBalance: false, balanceEffect: -amount });
    }
    const goalId = req.body?.goalId || (prepared.length === 1 ? autoGoalMatch(h, prepared[0]) : undefined);
    if (goalId && prepared.length !== 1) return res.status(422).json({ prediction, message: "Chỉ có thể gắn một giao dịch vào mục tiêu tại một thời điểm." });
    const previous = h.revision;
    if (goalId) {
      try { attachTransactionToGoal(h, prepared[0], String(goalId)); }
      catch (error) { return res.status(422).json({ prediction, error: error instanceof Error ? error.message : "Cannot link to goal" }); }
    } else h.entries.push(...prepared);
    if (h.plan && h.plan.status === "planned") h.adaptation = adaptPlan(h) || undefined;
    return persistMutation(h, previous, res, { prediction, added: prepared.length === 1 ? prepared[0] : undefined, addedEntries: prepared, source: "VSLIM" });
  }

  if (frames.length !== 1) return res.status(422).json({ prediction, message: "Chỉ có thể xử lý một câu lệnh tìm, cập nhật hoặc xóa cho mỗi yêu cầu." });
  const frame = frames[0];
  if (intent === "search_expense") {
    if (!isFrameEnough(frame)) return res.status(422).json({ prediction, message: "Cần mô tả, số tiền hoặc ngày để tìm giao dịch." });
    if (frameRange(h, frame, "base") === null) return res.status(422).json({ prediction, message: "Không xác định được khoảng ngày. Không có thay đổi nào được thực hiện." });
    return res.json({ prediction, inferenceMs, found: searchVslimTransactions(h, frame), revision: h.revision });
  }
  if (intent === "stat_expense") {
    const requestedDate = getFrameDate(frame, "base") || frame.condition_date || frame.target_date;
    if (!requestedDate) {
      h.pendingVslimClarification = { ...frame };
      return res.json({ prediction, inferenceMs, missing: true, message: clarificationQuestion(frame) });
    }
    const statistics = statisticsVslimTransactions(h, frame);
    if (!statistics) return res.status(422).json({ prediction, inferenceMs, message: "Không xác định được khoảng ngày theo lịch mô phỏng; sổ vẫn giữ nguyên." });
    return res.json({ prediction, inferenceMs, statistics, revision: h.revision });
  }
  if (intent === "delete_expense") {
    if (!isFrameEnough(frame)) return res.status(422).json({ prediction, message: "Cần mô tả, số tiền hoặc ngày cụ thể để xóa." });
    if (frameRange(h, frame, "base") === null) return res.status(422).json({ prediction, message: "Không xác định được khoảng ngày. Không có thay đổi nào được thực hiện." });
    const matches = h.entries.filter(e => !e.scheduled && frameMatches(h, e, frame));
      if (matches.length !== 1) {
        if (matches.length > 1) h.pendingVslimAction = { kind: "delete", candidateIds: matches.map(e => e.id), frame };
        return res.json({ prediction, inferenceMs, intent: "delete_expense", deleted: false, requiresChoice: matches.length > 1, candidates: matches.map(e => transactionSummary(h, e)), message: matches.length ? "Mình tìm thấy vài giao dịch phù hợp. Chọn một khoản cụ thể; chưa có gì bị xóa." : "Không tìm thấy giao dịch phù hợp; sổ vẫn giữ nguyên.", revision: h.revision });
      }
    const previous = h.revision;
    const transaction = matches[0];
      const summary = transactionSummary(h, transaction);
      h.pendingVslimAction = { kind: "delete", candidateIds: [transaction.id], frame, selectedId: transaction.id };
      return persistMutation(h, previous, res, { prediction, inferenceMs, deleteConfirmation: summary, revision: h.revision });
  }
  if (intent === "update_expense") {
    if (!isFrameEnough(frame)) return res.status(422).json({ prediction, message: "Cần điều kiện tìm giao dịch và giá trị cập nhật." });
    if (frameRange(h, frame, "condition") === null) return res.status(422).json({ prediction, message: "Không xác định được ngày giao dịch cần cập nhật." });
    const matches = h.entries.filter(e => !e.scheduled && frameMatches(h, e, frame, "condition"));
    if (matches.length !== 1) {
      if (matches.length > 1) h.pendingVslimAction = { kind: "update", candidateIds: matches.map(e => e.id), frame };
      return res.json({ prediction, inferenceMs, intent: "update_expense", updated: false, requiresChoice: matches.length > 1, candidates: matches.map(e => transactionSummary(h, e)), message: matches.length ? "Tìm thấy nhiều giao dịch phù hợp. Chọn một giao dịch để cập nhật." : "Không tìm thấy giao dịch phù hợp; sổ vẫn giữ nguyên.", revision: h.revision });
    }
    const transaction = matches[0];
    if (transaction.obligationId) return res.status(422).json({ prediction, message: "Khoản thanh toán hóa đơn được quản lý qua trạng thái hóa đơn." });
    const nextAmount = frame.target_price !== undefined ? amountFromFrame(frame, "target_price") : undefined;
    const nextDescription = getFrameDescription(frame, "target");
    const rawDate = getFrameDate(frame, "target");
    const nextDay = rawDate ? resolveCalendarDay(h, rawDate) : undefined;
    if (frame.target_price !== undefined && !nextAmount) return res.status(422).json({ prediction, message: "Số tiền cập nhật không hợp lệ." });
    if (rawDate && (nextDay === undefined || nextDay > h.clock || nextDay < h.clock - 90)) return res.status(422).json({ prediction, message: "Ngày cập nhật nằm ngoài lịch giao dịch hỗ trợ." });
    if (transaction.goalId && nextAmount !== undefined && h.plan?.purchase.amount !== nextAmount) return res.status(422).json({ prediction, message: "Giao dịch đã hoàn tất mục tiêu. Hãy xóa liên kết mục tiêu trước khi đổi số tiền." });
    const previous = h.revision;
    const changes: Partial<Pick<Transaction, "amount" | "description" | "category" | "day">> = {};
    if (nextAmount !== undefined) changes.amount = nextAmount;
    if (nextDescription) changes.description = nextDescription.slice(0, 160);
    if (nextDay !== undefined) changes.day = nextDay;
    if (frame.category && knownCategories.has(frame.category)) changes.category = String(frame.category).slice(0, 50);
    if (changes.description && !changes.category) changes.category = inferCategory(changes.description);
    const before = transactionSummary(h, transaction);
    updateTransaction(h, transaction, changes);
    if (h.plan && h.plan.status === "planned") h.adaptation = adaptPlan(h) || undefined;
    return persistMutation(h, previous, res, { prediction, inferenceMs, before, updated: transactionSummary(h, transaction) });
  }
  return res.status(422).json({ prediction, message: "Lệnh này chưa được hỗ trợ trong sổ phiên FinAhead." });
});

copilot.post("/transactions/assistant/choose", async (req, res) => {
  const h: Session = res.locals.h;
  const pending = h.pendingVslimAction;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  const transactionId = String(req.body?.transactionId || "");
  if (!pending || !pending.candidateIds.includes(transactionId)) return res.status(409).json({ error: "Lựa chọn giao dịch đã hết hạn. Hãy gửi yêu cầu lại." });
  const transaction = h.entries.find(entry => entry.id === transactionId && !entry.scheduled);
  if (!transaction) return res.status(404).json({ error: "Không tìm thấy giao dịch trong sổ phiên." });
  const previous = h.revision;
  let text: string;
  let card: any;
  if (pending.kind === "delete") {
    pending.selectedId = transactionId;
    text = `Mình chọn được “${transaction.description}” · ${transaction.amount.toLocaleString("vi-VN")}đ. Bạn xác nhận xóa giao dịch này chứ?`;
    card = { type: "delete-confirmation", transaction: transactionSummary(h, transaction) };
  } else {
    const frame = pending.frame;
    const nextAmount = frame.target_price !== undefined ? amountFromFrame(frame, "target_price") : undefined;
    const nextDescription = getFrameDescription(frame, "target");
    const rawDate = getFrameDate(frame, "target");
    const nextDay = rawDate ? resolveCalendarDay(h, rawDate) : undefined;
    if (frame.target_price !== undefined && !nextAmount) return res.status(422).json({ error: "Số tiền cập nhật không hợp lệ." });
    if (rawDate && (nextDay === undefined || nextDay > h.clock || nextDay < h.clock - 90)) return res.status(422).json({ error: "Ngày cập nhật ngoài khoảng được hỗ trợ." });
    if (transaction.goalId && nextAmount !== undefined && h.plan?.purchase.amount !== nextAmount) return res.status(422).json({ error: "Số tiền mới không khớp mục tiêu đang liên kết." });
    const before = transactionSummary(h, transaction);
    const changes: Partial<Pick<Transaction, "amount" | "description" | "category" | "day">> = {};
    if (nextAmount !== undefined) changes.amount = nextAmount;
    if (nextDescription) changes.description = nextDescription.slice(0, 160);
    if (nextDay !== undefined) changes.day = nextDay;
    if (frame.category && knownCategories.has(frame.category)) changes.category = frame.category;
    if (changes.description && !changes.category) changes.category = inferCategory(changes.description);
    updateTransaction(h, transaction, changes);
    text = `Mình đã cập nhật giao dịch “${transaction.description}” theo lựa chọn của bạn.`;
    card = { type: "update", before, after: transactionSummary(h, transaction) };
    if (h.plan && h.plan.status === "planned") h.adaptation = adaptPlan(h) || undefined;
  }
  h.pendingVslimAction = undefined;
  h.vslimConversation ||= [];
  h.vslimConversation.push({ role: "user", text: `Chọn giao dịch ${transaction.description} · ${transaction.amount.toLocaleString("vi-VN")}đ.` }, { role: "assistant", text, cards: [card] });
  h.vslimConversation = h.vslimConversation.slice(-40);
  h.revision++;
  if (!await put(h, previous)) return res.sendStatus(409);
  return res.json({ assistantText: text, assistantCard: card, dashboard: view(h), revision: h.revision });
});

copilot.post("/transactions/assistant/confirm-delete", async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  const pending = h.pendingVslimAction;
  const transactionId = String(req.body?.transactionId || pending?.selectedId || "");
  if (req.body?.confirmed !== true || !pending || pending.kind !== "delete" || !transactionId || !pending.candidateIds.includes(transactionId) || (pending.selectedId && pending.selectedId !== transactionId)) return res.status(409).json({ error: "Cần chọn đúng giao dịch và xác nhận xóa rõ ràng." });
  const index = h.entries.findIndex(entry => entry.id === transactionId && !entry.scheduled);
  if (index < 0) return res.status(404).json({ error: "Giao dịch không còn trong sổ phiên." });
  const previous = h.revision;
  let transaction: Transaction;
  try { transaction = confirmVslimDelete(h, transactionId); }
  catch (error) { return res.status(409).json({ error: error instanceof Error ? error.message : "Delete confirmation failed" }); }
  const summary = transactionSummary(h, transaction);
  const text = `Mình đã xóa “${transaction.description}” · ${transaction.amount.toLocaleString("vi-VN")}đ theo xác nhận của bạn.`;
  const card = { type: "delete", transaction: summary };
  h.vslimConversation ||= [];
  h.vslimConversation.push({ role: "user", text: "Xác nhận xóa giao dịch đã chọn." }, { role: "assistant", text, cards: [card] });
  h.vslimConversation = h.vslimConversation.slice(-40);
  h.revision++;
  if (!await put(h, previous)) return res.sendStatus(409);
  return res.json({ deleted: summary, assistantText: text, assistantCard: card, dashboard: view(h), revision: h.revision });
});

copilot.post("/transactions/manual", async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  const { amount, description, category, goalId } = req.body;
  if (!validateAmount(amount) || typeof description !== "string" || description.trim().length < 2 || description.length > 160) return res.sendStatus(400);
  const previous = h.revision;
  const safeCategory = typeof category === "string" && knownCategories.has(category) ? category : inferCategory(description.trim());
  const entry: Transaction = { id: randomBytes(8).toString("hex"), day: h.clock, amount, category: safeCategory, description: description.trim(), kind: "expense", spendClass: expenseClassification(description.trim(), safeCategory), reflectedInOpeningBalance: false, balanceEffect: -amount };
  const resolvedGoalId = goalId || autoGoalMatch(h, entry);
  if (resolvedGoalId) {
    try { attachTransactionToGoal(h, entry, String(resolvedGoalId)); }
    catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "Cannot link to goal" }); }
  } else h.entries.push(entry);
  if (h.plan && h.plan.status === "planned") h.adaptation = adaptPlan(h) || undefined;
  return persistMutation(h, previous, res, { added: entry, source: "manual alternative" });
});
copilot.get("/transactions", (_req, res) => {
  const h: Session = res.locals.h;
  res.json(h.entries.filter(e => !e.scheduled && e.day >= h.clock - 90).map(e => transactionSummary(h, e)));
});
copilot.get("/statistics", (_req, res) => {
  const h: Session = res.locals.h;
  const categories: Record<string, number> = {};
  for (const e of h.entries.filter(e => isExpense(e) && !e.scheduled && e.day >= h.clock - 30)) categories[e.category] = (categories[e.category] || 0) + e.amount;
  res.json({ days: 30, categories, total: Object.values(categories).reduce((a, b) => a + b, 0) });
});
copilot.put("/transactions/:id", async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  const e = h.entries.find(x => x.id === req.params.id && !x.scheduled);
  if (!e) return res.sendStatus(404);
  if (req.body.amount !== undefined && !validateAmount(req.body.amount)) return res.sendStatus(400);
  if (e.obligationId && req.body.amount !== undefined) return res.status(422).json({ error: "Paid obligation amount cannot be changed through transaction CRUD." });
  const linkedGoalId = req.body.goalId !== undefined ? req.body.goalId : e.goalId;
  if (linkedGoalId && (!h.plan || h.plan.id !== linkedGoalId || (req.body.amount !== undefined && req.body.amount !== h.plan.purchase.amount))) return res.status(422).json({ error: "A goal-linked expense must retain its confirmed purchase amount and goal." });
  const previous = h.revision;
  if (req.body.goalId !== undefined && req.body.goalId !== e.goalId) {
    if (e.goalId) detachTransactionSideEffects(h, e);
    if (req.body.goalId) {
      try { attachTransactionToGoal(h, e, String(req.body.goalId)); }
      catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "Cannot link to goal" }); }
    }
  }
  const changes: Partial<Pick<Transaction, "amount" | "description" | "category">> = {};
  if (req.body.amount !== undefined) changes.amount = req.body.amount;
  if (req.body.description !== undefined && typeof req.body.description === "string") changes.description = req.body.description.slice(0, 160);
  if (req.body.category !== undefined && typeof req.body.category === "string" && knownCategories.has(req.body.category)) changes.category = req.body.category.slice(0, 50);
  if (changes.description && !changes.category) changes.category = inferCategory(changes.description);
  updateTransaction(h, e, changes);
  h.revision++;
  if (h.plan && h.plan.status === "planned") h.adaptation = adaptPlan(h) || undefined;
  if (!await put(h, previous)) return res.sendStatus(409);
  res.json(view(h));
});
copilot.delete("/transactions/:id", async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  const index = h.entries.findIndex(x => x.id === req.params.id && !x.scheduled);
  if (index < 0) return res.sendStatus(404);
  const previous = h.revision;
  const [entry] = h.entries.splice(index, 1);
  detachTransactionSideEffects(h, entry);
  removeTransactionBalanceEffect(h, entry);
  h.revision++;
  if (h.plan && h.plan.status === "planned") h.adaptation = adaptPlan(h) || undefined;
  if (!await put(h, previous)) return res.sendStatus(409);
  res.json(view(h));
});
