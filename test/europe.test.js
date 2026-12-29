import test from 'node:test';
import assert from 'node:assert';
import {parseEsefFacts,buildEuropeVendorFinancials,mergeEsefFinancials,
 euMetaForSymbol,isEuSymbol} from '../src/europe.js';
import worker,{dedupeSearch,europeCompany,europeStaticSearch,
 _resetEuropeCaches,companiesHouseSearch} from '../src/worker.js';
import {EUROPE_STATIC} from '../src/europe-static.js';

// Synthetic ESEF xBRL-JSON: dimensioned facts must not double count,
// instant periods end the day before the tagged date, flow periods
// must be annual.
function esefDoc(){
 const fact=(concept,period,value,unit='iso4217:EUR',extra={})=>({value:String(value),
  dimensions:{concept,entity:'scheme:LEI123',period,unit,...extra}});
 const facts={};let i=0;const add=f=>facts['f'+(++i)]=f;
 const yrs=[[2023,'2023-01-01T00:00:00/2024-01-01T00:00:00'],
  [2024,'2024-01-01T00:00:00/2025-01-01T00:00:00'],
  [2025,'2025-01-01T00:00:00/2026-01-01T00:00:00']];
 const data={Revenue:[10000,11000,12500],
  ProfitLossFromOperatingActivities:[2000,2300,2700],
  ProfitLossAttributableToOwnersOfParent:[1500,1700,2000],
  GrossProfit:[4000,4500,5200],CostOfSales:[6000,6500,7300],
  ProfitLossBeforeTax:[1900,2150,2500],
  IncomeTaxExpenseContinuingOperations:[400,450,500],
  FinanceCosts:[150,140,130],
  AdjustmentsForDepreciationAndAmortisationExpense:[500,520,560],
  CashFlowsFromUsedInOperatingActivities:[2600,2900,3300],
  PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities:[-700,-750,-820],
  DividendsPaidClassifiedAsFinancingActivities:[-600,-650,-720]};
 for(const[tag,vals]of Object.entries(data))
  yrs.forEach(([,p],j)=>add(fact('ifrs-full:'+tag,p,vals[j]*1e6)));
 yrs.forEach(([,p],j)=>{
  add(fact('ifrs-full:DilutedEarningsLossPerShare',p,[3,3.4,4][j],'iso4217:EUR/xbrli:shares'));
  add(fact('ifrs-full:AdjustedWeightedAverageShares',p,500e6,'xbrli:shares'));
  // Segment dimensioned revenue that must be ignored.
  add(fact('ifrs-full:Revenue',p,9999e6,'iso4217:EUR',
   {'ifrs-full:SegmentsAxis':'x:SegMember'}));
  // Half-year flow that must be ignored.
  add(fact('ifrs-full:Revenue',p.slice(0,11)+'T00:00:00/'+p.slice(0,5)+'07-01T00:00:00',1e6));
 });
 add(fact('ifrs-full:CashAndCashEquivalents','2026-01-01T00:00:00',1800e6));
 add(fact('ifrs-full:CurrentBorrowings','2026-01-01T00:00:00',900e6));
 add(fact('ifrs-full:NoncurrentBorrowings','2026-01-01T00:00:00',3100e6));
 add(fact('ifrs-full:EquityAttributableToOwnersOfParent','2026-01-01T00:00:00',9000e6));
 add(fact('ifrs-full:NoncontrollingInterests','2026-01-01T00:00:00',400e6));
 add(fact('ifrs-full:Assets','2026-01-01T00:00:00',20000e6));
 return{facts};
}
test('ESEF parser: annual undimensioned IFRS facts, millions, debt split',()=>{
 const fin=parseEsefFacts(esefDoc(),{country:'NL',lei:'LEI123',
  periodEnd:'2025-12-31',reportUrl:'https://filings.xbrl.org/x.xhtml'});
 assert.deepEqual(fin.years,['2023','2024','2025']);
 assert.deepEqual(fin.periodEnds,['2023-12-31','2024-12-31','2025-12-31']);
 assert.equal(fin.currency,'EUR');
 assert.deepEqual(fin.revenue,[10000,11000,12500]);
 assert.deepEqual(fin.ebit,[2000,2300,2700]);
 assert.deepEqual(fin.netIncome,[1500,1700,2000]);
 assert.deepEqual(fin.da,[500,520,560]);
 assert.deepEqual(fin.capex,[700,750,820]);
 assert.deepEqual(fin.dividends,[600,650,720]);
 assert.deepEqual(fin.eps,[3,3.4,4]);
 assert.equal(fin.shares,500);
 assert.equal(fin.cash,1800);assert.equal(fin.debt,4000);
 assert.equal(fin.netDebt,2200);assert.equal(fin.equity,9000);
 assert.equal(fin.minorities,400);
 assert.match(fin.sources.revenue[2].tag,/Revenue/);
 assert.match(fin.sources.revenue[2].namespace,/ESEF/);
});
test('Europe vendor builder: millions, shares, country inputs labelled',()=>{
 const meta=euMetaForSymbol('HSBA.L');
 assert.equal(meta.country,'GB');assert.equal(meta.currency,'GBP');
 assert.equal(meta.taxRate,0.25);
 const raw=v=>({raw:v});
 const qs={quoteSummary:{result:[{
  price:{longName:'HSBC Holdings plc',regularMarketPrice:raw(9.5)},
  assetProfile:{industry:'Banks - Diversified',sector:'Financial Services'},
  financialData:{financialCurrency:'GBP',totalDebt:raw(200e9),totalCash:raw(50e9),
   returnOnEquity:raw(0.12)},
  defaultKeyStatistics:{sharesOutstanding:raw(17e9),beta:raw(0.9),bookValue:raw(8)},
  summaryDetail:{marketCap:raw(161e9)},
  incomeStatementHistory:{incomeStatementHistory:[
   {endDate:{fmt:'2025-12-31'},totalRevenue:raw(65e9),netIncome:raw(22e9),operatingIncome:raw(32e9)},
   {endDate:{fmt:'2024-12-31'},totalRevenue:raw(60e9),netIncome:raw(20e9),operatingIncome:raw(30e9)}]},
  balanceSheetHistory:{balanceSheetStatements:[{},{}]},
  cashflowStatementHistory:{cashflowStatements:[{},{}]},
 }]}};
 const fin=buildEuropeVendorFinancials(qs,'HSBA.L',meta);
 assert.deepEqual(fin.revenue,[60000,65000]);
 assert.equal(fin.shares,17000);
 assert.equal(fin.riskFreeRate,0.045);
 assert.match(fin.dataQuality.note,/discovery is attempted/);
 assert.match(fin.dataQuality.note,/vendor figures may remain/);
 assert.match(fin.sources.revenue[0].namespace,/Yahoo/);
});
test('ESEF merge: filing wins, year axis extends, unit errors rejected',()=>{
 const meta=euMetaForSymbol('ASML.AS');
 const vendor=buildEuropeVendorFinancials({quoteSummary:{result:[{
  financialData:{financialCurrency:'EUR'},
  defaultKeyStatistics:{sharesOutstanding:{raw:394e6}},
  assetProfile:{industry:'Semiconductors'},
  incomeStatementHistory:{incomeStatementHistory:[
   {endDate:{fmt:'2025-12-31'},totalRevenue:{raw:999e9},netIncome:{raw:9e9}},
   {endDate:{fmt:'2024-12-31'},totalRevenue:{raw:28e9},netIncome:{raw:7.6e9}}]},
  balanceSheetHistory:{balanceSheetStatements:[{},{}]},
  cashflowStatementHistory:{cashflowStatements:[{},{}]}}]}},'ASML.AS',meta);
 const esef=parseEsefFacts(esefDoc(),{country:'NL',periodEnd:'2025-12-31'});
 mergeEsefFinancials(vendor,esef);
 assert.deepEqual(vendor.years,['2023','2024','2025']);
 assert.equal(vendor.revenue[1],11000,'filing replaces vendor 2024');
 // Vendor 2025 revenue 999bn is 80x the filing figure: unit-error
 // guard keeps... filing is truth, vendor is the outlier, so filing
 // must win here too because ratio check is filing/vendor.
 assert.equal(vendor.revenue[2],12500);
 assert.equal(vendor.annualReport.basis,'consolidated ESEF');
 assert.match(vendor.dataQuality.note,/ESEF annual report/);
});
test('dedupe: home UK/EU listing beats US ADR, one row per company',()=>{
 const rows=[
  {ticker:'ASML',name:'ASML Holding N.V.',cik:937966,market:'US',exchange:'US'},
  {ticker:'ASML.AS',name:'ASML Holding N.V.',cik:null,market:'EU',exchange:'Amsterdam'},
  {ticker:'ASME.DE',name:'ASML Holding N.V.',cik:null,market:'EU',exchange:'XETRA'},
  {ticker:'INFY.NS',name:'Infosys Limited',cik:null,market:'IN',exchange:'NSE'},
  {ticker:'INFY',name:'Infosys Limited',cik:1067491,market:'US',exchange:'US'},
  {ticker:'RELIANCE.NS',name:'Reliance Industries Limited',cik:null,market:'IN',exchange:'NSE'},
  {ticker:'RELIANCE.BO',name:'Reliance Industries Limited',cik:null,market:'IN',exchange:'BSE'},
 ];
 const out=dedupeSearch(rows,'asml');
 assert.equal(out.filter(x=>/ASML/.test(x.name)).length,1);
 assert.equal(out.find(x=>/ASML/.test(x.name)).ticker,'ASML.AS');
 assert.equal(out.filter(x=>/Infosys/.test(x.name)).length,1);
 assert.equal(out.find(x=>/Infosys/.test(x.name)).ticker,'INFY.NS');
 assert.equal(out.filter(x=>/Reliance/.test(x.name)).length,1);
 // Exact US ticker typed still wins its group.
 const exact=dedupeSearch(rows,'ASML');
 assert.equal(exact.find(x=>/ASML/.test(x.name)).ticker,'ASML.AS',
  'base ticker exact for both, home listing preferred');
});
test('symbol metadata covers UK/EU suffixes and currencies',()=>{
 for(const[s,c,cur]of[['HSBA.L','GB','GBP'],['SAP.DE','DE','EUR'],
  ['MC.PA','FR','EUR'],['IBE.MC','ES','EUR'],['NOVO-B.CO','DK','DKK'],
  ['ERIC-B.ST','SE','SEK'],['EQNR.OL','NO','NOK'],['NESN.SW','CH','CHF']]){
  assert.ok(isEuSymbol(s),s);
  assert.equal(euMetaForSymbol(s).country,c);
  assert.equal(euMetaForSymbol(s).currency,cur);
 }
 assert.ok(!isEuSymbol('MSFT'));assert.ok(!isEuSymbol('RELIANCE.NS'));
});
test('Companies House is optional-key only, no key no call',async()=>{
 assert.equal(await companiesHouseSearch('HSBC Holdings',{}),null);
});
test('static Europe majors are searchable and carry filing sources',()=>{
 const keys=Object.keys(EUROPE_STATIC);
 assert.ok(keys.length>=10,'expected pre-parsed majors, got '+keys.length);
 for(const k of keys){
  const e=EUROPE_STATIC[k];
  assert.ok(e.fin.revenue.length>=2,k+' revenue history');
  assert.ok(e.fin.years.at(-1)>='2024',k+' latest year '+e.fin.years.at(-1));
  assert.match(e.filing.reportUrl,/filings\.xbrl\.org/);
 }
 const hit=europeStaticSearch('asml');
 if(EUROPE_STATIC['ASML.AS'])assert.equal(hit[0].ticker,'ASML.AS');
});
test('Europe load: vendor-first deadline, GBp price converted, no hang',async()=>{
 _resetEuropeCaches();
 const origFetch=globalThis.fetch;
 globalThis.fetch=async(url)=>{
  const u=String(url);
  if(u.includes('GBPUSD'))
   return Response.json({chart:{result:[{meta:{regularMarketPrice:1.35,
    currency:'USD'}}]}});
  if(u.includes('/v8/finance/chart/'))
   return Response.json({chart:{result:[{meta:{regularMarketPrice:950,
    currency:'GBp',longName:'HSBC Holdings plc'}}]}});
  if(u.includes('fc.yahoo.com'))return new Response('',{headers:{'set-cookie':'a=b'}});
  if(u.includes('getcrumb'))return new Response('crumb123');
  if(u.includes('quoteSummary')){
   const raw=v=>({raw:v});
   return Response.json({quoteSummary:{result:[{
    price:{longName:'HSBC Holdings plc'},
    assetProfile:{industry:'Banks - Diversified'},
    financialData:{financialCurrency:'GBP',totalDebt:raw(200e9),totalCash:raw(50e9)},
    defaultKeyStatistics:{sharesOutstanding:raw(17e9),beta:raw(0.9)},
    incomeStatementHistory:{incomeStatementHistory:[
     {endDate:{fmt:'2025-12-31'},totalRevenue:raw(65e9),netIncome:raw(22e9),operatingIncome:raw(32e9)},
     {endDate:{fmt:'2024-12-31'},totalRevenue:raw(60e9),netIncome:raw(20e9),operatingIncome:raw(30e9)}]},
    balanceSheetHistory:{balanceSheetStatements:[{},{}]},
    cashflowStatementHistory:{cashflowStatements:[{},{}]}}]}});
  }
  throw new Error('unexpected fetch '+u);
 };
 try{
  const t0=Date.now();
  let bg;const c=await europeCompany('HSBA.L',{},{waitUntil(p){bg=p;}});
  await bg?.catch(()=>{});
  assert.ok(Date.now()-t0<2500,'load deadline');
  assert.equal(c.market,'EU');
  // HSBC reports in USD in its ESEF filing; price converts pence to
  // pounds then GBP to USD so valuation never mixes currencies.
  assert.equal(c.currency,'USD');
  assert.ok(Math.abs(c.price-9.5*1.35)<1e-9,'pence to pounds to USD');
  assert.match(c.priceSource,/pence to pounds/);
  assert.match(c.priceSource,/converted from GBP to reporting currency USD/);
  assert.ok(c.annualReport,'ESEF filing merged for static major');
 }finally{globalThis.fetch=origFetch;_resetEuropeCaches();}
});
test('auth: pending fresh user cannot search or load Europe companies',async()=>{
 const sha=async s=>{const b=await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(s));
  return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');};
 const users=new Map([['u1',{id:'u1',name:'Fresh',email:'f@example.com',
  role:'user',status:'pending'}]]);
 const sessions=new Map([[await sha('tok-fresh'),'u1']]);
 const DB={prepare(sql){const exec=async(args=[])=>{
   if(sql.includes('SELECT u.* FROM sessions'))
    return users.get(sessions.get(args[0]))||null;
   if(sql.startsWith('CREATE'))return{meta:{changes:0}};
   throw new Error('unhandled '+sql);};
  return{run:()=>exec(),first:()=>exec(),all:()=>exec(),
   bind:(...a)=>({run:()=>exec(a),first:()=>exec(a),all:()=>exec(a)})};}};
 for(const path of['/api/search?q=asml','/api/company?ticker=ASML.AS&market=EU']){
  const res=await worker.fetch(new Request('https://x.example'+path,
   {headers:{authorization:'Bearer tok-fresh'}}),{DB});
  assert.equal(res.status,403,path);
 }
 const anon=await worker.fetch(new Request(
  'https://x.example/api/company?ticker=HSBA.L&market=EU'),{DB});
 assert.equal(anon.status,403);
});

test('dedupe: LVMH Paris home beats Frankfurt secondary, one row',()=>{
 // Live fault 29 Dec 2026: search LVMH returned Paris and Frankfurt
 // rows for the same issuer, differing only by accent and legal form.
 const rows=[
  {ticker:'MOH.F',name:'LVMH Mo\u00ebt Hennessy Louis Vuitton SE',cik:null,market:'EU',exchange:'Frankfurt',country:'DE'},
  {ticker:'MC.PA',name:'LVMH MOET HENNESSY LOUIS VUITTON',cik:null,market:'EU',exchange:'Paris',country:'FR'},
  {ticker:'LVMUY',name:'LVMH Moet Hennessy Louis Vuitton SE',cik:1048477,market:'US',exchange:'OTC Markets'},
 ];
 const out=dedupeSearch(rows,'lvmh');
 assert.equal(out.filter(x=>/LVMH/i.test(x.name)).length,1);
 assert.equal(out[0].ticker,'MC.PA','home Paris listing kept');
 // Acronym short name from a secondary venue also merges to home.
 const short=dedupeSearch([
  {ticker:'MOH.F',name:'LVMH',cik:null,market:'EU',exchange:'Frankfurt',country:'DE'},
  {ticker:'MC.PA',name:'LVMH MOET HENNESSY LOUIS VUITTON',cik:null,market:'EU',exchange:'Paris',country:'FR'}],'lvmh');
 assert.equal(short.length,1);assert.equal(short[0].ticker,'MC.PA');
 // Exact full ticker typed wins its group.
 const exact=dedupeSearch(rows,'MOH.F');
 assert.equal(exact.filter(x=>/LVMH/i.test(x.name))[0].ticker,'MOH.F');
});
test('dedupe: distinct group companies are not merged',()=>{
 const rows=[
  {ticker:'RELIANCE.NS',name:'Reliance Industries Limited',cik:null,market:'IN',exchange:'NSE'},
  {ticker:'RPOWER.NS',name:'Reliance Power Limited',cik:null,market:'IN',exchange:'NSE'},
  {ticker:'VOW3.DE',name:'Volkswagen AG',cik:null,market:'EU',exchange:'XETRA',country:'DE'},
  {ticker:'VOW.DE',name:'Volkswagen Financial Services AG',cik:null,market:'EU',exchange:'XETRA',country:'DE'},
  {ticker:'MSFT',name:'MICROSOFT CORP',cik:789019,market:'US',exchange:'US'},
  {ticker:'MSF.DE',name:'Microsoft Corporation',cik:null,market:'EU',exchange:'XETRA',country:'DE'},
  {ticker:'HSBA.L',name:'HSBC HOLDINGS PLC',cik:null,market:'EU',exchange:'London',country:'GB'},
  {ticker:'HSBC',name:'HSBC Holdings plc',cik:83246,market:'US',exchange:'US'},
 ];
 const out=dedupeSearch(rows,'');
 const tickers=out.map(x=>x.ticker);
 assert.ok(tickers.includes('RELIANCE.NS')&&tickers.includes('RPOWER.NS'),
  'Reliance group companies both kept');
 assert.ok(tickers.includes('VOW3.DE')&&tickers.includes('VOW.DE'),
  'Volkswagen and its financial-services arm both kept');
 assert.equal(out.filter(x=>/microsoft/i.test(x.name)).length,1);
 assert.equal(out.find(x=>/microsoft/i.test(x.name)).ticker,'MSFT',
  'US home beats XETRA secondary');
 assert.equal(out.filter(x=>/HSBC/i.test(x.name)).length,1);
 assert.equal(out.find(x=>/HSBC/i.test(x.name)).ticker,'HSBA.L',
  'London home beats US ADR');
});
test('vendor note: German listing does not promise ESEF replacement',()=>{
 const fin=buildEuropeVendorFinancials({quoteSummary:{result:[{
  financialData:{financialCurrency:'EUR'},
  defaultKeyStatistics:{sharesOutstanding:{raw:800e6}},
  assetProfile:{industry:'Software'},
  incomeStatementHistory:{incomeStatementHistory:[
   {endDate:{fmt:'2025-12-31'},totalRevenue:{raw:36e9},netIncome:{raw:7e9}}]},
  balanceSheetHistory:{balanceSheetStatements:[{}]},
  cashflowStatementHistory:{cashflowStatements:[{}]}}]}},
  'SAP.DE',euMetaForSymbol('SAP.DE'));
 assert.match(fin.dataQuality.note,/German issuers are largely absent/);
 assert.match(fin.dataQuality.note,/may remain indefinitely/);
 assert.doesNotMatch(fin.dataQuality.note,/is loading in the background/);
});
test('old cached SAP.DE payload: stale promise note regenerated, figures unchanged',async()=>{
 // Live fault: D1 europe_company_cache payload written by an older
 // build kept serving the promise wording after europe.js was fixed.
 _resetEuropeCaches();
 const oldNote='Vendor annual summary shown first for speed; the ESEF annual report is loading in the background and filing figures replace vendor figures on the next load once parsed and cached.';
 const fin={currency:'EUR',market:'EU',country:'DE',
  years:['2024','2025'],periodEnds:['2024-12-31','2025-12-31'],
  revenue:[34000,36000],ebit:[6000,6500],netIncome:[5000,5500],
  da:[800,850],capex:[700,750],cfo:[7000,7600],grossProfit:[24000,25500],
  eps:[6.25,6.875],shares:800,cash:9000,debt:4000,netDebt:-5000,
  equity:30000,minorities:null,derived:{},sources:{},
  dataQuality:{derived:[],missing:[],note:oldNote}};
 const payload={name:'SAP SE',fin,priceSnapshot:191.64,
  vendorAt:Date.now(),esefCheckedAt:Date.now()};
 const rows=new Map([['SAP.DE',JSON.stringify(payload)]]);
 const DB={prepare(sql){const exec=async(args=[])=>{
   if(sql.includes('FROM europe_company_cache')){
    const r=rows.get(args[0]);return r?{payload_json:r}:null;}
   if(sql.startsWith('CREATE')||sql.startsWith('INSERT'))
    return{meta:{changes:1}};
   throw new Error('unhandled '+sql);};
  return{run:()=>exec(),first:()=>exec(),
   bind:(...a)=>({run:()=>exec(a),first:()=>exec(a)})};}};
 const origFetch=globalThis.fetch;
 globalThis.fetch=async(url)=>{
  const u=String(url);
  if(u.includes('/v8/finance/chart/'))
   return Response.json({chart:{result:[{meta:{regularMarketPrice:191.64,
    currency:'EUR',longName:'SAP SE'}}]}});
  throw new Error('unexpected fetch '+u);};
 try{
  const c=await europeCompany('SAP.DE',{DB},{waitUntil(){}});
  assert.equal(c.vendorCached,true);
  assert.match(c.dataQuality.note,/discovery is attempted in the background/);
  assert.match(c.dataQuality.note,/if a parseable filing is found and cached/);
  assert.match(c.dataQuality.note,/German issuers are largely absent/);
  assert.match(c.dataQuality.note,/may remain indefinitely/);
  assert.doesNotMatch(c.dataQuality.note,/is loading in the background/);
  assert.doesNotMatch(c.dataQuality.note,
   /replace vendor figures on the next load once parsed/);
  assert.equal(c.dataQuality.noteVersion,'source-note-v2');
  // Figures exactly as cached, only wording regenerated.
  assert.deepEqual(c.revenue,[34000,36000]);
  assert.deepEqual(c.ebit,[6000,6500]);
  assert.deepEqual(c.netIncome,[5000,5500]);
  assert.equal(c.price,191.64);
 }finally{globalThis.fetch=origFetch;_resetEuropeCaches();}
});
