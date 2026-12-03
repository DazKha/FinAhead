const test = require("node:test");
const assert = require("node:assert/strict");
const { household, getFinancialContext, analyzeSpending, forecastCashflow, simulateDecision, proposePlan, adaptPlan } = require("../dist/src/copilot/engine");

test("hero fixture derives baseline and stress safe-to-spend from 90-day ledger",()=>{
 const h=household(),ctx=getFinancialContext(h),f=forecastCashflow(h);
 assert.equal(ctx.balance,2500000);assert.equal(ctx.history.length,90);assert.equal(ctx.protectedReserve,300000);assert.equal(ctx.essentialDaily,40000);assert.equal(ctx.spendingDays,12);
 assert.equal(f.dailyBaseline,75000);assert.equal(f.dailyStress,95000);assert.equal(f.baseline.minimumBeforePayday,800000);assert.equal(f.stress.minimumBeforePayday,560000);assert.equal(f.baselineSafeToSpend,500000);assert.equal(f.stressSafeToSpend,260000);
 assert.equal(f.days,12);assert.equal(f.baseline.trajectory.length,12);assert.equal(f.baseline.trajectory.at(-1).day,11);
});
test("purchase simulation uses dated purchase and does not mutate financial ledger",()=>{
 const h=household(),before=h.entries.length,sim=simulateDecision(h,{description:"Giày chạy bộ",amount:800000,day:3});
 assert.equal(sim.baseline.minimumBeforePayday,0);assert.equal(sim.stress.minimumBeforePayday,-240000);assert.equal(h.entries.length,before);
 assert.equal(sim.alternatives[0].baselineMinimum,240000);assert.equal(sim.alternatives[0].stressMinimum,0);assert.equal(sim.alternatives[1].stressMinimum,560000);
});
test("goal plan validates full path and adapts after actual spending and next-day advance",()=>{
 const h=household(),sim=simulateDecision(h,{description:"Giày chạy bộ",amount:800000,day:3});h.scenarios[sim.scenario.id]=sim.scenario;
 const proposal=proposePlan(h,sim.scenario);assert.equal(proposal.plan.dailyAllowance,50000);assert.equal(proposal.feasible,true);assert.equal(proposal.trajectory.length,12);
 h.plan={...proposal.plan,status:"active"};h.entries.push({id:"a",day:0,amount:50000,category:"Chi tiêu"},{id:"b",day:0,amount:50000,category:"Chi tiêu"});
 assert.equal(getFinancialContext(h).balance,2400000);h.clock=1;const adapted=adaptPlan(h);assert.equal(adapted.proposedAllowance,45454);assert.equal(adapted.remainingDays,11);assert.equal(adapted.feasible,true);
});
test("spending comparison returns periods, drivers and transaction evidence",()=>{
 const h=household();h.entries.push({id:"new1",day:-1,amount:100000,category:"Ăn uống",description:"Bữa tối"});const a=analyzeSpending(h);
 assert.deepEqual(a.period,{from:-28,to:-1});assert.ok(a.categoryDrivers.some(d=>d.category==="Ăn uống"&&d.evidence.some(e=>e.id==="new1")));
});
test("missing history is explicit and does not produce a fabricated zero-spend forecast",()=>{
 const h=household();h.entries=[];const ctx=getFinancialContext(h),f=forecastCashflow(h);
 assert.match(ctx.missing.join(" "),/90 days/);assert.match(ctx.missing.join(" "),/14-day/);assert.ok(Number.isNaN(f.dailyBaseline));assert.ok(Number.isNaN(f.baselineSafeToSpend));
});
test("multiple same-day transactions remain daily averages rather than transaction averages",()=>{
 const h=household();h.clock=1;h.entries.push({id:"same1",day:0,amount:50000,category:"Ăn uống"},{id:"same2",day:0,amount:50000,category:"Di chuyển"});
 const d14=h.entries.filter(e=>e.day>=-13&&e.day<1).reduce((n,e)=>n+e.amount,0)/14,d28=h.entries.filter(e=>e.day>=-27&&e.day<1).reduce((n,e)=>n+e.amount,0)/28;
 assert.equal(forecastCashflow(h).dailyBaseline,Math.round(d14*.6+d28*.4));
});
test("current-day expenses replace the forecast remainder instead of being charged twice",()=>{
 const h=household();h.entries.push({id:"today-a",day:0,amount:50000,category:"Ăn uống"},{id:"today-b",day:0,amount:50000,category:"Di chuyển"});
 const f=forecastCashflow(h);assert.equal(f.baselineSafeToSpend,475000);assert.equal(f.stressSafeToSpend,255000);
});
