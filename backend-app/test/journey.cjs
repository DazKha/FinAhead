const test = require("node:test");
const assert = require("node:assert/strict");
const base = process.env.DEMO_TEST_URL;
test("isolated VSLIM session completes purchase, plan adaptation and persistence",{skip:!base},async()=>{
 const send=async(path,token,body,method)=>{const r=await fetch(base+path,{method:method||(body?"POST":"GET"),headers:{...(token?{Authorization:"Bearer "+token}:{}),"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json().catch(()=>null)};};
 const open=async()=>{const r=await send("/session",null,{});assert.equal(r.status,200);return r.data.token;};
 const a=await open(),b=await open();let dash=(await send("/dashboard",a)).data;
 assert.equal(dash.balance,2500000);assert.equal(dash.baselineSafeToSpend,500000);assert.equal(dash.stressSafeToSpend,260000);assert.equal(dash.spendingDays,12);
 let result=(await send("/ask",a,{message:"Cuối tuần này mua đôi giày chạy bộ 800k có ổn không?"})).data;const simulation=result.cards.find(x=>x.type==="simulate_decision").data;assert.equal(simulation.baseline.minimumBeforePayday,0);assert.equal(simulation.stress.minimumBeforePayday,-240000);
 result=(await send("/ask",a,{message:"Mình vẫn muốn mua đôi đó, lên kế hoạch giúp mình."})).data;const proposal=result.cards.find(x=>x.type==="propose_plan").data;assert.equal(proposal.plan.dailyAllowance,50000);
 let r=await send("/plans/confirm",a,{scenarioId:proposal.scenarioId,revision:dash.revision,confirmed:true});assert.equal(r.status,200);dash=r.data;assert.equal(dash.plan.dailyAllowance,50000);
 for(const utterance of ["Hôm nay ăn phở hết 50 nghìn","Hôm nay uống cà phê hết 50 nghìn"]){r=await send("/transactions/record",a,{utterance,revision:dash.revision});assert.equal(r.status,200);assert.equal(r.data.added.amount,50000);assert.equal(r.data.prediction.intents.includes("add_expense"),true);dash=r.data.dashboard;}
 r=await send("/clock/advance",a,{revision:dash.revision,days:1});assert.equal(r.status,200);dash=r.data;assert.equal(dash.adaptation.proposedAllowance,45454);assert.equal(dash.adaptation.remainingDays,11);
 r=await send("/plans/adapt",a,{revision:dash.revision,confirmed:true});assert.equal(r.status,200);assert.equal(r.data.plan.dailyAllowance,45454);
 dash=(await send("/dashboard",a)).data;assert.equal(dash.plan.dailyAllowance,45454);assert.equal(dash.entries.filter(e=>e.day===0).reduce((n,e)=>n+e.amount,0),100000);
 const other=(await send("/dashboard",b)).data;assert.equal(other.balance,2500000);assert.equal(other.plan,null);assert.equal(other.clock,0);
 assert.equal((await send("/dashboard","not-a-token")).status,401);
 r=await send("/transactions/record",b,{utterance:"Mua đôi giày 800k có ổn không?",revision:other.revision});assert.equal(r.status,422);assert.equal((await send("/dashboard",b)).data.entries.filter(e=>e.day>=0).length,0);
 const c=await open();let clean=(await send("/dashboard",c)).data;let pending=await send("/transactions/record",c,{revision:clean.revision,utterance:"Hôm nay uống trà sữa"});assert.equal(pending.status,200);assert.equal(pending.data.missing,"amount");clean=pending.data.dashboard;let clarified=await send("/transactions/record",c,{revision:clean.revision,utterance:"45 nghìn"});assert.equal(clarified.status,200);assert.equal(clarified.data.added.amount,45000);clean=clarified.data.dashboard;let tx=await send("/transactions/manual",c,{revision:clean.revision,description:"Test CRUD",amount:25000});assert.equal(tx.status,200);clean=tx.data.dashboard;const id=tx.data.added.id;
 tx=await send("/transactions/"+id,c,{revision:clean.revision,amount:30000},"PUT");assert.equal(tx.status,200);clean=tx.data;
 tx=await send("/transactions/"+id,c,{revision:clean.revision},"DELETE");assert.equal(tx.status,200);assert.ok((await send("/statistics",c)).data.total>0);
});
