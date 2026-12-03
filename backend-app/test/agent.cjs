const test = require("node:test");
const assert = require("node:assert/strict");
const { household } = require("../dist/src/copilot/engine");
const { inferPurchaseDay } = require("../dist/src/copilot/agent");

test("financial agent resolves purchase dates from the user's original request",()=>{
 const h=household();
 assert.equal(inferPurchaseDay("Cuối tuần này mua giày",h),3);
 assert.equal(inferPurchaseDay("Mua vào ngày mai",h),1);
 assert.equal(inferPurchaseDay("Mua sau 4 ngày",h),4);
 assert.equal(inferPurchaseDay("Mua sớm thôi",h),undefined);
});
