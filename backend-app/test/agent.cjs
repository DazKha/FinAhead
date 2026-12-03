const test = require("node:test");
const assert = require("node:assert/strict");
const { household } = require("../dist/src/copilot/engine");
const { inferPurchaseDay, refersToPriorPurchasePlan, sanitizeFinancialNarrative } = require("../dist/src/copilot/agent");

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
 assert.equal(sanitizeFinancialNarrative("Chi 800k và còn 500.000 ₫ trong 12 ngày."),"Chi khoản tiền và còn khoản tiền trong 12 ngày.");
 assert.equal(sanitizeFinancialNarrative("Dư 0 ₫, thiếu -240.000 ₫."),"Dư khoản tiền, thiếu khoản tiền.");
});
