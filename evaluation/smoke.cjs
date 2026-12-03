const fs = require('node:fs');
const cases = [
['Hôm nay ăn bún bò hết 50k.','add_expense'],
['Hôm qua đổ xăng 100k.','add_expense'],
['Sửa tiền điện tháng này thành 800k.','update_expense'],
['Xóa khoản trà sữa 35k hôm qua.','delete_expense'],
['Thống kê chi phí ăn uống tuần trước.','stat_expense'],
['Hôm nay ăn trưa 45k, uống cà phê 35k, đổ xăng 20k.','add_expense'],
['Thêm tiền ăn sáng 30k và sửa tiền điện thành 500k.','add_expense,update_expense'],
['Hôm nay mua đồ hết 1 triệu rưỡi.','add_expense'],
['Hôm nay mình đi ăn.','add_expense'],
['Nếu cuối tuần mua đôi giày 800k thì có đủ tiền không?','none']
];
(async()=>{
fs.mkdirSync('evaluation/results',{recursive:true});
fs.writeFileSync('evaluation/datasets/vslim_cases.json',JSON.stringify(cases.map(([utterance,intents],i)=>({id:i+1,utterance,expected_intents:intents.split(',')})),null,2));
let rows=[];
for(const [utterance,expected] of cases){let t=Date.now();try{let r=await fetch(process.env.LLM_PARSE_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({utterance}),signal:AbortSignal.timeout(30000)});let prediction=await r.json();rows.push({utterance,expected_intents:expected.split(','),http_status:r.status,prediction,latency_ms:Date.now()-t,execution:'not run'});}catch(e){rows.push({utterance,error:e.name,latency_ms:Date.now()-t,execution:'blocked'});}}
fs.writeFileSync('evaluation/results/vslim_live.jsonl',rows.map(x=>JSON.stringify(x)).join('\n')+'\n');console.log(JSON.stringify(rows.map(x=>({utterance:x.utterance,intents:x.prediction?.intents,ms:x.latency_ms}))));
})();
