from datetime import date,timedelta
from collections import defaultdict,Counter
import json,random,math,statistics
from pathlib import Path
R=random.Random(20261203); D=date(2026,12,3); start=D-timedelta(days=90); out=[]

def add(d,description,amount,category,kind='expense',spend_class='variable',essential=False,channel='QR / ví điện tử',time='12:15'):
    out.append(dict(id=f'tx-{len(out)+1:04}',date=d.isoformat(),day=(d-D).days,time=time,description=description,amount=amount,category=category,kind=kind,spendClass=spend_class,essential=essential,channel=channel,reflectedInOpeningBalance=True))

def pick(xs): return R.choice(xs)
for i in range(90):
 d=start+timedelta(days=i); w=d.weekday(); recent=i>=76
 if d.day==15:
  add(d,'Lương thực nhận tháng '+str(d.month),11000000,'Thu nhập','income','none',channel='Chuyển khoản',time='09:00')
  add(d,'Chuyển sang tài khoản tiết kiệm',3000000,'Tiết kiệm','transfer_out','none',channel='Chuyển khoản',time='09:10')
 if d.day==1: add(d,'Tiền trọ ở ghép tháng '+str(d.month),2100000,'Nhà ở','expense','fixed',True,'Chuyển khoản','08:00')
 if d.day==6: add(d,'Điện nước và wifi phòng trọ',450000,'Hóa đơn','expense','fixed',True,'Chuyển khoản','19:00')
 if d.day==8: add(d,'Gói nghe nhạc',59000,'Đăng ký dịch vụ','expense','fixed',False,'Trích tự động','08:00')
 if d.day==10: add(d,'Gói data điện thoại',90000,'Hóa đơn','expense','fixed',True,'Ví điện tử','08:00')
 if d.day==16: add(d,'Gửi tiền phụ gia đình',600000,'Gia đình','expense','fixed',True,'Chuyển khoản','19:00')
 if w<5:
  if R.random()<.77: add(d,pick(['Bánh mì trứng','Xôi gà','Bún thịt nướng','Bánh bao và sữa đậu nành']),pick([15000,18000,20000,25000,30000]),'Ăn uống',essential=True,time='07:30')
  if R.random()<.88: add(d,pick(['Cơm gà văn phòng','Cơm sườn','Bún bò','Cơm phần','Mì Quảng']),pick([30000,35000,38000,40000,45000,50000]),'Ăn uống',essential=True)
  if R.random()<.80: add(d,'Gửi xe đi làm',5000,'Di chuyển',essential=True,channel='Tiền mặt',time='08:15')
  if R.random() < (.72 if recent else .33): add(d,pick(['Cà phê sữa','Bạc xỉu','Cold brew','Trà sữa cùng đồng nghiệp']),pick([25000,29000,35000,39000,45000,49000]),'Cà phê & đồ uống',time='14:20')
  if R.random() < (.60 if recent else .27): add(d,pick(['Đặt cơm tối giao tận nơi','Đặt bún thịt nướng','Đặt mì trộn qua app','Đặt cơm gà qua app']),pick([49000,55000,59000,65000,79000,89000]),'Đặt đồ ăn',time='19:10')
  elif R.random()<.40: add(d,'Mua đồ nấu bữa tối',pick([20000,25000,30000,35000,40000]),'Thực phẩm',essential=True,time='18:45')
 else:
  if R.random()<.8: add(d,'Đi chợ mua thực phẩm',pick([65000,75000,85000,95000,110000]),'Thực phẩm',essential=True,time='09:20')
  if R.random()<.65: add(d,pick(['Cà phê cuối tuần','Trà trái cây với bạn']),pick([35000,45000,49000,55000,59000]),'Cà phê & đồ uống',time='15:00')
  if R.random()<.55: add(d,pick(['Ăn lẩu chia tiền với bạn','Ăn tối với nhóm bạn','Ăn nướng cuối tuần']),pick([100000,125000,150000,180000,220000]),'Gặp gỡ & giải trí',time='19:30')
  if R.random()<.20: add(d,'Vé xem phim',pick([85000,95000,110000]),'Gặp gỡ & giải trí',time='20:10')
 if i%7==2: add(d,'Đổ xăng xe máy',pick([45000,50000,60000,65000]),'Di chuyển',essential=True,time='18:00')
 if R.random()<.08: add(d,'Xe công nghệ lúc trời mưa',pick([28000,35000,45000,65000]),'Di chuyển',essential=False,time='18:15')
 if i%15==4: add(d,pick(['Dầu gội và kem đánh răng','Nước giặt và đồ dùng phòng','Sữa tắm và giấy vệ sinh']),pick([90000,120000,145000,170000]),'Chăm sóc cá nhân',essential=True,time='18:30')
 if d.isoformat() in {'2026-09-09','2026-10-10','2026-11-11','2026-11-25'}: add(d,pick(['Áo thun đi làm','Phụ kiện điện thoại','Bình nước và tất chạy bộ','Đồ dùng mua trong đợt sale']),pick([169000,199000,249000,319000]),'Mua sắm online','expense','one_off',False,time='21:05')
 if d.isoformat()=='2026-10-24': add(d,'Thay nhớt và bảo dưỡng xe máy',280000,'Di chuyển','expense','one_off',True,time='10:00')
 if d.isoformat()=='2026-11-03': add(d,'Mua quà sinh nhật bạn',240000,'Quà tặng','expense','one_off',False,time='18:00')
 if d.isoformat()=='2026-11-18': add(d,'Mua thuốc cảm và khẩu trang',115000,'Sức khỏe','expense','one_off',True,time='18:15')
# reconcile start and snapshot: opening history wallet balance is chosen explicitly, not hidden adjustment.
out.sort(key=lambda t:(t['date'],t['time'],t['id']))
net=sum(t['amount'] if t['kind']=='income' else -t['amount'] for t in out)
# choose starting wallet balance so initial running balance never negative, and report resulting end.
running=0; low=0
for t in out:
 running+=t['amount'] if t['kind']=='income' else -t['amount'];low=min(low,running)
initial=max(4300000, math.ceil((-low+500000)/100000)*100000)
# model separate additional planned savings transfer only if there is spare liquidity; target is round amount for natural demo.
# choose transfer on Nov 30, when prior historical balance supports it.
pre=initial+net
if pre>4200000:
 extra=math.floor((pre-3600000)/100000)*100000
 add(date(2026,11,30),'Chuyển thêm tiền vào quỹ tiết kiệm cuối tháng',extra,'Tiết kiệm','transfer_out','none',channel='Chuyển khoản',time='21:30')
out.sort(key=lambda t:(t['date'],t['time'],t['id']))
net=sum(t['amount'] if t['kind']=='income' else -t['amount'] for t in out)
opening=initial+net
bal=initial; minbal=bal
for t in out:
 bal+=t['amount'] if t['kind']=='income' else -t['amount']; minbal=min(minbal,bal)
assert bal==opening and minbal>=0,(initial,opening,minbal)
obligations=[dict(id='bill-utilities-dec',day=3,date='2026-12-06',amount=450000,label='Điện nước và wifi phòng trọ',status='unpaid'),dict(id='bill-music-dec',day=5,date='2026-12-08',amount=59000,label='Gói nghe nhạc',status='unpaid'),dict(id='bill-data-dec',day=7,date='2026-12-10',amount=90000,label='Gói data điện thoại',status='unpaid')]
variable=lambda t:t['kind']=='expense' and t['spendClass']=='variable'
byday=defaultdict(int)
for t in out:
 if variable(t):byday[t['day']]+=t['amount']
last14=[byday[d] for d in range(-14,0)];last28=[byday[d] for d in range(-28,0)]
baseline=math.floor((.6*statistics.mean(last14)+.4*statistics.mean(last28))+.5); stress=max(baseline,sorted(last28)[math.ceil(.75*28)-1]); reserve=500000; essential=65000; purchase=800000; bills=sum(x['amount'] for x in obligations)
# Current single-income, all nonnegative spending trajectory is monotonically decreasing pre-payday.
base_min=opening-bills-12*baseline; stress_min=opening-bills-12*stress; allowance=(opening-bills-reserve-purchase)//12
# fixture should have positive baseline safe-to-spend and meaningful trade-off, but purchase may be affordable.
def cats(lo,hi):
 c=defaultdict(int)
 for t in out:
  if variable(t) and lo<=t['day']<hi:c[t['category']]+=t['amount']
 return dict(c)
recent=cats(-14,0); prior=cats(-28,-14)
summary=dict(transactionCount=len(out),expenseCount=sum(t['kind']=='expense' for t in out),incomeCount=sum(t['kind']=='income' for t in out),transferCount=sum(t['kind']=='transfer_out' for t in out),historicalOpeningWalletBalance=initial,historicalIncome=sum(t['amount'] for t in out if t['kind']=='income'),historicalExpenses=sum(t['amount'] for t in out if t['kind']=='expense'),historicalSavingsTransfers=sum(t['amount'] for t in out if t['kind']=='transfer_out'),minimumHistoricalWalletBalance=minbal,openingBalance=opening,variableAverage14=statistics.mean(last14),variableAverage28=statistics.mean(last28),dailyBaseline=baseline,dailyStress=stress,obligationsTotal=bills,baselineMinimum=base_min,stressMinimum=stress_min,baselineSafeToSpend=max(0,base_min-reserve),stressSafeToSpend=max(0,stress_min-reserve),purchaseAmount=purchase,purchaseDay=3,purchaseBaselineMinimum=base_min-purchase,purchaseStressMinimum=stress_min-purchase,goalDailyAllowance=allowance,goalFeasible=allowance>=essential,overspendDay0=220000,adaptedDailyAllowance=(opening-bills-reserve-purchase-220000)//11,adaptedRemainingDays=11,prior14VariableByCategory=prior,recent14VariableByCategory=recent,prior14VariableTotal=sum(prior.values()),recent14VariableTotal=sum(recent.values()))
data=dict(schemaVersion='finahead-research-demo-1.0',dataNature='synthetic, research-informed, not real user or MoMo data',currency='VND',timezone='Asia/Ho_Chi_Minh',seed=20261203,persona=dict(name='Nguyễn Minh Anh (hư cấu)',age=24,city='TP.HCM',occupation='Nhân viên văn phòng mới đi làm',housing='Ở ghép, tự trả phần tiền trọ',netMonthlySalary=11000000,paydayOfMonth=15,savingsBehavior='Chuyển sang tài khoản tiết kiệm riêng; không tính vào số dư chi tiêu',goal='Mua giày chạy bộ 800.000đ'),calendarStart=D.isoformat(),clock=0,historyCoverage=dict(fromDay=-90,throughDay=-1,complete=True),financialProfile=dict(openingBalance=opening,reserve=reserve,essentialDaily=essential,payday=12,salary=11000000,obligations=obligations),historicalTransactions=out,expectedReference=summary,notes=['All historical entries are reflected in openingBalance; do not subtract them again.','Only variable expense transactions enter weighted forecast and daily P75. Fixed, one-off, income, and transfer events are excluded.','History contains completed days only. Use explicit coverage for zero-spend days.','Synthetic amounts are assumptions; not a representative sample.','Preserve original V2 regression fixture separately.'])
folder=Path(__file__).resolve().parent
(folder/'young_professional_90d.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(summary,ensure_ascii=False,indent=2))
