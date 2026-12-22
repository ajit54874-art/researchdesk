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
 daTotal:['DepreciationDepletionAndAmortization','DepreciationAndAmortization','DepreciationAmortizationAndAccretionNet','DepreciationExpense','DepreciationAndAmortizationExpense'],
 ebitda:['EarningsBeforeInterestTaxesDepreciationAndAmortization'],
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
  if(V.da[i]==null&&has('ebitda',i)&&has('ebit',i)&&V.ebitda[i]>V.ebit[i])
   setDerived('da',i,V.ebitda[i]-V.ebit[i],'EBITDA - EBIT (operating income)',['ebitda','ebit']);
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
  if(!has('capex',i)&&has('ppe',i)&&(has('da',i)||has('depreciation',i))){
   const priorEnd=new Date(Date.parse(periods[i].end)-365*DAY).toISOString().slice(0,10);
   let prior=null,bestGap=Infinity;
   for(const r of S.ppe.rows){const gap=Math.abs(daysBetween(priorEnd,r.end));if(gap<bestGap){bestGap=gap;prior=r;}}
   if(prior&&bestGap<=45){
    const priorVal=prior.val/1e6;
    // Temporarily expose prior PP&E as a component row for the source popup.
    const savedPpe=A.ppe[i];
    setDerived('capex',i,V.ppe[i]-priorVal+(V.da[i]??V.depreciation[i]),
     'Closing PP&E - opening PP&E + depreciation and amortisation (approx. capex, before disposals and impairments)',
     ['ppe','da']);
    if(A.capex[i])A.capex[i].components=[savedPpe,prior,A.da[i]].filter(Boolean);
   }
  }
  // EPS from net income and shares.
  if(V.eps[i]==null&&has('netIncome',i)&&has('shares',i)&&V.shares[i])
   setDerived('eps',i,V.netIncome[i]/V.shares[i],'Net income / diluted shares',['netIncome','shares']);
  if(V.eps[i]==null&&has('netIncome',i)){
   const inst=A.sharesInstant[i];
   if(inst&&inst.val>0)setDerived('eps',i,V.netIncome[i]/(inst.val/1e6),
    'Net income / shares outstanding (cover page)',['netIncome','sharesInstant']);
  }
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

// ---- Search dedupe: one company, one row, every country ----
// Same company listed on both NSE and BSE appears once (NSE preferred, the
// figures are the same company); a company listed only on BSE or only on
// NSE still appears. US share classes of one registrant (same CIK, e.g.
// GOOG/GOOGL) appear once. An exact ticker typed by the user always wins
// its group, so searching GOOG still gives GOOG. Different companies that
// merely share a symbol base or a similar name are NOT merged: India rows
// merge only when base symbol matches AND names are compatible, and
// cross-country rows merge only on an exact normalised legal name
// (Infosys NSE vs Infosys ADR), preferring the home listing.
const normName=n=>String(n||'').toLowerCase().replace(/&/g,' and ')
 .replace(/\b(limited|ltd|inc|incorporated|corp|corporation|company|co|plc|llc|lp|sa|nv|ag|holdings?|group|the)\b/g,' ')
 .replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
const baseTicker=t=>String(t||'').toUpperCase().replace(/\.(NS|BO)$/,'');
function namesCompatible(a,b){
 const na=normName(a),nb=normName(b);
 if(!na||!nb)return true;
 if(na===nb||na.startsWith(nb)||nb.startsWith(na))return true;
 const ta=new Set(na.split(' ')),tb=new Set(nb.split(' '));
 const shared=[...ta].filter(x=>tb.has(x)).length;
 return shared>=Math.min(ta.size,tb.size)*0.6;
}
export function dedupeSearch(results,q=''){
 const query=String(q||'').trim().toLowerCase();
 const exact=x=>x.ticker.toLowerCase()===query||baseTicker(x.ticker).toLowerCase()===query?0:1;
 const pref=x=>{
  if(x.market==='IN')return /\.NS$/i.test(x.ticker)?0:/\.BO$/i.test(x.ticker)?2:1;
  return /-/.test(x.ticker)?2:1; // home India listing, then plain US ticker, then share-class suffix
 };
 const sorted=[...results].sort((a,b)=>exact(a)-exact(b)||pref(a)-pref(b));
 const kept=[];
 for(const x of sorted){
  const dup=kept.some(k=>{
   if(k.market==='IN'&&x.market==='IN')
    return baseTicker(k.ticker)===baseTicker(x.ticker)&&namesCompatible(k.name,x.name);
   if(k.market!=='IN'&&x.market!=='IN'&&k.cik&&x.cik)return Number(k.cik)===Number(x.cik);
   // Cross-country: same legal company, home listing already kept or not.
   return normName(k.name)&&normName(k.name)===normName(x.name);
  });
  if(!dup)kept.push(x);
 }
 // Home listing first when an India row and a foreign ADR both survived
 // exact-ticker preference in different groups is impossible after the
 // name merge above; keep exact matches first, then India, then US.
 return kept.sort((a,b)=>exact(a)-exact(b)||((a.market==='IN'?0:1)-(b.market==='IN'?0:1)));
}

// ---- Annual report PDF text extraction (company published reports) ----
// Minimal, dependency-free extractor for the text layer of exchange-filed
// annual report PDFs: indirect objects, FlateDecode streams, ToUnicode
// CMaps (bfchar/bfrange, 1 and 2 byte codes), page font resources with
// parent inheritance, and Tj/TJ text with positions so two-column
// statement pages keep left and right columns apart. It is deliberately
// bounded (file size, stream count, decompressed bytes) and every figure
// taken from it is cross-checked before use; on any failure the caller
// falls back to the vendor summary, labelled as such.
async function inflatePdfStream(raw){
 try{
  const ds=new DecompressionStream('deflate');
  const out=await new Response(new Blob([raw]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(out);
 }catch(e){return null;}
}
function parseCMap(text){
 const map=new Map();let codeLen=1;
 // Codespace often claims <0000><FFFF> even for 1-byte TrueType fonts;
 // the bfchar key width is the truth.
 for(const m of text.matchAll(/beginbf(?:char|range)[\s\S]*?<([0-9A-Fa-f]+)>/g))
  codeLen=Math.max(codeLen,m[1].length/2);
 const hexToStr=h=>{let out='';for(let i=0;i+4<=h.length;i+=4)out+=String.fromCharCode(parseInt(h.slice(i,i+4),16));return out;};
 for(const sec of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
  for(const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g))
   map.set(parseInt(m[1],16),hexToStr(m[2]));
 for(const sec of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)){
  for(const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g)){
   const lo=parseInt(m[1],16),hi=parseInt(m[2],16);
   if(m[3]){const base=parseInt(m[3].slice(-4),16),prefix=m[3].slice(0,-4);
    for(let c=lo;c<=hi&&c-lo<10000;c++)map.set(c,hexToStr(prefix+(base+c-lo).toString(16).padStart(4,'0')));}
   else if(m[4]){const vals=[...m[4].matchAll(/<([0-9A-Fa-f]+)>/g)].map(x=>hexToStr(x[1]));
    vals.forEach((v,i)=>map.set(lo+i,v));}
  }
 }
 return{map,codeLen};
}
export async function extractPdfPages(bytes,{maxBytes=30e6,maxStreams=4000}={}){
 if(!bytes||bytes.length>maxBytes)return[];
 const latin=new TextDecoder('latin1').decode(bytes);
 const objs=new Map();
 const re=/(\d+)\s+\d+\s+obj\b/g;let m;
 while((m=re.exec(latin))){
  const start=m.index+m[0].length,end=latin.indexOf('endobj',start);
  if(end<0)break;
  objs.set(+m[1],{dict:latin.slice(start,Math.min(end,start+6000)),start,end});
 }
 if(!objs.size)return[];
 const streamOf=async o=>{
  const s=latin.indexOf('stream',o.start);
  if(s<0||s>o.end)return null;
  let ds=s+6;if(latin[ds]==='\r')ds++;if(latin[ds]==='\n')ds++;
  const de=latin.lastIndexOf('endstream',o.end);
  if(de<=ds)return null;
  let raw=bytes.subarray(ds,de);
  if(raw.at(-1)===10)raw=raw.subarray(0,-1);
  if(raw.at(-1)===13)raw=raw.subarray(0,-1);
  if(/FlateDecode/.test(o.dict))return inflatePdfStream(raw);
  if(/DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode/.test(o.dict))return null;
  return raw;
 };
 // ToUnicode CMaps by object id, then font object id -> cmap.
 const cmapByObj=new Map();
 let streams=0;
 for(const[id,o]of objs){
  if(streams>maxStreams)break;
  if(!/stream/.test(latin.slice(o.start,Math.min(o.end,o.start+6000))))continue;
  if(/\/Subtype\s*\/(Image|Type1C|CIDFontType\d|TrueType)/.test(o.dict)||/\/FontFile/.test(o.dict))continue;
  const b=await streamOf(o);streams++;
  if(!b||b.length>3e6)continue;
  const t=new TextDecoder('latin1').decode(b.subarray(0,Math.min(b.length,200000)));
  if(t.includes('beginbf'))cmapByObj.set(id,parseCMap(new TextDecoder('latin1').decode(b)));
 }
 const fontCmap=new Map();
 for(const[id,o]of objs){
  const tu=o.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
  if(tu&&cmapByObj.has(+tu[1]))fontCmap.set(id,cmapByObj.get(+tu[1]));
 }
 const refDict=(dict,key)=>{
  const at=dict.search(new RegExp('/'+key+'\\b'));
  if(at>=0){
   const rest=dict.slice(at+key.length+1);
   const open=rest.indexOf('<<');
   const ref=rest.match(/^\\s*(\\d+)\\s+\\d+\\s+R/);
   if(ref&&(!open||rest.indexOf(ref[0])<open))return objs.get(+ref[1])?.dict||'';
   if(open>=0){ // balanced << >> so nested resource dicts survive
    let depth=0;
    for(let i=open;i<rest.length-1;i++){
     if(rest[i]==='<'&&rest[i+1]==='<'){depth++;i++;}
     else if(rest[i]==='>'&&rest[i+1]==='>'){depth--;i++;if(!depth)return rest.slice(open+2,i-1);}
    }
   }
  }
  return '';
 };
 const pageFonts=(o,depth=0)=>{
  const fonts={};
  const res=refDict(o.dict,'Resources');
  const fontDict=refDict(res,'Font')||res;
  for(const fm of fontDict.matchAll(/\/([A-Za-z0-9_+-]+)\s+(\d+)\s+\d+\s+R/g))
   if(fontCmap.has(+fm[2]))fonts[fm[1]]=fontCmap.get(+fm[2]);
  if(!Object.keys(fonts).length&&depth<4){
   const parent=o.dict.match(/\/Parent\s+(\d+)\s+\d+\s+R/);
   if(parent&&objs.has(+parent[1]))return pageFonts(objs.get(+parent[1]),depth+1);
  }
  return fonts;
 };
 const decodeBytes=(raw,cmap)=>{
  if(!cmap)return new TextDecoder('latin1').decode(raw);
  let out='';
  if(cmap.codeLen>=2){for(let i=0;i+1<raw.length;i+=2)out+=cmap.map.get((raw[i]<<8)|raw[i+1])??'';}
  else for(const b of raw)out+=cmap.map.get(b)??String.fromCharCode(b);
  return out;
 };
 const unescapePdfString=s=>{
  const bytes=[];
  for(let i=0;i<s.length;i++){
   const c=s[i];
   if(c==='\\'){
    const n=s[++i];
    if(n==='n')bytes.push(10);else if(n==='r')bytes.push(13);else if(n==='t')bytes.push(9);
    else if(n>='0'&&n<='7'){let oct=n;for(let k=0;k<2&&s[i+1]>='0'&&s[i+1]<='7';k++)oct+=s[++i];bytes.push(parseInt(oct,8));}
    else if(n!==undefined)bytes.push(n.charCodeAt(0)&255);
   }else bytes.push(c.charCodeAt(0)&255);
  }
  return new Uint8Array(bytes);
 };
 const pages=[];
 const pageObjs=[...objs.values()].filter(o=>/\/Type\s*\/Page(?![a-zA-Z])/.test(o.dict));
 for(const page of pageObjs){
  if(pages.length>900)break;
  const fonts=pageFonts(page);
  const contents=[];
  const carr=page.dict.match(/\/Contents\s*\[([^\]]*)\]/);
  const cref=page.dict.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
  if(carr)for(const cm of carr[1].matchAll(/(\d+)\s+\d+\s+R/g))contents.push(+cm[1]);
  else if(cref)contents.push(+cref[1]);
  const runs=[];
  const xobjectsOf=o=>{
   const res=refDict(o.dict,'Resources');
   const xo=refDict(res,'XObject')||res;const map={};
   for(const xm of xo.matchAll(/\/([A-Za-z0-9_+-]+)\s+(\d+)\s+\d+\s+R/g))map[xm[1]]=+xm[2];
   return map;
  };
  const processContent=async(cid,fonts,offX,offY,depth)=>{
   const co=objs.get(cid);if(!co||depth>4)return;
   const b=await streamOf(co);if(!b||b.length>5e6)return;
   const t=new TextDecoder('latin1').decode(b);
   const xobjects=xobjectsOf(co);
   let font=null,x=0,y=0,lineX=0,lineY=0,scaleX=1,scaleY=1;
   let cmX=0,cmY=0;const stack=[];
   const tok=/\/([A-Za-z0-9_+-]+)\s+[\d.]+\s+Tf|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm|(-?[\d.]+)\s+(-?[\d.]+)\s+T[dD]|T\*|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+cm|\/([A-Za-z0-9_+-]+)\s+Do|\bq\b|\bQ\b|<([0-9A-Fa-f\s]+)>\s*Tj|\(((?:\\.|[^\\()])*)\)\s*Tj|\[((?:[^\]]|\](?!\s*TJ))*)\]\s*TJ/g;
   let tm;
   while((tm=tok.exec(t))){
    if(tm[1]){font=fonts[tm[1]]||null;continue;}
    if(tm[6]!==undefined){scaleX=Math.abs(+tm[2])||1;scaleY=Math.abs(+tm[5])||1;x=lineX=+tm[6];y=lineY=+tm[7];continue;}
    if(tm[8]!==undefined){lineX+=(+tm[8])*scaleX;lineY+=(+tm[9])*scaleY;x=lineX;y=lineY;continue;}
    if(tm[0]==='T*'){lineY-=12;x=lineX;y=lineY;continue;}
    if(tm[15]!==undefined){cmX+=+tm[14];cmY+=+tm[15];continue;}
    if(tm[16]){ // Form XObject: statement pages are often one form per page
     const fid=xobjects[tm[16]];const fo=fid?objs.get(fid):null;
     if(fo&&/\/Subtype\s*\/Form/.test(fo.dict)){
      const mat=fo.dict.match(/\/Matrix\s*\[([^\]]*)\]/);
      const mv=mat?mat[1].trim().split(/\s+/).map(Number):[];
      await processContent(fid,{...fonts,...pageFonts(fo)},offX+cmX+(mv[4]||0),offY+cmY+(mv[5]||0),depth+1);
     }
     continue;
    }
    if(tm[0]==='q'){stack.push([cmX,cmY]);continue;}
    if(tm[0]==='Q'){const prev=stack.pop();if(prev){cmX=prev[0];cmY=prev[1];}continue;}
    let text='';
    if(tm[17]!==undefined){
     const hex=tm[17].replace(/\s+/g,'');
     const raw=new Uint8Array(hex.length/2);
     for(let i=0;i<raw.length;i++)raw[i]=parseInt(hex.slice(i*2,i*2+2),16);
     text=decodeBytes(raw,font);
    }else if(tm[18]!==undefined){
     text=decodeBytes(unescapePdfString(tm[18]),font);
    }else if(tm[19]!==undefined){
     for(const part of tm[19].matchAll(/<([0-9A-Fa-f\s]+)>|\(((?:\\.|[^\\()])*)\)|(-?[\d.]+)/g)){
      if(part[1]!==undefined){
       const hex=part[1].replace(/\s+/g,'');
       const raw=new Uint8Array(Math.floor(hex.length/2));
       for(let i=0;i<raw.length;i++)raw[i]=parseInt(hex.slice(i*2,i*2+2),16);
       text+=decodeBytes(raw,font);
      }else if(part[2]!==undefined)text+=decodeBytes(unescapePdfString(part[2]),font);
      else if(part[3]!==undefined&&+part[3]<-120)text+=' ';
     }
    }
    text=text.replace(/\u001f/g,'fi').replace(/[\u001d\u001e]/g,'fl').replace(/[\u0000-\u001c\u007f]/g,' ').replace(/\s+/g,' ').trim();
    if(text)runs.push({x:Math.round(x+offX+cmX),y:Math.round(y+offY+cmY),text});
   }
  };
  for(const cid of contents)await processContent(cid,fonts,0,0,0);
  if(runs.length)pages.push(runs);
 }
 return pages;
}
// Group positioned runs into lines. Two-column statement pages are split
// at the page midline so a right-column label never steals left-column
// numbers. Returns [{text, side}] in reading order, side 0 left/full,
// 1 right column.
export function pdfLines(pages){
 const lines=[];
 pages.forEach((runs,pageIdx)=>{
  const maxX=Math.max(...runs.map(r=>r.x),0);
  const twoCol=maxX>420&&runs.some(r=>r.x>300&&r.x<maxX*0.75);
  const split=twoCol?Math.max(280,maxX*0.52):Infinity;
  const byKey=new Map();
  for(const r of runs){
   const side=r.x>=split?1:0;
   const key=side+':'+Math.round(r.y/3);
   if(!byKey.has(key))byKey.set(key,{side,y:r.y,parts:[]});
   byKey.get(key).parts.push(r);
  }
  const pageLines=[...byKey.values()].sort((a,b)=>b.y-a.y||a.side-b.side)
   .map(l=>({side:l.side,y:l.y,page:pageIdx,text:l.parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(' ').replace(/\s+/g,' ').trim()}))
   .filter(l=>l.text);
  lines.push(...pageLines,{side:0,y:-1,page:pageIdx,text:'\f'});
 });
 return lines;
}

// ---- Parse key statements from a company published annual report ----
// Consolidated statements preferred, standalone labelled when that is all
// the report contains. Each statement gives current and prior year, so
// the latest report plus the report from two years earlier cover four
// years on one consistent basis. Figures converted to INR crore.
const flatText=s=>String(s||'').toLowerCase().replace(/[^a-z]/g,'');
function lineNumbers(text){
 const out=[];
 for(const m of String(text).matchAll(/\(\s*-?[\d,]+(?:\.\d+)?\s*\)|-?[\d,]+(?:\.\d+)?/g)){
  const raw=m[0].trim();const neg=raw.startsWith('(');
  const v=parseFloat(raw.replace(/[(),]/g,''));
  if(isFinite(v))out.push(neg?-v:v);
 }
 return out;
}
export function parseAnnualReport(lines,reportYear){
 const findSection=(patterns,mustHave)=>{
  let best=null;
  lines.forEach((l,i)=>{
   if(best!=null)return;
   const f=flatText(l.text);
   // Table of contents entries end in a page number or dot leaders.
   if(l.text.includes('...')||l.text.length>110||/\d\s*$/.test(l.text.trim()))return;
   if(!patterns.some(p=>f.startsWith(p)||f===p+'contd'))return;
   const window=lines.slice(i,i+40).map(x=>flatText(x.text)).join(' ');
   if(!mustHave.some(p=>window.includes(p)))return;
   best=i;
  });
  return best;
 };
 const sectionLines=idx=>{
  if(idx==null)return[];
  const startPage=lines[idx].page;
  const out=[];
  for(let i=idx;i<lines.length&&out.length<260;i++){
   if(lines[i].page>startPage+1)break;
   out.push(lines[i]);
  }
  return out;
 };
 let basis='consolidated';
 let plIdx=findSection(['consolidatedstatementofprofitandloss','consolidatedprofitandlossaccount'],
  ['revenuefromoperations','interestedearned','interestearned','totalincome']);
 if(plIdx==null){basis='standalone';
  plIdx=findSection(['statementofprofitandloss','profitandlossaccount'],['revenuefromoperations','interestearned','totalincome']);}
 if(plIdx==null)return null;
 const bsIdx=findSection([basis+'balancesheet'],['totalassets','assets','capitalandliabilities']);
 const cfIdx=findSection([basis+'statementofcashflows',basis+'cashflowstatement'],
  ['operatingactivities','cashflowsfromoperating']);
 const pl=sectionLines(plIdx),bs=sectionLines(bsIdx),cf=sectionLines(cfIdx);
 const unitScale=sec=>{
  const head=sec.slice(0,25).map(l=>l.text.toLowerCase()).join(' ');
  if(/in\s*['’]000|in thousands/.test(head))return 1/10000;
  if(/in million/.test(head))return 0.1;
  if(/in lakh/.test(head))return 0.01;
  if(/in billion/.test(head))return 100;
  return 1; // crore, the Indian annual report norm
 };
 const scale=unitScale(pl),bsScale=unitScale(bs),cfScale=unitScale(cf);
 // Values for a label: numbers on the label line plus same-row lines
 // (label column and value column split), last two are current/prior.
 const numericLine=t=>{const toks=t.trim().split(/\s+/);
  return toks.length<=6&&toks.every(x=>/^\(?-?[\d,]+(\.\d+)?\)?$/.test(x)||/^[0-9]+[A-Za-z]?$/.test(x)||x==='-')&&
   lineNumbers(t).length>=2;};
 const valuesFor=(sec,patterns,{all=false}={})=>{
  const hits=[];
  sec.forEach((l,i)=>{
   const t=l.text.toLowerCase().replace(/\s+/g,' ').trim();
   if(!patterns.some(p=>p.test(t)))return;
   let nums=lineNumbers(l.text);
   for(const o of sec)if(o!==l&&o.page===l.page&&Math.abs((o.y??0)-(l.y??0))<=4&&
     (o.side===l.side||numericLine(o.text)))
    nums=nums.concat(lineNumbers(o.text));
   if(nums.length<2&&sec[i+1]&&numericLine(sec[i+1].text))
    nums=nums.concat(lineNumbers(sec[i+1].text));
   if(nums.length>=2)hits.push([nums.at(-2),nums.at(-1)]);
   else if(nums.length===1)hits.push([nums[0],null]);
  });
  return all?hits:(hits[0]||null);
 };
 const scaled=(pair,s)=>pair?pair.map(v=>v==null?null:v*s):null;
 const F={};
 const put=(key,pair,s=scale)=>{const v=scaled(pair,s);if(v&&(v[0]!=null||v[1]!=null))F[key]=v;};
 put('revenue',valuesFor(pl,[/^revenue from operations\b/,/^revenue from operation\b/]));
 put('otherIncome',valuesFor(pl,[/^other income\b/]));
 put('totalIncome',valuesFor(pl,[/^total income\b/]));
 put('interestEarned',valuesFor(pl,[/^interest earned\b/]));
 put('financeCosts',valuesFor(pl,[/^finance costs?\b/,/^interest expended\b/]));
 put('operatingExpenses',valuesFor(pl,[/^operating expenses\b/]));
 put('provisions',valuesFor(pl,[/^provisions and contingencies\b/]));
 put('da',valuesFor(pl,[/^depreciation.*(amortisation|amortization|depletion|expense)/,/^depreciation and amortisation\b/]));
 if(!F.da)put('da',valuesFor(cf,[/^depreciation on fixed assets\b/,/^depreciation and amortisation\b/]),cfScale);
 put('pretaxIncome',valuesFor(pl,[/^profit before tax\b/,/^profit before share of profit/,/^profit before exceptional/]));
 put('taxExpense',valuesFor(pl,[/^total tax expense\b/,/^tax expense\b/]));
 if(!F.taxExpense){
  const cur=valuesFor(pl,[/^current tax\b/]),def=valuesFor(pl,[/^deferred tax\b/]);
  if(cur)put('taxExpense',[cur[0]+(def?.[0]||0),cur[1]!=null?cur[1]+(def?.[1]||0):null]);
 }
 put('profitYear',valuesFor(pl,[/^profit for the year\b/,/^consolidated net profit for the year before minority/,
  /^net profit for the year\b/,/^profit after tax\b/]));
 put('ownersProfit',valuesFor(pl,[/^owners of the parent/,/owners of the company/,/shareholders of the company/,
  /attributable to equity holders/,/consolidated net profit for the year attributable to the group/,
  /^equity holders of the (parent|company)/]));
 put('minorityIncome',valuesFor(pl,[/^less\s*:?\s*minority interest/,/^non-controlling interests?\s*$/]));
 const epsPair=valuesFor(pl,[/^diluted\b/])||valuesFor(pl,[/basic and diluted/]);
 if(epsPair)F.eps=epsPair; // per share rupees, not scaled
 const sharePair=valuesFor(pl,[/weighted average.*shares/,/^diluted \(in shares\)/]);
 if(sharePair)F.weightedShares=sharePair.map(v=>v==null?null:(v>1e6?v/1e7:v)); // crore shares
 // Bank revenue is total income (interest earned plus other income).
 if(!F.revenue&&F.interestEarned){
  F.revenue=F.interestEarned.map((v,i)=>v==null?null:v+(F.otherIncome?.[i]||0));
  F.bankRevenue=true;
 }
 if(!F.revenue&&F.totalIncome&&F.otherIncome)
  F.revenue=F.totalIncome.map((v,i)=>v==null?null:v-(F.otherIncome[i]||0));
 // EBIT derived from reported components, formula labelled by caller.
 if(F.pretaxIncome&&F.financeCosts)
  F.ebit=F.pretaxIncome.map((v,i)=>v==null?null:v+(F.financeCosts[i]||0)-(F.otherIncome?.[i]||0));
 else if(F.bankRevenue&&F.revenue&&F.financeCosts&&F.operatingExpenses)
  F.ebit=F.revenue.map((v,i)=>v==null?null:v-(F.financeCosts[i]||0)-(F.operatingExpenses[i]||0));
 // Balance sheet and cash flow.
 const sumPairs=hits=>hits.length?hits.reduce((a,p)=>[ (a[0]||0)+(p[0]||0),(a[1]||0)+(p[1]||0)],[0,0]):null;
 put('assets',valuesFor(bs,[/^total assets\b/]),bsScale);
 if(!F.assets){const totals=valuesFor(bs,[/^total$/],{all:true});
  if(totals.length)put('assets',totals.reduce((a,p)=>p[0]>a[0]?p:a),bsScale);}
 put('currentAssets',valuesFor(bs,[/^total current assets\b/]),bsScale);
 put('currentLiabilities',valuesFor(bs,[/^total current liabilities\b/]),bsScale);
 put('cash',valuesFor(bs,[/^cash and cash equivalents\b/,/^cash and balances with reserve bank/]),bsScale);
 put('otherBankBalances',valuesFor(bs,[/^other balances with banks\b/,/^balances with banks and money at call/]),bsScale);
 const borrowings=valuesFor(bs,[/^borrowings\b/],{all:true});
 const leases=valuesFor(bs,[/^lease liabilities\b/],{all:true});
 const debtPair=sumPairs([...borrowings,...leases]);
 if(debtPair)put('debt',debtPair,bsScale);
 put('equity',valuesFor(bs,[/^total equity\s*$/, /^total equity\b(?! attributable)/]),bsScale);
 if(!F.equity){
  const cap=valuesFor(bs,[/^capital$/]),res=valuesFor(bs,[/^reserves and surplus\b/]),
   min=valuesFor(bs,[/^minority interest\b/]);
  if(cap&&res)put('equity',[cap[0]+res[0]+(min?.[0]||0),cap[1]!=null?cap[1]+res[1]+(min?.[1]||0):null],bsScale);
 }
 put('minorities',valuesFor(bs,[/^non-controlling interests?\b/,/^minority interest\b/]),bsScale);
 put('cfo',valuesFor(cf,[/net cash.*from operating activities/,/net cash flows? from operating/]),cfScale);
 const capexPair=valuesFor(cf,[/purchase of property,? plant/,/expenditure (for|on) property/,/purchase of fixed assets/,
  /payments? for (purchase of )?property/,/^capital expenditure\b/]);
 if(capexPair)put('capex',capexPair.map(v=>v==null?null:Math.abs(v)),cfScale);
 const divPair=valuesFor(cf,[/dividend(s)? paid/,/payment of dividend/]);
 if(divPair)put('dividends',divPair.map(v=>v==null?null:Math.abs(v)),cfScale);
 if(!F.revenue&&!F.profitYear&&!F.ownersProfit)return null;
 return{basis,years:[reportYear,reportYear-1],fields:F,
  found:Object.keys(F).filter(k=>k!=='bankRevenue')};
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
 // Vendor statement history where the summary carries it (many Indian
 // listings have empty operating fields, annual report fills those).
 const stmt=(mod,keys)=>annual.map((x,i)=>{
  const rows=r[mod]?.[mod]||r[mod]?.balanceSheetStatements||r[mod]?.cashflowStatements||[];
  const row=[...rows].reverse()[i]||{};
  for(const k of keys){const v=crore(raw(row[k]));if(v!=null&&v!==0)return v;}
  return null;});
 const histEbit=annual.map(x=>{const v=crore(raw(x.operatingIncome))??crore(raw(x.ebit));return v||null;});
 const histGross=annual.map(x=>crore(raw(x.grossProfit))||null);
 const histInterest=annual.map(x=>crore(raw(x.interestExpense)));
 const histTax=annual.map(x=>crore(raw(x.incomeTaxExpense)));
 const histPretax=annual.map(x=>crore(raw(x.incomeBeforeTax)));
 const histRd=annual.map(x=>crore(raw(x.researchDevelopment)));
 const histCfo=stmt('cashflowStatementHistory',['totalCashFromOperatingActivities','netCashProvidedByOperatingActivities']);
 const histCapex=stmt('cashflowStatementHistory',['capitalExpenditures']).map(v=>v==null?null:Math.abs(v));
 const histDa=stmt('cashflowStatementHistory',['depreciation','depreciationAndAmortization']);
 const histDiv=stmt('cashflowStatementHistory',['dividendsPaid']).map(v=>v==null?null:Math.abs(v));
 const histCash=stmt('balanceSheetHistory',['cash','cashAndCashEquivalents']);
 const histDebt=annual.map((x,i)=>{
  const rows=[...(r.balanceSheetHistory?.balanceSheetStatements||[])].reverse();
  const row=rows[i]||{};const a=crore(raw(row.shortLongTermDebt)),b=crore(raw(row.longTermDebt));
  return a==null&&b==null?null:(a||0)+(b||0);});
 const histEquity=stmt('balanceSheetHistory',['totalStockholderEquity','totalEquityGrossMinorityInterest']);
 const histAssets=stmt('balanceSheetHistory',['totalAssets']);
 const histCurrA=stmt('balanceSheetHistory',['totalCurrentAssets']);
 const histCurrL=stmt('balanceSheetHistory',['totalCurrentLiabilities']);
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
 const ebit=[...histEbit],da=[...histDa],capex=[...histCapex],
  cfo=[...histCfo],grossProfit=[...histGross],eps=annual.map(()=>null),dividends=[...histDiv];
 const opMargin=raw(fin.operatingMargins),revTtm=crore(raw(fin.totalRevenue)),ebitdaTtm=crore(raw(fin.ebitda));
 if(n&&ebit[last]==null&&opMargin!=null&&revenue[last]!=null){
  ebit[last]=opMargin*revenue[last];
  derivedNotes.push({field:'ebit',year:years[last],periodEnd:periodEnds[last],
   formula:'Operating margin (Yahoo TTM) x latest annual revenue'});
 }
 if(n&&da[last]==null&&ebitdaTtm!=null&&opMargin!=null&&revTtm!=null&&ebitdaTtm-opMargin*revTtm>0){
  da[last]=ebitdaTtm-opMargin*revTtm;
  derivedNotes.push({field:'da',year:years[last],periodEnd:periodEnds[last],
   formula:'EBITDA (TTM) - operating margin x revenue (TTM)'});
 }
 const ocf=crore(raw(fin.operatingCashflow)),fcf=crore(raw(fin.freeCashflow));
 if(n&&cfo[last]==null&&ocf!=null)cfo[last]=ocf;
 if(n&&capex[last]==null&&ocf!=null&&fcf!=null&&ocf-fcf>0){
  capex[last]=ocf-fcf;
  derivedNotes.push({field:'capex',year:years[last],periodEnd:periodEnds[last],
   formula:'Operating cash flow (TTM) - free cash flow (TTM)'});
 }
 if(n&&grossProfit[last]==null&&raw(fin.grossProfits)!=null)grossProfit[last]=crore(raw(fin.grossProfits));
 if(shares)annual.forEach((x,i)=>{if(netIncome[i]!=null)eps[i]=netIncome[i]/shares;});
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
  grossProfit,rd:histRd,interest:histInterest,taxExpense:histTax,
  pretaxIncome:histPretax,dividends,assets:histAssets,currentAssets:histCurrA,
  currentLiabilities:histCurrL,cashHistory:histCash,debtHistory:histDebt,
  equityHistory:histEquity,cash,debt,netDebt:(debt||0)-(cash||0),equity,shares,eps,minorities:null,
  derived,basisChange,beta:raw(stats.beta),riskFreeRate:0.068,equityRiskPremium:0.055,taxRate:0.2517,
  sector:profile.industry||profile.sector||'',industry:profile.industry||'',
  dataQuality:{latestPeriodEnd:periodEnds[last]||null,missing,derived:derivedNotes,basisChange,
   note:(fx!==1?'Vendor TTM cash, debt and cash-flow figures were reported in '+finRaw.financialCurrency+' and converted to INR at the live USDINR rate. ':'')+'India figures are a vendor annual summary in INR crore, not exchange XBRL. Latest EBIT, depreciation and capex are derived from TTM margins and cash flow, formulas shown. History for those three is not in the free vendor summary. Verify revenue basis (standalone or consolidated) against the BSE/NSE results filing before analyst sign-off.'},
  sources,roe:raw(fin.returnOnEquity)};
}
// Merge parsed annual-report statements into vendor financials. Annual
// report wins where it parses and cross-checks against the vendor order
// of magnitude; vendor remains the labelled fallback elsewhere.
export function mergeAnnualReports(fin,reports){
 // reports: [{year,url,filed,parsed}]
 const applied=[];
 for(const rep of reports){
  const ar=rep.parsed;if(!ar)continue;
  const F=ar.fields;
  // Cross-check: parsed revenue or owners profit must be same order of
  // magnitude as vendor for a shared year, else the parse is rejected.
  let checked=false,ok=false;
  ar.years.forEach((y,k)=>{
   const i=fin.years.indexOf(String(y));if(i<0)return;
   const pairs=[[F.revenue?.[k],fin.revenue[i]],[F.ownersProfit?.[k]||F.profitYear?.[k],fin.netIncome[i]]];
   for(const[a,b]of pairs)if(a>0&&b>0){checked=true;const r=a/b;if(r>0.35&&r<2.8)ok=true;}
  });
  if(checked&&!ok)continue;
  const src=(label,derivedFlag=false,formula=null)=>({tag:label,namespace:'BSE annual report filing',
   form:`Annual report FY${rep.year-1}-${String(rep.year).slice(2)} (${ar.basis})`,
   filed:rep.filed||'',end:`${rep.year}-03-31`,start:null,accession:rep.scrip||'',
   derived:derivedFlag,...(formula?{formula}:{}),url:rep.url});
  const setArr=(key,pair,label,derivedFlag=false,formula=null)=>{
   if(!pair)return;
   ar.years.forEach((y,k)=>{
    const i=fin.years.indexOf(String(y));
    if(i<0||pair[k]==null||!isFinite(pair[k]))return;
    fin[key][i]=pair[k];
    if(fin.derived?.[key])fin.derived[key][i]=derivedFlag;
    if(fin.sources?.[key])fin.sources[key][i]=src(label,derivedFlag,formula);
    if(!applied.includes(key))applied.push(key);
   });
  };
  setArr('revenue',F.revenue,'Revenue from operations (annual report)');
  setArr('netIncome',F.ownersProfit||F.profitYear,'Profit attributable to owners (annual report)');
  setArr('ebit',F.ebit,'Operating profit (annual report)',true,
   F.bankRevenue?'Total income - interest expended - operating expenses (before provisions)'
    :'Profit before tax + finance costs - other income');
  setArr('da',F.da,'Depreciation and amortisation (annual report)');
  setArr('capex',F.capex,'Capital expenditure (annual report cash flow)');
  setArr('cfo',F.cfo,'Net cash from operating activities (annual report)');
  setArr('eps',F.eps,'Diluted EPS (annual report)');
  setArr('interest',F.financeCosts,'Finance costs (annual report)');
  setArr('taxExpense',F.taxExpense,'Tax expense (annual report)');
  setArr('pretaxIncome',F.pretaxIncome,'Profit before tax (annual report)');
  setArr('dividends',F.dividends,'Dividends paid (annual report cash flow)');
  setArr('assets',F.assets,'Total assets (annual report)');
  setArr('currentAssets',F.currentAssets,'Total current assets (annual report)');
  setArr('currentLiabilities',F.currentLiabilities,'Total current liabilities (annual report)');
  setArr('cashHistory',F.cash,'Cash and cash equivalents (annual report)');
  setArr('debtHistory',F.debt,'Borrowings and lease liabilities (annual report)',true,
   'Borrowings (current plus non-current) + lease liabilities');
  setArr('equityHistory',F.equity,'Total equity (annual report)');
  // Latest balance sheet from the newest report applied.
  const latestK=ar.years.indexOf(Math.max(...ar.years));
  if(rep.year>=Math.max(...fin.years.map(Number))){
   if(F.cash?.[latestK]!=null){fin.cash=F.cash[latestK]+(F.otherBankBalances?.[latestK]||0);
    fin.sources.cash=[src('Cash and bank balances (annual report)',!!F.otherBankBalances,
     F.otherBankBalances?'Cash and balances with RBI / cash equivalents + balances with banks':null)];}
   if(F.debt?.[latestK]!=null){fin.debt=F.debt[latestK];
    fin.sources.debt=[src('Borrowings and lease liabilities (annual report)',true,
     'Borrowings (current plus non-current) + lease liabilities')];}
   if(F.equity?.[latestK]!=null){fin.equity=F.equity[latestK];
    fin.sources.equity=[src('Total equity (annual report)')];}
   if(F.minorities?.[latestK]!=null){fin.minorities=F.minorities[latestK];
    fin.sources.minorities=[src('Non-controlling interest (annual report)')];}
   if(F.weightedShares?.[latestK]>0)fin.shares=F.weightedShares[latestK];
   else if(F.ownersProfit?.[latestK]&&F.eps?.[latestK]>0)fin.shares=F.ownersProfit[latestK]/F.eps[latestK];
   fin.netDebt=(fin.debt||0)-(fin.cash||0);
   if(fin.equity&&fin.netIncome.at(-1)!=null)fin.roe=fin.netIncome.at(-1)/fin.equity;
  }
  fin.annualReport={basis:ar.basis,year:rep.year,url:rep.url,fields:applied.slice(),
   note:`Key figures are taken from the company published annual report filed on BSE (${ar.basis} statements, INR crore), latest report plus the report from two years earlier for history. EBIT is derived from reported components, formula in source popup. Vendor summary is only the fallback for fields the annual report parse could not read.`};
 }
 if(applied.length){
  // Consistent annual-report basis removes the vendor basis-change flag
  // when revenue history now comes from the reports.
  if(applied.includes('revenue')&&fin.revenue.every(v=>v!=null)){fin.basisChange=null;
   if(fin.dataQuality)fin.dataQuality.basisChange=null;}
  const last=fin.years.length-1;
  fin.dataQuality.missing=['revenue','ebit','netIncome','da','capex']
   .filter(k=>fin[k]?.[last]==null);
  fin.dataQuality.note=fin.annualReport.note+
   (fin.dataQuality.missing.length?` Still not reported or calculable: ${fin.dataQuality.missing.join(', ')}.`:'');
 }
 return fin;
}
const annualReportCache=new Map();
async function indiaAnnualReports(symbol,fin){
 const base=symbol.replace(/\.(NS|BO)$/,'');
 if(annualReportCache.has(base))return annualReportCache.get(base);
 const out=[];
 try{
  const html=await fetch('https://api.bseindia.com/BseIndiaAPI/api/PeerSmartSearch/w?Type=EQ&text='+encodeURIComponent(base),
   {headers:BSE_HEADERS}).then(r=>r.text());
  // Entries: liclick('500325','Reliance Industries Ltd') with the symbol in
  // <strong>RELIANCE</strong>. Match the exact symbol so RELIANCE does not
  // resolve to Reliance Infrastructure.
  let scrip=/^\d{5,6}$/.test(base)?base:null; // BSE-only numeric ticker is the scrip code
  for(const m of html.matchAll(/liclick\\?'(\d+)'[\s\S]{0,300}?<strong>([^<]+)<\/strong>/g))
   if(m[2].trim().toUpperCase()===base){scrip=m[1];break;}
  if(!scrip)scrip=html.match(/liclick\\?'(\d+)'/)?.[1]||null;
  if(scrip){
   fin.bseCode=scrip;
   const list=await fetch('https://api.bseindia.com/BseIndiaAPI/api/AnnualReport/w?scripcode='+scrip,
    {headers:BSE_HEADERS}).then(r=>r.json()).catch(()=>null);
   const rows=(list?.Table||[]).map(r=>({year:+r.year,file:String(r.file_name||'').replace(/\\/g,''),
     filed:(r.dt_tm||'').slice(0,10)}))
    .filter(r=>r.year&&r.file.endsWith('.pdf')||r.file.endsWith('.pdf.pdf'))
    .sort((a,b)=>b.year-a.year);
   const byYear=new Map();
   for(const r of rows)if(!byYear.has(r.year))byYear.set(r.year,r);
   const years=[...byYear.keys()].sort((a,b)=>b-a);
   const wanted=[years[0],years.find(y=>y===years[0]-2)].filter(Boolean);
   for(const y of wanted){
    const row=byYear.get(y);
    const file=row.file.replace(/\.pdf\.pdf$/,'.pdf');
    const url='https://www.bseindia.com/xml-data/corpfiling/AttachHis/'+file;
    try{
     const res=await fetch(url,{headers:{'User-Agent':BSE_HEADERS['User-Agent'],Referer:'https://www.bseindia.com/'},signal:AbortSignal.timeout(25000)});
     if(!res.ok)continue;
     const bytes=new Uint8Array(await res.arrayBuffer());
     if(bytes.length<10000||bytes.length>30e6)continue;
     const lines=pdfLines(await extractPdfPages(bytes));
     const parsed=parseAnnualReport(lines,y);
     if(parsed)out.push({year:y,url,filed:row.filed,scrip,parsed});
     if(!out.length)break; // latest report unreadable, do not fetch more
    }catch(e){/* vendor fallback stays labelled */}
   }
  }
 }catch(e){/* annual report is best effort, vendor fallback labelled */}
 annualReportCache.set(base,out);
 return out;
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
 // Company published annual reports from BSE: parse consolidated
 // statements and override the vendor summary where they cross-check.
 const filings=[];
 const reports=await indiaAnnualReports(sym,fin).catch(()=>[]);
 if(reports.length){
  mergeAnnualReports(fin,reports);
  for(const r of reports)filings.push({form:`Annual report FY${r.year-1}-${String(r.year).slice(2)} (${r.parsed.basis})`,
   filed:r.filed,accession:r.scrip,url:r.url});
 }
 return{name:meta.longName||meta.shortName||sym,ticker:sym,cik:null,sic:'',
  exchange:meta.fullExchangeName||(sym.endsWith('.BO')?'BSE':'NSE'),
  ...fin,price:meta.regularMarketPrice||null,priceSource:'Yahoo Finance delayed quote',filings};
}
async function indiaSearch(q){
 try{
  const d=await fetch('https://query1.finance.yahoo.com/v1/finance/search?q='+encodeURIComponent(q)+'&quotesCount=20&newsCount=0',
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
   const us=all.filter(x=>x.ticker.toLowerCase().includes(q)||x.title.toLowerCase().includes(q)).slice(0,25)
    .map(x=>({ticker:x.ticker,name:x.title,cik:x.cik_str,market:'US',exchange:'US'}));
   return json(dedupeSearch([...india,...us],q).slice(0,14));}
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
