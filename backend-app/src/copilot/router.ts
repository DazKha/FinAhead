import express from "express";
import { createHash, randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import { analyze, household, Household } from "./engine";

interface Session extends Household {
  _id: string;
  revision: number;
  expires: Date;
}
export const copilot = express.Router();
let client: MongoClient;
function storage() {
  client ??= new MongoClient(process.env.MONGODB_ENDPOINT!, {
    serverSelectionTimeoutMS: 5000,
  });
  return client.db("VSLIM").collection<Session>("CompetitionDemo2026");
}
const clients = new Map<string, number>();
const reset = setInterval(() => clients.clear(), 60000);
reset.unref();
copilot.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  const ip = req.ip || "unknown";
  const count = (clients.get(ip) || 0) + 1;
  clients.set(ip, count);
  if (count > 45) return res.sendStatus(429);
  next();
});
copilot.post("/session", async (_req, res) => {
  const token = randomBytes(32).toString("hex");
  const sessions = storage();
  await sessions.createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  await sessions.insertOne({
    ...household(),
    _id: hash(token),
    revision: 0,
    expires: new Date(Date.now() + 86400000),
  });
  res.json({ token });
});
function hash(s: string) {
  return createHash("sha256").update(s).digest("hex");
}
function view(h: Session) {
  return {
    ...analyze(h),
    revision: h.revision,
    balance:
      h.balance -
      h.entries.filter((e) => e.day === 0).reduce((n, e) => n + e.amount, 0),
    salary: h.salary,
    payday: h.payday,
    bills: h.bills,
  };
}
async function intent(message: string) {
  if (!process.env.DEEPSEEK_API_KEY) return "purchase";
  try {
    const r = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(7000),
      headers: {
        Authorization: "Bearer " + process.env.DEEPSEEK_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "deepseek-v4-flash",
        max_tokens: 16,
        thinking: { type: "disabled" },
        messages: [
          {
            role: "system",
            content:
              "Select exactly one financial tool name: purchase for hypothetical purchases, history for past spending, plan for budgeting, forecast for projected balances. Output only the name.",
          },
          { role: "user", content: message },
        ],
      }),
    });
    if (r.ok) return (await r.json()).choices[0].message.content.trim();
  } catch {
    /* Direct purchase parsing remains available during provider outages. */
  }
  return "purchase";
}
function amountFrom(text: string) {
  const matches = [
    ...text.matchAll(/(\d+(?:[.,]\d+)*)\s*(triệu|nghìn|ngàn|k|tr\b)?/giu),
  ];
  if (matches.length !== 1 || /[-−]/.test(text)) return null;
  const [, digits, unit] = matches[0];
  const scale = unit ? (/^(triệu|tr)$/i.test(unit) ? 1000000 : 1000) : 1;
  const n =
    scale > 1
      ? Number(digits.replace(",", ".")) * scale
      : /^\d{1,3}([.,]\d{3})+$/.test(digits)
        ? Number(digits.replace(/[.,]/g, ""))
        : Number(digits);
  return Number.isSafeInteger(n) && n > 0 && n <= 1e10 ? n : null;
}
copilot.use(async (req, res, next) => {
  const token = req.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) return res.sendStatus(401);
  const h = await storage().findOne({
    _id: hash(token),
    expires: { $gt: new Date() },
  });
  if (!h) return res.sendStatus(401);
  res.locals.h = h;
  next();
});
copilot.get("/dashboard", (_req, res) => res.json(view(res.locals.h)));
copilot.post("/ask", async (req, res) => {
  const h: Session = res.locals.h;
  const message = req.body?.message;
  if (typeof message !== "string" || !message.trim() || message.length > 600)
    return res.sendStatus(400);
  const tool = await intent(message);
  const f = analyze(h);
  if (tool === "history")
    return res.json({
      answer:
        "Chi tiêu 7 ngày gần nhất: " +
        f.recent +
        " ₫. 7 ngày trước đó: " +
        f.previous +
        " ₫.",
    });
  if (tool === "forecast")
    return res.json({
      answer: "Số dư thấp nhất dự kiến: " + f.minimum + " ₫.",
    });
  if (tool === "plan")
    return res.json({
      answer:
        "Hạn mức đề xuất: " + f.limit + " ₫. Chọn xem kế hoạch để xác nhận.",
    });
  const amount = amountFrom(message);
  if (amount === null)
    return res.json({
      answer:
        "Bạn muốn thử mua món đồ giá bao nhiêu? Nhập một số tiền, ví dụ 250.000 đồng.",
    });
  const after = analyze(h, amount);
  res.json({
    answer:
      "Nếu chi " +
      amount +
      " ₫ hôm nay, số dư thấp nhất sẽ là " +
      after.minimum +
      " ₫ (hiện dự kiến " +
      f.minimum +
      " ₫). " +
      (after.minimum < h.reserve
        ? "Thấp hơn mức dự phòng."
        : "Đủ mức dự phòng."),
  });
});
copilot.post("/:action", async (req, res) => {
  const h: Session = res.locals.h;
  if (req.body?.revision !== h.revision) return res.sendStatus(409);
  const f = analyze(h);
  if (
    req.params.action === "confirm" &&
    req.body.confirmed === true &&
    req.body.limit === f.limit &&
    !f.shortfall
  ) {
    h.plan = { limit: f.limit, start: h.entries.length };
  } else if (req.params.action === "profile" && !h.plan) {
    const { balance, reserve, payday, salary, billDay, billAmount } = req.body;
    const valid = (v: number, min: number, max: number) =>
      Number.isSafeInteger(v) && v >= min && v <= max;
    if (
      ![balance, reserve, billAmount].every((v) => valid(v, 0, 1e10)) ||
      !valid(salary, 1, 1e10) ||
      !valid(payday, 1, 60) ||
      !valid(billDay, 0, payday)
    )
      return res.sendStatus(400);
    const recorded = h.entries
      .filter((e) => e.day === 0)
      .reduce((n, e) => n + e.amount, 0);
    Object.assign(h, {
      balance: balance + recorded,
      reserve,
      payday,
      salary,
      bills: [{ day: billDay, amount: billAmount }],
    });
  } else if (
    req.params.action === "pay-bill" &&
    h.bills[0]?.amount > 0 &&
    h.entries.length < 1000
  ) {
    h.entries.push({
      day: 0,
      category: "Hóa đơn",
      scheduled: true,
      amount: h.bills[0].amount,
    });
    h.bills[0].amount = 0;
  } else if (
    req.params.action === "expense" &&
    Number.isSafeInteger(req.body.amount) &&
    req.body.amount > 0 &&
    req.body.amount <= 1e10 &&
    h.entries.length < 1000
  ) {
    h.entries.push({ day: 0, category: "Chi tiêu", amount: req.body.amount });
  } else return res.sendStatus(400);
  const previous = h.revision++;
  const result = await storage().replaceOne(
    { _id: h._id, revision: previous },
    h,
  );
  if (!result.modifiedCount) return res.sendStatus(409);
  res.json(view(h));
});
copilot.use((err, req, res, next) => {
  res.status(503).json({ error: "Dịch vụ tạm thời gián đoạn." });
});
