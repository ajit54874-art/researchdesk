// ResearchDesk Worker API. Pages serves public/, this handles /api/*
// D1 binding: DB. Without DB, auth is unavailable (fail closed), EDGAR search still works.
const UA='ResearchDesk researchdesk@example.com';
const json=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json'}});
const enc=new TextEncoder();
async function hashPw(pw,salt){
 const key=await crypto.subtle.importKey('raw',enc.encode(pw),'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations:100000,hash:'SHA-256'},key,256);
 return [...new Uint8Array(bits)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
const token=()=>crypto.randomUUID()+crypto.randomUUID();
async function sha(s){const b=await crypto.subtle.digest('SHA-256',enc.encode(s));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');}
async function user(req,env){
 if(!env.DB)return null;const t=(req.headers.get('authorization')||'').replace('Bearer ','');if(!t)return null;
 const th=await sha(t);
 return env.DB.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`).bind(th,Date.now()).first();
}
let savedReportsTableReady=false;
async function ensureSavedReportsTable(env){
 if(savedReportsTableReady)return;
 await env.DB.prepare(`CREATE TABLE IF NOT EXISTS saved_reports(
  id TEXT PRIMARY KEY,user_id TEXT NOT NULL,title TEXT NOT NULL,ticker TEXT NOT NULL,
  company_name TEXT NOT NULL,audience TEXT NOT NULL CHECK(audience IN ('sell','buy')),
  horizon INTEGER NOT NULL CHECK(horizon BETWEEN 1 AND 10),rating TEXT,price REAL,target REAL,
  report_html TEXT NOT NULL,state_json TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)`).run();
 await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_saved_reports_user_updated
  ON saved_reports(user_id, updated_at DESC)`).run();
 savedReportsTableReady=true;
}
export function sanitizeReportHtml(html){
 return String(html||'')
  .replace(/<(script|style|iframe|object|embed|form|link|meta|base)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'')
  .replace(/<(script|style|iframe|object|embed|form|link|meta|base|input|button)\b[^>]*\/?>/gi,'')
  .replace(/\son\w+\s*=\s*"[^"]*"/gi,'')
  .replace(/\son\w+\s*=\s*'[^']*'/gi,'')
  .replace(/\son\w+\s*=\s*[^\s>]+/gi,'')
  .replace(/\s(srcdoc|formaction|xlink:href)\s*=\s*"[^"]*"/gi,'')
  .replace(/\s(srcdoc|formaction|xlink:href)\s*=\s*'[^']*'/gi,'')
  .replace(/(href|src)\s*=\s*"\s*javascript:[\s\S]*?"/gi,'$1="#"')
  .replace(/(href|src)\s*=\s*'\s*javascript:[\s\S]*?'/gi,"$1='#'");
}
const cleanText=(v,max)=>String(v??'').trim().slice(0,max);
const finiteOrNull=v=>typeof v==='number'&&isFinite(v)?v:null;
export function validateSavedReport(body){
 if(!body||typeof body!=='object'||Array.isArray(body))return{error:'Report payload is required.'};
 const title=cleanText(body.title,180),ticker=cleanText(body.ticker,24).toUpperCase();
 const companyName=cleanText(body.companyName,180),audience=cleanText(body.audience,8);
 const horizon=Number(body.horizon),rating=cleanText(body.rating,80)||null;
 const price=finiteOrNull(body.price),target=finiteOrNull(body.target);
 const reportHtml=sanitizeReportHtml(body.reportHtml);
 const state=body.state&&typeof body.state==='object'&&!Array.isArray(body.state)?body.state:null;
 if(!title||!ticker||!companyName)return{error:'Title, ticker and company name are required.'};
 if(!['sell','buy'].includes(audience))return{error:'Audience must be sell or buy.'};
 if(!Number.isInteger(horizon)||horizon<1||horizon>10)return{error:'Horizon must be a whole number from 1 to 10.'};
 if(reportHtml.length<20)return{error:'Report content is required.'};
 if(reportHtml.length>500000)return{error:'Report content is too large to save.'};
 if(!state)return{error:'Report state is required so the report can be reopened.'};
 let stateJson;
 try{stateJson=JSON.stringify(state);}catch(e){return{error:'Report state could not be saved.'};}
 if(stateJson.length>750000)return{error:'Report state is too large to save.'};
 const id=body.id?cleanText(body.id,80):null;
 if(body.id&&!id)return{error:'Saved report id is invalid.'};
 return{value:{id,title,ticker,companyName,audience,horizon,rating,price,target,reportHtml,stateJson}};
}
const reportMeta=r=>r?{id:r.id,title:r.title,ticker:r.ticker,companyName:r.companyName||r.company_name,
 audience:r.audience,horizon:r.horizon,rating:r.rating,price:r.price,target:r.target,
 createdAt:r.createdAt??r.created_at,updatedAt:r.updatedAt??r.updated_at}:null;
async function edgar(url){
 let lastErr;
 for(let attempt=0;attempt<3;attempt++){
  try{
   const r=await fetch(url,{headers:{'User-Agent':UA,'Accept-Encoding':'gzip, deflate',Host:new URL(url).host}});
   if(r.ok)return r;
   lastErr=new Error('EDGAR '+r.status);
   if(r.status!==429&&r.status!==403&&r.status<500)throw lastErr;
  }catch(e){lastErr=e;if(/EDGAR 4(?!29|03)/.test(e.message))throw e;}
  await new Promise(res=>setTimeout(res,400*(attempt+1)));
 }
 throw lastErr||new Error('EDGAR request failed');
}
let tickersCache=null;
async function tickers(){if(tickersCache)return tickersCache;const r=await edgar('https://www.sec.gov/files/company_tickers.json');tickersCache=Object.values(await r.json());return tickersCache;}

// ---- EDGAR XBRL extraction ----
// Companies switch XBRL tags over time (NVDA: RevenueFromContract... stops
// FY2022, Revenues continues; MA: NetIncomeLoss stops 2013, ProfitLoss
// continues). Taking the first tag with any data therefore truncates the
// history. Instead merge every alias per fiscal period: for each period end
// cluster, the highest-priority tag reporting that period wins, and within a
// tag the latest filing wins (amended 10-K/A and restated comparatives).
const ANNUAL_FORMS=/^(10-K|20-F|40-F)(\/A)?$/;
const INSTANT_FORMS=/^(10-K|10-Q|20-F|40-F|6-K)(\/A)?$/;
const DAY=864e5;
const daysBetween=(a,b)=>(Date.parse(b)-Date.parse(a))/DAY;

// Pick the reporting currency: the unit with the most recent annual revenue.
function pickCurrency(facts){
 const units=['USD','EUR','GBP','JPY','CNY','INR','CAD','AUD','CHF','KRW','TWD','HKD'];
 let best='USD',bestEnd='';
 for(const unit of units){
  for(const ns of ['us-gaap','ifrs-full']){
   for(const tag of ['Revenues','Revenue','RevenueFromContractWithCustomerExcludingAssessedTax']){
    const rows=facts?.facts?.[ns]?.[tag]?.units?.[unit]||[];
    for(const x of rows)if(ANNUAL_FORMS.test(x.form)&&x.start&&daysBetween(x.start,x.end)>300&&x.end>bestEnd){bestEnd=x.end;best=unit;}
   }
  }
 }
 return best;
}

// Annual flow series (income statement / cash flow) or instant series
// (balance sheet). kind: 'flow' | 'instant'. Returns rows oldest..newest,
// each row carrying its own tag/namespace so sources stay truthful when the
// tag changes mid-history.
export function edgarSeries(facts,tags,unit='USD',kind='flow'){
 const candidates=[];
 tags.forEach((tag,priority)=>{
  for(const ns of ['us-gaap','ifrs-full','dei']){
   const rows=facts?.facts?.[ns]?.[tag]?.units?.[unit];
   if(!rows)continue;
   for(const x of rows){
    if(x.val==null||!x.end)continue;
    if(kind==='flow'){
     if(!ANNUAL_FORMS.test(x.form||''))continue;
     if(!x.start)continue;
     const dur=daysBetween(x.start,x.end);
     if(dur<300||dur>400)continue; // full fiscal year only, no quarters/YTD
    }else{
     if(!INSTANT_FORMS.test(x.form||''))continue;
     if(x.start)continue; // balance sheet facts are instant, no duration
    }
    candidates.push({...x,tag,namespace:ns,priority,derived:false});
   }
  }
 });
 if(!candidates.length)return{tag:tags[0],rows:[]};
 // Cluster period ends within 15 days (52/53-week year ends drift a few days,
 // and aliases can carry slightly different end dates for the same period).
 candidates.sort((a,b)=>a.end<b.end?-1:a.end>b.end?1:0);
 const clusters=[];
 for(const c of candidates){
  const last=clusters.at(-1);
  if(last&&Math.abs(daysBetween(last.end,c.end))<=15)last.rows.push(c);
  else clusters.push({end:c.end,rows:[c]});
 }
 const picked=clusters.map(cluster=>{
  // Highest-priority alias for this period; latest filing of that alias wins.
  const bestPriority=Math.min(...cluster.rows.map(r=>r.priority));
  const sameTag=cluster.rows.filter(r=>r.priority===bestPriority);
  sameTag.sort((a,b)=>(a.filed||'')<(b.filed||'')?-1:1);
  return sameTag.at(-1);
 });
 // Drop stale duplicate clusters closer than ~9 months to the next one
 // (transition periods after a fiscal year change); keep the later period.
 const spaced=[];
 for(const row of picked){
  const prev=spaced.at(-1);
  if(kind==='flow'&&prev&&daysBetween(prev.end,row.end)<270)spaced[spaced.length-1]=row;
  else spaced.push(row);
 }
 const rows=kind==='flow'?spaced.slice(-5):spaced;
 return{tag:rows.at(-1)?.tag||tags[0],rows};
}

const TAGS={
 revenue:['Revenues','RevenuesNetOfInterestExpense','Revenue','RevenueFromContractWithCustomerExcludingAssessedTax',
  'RevenueFromContractWithCustomerIncludingAssessedTax','SalesRevenueNet','RevenueFromContractsWithCustomers'],
 ebit:['OperatingIncomeLoss','ProfitLossFromOperatingActivities'],
 netIncome:['NetIncomeLoss','NetIncomeLossAvailableToCommonStockholdersBasic','ProfitLoss',
  'ProfitLossAttributableToOwnersOfParent','NetIncomeLossAvailableToCommonStockholdersDiluted'],
 daTotal:['DepreciationDepletionAndAmortization','DepreciationAndAmortization','DepreciationAmortizationAndAccretionNet'],
 depreciation:['Depreciation','DepreciationNonproduction','AdjustmentsForDepreciationExpense'],
 amortization:['AmortizationOfIntangibleAssets','FiniteLivedIntangibleAssetsAmortizationExpense','AdjustmentsForAmortisationExpense'],
 capex:['PaymentsToAcquirePropertyPlantAndEquipment','PaymentsToAcquireProductiveAssets',
  'PaymentsToAcquireOtherPropertyPlantAndEquipment','PurchaseOfPropertyPlantAndEquipment','PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'],
 cfo:['NetCashProvidedByUsedInOperatingActivities','NetCashProvidedByUsedInOperatingActivitiesContinuingOperations',
  'CashFlowsFromUsedInOperatingActivities'],
 grossProfit:['GrossProfit'],
 costOfRevenue:['CostOfRevenue','CostOfGoodsAndServicesSold','CostOfGoodsSold'],
 operatingExpenses:['OperatingExpenses'],
 sga:['SellingGeneralAndAdministrativeExpense'],
 rd:['ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost','ResearchAndDevelopmentExpense'],
 costsAndExpenses:['CostsAndExpenses'],
 noninterestExpense:['NoninterestExpense'],
 provision:['ProvisionForLoanLeaseAndOtherLosses','ProvisionForCreditLosses'],
 pretax:['IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
  'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments',
  'ProfitLossBeforeTax'],
 tax:['IncomeTaxExpenseBenefit'],
 minorityIncome:['NetIncomeLossAttributableToNoncontrollingInterest'],
 interest:['InterestExpense','InterestExpenseDebt','InterestExpenseNonoperating'],
 otherNonoperating:['OtherNonoperatingIncomeExpense'],
 dividends:['PaymentsOfDividendsCommonStock','PaymentsOfDividends','DividendsPaid'],
 cash:['CashAndCashEquivalentsAtCarryingValue','CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents','CashAndCashEquivalents'],
 debtCurrent:['DebtCurrent','LongTermDebtCurrent'],
 debtNoncurrent:['LongTermDebtNoncurrent','DebtNoncurrent'],
 debtTotal:['LongTermDebt'],
 equity:['StockholdersEquity','StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest','Equity'],
 minority:['MinorityInterest','NoncontrollingInterest'],
 assets:['Assets'],currentAssets:['AssetsCurrent'],currentLiabilities:['LiabilitiesCurrent'],
 ppe:['PropertyPlantAndEquipmentNet','PremisesAndEquipmentNet','PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization'],
};
const sourceOf=(cik,row)=>row?{tag:row.tag,namespace:row.namespace||'us-gaap',form:row.form,filed:row.filed,
 end:row.end,start:row.start||null,accession:row.accn,derived:!!row.derived,
 ...(row.formula?{formula:row.formula}:{}),
 ...(row.components?{components:row.components.map(c=>sourceOf(cik,c))}:{}),
 url:`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${(row.accn||'').replaceAll('-','')}/${row.accn}-index.html`}:null;

// Build aligned annual financials from companyfacts. Pure function for tests.
// Values in millions of reporting currency, except eps/shares (millions).
export function buildFinancials(facts,cik){
 const currency=pickCurrency(facts);
 const flow=tags=>edgarSeries(facts,tags,currency,'flow');
 const instant=tags=>edgarSeries(facts,tags,currency,'instant');
 const S={};
 for(const [key,tags] of Object.entries(TAGS)){
  S[key]=['cash','debtCurrent','debtNoncurrent','debtTotal','equity','minority','assets','currentAssets','currentLiabilities','ppe'].includes(key)
   ?instant(tags):flow(tags);
 }
 S.shares=edgarSeries(facts,['WeightedAverageNumberOfDilutedSharesOutstanding',
  'AdjustedWeightedAverageShares','WeightedAverageNumberOfSharesOutstandingBasic','WeightedAverageShares'],'shares','flow');
 S.sharesInstant=edgarSeries(facts,['EntityCommonStockSharesOutstanding','CommonStockSharesOutstanding'],'shares','instant');
 S.eps=edgarSeries(facts,['EarningsPerShareDiluted','DilutedEarningsLossPerShare','EarningsPerShareBasic','BasicEarningsLossPerShare'],currency+'/shares','flow');

 // Anchor periods: revenue history. If revenue is somehow shorter/staler
 // than net income, anchor on the longer core series so recent years show.
 const anchor=(S.revenue.rows.length&&
   (!S.netIncome.rows.length||S.revenue.rows.at(-1).end>=S.netIncome.rows.at(-1).end||
    daysBetween(S.revenue.rows.at(-1).end,S.netIncome.rows.at(-1).end)<400))
  ?S.revenue:S.netIncome;
 const periods=anchor.rows;
 // Align a series to anchor periods by nearest period end within 45 days.
 const alignRows=s=>periods.map(p=>{
  let best=null,bestGap=Infinity;
  for(const r of s.rows){const gap=Math.abs(daysBetween(p.end,r.end));if(gap<bestGap){bestGap=gap;best=r;}}
  return bestGap<=45?best:null;
 });
 const val=r=>r?r.val/1e6:null;
 const A={}; // aligned rows per key
 for(const key of Object.keys(S))A[key]=alignRows(S[key]);
 const V={}; // aligned values (millions)
 for(const key of Object.keys(S))V[key]=A[key].map(val);
 V.eps=A.eps.map(r=>r?r.val:null);
 V.shares=A.shares.map(val);

 // Derived figures: analyst arithmetic from reported components in the same
 // filing period, labelled derived with the formula. Never blank if the
 // components are reported.
 const derivedNotes=[];
 const setDerived=(key,i,value,formula,componentKeys)=>{
  if(value==null||!isFinite(value))return false;
  V[key][i]=value;
  const comps=componentKeys.map(k=>A[k][i]).filter(Boolean);
  const base=comps[0]||periods[i];
  A[key][i]={...base,tag:'Derived',derived:true,formula,components:comps,end:periods[i].end};
  derivedNotes.push({field:key,year:periods[i].end.slice(0,4),periodEnd:periods[i].end,formula});
  return true;
 };
 const has=(key,i)=>V[key][i]!=null&&isFinite(V[key][i]);

 periods.forEach((p,i)=>{
  // D&A: reported total first; else depreciation + amortisation from the
  // cash-flow statement components.
  if(has('daTotal',i)){V.da=V.da||[];V.da[i]=V.daTotal[i];A.da=A.da||[];A.da[i]=A.daTotal[i];}
  else{
   V.da=V.da||[];A.da=A.da||[];
   if(has('depreciation',i)&&has('amortization',i))
    setDerived('da',i,V.depreciation[i]+V.amortization[i],
     'Depreciation + amortisation of intangible assets (cash-flow components)',['depreciation','amortization']);
   else if(has('depreciation',i))
    setDerived('da',i,V.depreciation[i],'Depreciation as reported; no separate amortisation reported',['depreciation']);
   else if(has('amortization',i))
    setDerived('da',i,V.amortization[i],'Amortisation as reported; no separate depreciation reported',['amortization']);
   else{V.da[i]=null;A.da[i]=null;}
  }
  // Gross profit from revenue and cost of revenue.
  if(!has('grossProfit',i)&&has('revenue',i)&&has('costOfRevenue',i))
   setDerived('grossProfit',i,V.revenue[i]-V.costOfRevenue[i],'Revenue - cost of revenue',['revenue','costOfRevenue']);
  // Revenue from gross profit and cost of revenue.
  if(!has('revenue',i)&&has('grossProfit',i)&&has('costOfRevenue',i))
   setDerived('revenue',i,V.grossProfit[i]+V.costOfRevenue[i],'Gross profit + cost of revenue',['grossProfit','costOfRevenue']);
  // EBIT / operating income derivations.
  if(!has('ebit',i)){
   if(has('revenue',i)&&has('costsAndExpenses',i))
    setDerived('ebit',i,V.revenue[i]-V.costsAndExpenses[i],'Revenue - total costs and expenses',['revenue','costsAndExpenses']);
   else if(has('grossProfit',i)&&has('operatingExpenses',i))
    setDerived('ebit',i,V.grossProfit[i]-V.operatingExpenses[i],'Gross profit - operating expenses',['grossProfit','operatingExpenses']);
   else if(has('grossProfit',i)&&has('sga',i)&&(has('rd',i)||true))
    setDerived('ebit',i,V.grossProfit[i]-V.sga[i]-(V.rd[i]||0),
     'Gross profit - selling, general and administrative - research and development',['grossProfit','sga','rd']);
   else if(has('revenue',i)&&has('noninterestExpense',i))
    setDerived('ebit',i,V.revenue[i]-V.noninterestExpense[i]-(V.provision[i]||0),
     'Revenue - noninterest expense - provision for credit losses (bank operating income before tax)',
     ['revenue','noninterestExpense','provision']);
   else if(has('pretax',i)&&has('interest',i))
    setDerived('ebit',i,V.pretax[i]+V.interest[i]-(V.otherNonoperating[i]||0),
     'Pre-tax income + interest expense - other nonoperating income',['pretax','interest','otherNonoperating']);
  }
  // Net income from pre-tax, tax and noncontrolling interest; else EPS x shares.
  if(!has('netIncome',i)){
   if(has('pretax',i)&&has('tax',i))
    setDerived('netIncome',i,V.pretax[i]-V.tax[i]-(V.minorityIncome[i]||0),
     'Pre-tax income - income tax - income attributable to noncontrolling interest',
     ['pretax','tax','minorityIncome']);
   else if(V.eps[i]!=null&&has('shares',i))
    setDerived('netIncome',i,V.eps[i]*V.shares[i],'Diluted EPS x diluted shares',['eps','shares']);
  }
  // Capex from PP&E movement plus depreciation when cash capex is not tagged
  // (common for banks and utilities): closing PP&E = opening + capex - depreciation.
  if(!has('capex',i)&&has('ppe',i)&&has('da',i)){
   const priorEnd=new Date(Date.parse(periods[i].end)-365*DAY).toISOString().slice(0,10);
   let prior=null,bestGap=Infinity;
   for(const r of S.ppe.rows){const gap=Math.abs(daysBetween(priorEnd,r.end));if(gap<bestGap){bestGap=gap;prior=r;}}
   if(prior&&bestGap<=45){
    const priorVal=prior.val/1e6;
    // Temporarily expose prior PP&E as a component row for the source popup.
    const savedPpe=A.ppe[i];
    setDerived('capex',i,V.ppe[i]-priorVal+V.da[i],
     'Closing PP&E - opening PP&E + depreciation and amortisation (approx. capex, before disposals and impairments)',
     ['ppe','da']);
    if(A.capex[i])A.capex[i].components=[savedPpe,prior,A.da[i]].filter(Boolean);
   }
  }
  // EPS from net income and shares.
  if(V.eps[i]==null&&has('netIncome',i)&&has('shares',i)&&V.shares[i])
   setDerived('eps',i,V.netIncome[i]/V.shares[i],'Net income / diluted shares',['netIncome','shares']);
 });
 if(!V.da){V.da=periods.map(()=>null);A.da=periods.map(()=>null);}

 // Latest balance-sheet values (10-Q instants included, most recent wins).
 const latestVal=s=>s.rows.length?s.rows.at(-1).val/1e6:null;
 const latestRow=s=>s.rows.at(-1)||null;
 let debt=null,debtRow=null;
 const dCur=latestVal(S.debtCurrent),dNon=latestVal(S.debtNoncurrent);
 if(dCur!=null&&dNon!=null&&Math.abs(daysBetween(latestRow(S.debtCurrent).end,latestRow(S.debtNoncurrent).end))<=45){
  debt=dCur+dNon;
  debtRow={...latestRow(S.debtNoncurrent),tag:'Derived',derived:true,
   formula:'Current debt + noncurrent debt',components:[latestRow(S.debtCurrent),latestRow(S.debtNoncurrent)].filter(Boolean)};
  derivedNotes.push({field:'debt',year:(debtRow.end||'').slice(0,4),periodEnd:debtRow.end,formula:debtRow.formula});
 }else if(dNon!=null){debt=dNon;debtRow=latestRow(S.debtNoncurrent);}
 else{debt=latestVal(S.debtTotal);debtRow=latestRow(S.debtTotal);}
 const cash=latestVal(S.cash),equity=latestVal(S.equity);
 const sharesLatest=(V.shares.filter(v=>v!=null).at(-1))??latestVal(S.sharesInstant);
 const sources={};
 const sourceKeys=['revenue','ebit','netIncome','da','capex','cfo','grossProfit','rd','interest',
  'taxExpense','pretaxIncome','dividends','assets','currentAssets','currentLiabilities',
  'cashHistory','debtHistory','equityHistory','eps','shares'];
 const keyMap={taxExpense:'tax',pretaxIncome:'pretax',cashHistory:'cash',debtHistory:'debtNoncurrent',equityHistory:'equity'};
 for(const key of sourceKeys){
  const srcKey=keyMap[key]||key;
  sources[key]=(A[srcKey]||[]).map(r=>sourceOf(cik,r));
 }
 sources.cash=[sourceOf(cik,latestRow(S.cash))];
 sources.debt=[sourceOf(cik,debtRow)];
 sources.equity=[sourceOf(cik,latestRow(S.equity))];
 sources.minorities=[sourceOf(cik,latestRow(S.minority))];
 const missing=[];
 for(const key of ['revenue','ebit','netIncome','da','capex'])
  if(!V[key]?.length||V[key].at(-1)==null)missing.push(key);
 return{
  currency,
  years:periods.map(p=>p.end.slice(0,4)),
  periodEnds:periods.map(p=>p.end),
  revenue:V.revenue,ebit:V.ebit,netIncome:V.netIncome,da:V.da,capex:V.capex,
  cfo:V.cfo,grossProfit:V.grossProfit,rd:V.rd,interest:V.interest,
  taxExpense:V.tax,pretaxIncome:V.pretax,dividends:V.dividends,
  assets:V.assets,currentAssets:V.currentAssets,currentLiabilities:V.currentLiabilities,
  cashHistory:V.cash,debtHistory:V.debtNoncurrent,equityHistory:V.equity,
  cash,debt,netDebt:(debt||0)-(cash||0),equity,
  shares:sharesLatest,eps:V.eps,minorities:latestVal(S.minority),
  derived:{
   revenue:A.revenue.map(r=>!!r?.derived),ebit:A.ebit.map(r=>!!r?.derived),
   netIncome:A.netIncome.map(r=>!!r?.derived),da:A.da.map(r=>!!r?.derived),
   capex:A.capex.map(r=>!!r?.derived),
  },
  dataQuality:{latestPeriodEnd:periods.at(-1)?.end||null,missing,derived:derivedNotes,
   note:derivedNotes.length?'Figures marked derived are calculated from reported filing components; formula shown in source popup and appendix.':'All core figures reported directly in filings.'},
  sources,
  roe:equity&&V.netIncome.at(-1)!=null?V.netIncome.at(-1)/equity:null,
 };
}

async function company(cik,ticker){
 const pad=String(cik).padStart(10,'0');
 const [sub,facts]=await Promise.all([
  edgar(`https://data.sec.gov/submissions/CIK${pad}.json`).then(r=>r.json()),
  edgar(`https://data.sec.gov/api/xbrl/companyfacts/CIK${pad}.json`).then(r=>r.json())]);
 let fin=buildFinancials(facts,cik);
 // Successor holding companies (new CIK, no filing history yet, e.g. a
 // reorganised listing) carry no annual facts. Fall back to the predecessor
 // registrant with the matching name in EDGAR company search, labelled.
 if(!fin.revenue.length||fin.revenue.at(-1)==null){
  try{
   const queryName=String(sub.name||'').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/\b(holdings?|corp|corporation|inc|company|co)\b/gi,' ').replace(/\s+/g,' ').trim();
   const atom=await edgar('https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&company='+
    encodeURIComponent(queryName)+'&type=10-K&dateb=&owner=include&count=10&output=atom').then(r=>r.text());
   const predCik=atom.match(/<cik>(\d+)<\/cik>/)?.[1];
   const predName=atom.match(/<conformed-name>([^<]+)<\/conformed-name>/)?.[1];
   if(predCik&&Number(predCik)!==Number(cik)){
    const predPad=String(predCik).padStart(10,'0');
    const predFacts=await edgar(`https://data.sec.gov/api/xbrl/companyfacts/CIK${predPad}.json`).then(r=>r.json());
    const predFin=buildFinancials(predFacts,predCik);
    if(predFin.revenue.length&&predFin.revenue.at(-1)!=null){
     fin=predFin;
     fin.dataQuality.predecessor={cik:Number(predCik),name:predName||null,
      note:'Listed entity is a successor registrant with no annual filing history yet; financials are the predecessor registrant filings for the same business.'};
    }
   }
  }catch(e){/* keep original empty financials, missing fields stay flagged */}
 }
 let price=null,priceSource='n/a';
 try{const r=await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=5d&interval=1d`,{headers:{'user-agent':'Mozilla/5.0'}});
  const d=await r.json();const meta=d?.chart?.result?.[0]?.meta;if(meta?.regularMarketPrice){price=meta.regularMarketPrice;priceSource='Yahoo Finance delayed quote';}}catch(e){}
 if(!price){try{const r=await fetch(`https://stooq.com/q/l/?s=${ticker.toLowerCase()}.us&f=sd2t2ohlcv&h&e=csv`);
  const txt=await r.text();const line=txt.trim().split('\n')[1];if(line){const v=parseFloat(line.split(',')[6]);if(v>0){price=v;priceSource='Stooq delayed quote';}}}catch(e){}}
 const recent=sub.filings?.recent;const filings=[];
 if(recent)for(let i=0;i<Math.min(8,recent.form.length);i++)filings.push({form:recent.form[i],filed:recent.filingDate[i],accession:recent.accessionNumber[i],
  url:`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${recent.accessionNumber[i].replaceAll('-','')}/${recent.primaryDocument[i]}`});
 return{name:sub.name,ticker,cik:Number(cik),sector:sub.sicDescription||'',sic:sub.sic||'',
  ...fin,price,priceSource,filings};
}

// ---- India (NSE/BSE) ----
// Free reliable route today: Yahoo Finance .NS/.BO search, chart price and
// quoteSummary annual summary. NSE/BSE XBRL discovery is Akamai-gated and
// BSE result rows carry PDF attachments without historical XBRL instance
// links, so it cannot be the live backend source yet. Yahoo India annual
// history gives revenue and net income (4 years); EBIT, D&A and capex are
// derived for the latest year from TTM operating margin, EBITDA and
// operating/free cash flow, labelled derived with formulas. Vendor basis
// can mix standalone and consolidated (Reliance latest revenue is
// consolidated, prior years standalone): a revenue jump inconsistent with
// net income is flagged as a basis change and excluded from growth maths
// in model.js. Figures in INR crore, shares in crore, EPS in INR.
const BSE_HEADERS={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36',
 Accept:'application/json, text/plain, */*','Accept-Language':'en-US,en;q=0.5',Origin:'https://www.bseindia.com',
 Referer:'https://www.bseindia.com/corporates/ann','Sec-Fetch-Site':'same-site','Sec-Fetch-Mode':'cors','Sec-Fetch-Dest':'empty',
 'sec-ch-ua':'"Chromium";v="153", "Not(A:Brand";v="24"','sec-ch-ua-mobile':'?0','sec-ch-ua-platform':'"Windows"'};
const raw=v=>v&&typeof v==='object'&&typeof v.raw==='number'?v.raw:(typeof v==='number'?v:null);
const crore=v=>v==null?null:v/1e7;
export function buildIndiaFinancials(qs,symbol,fxToInr=1){
 const r=qs?.quoteSummary?.result?.[0]||{};
 const finRaw=r.financialData||{},stats=r.defaultKeyStatistics||{},profile=r.assetProfile||{};
 const fx=(finRaw.financialCurrency&&finRaw.financialCurrency!=='INR')?fxToInr:1;
 const fin={...finRaw};
 for(const k of ['totalRevenue','ebitda','operatingCashflow','freeCashflow','totalDebt','totalCash','grossProfits'])
  if(raw(fin[k])!=null)fin[k]={raw:raw(fin[k])*fx};
 const annual=[...(r.incomeStatementHistory?.incomeStatementHistory||[])].reverse();
 const years=annual.map(x=>(x.endDate?.fmt||'').slice(0,4));
 const periodEnds=annual.map(x=>x.endDate?.fmt||null);
 const revenue=annual.map(x=>crore(raw(x.totalRevenue)));
 const netIncome=annual.map(x=>crore(raw(x.netIncome)));
 const n=annual.length,last=n-1;
 let shares=raw(stats.sharesOutstanding)?raw(stats.sharesOutstanding)/1e7:null;
 let sharesFormula=null;
 if(!shares&&raw(stats.impliedSharesOutstanding)){shares=raw(stats.impliedSharesOutstanding)/1e7;sharesFormula='Implied shares outstanding (vendor)';}
 if(!shares&&raw(stats.enterpriseValue)&&raw(fin.ebitda)&&raw(stats.enterpriseToEbitda)){
  // fall through to market-cap derivation below using price module if present
 }
 if(!shares&&raw(r.price?.regularMarketPrice)&&raw(r.summaryDetail?.marketCap)){
  shares=raw(r.summaryDetail.marketCap)/raw(r.price.regularMarketPrice)/1e7;
  sharesFormula='Market capitalisation / share price';}
 if(!shares&&raw(stats.floatShares)&&raw(stats.heldPercentInsiders)!=null&&raw(stats.heldPercentInsiders)<0.95){
  shares=raw(stats.floatShares)/(1-raw(stats.heldPercentInsiders))/1e7;
  sharesFormula='Float shares / (1 - insider holding %)';}
 if(!shares&&netIncome[last]!=null&&raw(stats.trailingEps)>0){
  shares=netIncome[last]/raw(stats.trailingEps);
  sharesFormula='Latest net income / trailing EPS';}
 const derivedNotes=[],derived={revenue:revenue.map(()=>false),ebit:[],netIncome:netIncome.map(()=>false),da:[],capex:[]};
 const ebit=annual.map(()=>null),da=annual.map(()=>null),capex=annual.map(()=>null),
  cfo=annual.map(()=>null),grossProfit=annual.map(()=>null),eps=annual.map(()=>null),dividends=annual.map(()=>null);
 const opMargin=raw(fin.operatingMargins),revTtm=crore(raw(fin.totalRevenue)),ebitdaTtm=crore(raw(fin.ebitda));
 if(n&&opMargin!=null&&revenue[last]!=null){
  ebit[last]=opMargin*revenue[last];
  derivedNotes.push({field:'ebit',year:years[last],periodEnd:periodEnds[last],
   formula:'Operating margin (Yahoo TTM) x latest annual revenue'});
 }
 if(n&&ebitdaTtm!=null&&opMargin!=null&&revTtm!=null&&ebitdaTtm-opMargin*revTtm>0){
  da[last]=ebitdaTtm-opMargin*revTtm;
  derivedNotes.push({field:'da',year:years[last],periodEnd:periodEnds[last],
   formula:'EBITDA (TTM) - operating margin x revenue (TTM)'});
 }
 const ocf=crore(raw(fin.operatingCashflow)),fcf=crore(raw(fin.freeCashflow));
 if(n&&ocf!=null)cfo[last]=ocf;
 if(n&&ocf!=null&&fcf!=null&&ocf-fcf>0){
  capex[last]=ocf-fcf;
  derivedNotes.push({field:'capex',year:years[last],periodEnd:periodEnds[last],
   formula:'Operating cash flow (TTM) - free cash flow (TTM)'});
 }
 if(n&&raw(fin.grossProfits)!=null)grossProfit[last]=crore(raw(fin.grossProfits));
 if(n&&netIncome[last]!=null&&shares)eps[last]=netIncome[last]/shares;
 if(n&&raw(stats.lastDividendValue)!=null&&shares)dividends[last]=raw(stats.lastDividendValue)*shares;
 derived.ebit=ebit.map((v,i)=>v!=null&&i===last);
 derived.da=da.map((v,i)=>v!=null&&i===last);
 derived.capex=capex.map((v,i)=>v!=null&&i===last);
 // Basis-change detection: revenue jump far from net income jump means
 // standalone/consolidated mixing or a merger, not organic growth.
 let basisChange=null;
 if(n>=2&&revenue[last]>0&&revenue[last-1]>0&&netIncome[last]>0&&netIncome[last-1]>0){
  const rg=revenue[last]/revenue[last-1]-1,ng=netIncome[last]/netIncome[last-1]-1;
  if(Math.abs(rg)>0.5&&Math.abs(rg-ng)>0.4)basisChange={year:years[last],revenueGrowth:rg,netIncomeGrowth:ng,
   note:`Revenue growth of ${(rg*100).toFixed(0)}% in ${years[last]} against net income growth of ${(ng*100).toFixed(0)}% indicates a reporting basis change (standalone to consolidated) or merger in the vendor summary, not organic growth. That jump is excluded from growth assumptions. Verify against the BSE/NSE filing before sign-off.`};
 }
 const debt=crore(raw(fin.totalDebt)),cash=crore(raw(fin.totalCash));
 const equity=raw(stats.bookValue)!=null&&shares?raw(stats.bookValue)*shares:null;
 const src=(tag,end,derivedFlag=false,formula=null)=>({tag,namespace:'Yahoo Finance',form:'Annual results summary (vendor, not XBRL)',
  filed:'',end,start:null,accession:'',derived:derivedFlag,...(formula?{formula}:{}),
  url:`https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/financials/`});
 const sources={
  revenue:periodEnds.map(e=>src('totalRevenue',e)),
  netIncome:periodEnds.map(e=>src('netIncome',e)),
  ebit:ebit.map((v,i)=>v==null?null:src('operatingMargins x totalRevenue',periodEnds[i],true,'Operating margin (TTM) x latest annual revenue')),
  da:da.map((v,i)=>v==null?null:src('ebitda - operating income (TTM)',periodEnds[i],true,'EBITDA (TTM) - operating margin x revenue (TTM)')),
  capex:capex.map((v,i)=>v==null?null:src('operatingCashflow - freeCashflow (TTM)',periodEnds[i],true,'Operating cash flow (TTM) - free cash flow (TTM)')),
  cfo:cfo.map((v,i)=>v==null?null:src('operatingCashflow (TTM)',periodEnds[i])),
  grossProfit:grossProfit.map((v,i)=>v==null?null:src('grossProfits (TTM)',periodEnds[i])),
  eps:eps.map((v,i)=>v==null?null:src('netIncome / sharesOutstanding',periodEnds[i],true,'Latest net income / shares outstanding')),
  shares:periodEnds.map(e=>src('sharesOutstanding',e,!!sharesFormula,sharesFormula)),
  cash:[src('totalCash',periodEnds[last])],debt:[src('totalDebt',periodEnds[last])],
  equity:[src('bookValue x sharesOutstanding',periodEnds[last],true,'Book value per share x shares outstanding')],
  minorities:[null]};
 const missing=[];
 if(!revenue.length||revenue[last]==null)missing.push('revenue');
 if(ebit[last]==null)missing.push('ebit');
 if(netIncome[last]==null)missing.push('netIncome');
 if(da[last]==null)missing.push('da');
 if(capex[last]==null)missing.push('capex');
 return{currency:'INR',unit:'crore',market:'IN',years,periodEnds,revenue,ebit,netIncome,da,capex,cfo,
  grossProfit,rd:annual.map(()=>null),interest:annual.map(()=>null),taxExpense:annual.map(()=>null),
  pretaxIncome:annual.map(()=>null),dividends,assets:annual.map(()=>null),currentAssets:annual.map(()=>null),
  currentLiabilities:annual.map(()=>null),cashHistory:annual.map(()=>null),debtHistory:annual.map(()=>null),
  equityHistory:annual.map(()=>null),cash,debt,netDebt:(debt||0)-(cash||0),equity,shares,eps,minorities:null,
  derived,basisChange,beta:raw(stats.beta),riskFreeRate:0.068,equityRiskPremium:0.055,taxRate:0.2517,
  sector:profile.industry||profile.sector||'',industry:profile.industry||'',
  dataQuality:{latestPeriodEnd:periodEnds[last]||null,missing,derived:derivedNotes,basisChange,
   note:(fx!==1?'Vendor TTM cash, debt and cash-flow figures were reported in '+finRaw.financialCurrency+' and converted to INR at the live USDINR rate. ':'')+'India figures are a vendor annual summary in INR crore, not exchange XBRL. Latest EBIT, depreciation and capex are derived from TTM margins and cash flow, formulas shown. History for those three is not in the free vendor summary. Verify revenue basis (standalone or consolidated) against the BSE/NSE results filing before analyst sign-off.'},
  sources,roe:raw(fin.returnOnEquity)};
}
async function yahooCrumb(){
 let cookie='';
 try{const r=await fetch('https://fc.yahoo.com',{headers:{'user-agent':'Mozilla/5.0'}});
  cookie=(r.headers.get('set-cookie')||'').split(';')[0];}catch(e){}
 const r=await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb',
  {headers:{'user-agent':'Mozilla/5.0',...(cookie?{cookie}:{})}});
 return{crumb:await r.text(),cookie};
}
async function indiaCompany(symbol){
 const sym=symbol.toUpperCase();
 const chart=await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=1d`,
  {headers:{'user-agent':'Mozilla/5.0'}}).then(r=>r.json()).catch(()=>null);
 const meta=chart?.chart?.result?.[0]?.meta||{};
 const {crumb,cookie}=await yahooCrumb();
 const mods='incomeStatementHistory,balanceSheetHistory,cashflowStatementHistory,price,assetProfile,defaultKeyStatistics,financialData,summaryDetail';
 let qs=null,fin=null;
 for(let attempt=0;attempt<2;attempt++){
  qs=await fetch(`https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(sym)}?modules=${mods}&crumb=${encodeURIComponent(crumb)}`,
   {headers:{'user-agent':'Mozilla/5.0',...(cookie?{cookie}:{})}}).then(r=>r.json()).catch(()=>null);
  let fx=1;
  const fc=qs?.quoteSummary?.result?.[0]?.financialData?.financialCurrency;
  if(fc&&fc!=='INR'){
   const fxChart=await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${fc}INR=X?range=5d&interval=1d`,
    {headers:{'user-agent':'Mozilla/5.0'}}).then(r=>r.json()).catch(()=>null);
   fx=fxChart?.chart?.result?.[0]?.meta?.regularMarketPrice||1;
  }
  fin=buildIndiaFinancials(qs,sym,fx);
  if(fin.revenue.length&&fin.shares)break;
 }
 if(!fin.revenue.length)throw new Error('No annual financials found for '+sym+'. Check the NSE symbol, for example RELIANCE, TCS, HDFCBANK.');
 // Best-effort BSE filing link: scrip search plus latest results PDF.
 const filings=[];
 try{
  const base=sym.replace(/\.(NS|BO)$/,'');
  const html=await fetch('https://api.bseindia.com/BseIndiaAPI/api/PeerSmartSearch/w?Type=EQ&text='+encodeURIComponent(base),
   {headers:BSE_HEADERS}).then(r=>r.text());
  const scrip=html.match(/liclick\('(\d+)'/)?.[1];
  if(scrip){
   const now=new Date(),from=new Date(now.getTime()-370*864e5);
   const fmt=d=>d.toISOString().slice(0,10).replaceAll('-','');
   const ann=await fetch(`https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w?pageno=1&strCat=Result&strPrevDate=${fmt(from)}&strScrip=${scrip}&strSearch=P&strToDate=${fmt(now)}&strType=C&subcategory=-1`,
    {headers:BSE_HEADERS}).then(r=>r.json()).catch(()=>null);
   for(const row of (ann?.Table||[]).slice(0,3))if(row.ATTACHMENTNAME)
    filings.push({form:'BSE financial results',filed:(row.DT_TM||'').slice(0,10),accession:row.NEWSID||'',
     url:'https://www.bseindia.com/xml-data/corpfiling/AttachLive/'+row.ATTACHMENTNAME});
   fin.bseCode=scrip;
  }
 }catch(e){/* filing link is best effort, vendor figures still labelled */}
 return{name:meta.longName||meta.shortName||sym,ticker:sym,cik:null,sic:'',
  exchange:meta.fullExchangeName||(sym.endsWith('.BO')?'BSE':'NSE'),
  ...fin,price:meta.regularMarketPrice||null,priceSource:'Yahoo Finance delayed quote',filings};
}
async function indiaSearch(q){
 try{
  const d=await fetch('https://query1.finance.yahoo.com/v1/finance/search?q='+encodeURIComponent(q)+'&quotesCount=12&newsCount=0',
   {headers:{'user-agent':'Mozilla/5.0'}}).then(r=>r.json());
  return(d.quotes||[]).filter(x=>['NSI','BSE'].includes(x.exchange)&&x.quoteType==='EQUITY')
   .map(x=>({ticker:x.symbol,name:x.longname||x.shortname,cik:null,market:'IN',
    exchange:x.exchDisp||(x.exchange==='NSI'?'NSE':'BSE')}));
 }catch(e){return[];}
}

export default{async fetch(req,env){
 const url=new URL(req.url);const p=url.pathname;
 try{
  if(p==='/api/search'){
   const u=await user(req,env);if(env.DB&&(!u||u.status!=='approved'))return json({error:'approval required'},403);
   const q=(url.searchParams.get('q')||'').toLowerCase();if(q.length<1)return json([]);
   const [all,india]=await Promise.all([tickers(),indiaSearch(q)]);
   const us=all.filter(x=>x.ticker.toLowerCase().includes(q)||x.title.toLowerCase().includes(q)).slice(0,8)
    .map(x=>({ticker:x.ticker,name:x.title,cik:x.cik_str,market:'US',exchange:'US'}));
   const exact=x=>x.ticker.toLowerCase().replace(/\.(ns|bo)$/,'')===q?0:1;
   return json([...india,...us].sort((a,b)=>exact(a)-exact(b)).slice(0,14));}
  if(p==='/api/company'){
   const u=await user(req,env);if(env.DB&&(!u||u.status!=='approved'))return json({error:'approval required'},403);
   const ticker=url.searchParams.get('ticker')||'';
   if(url.searchParams.get('market')==='IN'||/\.(NS|BO)$/i.test(ticker))
    return json(await indiaCompany(ticker));
   return json(await company(url.searchParams.get('cik'),ticker));}
  if(p==='/api/reports'||p.startsWith('/api/reports/')){
   if(!env.DB)return json({error:'Database not configured. Create D1 and bind DB, see README.'},503);
   const u=await user(req,env);
   if(!u||u.status!=='approved')return json({error:'approval required'},403);
   await ensureSavedReportsTable(env);
   const reportId=p==='/api/reports'?null:decodeURIComponent(p.slice('/api/reports/'.length));
   if(reportId&&reportId.includes('/'))return json({error:'not found'},404);
   if(p==='/api/reports'&&req.method==='GET'){
    const r=await env.DB.prepare(`SELECT id,title,ticker,company_name AS companyName,audience,horizon,rating,price,target,
     created_at AS createdAt,updated_at AS updatedAt FROM saved_reports
     WHERE user_id=? ORDER BY updated_at DESC LIMIT 100`).bind(u.id).all();
    return json((r.results||[]).map(reportMeta));
   }
   if(p==='/api/reports'&&req.method==='POST'){
    const checked=validateSavedReport(await req.json().catch(()=>null));
    if(checked.error)return json({error:checked.error},400);
    const v=checked.value,now=Date.now();
    if(v.id){
     const r=await env.DB.prepare(`UPDATE saved_reports SET title=?,ticker=?,company_name=?,audience=?,horizon=?,
      rating=?,price=?,target=?,report_html=?,state_json=?,updated_at=? WHERE id=? AND user_id=?`)
      .bind(v.title,v.ticker,v.companyName,v.audience,v.horizon,v.rating,v.price,v.target,v.reportHtml,v.stateJson,now,v.id,u.id).run();
     if(!r?.meta?.changes)return json({error:'Saved report not found.'},404);
     const row=await env.DB.prepare(`SELECT id,title,ticker,company_name AS companyName,audience,horizon,rating,price,target,
      created_at AS createdAt,updated_at AS updatedAt FROM saved_reports WHERE id=? AND user_id=?`).bind(v.id,u.id).first();
     return json(reportMeta(row));
    }
    const id=crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO saved_reports(id,user_id,title,ticker,company_name,audience,horizon,rating,price,target,
     report_html,state_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
     .bind(id,u.id,v.title,v.ticker,v.companyName,v.audience,v.horizon,v.rating,v.price,v.target,v.reportHtml,v.stateJson,now,now).run();
    return json(reportMeta({...v,id,createdAt:now,updatedAt:now}),201);
   }
   if(reportId&&req.method==='GET'){
    const row=await env.DB.prepare(`SELECT id,title,ticker,company_name AS companyName,audience,horizon,rating,price,target,
     report_html AS reportHtml,state_json AS stateJson,created_at AS createdAt,updated_at AS updatedAt
     FROM saved_reports WHERE id=? AND user_id=?`).bind(reportId,u.id).first();
    if(!row)return json({error:'Saved report not found.'},404);
    let state={};try{state=JSON.parse(row.stateJson||'{}');}catch(e){}
    return json({...reportMeta(row),reportHtml:row.reportHtml,state});
   }
   if(reportId&&req.method==='DELETE'){
    const r=await env.DB.prepare('DELETE FROM saved_reports WHERE id=? AND user_id=?').bind(reportId,u.id).run();
    if(!r?.meta?.changes)return json({error:'Saved report not found.'},404);
    return json({ok:true});
   }
   return json({error:'method not allowed'},405);
  }
  if(!env.DB&&p.startsWith('/api/auth'))return json({error:'Database not configured. Create D1 and bind DB, see README.'},503);
  if(p==='/api/auth/signup'&&req.method==='POST'){
   const{name,email,password,ownerCode}=await req.json();
   if(!name||!email||!password||password.length<8)return json({error:'Name, email and 8+ character password required'},400);
   const count=await env.DB.prepare('SELECT COUNT(*) c FROM users').first();
   const isOwner=count.c===0;
   if(isOwner&&env.OWNER_SETUP_CODE&&ownerCode!==env.OWNER_SETUP_CODE)return json({error:'Owner setup code required for first account'},403);
   const salt=crypto.randomUUID();const id=crypto.randomUUID();
   try{await env.DB.prepare('INSERT INTO users(id,name,email,pw_hash,salt,role,status,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .bind(id,name,email.toLowerCase(),await hashPw(password,salt),salt,isOwner?'admin':'user',isOwner?'approved':'pending',Date.now()).run();}
   catch(e){return json({error:String(e.message||e).includes('UNIQUE')?'Account already exists':'Signup failed: '+String(e.message||e)},409);}
   return json({status:isOwner?'approved':'pending',message:isOwner?'Admin account created. Sign in.':'Account created. Waiting for admin approval.'});}
  if(p==='/api/auth/login'&&req.method==='POST'){
   const{email,password}=await req.json();
   const u=await env.DB.prepare('SELECT * FROM users WHERE email=?').bind((email||'').toLowerCase()).first();
   if(!u||await hashPw(password||'',u.salt)!==u.pw_hash)return json({error:'Invalid user id or password'},401);
   if(u.status!=='approved')return json({error:'Waiting for admin approval',status:u.status},403);
   const t=token();await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await sha(t),u.id,Date.now()+30*864e5).run();
   return json({token:t,user:{name:u.name,email:u.email,role:u.role}});}
  if(p==='/api/auth/me'){const u=await user(req,env);if(!u)return json({error:'not signed in'},401);
   let pending=0;if(u.role==='admin'){const r=await env.DB.prepare("SELECT COUNT(*) c FROM users WHERE status='pending'").first();pending=r.c;}
   return json({name:u.name,email:u.email,role:u.role,status:u.status,pending});}
  if(p==='/api/auth/logout'&&req.method==='POST'){const t=(req.headers.get('authorization')||'').replace('Bearer ','');
   await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha(t)).run();return json({ok:true});}
  if(p==='/api/users'){const u=await user(req,env);if(!u||u.role!=='admin')return json({error:'admin only'},403);
   const r=await env.DB.prepare('SELECT id,name,email,role,status,created_at FROM users ORDER BY created_at').all();return json(r.results);}
  if(p==='/api/users/status'&&req.method==='POST'){const u=await user(req,env);if(!u||u.role!=='admin')return json({error:'admin only'},403);
   const{id,status}=await req.json();
   if(status==='remove'){await ensureSavedReportsTable(env);
    await env.DB.prepare('DELETE FROM saved_reports WHERE user_id=?').bind(id).run();
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();
    await env.DB.prepare('DELETE FROM users WHERE id=? AND role!=?').bind(id,'admin').run();}
   else{await env.DB.prepare('UPDATE users SET status=? WHERE id=?').bind(status,id).run();
    if(status!=='approved')await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();}
   return json({ok:true});}
  return json({error:'not found'},404);
 }catch(e){return json({error:String(e.message||e)},500);}
}};
