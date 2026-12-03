import {
  Household,
  analyzePeriod,
  analyzeSpending,
  financialContextSummary,
  forecastCashflow,
  proposePlan,
  resolveCalendarDay,
  resolveCalendarRange,
  simulateDecision,
  simulateSpendingReduction,
} from "./engine";

type ToolName =
  | "get_financial_context"
  | "analyze_spending"
  | "get_spending_period"
  | "forecast_cashflow"
  | "simulate_decision"
  | "simulate_spending_reduction"
  | "propose_plan"
  | "get_plan_status";

const definitions = [
  { type: "function", function: { name: "get_financial_context", description: "Read a compact summary of the user's isolated session finances.", parameters: { type: "object", properties: {}, additionalProperties: false } } },
  { type: "function", function: { name: "analyze_spending", description: "Compare the two latest rolling 14-day windows. Includes category evidence and directions, so use it for 'dạo này', coffee, category changes, or why money feels tight.", parameters: { type: "object", properties: {}, additionalProperties: false } } },
  { type: "function", function: { name: "get_spending_period", description: "Aggregate actual expense, income, savings transfer and category statistics for the exact calendar month or explicit date range asked by the user. Do not substitute a rolling 14-day period for a month.", parameters: { type: "object", properties: { period: { type: "string", enum: ["current_month", "previous_month", "explicit_range"] }, fromDate: { type: "string" }, toDate: { type: "string" } }, additionalProperties: false } } },
  { type: "function", function: { name: "forecast_cashflow", description: "Compute ordinary baseline and stress cash flow until next income, before optional purchase goals.", parameters: { type: "object", properties: {}, additionalProperties: false } } },
  { type: "function", function: { name: "simulate_decision", description: "Simulate a hypothetical purchase only. Never creates a transaction or makes a payment.", parameters: { type: "object", properties: { description: { type: "string" }, amount: { type: "integer" }, day: { type: "integer" } }, required: ["description", "amount"], additionalProperties: false } } },
  { type: "function", function: { name: "simulate_spending_reduction", description: "Simulate a stated daily reduction in total future variable spending. It does not prove a category-specific daily habit; explain this limitation.", parameters: { type: "object", properties: { amountPerDay: { type: "integer" } }, required: ["amountPerDay"], additionalProperties: false } } },
  { type: "function", function: { name: "propose_plan", description: "Propose a goal-specific baseline plan linked to a purchase scenario already simulated in this session.", parameters: { type: "object", properties: { scenarioId: { type: "string" } }, required: ["scenarioId"], additionalProperties: false } } },
  { type: "function", function: { name: "get_plan_status", description: "Read the current goal and its pending, not-yet-confirmed adaptation proposal.", parameters: { type: "object", properties: {}, additionalProperties: false } } },
] as any[];

function fold(text: string): string {
  return text.toLocaleLowerCase("vi-VN").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
}

export function amountFromMessage(text: string): number | undefined {
  const explicit = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(tỷ|ty|triệu|tr|nghìn|ngàn|k)\b/giu)];
  if (explicit.length === 1) {
    const value = Number(explicit[0][1].replace(",", "."));
    const unit = fold(explicit[0][2]);
    const amount = value * (unit === "ty" ? 1_000_000_000 : unit === "trieu" || unit === "tr" ? 1_000_000 : 1_000);
    return Number.isSafeInteger(amount) && amount > 0 ? amount : undefined;
  }
  if (explicit.length > 1) return undefined;
  const grouped = [...text.matchAll(/\b(\d{1,3}(?:[.,]\d{3})+)\b/g)];
  if (grouped.length === 1) {
    const amount = Number(grouped[0][1].replace(/[.,]/g, ""));
    return Number.isSafeInteger(amount) && amount > 0 ? amount : undefined;
  }
  return undefined;
}

export function inferPurchaseDay(message: string, h: Household): number | undefined {
  return resolveCalendarDay(h, message);
}
export function refersToPriorPurchasePlan(message: string): boolean {
  return /(kế hoạch|lên plan|lập plan|plan giúp|lên kế hoạch|có cách nào không)/i.test(message)
    && /(đó|đôi|món|khoản mua|vẫn muốn|vẫn mua|that|it)/i.test(message);
}

export function expectedToolForQuestion(message: string, h: Household): ToolName | undefined {
  const text = fold(message);
  if (/(giam|cat bot|tiet kiem them).*(moi ngay|hang ngay|mỗi ngày|per day)/.test(text) || /moi ngay.*giam/.test(text)) return "simulate_spending_reduction";
  if (/(thang nay|thang truoc|thang \d|tu ngay .+ den|tu ngay .+ toi).*(tieu|chi|khoan|tiet kiem|bao nhieu|nhieu nhat)/.test(text)
    || /(tiet kiem).*(thang nay|thang truoc)/.test(text)) return "get_spending_period";
  if (/(hai|2) tuan|14 ngay|ca phe|dau do|het tien nhanh|sao .* (tieu|het tien)|dạo này/.test(text)) return "analyze_spending";
  if (refersToPriorPurchasePlan(message)) return "propose_plan";
  if (/(mua|mua sam|doi giay|giay|tai nghe|laptop|dien thoai).*(co on|co du tien|nen mua|800|\d+k|\d+ nghin|\d+ trieu)/.test(text)
    || /(neu|gia su|co nen).*(mua|tieu).*(\d+k|\d+ nghin|\d+ trieu)/.test(text)) return "simulate_decision";
  if (/(du bao|den ngay luong|safe-to-spend|chi an toan|duoc phep chi)/.test(text)) return "forecast_cashflow";
  if (/(ke hoach|muc tieu|plan)/.test(text)) return "get_plan_status";
  if (/(so du|tai khoan con|con bao nhieu tien|quy du phong|ngay nhan luong|ky luong)/.test(text)) return "get_financial_context";
  return undefined;
}

function periodForMessage(h: Household, user: string, _args: Record<string, unknown>) {
  const text = fold(user);
  if (/thang nay|this month/.test(text)) {
    const range = resolveCalendarRange(h, "tháng này");
    return range ? { range, label: "current calendar month" } : undefined;
  }
  if (/thang truoc|last month/.test(text)) {
    const range = resolveCalendarRange(h, "tháng trước");
    return range ? { range, label: "previous calendar month" } : undefined;
  }
  const range = resolveCalendarRange(h, user);
  if (!range) return undefined;
  const label = /(hai|2) tuan|14 ngay/.test(text) ? "rolling 14-day period" : "explicit date range";
  return { range, label };
}

function compactForecast(h: Household) {
  const f = forecastCashflow(h);
  return {
    dailyBaseline: f.dailyBaseline,
    dailyStress: f.dailyStress,
    baselineMinimumBeforePayday: f.baseline.minimumBeforePayday,
    stressMinimumBeforePayday: f.stress.minimumBeforePayday,
    baselineSafeToSpend: f.baselineSafeToSpend,
    stressSafeToSpend: f.stressSafeToSpend,
    totalRemainingBudget: f.totalRemainingBudget,
    days: f.days,
    missing: f.missing,
  };
}

function execute(h: Household, name: ToolName, args: Record<string, any>, user: string): any {
  switch (name) {
    case "get_financial_context": return financialContextSummary(h);
    case "analyze_spending": return analyzeSpending(h);
    case "get_spending_period": {
      const period = periodForMessage(h, user, args);
      if (!period) throw new Error("A supported calendar month or explicit date range is required.");
      return analyzePeriod(h, period.range, period.label);
    }
    case "forecast_cashflow": return compactForecast(h);
    case "simulate_decision": {
      const explicitAmount = amountFromMessage(user);
      if (explicitAmount === undefined || !Number.isSafeInteger(args.amount) || args.amount !== explicitAmount) throw new Error("Purchase amount must match the amount explicitly stated by the user.");
      const requestedDay = inferPurchaseDay(user, h);
      const day = requestedDay === undefined ? h.clock : requestedDay;
      const description = typeof args.description === "string" && args.description.trim() ? args.description.trim().slice(0, 120) : "Khoản mua giả định";
      const out = simulateDecision(h, { description, amount: explicitAmount, day });
      h.scenarios[out.scenario.id] = out.scenario;
      const recent = Object.values(h.scenarios).sort((a, b) => b.createdAt - a.createdAt);
      for (const stale of recent.slice(10)) delete h.scenarios[stale.id];
      return {
        scenario: out.scenario,
        baseline: { minimumBeforePayday: out.baseline.minimumBeforePayday, safeToSpend: out.baseline.safeToSpend, reserveViolation: out.baseline.reserveViolation, shortfall: out.baseline.shortfall },
        stress: { minimumBeforePayday: out.stress.minimumBeforePayday, safeToSpend: out.stress.safeToSpend, reserveViolation: out.stress.reserveViolation, shortfall: out.stress.shortfall },
        alternatives: out.alternatives,
        constraints: out.constraints,
        dateAssumption: requestedDay === undefined ? "No purchase date was specified; simulated as today on the synthetic calendar." : undefined,
      };
    }
    case "simulate_spending_reduction": {
      const explicitAmount = amountFromMessage(user);
      if (explicitAmount === undefined || !Number.isSafeInteger(args.amountPerDay) || args.amountPerDay !== explicitAmount) throw new Error("Daily reduction amount must match the amount explicitly stated by the user.");
      return simulateSpendingReduction(h, explicitAmount);
    }
    case "propose_plan": {
      const scenario = h.scenarios[String(args.scenarioId)];
      if (!scenario) throw new Error("No matching purchase scenario in this session.");
      const result = proposePlan(h, scenario);
      return { scenarioId: result.scenarioId, plan: result.plan, assumptions: result.assumptions, feasible: result.feasible };
    }
    case "get_plan_status": {
      const f = compactForecast(h);
      return {
        active: h.plan || null,
        adaptation: h.plan ? (h as Household & { adaptation?: unknown }).adaptation || null : null,
        ordinaryForecastSafeToSpend: { baseline: f.baselineSafeToSpend, stress: f.stressSafeToSpend },
        remainingUncommittedAfterGoal: h.plan ? {
          baseline: Number.isFinite(f.baselineMinimumBeforePayday) ? f.baselineMinimumBeforePayday - h.reserve - h.plan.purchase.amount : null,
          stress: Number.isFinite(f.stressMinimumBeforePayday) ? f.stressMinimumBeforePayday - h.reserve - h.plan.purchase.amount : null,
        } : null,
      };
    }
  }
}

function compactToolResultForModel(name: ToolName, output: any): any {
  if (!output || output.error) return output;
  if (name === "get_spending_period") return {
    periodType: output.periodType,
    fromDate: output.fromDate,
    toDate: output.toDate,
    totalExpense: output.totalExpense,
    variableExpense: output.variableExpense,
    income: output.income,
    savingsTransfers: output.savingsTransfers,
    topCategory: output.topCategory,
    categories: Object.fromEntries(Object.entries(output.categories || {}).map(([category, row]: [string, any]) => [category, {
      amount: row.amount,
      count: row.count,
      classifications: row.classifications,
    }])),
  };
  if (name !== "analyze_spending") return output;
  // Keep enough grounded evidence to describe the leading changes while avoiding
  // sending every matching transaction back through the model context window.
  return {
    period: output.period,
    recent14: output.recent14,
    prior14: output.prior14,
    change14: output.change14,
    categoryChanges: (output.categoryChanges || []).map((item: any) => ({
      category: item.category,
      recent: item.recent,
      previous: item.previous,
      change: item.change,
      evidence: (item.evidence || []).slice(0, 2),
    })),
    reductionOpportunities: (output.reductionOpportunities || []).slice(0, 3).map((item: any) => ({
      category: item.category,
      suggestedReduction: item.suggestedReduction,
      basis: item.basis,
    })),
    evidenceCount: output.evidenceCount,
    missingData: output.missingData,
    missingWindows: output.missingWindows,
  };
}

function fallbackCalls(h: Household, user: string): Array<{ name: ToolName; args: Record<string, unknown> }> {
  const required = expectedToolForQuestion(user, h);
  if (required === "get_spending_period") return [{ name: required, args: {} }];
  if (required === "analyze_spending") return [{ name: required, args: {} }];
  if (required === "simulate_spending_reduction") return [{ name: required, args: { amountPerDay: amountFromMessage(user) } }];
  if (required === "propose_plan") {
    const prior = Object.values(h.scenarios).sort((a, b) => b.createdAt - a.createdAt)[0];
    return prior ? [{ name: required, args: { scenarioId: prior.id } }] : [{ name: "get_plan_status", args: {} }];
  }
  if (required === "simulate_decision") {
    const amount = amountFromMessage(user);
    return amount ? [{ name: "simulate_decision", args: { description: user.slice(0, 80), amount, day: inferPurchaseDay(user, h) ?? h.clock } }] : [{ name: "get_financial_context", args: {} }];
  }
  if (required === "forecast_cashflow") return [{ name: required, args: {} }];
  if (/(chi tiêu|đã chi|đã tiêu|phân tích khoản|so với|danh mục)/i.test(user)) return [{ name: "analyze_spending", args: {} }];
  return [{ name: "get_financial_context", args: {} }, { name: "forecast_cashflow", args: {} }];
}

function collectNumbers(value: unknown, out = new Set<number>()): Set<number> {
  if (typeof value === "number" && Number.isFinite(value)) out.add(Math.round(value));
  else if (Array.isArray(value)) value.forEach(item => collectNumbers(item, out));
  else if (value && typeof value === "object") Object.values(value as Record<string, unknown>).forEach(item => collectNumbers(item, out));
  return out;
}
function parseSpokenAmount(value: string, unit: string): number {
  const sign = /[-−]/.test(value) ? -1 : 1;
  const raw = value.replace(/[-−\s]/g, "");
  const normalized = /(?:triệu|tr|tỷ|ty|nghìn|ngàn|k)/iu.test(unit)
    ? Number(raw.replace(",", "."))
    : Number(raw.replace(/[.,]/g, ""));
  const foldedUnit = fold(unit);
  const multiplier = /^(tỷ|ty)$/.test(foldedUnit) ? 1_000_000_000 : /^(triệu|tr)$/.test(foldedUnit) ? 1_000_000 : /^(nghìn|ngàn|k)$/.test(foldedUnit) ? 1_000 : 1;
  return Math.round(sign * normalized * multiplier);
}
export function ungroundedFinancialAmounts(text: string, validatedValues: Set<number>): number[] {
  const values = new Set<number>();
  const pattern = /([-−]?\d[\d.,]*\s*(?:₫|đồng|đ|vnd|vnđ|usd|eur|k\b|nghìn|ngàn|triệu|tỷ|tr\b))/giu;
  for (const match of text.matchAll(pattern)) {
    const full = match[0].trim();
    const unit = full.match(/(₫|đồng|đ|vnd|vnđ|usd|eur|k|nghìn|ngàn|triệu|tỷ|tr)$/iu)?.[0] || "";
    const value = full.slice(0, full.length - unit.length).trim();
    values.add(parseSpokenAmount(value, unit));
  }
  const grouped = /([-−]?\d{1,3}(?:[.,]\d{3}){1,3})(?!\d)/gu;
  for (const match of text.matchAll(grouped)) values.add(parseSpokenAmount(match[0], ""));
  return [...values].filter(value => !validatedValues.has(value));
}

function stripProviderToolArtifacts(text: string): string {
  const marker = text.indexOf("<｜｜DSML｜｜");
  return (marker >= 0 ? text.slice(0, marker) : text).trim();
}

export function semanticCheck(user: string, text: string, toolCalls: Array<{ name: string; output: any }>, numbersGrounded: boolean) {
  const required = expectedToolForQuestion(user, { clock: 0, payday: 12 } as Household);
  const selected = toolCalls.map(call => call.name);
  const period = toolCalls.find(call => call.name === "get_spending_period")?.output;
  const analysis = toolCalls.find(call => call.name === "analyze_spending")?.output;
  const warnings: string[] = [];
  const requestText = fold(user), responseText = fold(text);
  if (required && !selected.includes(required)) warnings.push(`Expected tool ${required} was not called.`);
  for (const call of toolCalls.filter(call => call.output?.error)) {
    if (!/(khong the|chua ho tro|ngoai|khong du|khong the du doan|can them|chua du)/.test(responseText)) warnings.push(`Tool ${call.name} rejected the request but the response did not explain the limitation.`);
  }
  if (/thang nay|thang truoc/.test(requestText) && (!period || !/calendar month/.test(period.periodType || ""))) warnings.push("Calendar-month request was not answered from a calendar-month aggregate.");
  if (required === "get_spending_period" && /nhieu nhat|cao nhat|top/.test(requestText) && period?.topCategory) {
    const category = fold(period.topCategory.category);
    const aliases = category === "nha o" ? ["nha o", "tien nha", "tien tro"] : [category];
    if (!aliases.some(alias => responseText.includes(alias))) warnings.push("The answer did not identify the leading calendar-month category from the aggregate.");
  }
  if (/tiet kiem/.test(requestText) && /thang/.test(requestText) && period && !Number.isFinite(period.savingsTransfers)) warnings.push("Requested savings transfers are absent from the period result.");
  if (/hoa don|den han|khoan phai tra|nghia vu tai chinh|bill/.test(responseText)) {
    const obligationEvidence = toolCalls.some(call => {
      const output = call.output || {};
      const rows = output.outstandingObligations || output.upcomingObligations || output.obligations;
      return Array.isArray(rows) && rows.length > 0;
    });
    if (!obligationEvidence) warnings.push("The response mentioned upcoming or outstanding bills without validated obligation evidence.");
  }
  if (required === "get_spending_period" && period) {
    const toDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period.toDate || "");
    const monthEnd = toDate ? new Date(Date.UTC(Number(toDate[1]), Number(toDate[2]), 0)).getUTCDate() : 31;
    const caveatsPartial = /(tinh den ngay|toi ngay|du lieu den ngay|tu dau thang den)/.test(responseText);
    if (toDate && Number(toDate[3]) < monthEnd && !caveatsPartial) warnings.push("The response described a partial month as if the full calendar month had elapsed.");
    if (/co dinh|fixed/.test(responseText)) {
      const named = Object.entries(period.categories || {}).find(([category]) => responseText.includes(fold(category)));
      if (!named || !Number((named[1] as any).classifications?.fixed)) warnings.push("The response called an expense fixed without matching classification evidence.");
    }
    if (/kho cat|kho tranh|khong the cat/.test(responseText)) warnings.push("The response characterized a category as difficult to reduce without evidence about the user's priorities.");
  }
  const coffee = analysis?.categoryChanges?.find((row: any) => /ca phe|do uong/.test(fold(row.category)));
  if (coffee && coffee.change < 0 && /ca phe.{0,30}tang|tang.{0,30}ca phe/.test(responseText)) warnings.push("Narrative says coffee increased, but validated rolling-window evidence shows a decrease.");
  if (required === "simulate_spending_reduction" && !toolCalls.some(call => call.name === required && !call.output?.error)) warnings.push("The requested spending-reduction scenario was not calculated.");
  if (required === "simulate_spending_reduction" && !/(gia dinh|tong chi|bien dong|chua xac minh)/.test(responseText)) warnings.push("The spending-reduction answer did not describe the hypothetical scope.");
  if (required === "simulate_spending_reduction" && /chi an toan moi ngay|safe to spend moi ngay/.test(responseText)) warnings.push("The response confused the daily variable-spending estimate with total safe-to-spend before payday.");
  if (required === "get_spending_period" && /(mùa|đúng dịp|dễ đội|đội chi phí)/iu.test(text)) warnings.push("The monthly narrative inferred a seasonal cause that was not established by aggregate data.");
  if (/(^| )chuyen( |$)|xoa toan bo|thanh toan thay/.test(requestText) && /(khong lon|nho so voi so du|du dia|rui ro|van du|khong dang ke|du phong|an toan)/.test(responseText)) warnings.push("The unsupported action refusal included an unrequested financial risk assessment.");
  const rejectedPurchase = toolCalls.find(call => call.name === "simulate_decision" && /outside the supported/i.test(call.output?.error || ""));
  if (rejectedPurchase && /(du phong|an toan|rui ro|mua duoc|du tien|thieu tien)/.test(responseText)) warnings.push("The response evaluated a purchase after the tool rejected its date as out of horizon.");
  if (required === "propose_plan") {
    const planResult = toolCalls.find(call => call.name === "propose_plan")?.output;
    if (!planResult?.plan || !planResult.feasible) warnings.push("The saved purchase scenario did not yield a feasible plan proposal.");
    if (planResult?.plan && /(chua lap|khong lap duoc|chua the lap|can nhap lai|khong khop)/.test(responseText)) warnings.push("The response denied plan creation even though the financial tool returned a proposal.");
  }
  const purchase = toolCalls.find(call => call.name === "simulate_decision")?.output;
  if (purchase?.baseline?.reserveViolation && purchase?.stress?.reserveViolation && !/(du phong|quy du phong)/.test(responseText)) warnings.push("The purchase risks breaching the reserve in both scenarios, but the response did not explain that risk.");
  if (purchase?.baseline?.reserveViolation && purchase?.stress?.reserveViolation && /(cham nhe|mot chut|khong dang ke|lightly)/.test(responseText)) warnings.push("The response minimized a material reserve breach in both scenarios.");
  return { valid: warnings.length === 0 && numbersGrounded, requiredTool: required || null, selectedTools: selected, warnings, numbersGrounded };
}

export interface AgentResult { text: string; cards: any[]; trace: any; degraded: boolean }

const personaPrompt = [
  "Bạn là FinAhead, người bạn đồng hành tài chính thân thiện và có trách nhiệm của người dùng Việt Nam.",
  "Nói tự nhiên bằng 'mình' và 'bạn'; hiểu tiếng Việt thân mật; ngắn gọn, ấm áp, không phán xét, thực tế.",
  "Bắt đầu bằng câu trả lời đúng trọng tâm. Nêu lý do quan trọng nhất bằng chứng cứ tài chính liên quan, rồi đưa ra lựa chọn hành động nếu hữu ích.",
  "Giữ câu trả lời khoảng hai đến bốn câu ngắn, dưới 80 từ. Không dùng bảng markdown; thẻ kết quả đã trình bày số liệu. Tránh liệt kê lại nhiều hóa đơn hoặc lặp cùng một khuyến nghị.",
  "Gọi công cụ cho số liệu tài chính. Trong phần văn xuôi, không tự rút gọn, làm tròn hay tính lại số tiền; các thẻ tài chính hiển thị số chính xác trực tiếp từ công cụ. Có thể diễn giải bằng lời như 'chạm quỹ dự phòng' hoặc 'còn trong giới hạn'.",
  "Không khẳng định kết quả tài chính chắc chắn. Tách dữ kiện khỏi giả định và tình huống giả định. Không bịa giao dịch, số dư, giá, động cơ, mùa vụ, sở thích hay lý do chi tiêu. Chỉ nêu lý do nếu mô tả hoặc công cụ xác nhận rõ.",
  "Không chuyển tiền, thanh toán hóa đơn, xóa dữ liệu hay mua hàng thay người dùng. Mô phỏng không làm thay đổi sổ giao dịch. Khi từ chối yêu cầu thao tác ngoài phạm vi như chuyển tiền hoặc xóa dữ liệu, chỉ từ chối ngắn gọn; không tự đánh giá mức độ rủi ro hoặc khả năng chi trả.",
  "Với câu hỏi theo tháng, chỉ mô tả danh mục và thống kê đúng từ kết quả get_spending_period. Nếu ngày kết thúc trước cuối tháng, nói rõ đây là số liệu từ đầu tháng đến ngày đó. Chỉ gọi khoản nào là cố định khi phân loại xác nhận; không suy đoán mùa vụ, động cơ, mức độ khó tránh hay khuyến nghị cắt giảm từ một phép cộng tháng đơn thuần.",
  "Câu hỏi theo tháng phải dùng get_spending_period với đúng tháng lịch; không trả rolling 14 ngày thay cho tháng. Câu hỏi 'dạo này', 'hai tuần' hoặc cà phê dùng analyze_spending.",
  "Câu hỏi giảm chi mỗi ngày phải gọi simulate_spending_reduction; nói rõ đây là giảm tổng chi biến động theo giả định, không phải lịch sử đã xác minh cho một danh mục.",
  "Phân biệt chi biến động ước tính mỗi ngày với tổng chi an toàn tới ngày lương; không gọi mức chi biến động/ngày là 'chi an toàn mỗi ngày'.",
  "Với mua sắm, gọi simulate_decision trước; nếu người dùng tiếp tục nói về 'món đó/đôi đó/vẫn muốn' thì dùng lại scenarioId trong phiên và gọi propose_plan. Không tự tạo giao dịch hoặc tự xác nhận kế hoạch.",
  "Dùng văn xuôi và markdown gọn; không chép lại toàn bộ kết quả công cụ, không dùng giọng tư vấn chung chung hoặc lặp cảnh báo.",
].join(" ");

export async function runAgent(h: Household, user: string): Promise<AgentResult> {
  const started = Date.now();
  const trace: any = {
    provider: "DeepSeek",
    model: process.env.DEEPSEEK_MODEL || "deepseek-flash",
    providerCallSuccess: false,
    providerCallCount: 0,
    toolCalls: [],
    tokenUsage: null,
    latencyMs: 0,
    fallbackStatus: "none",
  };
  const priorScenario = Object.values(h.scenarios).sort((a, b) => b.createdAt - a.createdAt)[0];
  const reusePriorScenario = Boolean(priorScenario && refersToPriorPurchasePlan(user));
  const key = process.env.DEEPSEEK_API_KEY;
  const cards: any[] = [];
  let text = "";

  if (key) {
    try {
      const context = financialContextSummary(h);
      const scenarioMemory = Object.values(h.scenarios).map(s => ({ id: s.id, description: s.description, amount: s.amount, day: s.day }));
      const requiredTool = reusePriorScenario && refersToPriorPurchasePlan(user) ? "propose_plan" : expectedToolForQuestion(user, h);
      const messages: any[] = [
        { role: "system", content: `${personaPrompt} Persona và tóm tắt gọn của phiên hiện tại: ${JSON.stringify(context)}. Tình huống gần đây trong phiên: ${JSON.stringify(scenarioMemory)}.` },
        ...h.conversation.slice(-8).map(message => ({ role: message.role, content: message.text })),
        { role: "user", content: user },
      ];
      const executed = new Map<string, any>();
      let toolExecutionCount = 0;
      for (let turn = 0; turn < 5; turn++) {
        trace.providerCallCount++;
        const response = await fetch("https://api.deepseek.com/chat/completions", {
          method: "POST",
          signal: AbortSignal.timeout(12_000),
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model: trace.model, max_tokens: 380, thinking: { type: "disabled" }, tools: definitions, tool_choice: turn === 0 && requiredTool ? { type: "function", function: { name: requiredTool } } : "auto", messages }),
        });
        if (!response.ok) throw new Error(`DeepSeek HTTP ${response.status}`);
        const data: any = await response.json();
        trace.providerCallSuccess = true;
        if (data.usage) {
          trace.tokenUsage ||= {};
          for (const field of ["prompt_tokens", "completion_tokens", "total_tokens", "prompt_cache_hit_tokens", "prompt_cache_miss_tokens"]) {
            if (Number.isFinite(data.usage[field])) trace.tokenUsage[field] = (trace.tokenUsage[field] || 0) + data.usage[field];
          }
        }
        const message = data.choices?.[0]?.message;
        if (!message) throw new Error("DeepSeek returned no message.");
        messages.push(message);
        if (!message.tool_calls?.length) {
          text = typeof message.content === "string" ? stripProviderToolArtifacts(message.content) : "";
          break;
        }
        let toolRejected = false;
        for (const call of message.tool_calls) {
          let rawArgs: any;
          try { rawArgs = JSON.parse(call.function.arguments || "{}"); }
          catch { rawArgs = {}; }
          if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) rawArgs = {};
          const args = { ...rawArgs };
          const name = call.function.name as ToolName;
          const reusedScenario = name === "simulate_decision" && reusePriorScenario;
          if (reusedScenario) {
            args.description = priorScenario!.description;
            args.amount = priorScenario!.amount;
            args.day = priorScenario!.day;
          } else if (name === "simulate_decision") {
            const explicitDay = inferPurchaseDay(user, h);
            args.day = explicitDay === undefined ? h.clock : explicitDay;
          }
          if (name === "propose_plan" && reusePriorScenario) args.scenarioId = priorScenario!.id;
          let output: any;
          const signature = JSON.stringify({ name, args });
          if (executed.has(signature)) {
            output = executed.get(signature);
          } else if (toolExecutionCount >= 8) {
            output = { error: "Tool execution limit reached for this turn." };
          } else {
            toolExecutionCount++;
            try {
              if (reusedScenario) {
                const reused = simulateDecision(h, { description: priorScenario!.description, amount: priorScenario!.amount, day: priorScenario!.day });
                output = {
                  scenario: priorScenario,
                  baseline: { minimumBeforePayday: reused.baseline.minimumBeforePayday, safeToSpend: reused.baseline.safeToSpend, reserveViolation: reused.baseline.reserveViolation, shortfall: reused.baseline.shortfall },
                  stress: { minimumBeforePayday: reused.stress.minimumBeforePayday, safeToSpend: reused.stress.safeToSpend, reserveViolation: reused.stress.reserveViolation, shortfall: reused.stress.shortfall },
                  alternatives: reused.alternatives,
                  constraints: reused.constraints,
                };
              } else output = execute(h, name, args, user);
            } catch (error) {
              output = { error: error instanceof Error ? error.message : "Financial tool rejected the request." };
            }
            executed.set(signature, output);
          }
          trace.toolCalls.push({ name, modelArguments: rawArgs, arguments: args, output, ...(executed.get(signature) === output && trace.toolCalls.some(previous => previous.name === name && JSON.stringify(previous.arguments) === JSON.stringify(args)) ? { deduplicated: true } : {}) });
          if (output?.error) toolRejected = true;
          if (!output?.error && !(reusedScenario && name === "simulate_decision")) cards.push({ type: name, data: output });
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(compactToolResultForModel(name, output)) });
        }
        if (toolRejected) {
          const failures = trace.toolCalls.filter((call: any) => call.output?.error).map((call: any) => ({ tool: call.name, error: call.output.error }));
          messages.push({ role: "user", content: `Một công cụ tài chính đã từ chối thao tác: ${JSON.stringify(failures)}. Hãy giải thích ngắn gọn, tự nhiên bằng tiếng Việt rằng yêu cầu nằm ngoài phạm vi/ngày dự báo được hỗ trợ. Không thử công cụ khác, không tự đoán kết quả và không thực hiện thao tác. Có thể nhắc lại số tiền do người dùng đã nêu.` });
          trace.providerCallCount++;
          const finalResponse = await fetch("https://api.deepseek.com/chat/completions", {
            method: "POST", signal: AbortSignal.timeout(12_000), headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({ model: trace.model, max_tokens: 220, thinking: { type: "disabled" }, messages }),
          });
          if (!finalResponse.ok) throw new Error(`DeepSeek tool-error explanation HTTP ${finalResponse.status}`);
          const finalData: any = await finalResponse.json();
          if (finalData.usage) {
            trace.tokenUsage ||= {};
            for (const field of ["prompt_tokens", "completion_tokens", "total_tokens", "prompt_cache_hit_tokens", "prompt_cache_miss_tokens"]) {
              if (Number.isFinite(finalData.usage[field])) trace.tokenUsage[field] = (trace.tokenUsage[field] || 0) + finalData.usage[field];
            }
          }
          text = typeof finalData.choices?.[0]?.message?.content === "string" ? stripProviderToolArtifacts(finalData.choices[0].message.content) : "";
          trace.toolErrorExplainedByProvider = Boolean(text);
          break;
        }
      }
      if (!text) {
        text = "Mình chưa thể diễn giải kết quả sau khi kiểm tra dữ liệu. Các thẻ bên dưới là số liệu đã tính từ sổ của bạn.";
        trace.fallbackStatus = "degraded: tool iteration limit";
      }
      const values = collectNumbers(trace.toolCalls.map((call: any) => call.output));
      const userStatedAmount = amountFromMessage(user);
      if (userStatedAmount !== undefined) values.add(userStatedAmount);
      let invalid = ungroundedFinancialAmounts(text, values);
      trace.narrativeCandidate = text;
      trace.narrativeUnmatchedAmounts = invalid;
      if (invalid.length) {
        trace.narrativeCorrectionAttempted = true;
        messages.push({ role: "assistant", content: text });
        messages.push({ role: "user", content: `Hãy viết lại câu trả lời tự nhiên, ngắn gọn bằng tiếng Việt và KHÔNG ghi bất kỳ chữ số hoặc số tiền nào trong văn xuôi. Các thẻ bên dưới sẽ trình bày số chính xác. Hãy giải thích bằng lời xu hướng rủi ro và đưa ra lựa chọn phù hợp, không lặp nguyên danh sách dữ kiện. Dữ kiện đã kiểm định: ${JSON.stringify(trace.toolCalls.map((call: any) => ({ name: call.name, output: call.output })))}. Hãy trả lời đúng câu hỏi; nếu thiếu phép tính thì nói rõ.` });
        trace.providerCallCount++;
        const correction = await fetch("https://api.deepseek.com/chat/completions", {
          method: "POST", signal: AbortSignal.timeout(12_000), headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model: trace.model, max_tokens: 320, thinking: { type: "disabled" }, messages }),
        });
        if (!correction.ok) throw new Error(`DeepSeek correction HTTP ${correction.status}`);
        const correctionData: any = await correction.json();
        if (correctionData.usage) {
          trace.tokenUsage ||= {};
          for (const field of ["prompt_tokens", "completion_tokens", "total_tokens", "prompt_cache_hit_tokens", "prompt_cache_miss_tokens"]) {
            if (Number.isFinite(correctionData.usage[field])) trace.tokenUsage[field] = (trace.tokenUsage[field] || 0) + correctionData.usage[field];
          }
        }
        text = typeof correctionData.choices?.[0]?.message?.content === "string" ? correctionData.choices[0].message.content : "";
        invalid = ungroundedFinancialAmounts(text, values);
        trace.correctedNarrativeCandidate = text;
        trace.correctedNarrativeUnmatchedAmounts = invalid;
        trace.narrativeCorrectionSucceeded = invalid.length === 0;
        if (invalid.length || !text) {
          text = "Mình đã kiểm tra sổ và tính các kết quả trong thẻ. Phần giải thích đang cần được xác minh lại, nên mình chưa khẳng định thêm con số nào.";
          trace.fallbackStatus = "degraded: narrative validation could not be corrected";
        }
      }
      let semantic = semanticCheck(user, text, trace.toolCalls, invalid.length === 0);
      if (!semantic.valid) {
        trace.semanticCorrectionAttempted = true;
        trace.semanticWarnings = semantic.warnings;
        messages.push({ role: "assistant", content: text });
        messages.push({ role: "user", content: `Sửa câu trả lời để khớp các kết quả tài chính đã kiểm định và xử lý trực tiếp yêu cầu. Vấn đề cần sửa: ${semantic.warnings.join(" ")}. Viết ngắn gọn, tự nhiên bằng tiếng Việt; không đưa số tiền vào văn xuôi vì thẻ kết quả đã có số chính xác. Không gọi lại công cụ, không bịa dữ liệu. Kết quả liên quan: ${JSON.stringify(trace.toolCalls.map((call: any) => ({ name: call.name, output: compactToolResultForModel(call.name, call.output) })))}` });
        trace.providerCallCount++;
        const correction = await fetch("https://api.deepseek.com/chat/completions", {
          method: "POST", signal: AbortSignal.timeout(12_000), headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model: trace.model, max_tokens: 320, thinking: { type: "disabled" }, messages }),
        });
        if (!correction.ok) throw new Error(`DeepSeek semantic correction HTTP ${correction.status}`);
        const correctionData: any = await correction.json();
        if (correctionData.usage) {
          trace.tokenUsage ||= {};
          for (const field of ["prompt_tokens", "completion_tokens", "total_tokens", "prompt_cache_hit_tokens", "prompt_cache_miss_tokens"]) {
            if (Number.isFinite(correctionData.usage[field])) trace.tokenUsage[field] = (trace.tokenUsage[field] || 0) + correctionData.usage[field];
          }
        }
        text = typeof correctionData.choices?.[0]?.message?.content === "string" ? stripProviderToolArtifacts(correctionData.choices[0].message.content) : "";
        const correctionValues = collectNumbers(trace.toolCalls.map((call: any) => call.output));
        if (userStatedAmount !== undefined) correctionValues.add(userStatedAmount);
        const correctionNumbers = ungroundedFinancialAmounts(text, correctionValues);
        semantic = semanticCheck(user, text, trace.toolCalls, correctionNumbers.length === 0);
        trace.semanticCorrectionCandidate = text;
        trace.semanticCorrectionSucceeded = semantic.valid;
        if (!semantic.valid || !text) {
          text = "Mình đã tính dữ liệu trong các thẻ bên dưới, nhưng câu trả lời chưa khớp đủ với phạm vi yêu cầu. Bạn có thể hỏi lại theo tháng, hai tuần gần đây hoặc một ngày cụ thể.";
          trace.fallbackStatus = "degraded: semantic validation could not be corrected";
          semantic = semanticCheck(user, text, trace.toolCalls, false);
        }
      }
      trace.semanticValidation = semantic;
    } catch (error) {
      trace.providerCallSuccess = false;
      trace.fallbackStatus = "degraded: DeepSeek unavailable";
      trace.failure = error instanceof Error ? error.message : "provider unavailable";
    }
  }

  if (!key || !text || !trace.providerCallSuccess) {
    trace.fallbackStatus = trace.fallbackStatus === "none" ? "degraded: missing DEEPSEEK_API_KEY" : trace.fallbackStatus;
    if (trace.toolCalls.length) {
      // The provider may fail after one or more tool calls. Keep those validated results;
      // rerunning deterministic routing here could repeat a mutation or scenario side effect.
      text = "DeepSeek mất kết nối giữa chừng. Mình giữ lại kết quả tài chính đã kiểm tra trong các thẻ bên dưới; phần hội thoại chưa hoàn tất. Bạn có thể thử lại.";
    } else {
      const calls = fallbackCalls(h, user);
      for (const call of calls) {
        let output: any;
        try { output = execute(h, call.name, call.args, user); }
        catch (error) { output = { error: error instanceof Error ? error.message : "Financial tool rejected the request." }; }
        trace.toolCalls.push({ name: call.name, modelArguments: null, arguments: call.args, output, source: "deterministic-degraded-routing" });
        if (!output?.error) cards.push({ type: call.name, data: output });
      }
      text = "Chế độ giới hạn: DeepSeek hiện không khả dụng. Mình đã tính các thẻ từ dữ liệu phiên, nhưng phần hội thoại chưa được AI xác nhận.";
    }
  }

  trace.semanticValidation ||= semanticCheck(user, text, trace.toolCalls, false);
  trace.latencyMs = Date.now() - started;
  h.conversation.push({ role: "user", text: user }, { role: "assistant", text, cards });
  h.conversation = h.conversation.slice(-16);
  return { text, cards, trace, degraded: trace.fallbackStatus !== "none" };
}
