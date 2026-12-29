import test from 'node:test';
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
import worker,{sanitizeReportHtml,validateSavedReport} from '../src/worker.js';

async function sha(s){
 const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
 return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
const meta=r=>({id:r.id,title:r.title,ticker:r.ticker,companyName:r.company_name,audience:r.audience,
 horizon:r.horizon,rating:r.rating,price:r.price,target:r.target,createdAt:r.created_at,updatedAt:r.updated_at});
class MockDB{
 constructor(users,sessions){this.users=users;this.sessions=sessions;this.reports=new Map();}
 prepare(sql){
  const run=async(args=[])=>this.execute(sql,args,'run');
  const first=async(args=[])=>this.execute(sql,args,'first');
  const all=async(args=[])=>this.execute(sql,args,'all');
  return{run:()=>run(),first:()=>first(),all:()=>all(),
   bind:(...args)=>({run:()=>run(args),first:()=>first(args),all:()=>all(args)})};
 }
 execute(sql,args,mode){
  const q=sql.replace(/\s+/g,' ');
  if(q.startsWith('CREATE TABLE')||q.startsWith('CREATE INDEX')||
     q.startsWith('ALTER TABLE'))return{meta:{changes:0}};
  const sessUser=v=>typeof v==='string'?v:v?.userId;
  const sessRevoked=v=>typeof v==='object'&&v? v.revoked_reason||null:null;
  if(q.includes('SELECT revoked_reason FROM sessions')){
   const v=this.sessions.get(args[0]);
   return v?{revoked_reason:sessRevoked(v)}:null;
  }
  if(q.includes('SELECT u.* FROM sessions')){
   const v=this.sessions.get(args[0]);
   if(!v)return null;
   if(q.includes('revoked_reason IS NULL')&&sessRevoked(v))return null;
   return this.users.get(sessUser(v))||null;
  }
  if(q.startsWith('UPDATE sessions SET revoked_reason')){
   if(q.includes('rowid NOT IN'))return{meta:{changes:0}}; // schema dedupe
   let changes=0;
   for(const[k,v]of this.sessions)
    if(sessUser(v)===args[0]&&!sessRevoked(v)){
     this.sessions.set(k,{userId:args[0],revoked_reason:'signed_in_elsewhere'});
     changes++;}
   return{meta:{changes}};
  }
  if(q.startsWith('INSERT INTO sessions')){
   const[token_hash,user_id]=args;
   // Partial unique index: one active session per user.
   for(const v of this.sessions.values())
    if(sessUser(v)===user_id&&!sessRevoked(v))
     throw new Error('UNIQUE constraint failed: idx_sessions_one_active');
   this.sessions.set(token_hash,{userId:user_id,revoked_reason:null});
   return{meta:{changes:1}};
  }
  if(q.startsWith('DELETE FROM sessions WHERE token_hash')){
   return{meta:{changes:this.sessions.delete(args[0])?1:0}};
  }
  if(q.startsWith('DELETE FROM sessions WHERE user_id')){
   let changes=0;
   for(const[k,v]of[...this.sessions])
    if(sessUser(v)===args[0]){this.sessions.delete(k);changes++;}
   return{meta:{changes}};
  }
  if(q.includes('SELECT COUNT(*) c FROM users WHERE status')){
   return{c:[...this.users.values()].filter(u=>u.status==='pending').length};
  }
  if(q.includes('SELECT COUNT(*) c FROM users'))return{c:this.users.size};
  if(q.startsWith('INSERT INTO users')){
   const[id,name,email,pw_hash,salt,role,status,created_at]=args;
   if([...this.users.values()].some(u=>u.email===email))
    throw new Error('UNIQUE constraint failed: users.email');
   this.users.set(id,{id,name,email,pw_hash,salt,role,status,created_at});
   return{meta:{changes:1}};
  }
  if(q.startsWith('SELECT * FROM users WHERE email')){
   return[...this.users.values()].find(u=>u.email===args[0])||null;
  }
  if(q.startsWith('SELECT id,name,email,role,status,created_at FROM users')){
   return{results:[...this.users.values()]};
  }
  if(q.startsWith('UPDATE users SET status')){
   const u=this.users.get(args[1]);if(u)u.status=args[0];
   return{meta:{changes:u?1:0}};
  }
  if(q.startsWith('DELETE FROM users')){
   const u=this.users.get(args[0]);
   if(u&&u.role==='admin')return{meta:{changes:0}};
   return{meta:{changes:this.users.delete(args[0])?1:0}};
  }
  if(q.startsWith('INSERT INTO saved_reports')){
   const [id,user_id,title,ticker,company_name,audience,horizon,rating,price,target,report_html,state_json,created_at,updated_at]=args;
   this.reports.set(id,{id,user_id,title,ticker,company_name,audience,horizon,rating,price,target,report_html,state_json,created_at,updated_at});
   return{meta:{changes:1}};
  }
  if(q.startsWith('UPDATE saved_reports')){
   const [title,ticker,company_name,audience,horizon,rating,price,target,report_html,state_json,updated_at,id,user_id]=args;
   const row=this.reports.get(id);
   if(!row||row.user_id!==user_id)return{meta:{changes:0}};
   Object.assign(row,{title,ticker,company_name,audience,horizon,rating,price,target,report_html,state_json,updated_at});
   return{meta:{changes:1}};
  }
  if(q.startsWith('DELETE FROM saved_reports')&&args.length===1){
   let changes=0;
   for(const[k,r]of[...this.reports])
    if(r.user_id===args[0]){this.reports.delete(k);changes++;}
   return{meta:{changes}};
  }
  if(q.startsWith('DELETE FROM saved_reports')){
   const [id,user_id]=args;const row=this.reports.get(id);
   if(!row||row.user_id!==user_id)return{meta:{changes:0}};
   this.reports.delete(id);return{meta:{changes:1}};
  }
  if(q.includes('FROM saved_reports')&&q.includes('ORDER BY updated_at DESC')){
   const results=[...this.reports.values()].filter(r=>r.user_id===args[0])
    .sort((a,b)=>b.updated_at-a.updated_at).map(meta);
   return{results};
  }
  if(q.includes('FROM saved_reports')&&q.includes('WHERE id=? AND user_id=?')){
   const row=this.reports.get(args[0]);
   if(!row||row.user_id!==args[1])return null;
   return q.includes('report_html AS reportHtml')
    ?{...meta(row),reportHtml:row.report_html,stateJson:row.state_json}
    :meta(row);
  }
  throw new Error('Unhandled mock SQL: '+q);
 }
}
async function fixture(){
 const users=new Map([
  ['user-1',{id:'user-1',name:'Analyst One',email:'one@example.com',role:'user',status:'approved'}],
  ['user-2',{id:'user-2',name:'Analyst Two',email:'two@example.com',role:'user',status:'approved'}]]);
 const sessions=new Map([[await sha('token-1'),'user-1'],[await sha('token-2'),'user-2']]);
 return{DB:new MockDB(users,sessions)};
}
const payload=(over={})=>({title:'MICROSOFT CORP (MSFT) - Sell-side report - 1 year',ticker:'MSFT',
 companyName:'MICROSOFT CORP',audience:'sell',horizon:1,rating:'Hold (model implied)',price:510,target:540,
 reportHtml:'<article class="report"><h1>Microsoft</h1><p>Draft report.</p></article>',
 state:{snapshot:{company:{ticker:'MSFT',name:'MICROSOFT CORP'},horizon:1,audience:'sell'}},...over});
async function call(env,path,{method='GET',token,body}={}){
 const req=new Request('https://researchdesk.example'+path,{method,
  headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},
  body:body===undefined?undefined:JSON.stringify(body)});
 const res=await worker.fetch(req,env);
 return{status:res.status,data:await res.json()};
}

test('saved reports API is per user: save, list, open, update, delete',async()=>{
 const env=await fixture();
 assert.equal((await call(env,'/api/reports')).status,403);

 const saved=await call(env,'/api/reports',{method:'POST',token:'token-1',body:payload()});
 assert.equal(saved.status,201,JSON.stringify(saved.data));
 assert.ok(saved.data.id);
 assert.equal(saved.data.companyName,'MICROSOFT CORP');

 const ownList=await call(env,'/api/reports',{token:'token-1'});
 assert.equal(ownList.data.length,1);
 assert.equal(ownList.data[0].id,saved.data.id);
 assert.equal((await call(env,'/api/reports',{token:'token-2'})).data.length,0);

 const opened=await call(env,'/api/reports/'+saved.data.id,{token:'token-1'});
 assert.equal(opened.status,200);
 assert.match(opened.data.reportHtml,/Microsoft/);
 assert.equal(opened.data.state.snapshot.company.ticker,'MSFT');
 assert.equal((await call(env,'/api/reports/'+saved.data.id,{token:'token-2'})).status,404);
 assert.equal((await call(env,'/api/reports/'+saved.data.id,{method:'DELETE',token:'token-2'})).status,404);
 assert.equal((await call(env,'/api/reports',{method:'POST',token:'token-2',
  body:payload({id:saved.data.id,title:'Hijacked'})})).status,404);

 const updated=await call(env,'/api/reports',{method:'POST',token:'token-1',
  body:payload({id:saved.data.id,title:'Microsoft updated draft',
   reportHtml:'<article class="report"><h1>Microsoft updated</h1><p>Edited draft.</p></article>'})});
 assert.equal(updated.status,200,JSON.stringify(updated.data));
 assert.equal(updated.data.title,'Microsoft updated draft');
 assert.equal((await call(env,'/api/reports',{token:'token-1'})).data.length,1);

 assert.equal((await call(env,'/api/reports/'+saved.data.id,{method:'DELETE',token:'token-1'})).status,200);
 assert.equal((await call(env,'/api/reports',{token:'token-1'})).data.length,0);
});
test('saved report validation and HTML sanitising',async()=>{
 const env=await fixture();
 assert.equal((await call(env,'/api/reports',{method:'POST',token:'token-1',
  body:payload({audience:'public'})})).status,400);
 assert.match(validateSavedReport(payload({horizon:11})).error,/Horizon/);
 const clean=sanitizeReportHtml('<article onclick="x()"><script>alert(1)</script><a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)></article>');
 assert.doesNotMatch(clean,/script|onclick|onerror|javascript:/i);
});
test('saved reports migration creates table and user index',()=>{
 const sql=readFileSync(new URL('../migrations/0002_saved_reports.sql',import.meta.url),'utf8');
 assert.match(sql,/CREATE TABLE IF NOT EXISTS saved_reports/);
 assert.match(sql,/user_id TEXT NOT NULL/);
 assert.match(sql,/idx_saved_reports_user_updated/);
 assert.doesNotMatch(sql,/\u2014/);
});

import {buildFinancials,edgarSeries} from '../src/worker.js';
const row=(start,end,val,extra={})=>({start,end,val,form:'10-K',fp:'FY',filed:end,accn:'0000000000-26-000001',...extra});
const factsOf=tags=>({facts:{'us-gaap':Object.fromEntries(Object.entries(tags).map(([t,rows])=>[t,{units:{USD:rows}}]))}});

test('EDGAR merges alias tags per period when a company switches tags (NVDA pattern)',()=>{
 const facts=factsOf({
  RevenueFromContractWithCustomerExcludingAssessedTax:[
   row('2020-02-01','2021-01-31',167e9),row('2021-02-01','2022-01-30',26914e6)],
  Revenues:[
   row('2021-02-01','2022-01-30',26914e6),row('2022-01-31','2023-01-29',26974e6),
   row('2023-01-30','2024-01-28',60922e6),row('2024-01-29','2025-01-26',130497e6),
   row('2025-01-27','2026-01-25',215938e6)],
  NetIncomeLoss:[row('2025-01-27','2026-01-25',120067e6)],
  DepreciationDepletionAndAmortization:[row('2025-01-27','2026-01-25',2843e6)],
 });
 const fin=buildFinancials(facts,1045810);
 assert.deepEqual(fin.periodEnds,['2022-01-30','2023-01-29','2024-01-28','2025-01-26','2026-01-25']);
 assert.equal(fin.revenue.at(-1),215938);
 assert.equal(fin.netIncome.at(-1),120067);
 assert.equal(fin.da.at(-1),2843);
 assert.equal(fin.sources.revenue.at(-1).tag,'Revenues');
 assert.equal(fin.sources.revenue.at(-1).derived,false);
});
test('EDGAR rejects quarterly durations and amended filing wins for a period',()=>{
 const facts=factsOf({Revenues:[
  row('2025-01-01','2025-12-31',100e9,{filed:'2026-02-01'}),
  row('2025-10-01','2025-12-31',30e9,{filed:'2026-02-01'}), // Q4 inside 10-K, fp FY
  row('2025-01-01','2025-12-31',101e9,{form:'10-K/A',filed:'2026-03-01'}),
  row('2024-01-01','2024-12-31',90e9,{filed:'2025-02-01'}),
 ]});
 const s=edgarSeries(facts,['Revenues'],'USD','flow');
 assert.equal(s.rows.length,2);
 assert.equal(s.rows.at(-1).val,101e9);
 assert.equal(s.rows.at(-1).form,'10-K/A');
});
test('missing net income, EBIT and D&A are derived from reported components with formula',()=>{
 const facts=factsOf({
  Revenues:[row('2025-01-01','2025-12-31',100e9)],
  GrossProfit:[row('2025-01-01','2025-12-31',60e9)],
  SellingGeneralAndAdministrativeExpense:[row('2025-01-01','2025-12-31',20e9)],
  ResearchAndDevelopmentExpense:[row('2025-01-01','2025-12-31',10e9)],
  IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest:
   [row('2025-01-01','2025-12-31',28e9)],
  IncomeTaxExpenseBenefit:[row('2025-01-01','2025-12-31',6e9)],
  NetIncomeLossAttributableToNoncontrollingInterest:[row('2025-01-01','2025-12-31',1e9)],
  Depreciation:[row('2025-01-01','2025-12-31',3e9)],
  AmortizationOfIntangibleAssets:[row('2025-01-01','2025-12-31',2e9)],
 });
 const fin=buildFinancials(facts,1);
 assert.equal(fin.ebit.at(-1),30000);
 assert.equal(fin.netIncome.at(-1),21000);
 assert.equal(fin.da.at(-1),5000);
 assert.equal(fin.derived.ebit.at(-1),true);
 assert.match(fin.sources.netIncome.at(-1).formula,/Pre-tax income - income tax/);
 assert.equal(fin.sources.da.at(-1).derived,true);
 assert.ok(fin.sources.da.at(-1).components.length>=2);
 assert.deepEqual(fin.dataQuality.missing,['capex']);
});
test('net income falls back to ProfitLoss when NetIncomeLoss stops (MA pattern)',()=>{
 const facts=factsOf({
  Revenues:[row('2024-01-01','2024-12-31',30e9),row('2025-01-01','2025-12-31',32791e6)],
  NetIncomeLoss:[row('2013-01-01','2013-12-31',3116e6)],
  ProfitLoss:[row('2024-01-01','2024-12-31',13e9),row('2025-01-01','2025-12-31',14968e6)],
 });
 const fin=buildFinancials(facts,1141391);
 assert.equal(fin.netIncome.at(-1),14968);
 assert.equal(fin.sources.netIncome.at(-1).tag,'ProfitLoss');
});

import {buildIndiaFinancials} from '../src/worker.js';
test('India financials in INR crore with derived EBIT, D&A, capex and basis-change flag',()=>{
 const qs={quoteSummary:{result:[{
  assetProfile:{sector:'Energy',industry:'Oil & Gas Refining & Marketing'},
  financialData:{operatingMargins:0.1122,totalRevenue:{raw:11990330245120},ebitda:{raw:1868889980928},
   operatingCashflow:{raw:1860580016128},freeCashflow:{raw:118661251072},
   totalDebt:{raw:5020490137600},totalCash:{raw:2603139989504},grossProfits:{raw:3836410068992},
   returnOnEquity:{raw:0.08759}},
  defaultKeyStatistics:{sharesOutstanding:13532538722,bookValue:{raw:697.916},beta:{raw:0.147},lastDividendValue:{raw:6}},
  incomeStatementHistory:{incomeStatementHistory:[
   {endDate:{fmt:'2026-03-31'},totalRevenue:{raw:10572190000000},netIncome:{raw:438510000000}},
   {endDate:{fmt:'2025-03-31'},totalRevenue:{raw:5173490000000},netIncome:{raw:352620000000}},
   {endDate:{fmt:'2024-03-31'},totalRevenue:{raw:5345340000000},netIncome:{raw:420420000000}}]}}]}};
 const f=buildIndiaFinancials(qs,'RELIANCE.NS');
 assert.equal(f.currency,'INR');assert.equal(f.unit,'crore');
 assert.equal(Math.round(f.revenue.at(-1)),1057219);
 assert.equal(Math.round(f.netIncome.at(-1)),43851);
 assert.ok(f.ebit.at(-1)>100000&&f.derived.ebit.at(-1));
 assert.ok(f.da.at(-1)>0&&f.derived.da.at(-1));
 assert.ok(f.capex.at(-1)>0&&f.derived.capex.at(-1));
 assert.ok(Math.abs(f.eps.at(-1)-32.4)<0.1);
 assert.ok(f.basisChange&&/standalone to consolidated/.test(f.basisChange.note));
 assert.ok(f.sources.ebit.at(-1).formula.includes('Operating margin'));
 assert.equal(f.riskFreeRate,0.068);
});

import {dedupeSearch,parseAnnualReport,mergeAnnualReports,INDIA_ANNUAL_REPORTS} from '../src/worker.js';
test('search dedupe: one company, NSE preferred, single-exchange kept',()=>{
 const rows=[
  {ticker:'RELIANCE.BO',name:'Reliance Industries Limited',exchange:'BSE',market:'IN'},
  {ticker:'RELIANCE.NS',name:'Reliance Industries Limited',exchange:'NSE',market:'IN'},
  {ticker:'500001.BO',name:'BSE Only Ltd',exchange:'BSE',market:'IN'},
  {ticker:'ONLYNSE.NS',name:'NSE Only Ltd',exchange:'NSE',market:'IN'},
  {ticker:'GOOGL',name:'Alphabet Inc.',exchange:'NASDAQ',market:'US',cik:1652044},
  {ticker:'GOOG',name:'Alphabet Inc.',exchange:'NASDAQ',market:'US',cik:1652044},
  {ticker:'INFY',name:'Infosys Limited',exchange:'NYSE',market:'US',cik:1067491},
  {ticker:'INFY.NS',name:'Infosys Limited',exchange:'NSE',market:'IN'},
  {ticker:'INFY.BO',name:'Infosys Limited',exchange:'BSE',market:'IN'}];
 const out=dedupeSearch(rows,'reliance');
 const tickers=out.map(x=>x.ticker);
 assert.ok(tickers.includes('RELIANCE.NS')&&!tickers.includes('RELIANCE.BO'));
 assert.ok(tickers.includes('500001.BO'),'BSE-only company kept');
 assert.ok(tickers.includes('ONLYNSE.NS'),'NSE-only company kept');
 assert.strictEqual(tickers.filter(t=>t.startsWith('GOOG')).length,1,'one US listing');
 assert.ok(tickers.includes('INFY.NS')&&!tickers.includes('INFY')&&!tickers.includes('INFY.BO'),
  'home listing wins over ADR and BSE duplicate');
 const exact=dedupeSearch(rows,'goog');
 assert.ok(exact.some(x=>x.ticker==='GOOG'),'exact ticker typed wins its group');
});
test('annual report parser reads consolidated statements in crore',()=>{
 const L=(text,side=0,y=0,page=1)=>({text,side,y,page});
 const lines=[
  L('Consolidated Statement of Profit and Loss',0,700,1),
  L('(₹ in crore)',0,690,1),
  L('Revenue from operations',0,660,1),L('1,000 900',1,660,1),
  L('Other income',0,650,1),L('50 40',1,650,1),
  L('Total income',0,640,1),L('1,050 940',1,640,1),
  L('Finance costs',0,630,1),L('30 25',1,630,1),
  L('Depreciation and amortisation expense',0,620,1),L('80 70',1,620,1),
  L('Profit before tax',0,610,1),L('240 200',1,610,1),
  L('Tax expense',0,600,1),L('60 50',1,600,1),
  L('Profit for the year',0,590,1),L('180 150',1,590,1),
  L('Owners of the parent',0,580,1),L('170 140',1,580,1),
  L('Diluted earnings per share (₹)',0,570,1),L('17.00 14.00',1,570,1),
  L('Consolidated Balance Sheet',0,700,2),
  L('Cash and cash equivalents',0,660,2),L('300 250',1,660,2),
  L('Borrowings',0,650,2),L('400 380',1,650,2),
  L('Lease liabilities',0,640,2),L('20 15',1,640,2),
  L('Total equity',0,630,2),L('900 800',1,630,2),
  L('Non-controlling interest',0,620,2),L('60 50',1,620,2),
  L('Total assets',0,610,2),L('2,000 1,800',1,610,2),
  L('Consolidated Statement of Cash Flows',0,700,3),
  L('Net cash generated from operating activities',0,660,3),L('260 220',1,660,3),
  L('Purchase of property, plant and equipment',0,650,3),L('(120) (100)',1,650,3),
  L('Dividends paid',0,640,3),L('(40) (35)',1,640,3)];
 const ar=parseAnnualReport(lines,2026);
 assert.strictEqual(ar.basis,'consolidated');
 assert.deepStrictEqual(ar.fields.revenue,[1000,900]);
 assert.deepStrictEqual(ar.fields.ownersProfit,[170,140]);
 assert.deepStrictEqual(ar.fields.ebit,[220,185]); // 240+30-50, 200+25-40
 assert.deepStrictEqual(ar.fields.debt,[420,395]);
 assert.deepStrictEqual(ar.fields.capex,[120,100]);
 assert.deepStrictEqual(ar.fields.cfo,[260,220]);
});
test('annual report merge overrides vendor and rejects implausible parse',()=>{
 const fin={years:['2025','2026'],revenue:[900,1000],netIncome:[140,170],
  ebit:[null,null],da:[null,null],capex:[null,null],cfo:[null,null],eps:[null,null],
  interest:[null,null],taxExpense:[null,null],pretaxIncome:[null,null],dividends:[null,null],
  assets:[null,null],currentAssets:[null,null],currentLiabilities:[null,null],
  cashHistory:[null,null],debtHistory:[null,null],equityHistory:[null,null],
  cash:10,debt:20,equity:30,minorities:0,shares:10,netDebt:10,roe:null,
  basisChange:{note:'x'},derived:{ebit:[false,false],da:[false,false],capex:[false,false]},
  sources:{revenue:[null,null],ebit:[null,null],cash:[null],debt:[null],equity:[null],minorities:[null]},
  dataQuality:{missing:[],note:'',basisChange:{note:'x'}}};
 const parsed={basis:'consolidated',years:[2026,2025],
  fields:{revenue:[1010,905],ownersProfit:[175,145],ebit:[230,190],da:[80,70],
   capex:[120,100],cfo:[260,220],eps:[17.5,14.5],cash:[300,250],debt:[420,395],
   equity:[900,800],minorities:[60,50],weightedShares:[10,10]}};
 mergeAnnualReports(fin,[{year:2026,url:'https://example.com/ar.pdf',filed:'2026-08-01',scrip:'500000',parsed}]);
 assert.deepStrictEqual(fin.revenue,[905,1010]);
 assert.deepStrictEqual(fin.ebit,[190,230]);
 assert.strictEqual(fin.cash,300);
 assert.strictEqual(fin.minorities,60);
 assert.strictEqual(fin.basisChange,null);
 assert.ok(fin.annualReport.note.includes('annual report'));
 assert.ok(fin.sources.revenue[1].url.includes('ar.pdf'));
 const bad=structuredClone(fin);
 const badParsed={basis:'consolidated',years:[2026,2025],fields:{revenue:[5,4],ownersProfit:[1,1]}};
 mergeAnnualReports(bad,[{year:2026,url:'u',parsed:badParsed}]);
 assert.deepStrictEqual(bad.revenue,[905,1010],'implausible parse rejected');
});

test('embedded BSE annual report index covers majors without API discovery',()=>{
 for(const [sym,scrip] of [['RELIANCE','500325'],['TCS','532540'],['HDFCBANK','500180'],['INFY','500209']]){
  assert.strictEqual(INDIA_ANNUAL_REPORTS[sym][0],scrip);
  assert.ok(INDIA_ANNUAL_REPORTS[sym][1].some(r=>r[0]===2026&&r[1].endsWith('.pdf')));
 }
 assert.ok(Object.keys(INDIA_ANNUAL_REPORTS).length>=40);
 for(const [scrip,reports] of Object.values(INDIA_ANNUAL_REPORTS)){
  assert.match(scrip,/^\d{6}$/);
  for(const [year,file,filed] of reports){
   assert.ok(year>=2024&&file.endsWith('.pdf')&&/^\d{4}-\d{2}-\d{2}$/.test(filed));
  }
 }
});

import {withDeadline,fetchAnnualReportPdf,extractPdfPages,pdfLines,indiaAnnualReports,
 indiaCompany,_resetAnnualReportMemoryCache,_resetIndiaCaches,ANNUAL_REPORT_RESPONSE_BUDGET_MS,
 ANNUAL_REPORT_MAX_PDF_BYTES} from '../src/worker.js';

// Minimal text-layer PDF: one content stream per page, label column at
// x=50 and value column at x=450, like a two-column statement page.
function makePdf(pages){
 const esc=t=>t.replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
 let objs=[],nextId=1;const pageIds=[];
 for(const lines of pages){
  const content=lines.map(([x,y,text])=>
   `BT /F1 12 Tf 1 0 0 1 ${x} ${y} Tm (${esc(text)}) Tj ET`).join('\n');
  const cid=nextId++,pid=nextId++;
  objs.push([cid,`<< /Length ${content.length} >>\nstream\n${content}\nendstream`]);
  objs.push([pid,`<< /Type /Page /Parent 999 0 R /MediaBox [0 0 612 792] `+
   `/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> `+
   `/Contents ${cid} 0 R >>`]);
  pageIds.push(pid);
 }
 let out='%PDF-1.4\n';
 for(const[id,body]of objs.sort((a,b)=>a[0]-b[0]))out+=`${id} 0 obj\n${body}\nendobj\n`;
 out+='%%EOF\n%'+'x'.repeat(12000)+'\n'; // past the minimum-size guard
 return new TextEncoder().encode(out);
}
const statementPages=()=>[
 [[50,700,'Consolidated Statement of Profit and Loss'],[50,690,'(Rs in crore)'],
  [50,660,'Revenue from operations'],[450,660,'1,000 900'],
  [50,650,'Other income'],[450,650,'50 40'],
  [50,640,'Finance costs'],[450,640,'30 25'],
  [50,630,'Depreciation and amortisation expense'],[450,630,'80 70'],
  [50,620,'Profit before tax'],[450,620,'240 200'],
  [50,610,'Tax expense'],[450,610,'60 50'],
  [50,600,'Profit for the year'],[450,600,'180 150'],
  [50,590,'Owners of the parent'],[450,590,'170 140']],
 [[50,700,'Consolidated Balance Sheet'],
  [50,660,'Cash and cash equivalents'],[450,660,'300 250'],
  [50,650,'Borrowings'],[450,650,'400 380'],
  [50,640,'Total equity'],[450,640,'900 800'],
  [50,630,'Total assets'],[450,630,'2,000 1,800']],
 [[50,700,'Consolidated Statement of Cash Flows'],
  [50,660,'Net cash generated from operating activities'],[450,660,'260 220'],
  [50,650,'Purchase of property, plant and equipment'],[450,650,'(120) (100)']]];
const fillerPages=n=>Array.from({length:n},(_,i)=>[[50,700,'Notes to accounts filler '+(i+1)]]);

test('deadline race falls back instead of hanging (simulated timeout)',async()=>{
 const started=Date.now();
 const out=await withDeadline(new Promise(()=>{}),30,'vendor-fallback');
 assert.equal(out,'vendor-fallback');
 assert.ok(Date.now()-started<1000,'returned promptly');
 assert.equal(await withDeadline(Promise.resolve(42),1000,'x'),42);
 assert.equal(ANNUAL_REPORT_RESPONSE_BUDGET_MS,1900);
 assert.ok(ANNUAL_REPORT_MAX_PDF_BYTES<=24e6);
});
test('annual PDF fetch times out even when network ignores abort',async()=>{
 const realFetch=globalThis.fetch;
 globalThis.fetch=()=>new Promise(()=>{}); // hangs, ignores signal
 try{
  const stats={};const started=Date.now();
  const out=await fetchAnnualReportPdf({year:2026,file:'x.pdf',filed:'2026-01-01'},'500325',
   {timeoutMs:40,stats});
  assert.equal(out,null);
  assert.equal(stats.reason,'timeout');
  assert.ok(Date.now()-started<1000);
 }finally{globalThis.fetch=realFetch;}
});
test('annual PDF size cap rejects declared and streamed oversize',async()=>{
 const realFetch=globalThis.fetch;
 try{
  globalThis.fetch=async()=>new Response(new Uint8Array(20000),
   {headers:{'content-length':'99000000'}});
  let stats={};
  assert.equal(await fetchAnnualReportPdf({year:2026,file:'x.pdf'},'1',
   {timeoutMs:1000,maxBytes:1e6,stats}),null);
  assert.equal(stats.reason,'too-large');
  globalThis.fetch=async()=>new Response(new Uint8Array(20000));
  stats={};
  assert.equal(await fetchAnnualReportPdf({year:2026,file:'x.pdf'},'1',
   {timeoutMs:1000,maxBytes:5000,stats}),null);
  assert.equal(stats.reason,'too-large');
 }finally{globalThis.fetch=realFetch;}
});
test('PDF extractor parses statement pages only and stops before notes',async()=>{
 const bytes=makePdf([...statementPages(),...fillerPages(30)]);
 const stats={};
 const pages=await extractPdfPages(bytes,{stats,deadline:Date.now()+5000});
 assert.equal(stats.totalPages,33);
 assert.equal(stats.stoppedEarly,true);
 assert.ok(stats.pagesScanned<=5,'scanned '+stats.pagesScanned+' of 33 pages');
 const parsed=parseAnnualReport(pdfLines(pages),2026);
 assert.deepEqual(parsed.fields.revenue,[1000,900]);
 assert.deepEqual(parsed.fields.capex,[120,100]);
 // Expired deadline and size cap return immediately, never hang.
 const expiredStats={};
 assert.deepEqual(await extractPdfPages(bytes,{stats:expiredStats,deadline:Date.now()-1}),[]);
 assert.equal(expiredStats.expired,true);
 assert.deepEqual(await extractPdfPages(bytes,{maxBytes:10}),[]);
});
class MockCacheDB{
 constructor(){this.rows=new Map();}
 prepare(sql){
  const run=async(args=[])=>this.execute(sql,args,'run');
  const first=async(args=[])=>this.execute(sql,args,'first');
  return{run:()=>run(),first:()=>first(),
   bind:(...args)=>({run:()=>run(args),first:()=>first(args)})};
 }
 execute(sql,args,mode){
  const q=sql.replace(/\s+/g,' ');
  if(q.startsWith('CREATE TABLE'))return{meta:{changes:0}};
  if(q.includes('FROM annual_report_cache')){
   const r=this.rows.get(args[0]);if(!r)return null;
   return{status:r.status,parsed_json:r.parsed_json,retry_after:r.retry_after,
    url:r.url,filed:r.filed,scrip:r.scrip,report_year:r.report_year};
  }
  if(q.includes('FROM india_company_cache')){
   const r=this.rows.get('india:'+args[0]);if(!r)return null;
   return{payload_json:r.payload_json};
  }
  if(q.startsWith('INSERT INTO india_company_cache')){
   const[symbol,payload_json,updated_at]=args;
   this.rows.set('india:'+symbol,{symbol,payload_json,updated_at});
   return{meta:{changes:1}};
  }
  if(q.startsWith('INSERT INTO annual_report_cache')){
   const[cache_key,symbol,scrip,report_year,file,url,filed,status,parsed_json,
    retry_after,created_at,updated_at]=args;
   this.rows.set(cache_key,{cache_key,symbol,scrip,report_year,file,url,filed,
    status,parsed_json,retry_after,created_at,updated_at});
   return{meta:{changes:1}};
  }
  throw new Error('Unhandled mock SQL: '+q);
 }
}
test('parsed annual reports cache in D1 and later loads skip the PDF',async()=>{
 const realFetch=globalThis.fetch;const db=new MockCacheDB();
 const pdf=makePdf([...statementPages(),...fillerPages(3)]);
 let fetches=0;
 globalThis.fetch=async()=>{fetches++;return new Response(pdf.slice());};
 try{
  _resetAnnualReportMemoryCache();
  const first=await indiaAnnualReports('RELIANCE.NS',{},{db,budgetMs:5000,bypassStatic:true});
  assert.equal(first.length,2);
  assert.equal(first[0].parsed.fields.revenue[0],1000);
  assert.equal([...db.rows.values()].filter(r=>r.status==='parsed').length,2);
  const afterFirst=fetches;
  _resetAnnualReportMemoryCache(); // force D1 path, not memory
  globalThis.fetch=async()=>{fetches++;throw new Error('network down');};
  const second=await indiaAnnualReports('RELIANCE.NS',{},{db,budgetMs:5000,bypassStatic:true});
  assert.equal(second.length,2,'served from D1 cache');
  assert.equal(fetches,afterFirst,'no PDF fetch on cached load');
 }finally{globalThis.fetch=realFetch;_resetAnnualReportMemoryCache();}
});
test('slow annual PDF is negative-cached so loads stop waiting on it',async()=>{
 const realFetch=globalThis.fetch;const db=new MockCacheDB();
 const fetched=[];
 globalThis.fetch=(url,opts)=>{fetched.push(String(url));
  return new Promise((_,rej)=>{opts?.signal?.addEventListener('abort',
   ()=>rej(new Error('aborted')));});};
 try{
  _resetAnnualReportMemoryCache();
  const started=Date.now();
  const out=await indiaAnnualReports('TCS.NS',{},{db,budgetMs:600,bypassStatic:true});
  assert.deepEqual(out,[]);
  assert.ok(Date.now()-started<2500,'bounded by work budget');
  assert.ok([...db.rows.values()].some(r=>r.status==='failed'&&r.retry_after>Date.now()));
  const firstFile=fetched[0];
  _resetAnnualReportMemoryCache();
  await indiaAnnualReports('TCS.NS',{},{db,budgetMs:600,bypassStatic:true});
  assert.ok(!fetched.slice(1).includes(firstFile),
   'negative-cached file is not refetched');
 }finally{globalThis.fetch=realFetch;_resetAnnualReportMemoryCache();}
});
test('RELIANCE load returns vendor summary when annual PDF hangs',async()=>{
 const realFetch=globalThis.fetch;
 const qs={quoteSummary:{result:[{
  assetProfile:{sector:'Energy',industry:'Oil and Gas'},
  financialData:{operatingMargins:0.11,ebitda:{raw:1.8e12},operatingCashflow:{raw:1.8e12},
   freeCashflow:{raw:1.1e11},totalDebt:{raw:5e12},totalCash:{raw:2.6e12}},
  defaultKeyStatistics:{sharesOutstanding:13532538722,bookValue:{raw:697.9},beta:{raw:0.15}},
  incomeStatementHistory:{incomeStatementHistory:[
   {endDate:{fmt:'2026-03-31'},totalRevenue:{raw:10572190000000},netIncome:{raw:438510000000}},
   {endDate:{fmt:'2025-03-31'},totalRevenue:{raw:5173490000000},netIncome:{raw:352620000000}}]}}]}};
 globalThis.fetch=(url,opts)=>{
  const u=String(url);
  if(u.includes('bseindia.com')) // annual PDF hangs until aborted
   return new Promise((_,rej)=>{opts?.signal?.addEventListener('abort',
    ()=>rej(new Error('aborted')));});
  if(u.includes('/chart/'))return Promise.resolve(Response.json({chart:{result:[{meta:
   {longName:'Reliance Industries Limited',regularMarketPrice:1236,fullExchangeName:'NSE'}}]}}));
  if(u.includes('fc.yahoo.com'))return Promise.resolve(new Response('',{headers:{'set-cookie':'a=b; Path=/'}}));
  if(u.includes('getcrumb'))return Promise.resolve(new Response('crumb'));
  if(u.includes('quoteSummary'))return Promise.resolve(Response.json(qs));
  return Promise.reject(new Error('unexpected '+u));
 };
 let background=null;
 const ctx={waitUntil:p=>{background=p;}};
 try{
  _resetAnnualReportMemoryCache();
  const started=Date.now();
  const company=await indiaCompany('RELIANCE.NS',{},ctx,
   {responseBudgetMs:300,workBudgetMs:700,bypassStatic:true});
  const elapsed=Date.now()-started;
  assert.ok(elapsed<2500,'returned in '+elapsed+'ms, never hung');
  assert.equal(company.ticker,'RELIANCE.NS');
  assert.ok(company.revenue.at(-1)>1000000,'vendor figures present');
  assert.equal(company.annualReportPending,true);
  assert.match(company.dataQuality.note,/vendor summary is shown first/);
  assert.ok(background,'background parse handed to waitUntil');
  await background; // bounded work budget, then it settles
 }finally{globalThis.fetch=realFetch;_resetAnnualReportMemoryCache();}
});

import {INDIA_STATIC,INDIA_STATIC_GENERATED_AT} from '../src/india-static.js';
test('static India data covers every embedded company with sources',()=>{
 assert.match(INDIA_STATIC_GENERATED_AT,/^\d{4}-\d{2}-\d{2}/);
 for(const sym of Object.keys(INDIA_ANNUAL_REPORTS)){
  const e=INDIA_STATIC[sym];
  assert.ok(e,sym+' in static data');
  assert.equal(e.scrip,INDIA_ANNUAL_REPORTS[sym][0]);
  assert.ok(e.fin?.revenue?.length,sym+' vendor snapshot');
  for(const r of e.reports){
   assert.match(r.url,/bseindia\.com\/xml-data\/corpfiling\/AttachHis\/.+\.pdf$/);
   assert.ok(r.parsed?.fields&&Object.keys(r.parsed.fields).length,sym+' parsed fields');
  }
 }
 const majors=['RELIANCE','TCS','HDFCBANK','INFY'];
 for(const sym of majors){
  assert.ok(INDIA_STATIC[sym].reports.length,sym+' annual report pre-parsed');
  assert.equal(INDIA_STATIC[sym].crossCheck?.ok,true,sym+' vendor cross-check');
 }
 assert.ok(INDIA_STATIC.RELIANCE.reports[0].parsed.fields.revenue[0]>1000000);
});
test('embedded India majors load from static data in under 1s, no PDF fetch',async()=>{
 const realFetch=globalThis.fetch;
 const fetched=[];
 globalThis.fetch=(url)=>{
  const u=String(url);fetched.push(u);
  if(u.includes('bseindia.com')||u.includes('quoteSummary')||u.includes('getcrumb'))
   return Promise.reject(new Error('must not fetch '+u));
  if(u.includes('/chart/'))return Promise.resolve(Response.json({chart:{result:[{meta:
   {regularMarketPrice:1234.5,fullExchangeName:'NSE'}}]}}));
  return Promise.reject(new Error('unexpected '+u));
 };
 try{
  for(const sym of ['RELIANCE','TCS','HDFCBANK','INFY']){
   const started=Date.now();
   const company=await indiaCompany(sym+'.NS',{});
   const elapsed=Date.now()-started;
   assert.ok(elapsed<1000,sym+' loaded in '+elapsed+'ms');
   assert.equal(company.staticData,true);
   assert.equal(company.price,1234.5,'live price');
   assert.ok(company.revenue.at(-1)>0&&company.netIncome.at(-1)!=null,sym+' figures');
   assert.ok(company.annualReport,sym+' annual report sourcing');
   assert.ok(company.filings[0].url.includes('bseindia.com'),sym+' source link');
   assert.equal(company.annualReportPending,undefined);
  }
  assert.ok(fetched.every(u=>u.includes('/chart/')),'only price fetched: '+fetched);
 }finally{globalThis.fetch=realFetch;}
});
test('static India load stays under 1s even when price feed hangs',async()=>{
 const realFetch=globalThis.fetch;
 globalThis.fetch=()=>new Promise(()=>{}); // hangs, ignores abort
 try{
  const started=Date.now();
  const company=await indiaCompany('RELIANCE.NS',{});
  const elapsed=Date.now()-started;
  assert.ok(elapsed<1000,'returned in '+elapsed+'ms');
  assert.ok(company.price>0,'snapshot price fallback');
  assert.match(company.priceSource,/Snapshot price/);
  assert.ok(company.revenue.at(-1)>1000000,'annual report revenue present');
 }finally{globalThis.fetch=realFetch;}
});

// Non-embedded India (SUZLON class): vendor summary first inside the
// response budget, annual report only in the background, never a hang.
function mockIndiaFetch({qsStatus=200,hangQs=false}={}){
 const calls=[];
 const qsFor=sym=>({quoteSummary:{result:[{
  price:{longName:sym+' Limited',regularMarketPrice:{raw:30.86}},
  assetProfile:{sector:'Industrials',industry:'Electrical Equipment'},
  financialData:{operatingMargins:0.16,ebitda:{raw:3e10},operatingCashflow:{raw:2e10},
   freeCashflow:{raw:1e10},totalDebt:{raw:5e10},totalCash:{raw:1e10}},
  defaultKeyStatistics:{sharesOutstanding:13747157211,bookValue:{raw:12},beta:{raw:1.2}},
  summaryDetail:{marketCap:{raw:4.24e11}},
  incomeStatementHistory:{incomeStatementHistory:[
   {endDate:{fmt:'2026-03-31'},totalRevenue:{raw:167318400000},netIncome:{raw:1e10}},
   {endDate:{fmt:'2025-03-31'},totalRevenue:{raw:108897400000},netIncome:{raw:7e9}},
   {endDate:{fmt:'2024-03-31'},totalRevenue:{raw:64968400000},netIncome:{raw:3e9}},
   {endDate:{fmt:'2023-03-31'},totalRevenue:{raw:0},netIncome:{raw:0}}]}}]}});
 let qsAttempts=0;
 const fetchMock=(url,opts)=>{
  const u=String(url);calls.push(u);
  if(u.includes('bseindia.com')) // annual discovery/PDF hangs until aborted
   return new Promise((_,rej)=>{opts?.signal?.addEventListener('abort',
    ()=>rej(new Error('aborted')));});
  if(u.includes('fc.yahoo.com'))return Promise.resolve(new Response('',
   {headers:{'set-cookie':'A3=abc; Path=/; Secure'}}));
  if(u.includes('getcrumb'))return Promise.resolve(new Response('crumb123'));
  if(u.includes('quoteSummary')){
   if(hangQs)return new Promise(()=>{}); // hangs, ignores abort
   qsAttempts++;
   if(qsStatus===401&&qsAttempts<=2) // both raced hosts reject first crumb
    return Promise.resolve(Response.json(
     {finance:{result:null,error:{code:'Unauthorized',description:'Invalid Crumb'}}},
     {status:401}));
   const sym=decodeURIComponent(u.split('quoteSummary/')[1].split('?')[0]);
   return Promise.resolve(Response.json(qsFor(sym)));
  }
  if(u.includes('/chart/'))return Promise.resolve(Response.json({chart:{result:[{meta:
   {longName:'Suzlon Energy Limited',regularMarketPrice:30.86,fullExchangeName:'NSE'}}]}}));
  return Promise.reject(new Error('unexpected '+u));
 };
 return{fetchMock,calls};
}
test('SUZLON non-embedded load returns vendor summary fast, annual in background',async()=>{
 const realFetch=globalThis.fetch;
 const {fetchMock,calls}=mockIndiaFetch();
 globalThis.fetch=fetchMock;
 let background=[];
 const ctx={waitUntil:p=>background.push(p)};
 try{
  _resetIndiaCaches();
  const started=Date.now();
  const company=await indiaCompany('SUZLON.NS',{},ctx);
  const elapsed=Date.now()-started;
  assert.ok(elapsed<2000,'returned in '+elapsed+'ms');
  assert.equal(company.name,'Suzlon Energy Limited');
  assert.equal(company.price,30.86);
  assert.deepEqual(company.years,['2024','2025','2026'],'zero vendor year dropped');
  assert.ok(company.revenue.at(-1)>16000,'vendor revenue present');
  assert.equal(company.annualReportPending,true);
  assert.match(company.dataQuality.note,/vendor summary is shown first/);
  assert.ok(background.length,'background annual/cache handed to waitUntil');
  assert.ok(!calls.some(u=>u.includes('bseindia.com')),
   'annual parse not started before the response returned');
  // Second load: memory vendor cache, no crumb or quoteSummary refetch.
  const before=calls.length;
  const t2=Date.now();
  const again=await indiaCompany('SUZLON.NS',{},ctx);
  assert.ok(Date.now()-t2<1000,'cached load fast');
  assert.equal(again.vendorCached,true);
  assert.ok(!calls.slice(before).some(u=>u.includes('quoteSummary')||u.includes('getcrumb')),
   'no vendor refetch on cached load');
 }finally{globalThis.fetch=realFetch;_resetIndiaCaches();}
});
test('10 non-embedded India companies each load vendor summary under 2s',async()=>{
 const realFetch=globalThis.fetch;
 const {fetchMock}=mockIndiaFetch();
 globalThis.fetch=fetchMock;
 const ctx={waitUntil:()=>{}};
 try{
  _resetIndiaCaches();
  for(const sym of ['IDEA','YESBANK','IRFC','NHPC','PAYTM','TATAPOWER',
   'ADANIGREEN','DMART','PIDILITIND','ZYDUSLIFE']){
   const started=Date.now();
   const company=await indiaCompany(sym+'.NS',{},ctx);
   const elapsed=Date.now()-started;
   assert.ok(elapsed<2000,sym+' returned in '+elapsed+'ms');
   assert.ok(company.revenue.at(-1)>0&&company.price>0,sym+' vendor figures');
   assert.equal(company.annualReportPending,true,sym+' annual in background');
  }
 }finally{globalThis.fetch=realFetch;_resetIndiaCaches();}
});
test('invalid Yahoo crumb is refreshed once within budget',async()=>{
 const realFetch=globalThis.fetch;
 const {fetchMock,calls}=mockIndiaFetch({qsStatus:401});
 globalThis.fetch=fetchMock;
 try{
  _resetIndiaCaches();
  const started=Date.now();
  const company=await indiaCompany('SUZLON.NS',{},{waitUntil:()=>{}});
  assert.ok(Date.now()-started<2000,'returned within budget');
  assert.ok(company.revenue.at(-1)>16000,'vendor figures after crumb refresh');
  assert.ok(calls.filter(u=>u.includes('getcrumb')).length>=2,'crumb refreshed');
 }finally{globalThis.fetch=realFetch;_resetIndiaCaches();}
});
test('hanging vendor feed falls back to stale D1 cache, never hangs',async()=>{
 const realFetch=globalThis.fetch;
 const db=new MockCacheDB();
 const {fetchMock}=mockIndiaFetch();
 globalThis.fetch=fetchMock;
 try{
  _resetIndiaCaches();
  const bg=[];const first=await indiaCompany('SUZLON.NS',{DB:db},
   {waitUntil:p=>bg.push(p)});
  assert.ok(first.revenue.at(-1)>16000);
  await bg[0]; // vendor cache write is deferred past the response
  // Age the cache past freshness, clear memory, then hang Yahoo.
  const row=db.rows.get('india:SUZLON.NS');
  assert.ok(row,'vendor summary written to D1 cache');
  const payload=JSON.parse(row.payload_json);
  payload.vendorAt=Date.now()-48*3600e3;
  row.payload_json=JSON.stringify(payload);
  _resetIndiaCaches();
  globalThis.fetch=mockIndiaFetch({hangQs:true}).fetchMock;
  const started=Date.now();
  const company=await indiaCompany('SUZLON.NS',{DB:db},{waitUntil:()=>{}});
  const elapsed=Date.now()-started;
  assert.ok(elapsed<2500,'returned in '+elapsed+'ms, never hung');
  assert.equal(company.vendorCached,true);
  assert.ok(company.revenue.at(-1)>16000,'stale cached figures shown');
  assert.match(company.dataQuality.note,/cached summary is shown/);
 }finally{globalThis.fetch=realFetch;_resetIndiaCaches();}
});

test('cold load with hanging crumb handshake and vendor feed fails fast',async()=>{
 const realFetch=globalThis.fetch;
 globalThis.fetch=(url)=>{
  const u=String(url);
  if(u.includes('/chart/'))return Promise.resolve(Response.json({chart:{result:[{meta:
   {longName:'Suzlon Energy Limited',regularMarketPrice:30.86,fullExchangeName:'NSE'}}]}}));
  return new Promise(()=>{}); // fc/getcrumb/quoteSummary/BSE hang, ignore abort
 };
 try{
  _resetIndiaCaches();
  const started=Date.now();
  await assert.rejects(indiaCompany('SUZLON.NS',{},{waitUntil:()=>{}}),
   /No annual financials|taking too long/);
  const elapsed=Date.now()-started;
  assert.ok(elapsed<2800,'hard deadline held: '+elapsed+'ms');
 }finally{globalThis.fetch=realFetch;_resetIndiaCaches();}
});
test('hanging D1 cache read does not stall a cold India load',async()=>{
 const realFetch=globalThis.fetch;
 const {fetchMock}=mockIndiaFetch();
 globalThis.fetch=fetchMock;
 const hangingDb={prepare:()=>({bind:()=>({first:()=>new Promise(()=>{}),
  run:()=>new Promise(()=>{})}),run:()=>new Promise(()=>{})})};
 try{
  _resetIndiaCaches();
  const started=Date.now();
  const company=await indiaCompany('SUZLON.NS',{DB:hangingDb},{waitUntil:()=>{}});
  const elapsed=Date.now()-started;
  assert.ok(elapsed<2300,'returned in '+elapsed+'ms despite hanging D1');
  assert.ok(company.revenue.at(-1)>16000,'vendor figures present');
 }finally{globalThis.fetch=realFetch;_resetIndiaCaches();}
});

import {deriveFinancials} from '../src/worker.js';
test('derivation engine: exact identities then labelled ratio estimates, never NA if calculable',()=>{
 const fin=deriveFinancials({market:'IN',years:['2023','2024','2025','2026'],
  periodEnds:['2023-03-31','2024-03-31','2025-03-31','2026-03-31'],
  revenue:[1000,1100,1200,1300],netIncome:[100,110,120,130],
  ebit:[null,null,null,260],da:[null,null,null,65],capex:[null,null,null,130],
  cfo:[null,null,null,195],grossProfit:[null,null,null,520],eps:[null,null,null,null],
  shares:10,derived:{},sources:{},dataQuality:{derived:[],missing:[]}});
 // History estimated from median reported margins (EBIT 20%, D&A 5%, capex 10%).
 assert.equal(fin.ebit[0],200);assert.equal(fin.da[0],50);assert.equal(fin.capex[0],100);
 assert.equal(fin.estimated.ebit[0],true);assert.equal(fin.estimated.ebit[3],false);
 assert.match(fin.sources.ebit[0].formula,/Estimated: median reported EBIT margin/);
 assert.equal(fin.eps[0],10);
 assert.deepEqual(fin.dataQuality.missing,[]);
 // Exact identity: NI from pre-tax/tax, D&A from EBITDA-EBIT, capex CFO-FCF.
 const exact=deriveFinancials({years:['2026'],periodEnds:['2026-03-31'],revenue:[1000],
  pretaxIncome:[200],taxExpense:[50],interest:[20],ebitda:[300],cfo:[180],fcf:[80],
  shares:10,derived:{},sources:{},dataQuality:{derived:[],missing:[]}});
 assert.equal(exact.netIncome[0],150);assert.equal(exact.ebit[0],220);
 assert.equal(exact.da[0],80);assert.equal(exact.capex[0],100);assert.equal(exact.eps[0],15);
 assert.equal(exact.estimated.da[0],false);
 // Implausible parsed D&A (unit misread) is rejected and re-derived.
 const bad=deriveFinancials({years:['2025','2026'],periodEnds:['2025-03-31','2026-03-31'],
  revenue:[1000,1100],ebit:[200,220],da:[5000,55],netIncome:[100,110],capex:[100,110],
  shares:10,derived:{},sources:{},dataQuality:{derived:[],missing:[]}});
 assert.equal(bad.da[0],50);assert.equal(bad.estimated.da[0],true);
 // No component and no reported ratio: stays NA, honestly flagged.
 const none=deriveFinancials({years:['2026'],periodEnds:['2026-03-31'],revenue:[1000],
  netIncome:[100],shares:10,derived:{},sources:{},dataQuality:{derived:[],missing:[]}});
 assert.equal(none.da[0],null);assert.ok(none.dataQuality.missing.includes('da'));
});

import {expectedIndiaReportYear,assessFreshness,latestAnnualFiling,
 extendFinancialYears,indiaStaticStale,scheduledRefresh} from '../src/worker.js';

test('freshness: due year, stale static and newer US filing are detected',()=>{
 assert.equal(expectedIndiaReportYear(Date.parse('2026-12-22T00:00:00Z')),2026);
 assert.equal(expectedIndiaReportYear(Date.parse('2027-04-15T00:00:00Z')),2026);
 assert.equal(expectedIndiaReportYear(Date.parse('2027-10-01T00:00:00Z')),2027);
 const fin={years:['2025','2026'],periodEnds:['2025-03-31','2026-03-31']};
 const due=assessFreshness(fin,{now:Date.parse('2027-10-15T00:00:00Z'),market:'IN'});
 assert.equal(due.status,'update-due');
 assert.equal(due.latestYear,2026);
 assert.equal(due.expectedYear,2027);
 assert.match(due.note,/background refresh/);
 const current=assessFreshness(fin,{now:Date.parse('2026-12-22T00:00:00Z'),market:'IN'});
 assert.equal(current.status,'current');
 assert.equal(indiaStaticStale(INDIA_STATIC.RELIANCE,Date.parse('2026-12-22T00:00:00Z')),false);
 assert.equal(indiaStaticStale(INDIA_STATIC.RELIANCE,Date.parse('2027-10-15T00:00:00Z')),true);
 const sub={filings:{recent:{
  form:['10-Q','10-K','10-K/A','8-K'],
  filingDate:['2027-05-01','2027-02-01','2027-03-01','2027-06-01'],
  reportDate:['2027-03-31','2026-12-31','2026-12-31','2027-06-01'],
  accessionNumber:['a','b','c','d'],primaryDocument:['a.htm','b.htm','c.htm','d.htm']}}};
 const latest=latestAnnualFiling(sub);
 assert.equal(latest.form,'10-K/A','amended annual filing wins for its period');
 const lag=assessFreshness({years:['2025'],periodEnds:['2025-12-31']},
  {now:Date.parse('2027-03-15T00:00:00Z'),latestFiling:latest});
 assert.equal(lag.status,'newer-filing-available');
 assert.match(lag.note,/newer annual filing/);
});

test('simulated new US year rolls into EDGAR history automatically',()=>{
 const row=(end,val)=>({start:(+end.slice(0,4)-1)+'-04-01',end,val,form:'10-K',
  filed:end.slice(0,4)+'-06-01',accn:'0001-'+end.slice(0,4)});
 const facts={facts:{'us-gaap':{
  Revenues:{units:{USD:[row('2026-03-31',1000e6),row('2027-03-31',1200e6)]}},
  NetIncomeLoss:{units:{USD:[row('2026-03-31',100e6),row('2027-03-31',130e6)]}},
  OperatingIncomeLoss:{units:{USD:[row('2026-03-31',200e6),row('2027-03-31',260e6)]}},
 }}};
 const fin=buildFinancials(facts,123);
 assert.deepEqual(fin.years,['2026','2027'],'new filing year appears, not hardcoded');
 assert.equal(fin.revenue.at(-1),1200);
 assert.equal(fin.dataQuality.latestYear,2027);
 assert.equal(fin.dataQuality.freshness.latestPeriodEnd,'2027-03-31');
});

test('annual report merge extends the year axis for a new report year',()=>{
 const fin={years:['2025','2026'],periodEnds:['2025-03-31','2026-03-31'],
  revenue:[900,1000],netIncome:[140,170],ebit:[null,null],da:[null,null],
  capex:[null,null],cfo:[null,null],eps:[null,null],interest:[null,null],
  taxExpense:[null,null],pretaxIncome:[null,null],dividends:[null,null],
  assets:[null,null],currentAssets:[null,null],currentLiabilities:[null,null],
  cashHistory:[null,null],debtHistory:[null,null],equityHistory:[null,null],
  cash:10,debt:20,equity:30,minorities:0,shares:10,netDebt:10,roe:null,
  derived:{ebit:[false,false],da:[false,false],capex:[false,false]},
  sources:{revenue:[null,null],ebit:[null,null],cash:[null],debt:[null],
   equity:[null],minorities:[null]},
  dataQuality:{missing:[],note:''}};
 // Vendor has not rolled forward; the FY2027 report must still add 2027.
 mergeAnnualReports(fin,[{year:2027,url:'https://example.com/ar2027.pdf',
  filed:'2027-08-01',scrip:'500000',parsed:{basis:'consolidated',
   years:[2027,2026],fields:{revenue:[1200,1010],ownersProfit:[210,175],
    ebit:[280,230],da:[90,80],capex:[140,120],cfo:[300,260],
    eps:[21,17.5],cash:[350,300],debt:[430,420],equity:[1100,900],
    minorities:[70,60],weightedShares:[10,10]}}}]);
 assert.deepEqual(fin.years,['2025','2026','2027']);
 assert.deepEqual(fin.periodEnds.at(-1),'2027-03-31');
 assert.equal(fin.revenue.at(-1),1200);
 assert.equal(fin.netIncome.at(-1),210);
 assert.equal(fin.annualReport.year,2027);
 assert.equal(fin.dataQuality.latestYear,2027);
 assert.equal(fin.revenue.length,fin.years.length,'arrays stay aligned');
 assert.equal(fin.sources.revenue.length,fin.years.length);
 // extendFinancialYears trims to the latest five years.
 const many={years:['2021','2022','2023','2024','2025','2026'],
  periodEnds:['2021-03-31','2022-03-31','2023-03-31','2024-03-31','2025-03-31','2026-03-31'],
  revenue:[1,2,3,4,5,6],sources:{revenue:[1,2,3,4,5,6]}};
 extendFinancialYears(many,[2027]);
 assert.deepEqual(many.years,['2023','2024','2025','2026','2027']);
 assert.deepEqual(many.revenue,[3,4,5,6,null]);
});

test('simulated new India year: stale static major auto-refreshes into D1',async()=>{
 const realFetch=globalThis.fetch;
 const db=new MockCacheDB();
 const now=Date.parse('2027-10-15T00:00:00Z');
 // FY2027 statement pages at Reliance scale so the cross-check passes.
 const bigPages=[
  [[50,700,'Consolidated Statement of Profit and Loss'],[50,690,'(Rs in crore)'],
   [50,660,'Revenue from operations'],[450,660,'1,200,000 1,075,675'],
   [50,650,'Other income'],[450,650,'40,000 35,000'],
   [50,640,'Finance costs'],[450,640,'25,000 22,000'],
   [50,630,'Depreciation and amortisation expense'],[450,630,'62,000 57,688'],
   [50,620,'Profit before tax'],[450,620,'125,000 105,000'],
   [50,610,'Tax expense'],[450,610,'30,000 24,225'],
   [50,600,'Profit for the year'],[450,600,'95,000 80,775'],
   [50,590,'Owners of the parent'],[450,590,'95,000 80,775']],
  [[50,700,'Consolidated Balance Sheet'],
   [50,660,'Cash and cash equivalents'],[450,660,'280,000 260,000'],
   [50,650,'Borrowings'],[450,650,'480,000 502,049'],
   [50,640,'Total equity'],[450,640,'1,050,000 944,458'],
   [50,630,'Total assets'],[450,630,'2,400,000 2,200,000']],
  [[50,700,'Consolidated Statement of Cash Flows'],
   [50,660,'Net cash generated from operating activities'],[450,660,'200,000 186,058'],
   [50,650,'Purchase of property, plant and equipment'],[450,650,'(130,000) (122,916)']]];
 const pdf=makePdf(bigPages);
 const qs={quoteSummary:{result:[{
  price:{longName:'Reliance Industries Limited',regularMarketPrice:{raw:1400}},
  assetProfile:{sector:'Energy',industry:'Oil and Gas'},
  financialData:{operatingMargins:0.11,ebitda:{raw:1.9e12},
   operatingCashflow:{raw:2e12},freeCashflow:{raw:7e11},
   totalDebt:{raw:4.8e12},totalCash:{raw:2.8e12}},
  defaultKeyStatistics:{sharesOutstanding:13532538722,bookValue:{raw:776},beta:{raw:0.15}},
  incomeStatementHistory:{incomeStatementHistory:[
   {endDate:{fmt:'2027-03-31'},totalRevenue:{raw:12000000000000},netIncome:{raw:950000000000}},
   {endDate:{fmt:'2026-03-31'},totalRevenue:{raw:10756750000000},netIncome:{raw:807750000000}}]}}]}};
 globalThis.fetch=(url,opts)=>{
  const u=String(url);
  if(u.includes('PeerSmartSearch'))
   return Promise.resolve(new Response(
    "<li onclick=\"liclick('500325')\"><span><strong>RELIANCE</strong></span></li>"));
  if(u.includes('AnnualReport/w'))
   return Promise.resolve(Response.json({Table:[
    {year:2027,file_name:'new2027.pdf',dt_tm:'2027-08-01'},
    {year:2025,file_name:'old2025.pdf',dt_tm:'2025-08-01'}]}));
  if(u.includes('AttachHis'))return Promise.resolve(new Response(pdf.slice()));
  if(u.includes('/chart/'))return Promise.resolve(Response.json({chart:{result:[{meta:
   {longName:'Reliance Industries Limited',regularMarketPrice:1400,fullExchangeName:'NSE'}}]}}));
  if(u.includes('fc.yahoo.com'))return Promise.resolve(new Response('',
   {headers:{'set-cookie':'A3=abc; Path=/; Secure'}}));
  if(u.includes('getcrumb'))return Promise.resolve(new Response('crumb123'));
  if(u.includes('quoteSummary'))return Promise.resolve(Response.json(qs));
  return Promise.reject(new Error('unexpected '+u));
 };
 const bg=[];
 const ctx={waitUntil:p=>bg.push(p)};
 try{
  _resetIndiaCaches();
  const first=await indiaCompany('RELIANCE.NS',{DB:db},ctx,{now});
  assert.equal(first.years.at(-1),'2026','static snapshot served first, fast');
  assert.equal(first.annualRefreshPending,true,'refresh queued in background');
  assert.equal(first.dataQuality.freshness.status,'update-due');
  assert.ok(bg.length,'background refresh handed to waitUntil');
  await Promise.all(bg);
  const second=await indiaCompany('RELIANCE.NS',{DB:db},ctx,{now:now+3600e3});
  assert.equal(second.years.at(-1),'2027','new year merged automatically');
  assert.equal(second.revenue.at(-1),1200000);
  assert.equal(second.annualReport.year,2027);
  assert.equal(second.dataQuality.latestYear,2027);
  assert.equal(second.dataQuality.freshness.status,'current');
  assert.equal(second.refreshedData,true);
  // Cron entry refreshes stale majors without any user load.
  _resetIndiaCaches();
  const cronDb=new MockCacheDB();
  const out=await scheduledRefresh({DB:cronDb},null,{now,maxCompanies:2});
  assert.ok(out.staleMajors>=40,'all majors stale in simulated 2027');
  assert.equal(out.refreshed.length,2,'bounded rotating slice');
 }finally{globalThis.fetch=realFetch;_resetIndiaCaches();}
});

test('single active session per account, owner included',async()=>{
 const env={DB:new MockDB(new Map(),new Map())};
 const signup=(name,email,password)=>call(env,'/api/auth/signup',
  {method:'POST',body:{name,email,password}});
 const login=(email,password)=>call(env,'/api/auth/login',
  {method:'POST',body:{email,password}});
 // First account is owner/admin and approved.
 assert.equal((await signup('Owner','owner@example.com','owner-pass-1')).data.status,'approved');
 const a=await login('owner@example.com','owner-pass-1');
 assert.equal(a.status,200);const tokenA=a.data.token;
 assert.equal((await call(env,'/api/auth/me',{token:tokenA})).status,200,'login A works');
 // Second login on another device revokes A immediately.
 const b=await login('owner@example.com','owner-pass-1');
 assert.equal(b.status,200);const tokenB=b.data.token;
 assert.notEqual(tokenA,tokenB);
 const oldMe=await call(env,'/api/auth/me',{token:tokenA});
 assert.equal(oldMe.status,401,'old device token rejected');
 assert.equal(oldMe.data.code,'signed_in_elsewhere');
 assert.match(oldMe.data.error,/signed in on another device/);
 assert.match(oldMe.data.error,/Only one active login/);
 const oldSearch=await call(env,'/api/search?q=asml',{token:tokenA});
 assert.equal(oldSearch.status,401,'old device blocked on any API call');
 assert.equal(oldSearch.data.code,'signed_in_elsewhere');
 assert.equal((await call(env,'/api/auth/me',{token:tokenB})).status,200,'login B still works');
 // Wrong password neither logs in nor disturbs the active session.
 assert.equal((await login('owner@example.com','wrong-password')).status,401);
 assert.equal((await call(env,'/api/auth/me',{token:tokenB})).status,200,
  'failed login does not revoke active session');
 // Pending user cannot login.
 await signup('Analyst','analyst@example.com','analyst-pass-1');
 const pending=await login('analyst@example.com','analyst-pass-1');
 assert.equal(pending.status,403,'pending user cannot login');
 const users=(await call(env,'/api/users',{token:tokenB})).data;
 const analyst=users.find(u=>u.email==='analyst@example.com');
 await call(env,'/api/users/status',{method:'POST',token:tokenB,
  body:{id:analyst.id,status:'approved'}});
 const c=await login('analyst@example.com','analyst-pass-1');
 assert.equal(c.status,200);const tokenC=c.data.token;
 const d=await login('analyst@example.com','analyst-pass-1');
 const tokenD=d.data.token;
 assert.equal((await call(env,'/api/auth/me',{token:tokenC})).status,401,
  'analyst old device revoked');
 assert.equal((await call(env,'/api/auth/me',{token:tokenD})).status,200);
 // Saved reports stay per user across the relogin.
 const saved=await call(env,'/api/reports',{method:'POST',token:tokenD,body:payload()});
 assert.equal(saved.status,201,JSON.stringify(saved.data));
 assert.equal((await call(env,'/api/reports',{token:tokenD})).data.length,1);
 assert.equal((await call(env,'/api/reports',{token:tokenB})).data.length,0,
  'owner does not see analyst reports');
 // Logout kills that session.
 await call(env,'/api/auth/logout',{method:'POST',token:tokenD});
 assert.equal((await call(env,'/api/auth/me',{token:tokenD})).status,401,'logout revokes');
 // Removed user session is revoked and cannot login again.
 const e=await login('analyst@example.com','analyst-pass-1');
 const tokenE=e.data.token;
 assert.equal((await call(env,'/api/auth/me',{token:tokenE})).status,200);
 await call(env,'/api/users/status',{method:'POST',token:tokenB,
  body:{id:analyst.id,status:'remove'}});
 assert.equal((await call(env,'/api/auth/me',{token:tokenE})).status,401,
  'removed user token revoked');
 assert.equal((await login('analyst@example.com','analyst-pass-1')).status,401,
  'removed user cannot login');
 // Suspended user session is revoked too.
 await signup('Second','second@example.com','second-pass-1');
 const users2=(await call(env,'/api/users',{token:tokenB})).data;
 const second=users2.find(u=>u.email==='second@example.com');
 await call(env,'/api/users/status',{method:'POST',token:tokenB,
  body:{id:second.id,status:'approved'}});
 const f=await login('second@example.com','second-pass-1');
 assert.equal((await call(env,'/api/auth/me',{token:f.data.token})).status,200);
 await call(env,'/api/users/status',{method:'POST',token:tokenB,
  body:{id:second.id,status:'suspended'}});
 assert.equal((await call(env,'/api/auth/me',{token:f.data.token})).status,401,
  'suspended user token revoked');
 assert.equal((await login('second@example.com','second-pass-1')).status,403,
  'suspended user cannot login');
});

import {refreshSourceNote} from '../src/worker.js';
test('stale cached source notes regenerate for India and US, figures untouched',()=>{
 const india={market:'IN',revenue:[100,120],netIncome:[10,12],
  annualReport:null,dataQuality:{derived:[],missing:[],
   note:'Vendor TTM cash, debt and cash-flow figures were reported in USD and converted to INR at the live USDINR rate. Old promise: annual report is loading and will replace these figures next load.'}};
 refreshSourceNote(india,{symbol:'SUZLON.NS'});
 assert.match(india.dataQuality.note,/^Vendor TTM cash, debt and cash-flow figures were reported in USD/);
 assert.match(india.dataQuality.note,/vendor annual summary in INR crore, not exchange XBRL/);
 assert.doesNotMatch(india.dataQuality.note,/Old promise/);
 assert.deepEqual(india.revenue,[100,120]);
 const indiaAnnual={market:'IN',revenue:[100],
  annualReport:{basis:'consolidated',note:'stale annual wording'},
  dataQuality:{derived:[],missing:['capex'],note:'stale annual wording'}};
 refreshSourceNote(indiaAnnual,{symbol:'RELIANCE.NS'});
 assert.match(indiaAnnual.dataQuality.note,/company published annual report filed on BSE \(consolidated statements/);
 assert.match(indiaAnnual.dataQuality.note,/Still not reported or calculable: capex\./);
 assert.doesNotMatch(indiaAnnual.dataQuality.note,/stale/);
 const us={market:'US',revenue:[100],
  dataQuality:{derived:[{field:'ebit'}],missing:[],note:'stale US wording'}};
 refreshSourceNote(us,{});
 assert.match(us.dataQuality.note,/Figures marked derived are calculated/);
 assert.equal(us.dataQuality.noteVersion,'source-note-v2');
});
