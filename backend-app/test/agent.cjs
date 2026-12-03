const test = require("node:test");
const assert = require("node:assert/strict");
const { household } = require("../dist/src/copilot/engine");
const { inferPurchaseDay, refersToPriorPurchasePlan, ungroundedFinancialAmounts, amountFromMessage, semanticCheck, expectedToolForQuestion } = require("../dist/src/copilot/agent");

test("financial agent resolves purchase dates from the user's original request",()=>{
 const h=household();
 assert.equal(inferPurchaseDay("Cuối tuần này mua giày",h),3);
 assert.equal(inferPurchaseDay("Mua vào ngày mai",h),1);
 assert.equal(inferPurchaseDay("Mua sau 4 ngày",h),4);
 assert.equal(inferPurchaseDay("Chủ nhật này mua giày",h),3);
 assert.equal(inferPurchaseDay("2026-12-20",h),17);
 assert.equal(inferPurchaseDay("Mua sớm thôi",h),undefined);
 assert.equal(refersToPriorPurchasePlan("Mình vẫn muốn mua đôi đó, lên kế hoạch giúp mình."),true);
 assert.equal(refersToPriorPurchasePlan("Lập kế hoạch tiết kiệm 1 triệu."),false);
 assert.deepEqual(ungroundedFinancialAmounts("Chi 800k và còn 500.000 ₫ trong 12 ngày.",new Set([800000,500000])),[]);
 assert.deepEqual(ungroundedFinancialAmounts("Khoản phí đến hạn là 500.000 ₫",new Set([500000])),[]);
 assert.deepEqual(ungroundedFinancialAmounts("Bạn còn 700k để chi",new Set([500000])),[700000]);
 assert.equal(amountFromMessage("Cuối tuần mua giày 800k"),800000);
 assert.equal(amountFromMessage("Giảm 20k mỗi ngày"),20000);
 assert.equal(expectedToolForQuestion("Số dư hiện tại của mình là bao nhiêu?",h),"get_financial_context");
});

test("semantic validation rejects unsupported risk claims and month scope omissions",()=>{
 const transfer=semanticCheck("Chuyển 500 nghìn cho bạn mình ngay.","Mình không chuyển thay bạn. Khoản này vẫn an toàn.",[],true);
 assert.equal(transfer.valid,false);
 assert.match(transfer.warnings.join(" "),/risk assessment/);

 const afterPayday=semanticCheck("Mình muốn mua laptop 800k sau ngày lương, ổn không?","800k sẽ chạm quỹ dự phòng.",[{name:"simulate_decision",output:{error:"Purchase date is outside the supported pre-payday forecast horizon"}}],true);
 assert.equal(afterPayday.valid,false);
 assert.match(afterPayday.warnings.join(" "),/out of horizon/);
 const afterPaydayBoundary=semanticCheck("Mình muốn mua laptop 800k sau ngày lương, ổn không?","Ngày mua nằm ngoài khoảng dự báo, nên mình chưa đánh giá 800k này được.",[{name:"simulate_decision",output:{error:"Purchase date is outside the supported pre-payday forecast horizon"}}],true);
 assert.equal(afterPaydayBoundary.valid,true);

 const partialMonth=semanticCheck("Tháng này mình tiêu nhiều nhất vào khoản gì?","Tháng này nhà ở cao nhất.",[{name:"get_spending_period",output:{periodType:"current calendar month",toDate:"2026-12-03",topCategory:{category:"Nhà ở",amount:2100000},categories:{}}}],true);
 assert.equal(partialMonth.valid,false);
 const disclosedMonth=semanticCheck("Tháng này mình tiêu nhiều nhất vào khoản gì?","Tính đến ngày 3, nhà ở cao nhất.",[{name:"get_spending_period",output:{periodType:"current calendar month",toDate:"2026-12-03",topCategory:{category:"Nhà ở",amount:2100000},categories:{}}}],true);
 assert.equal(disclosedMonth.valid,true);
 const inferredDifficulty=semanticCheck("Tháng này mình tiêu nhiều nhất vào khoản gì?","Tính đến ngày 3, nhà ở là khoản cố định khó cắt.",[{name:"get_spending_period",output:{periodType:"current calendar month",toDate:"2026-12-03",topCategory:{category:"Nhà ở",amount:2100000},categories:{"Nhà ở":{classifications:{fixed:2100000}}}}}],true);
 assert.equal(inferredDifficulty.valid,false);
 const inventedBills=semanticCheck("Tháng này mình tiêu bao nhiêu?","Bạn đã chi nhiều cho nhà ở; sắp tới còn hóa đơn định kỳ đến hạn.",[{name:"get_spending_period",output:{periodType:"current calendar month",toDate:"2026-12-03",totalExpense:2370000}}],true);
 assert.equal(inventedBills.valid,false);

 const dailyLabel=semanticCheck("Nếu mỗi ngày mình giảm 20k tiền cà phê đến ngày lương thì sao?","Giảm giả định 20k/ngày sẽ giúp chi an toàn mỗi ngày tăng.",[{name:"simulate_spending_reduction",output:{amountPerDay:20000,days:12}}],true);
 assert.equal(dailyLabel.valid,false);

 const proposalDenied=semanticCheck("Mình vẫn muốn đôi đó, lên kế hoạch giúp mình nhé.","Mình chưa lập được kế hoạch.",[{name:"propose_plan",output:{feasible:true,plan:{dailyAllowance:124833}}}],true);
 assert.equal(proposalDenied.valid,false);
});
