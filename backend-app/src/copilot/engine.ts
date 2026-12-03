/** Deterministic, provider-independent finance engine. All money is integer VND. */
export type ObligationStatus = "unpaid" | "paid";
export type GoalStatus = "planned" | "completed" | "postponed" | "cancelled" | "expired";
export type TransactionKind = "expense" | "income" | "transfer_out";
export type SpendClass = "variable" | "fixed" | "one_off" | "none";

export interface Transaction {
  id: string;
  day: number;
  amount: number;
  category: string;
  description?: string;
  kind?: TransactionKind;
  spendClass?: SpendClass;
  essential?: boolean;
  channel?: string;
  time?: string;
  date?: string;
  reflectedInOpeningBalance?: boolean;
  snapshotAmount?: number;
  snapshotKind?: TransactionKind;
  balanceEffect?: number;
  scheduled?: boolean;
  obligationId?: string;
  goalId?: string;
}
export interface Obligation {
  id: string;
  day: number;
  amount: number;
  label: string;
  status: ObligationStatus;
  paidTransactionId?: string;
}
export interface GoalPlan {
  id: string;
  scenarioId: string;
  title: string;
  purchase: { description: string; amount: number; day: number };
  dailyAllowance: number;
  startDay: number;
  remainingDays: number;
  status: GoalStatus | "needs_confirmation" | "active";
  revision: number;
}
export interface Coverage { from: number; through: number }
export interface Household {
  openingBalance: number;
  balanceAdjustment?: number;
  reserve: number;
  essentialDaily: number;
  payday: number;
  salary: number;
  clock: number;
  calendarStart?: string;
  historyCoverage?: Coverage;
  obligations: Obligation[];
  entries: Transaction[];
  plan?: GoalPlan;
  conversation: Message[];
  scenarios: Record<string, Scenario>;
  persona?: { name: string; age: number; city: string; occupation: string; housing: string; savingsBehavior: string; synthetic: true };
}
export interface Message { role: "user" | "assistant"; text: string; cards?: unknown[] }
export interface Scenario {
  id: string;
  description: string;
  amount: number;
  day: number;
  baselineMinimum: number;
  stressMinimum: number;
  createdAt: number;
}
const id = () => Math.random().toString(36).slice(2, 10);
export const money = (n: number) => Math.round(n);
const DAY_MS = 86_400_000;
const DEFAULT_CALENDAR_START = "2026-12-03";

/** The fixture has explicit complete coverage, so days without entries are known zero-spend days. */
export function household(): Household {
  const entries: Transaction[] = [];
  for (let d = -90; d < 0; d++) {
    const recentWindow = d >= -28;
    const amount = recentWindow
      ? Math.abs(d) % 2 ? 95_000 : 55_000
      : d % 3 === 0 ? 52_000 : 43_000;
    entries.push({
      id: `fixture-${d}`,
      day: d,
      amount,
      category: d % 4 === 0 ? "Di chuyển" : "Ăn uống",
      description: d % 4 === 0 ? "Đi lại" : "Bữa ăn",
      kind: "expense",
      spendClass: "variable",
      reflectedInOpeningBalance: true,
      snapshotAmount: amount,
      snapshotKind: "expense",
    });
  }
  return {
    openingBalance: 2_500_000,
    balanceAdjustment: 0,
    reserve: 300_000,
    essentialDaily: 40_000,
    payday: 12,
    salary: 12_000_000,
    clock: 0,
    calendarStart: DEFAULT_CALENDAR_START,
    historyCoverage: { from: -90, through: -1 },
    obligations: [{ id: "bill-1", day: 3, amount: 800_000, label: "Hóa đơn điện nước", status: "unpaid" }],
    entries,
    conversation: [],
    scenarios: {},
  };
}

export function validateAmount(n: unknown): n is number {
  return Number.isSafeInteger(n) && (n as number) > 0 && (n as number) <= 1e10;
}

function startDate(h: Household): Date {
  const date = h.calendarStart || DEFAULT_CALENDAR_START;
  return new Date(`${date}T00:00:00.000Z`);
}
export function calendarDateAt(h: Household, day: number): string {
  return new Date(startDate(h).getTime() + day * DAY_MS).toISOString().slice(0, 10);
}
export function calendarDayForDate(h: Household, isoDate: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return undefined;
  const parsed = new Date(`${isoDate}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== isoDate) return undefined;
  return Math.round((parsed.getTime() - startDate(h).getTime()) / DAY_MS);
}

/** Resolve explicit dates against the synthetic calendar, preserving out-of-horizon offsets for validation. */
export function resolveCalendarDay(h: Household, input: string): number | undefined {
  const text = input.toLowerCase().trim().replace(/,/g, " ").replace(/\s+/g, " ");
  const today = calendarDateAt(h, h.clock);
  if (/(?:sau|sau ngày|sau payday|after)\s+(?:ngày\s+)?(?:lương|payday)|(?:sau kỳ lương|sau ngày nhận lương)/.test(text)) return h.payday;
  const directIso = text.match(/\b(20\d{2}-\d{1,2}-\d{1,2})\b/);
  if (directIso) return calendarDayForDate(h, directIso[1]);
  const numericDate = text.match(/\b(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?\b/);
  if (numericDate) {
    const day = Number(numericDate[1]);
    const month = Number(numericDate[2]);
    let year = numericDate[3] ? Number(numericDate[3]) : Number(today.slice(0, 4));
    if (year < 100) year += year < 50 ? 2000 : 1900;
    const iso = `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
    return calendarDayForDate(h, iso);
  }
  const monthDate = text.match(/(?:ngày\s*)?(\d{1,2})\s+tháng\s+(\d{1,2})(?:\s+năm\s+(\d{4}))?/);
  if (monthDate) {
    const day = Number(monthDate[1]);
    const month = Number(monthDate[2]);
    const year = Number(monthDate[3] || today.slice(0, 4));
    const iso = `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
    return calendarDayForDate(h, iso);
  }
  if (/(hôm nay|hom nay|today|nay)/.test(text)) return h.clock;
  if (/(ngày mai|ngay mai|tomorrow|mai)/.test(text)) return h.clock + 1;
  if (/(ngày kia|ngay kia|ngày mốt|ngay mot|day after tomorrow)/.test(text)) return h.clock + 2;
  if (/(hôm qua|hom qua|yesterday)/.test(text)) return h.clock - 1;
  if (/(hôm kia|hom kia)/.test(text)) return h.clock - 2;
  const relative = text.match(/(?:sau|trong|in)\s+(\d{1,3})\s*(?:ngày|days?)/);
  if (relative) return h.clock + Number(relative[1]);

  const currentDate = new Date(`${today}T00:00:00.000Z`);
  const weekday = currentDate.getUTCDay(); // Sunday=0
  const weekdayPatterns: Array<[RegExp, number]> = [
    [/(?:chủ nhật|chu nhat|sunday|cn)/, 0],
    [/(?:thứ 2|thứ hai|thu hai|monday|\bt2\b)/, 1],
    [/(?:thứ 3|thứ ba|thu ba|tuesday|\bt3\b)/, 2],
    [/(?:thứ 4|thứ tư|thu tu|wednesday|\bt4\b)/, 3],
    [/(?:thứ 5|thứ năm|thu nam|thursday|\bt5\b)/, 4],
    [/(?:thứ 6|thứ sáu|thu sau|friday|\bt6\b)/, 5],
    [/(?:thứ 7|thứ bảy|thu bay|saturday|\bt7\b)/, 6],
  ];
  const explicitWeekday = weekdayPatterns.find(([pattern]) => pattern.test(text));
  if (explicitWeekday) {
    const nextWeek = /(tuần sau|tuan sau|next week)/.test(text) ? 7 : 0;
    let delta = (explicitWeekday[1] - weekday + 7) % 7;
    if (delta === 0 && /(tuần sau|tuan sau|next week)/.test(text)) delta = 7;
    return h.clock + nextWeek + delta;
  }
  if (/(cuối tuần|cuoi tuan|weekend)/.test(text)) {
    const nextWeek = /(tuần sau|tuan sau|next weekend)/.test(text) ? 7 : 0;
    const sundayDelta = (7 - weekday) % 7;
    return h.clock + nextWeek + (sundayDelta === 0 && nextWeek ? 7 : sundayDelta);
  }
  return undefined;
}

export function resolveCalendarRange(h: Household, input: string): { from: number; to: number } | undefined {
  const text = input.toLowerCase().trim().replace(/\s+/g, " ");
  const today = new Date(`${calendarDateAt(h, h.clock)}T00:00:00.000Z`);
  const explicit = text.match(/(?:từ|from)\s+(?:ngày\s+)?(.+?)\s+(?:đến|tới|to)\s+(?:ngày\s+)?(.+?)(?:[?.!,]|$)/);
  if (explicit) {
    const from = resolveCalendarDay(h, explicit[1]);
    const to = resolveCalendarDay(h, explicit[2]);
    if (from !== undefined && to !== undefined && from <= to) return { from, to };
    return undefined;
  }
  if (/(?:hai|2)\s+tuần\s+(?:gần đây|vừa qua|qua|nay)|(?:last|past)\s+14\s+days/.test(text)) return { from: h.clock - 14, to: h.clock - 1 };
  if (/(tuần trước|tuan truoc|last week)/.test(text)) {
    const mondayDelta = (today.getUTCDay() + 6) % 7;
    const from = h.clock - mondayDelta - 7;
    return { from, to: from + 6 };
  }
  if (/(tuần này|tuan nay|this week)/.test(text)) {
    const mondayDelta = (today.getUTCDay() + 6) % 7;
    return { from: h.clock - mondayDelta, to: h.clock };
  }
  if (/(tháng trước|thang truoc|last month)/.test(text)) {
    const prevMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0));
    return {
      from: calendarDayForDate(h, new Date(Date.UTC(prevMonth.getUTCFullYear(), prevMonth.getUTCMonth(), 1)).toISOString().slice(0, 10))!,
      to: calendarDayForDate(h, prevMonth.toISOString().slice(0, 10))!,
    };
  }
  if (/(tháng này|thang nay|this month)/.test(text)) {
    const fromDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)).toISOString().slice(0, 10);
    return { from: calendarDayForDate(h, fromDate)!, to: h.clock };
  }
  const explicitMonth = text.match(/(?:tháng|month)\s+(0?[1-9]|1[0-2])(?:\s+năm\s+(\d{4}))?/);
  if (explicitMonth) {
    const month = Number(explicitMonth[1]);
    const year = Number(explicitMonth[2] || today.getUTCFullYear());
    const fromDate = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
    const toDate = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    return { from: calendarDayForDate(h, fromDate)!, to: calendarDayForDate(h, toDate)! };
  }
  const day = resolveCalendarDay(h, text);
  return day === undefined ? undefined : { from: day, to: day };
}

function isCovered(h: Household, from: number, through: number): boolean {
  if (h.historyCoverage) return h.historyCoverage.from <= from && h.historyCoverage.through >= through;
  const days = new Set(h.entries.filter(e => !e.scheduled && e.day >= from && e.day <= through).map(e => e.day));
  return days.size >= through - from + 1;
}
function isUnpaid(o: Obligation): boolean { return o.status !== "paid"; }
function forecastObligationDay(o: Obligation, h: Household): number { return Math.max(o.day, h.clock); }
function obligationsAt(h: Household, day: number): Obligation[] {
  return h.obligations.filter(o => isUnpaid(o) && forecastObligationDay(o, h) === day && o.day < h.payday);
}
function sum(xs: number[]): number { return xs.reduce((a, b) => a + b, 0); }
export function isExpense(entry: Transaction): boolean { return entry.kind === undefined || entry.kind === "expense"; }
export function isVariableExpense(entry: Transaction): boolean {
  return !entry.scheduled && isExpense(entry) && (entry.spendClass === undefined || entry.spendClass === "variable") && !entry.obligationId && !entry.goalId;
}
function eventWalletEffect(entry: Pick<Transaction, "amount" | "kind">): number {
  return entry.kind === "income" ? entry.amount : entry.kind === "transfer_out" || entry.kind === "expense" || entry.kind === undefined ? -entry.amount : 0;
}
function walletEffect(entry: Transaction): number {
  if (entry.balanceEffect !== undefined) return entry.balanceEffect;
  if (entry.reflectedInOpeningBalance) return 0;
  return eventWalletEffect(entry);
}
/** Reconcile an edit against the session snapshot or current transaction effect. */
export function updateTransaction(h: Household, entry: Transaction, changes: Partial<Pick<Transaction, "amount" | "description" | "category" | "day">>): void {
  const next = { ...entry, ...changes };
  if (entry.reflectedInOpeningBalance) {
    const snapshotAmount = entry.snapshotAmount ?? entry.amount;
    const snapshotKind = entry.snapshotKind ?? entry.kind;
    next.balanceEffect = eventWalletEffect(next) - eventWalletEffect({ amount: snapshotAmount, kind: snapshotKind });
  } else {
    next.balanceEffect = eventWalletEffect(next);
  }
  Object.assign(entry, next);
}
/** Undo the wallet effect before removing a transaction; snapshot history needs a correction. */
export function removeTransactionBalanceEffect(h: Household, entry: Transaction): void {
  // Removing a new event removes its wallet effect with the ledger entry. For a
  // historical snapshot row, removing the row also removes its reconciliation
  // delta; adjusting the wallet separately would double-reverse that delta.
  void h;
  void entry;
}
function spendAlreadyRecordedToday(h: Household): number {
  return sum(h.entries.filter(e => e.day === h.clock && isVariableExpense(e)).map(e => e.amount));
}

export function getFinancialContext(h: Household) {
  const currentBalance = h.openingBalance + (h.balanceAdjustment || 0) + sum(h.entries.filter(e => !e.scheduled && e.day <= h.clock).map(walletEffect));
  const history = h.entries.filter(e => !e.scheduled && e.day < h.clock && e.day >= h.clock - 90);
  const missing: string[] = [];
  if (!isCovered(h, h.clock - 90, h.clock - 1)) missing.push("Less than 90 days of transaction history is available.");
  if (!isCovered(h, h.clock - 14, h.clock - 1)) missing.push("The recent 14-day spending window is incomplete.");
  if (!isCovered(h, h.clock - 28, h.clock - 1)) missing.push("The recent 28-day spending window is incomplete.");
  const outstanding = h.obligations.filter(isUnpaid);
  return {
    balance: currentBalance,
    balanceComplete: Number.isFinite(currentBalance),
    history,
    historyDays: 90,
    upcomingIncome: { day: h.payday, date: calendarDateAt(h, h.payday), amount: h.salary },
    obligations: outstanding,
    overdueObligations: outstanding.filter(o => o.day < h.clock),
    protectedReserve: h.reserve,
    essentialDaily: h.essentialDaily,
    spendingDays: Math.max(0, h.payday - h.clock),
    clock: h.clock,
    currentDate: calendarDateAt(h, h.clock),
    missing,
  };
}

export function financialContextSummary(h: Household) {
  const context = getFinancialContext(h);
  const forecast = forecastCashflow(h);
  return {
    balance: context.balance,
    currentDate: context.currentDate,
    clock: context.clock,
    nextIncome: context.upcomingIncome,
    spendingDays: context.spendingDays,
    protectedReserve: context.protectedReserve,
    essentialDaily: context.essentialDaily,
    outstandingObligations: context.obligations.map(o => ({ amount: o.amount, label: o.label, dueDate: calendarDateAt(h, o.day), overdue: o.day < h.clock })),
    baselineSafeToSpend: forecast.baselineSafeToSpend,
    stressSafeToSpend: forecast.stressSafeToSpend,
    dailyBaseline: forecast.dailyBaseline,
    dailyStress: forecast.dailyStress,
    missingData: context.missing,
    persona: h.persona ? { name: h.persona.name, age: h.persona.age, city: h.persona.city, occupation: h.persona.occupation, synthetic: true } : undefined,
  };
}

export function analyzeSpending(h: Household) {
  const entries = h.entries.filter(e => isVariableExpense(e) && e.day >= h.clock - 28 && e.day < h.clock);
  const recent = entries.filter(e => e.day >= h.clock - 14);
  const prior = entries.filter(e => e.day < h.clock - 14);
  const total = (xs: Transaction[]) => sum(xs.map(e => e.amount));
  const byCategory = (xs: Transaction[]) => {
    const result: Record<string, number> = {};
    for (const entry of xs) result[entry.category] = (result[entry.category] || 0) + entry.amount;
    return result;
  };
  const current = byCategory(recent);
  const previous = byCategory(prior);
  const changes = [...new Set([...Object.keys(previous), ...Object.keys(current)])].map(category => ({
    category,
    recent: current[category] || 0,
    previous: previous[category] || 0,
    change: (current[category] || 0) - (previous[category] || 0),
    evidence: recent.filter(e => e.category === category).map(e => ({ id: e.id, amount: e.amount, day: e.day, date: calendarDateAt(h, e.day), description: e.description })),
  })).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  const drivers = changes.filter(x => x.change > 0).sort((a, b) => b.change - a.change);
  const complete14 = isCovered(h, h.clock - 14, h.clock - 1);
  const complete28 = isCovered(h, h.clock - 28, h.clock - 1);
  return {
    period: { from: h.clock - 28, to: h.clock - 1 },
    recent14: total(recent),
    prior14: total(prior),
    change14: total(recent) - total(prior),
    categoryDrivers: drivers,
    categoryChanges: changes,
    reductionOpportunities: drivers.filter(d => !/(nhà|y tế|thiết yếu|bills|health)/i.test(d.category)).map(d => ({
      category: d.category,
      suggestedReduction: Math.floor(d.change / 2),
      recommendation: `Giảm khoảng ${Math.floor(d.change / 2).toLocaleString("vi-VN")} ₫ cho ${d.category} trong 14 ngày tới.`,
      basis: "Half of the increase against the prior 14-day window",
      evidence: d.evidence,
    })),
    evidenceCount: recent.length,
    missingData: !complete14 || !complete28,
    missingWindows: [!complete14 ? "recent14" : null, !complete28 ? "prior14" : null].filter(Boolean),
  };
}

export function analyzePeriod(h: Household, range: { from: number; to: number }, label = "explicit date range") {
  const selected = h.entries.filter(e => !e.scheduled && e.day >= range.from && e.day <= range.to);
  const expenses = selected.filter(isExpense);
  const byCategory: Record<string, { amount: number; count: number; classifications: Record<string, number> }> = {};
  for (const entry of expenses) {
    const bucket = byCategory[entry.category] ||= { amount: 0, count: 0, classifications: {} };
    bucket.amount += entry.amount;
    bucket.count++;
    const classification = entry.spendClass || "unclassified";
    bucket.classifications[classification] = (bucket.classifications[classification] || 0) + entry.amount;
  }
  const sorted = Object.entries(byCategory).sort((a, b) => b[1].amount - a[1].amount);
  const income = sum(selected.filter(e => e.kind === "income").map(e => e.amount));
  const savingsTransfers = sum(selected.filter(e => e.kind === "transfer_out").map(e => e.amount));
  return {
    periodType: label,
    fromDay: range.from,
    toDay: range.to,
    fromDate: calendarDateAt(h, range.from),
    toDate: calendarDateAt(h, range.to),
    totalExpense: sum(expenses.map(e => e.amount)),
    variableExpense: sum(expenses.filter(isVariableExpense).map(e => e.amount)),
    income,
    savingsTransfers,
    topCategory: sorted[0] ? { category: sorted[0][0], amount: sorted[0][1].amount } : null,
    categories: Object.fromEntries(sorted),
    eventCounts: { expense: expenses.length, income: selected.filter(e => e.kind === "income").length, savingsTransfer: selected.filter(e => e.kind === "transfer_out").length },
  };
}

function percentile(values: number[], p: number): number {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}
function dailyTotals(h: Household, from: number, through: number): number[] {
  const totals = new Map<number, number>();
  for (let day = from; day <= through; day++) totals.set(day, 0);
  for (const entry of h.entries) {
    if (isVariableExpense(entry) && entry.day >= from && entry.day <= through) totals.set(entry.day, (totals.get(entry.day) || 0) + entry.amount);
  }
  return [...totals.values()];
}
function dailyAverage(h: Household, days: number): number {
  const from = h.clock - days;
  const through = h.clock - 1;
  if (!isCovered(h, from, through)) return NaN;
  return sum(dailyTotals(h, from, through)) / days;
}
export interface Forecast {
  dailyBaseline: number;
  dailyStress: number;
  baseline: { trajectory: { day: number; balance: number }[]; minimum: number; minimumBeforePayday: number };
  stress: { trajectory: { day: number; balance: number }[]; minimum: number; minimumBeforePayday: number };
  protectedReserve: number;
  baselineSafeToSpend: number;
  stressSafeToSpend: number;
  totalRemainingBudget: number;
  days: number;
  missing: string[];
}
function projectCashflow(h: Household, rate: number, purchase?: { amount: number; day: number }) {
  const days = Math.max(0, h.payday - h.clock);
  let balance = getFinancialContext(h).balance;
  let minimum = Infinity;
  const trajectory: { day: number; balance: number }[] = [];
  const actualToday = spendAlreadyRecordedToday(h);
  for (let offset = 0; offset < days; offset++) {
    const day = h.clock + offset;
    balance -= sum(obligationsAt(h, day).map(o => o.amount));
    balance -= day === h.clock ? Math.max(0, rate - actualToday) : rate;
    if (purchase?.day === day) balance -= purchase.amount;
    minimum = Math.min(minimum, balance);
    trajectory.push({ day, balance });
  }
  if (minimum === Infinity) minimum = getFinancialContext(h).balance;
  return { trajectory, minimum, minimumBeforePayday: minimum };
}

export function forecastCashflow(h: Household): Forecast {
  const context = getFinancialContext(h);
  const d14 = dailyAverage(h, 14);
  const d28 = dailyAverage(h, 28);
  const baseline = Number.isFinite(d14) && Number.isFinite(d28)
    ? Math.round(d14 * 0.6 + d28 * 0.4)
    : Number.isFinite(d14) ? Math.round(d14) : Number.isFinite(d28) ? Math.round(d28) : NaN;
  const p75 = isCovered(h, h.clock - 28, h.clock - 1)
    ? percentile(dailyTotals(h, h.clock - 28, h.clock - 1), 0.75)
    : NaN;
  const stress = Number.isFinite(baseline) && Number.isFinite(p75) ? Math.max(baseline, p75) : NaN;
  const days = context.spendingDays;
  const b = projectCashflow(h, baseline);
  const s = projectCashflow(h, stress);
  const obligations = context.obligations.filter(o => o.day < h.payday);
  const totalRemainingBudget = Math.max(0, context.balance - sum(obligations.map(o => o.amount)) - h.reserve);
  const missing = [...context.missing];
  if (!Number.isFinite(baseline) && !missing.includes("A complete recent spending window is needed to forecast a baseline.")) missing.push("A complete recent spending window is needed to forecast a baseline.");
  if (!Number.isFinite(stress) && !missing.includes("A complete 28-day spending window is needed to forecast stress.")) missing.push("A complete 28-day spending window is needed to forecast stress.");
  return {
    dailyBaseline: baseline,
    dailyStress: stress,
    baseline: { ...b, minimum: b.minimum },
    stress: { ...s, minimum: s.minimum },
    protectedReserve: h.reserve,
    baselineSafeToSpend: Number.isFinite(b.minimum) && Number.isFinite(baseline) ? Math.max(0, b.minimum - h.reserve) : NaN,
    stressSafeToSpend: Number.isFinite(s.minimum) && Number.isFinite(stress) ? Math.max(0, s.minimum - h.reserve) : NaN,
    totalRemainingBudget,
    days,
    missing,
  };
}

export function simulateSpendingReduction(h: Household, amountPerDay: number) {
  if (!validateAmount(amountPerDay)) throw new Error("Enter a positive daily reduction amount.");
  const forecast = forecastCashflow(h);
  if (!Number.isFinite(forecast.dailyBaseline) || !Number.isFinite(forecast.dailyStress)) throw new Error("Insufficient covered history to simulate a spending reduction.");
  const days = Math.max(0, h.payday - h.clock);
  if (days < 1) throw new Error("There are no spending days left before payday.");
  const todayRemainder = Math.max(0, forecast.dailyBaseline - spendAlreadyRecordedToday(h));
  const expectedTodaySavings = Math.min(amountPerDay, todayRemainder);
  const totalReduction = expectedTodaySavings + amountPerDay * Math.max(0, days - 1);
  const baselineRate = Math.max(0, forecast.dailyBaseline - amountPerDay);
  const stressRate = Math.max(0, forecast.dailyStress - amountPerDay);
  const baseline = projectCashflow(h, baselineRate);
  const stress = projectCashflow(h, stressRate);
  return {
    amountPerDay,
    days,
    totalReduction,
    baselineDailyAfterReduction: baselineRate,
    stressDailyAfterReduction: stressRate,
    baselineMinimumBeforePayday: baseline.minimumBeforePayday,
    stressMinimumBeforePayday: stress.minimumBeforePayday,
    conditionalBaselineSafeToSpend: Math.max(0, baseline.minimumBeforePayday - h.reserve),
    conditionalStressSafeToSpend: Math.max(0, stress.minimumBeforePayday - h.reserve),
    assumption: "Hypothetical reduction in total variable spending; no category-specific daily habit was verified.",
  };
}

function capacityAtPurchase(h: Household, rate: number, day: number): number {
  const projected = projectCashflow(h, rate).trajectory;
  const prior = projected.filter(p => p.day < day);
  const after = projected.filter(p => p.day >= day);
  if (!after.length || prior.some(p => p.balance < h.reserve)) return 0;
  return Math.max(0, Math.floor(Math.min(...after.map(p => p.balance)) - h.reserve));
}

export function simulateDecision(h: Household, input: { description: string; amount: number; day?: number }) {
  if (!validateAmount(input.amount)) throw new Error("Invalid purchase amount");
  if (typeof input.description !== "string" || !input.description.trim() || input.description.length > 160) throw new Error("A valid purchase description is required");
  const day = input.day ?? h.clock;
  if (!Number.isInteger(day) || day < h.clock || day >= h.payday) throw new Error("Purchase date is outside the supported pre-payday forecast horizon");
  const forecast = forecastCashflow(h);
  if (!Number.isFinite(forecast.dailyBaseline) || !Number.isFinite(forecast.dailyStress)) throw new Error("Insufficient covered spending history to simulate this purchase");
  const b = projectCashflow(h, forecast.dailyBaseline, { amount: input.amount, day });
  const s = projectCashflow(h, forecast.dailyStress, { amount: input.amount, day });
  const scenario: Scenario = {
    id: id(),
    description: input.description.trim(),
    amount: input.amount,
    day,
    baselineMinimum: b.minimumBeforePayday,
    stressMinimum: s.minimumBeforePayday,
    createdAt: Date.now(),
  };
  const alternative = (description: string, amount: number) => {
    const base = projectCashflow(h, forecast.dailyBaseline, { amount, day });
    const high = projectCashflow(h, forecast.dailyStress, { amount, day });
    const minimum = Math.min(base.minimumBeforePayday, high.minimumBeforePayday);
    return {
      description,
      amount,
      day,
      date: calendarDateAt(h, day),
      baselineMinimum: base.minimumBeforePayday,
      stressMinimum: high.minimumBeforePayday,
      reserveViolation: minimum < h.reserve,
      shortfall: Math.max(0, -minimum),
    };
  };
  const baselineCapacity = Math.min(input.amount, capacityAtPurchase(h, forecast.dailyBaseline, day));
  const stressCapacity = Math.min(input.amount, capacityAtPurchase(h, forecast.dailyStress, day));
  const alternatives = [
    ...(baselineCapacity > 0 && baselineCapacity < input.amount
      ? [alternative("Giữ dự phòng theo kịch bản cơ sở", baselineCapacity)]
      : []),
    ...(stressCapacity > 0 && stressCapacity < input.amount && stressCapacity !== baselineCapacity
      ? [alternative("Giữ dự phòng cả trong kịch bản căng thẳng", stressCapacity)]
      : []),
  ];
  return {
    scenario,
    baseline: { ...b, safeToSpend: Math.max(0, b.minimumBeforePayday - h.reserve), reserveViolation: b.minimumBeforePayday < h.reserve, shortfall: Math.max(0, -b.minimumBeforePayday) },
    stress: { ...s, safeToSpend: Math.max(0, s.minimumBeforePayday - h.reserve), reserveViolation: s.minimumBeforePayday < h.reserve, shortfall: Math.max(0, -s.minimumBeforePayday) },
    alternatives,
    constraints: { baselineSafePurchaseAmount: baselineCapacity, stressSafePurchaseAmount: stressCapacity, reserve: h.reserve },
  };
}

function unpaidObligationTotal(h: Household): number {
  return sum(h.obligations.filter(o => isUnpaid(o) && o.day < h.payday).map(o => o.amount));
}
function isPlanned(status: GoalPlan["status"]): boolean { return status === "planned" || status === "active"; }
function projectedGoalPath(h: Household, allowance: number, purchase?: GoalPlan["purchase"]) {
  let balance = getFinancialContext(h).balance;
  const actualToday = spendAlreadyRecordedToday(h);
  const trajectory: { day: number; balance: number }[] = [];
  let feasible = true;
  for (let day = h.clock; day < h.payday; day++) {
    balance -= sum(obligationsAt(h, day).map(o => o.amount));
    balance -= day === h.clock ? Math.max(0, allowance - actualToday) : allowance;
    if (purchase?.day === day) balance -= purchase.amount;
    trajectory.push({ day, balance });
    if (balance < h.reserve) feasible = false;
  }
  return { trajectory, feasible };
}

export function proposePlan(h: Household, scenario: Scenario) {
  const days = Math.max(0, h.payday - h.clock);
  if (scenario.day < h.clock || scenario.day >= h.payday) throw new Error("Purchase date is outside the supported pre-payday forecast horizon");
  if (!Number.isInteger(scenario.day) || !validateAmount(scenario.amount)) throw new Error("Invalid purchase scenario");
  if (days <= 0) throw new Error("No days remaining before income");
  const actualToday = spendAlreadyRecordedToday(h);
  const available = getFinancialContext(h).balance - unpaidObligationTotal(h) - h.reserve - scenario.amount + actualToday;
  const allowance = Math.floor(available / days);
  if (allowance < h.essentialDaily) throw new Error("Goal is not feasible while protecting essential daily spending");
  const purchase = { description: scenario.description, amount: scenario.amount, day: scenario.day };
  const { trajectory, feasible } = projectedGoalPath(h, allowance, purchase);
  if (!feasible) throw new Error("Goal is not feasible while protecting the reserve");
  return {
    scenarioId: scenario.id,
    plan: {
      id: id(), scenarioId: scenario.id,
      title: `${scenario.description} · ${scenario.amount.toLocaleString("vi-VN")} ₫`,
      purchase, dailyAllowance: allowance, startDay: h.clock, remainingDays: days,
      status: "needs_confirmation" as const, revision: 0,
    },
    trajectory,
    assumptions: "baseline",
    feasible: true,
  };
}

export function adaptPlan(h: Household) {
  if (!h.plan) return null;
  if (!isPlanned(h.plan.status) && h.plan.status !== "expired") return null;
  const days = Math.max(0, h.payday - h.clock);
  if (h.plan.status === "expired" || h.plan.purchase.day < h.clock) {
    return { planId: h.plan.id, proposedAllowance: null, remainingDays: days, feasible: false, requiresConfirmation: true, expiredPurchase: true, message: "The planned purchase date has passed. Postpone or cancel the goal before recalculating its allowance." };
  }
  if (days === 0) return { planId: h.plan.id, proposedAllowance: null, remainingDays: 0, feasible: false, requiresConfirmation: true, expiredPurchase: false };
  const actualToday = spendAlreadyRecordedToday(h);
  const available = getFinancialContext(h).balance - unpaidObligationTotal(h) - h.reserve - h.plan.purchase.amount + actualToday;
  const allowance = Math.floor(available / days);
  const path = projectedGoalPath(h, Math.max(0, allowance), h.plan.purchase);
  const feasible = allowance >= h.essentialDaily && path.feasible;
  const elapsedDays = Math.max(0, h.clock - h.plan.startDay);
  const actualSinceStart = sum(h.entries.filter(e => isVariableExpense(e) && e.day >= h.plan!.startDay && e.day < h.clock).map(e => e.amount));
  const plannedToDate = h.plan.dailyAllowance * elapsedDays;
  const variance = actualSinceStart - plannedToDate;
  const reason = elapsedDays > 0
    ? `Trong ${elapsedDays} ngày đã qua, chi linh hoạt thực tế là ${actualSinceStart.toLocaleString("vi-VN")} ₫, so với ${plannedToDate.toLocaleString("vi-VN")} ₫ theo mức cho phép trước đó.`
    : actualToday > h.plan.dailyAllowance
      ? `Chi linh hoạt đã ghi hôm nay là ${actualToday.toLocaleString("vi-VN")} ₫, cao hơn mức cho phép trước đó là ${h.plan.dailyAllowance.toLocaleString("vi-VN")} ₫ mỗi ngày.`
      : "Kế hoạch được tính lại theo số dư, các nghĩa vụ sắp tới và khoản dự phòng đã giữ.";
  return { planId: h.plan.id, proposedAllowance: Math.max(0, allowance), previousAllowance: h.plan.dailyAllowance, actualSinceStart, plannedToDate, variance, reason, remainingDays: days, feasible, requiresConfirmation: true, expiredPurchase: false };
}

export function payObligation(h: Household, obligationId: string): Transaction {
  const obligation = h.obligations.find(o => o.id === obligationId);
  if (!obligation) throw new Error("Obligation not found");
  if (!isUnpaid(obligation)) throw new Error("Obligation has already been paid");
  if (!validateAmount(obligation.amount)) throw new Error("Invalid obligation amount");
  const transaction: Transaction = {
    id: id(), day: h.clock, amount: obligation.amount, category: "Hóa đơn",
    description: obligation.label, obligationId: obligation.id, kind: "expense", spendClass: "fixed",
  };
  obligation.status = "paid";
  obligation.paidTransactionId = transaction.id;
  h.entries.push(transaction);
  return transaction;
}

export function advanceSyntheticClock(h: Household, days: number): void {
  if (!Number.isInteger(days) || days < 1 || days > 30 || h.clock + days > h.payday) {
    throw new Error("Clock advance is outside the supported payday horizon");
  }
  h.clock += days;
  if (h.plan && isPlanned(h.plan.status) && h.plan.purchase.day < h.clock) h.plan.status = "expired";
  if (h.historyCoverage) h.historyCoverage.through = Math.max(h.historyCoverage.through, h.clock - 1);
}

export function attachTransactionToGoal(h: Household, transaction: Transaction, goalId: string): void {
  const goal = h.plan;
  if (!goal || goal.id !== goalId) throw new Error("Purchase goal not found in this session");
  if (goal.status !== "planned" && goal.status !== "active") throw new Error("Only a planned purchase goal can be completed");
  if (transaction.kind !== undefined && transaction.kind !== "expense") throw new Error("Only expense transactions can complete a purchase goal");
  if (transaction.scheduled || transaction.obligationId) throw new Error("Scheduled obligations cannot complete a purchase goal");
  if (transaction.amount !== goal.purchase.amount) throw new Error("The transaction amount must match the planned purchase amount");
  if (!Number.isInteger(transaction.day) || transaction.day > h.clock) throw new Error("A purchase transaction cannot be dated in the future");
  if (h.entries.some(entry => entry.goalId === goalId)) throw new Error("A transaction is already linked to this purchase goal");
  const existing = h.entries.find(entry => entry.id === transaction.id);
  if (existing && existing !== transaction) {
    const sameRecord = existing.amount === transaction.amount && existing.day === transaction.day
      && existing.category === transaction.category && existing.description === transaction.description
      && (existing.kind || "expense") === (transaction.kind || "expense");
    if (!sameRecord) throw new Error("Transaction ID already belongs to a different ledger record");
  }
  const linked = existing || transaction;
  if (linked.goalId && linked.goalId !== goalId) throw new Error("Transaction is already linked to another goal");
  linked.goalId = goalId;
  if (!existing) h.entries.push(transaction);
  goal.status = "completed";
}

export function unlinkTransactionFromGoal(h: Household, transaction: Transaction): void {
  if (!transaction.goalId || !h.plan || transaction.goalId !== h.plan.id) return;
  transaction.goalId = undefined;
  if (h.plan.status === "completed") h.plan.status = "planned";
}

export function detachTransactionSideEffects(h: Household, transaction: Transaction): void {
  unlinkTransactionFromGoal(h, transaction);
  if (transaction.obligationId) {
    const obligation = h.obligations.find(o => o.id === transaction.obligationId);
    if (obligation?.paidTransactionId === transaction.id) {
      obligation.status = "unpaid";
      obligation.paidTransactionId = undefined;
    }
  }
}

export function transitionGoal(h: Household, status: "postponed" | "cancelled"): void {
  if (!h.plan || (h.plan.status !== "planned" && h.plan.status !== "active" && h.plan.status !== "expired")) {
    throw new Error("Only a pending or expired purchase goal can be postponed or cancelled");
  }
  h.plan.status = status;
}

export function rescheduleGoal(h: Household, day: number): void {
  if (!h.plan || h.plan.status !== "postponed") throw new Error("Only a postponed purchase goal can be rescheduled");
  if (!Number.isInteger(day) || day < h.clock || day >= h.payday) throw new Error("Purchase date is outside the supported pre-payday forecast horizon");
  h.plan.purchase.day = day;
  h.plan.status = "planned";
}
