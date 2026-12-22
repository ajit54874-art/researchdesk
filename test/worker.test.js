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
  if(q.startsWith('CREATE TABLE')||q.startsWith('CREATE INDEX'))return{meta:{changes:0}};
  if(q.includes('SELECT u.* FROM sessions')){
   const userId=this.sessions.get(args[0]);
   return userId?this.users.get(userId):null;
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
