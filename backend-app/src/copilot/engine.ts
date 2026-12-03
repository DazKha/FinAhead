/** Deterministic, provider independent finance engine. All money is integer VND. */
export interface Transaction { id: string; day: number; amount: number; category: string; description?: string; scheduled?: boolean }
export interface Obligation { id: string; day: number; amount: number; label: string }
export interface GoalPlan { id: string; scenarioId:string; title: string; purchase: { description: string; amount: number; day: number }; dailyAllowance: number; startDay: number; remainingDays: number; status: "active" | "needs_confirmation"; revision: number }
export interface Household { openingBalance: number; reserve: number; essentialDaily: number; payday: number; salary: number; clock: number; obligations: Obligation[]; entries: Transaction[]; plan?: GoalPlan; conversation: Message[]; scenarios: Record<string, Scenario> }
export interface Message { role: "user" | "assistant"; text: string; card?: unknown }
export interface Scenario { id: string; description: string; amount: number; day: number; baselineMinimum: number; stressMinimum: number; createdAt: number }
const DAY = 86400000;
const id = () => Math.random().toString(36).slice(2, 10);
export const money = (n: number) => Math.round(n);

/** 90 days of deterministic historical ledger entries. */
export function household(): Household {
  const entries: Transaction[] = [];
  for (let d = -90; d < 0; d++) {
    const recentWindow = d >= -28;
    let amount = recentWindow ? (Math.abs(d) % 2 ? 95000 : 55000) : (d % 3 === 0 ? 52000 : 43000);
    entries.push({ id: `fixture-${d}`, day: d, amount, category: d % 4 === 0 ? "Di chuyển" : "Ăn uống", description: d % 4 === 0 ? "Đi lại" : "Bữa ăn" });
  }
  return { openingBalance: 2500000, reserve: 300000, essentialDaily: 40000, payday: 12, salary: 12000000, clock: 0, obligations: [{ id: "bill-1", day: 3, amount: 800000, label: "Hóa đơn điện nước" }], entries, conversation: [], scenarios: {} };
}
export function validateAmount(n: unknown): n is number { return Number.isSafeInteger(n) && (n as number) > 0 && (n as number) <= 1e10; }
export function getFinancialContext(h: Household) {
  const currentBalance = h.openingBalance - h.entries.filter(e => e.day >= 0 && e.day <= h.clock).reduce((s,e)=>s+e.amount,0);
  const history = h.entries.filter(e => !e.scheduled && e.day < h.clock && e.day >= h.clock - 90);
  const missing:string[]=[];if(history.length<90)missing.push("Less than 90 days of transaction history is available.");if(history.filter(e=>e.day>=h.clock-14).length<14)missing.push("The recent 14-day spending window is incomplete.");if(history.filter(e=>e.day>=h.clock-28).length<28)missing.push("The recent 28-day spending window is incomplete.");
  return { balance: currentBalance, balanceComplete: Number.isFinite(currentBalance), history, historyDays: 90, upcomingIncome: { day: h.payday, amount: h.salary }, obligations: h.obligations.filter(o=>o.day >= h.clock), protectedReserve: h.reserve, essentialDaily: h.essentialDaily, spendingDays: Math.max(0,h.payday-h.clock), clock: h.clock, missing };
}
export function analyzeSpending(h: Household) {
  const a = h.entries.filter(e => !e.scheduled && e.day >= h.clock-28 && e.day < h.clock);
  const recent = a.filter(e=>e.day>=h.clock-14), prior=a.filter(e=>e.day<h.clock-14);
  const total=(xs:Transaction[])=>xs.reduce((n,e)=>n+e.amount,0);
  const byCategory=(xs:Transaction[])=>Object.fromEntries([...new Set(xs.map(e=>e.category))].map(c=>[c,xs.filter(e=>e.category===c).reduce((n,e)=>n+e.amount,0)]));
  const current=byCategory(recent), previous=byCategory(prior);
  const drivers=Object.keys(current).map(category=>({category,recent:current[category],previous:previous[category]||0,change:current[category]-(previous[category]||0),evidence:recent.filter(e=>e.category===category).map(e=>({id:e.id,amount:e.amount,day:e.day,description:e.description}))})).filter(x=>x.change>0).sort((x,y)=>y.change-x.change);
  return { period:{from:h.clock-28,to:h.clock-1}, recent14:total(recent), prior14:total(prior), categoryDrivers:drivers, reductionOpportunities:drivers.filter(d=>!/(nhà|y tế|thiết yếu)/i.test(d.category)).map(d=>({category:d.category,suggestedReduction:Math.floor(d.change/2),basis:"Half of the increase against the prior 14-day window",evidence:d.evidence})), evidenceCount:recent.length, missingData:recent.length<14||prior.length<14 };
}
function percentile(values:number[], p:number) { if(!values.length)return 0; const s=[...values].sort((a,b)=>a-b); return s[Math.min(s.length-1,Math.ceil(p*s.length)-1)]; }
function spendAlreadyRecordedToday(h:Household){return h.entries.filter(e=>!e.scheduled&&e.day===h.clock).reduce((s,e)=>s+e.amount,0);}
export interface Forecast { dailyBaseline:number; dailyStress:number; baseline:{trajectory:{day:number,balance:number}[],minimum:number,minimumBeforePayday:number}; stress:{trajectory:{day:number,balance:number}[],minimum:number,minimumBeforePayday:number}; protectedReserve:number; baselineSafeToSpend:number; stressSafeToSpend:number; totalRemainingBudget:number; days:number; missing:string[] }
export function forecastCashflow(h: Household): Forecast {
  const ctx=getFinancialContext(h), history=ctx.history;
  const daily=(days:number)=>{const x=history.filter(e=>e.day>=h.clock-days);return x.length?x.reduce((s,e)=>s+e.amount,0)/days:NaN;};
  const d14=daily(14),d28=daily(28);
  const baseline=Number.isFinite(d14)&&Number.isFinite(d28)?Math.round(d14*.6+d28*.4):Number.isFinite(d14)?Math.round(d14):Number.isFinite(d28)?Math.round(d28):NaN;
  const recent=history.filter(e=>e.day>=h.clock-28); const stress=Math.max(baseline,percentile(recent.map(e=>e.amount),.75));
  const days=ctx.spendingDays, current=ctx.balance;
  const actualToday=spendAlreadyRecordedToday(h);const run=(rate:number)=>{let balance=current,min=Infinity;const trajectory=[] as {day:number,balance:number}[];for(let i=0;i<days;i++){const day=h.clock+i;balance-=h.obligations.filter(o=>o.day===day).reduce((s,o)=>s+o.amount,0);balance-=day===h.clock?Math.max(0,rate-actualToday):rate;min=Math.min(min,balance);trajectory.push({day,balance});}return {trajectory,minimum:min===Infinity?current:min,minimumBeforePayday:min===Infinity?current:min};};
  const b=run(baseline),s=run(stress);
  const obligationTotal=h.obligations.filter(o=>o.day>=h.clock&&o.day<h.payday).reduce((n,o)=>n+o.amount,0);
  const totalRemainingBudget=Math.max(0,current-obligationTotal-h.reserve);
  return {dailyBaseline:baseline,dailyStress:stress,baseline:b,stress:s,protectedReserve:h.reserve,baselineSafeToSpend:Math.max(0,b.minimum-h.reserve),stressSafeToSpend:Math.max(0,s.minimum-h.reserve),totalRemainingBudget,days,missing:ctx.missing};
}
export function simulateDecision(h:Household,input:{description:string;amount:number;day?:number}) {
  if(!validateAmount(input.amount))throw new Error("Invalid purchase amount");
  const day=input.day??h.clock;if(!Number.isInteger(day)||day<h.clock||day>=h.payday)throw new Error("Purchase date must be before next income");
  const baseline=forecastCashflow(h),actualToday=spendAlreadyRecordedToday(h);const project=(rate:number,purchaseAmount:number,purchaseDay:number)=>{let balance=getFinancialContext(h).balance,min=Infinity;const trajectory=[] as {day:number,balance:number}[];for(let d=h.clock;d<h.payday;d++){balance-=h.obligations.filter(o=>o.day===d).reduce((n,o)=>n+o.amount,0);balance-=d===h.clock?Math.max(0,rate-actualToday):rate; if(d===purchaseDay)balance-=purchaseAmount;min=Math.min(min,balance);trajectory.push({day:d,balance});}return {trajectory,minimumBeforePayday:min};};
  const b=project(baseline.dailyBaseline,input.amount,day),s=project(baseline.dailyStress,input.amount,day),sid=id();
  const scenario:Scenario={id:sid,description:input.description,amount:input.amount,day,baselineMinimum:b.minimumBeforePayday,stressMinimum:s.minimumBeforePayday,createdAt:Date.now()};
  const alternative=(description:string,amount:number,purchaseDay:number)=>{const base=project(baseline.dailyBaseline,amount,purchaseDay),high=project(baseline.dailyStress,amount,purchaseDay);return {description,amount,day:purchaseDay,baselineMinimum:base.minimumBeforePayday,stressMinimum:high.minimumBeforePayday,reserveViolation:Math.min(base.minimumBeforePayday,high.minimumBeforePayday)<h.reserve,shortfall:Math.max(0,-Math.min(base.minimumBeforePayday,high.minimumBeforePayday))};};
  return {scenario,baseline:{...b,safeToSpend:Math.max(0,b.minimumBeforePayday-h.reserve),reserveViolation:b.minimumBeforePayday<h.reserve,shortfall:Math.max(0,-b.minimumBeforePayday)},stress:{...s,safeToSpend:Math.max(0,s.minimumBeforePayday-h.reserve),reserveViolation:s.minimumBeforePayday<h.reserve,shortfall:Math.max(0,-s.minimumBeforePayday)},alternatives:[alternative("Chọn phương án tiết kiệm hơn",Math.floor(input.amount*.7),day),alternative("Chờ sau kỳ nhận thu nhập",input.amount,h.payday)]};
}
export function proposePlan(h:Household,scenario:Scenario) {
  const ctx=getFinancialContext(h),days=ctx.spendingDays,obligations=ctx.obligations.filter(o=>o.day<h.payday).reduce((n,o)=>n+o.amount,0);
  if(days<=0)throw new Error("No days remaining before income");
  const available=ctx.balance-obligations-h.reserve-scenario.amount;
  const allowance=Math.floor(available/days);
  if(allowance<h.essentialDaily)throw new Error("Goal is not feasible while protecting essential daily spending");
  // Validate every day in the projected path, including date-specific bills and the goal purchase.
  let balance=ctx.balance;const trajectory=[] as {day:number,balance:number}[];
  for(let d=h.clock;d<h.payday;d++){balance-=h.obligations.filter(o=>o.day===d).reduce((n,o)=>n+o.amount,0);balance-=allowance;if(d===scenario.day)balance-=scenario.amount;trajectory.push({day:d,balance});if(balance<h.reserve)throw new Error("Goal is not feasible while protecting the reserve");}
  return {scenarioId:scenario.id,plan:{id:id(),scenarioId:scenario.id,title:`${scenario.description} · ${scenario.amount.toLocaleString("vi-VN")} ₫`,purchase:{description:scenario.description,amount:scenario.amount,day:scenario.day},dailyAllowance:allowance,startDay:h.clock,remainingDays:days,status:"needs_confirmation" as const,revision:0},trajectory,assumptions:"baseline",feasible:true};
}
export function adaptPlan(h:Household) {if(!h.plan)return null;const ctx=getFinancialContext(h),days=ctx.spendingDays,obligations=ctx.obligations.filter(o=>o.day<h.payday).reduce((n,o)=>n+o.amount,0),available=ctx.balance-obligations-h.reserve-h.plan.purchase.amount,allowance=days>0?Math.floor(available/days):0;let balance=ctx.balance,feasible=allowance>=h.essentialDaily;for(let d=h.clock;d<h.payday;d++){balance-=h.obligations.filter(o=>o.day===d).reduce((n,o)=>n+o.amount,0);balance-=allowance;if(d===h.plan.purchase.day)balance-=h.plan.purchase.amount;if(balance<h.reserve)feasible=false;}return {planId:h.plan.id,proposedAllowance:Math.max(0,allowance),remainingDays:days,feasible,requiresConfirmation:true};}
