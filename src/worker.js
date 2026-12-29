// ResearchDesk Worker API. Pages serves public/, this handles /api/*
// D1 binding: DB. Without DB, auth is unavailable (fail closed), EDGAR search still works.
import {INDIA_STATIC,INDIA_STATIC_GENERATED_AT} from './india-static.js';
import {EUROPE_STATIC,EUROPE_STATIC_GENERATED_AT} from './europe-static.js';
import {euMetaForSymbol,isEuSymbol,EU_HOME_TICKERS,EU_HOME_COMPANIES,parseEsefFacts,
 buildEuropeVendorFinancials,mergeEsefFinancials,SOURCE_NOTE_VERSION,
 refreshEuropeSourceNote} from './europe.js';
export {parseEsefFacts,buildEuropeVendorFinancials,mergeEsefFinancials,
 euMetaForSymbol,isEuSymbol,SOURCE_NOTE_VERSION,refreshEuropeSourceNote};
const UA='ResearchDesk researchdesk@example.com';
const json=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json'}});
// Annual-report PDFs are an enhancement, never a blocker. Non-embedded
// India companies return the labelled vendor summary inside a 1.8s
// response budget; the bounded annual-report parse runs only in the
// background (waitUntil) and caches in D1 for the next load.
export const ANNUAL_REPORT_RESPONSE_BUDGET_MS=1900;
export const INDIA_VENDOR_RESPONSE_BUDGET_MS=1900;
export const ANNUAL_REPORT_WORK_BUDGET_MS=25000;
export const ANNUAL_REPORT_MAX_PDF_BYTES=24e6;
export const ANNUAL_REPORT_CACHE_VERSION='ar-v2';
const TIMEOUT=Symbol('timeout');
export function withDeadline(promise,ms,fallback=TIMEOUT){
 if(!(ms>0))return Promise.resolve(fallback);
 let timer;
 return Promise.race([Promise.resolve(promise),
  new Promise(res=>{timer=setTimeout(()=>res(fallback),ms);})])
  .finally(()=>clearTimeout(timer));
}
async function fetchWithTimeout(url,opts={},ms=5000){
 const ctl=new AbortController();
 const work=fetch(url,{...opts,signal:ctl.signal});
 const out=await withDeadline(work,ms);
 if(out===TIMEOUT){try{ctl.abort();}catch(e){}throw new Error('fetch timeout');}
 return out;
}
async function fetchJsonWithTimeout(url,opts={},ms=5000){
 const ctl=new AbortController();
 const work=(async()=>{const r=await fetch(url,{...opts,signal:ctl.signal});return r.json();})();
 const out=await withDeadline(work,ms);
 if(out===TIMEOUT){try{ctl.abort();}catch(e){}return null;}
 return out;
}

// ---- Financial freshness: years roll forward automatically ----
// US financials are fetched live from EDGAR on every load, so a new
// 10-K/20-F/40-F enters the history the moment its XBRL facts publish;
// the check below proves that by comparing the latest annual filing in
// submissions against the latest period actually in the financials, and
// flags visibly if a newer filing exists that the facts do not yet show.
// India annual reports for the fiscal year ending 31 March are filed
// roughly May to September; by 1 October the new report year is due.
// Static majors and cached companies are re-checked in the background
// (and by the weekly cron Worker) once a newer year is due, throttled
// to one discovery attempt a day per company, and the parsed new year
// is cached in D1 and merged on the next load, extending the year axis.
export const INDIA_ANNUAL_RECHECK_MS=24*3600e3;
export function expectedIndiaReportYear(now=Date.now()){
 const d=new Date(now);
 // Oct-Dec: this calendar year's FY report (year ending 31 Mar) is due.
 // Jan-Sep: last year's is the latest due; the new one is in the
 // May-Sep filing window and discovery runs anyway when data is older.
 return d.getUTCMonth()>=9?d.getUTCFullYear():d.getUTCFullYear()-1;
}
export function latestAnnualFiling(sub){
 const r=sub?.filings?.recent;if(!r?.form?.length)return null;
 let best=null;
 for(let i=0;i<r.form.length;i++){
  if(!ANNUAL_FORMS.test(r.form[i]||''))continue;
  const row={form:r.form[i],filed:r.filingDate?.[i]||'',reportDate:r.reportDate?.[i]||'',
   accession:r.accessionNumber?.[i]||'',primaryDocument:r.primaryDocument?.[i]||''};
  if(!best||row.reportDate>best.reportDate||
     (row.reportDate===best.reportDate&&row.filed>best.filed))best=row;
 }
 return best;
}
export function assessFreshness(fin,{now=Date.now(),market=null,latestFiling=null,
 expectedYear=null,sourceCheckedAt=null}={}){
 const years=(fin?.years||[]).map(Number).filter(isFinite);
 const latestYear=years.length?Math.max(...years):null;
 const latestPeriodEnd=fin?.periodEnds?.[fin.years?.indexOf(String(latestYear))]||
  fin?.dataQuality?.latestPeriodEnd||null;
 const ageDays=latestPeriodEnd?Math.floor((now-Date.parse(latestPeriodEnd))/864e5):null;
 const filingPeriod=latestFiling?.reportDate||null;
 const newerFiling=!!(filingPeriod&&latestPeriodEnd&&
  (Date.parse(filingPeriod)-Date.parse(latestPeriodEnd))/864e5>45);
 const dueYear=expectedYear??(market==='IN'?expectedIndiaReportYear(now):null);
 let status='current';
 if(latestYear==null)status='missing';
 else if(newerFiling)status='newer-filing-available';
 else if(dueYear!=null&&latestYear<dueYear)status='update-due';
 else if(ageDays!=null&&ageDays>550)status='stale';
 const note=status==='newer-filing-available'
  ?`A newer annual filing (${latestFiling.form} for the period ended ${filingPeriod}, filed ${latestFiling.filed}) exists, but the financial history still ends ${latestPeriodEnd}. Treat the latest actual year as ${latestYear} until the new filing figures load.`
  :status==='update-due'
  ?`Latest actual year is ${latestYear}; the FY${dueYear} annual report is due and a background refresh has been queued. Figures update automatically once the new report is parsed and cached.`
  :status==='stale'
  ?`Latest actual year is ${latestYear} (period ended ${latestPeriodEnd}), over 18 months old. Check for a newer annual filing before sign-off.`
  :latestYear!=null?`Latest actual year is ${latestYear}${latestPeriodEnd?' (period ended '+latestPeriodEnd+')':''}, checked ${new Date(now).toISOString().slice(0,10)}.`:'';
 return{latestYear,latestPeriodEnd,ageDays,status,expectedYear:dueYear,
  latestAnnualFiling:latestFiling||null,checkedAt:new Date(now).toISOString(),
  ...(sourceCheckedAt?{sourceCheckedAt}:{}),note};
}
export function attachFreshness(fin,opts={}){
 if(!fin)return fin;
 fin.dataQuality=fin.dataQuality||{derived:[],missing:[]};
 const fresh=assessFreshness(fin,{market:fin.market,...opts});
 fin.dataQuality.freshness=fresh;
 fin.dataQuality.latestYear=fresh.latestYear;
 fin.dataQuality.latestPeriodEnd=fresh.latestPeriodEnd||fin.dataQuality.latestPeriodEnd||null;
 if(fresh.status!=='current'&&fresh.note&&
    !(fin.dataQuality.note||'').includes(fresh.note))
  fin.dataQuality.note=((fin.dataQuality.note||'')+' '+fresh.note).trim();
 return fresh;
}

// ---- Source notes: regenerated, never served stale from cache ----
// Cached payloads (D1 europe_company_cache / india_company_cache,
// memory caches, pre-parsed static snapshots) can carry dataQuality
// wording written by an older build. Live fault 29 Dec 2026: SAP.DE
// kept serving a cached promise that ESEF filing figures would
// replace vendor figures on the next load, after the builder wording
// had already been made conditional for German listings. So every
// cache read/write and every load regenerates the base source note
// from the current source and country before any per-load sentences
// (background discovery, freshness, cache fallback) are appended.
// Figures are never touched. US financials are fetched live from
// EDGAR with no company cache, but the same regeneration runs there
// so derived-figure wording always matches the loaded history.
export function indiaVendorSourceNote(oldNote=''){
 // Preserve only the factual FX-conversion prefix from a cached note;
 // everything else is regenerated current wording.
 const fx=String(oldNote||'').match(
  /^Vendor TTM cash, debt and cash-flow figures were reported in [A-Z]{3} and converted to INR at the live USDINR rate\. /)?.[0]||'';
 return fx+'India figures are a vendor annual summary in INR crore, not exchange XBRL. EBIT, depreciation and capex are derived from reported components where calculable; years the vendor does not report are estimated from this company median reported ratio and marked estimated, formula shown. Verify revenue basis (standalone or consolidated) against the BSE/NSE results filing before analyst sign-off.';
}
export function indiaAnnualSourceNote(basis){
 return `Key figures are taken from the company published annual report filed on BSE (${basis} statements, INR crore), latest report plus the report from two years earlier for history. EBIT is derived from reported components, formula in source popup. Vendor summary is only the fallback for fields the annual report parse could not read.`;
}
export function usSourceNote(derivedCount){
 return derivedCount?'Figures marked derived are calculated from reported filing components; formula shown in source popup and appendix.':'All core figures reported directly in filings.';
}
export function refreshSourceNote(fin,{symbol=null,country=null,
 appendFreshness=false}={}){
 if(!fin)return fin;
 fin.dataQuality=fin.dataQuality||{derived:[],missing:[]};
 const market=fin.market||(symbol&&isEuSymbol(symbol)?'EU'
  :symbol&&/\.(NS|BO)$/i.test(symbol)?'IN':null);
 if(market==='EU')
  return refreshEuropeSourceNote(fin,
   country||euMetaForSymbol(symbol)?.country||null);
 if(market==='IN'){
  if(fin.annualReport?.basis&&!/ESEF/i.test(fin.annualReport.basis)){
   fin.annualReport.note=indiaAnnualSourceNote(fin.annualReport.basis);
   fin.dataQuality.note=fin.annualReport.note+
    (fin.dataQuality.missing?.length
     ?` Still not reported or calculable: ${fin.dataQuality.missing.join(', ')}.`:'');
  }else fin.dataQuality.note=indiaVendorSourceNote(fin.dataQuality.note);
 }else if(market==='US'){
  fin.dataQuality.note=usSourceNote(fin.dataQuality.derived?.length||0);
 }else return fin;
 fin.dataQuality.noteVersion=SOURCE_NOTE_VERSION;
 const fresh=fin.dataQuality.freshness;
 if(appendFreshness&&fresh?.status&&fresh.status!=='current'&&fresh.note&&
    !fin.dataQuality.note.includes(fresh.note))
  fin.dataQuality.note=(fin.dataQuality.note+' '+fresh.note).trim();
 return fin;
}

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
 await ensureSessionSchema(env);
 return env.DB.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND s.revoked_reason IS NULL`).bind(th,Date.now()).first()
  .catch(()=>env.DB.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`).bind(th,Date.now()).first());
}
// Single active session per approved account, owner included: a new
// login revokes every previous session for that user immediately.
// Revoked rows are kept as tombstones until expiry so the old device
// gets a clear signed-in-elsewhere message on its next API call
// instead of a generic failure. A partial unique index makes two
// active sessions for one user impossible even under racing logins.
let sessionsSchemaReady=false;
async function ensureSessionSchema(env){
 if(sessionsSchemaReady||!env.DB)return;
 sessionsSchemaReady=true;
 const run=async sql=>{try{await env.DB.prepare(sql).run();}catch(e){}};
 await run('ALTER TABLE sessions ADD COLUMN revoked_reason TEXT');
 await run('ALTER TABLE sessions ADD COLUMN created_at INTEGER');
 // Collapse any pre-existing duplicate active sessions, newest wins.
 await run(`UPDATE sessions SET revoked_reason='signed_in_elsewhere'
  WHERE revoked_reason IS NULL AND rowid NOT IN
  (SELECT MAX(rowid) FROM sessions WHERE revoked_reason IS NULL GROUP BY user_id)`);
 await run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_one_active
  ON sessions(user_id) WHERE revoked_reason IS NULL`);
}
async function revokedSessionReason(req,env){
 if(!env.DB)return null;
 const t=(req.headers.get('authorization')||'').replace('Bearer ','');
 if(!t)return null;
 await ensureSessionSchema(env);
 try{
  const row=await env.DB.prepare(
   'SELECT revoked_reason FROM sessions WHERE token_hash=? AND expires_at>?')
   .bind(await sha(t),Date.now()).first();
  return row?.revoked_reason||null;
 }catch(e){return null;}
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
   const r=await fetchWithTimeout(url,{headers:{'User-Agent':UA,'Accept-Encoding':'gzip, deflate',Host:new URL(url).host}},8000);
   if(r.ok)return r;
   lastErr=new Error('EDGAR '+r.status);
   if(r.status!==429&&r.status!==403&&r.status<500)throw lastErr;
  }catch(e){lastErr=e;if(/EDGAR 4(?!29|03)/.test(e.message))throw e;}
  await new Promise(res=>setTimeout(res,400*(attempt+1)));
 }
 throw lastErr||new Error('EDGAR request failed');
}
let tickersCache=null,tickersCacheAt=0;
export const TICKERS_CACHE_TTL_MS=24*3600e3;
async function tickers(){
 // Refresh daily so new listings and ticker changes appear without a
 // redeploy; a failed refresh keeps serving the stale list.
 if(tickersCache&&Date.now()-tickersCacheAt<TICKERS_CACHE_TTL_MS)return tickersCache;
 try{
  const r=await edgar('https://www.sec.gov/files/company_tickers.json');
  const d=await withDeadline(r.json(),8000);
  if(d===TIMEOUT)throw new Error('EDGAR timeout');
  tickersCache=Object.values(d);tickersCacheAt=Date.now();
 }catch(e){if(!tickersCache)throw e;}
 return tickersCache;
}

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
 ebitda:['EarningsBeforeInterestTaxesDepreciationAndAmortization','EarningsBeforeInterestTaxesDepreciationAndAmortizationExcludingOtherIncomeExpense'],
 depreciation:['Depreciation','DepreciationNonproduction','AdjustmentsForDepreciationExpense'],
 amortization:['AmortizationOfIntangibleAssets','FiniteLivedIntangibleAssetsAmortizationExpense','AdjustmentsForAmortisationExpense'],
 capex:['PaymentsToAcquirePropertyPlantAndEquipment','PaymentsToAcquireProductiveAssets',
  'PaymentsToAcquireOtherPropertyPlantAndEquipment','PurchaseOfPropertyPlantAndEquipment','PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'],
 cfo:['NetCashProvidedByUsedInOperatingActivities','NetCashProvidedByUsedInOperatingActivitiesContinuingOperations',
  'CashFlowsFromUsedInOperatingActivities'],
 grossProfit:['GrossProfit'],
 costOfRevenue:['CostOfRevenue','CostOfGoodsAndServicesSold','CostOfGoodsSold','CostOfServices','CostOfGoodsSoldExcludingDepreciationDepletionAndAmortization'],
 operatingExpenses:['OperatingExpenses','OperatingCostsAndExpenses'],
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


// ---- Derivation engine: never NA if calculable ----
// Analyst arithmetic in two tiers, both labelled derived with the formula
// in the source popup and appendix:
//  1. Exact identities from reported components in the same period
//     (EBIT = pre-tax + interest - other income, net income = pre-tax -
//     tax - minority, D&A = EBITDA - EBIT, capex = CFO - FCF or
//     PP&E movement + D&A, EPS = net income / shares, and inverses).
//  2. Ratio estimates for years the source does not report (Indian vendor
//     history carries only revenue and net income): the median reported
//     ratio for this company (EBIT margin, D&A/revenue, capex/revenue...)
//     applied to that year's reported revenue. Flagged estimated, shown
//     with the formula, and excluded from assumption evidence in model.js
//     so an estimate never masquerades as reported history. A field with
//     no reported component and no reported ratio stays NA, honestly.
const DERIVE_FIELDS=['revenue','ebit','netIncome','da','capex','cfo','grossProfit','eps',
 'pretaxIncome','taxExpense','interest','ebitda','fcf','costOfRevenue'];
export function deriveFinancials(fin){
 if(!fin||!Array.isArray(fin.years)||!fin.years.length)return fin;
 const n=fin.years.length;
 fin.derived=fin.derived||{};fin.estimated=fin.estimated||{};
 fin.sources=fin.sources||{};fin.dataQuality=fin.dataQuality||{derived:[],missing:[]};
 fin.dataQuality.derived=fin.dataQuality.derived||[];
 const seen=new Set(fin.dataQuality.derived.map(d=>d.field+'|'+d.year+'|'+d.formula));
 for(const k of DERIVE_FIELDS){
  if(!Array.isArray(fin[k]))fin[k]=Array(n).fill(null);
  fin[k]=fin[k].slice(0,n);while(fin[k].length<n)fin[k].push(null);
  if(!Array.isArray(fin.derived[k]))fin.derived[k]=Array(n).fill(false);
  if(!Array.isArray(fin.estimated[k]))fin.estimated[k]=Array(n).fill(false);
  if(!Array.isArray(fin.sources[k]))fin.sources[k]=Array(n).fill(null);
 }
 const has=(k,i)=>typeof fin[k]?.[i]==='number'&&isFinite(fin[k][i]);
 const set=(k,i,value,formula,estimated=false)=>{
  if(has(k,i)||value==null||!isFinite(value))return false;
  fin[k][i]=value;fin.derived[k][i]=true;fin.estimated[k][i]=estimated;
  const prev=fin.sources[k][i];
  fin.sources[k][i]={tag:estimated?'Derived estimate':'Derived',
   namespace:prev?.namespace||(fin.market==='IN'?'Derived from reported figures':'SEC EDGAR filing components'),
   form:prev?.form||'Calculated by ResearchDesk',filed:prev?.filed||'',
   end:fin.periodEnds?.[i]||prev?.end||null,start:null,accession:prev?.accession||'',
   derived:true,estimated,formula,...(prev?.url?{url:prev.url}:{})};
  const note={field:k,year:fin.years[i],periodEnd:fin.periodEnds?.[i]||null,formula,...(estimated?{estimated:true}:{})};
  const key=k+'|'+fin.years[i]+'|'+formula;
  if(!seen.has(key)){seen.add(key);fin.dataQuality.derived.push(note);}
  return true;
 };
 // Reject implausible parsed cells (unit misreads) so derivation can
 // replace them instead of displaying a false figure.
 for(let i=0;i<n;i++){
  const rev=fin.revenue[i];
  if(!(rev>0))continue;
  if(fin.da[i]>rev){fin.da[i]=null;fin.derived.da[i]=false;}
  if(Math.abs(fin.ebit[i])>1.5*rev){fin.ebit[i]=null;fin.derived.ebit[i]=false;}
  if(fin.grossProfit[i]>rev){fin.grossProfit[i]=null;fin.derived.grossProfit[i]=false;}
  if(fin.capex[i]>2*rev){fin.capex[i]=null;fin.derived.capex[i]=false;}
 }
 // Tier 1: exact identities, repeated so chains resolve
 // (pretax -> EBIT -> EBITDA -> D&A -> capex -> FCF...).
 for(let pass=0;pass<4;pass++)for(let i=0;i<n;i++){
  const g=k=>has(k,i)?fin[k][i]:null;
  const rev=g('revenue'),ebit=g('ebit'),ni=g('netIncome'),da=g('da'),
   capex=g('capex'),cfo=g('cfo'),gross=g('grossProfit'),pre=g('pretaxIncome'),
   tax=g('taxExpense'),interest=g('interest'),ebitda=g('ebitda'),fcf=g('fcf'),
   cost=g('costOfRevenue'),other=has('otherIncome',i)?fin.otherIncome[i]:0,
   minority=has('minorityIncome',i)?fin.minorityIncome[i]:0,
   opex=g('operatingExpenses'),sga=g('sga'),rd=has('rd',i)?fin.rd[i]:0;
  if(pre==null&&ni!=null&&tax!=null)set('pretaxIncome',i,ni+tax+minority,
   'Net income + income tax + income attributable to noncontrolling interest');
  if(pre==null&&ebit!=null&&interest!=null)set('pretaxIncome',i,ebit-interest+other,
   'EBIT - interest expense + other income');
  if(tax==null&&pre!=null&&ni!=null)set('taxExpense',i,pre-ni-minority,
   'Pre-tax income - net income - income attributable to noncontrolling interest');
  if(interest==null&&ebit!=null&&pre!=null)set('interest',i,ebit-pre+other,
   'EBIT - pre-tax income + other income');
  if(ebit==null&&pre!=null&&interest!=null)set('ebit',i,pre+interest-other,
   'Pre-tax income + interest expense - other income');
  if(ebit==null&&ni!=null&&tax!=null&&interest!=null)set('ebit',i,ni+tax+minority+interest-other,
   'Net income + income tax + noncontrolling interest + interest expense - other income');
  if(ebit==null&&gross!=null&&opex!=null)set('ebit',i,gross-opex,
   'Gross profit - operating expenses');
  if(ebit==null&&gross!=null&&sga!=null)set('ebit',i,gross-sga-rd,
   'Gross profit - selling, general and administrative - research and development');
  if(ebit==null&&ebitda!=null&&da!=null)set('ebit',i,ebitda-da,'EBITDA - depreciation and amortisation');
  if(ebitda==null&&ebit!=null&&da!=null)set('ebitda',i,ebit+da,'EBIT + depreciation and amortisation');
  if(da==null&&ebitda!=null&&ebit!=null&&ebitda>ebit)set('da',i,ebitda-ebit,
   'EBITDA - EBIT (operating income)');
  if(da==null&&has('depreciation',i)&&has('amortization',i))
   set('da',i,fin.depreciation[i]+fin.amortization[i],
    'Depreciation + amortisation of intangible assets (cash-flow components)');
  if(ni==null&&pre!=null&&tax!=null)set('netIncome',i,pre-tax-minority,
   'Pre-tax income - income tax - income attributable to noncontrolling interest');
  if(ni==null&&has('eps',i)&&fin.shares>0)set('netIncome',i,fin.eps[i]*fin.shares,
   'EPS x shares outstanding');
  if(gross==null&&rev!=null&&cost!=null)set('grossProfit',i,rev-cost,'Revenue - cost of revenue');
  if(rev==null&&gross!=null&&cost!=null)set('revenue',i,gross+cost,'Gross profit + cost of revenue');
  if(cost==null&&rev!=null&&gross!=null)set('costOfRevenue',i,rev-gross,'Revenue - gross profit');
  if(capex==null&&cfo!=null&&fcf!=null&&cfo-fcf>0)set('capex',i,cfo-fcf,
   'Operating cash flow - free cash flow');
  if(cfo==null&&fcf!=null&&capex!=null)set('cfo',i,fcf+capex,'Free cash flow + capex');
  if(fcf==null&&cfo!=null&&capex!=null)set('fcf',i,cfo-capex,'Operating cash flow - capex');
  // PP&E movement: closing = opening + capex - D&A (before disposals).
  const ppe=Array.isArray(fin.ppeHistory)?fin.ppeHistory:null;
  if(ppe&&i>0&&typeof ppe[i]==='number'&&typeof ppe[i-1]==='number'){
   if(capex==null&&da!=null&&ppe[i]-ppe[i-1]+da>0)set('capex',i,ppe[i]-ppe[i-1]+da,
    'Closing PP&E - opening PP&E + depreciation and amortisation (approx. capex, before disposals and impairments)');
   if(da==null&&capex!=null&&capex-(ppe[i]-ppe[i-1])>0)set('da',i,capex-(ppe[i]-ppe[i-1]),
    'Capex - increase in PP&E (approx. depreciation, before disposals and impairments)');
  }
  if(!has('eps',i)&&ni!=null&&fin.shares>0)set('eps',i,ni/fin.shares,
   'Net income / shares outstanding');
 }
 // Tier 2: ratio estimates from this company's own reported years.
 const median=a=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y);
  return s[Math.floor(s.length/2)];};
 const ratioPairs={
  ebit:[['revenue','EBIT margin']],
  netIncome:[['revenue','net income margin']],
  da:[['revenue','depreciation / revenue'],['ebit','depreciation / EBIT'],['capex','depreciation / capex']],
  capex:[['revenue','capex / revenue'],['da','capex / depreciation'],['cfo','capex / operating cash flow']],
  cfo:[['revenue','operating cash flow / revenue'],['netIncome','operating cash flow / net income']],
  grossProfit:[['revenue','gross margin']],
  revenue:[['ebit','revenue / EBIT']],
 };
 const sane=(field,ratio)=>isFinite(ratio)&&
  (field==='grossProfit'?ratio>0&&ratio<=1:
   field==='ebit'||field==='netIncome'?ratio>-1&&ratio<2:
   field==='da'?ratio>0&&ratio<=0.8:
   field==='capex'?ratio>0&&ratio<=1.5:
   field==='cfo'?ratio>-1&&ratio<=1.5:ratio>0&&ratio<20);
 for(const[field,pairs]of Object.entries(ratioPairs)){
  for(const[base,label]of pairs){
   const ratios=[];
   for(let i=0;i<n;i++){
    if(fin.estimated[field][i]||fin.estimated[base]?.[i])continue;
    if(has(field,i)&&has(base,i)&&fin[base][i]>0){
     const r=fin[field][i]/fin[base][i];
     if(sane(field,r))ratios.push(r);
    }
   }
   const med=median(ratios);
   if(med==null)continue;
   for(let i=0;i<n;i++){
    if(has(field,i)||!has(base,i)||fin[base][i]<=0)continue;
    set(field,i,med*fin[base][i],
     `Estimated: median reported ${label} (${(med*100).toFixed(1)}%${base==='revenue'?'':' of '+base}) x ${base} ${fin.years[i]}; this year was not reported in the source`,true);
   }
  }
 }
 // EPS history from estimated/reported net income and current shares.
 for(let i=0;i<n;i++)if(!has('eps',i)&&has('netIncome',i)&&fin.shares>0)
  set('eps',i,fin.netIncome[i]/fin.shares,'Net income / shares outstanding',
   !!fin.estimated.netIncome[i]);
 const last=n-1;
 fin.dataQuality.missing=['revenue','ebit','netIncome','da','capex']
  .filter(k=>fin[k][last]==null);
 fin.dataQuality.latestPeriodEnd=fin.periodEnds?.[last]||fin.dataQuality.latestPeriodEnd||null;
 if(fin.equity&&fin.netIncome[last]!=null)fin.roe=fin.netIncome[last]/fin.equity;
 // Latest actual year is always derived from the loaded history, never
 // hardcoded; freshness status travels with the data into the report.
 attachFreshness(fin,{market:fin.market});
 return fin;
}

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
 const fin=deriveFinancials({
  currency,market:'US',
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
   note:usSourceNote(derivedNotes.length),noteVersion:SOURCE_NOTE_VERSION},
  sources,ebitda:V.ebitda,costOfRevenue:V.costOfRevenue,
  operatingExpenses:V.operatingExpenses,sga:V.sga,
  depreciation:V.depreciation,amortization:V.amortization,
  minorityIncome:V.minorityIncome,otherIncome:V.otherNonoperating,
  ppeHistory:V.ppe,
  roe:equity&&V.netIncome.at(-1)!=null?V.netIncome.at(-1)/equity:null,
 });
 // Derivation may have added derived figures after the note was set;
 // regenerate so the wording matches the loaded history.
 return refreshSourceNote(fin,{appendFreshness:true});
}

async function company(cik,ticker){
 const pad=String(cik).padStart(10,'0');
 const [sub,facts]=await Promise.all([
  withDeadline(edgar(`https://data.sec.gov/submissions/CIK${pad}.json`).then(r=>r.json()),15000),
  withDeadline(edgar(`https://data.sec.gov/api/xbrl/companyfacts/CIK${pad}.json`).then(r=>r.json()),15000)]);
 if(sub===TIMEOUT||facts===TIMEOUT)throw new Error('EDGAR request timed out. Try again.');
 let fin=buildFinancials(facts,cik);
 // Successor holding companies (new CIK, no filing history yet, e.g. a
 // reorganised listing) carry no annual facts. Fall back to the predecessor
 // registrant with the matching name in EDGAR company search, labelled.
 if(!fin.revenue.length||fin.revenue.at(-1)==null){
  try{
   const queryName=String(sub.name||'').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/\b(holdings?|corp|corporation|inc|company|co)\b/gi,' ').replace(/\s+/g,' ').trim();
   const atom=await withDeadline(edgar('https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&company='+
    encodeURIComponent(queryName)+'&type=10-K&dateb=&owner=include&count=10&output=atom').then(r=>r.text()),10000,'');
   const predCik=atom.match(/<cik>(\d+)<\/cik>/)?.[1];
   const predName=atom.match(/<conformed-name>([^<]+)<\/conformed-name>/)?.[1];
   if(predCik&&Number(predCik)!==Number(cik)){
    const predPad=String(predCik).padStart(10,'0');
    const predFacts=await withDeadline(edgar(`https://data.sec.gov/api/xbrl/companyfacts/CIK${predPad}.json`).then(r=>r.json()),15000);
    const predFin=predFacts===TIMEOUT?{revenue:[]}:buildFinancials(predFacts,predCik);
    if(predFin.revenue.length&&predFin.revenue.at(-1)!=null){
     fin=predFin;
     fin.dataQuality.predecessor={cik:Number(predCik),name:predName||null,
      note:'Listed entity is a successor registrant with no annual filing history yet; financials are the predecessor registrant filings for the same business.'};
    }
   }
  }catch(e){/* keep original empty financials, missing fields stay flagged */}
 }
 let price=null,priceSource='n/a';
 try{const r=await fetchWithTimeout(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=5d&interval=1d`,{headers:{'user-agent':YAHOO_UA}},2000);
  const d=await withDeadline(r.json(),3000,{});const meta=d?.chart?.result?.[0]?.meta;if(meta?.regularMarketPrice){price=meta.regularMarketPrice;priceSource='Yahoo Finance delayed quote';}}catch(e){}
 if(!price){try{const r=await fetchWithTimeout(`https://stooq.com/q/l/?s=${ticker.toLowerCase()}.us&f=sd2t2ohlcv&h&e=csv`,{},4000);
  const txt=await withDeadline(r.text(),3000,'');const line=txt.trim().split('\n')[1];if(line){const v=parseFloat(line.split(',')[6]);if(v>0){price=v;priceSource='Stooq delayed quote';}}}catch(e){}}
 const recent=sub.filings?.recent;const filings=[];
 if(recent)for(let i=0;i<Math.min(8,recent.form.length);i++)filings.push({form:recent.form[i],filed:recent.filingDate[i],reportDate:recent.reportDate?.[i]||null,accession:recent.accessionNumber[i],
  url:`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${recent.accessionNumber[i].replaceAll('-','')}/${recent.primaryDocument[i]}`});
 // Live EDGAR fetch means a new annual filing rolls into the history
 // automatically; this check proves the loaded years match the latest
 // annual filing and flags any XBRL lag instead of showing old years
 // silently.
 refreshSourceNote(fin,{appendFreshness:true});
 attachFreshness(fin,{latestFiling:latestAnnualFiling(sub)});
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
// Accents and legal-form spelling differ by listing venue for the same
// issuer (Paris "LVMH MOET HENNESSY LOUIS VUITTON" vs Frankfurt
// "LVMH Moët Hennessy Louis Vuitton SE"), so normalisation strips
// diacritics, apostrophes and legal suffixes before comparing. It must
// not strip distinguishing words: Reliance Industries vs Reliance Power
// and Volkswagen vs Volkswagen Financial Services stay different.
const normName=n=>{
 const cleaned=String(n||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .toLowerCase().replace(/&/g,' and ').replace(/['’`]/g,'')
  .replace(/\b(public limited company|societe anonyme|societe europeenne|naamloze vennootschap|aktiengesellschaft|telefonaktiebolaget)\b/g,' ')
  .replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
 const legal=new Set(['limited','ltd','inc','incorporated','corp','corporation',
  'company','co','plc','llc','lp','sa','nv','se','asa','oyj','ab','bv','ag',
  'spa','srl','oy','as','kk','gk','pte','sdn','bhd','telefonaktiebolaget',
  'telephone','lm','publ','holding','holdings','group','groep','the']);
 const toks=cleaned.split(' ').filter(Boolean);
 // Legal/generic words are noise wherever the venue puts them ("HSBC
 // Holdings plc", "ASML Holding N.V.", "ING Groep N.V."). Distinguishing
 // words (Financial, Power, Industries) are not in the legal set and
 // are never removed.
 let kept=toks.filter(t=>!legal.has(t));
 if(!kept.length)kept=toks;
 // Trailing single-letter fragments of dotted legal forms (S.A., N.V.).
 while(kept.length>1&&kept.at(-1).length===1)kept.pop();
 return kept.join(' ');
};
const baseTicker=t=>String(t||'').toUpperCase()
 .replace(/\.(NS|BO|L|DE|F|PA|AS|BR|MC|MI|LS|VI|IR|HE|CO|ST|OL|WA|PR|BD|AT|SW)$/,'');
function namesCompatible(a,b){
 const na=normName(a),nb=normName(b);
 if(!na||!nb)return true;
 if(na===nb||na.startsWith(nb)||nb.startsWith(na))return true;
 const ta=new Set(na.split(' ')),tb=new Set(nb.split(' '));
 const shared=[...ta].filter(x=>tb.has(x)).length;
 return shared>=Math.min(ta.size,tb.size)*0.6;
}
// Same issuer under venue-specific name spellings. Exact normalised
// name, same token set in any order, an acronym short name against a
// known home listing (Frankfurt "LVMH" vs Paris full legal name), or
// names differing only by a listing-place word. A shared first word is
// never enough on its own, so group companies stay separate.
function sameCompanyName(a,b){
 const na=normName(a.name),nb=normName(b.name);
 if(!na||!nb)return false;
 if(na===nb)return true;
 const ta=na.split(' '),tb=nb.split(' ');
 const sa=new Set(ta),sb=new Set(tb);
 if(sa.size===sb.size&&[...sa].every(t=>sb.has(t)))return true;
 const home=x=>x.market==='EU'&&(EUROPE_STATIC[x.ticker]||EU_HOME_TICKERS.has(x.ticker));
 const acronym=(short,long,shortRow,longRow)=>
  short.length===1&&short[0].length>=3&&long.length>1&&long[0]===short[0]&&
  (home(longRow)||/^[A-Z0-9&.-]+$/.test(String(shortRow.name||'').trim()));
 if(acronym(ta,tb,a,b)||acronym(tb,ta,b,a))return true;
 const geo=new Set(['paris','france','frankfurt','germany','london','uk',
  'amsterdam','netherlands','madrid','spain','milan','italy','zurich',
  'switzerland','stockholm','sweden','copenhagen','denmark','helsinki',
  'finland','oslo','norway','brussels','belgium','vienna','austria',
  'dublin','ireland','lisbon','portugal','warsaw','poland','prague',
  'athens','greece']);
 const diff=[...sa].filter(t=>!sb.has(t)).concat([...sb].filter(t=>!sa.has(t)));
 return ta[0]===tb[0]&&diff.length>0&&diff.every(t=>geo.has(t));
}
export function dedupeSearch(results,q=''){
 const query=String(q||'').trim().toLowerCase();
 // A suffixed ticker typed in full (MOH.F, SAP.DE) is an explicit
 // venue choice and wins its group. A bare ticker that is also the
 // base of the home listing (ASML vs ASML.AS) does not: home wins.
 const exactFull=x=>query.includes('.')&&x.ticker.toLowerCase()===query?0:1;
 const exact=x=>exactFull(x)===0||baseTicker(x.ticker).toLowerCase()===query?0:1;
 const pref=x=>{
  if(x.market==='IN')return /\.NS$/i.test(x.ticker)?0:/\.BO$/i.test(x.ticker)?3:1;
  // Home listing beats a US ADR/OTC line for UK/EU majors (static
  // ESEF list proves home), while a secondary European listing of a
  // US company (Microsoft on XETRA) must not beat the US home row.
  if(x.market==='EU')return EUROPE_STATIC[x.ticker]||EU_HOME_TICKERS.has(x.ticker)?0:2;
  if(x.exchange==='OTC Markets'||x.exchange==='PNK')return 4;
  return /-/.test(x.ticker)?2:1;
 };
 // Frankfurt floor (.F) is a secondary venue for most issuers; the
 // home exchange suffix wins an EU-versus-EU tie.
 const euVenue=x=>{if(x.market!=='EU')return 0;
  if(/\.F$/i.test(x.ticker))return 2;
  return /\.(L|DE|PA|AS|MC|MI|SW|ST|CO|HE|OL|BR|VI|IR|LS|WA|PR|BD|AT)$/i.test(x.ticker)?0:1;};
 const sorted=[...results].sort((a,b)=>exactFull(a)-exactFull(b)||pref(a)-pref(b)||euVenue(a)-euVenue(b)||exact(a)-exact(b));
 const kept=[];
 for(const x of sorted){
  const dup=kept.some(k=>{
   if(k.ticker===x.ticker)return true;
   if(k.market==='IN'&&x.market==='IN')
    return baseTicker(k.ticker)===baseTicker(x.ticker)&&namesCompatible(k.name,x.name);
   if(k.market!=='IN'&&x.market!=='IN'&&k.cik&&x.cik)return Number(k.cik)===Number(x.cik);
   // Cross-country / cross-exchange: same legal company under a
   // venue-specific spelling, home listing kept first by pref above.
   return sameCompanyName(k,x);
  });
  if(!dup)kept.push(x);
 }
 // Home listing first when an India row and a foreign ADR both survived
 // exact-ticker preference in different groups is impossible after the
 // name merge above; keep exact matches first, then India, then US.
 const marketRank=x=>x.market==='IN'?0:x.market==='EU'?1:2;
 return kept.sort((a,b)=>exact(a)-exact(b)||marketRank(a)-marketRank(b));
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
async function inflatePdfStream(raw,maxOut=3e6,deadline=Date.now()+10000){
 try{
  const ds=new DecompressionStream('deflate');
  const reader=new Blob([raw]).stream().pipeThrough(ds).getReader();
  const chunks=[];let total=0;
  for(;;){
   const chunk=await withDeadline(reader.read(),Math.max(1,deadline-Date.now()));
   if(chunk===TIMEOUT){try{await reader.cancel();}catch(e){}return null;}
   const{done,value}=chunk;
   if(done)break;
   total+=value.length;
   if(total>maxOut){try{await reader.cancel();}catch(e){}return null;}
   chunks.push(value);
  }
  const out=new Uint8Array(total);let at=0;
  for(const c of chunks){out.set(c,at);at+=c.length;}
  return out;
 }catch(e){return null;}
}
function parseCMap(text){
 const map=new Map();let codeLen=1;
 // Codespace often claims <0000><FFFF> even for 1-byte TrueType fonts;
 // the bfchar key width is the truth.
 for(const m of text.matchAll(/beginbf(?:char|range)[\s\S]*?<([0-9A-Fa-f]+)>/g))
  codeLen=Math.max(codeLen,m[1].length/2);
 const hexToStr=h=>{let out='';for(let i=0;i+4<=h.length;i+=4)out+=String.fromCharCode(parseInt(h.slice(i,i+4),16));return out;};
 for(const sec of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)){if(map.size>30000)break;
  for(const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g))
   map.set(parseInt(m[1],16),hexToStr(m[2]));}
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
export async function extractPdfPages(bytes,{maxBytes=ANNUAL_REPORT_MAX_PDF_BYTES,maxStreams=1500,
 maxPages=650,maxTotalInflated=48e6,deadline=Date.now()+12000,stats=null,earlyStop=true}={}){
 const expired=()=>Date.now()>deadline;
 if(stats)Object.assign(stats,{pagesScanned:0,totalPages:0,stoppedEarly:false,expired:false});
 if(!bytes||bytes.length>maxBytes||expired()){if(stats)stats.expired=expired();return[];}
 const latin=new TextDecoder('latin1').decode(bytes);
 const objs=new Map();
 const re=/(\d+)\s+\d+\s+obj\b/g;let m,scanned=0;
 while((m=re.exec(latin))){
  if(++scanned%200===0){if(expired()){if(stats)stats.expired=true;return[];}
   await new Promise(res=>setTimeout(res,0));} // never CPU-block the isolate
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
  if(/FlateDecode/.test(o.dict)){
   if(inflatedTotal>=maxTotalInflated)return null;
   const out=await inflatePdfStream(raw,Math.min(3e6,maxTotalInflated-inflatedTotal),deadline);
   if(out)inflatedTotal+=out.length;
   return out;
  }
  if(/DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode/.test(o.dict))return null;
  if(raw.length>3e6)return null;
  return raw;
 };
 // ToUnicode CMaps by object id, then font object id -> cmap.
 const cmapByObj=new Map();
 let streams=0,inflatedTotal=0;
 // Only streams a font actually references as ToUnicode are inflated;
 // images, embedded fonts and unrelated streams are never decompressed.
 const cmapIds=new Set();
 for(const o of objs.values()){
  const tu=o.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
  if(tu)cmapIds.add(+tu[1]);
 }
 for(const id of cmapIds){
  if(streams>maxStreams||expired())break;
  const o=objs.get(id);if(!o)continue;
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
 if(stats)stats.totalPages=pageObjs.length;
 const found={pl:false,bs:false,cf:false};let stopAfter=-1,totalRuns=0;
 for(let pageIdx=0;pageIdx<pageObjs.length;pageIdx++){
  const page=pageObjs[pageIdx];
  if(pages.length>=maxPages)break;
  if(expired()){if(stats)stats.expired=true;break;}
  if(pageIdx&&pageIdx%5===0)await new Promise(res=>setTimeout(res,0)); // let timers/aborts fire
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
   if(expired()||streams>maxStreams)return;
   const b=await streamOf(co);streams++;if(!b||b.length>2.5e6)return;
   const t=new TextDecoder('latin1').decode(b);
   const xobjects=xobjectsOf(co);
   let font=null,x=0,y=0,lineX=0,lineY=0,scaleX=1,scaleY=1;
   let cmX=0,cmY=0;const stack=[];
   const tok=/\/([A-Za-z0-9_+-]+)\s+[\d.]+\s+Tf|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm|(-?[\d.]+)\s+(-?[\d.]+)\s+T[dD]|T\*|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+cm|\/([A-Za-z0-9_+-]+)\s+Do|\bq\b|\bQ\b|<([0-9A-Fa-f\s]+)>\s*Tj|\(((?:\\.|[^\\()])*)\)\s*Tj|\[((?:[^\]]|\](?!\s*TJ))*)\]\s*TJ/g;
   let tm,tokens=0;
   while((tm=tok.exec(t))){
    if(runs.length>3000)return;
    if(++tokens%500===0){if(expired())return;
     await new Promise(res=>setTimeout(res,0));}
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
  if(runs.length){pages.push(runs);totalRuns+=runs.length;}
  if(stats)stats.pagesScanned=pageIdx+1;
  if(totalRuns>120000)break; // pathological text layer: parse what we have
  if(earlyStop&&stopAfter<0&&runs.length){
   // Stop one page after the consolidated PL, balance sheet and cash
   // flow statements are all located: the notes after them (often half
   // the report) are never parsed. Must-have line items reject the
   // table of contents, which lists the headings without figures.
   const flat=runs.map(r=>r.text).join(' ').toLowerCase().replace(/[^a-z]/g,'');
   if(!found.pl&&/(consolidatedstatementofprofitandloss|consolidatedprofitandlossaccount)/.test(flat)
     &&/(revenuefromoperations|interestearned|totalincome)/.test(flat))found.pl=true;
   if(!found.bs&&flat.includes('consolidatedbalancesheet')
     &&/(totalassets|capitalandliabilities)/.test(flat))found.bs=true;
   if(!found.cf&&/(consolidatedstatementofcashflows|consolidatedcashflowstatement)/.test(flat)
     &&/(operatingactivities|cashflowsfromoperating)/.test(flat))found.cf=true;
   if(found.pl&&found.bs&&found.cf)stopAfter=pageIdx+1;
  }
  if(stopAfter>=0&&pageIdx>=stopAfter){if(stats)stats.stoppedEarly=true;break;}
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
   if(nums.length<2&&sec[i+1]&&(numericLine(sec[i+1].text)||(/^\d/.test(sec[i+1].text.trim())&&lineNumbers(sec[i+1].text).length>=2&&sec[i+1].text.length<70)))
    nums=nums.concat(lineNumbers(sec[i+1].text));
   if(nums.length<2&&sec[i+1]&&/^\(?refer to note/i.test(sec[i+1].text.trim())&&sec[i+2]&&numericLine(sec[i+2].text))
    nums=nums.concat(lineNumbers(sec[i+2].text));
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
 put('da',valuesFor(pl,[/^depreciation.*(amortisation|amortization|depletion|expense)/,/^depreciation and amorti[sz]ation\b/,/^depreciation on (bank|fixed assets|property)/,/^depreciation\b/]));
 if(!F.da)put('da',valuesFor(cf,[/^depreciation on fixed assets\b/,/^depreciation and amorti[sz]ation\b/]),cfScale);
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
 put('cfo',valuesFor(cf,[/net cash.*(from|by) operating activities/,/net cash flows? from operating/]),cfScale);
 const capexPair=valuesFor(cf,[/purchase of property,? plant/,/expenditure (for|on) property/,/purchase of fixed assets/,
  /payments? for (purchase of )?property/,/^capital expenditure\b/,/purchase of property and equipment/,
  /capital expenditure on fixed assets/,/payments? for purchase of fixed assets/]);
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
 const annual=[...(r.incomeStatementHistory?.incomeStatementHistory||[])]
  .filter(x=>raw(x.totalRevenue)>0).reverse(); // drop zero/blank vendor years (SUZLON, IRFC oldest rows)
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
 const histTax=annual.map(x=>{const v=crore(raw(x.incomeTaxExpense));return v||null;});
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
 const histEbitda=annual.map(x=>crore(raw(x.ebitda))||null);
 const histCost=annual.map(x=>crore(raw(x.costOfRevenue))||null);
 const histOpex=annual.map(x=>crore(raw(x.totalOperatingExpenses))||null);
 const histSga=annual.map(x=>crore(raw(x.sellingGeneralAdministrative))||null);
 const histOther=annual.map(x=>crore(raw(x.otherOperatingExpenses))??crore(raw(x.netNonOperatingInterestIncomeExpense)));
 const histMinority=annual.map(x=>crore(raw(x.minorityInterest)));
 const histPpe=stmt('balanceSheetHistory',['propertyPlantAndEquipment','netTangibleAssets','netPropertyPlantAndEquipment']);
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
 const ebitda=[...histEbitda];
 if(n&&ebitda[last]==null&&ebitdaTtm!=null)ebitda[last]=ebitdaTtm;
 const fcfHist=annual.map(()=>null);
 if(n&&fcf!=null)fcfHist[last]=fcf;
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
 return deriveFinancials({currency:'INR',unit:'crore',market:'IN',years,periodEnds,revenue,ebit,netIncome,da,capex,cfo,
  grossProfit,rd:histRd,interest:histInterest,taxExpense:histTax,
  pretaxIncome:histPretax,dividends,assets:histAssets,currentAssets:histCurrA,
  currentLiabilities:histCurrL,cashHistory:histCash,debtHistory:histDebt,
  equityHistory:histEquity,cash,debt,netDebt:(debt||0)-(cash||0),equity,shares,eps,minorities:null,
  derived,basisChange,beta:raw(stats.beta),riskFreeRate:0.068,equityRiskPremium:0.055,taxRate:0.2517,
  sector:profile.industry||profile.sector||'',industry:profile.industry||'',
  dataQuality:{latestPeriodEnd:periodEnds[last]||null,missing,derived:derivedNotes,basisChange,
   note:indiaVendorSourceNote(fx!==1?'Vendor TTM cash, debt and cash-flow figures were reported in '+finRaw.financialCurrency+' and converted to INR at the live USDINR rate. ':''),noteVersion:SOURCE_NOTE_VERSION},
  sources,ebitda,fcf:fcfHist,costOfRevenue:histCost,operatingExpenses:histOpex,
  sga:histSga,otherIncome:histOther,minorityIncome:histMinority,ppeHistory:histPpe,
  roe:raw(fin.returnOnEquity)});
}

// Extend the year axis when a newly filed annual report carries a year
// the vendor summary does not have yet. Without this the new year was
// silently dropped by the merge (setArr only wrote existing years), so
// the history never rolled forward until the vendor caught up. Every
// per-year array (values, sources, derived/estimated flags) is padded
// and re-sorted; the oldest years beyond five are trimmed.
export function extendFinancialYears(fin,newYears){
 if(!fin||!Array.isArray(fin.years))return fin;
 const wanted=[...new Set([...fin.years.map(String),
  ...newYears.map(y=>String(y))])].sort();
 const keep=wanted.slice(-5);
 if(keep.join()===fin.years.join())return fin;
 const oldIndex=new Map(fin.years.map((y,i)=>[String(y),i]));
 const remap=arr=>keep.map(y=>{
  const i=oldIndex.get(y);return i==null?null:(arr[i]??null);});
 const n=fin.years.length;
 for(const[k,v]of Object.entries(fin)){
  if(k==='years'||k==='periodEnds')continue;
  if(Array.isArray(v)&&v.length===n)fin[k]=remap(v);
 }
 for(const group of['sources','derived','estimated']){
  if(!fin[group]||typeof fin[group]!=='object')continue;
  for(const[k,v]of Object.entries(fin[group]))
   if(Array.isArray(v)&&v.length===n)fin[group][k]=remap(v);
 }
 const oldEnds=fin.periodEnds||[];
 fin.periodEnds=keep.map(y=>{
  const i=oldIndex.get(y);
  return i!=null?(oldEnds[i]||`${y}-03-31`):`${y}-03-31`;});
 fin.years=keep;
 return fin;
}
// Merge parsed annual-report statements into vendor financials. Annual
// report wins where it parses and cross-checks against the vendor order
// of magnitude; vendor remains the labelled fallback elsewhere.
export function mergeAnnualReports(fin,reports){
 // reports: [{year,url,filed,parsed}]
 const applied=[];
 // A new annual report year extends the history even when the vendor
 // summary has not rolled forward yet.
 extendFinancialYears(fin,(reports||[]).flatMap(r=>r.parsed?.years||[]));
 const ordered=[...(reports||[])].sort((a,b)=>(b.year||0)-(a.year||0));
 for(const rep of ordered){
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
    // Per-field sanity for the two headline fields: a misparsed cell
    // (e.g. a per-share value read as profit) must not overwrite a
    // plausible vendor figure even when the report as a whole checks.
    if((key==='revenue'||key==='netIncome')&&fin[key][i]>0&&pair[k]>0){
     const r=pair[k]/fin[key][i];if(r<0.2||r>5)return;
    }
    // Unit-misread guard: depreciation cannot exceed revenue, EBIT
    // cannot exceed 1.5x revenue, capex cannot exceed 2x revenue.
    if(fin.revenue[i]>0&&((key==='da'&&pair[k]>fin.revenue[i])||
     (key==='ebit'&&Math.abs(pair[k])>1.5*fin.revenue[i])||
     (key==='capex'&&pair[k]>2*fin.revenue[i])||
     (['interest','taxExpense','pretaxIncome'].includes(key)&&Math.abs(pair[k])>1.5*fin.revenue[i])||
     (key==='cfo'&&Math.abs(pair[k])>2*fin.revenue[i])))return;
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
  if(!fin.annualReport||rep.year>=fin.annualReport.year)
  fin.annualReport={basis:ar.basis,year:rep.year,url:rep.url,fields:applied.slice(),
   note:indiaAnnualSourceNote(ar.basis)};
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
  fin.dataQuality.noteVersion=SOURCE_NOTE_VERSION;
 }
 deriveFinancials(fin);
 attachFreshness(fin,{market:'IN'});
 return fin;
}
// Embedded BSE annual-report index for major listings, harvested
// 2026-12-22. api.bseindia.com discovery is Akamai-blocked from
// Cloudflare egress, but the AttachHis PDF host is reachable, so the
// worker fetches these filing PDFs directly with no API call. Refresh
// yearly when new annual reports are filed; companies not listed here
// still try API discovery and fall back to the labelled vendor summary.
export const INDIA_ANNUAL_REPORTS={
 'RELIANCE':['500325',[[2026,'cc08294f-ec68-4f15-aaa4-c14a3c4bdfb2.pdf','2026-05-28'],[2024,'d473280d-1c2b-4037-8ff9-dfbb82aa2c7e.pdf','2024-08-07']]],
 'TCS':['532540',[[2026,'ad42e748-d73c-4c79-8c52-bcf1b1399bc1.pdf','2026-05-15'],[2024,'d57e49b6-fd89-4fa8-b591-4f590100db1e.pdf','2024-05-09']]],
 'HDFCBANK':['500180',[[2026,'7d621500-082a-4342-b98d-ba677d3890c5.pdf','2026-07-11'],[2024,'2160dea5-d49e-4409-83a4-c2b111a3bd12.pdf','2024-07-18']]],
 'INFY':['500209',[[2026,'089c483b-7ab1-476a-8314-45bca94336f2.pdf','2026-05-30'],[2024,'25cc7fbc-154b-4463-928d-c95f2d8c5c9c.pdf','2024-06-03']]],
 'SBIN':['500112',[[2026,'faa17496-838f-432d-a39f-32d82156799c.pdf','2026-05-27'],[2024,'0e236470-9427-43c7-93e9-c8eb61bb1f72.pdf','2024-05-27']]],
 'ITC':['500875',[[2026,'590b42ae-15c9-44cf-be69-e58053128a6b.pdf','2026-06-26'],[2024,'f0d1e906-3c13-4993-ad06-e04ad1d3edf9.pdf','2024-06-28']]],
 'HINDUNILVR':['500696',[[2026,'881493e4-75af-4a7f-8c64-9d0886e63f1d.pdf','2026-06-02'],[2024,'02d8d87d-90ce-4191-8b3f-4167267aee8a.pdf','2024-05-22']]],
 'BHARTIARTL':['532454',[[2026,'f8f6a174-8601-4747-9d0d-bd6b85fe53fc.pdf','2026-07-11'],[2024,'f345c17e-4d3c-4347-ad15-54a33f8aab05.pdf','2024-07-29']]],
 'LT':['500510',[[2026,'825f9859-e7f2-4e90-8583-01a38850f795.pdf','2026-05-14'],[2024,'b59765b4-ed42-48bd-afad-7caa4417d85d.pdf','2024-06-11']]],
 'MARUTI':['532500',[[2026,'09d38ee6-9c30-4892-b483-8d7c34697a7a.pdf','2026-08-08'],[2024,'4b14c577-1d8d-4eb0-a79e-f94640af8a67.pdf','2024-08-04']]],
 'SUNPHARMA':['524715',[[2026,'cb65dea5-416a-4f98-95e2-0b58761b7442.pdf','2026-07-06'],[2024,'a1e3c7fc-c47e-4ce8-ad92-b4affd2a9cf8.pdf','2024-07-08']]],
 'TITAN':['500114',[[2026,'1e85b157-d3b6-44c8-ab75-4776048dab00.pdf','2026-07-03'],[2024,'6b841ec3-461e-4368-8fb9-d95df5065e11.pdf','2024-06-18']]],
 'ASIANPAINT':['500820',[[2026,'aeefecce-2626-4370-9455-c7c6dd94d670.pdf','2026-06-12'],[2024,'218b2e64-6a82-4ecf-8d19-f92bd77518c7.pdf','2024-05-31']]],
 'NTPC':['532555',[[2026,'dbc69766-f1e1-4ecc-9fa9-7599477167db.pdf','2026-08-04'],[2024,'39e0cfa7-a5b9-4ef4-9802-ba4248ad306d.pdf','2024-08-06']]],
 'POWERGRID':['532898',[[2026,'5bfc82cf-cf35-4f6d-9d47-c00b6583a3bc.pdf','2026-07-29'],[2024,'80d2fc91-a7ad-4085-bc5c-117a7a63b0c6.pdf','2024-07-31']]],
 'ICICIBANK':['532174',[[2026,'01c30537-c969-4503-bbae-a07d51eb09a5.pdf','2026-07-18'],[2024,'9d5f21fd-9b1e-42e5-a48b-84d2623f293c.pdf','2024-08-05']]],
 'KOTAKBANK':['500247',[[2026,'c1b719fb-23e9-4cb8-b303-720eb0e31cc4.pdf','2026-07-10']]],
 'AXISBANK':['532215',[[2026,'854bc96b-9951-492e-ad95-d44fcc856195.pdf','2026-06-25'],[2024,'93457ea2-9cfe-4d6c-98ec-12e62c07ff0b.pdf','2024-06-28']]],
 'BAJFINANCE':['500034',[[2026,'a2357f0b-2828-4790-8a02-61064bd1929b.pdf','2026-07-07'],[2024,'23ae9a75-9bfa-49c2-89e4-5e1ee7a20f8c.pdf','2024-06-26']]],
 'HCLTECH':['532281',[[2026,'4bc45f66-7fb5-4fab-a87a-b32321b63059.pdf','2026-07-20'],[2024,'ea5d9753-2bef-4e01-a344-51e7f5506153.pdf','2024-07-22']]],
 'WIPRO':['507685',[[2026,'d4ffaa08-a47a-487b-b136-eb4f26c1bace.pdf','2026-06-22'],[2024,'53cec073-5278-4dcd-9066-2fd101023af5.pdf','2024-06-24']]],
 'ULTRACEMCO':['532538',[[2026,'1551898a-ebd8-40be-960b-1b16f0a1af60.pdf','2026-07-24'],[2024,'954d56a4-0b0e-405d-b877-e7696fef9fb8.pdf','2024-07-22']]],
 'ONGC':['500312',[[2026,'a521f688-6bf3-465c-8f05-b20ed08b2f32.pdf','2026-08-07'],[2024,'50731a2f-416a-4c07-ab51-3359757f7d22.pdf','2024-08-07']]],
 'ADANIENT':['512599',[[2026,'a859a404-0859-451c-b8aa-f163631188c3.pdf','2026-05-29'],[2024,'045307f4-4c12-4e61-9764-d48b84c5b233.pdf','2024-05-29']]],
 'ADANIPORTS':['532921',[[2026,'aaa81a60-9ae5-42c6-870c-2abb13d032bb.pdf','2026-05-29'],[2024,'c3aba93e-4577-41bf-9623-f711be83882b.pdf','2024-05-28']]],
 'COALINDIA':['533278',[[2026,'0a545232-5986-454c-b936-70e14712b84e.pdf','2026-08-07'],[2024,'ecb5c7db-530d-4a07-a38f-392f0007f2a1.pdf','2024-07-27']]],
 'JSWSTEEL':['500228',[[2026,'e44105ed-fc16-4d0a-a1a1-4521dc30b148.pdf','2026-07-02'],[2024,'b5fea484-29c2-448d-9799-749e51d6527a.pdf','2024-07-04']]],
 'TATASTEEL':['500470',[[2026,'eb836c3a-cf5f-427d-bc71-e368d5861e02.pdf','2026-06-03'],[2024,'4259054b-0c8e-4eaf-950a-56b318b34256.pdf','2024-06-22']]],
 'M&M':['500520',[[2026,'44de8025-5ba1-4dfd-b7ef-ed83aa31bd7e.pdf','2026-07-04'],[2024,'09ee6a86-fe09-444c-baf3-b7e68b0775ee.pdf','2024-06-29']]],
 'BAJAJFINSV':['532978',[[2026,'10f5cbe1-4794-4934-9219-da6586f3fe74.pdf','2026-07-08'],[2024,'a5a72b88-dcc6-45a3-8a32-ae88079475ff.pdf','2024-06-27']]],
 'NESTLEIND':['500790',[[2026,'65cd4ca1-41a5-4526-b920-66b4133a4e5a.pdf','2026-06-05'],[2024,'9e88129a-3672-4a4b-b840-a88568c49369.pdf','2024-06-15']]],
 'TECHM':['532755',[[2026,'758bed2c-792d-434f-a326-118a8b4e7989.pdf','2026-06-23'],[2024,'a0b3b3ad-6137-48e4-8df8-7c3fa9303540.pdf','2024-06-27']]],
 'GRASIM':['500300',[[2026,'cb984eea-0f01-4339-9cf9-b1946e60f65a.pdf','2026-07-16'],[2024,'75634dc7-b3e7-4ad8-8a6e-9fdb0197c4af.pdf','2024-07-19']]],
 'CIPLA':['500087',[[2026,'4070b137-2a68-4790-8821-268ff7c4e408.pdf','2026-06-01'],[2024,'9ec11f08-4ca3-4060-8cd4-2cfad0af4959.pdf','2024-07-26']]],
 'DRREDDY':['500124',[[2026,'b4d586a3-1dea-4aca-9bdc-143fa8564ad1.pdf','2026-06-30'],[2024,'cb3e5286-9df0-4e11-a250-fa17688f8266.pdf','2024-07-02']]],
 'EICHERMOT':['505200',[[2026,'d17e4c7d-5ef6-4135-b0f3-cc7bb1ca7f09.pdf','2026-07-25'],[2024,'717238ca-0a65-4a34-9441-893ddeea9f2f.pdf','2024-07-30']]],
 'HEROMOTOCO':['500182',[[2026,'b80c703d-600d-472b-a18c-9565f6f780a7.pdf','2026-07-10'],[2024,'b3adbb03-7068-4761-b1ea-81b5bcfe115a.pdf','2024-07-19']]],
 'BPCL':['500547',[[2026,'bc601ffe-f7af-421d-a32e-d6c2ea3f4454.pdf','2026-08-03'],[2024,'4d4ca9ca-9768-442e-828b-ba49f2d2da27.pdf','2024-08-08']]],
 'IOC':['530965',[[2026,'1f26d8d3-83d0-402f-87d1-8c9aad405031.pdf','2026-08-07'],[2024,'24a0940c-fa5a-4e36-a404-9dab3637ea0c.pdf','2024-07-18']]],
 'APOLLOHOSP':['508869',[[2026,'df740957-5277-4434-9808-189da93447aa.pdf','2026-08-28'],[2024,'93fc23fd-104c-47e7-bfc9-cf91d3d41e33.pdf','2024-08-08']]],
 'BRITANNIA':['500825',[[2026,'d92eccd5-0a82-4722-a751-da1d0998a0b8.pdf','2026-07-16'],[2024,'5b904266-80e1-442f-add1-8c004ebd137c.pdf','2024-07-19']]],
 'DIVISLAB':['532488',[[2026,'a68beb9a-758d-439e-b787-ae8dd268c4f2.pdf','2026-07-15'],[2024,'c99c2f71-c746-4a3b-9315-e12353fa03f5.pdf','2024-07-15']]],
 'TATACONSUM':['500800',[[2026,'9065880b-665c-4296-8e23-cea7822e2668.pdf','2026-05-17'],[2024,'166b0feb-ff2c-484f-a942-74fbf8053121.pdf','2024-05-21']]],
 'SBILIFE':['540719',[[2026,'14b49afc-218e-4be7-8bce-e5fb86f2a632.pdf','2026-07-23'],[2024,'9824f5d8-ab84-42fc-b139-98d0a0ecd789.pdf','2024-08-03']]],
 'HDFCLIFE':['540777',[[2026,'87058873-f32d-4ce7-af23-5b6fc65815e1.pdf','2026-06-24'],[2024,'2f629b99-2387-483c-8557-8aa62eeb1b06.pdf','2024-06-22']]],
 'SHRIRAMFIN':['511218',[[2026,'281fe009-9bb2-4e56-864b-f6a00da8725c.pdf','2026-06-17'],[2024,'9e44b9fd-94ff-462a-9c40-9a31e848929d.pdf','2024-07-06']]],
 'BEL':['500049',[[2026,'fe7510ea-01e4-4f93-99bd-b41007aebe1d.pdf','2026-08-05'],[2024,'84ee8750-2309-4fd7-98eb-3d60ca6ecfc6.pdf','2024-08-05']]],
 'TRENT':['500251',[[2026,'c3f6fa4a-3c51-453e-b634-3c3ef98f7361.pdf','2026-05-30'],[2024,'c7330ad5-ba82-4673-baaa-b39af9c47c87.pdf','2024-05-18']]],
 'VEDL':['500295',[[2026,'3725606c-05f5-40b2-b122-55c0a6e7bdd1.pdf','2026-06-19'],[2024,'d4d3e3bc-fe5a-4184-b181-b5455d60f11a.pdf','2024-06-18']]],
};
const annualReportCache=new Map();
export function _resetAnnualReportMemoryCache(){annualReportCache.clear();}
// Parsed annual reports are cached in D1 keyed by filing file name (the
// filing is immutable; parser version is part of the key). Failures are
// negative-cached briefly so a too-large or slow PDF cannot make every
// load wait: the vendor summary shows immediately on later loads, and a
// background parse that later succeeds overwrites the failure row.
let annualCacheTableReady=false,annualCacheTablePromise=null;
async function ensureAnnualReportCacheTable(db){
 if(!db||annualCacheTableReady)return;
 // Single-flight: concurrent background writes must not queue duplicate
 // CREATE TABLE statements on D1 (single-threaded) behind user requests.
 if(!annualCacheTablePromise)annualCacheTablePromise=(async()=>{
  await db.prepare(`CREATE TABLE IF NOT EXISTS annual_report_cache(
   cache_key TEXT PRIMARY KEY,symbol TEXT,scrip TEXT,report_year INTEGER,
   file TEXT NOT NULL,url TEXT,filed TEXT,status TEXT NOT NULL,
   parsed_json TEXT,retry_after INTEGER,created_at INTEGER NOT NULL,
   updated_at INTEGER NOT NULL)`).run();
  annualCacheTableReady=true;
 })().catch(e=>{annualCacheTablePromise=null;throw e;});
 await withDeadline(annualCacheTablePromise,1500,null);
}
const annualCacheKey=file=>ANNUAL_REPORT_CACHE_VERSION+':'+file;
async function readAnnualReportCache(db,file){
 if(!db)return null;
 try{
  await ensureAnnualReportCacheTable(db);
  const row=await db.prepare(`SELECT status,parsed_json,retry_after,url,filed,scrip,report_year
   FROM annual_report_cache WHERE cache_key=?`).bind(annualCacheKey(file)).first();
  if(!row)return null;
  if(row.status==='parsed'&&row.parsed_json){
   const parsed=JSON.parse(row.parsed_json);
   if(parsed&&parsed.fields&&typeof parsed.fields==='object')
    return{status:'parsed',parsed,url:row.url,filed:row.filed,scrip:row.scrip,year:row.report_year};
   return null;
  }
  if(row.status==='failed'&&row.retry_after>Date.now())return{status:'failed'};
 }catch(e){/* cache is best effort */}
 return null;
}
async function writeAnnualReportCache(db,{symbol,scrip,row,url,parsed}){
 if(!db)return;
 try{
  await ensureAnnualReportCacheTable(db);
  const now=Date.now();
  const parsedJson=parsed?JSON.stringify(parsed):null;
  if(parsedJson&&parsedJson.length>262144)return; // never bloat D1
  await withDeadline(db.prepare(`INSERT INTO annual_report_cache(cache_key,symbol,scrip,report_year,file,url,filed,
   status,parsed_json,retry_after,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
   ON CONFLICT(cache_key) DO UPDATE SET status=excluded.status,parsed_json=excluded.parsed_json,
   retry_after=excluded.retry_after,url=excluded.url,filed=excluded.filed,updated_at=excluded.updated_at`)
   .bind(annualCacheKey(row.file),symbol||null,scrip||null,row.year,row.file,url||null,row.filed||null,
    parsed?'parsed':'failed',parsedJson,parsed?null:now+3600e3,now,now).run(),1500,null);
 }catch(e){/* cache is best effort */}
}
// Download one annual-report PDF under a hard deadline and size cap, then
// parse only the statement pages. Returns null on any failure; the race
// guarantees return even if the network ignores the abort signal, and
// the extractor deadline stops the CPU work behind the race.
export async function fetchAnnualReportPdf(row,scrip,{timeoutMs=12000,
 maxBytes=ANNUAL_REPORT_MAX_PDF_BYTES,stats=null}={}){
 const file=row.file.replace(/\.pdf\.pdf$/,'.pdf');
 const url='https://www.bseindia.com/xml-data/corpfiling/AttachHis/'+file;
 const ctl=new AbortController();
 const deadline=Date.now()+timeoutMs;
 const work=(async()=>{
  const res=await fetch(url,{headers:{'User-Agent':BSE_HEADERS['User-Agent'],Referer:'https://www.bseindia.com/'},
   signal:ctl.signal});
  if(!res.ok){if(stats)stats.reason='http-'+res.status;return null;}
  const declared=+res.headers.get('content-length')||0;
  if(declared>maxBytes){if(stats)stats.reason='too-large';
   try{await res.body?.cancel();}catch(e){}return null;}
  let bytes;
  if(res.body?.getReader){
   const reader=res.body.getReader();const chunks=[];let total=0;
   for(;;){
    const chunk=await withDeadline(reader.read(),Math.max(1,deadline-Date.now()));
    if(chunk===TIMEOUT){if(stats)stats.reason='timeout';
     try{await reader.cancel();}catch(e){}return null;}
    const{done,value}=chunk;
    if(done)break;
    total+=value.length;
    if(total>maxBytes){if(stats)stats.reason='too-large';
     try{await reader.cancel();}catch(e){}return null;}
    chunks.push(value);
   }
   bytes=new Uint8Array(total);let at=0;
   for(const c of chunks){bytes.set(c,at);at+=c.length;}
  }else{
   bytes=new Uint8Array(await res.arrayBuffer());
   if(bytes.length>maxBytes){if(stats)stats.reason='too-large';return null;}
  }
  if(bytes.length<10000){if(stats)stats.reason='too-small';return null;}
  const pages=await extractPdfPages(bytes,{maxBytes,deadline:deadline-250,stats});
  const parsed=parseAnnualReport(pdfLines(pages),row.year);
  if(!parsed&&stats)stats.reason=stats.reason||'unparsed';
  return parsed?{year:row.year,url,filed:row.filed,scrip,parsed}:null;
 })().catch(e=>{if(stats)stats.reason=stats.reason||String(e?.name||e);return null;});
 const out=await withDeadline(work,timeoutMs);
 if(out===TIMEOUT){if(stats)stats.reason='timeout';
  try{ctl.abort();}catch(e){}return null;}
 return out;
}
// Resolve annual reports for one company inside a strict work budget.
// Latest report first, sequentially (parallel 20MB+ PDFs exhaust Worker
// memory), each with the remaining budget; D1 cache hits skip the PDF
// entirely. Never throws and never runs past budgetMs by more than the
// small race slack in fetchAnnualReportPdf.
export async function indiaAnnualReports(symbol,fin={},opts={}){
 const base=symbol.replace(/\.(NS|BO)$/i,'').toUpperCase();
 // Pre-parsed static data for the embedded majors: instant, no PDF
 // download or parse at request time. bypassStatic is only for the
 // offline generator and PDF-machinery tests.
 if(!opts.bypassStatic&&!opts.forceDiscovery){
  const entry=INDIA_STATIC[base]||
   Object.values(INDIA_STATIC).find(v=>v.scrip===base); // BSE-only numeric
  if(entry?.reports?.length){fin.bseCode=entry.scrip;
   return structuredClone(entry.reports);}
 }
 if(!opts.forceDiscovery&&annualReportCache.has(base))
  return annualReportCache.get(base);
 const db=opts.db||null;
 const deadline=Date.now()+(opts.budgetMs||ANNUAL_REPORT_WORK_BUDGET_MS);
 const remaining=()=>deadline-Date.now();
 let out=[],newestYear=null;
 const loadRows=async(rows,scrip)=>{
  const got=[];
  for(let i=0;i<rows.length;i++){
   const row=rows[i];
   if(remaining()<300)break;
   const cached=await readAnnualReportCache(db,row.file.replace(/\.pdf\.pdf$/,'.pdf'));
   if(cached?.status==='parsed'){
    got.push({year:row.year,url:cached.url,filed:cached.filed||row.filed,scrip,parsed:cached.parsed});
    continue;
   }
   if(cached?.status==='failed')continue; // negative cache: vendor shows now
   if(remaining()<300)break;
   // Reserve time for the older report only when this is the latest.
   const reserve=i===0&&rows.length>1&&remaining()>9000?4000:0;
   const timeoutMs=Math.max(200,Math.min(remaining()-reserve,16000));
   const rep=await fetchAnnualReportPdf(row,scrip,{timeoutMs});
   await writeAnnualReportCache(db,{symbol:base,scrip,row,
    url:'https://www.bseindia.com/xml-data/corpfiling/AttachHis/'+row.file.replace(/\.pdf\.pdf$/,'.pdf'),
    parsed:rep?.parsed||null});
   if(rep)got.push(rep);
  }
  return got.sort((a,b)=>b.year-a.year);
 };
 // 1) Embedded index: direct AttachHis PDF fetch, no BSE API call, so
 //    Cloudflare egress blocking api.bseindia.com cannot break majors.
 const embedded=opts.forceDiscovery?null:(INDIA_ANNUAL_REPORTS[base]||
  Object.values(INDIA_ANNUAL_REPORTS).find(v=>v[0]===base)); // BSE-only numeric ticker
 if(embedded){
  fin.bseCode=embedded[0];
  const rows=embedded[1].map(([year,file,filed])=>({year,file,filed}))
   .sort((a,b)=>b.year-a.year);
  newestYear=rows[0]?.year??null;
  out=await loadRows(rows,embedded[0]);
 }
 // 2) API discovery for companies outside the embedded index (works
 //    where egress is not blocked; vendor fallback stays labelled).
 if(!out.length&&remaining()>3000){
  try{
   const html=await withDeadline(fetchWithTimeout('https://api.bseindia.com/BseIndiaAPI/api/PeerSmartSearch/w?Type=EQ&text='+encodeURIComponent(base),
    {headers:BSE_HEADERS},Math.min(4000,remaining()-2000)).then(r=>r.ok?r.text():'').catch(()=>''),Math.min(4500,remaining()-1500),'');
   let scrip=/^\d{5,6}$/.test(base)?base:
    (INDIA_ANNUAL_REPORTS[base]?.[0]||INDIA_STATIC[base]?.scrip||opts.scrip||null);
   for(const e of html.split('<li')){
    const c=e.match(/liclick\('(\d+)'/),sym=e.match(/<span><strong>([^<]+)<\/strong>/);
    if(c&&sym&&sym[1].trim().toUpperCase()===base){scrip=c[1];break;}
   }
   if(scrip&&remaining()>2000){
    fin.bseCode=scrip;
    const list=await withDeadline(fetchWithTimeout('https://api.bseindia.com/BseIndiaAPI/api/AnnualReport/w?scripcode='+scrip,
     {headers:BSE_HEADERS},Math.min(4000,remaining()-1500)).then(r=>r.ok?r.json():null).catch(()=>null),Math.min(4500,remaining()-1000),null);
    const rows=(list?.Table||[]).map(r=>({year:+r.year,
      file:String(r.file_name||'').replace(/\\/g,''),filed:(r.dt_tm||'').slice(0,10)}))
     .filter(r=>r.year&&/\.pdf(\.pdf)?$/.test(r.file))
     .sort((a,b)=>b.year-a.year||b.filed.localeCompare(a.filed)); // revised filing wins
    const byYear=new Map();
    for(const r of rows)if(!byYear.has(r.year))byYear.set(r.year,r);
    const years=[...byYear.keys()].sort((a,b)=>b-a);
    const wanted=[years[0],years.find(y=>y===years[0]-2)].filter(Boolean).map(y=>byYear.get(y));
    newestYear=wanted[0]?.year??null;
    out=await loadRows(wanted,scrip);
   }
  }catch(e){/* annual report is best effort, vendor fallback labelled */}
 }
 // Memory-cache only a complete result; a partial one must not block
 // retrying the newest report on the next load in this isolate.
 if(out.length&&(newestYear==null||out.some(r=>r.year===newestYear)))
  annualReportCache.set(base,out);
 return out;
}
const YAHOO_UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
// The Yahoo crumb handshake (fc.yahoo.com cookie + getcrumb) costs over a
// second, which alone blew the load budget for non-embedded companies
// (SUZLON). Cache crumb+cookie in the isolate and reuse; refresh only on
// an invalid-crumb response. A short user-agent also produced crumbs
// Yahoo rejected, so use a full browser UA and keep every Set-Cookie.
let yahooCrumbCache=null;
export function _resetIndiaCaches(){yahooCrumbCache=null;indiaVendorCache.clear();
 annualReportCache.clear();indiaAnnualInFlight.clear();
 indiaCacheTableReady=false;indiaCacheTablePromise=null;
 annualCacheTableReady=false;annualCacheTablePromise=null;
 indiaRefreshCheckedAt.clear();}
async function yahooCrumb(force=false,deadline=Date.now()+1500){
 if(!force&&yahooCrumbCache&&yahooCrumbCache.expires>Date.now())return yahooCrumbCache;
 const left=()=>deadline-Date.now();
 // The handshake previously ignored the response budget entirely
 // (700+800+500ms sequential, twice on refresh). Cap every step by the
 // remaining budget and skip it when there is no time to use the crumb.
 if(left()<350)return{crumb:'',cookie:''};
 let cookie='';
 try{const r=await fetchWithTimeout('https://fc.yahoo.com',{headers:{'user-agent':YAHOO_UA}},
   Math.min(500,left()-250));
  const list=r.headers.getSetCookie?r.headers.getSetCookie():[r.headers.get('set-cookie')||''];
  cookie=list.filter(Boolean).map(c=>c.split(';')[0]).join('; ');}catch(e){}
 if(left()<200)return{crumb:'',cookie};
 try{
  const r=await fetchWithTimeout('https://query1.finance.yahoo.com/v1/test/getcrumb',
   {headers:{'user-agent':YAHOO_UA,...(cookie?{cookie}:{})}},Math.min(600,left()-100));
  const crumb=await withDeadline(r.text(),Math.max(1,left()-50),'');
  if(!crumb||crumb.length>50||crumb.startsWith('{'))return{crumb:'',cookie};
  yahooCrumbCache={crumb,cookie,expires:Date.now()+15*60e3};
  return yahooCrumbCache;
 }catch(e){return{crumb:'',cookie};}
}
const INDIA_QS_MODS='incomeStatementHistory,balanceSheetHistory,cashflowStatementHistory,price,assetProfile,defaultKeyStatistics,financialData,summaryDetail';
async function fetchIndiaQuoteSummary(sym,deadline){
 for(let attempt=0;attempt<2;attempt++){
  const remaining=deadline-Date.now();
  if(remaining<120)return null;
  const {crumb,cookie}=await yahooCrumb(attempt>0,deadline-250);
  const left=deadline-Date.now();
  if(left<80)return null;
  try{
   const one=async host=>{
    const r=await fetchWithTimeout(
     `https://${host}.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(sym)}?modules=${INDIA_QS_MODS}&crumb=${encodeURIComponent(crumb)}`,
     {headers:{'user-agent':YAHOO_UA,...(cookie?{cookie}:{})}},Math.min(1100,left));
    const d=await withDeadline(r.json(),Math.max(1,deadline-Date.now()),null);
    if(!d?.quoteSummary?.result?.[0])throw new Error('invalid crumb');
    return d;};
   const d=await Promise.any([one('query2'),one('query1')]).catch(()=>null);
   if(d?.quoteSummary?.result?.[0])return d;
   // Invalid crumb: refresh once, only if the budget still allows it.
   if(attempt===0&&deadline-Date.now()>900){yahooCrumbCache=null;continue;}
   return null;
  }catch(e){
   if(attempt===0&&deadline-Date.now()>900){yahooCrumbCache=null;continue;}
   return null;
  }
 }
 return null;
}
// Vendor-summary cache (memory + D1) for non-embedded India companies.
// Annual financials change quarterly, so a 24h-old summary is fresh; the
// price is always fetched live with a short cap. A stale entry is the
// fallback when Yahoo is slow, so a load never hangs or hard-fails.
const indiaVendorCache=new Map();
const INDIA_CACHE_FRESH_MS=24*3600e3;
let indiaCacheTableReady=false,indiaCacheTablePromise=null;
async function ensureIndiaCacheTable(db){
 if(!db||indiaCacheTableReady)return;
 if(!indiaCacheTablePromise)indiaCacheTablePromise=(async()=>{
  await db.prepare(`CREATE TABLE IF NOT EXISTS india_company_cache(
   symbol TEXT PRIMARY KEY,payload_json TEXT NOT NULL,updated_at INTEGER NOT NULL)`).run();
  indiaCacheTableReady=true;
 })().catch(e=>{indiaCacheTablePromise=null;throw e;});
 await withDeadline(indiaCacheTablePromise,1500,null);
}
async function readIndiaCache(db,sym){
 const mem=indiaVendorCache.get(sym);
 if(mem){refreshSourceNote(mem.fin,{symbol:sym});return mem;}
 if(!db)return null;
 try{
  // No CREATE TABLE on the request path: auto-create queued on D1
  // behind background writes and stalled cold loads. Migration 0004 /
  // the background write creates it; a missing table just means no cache.
  const row=await withDeadline(db.prepare(
   `SELECT payload_json FROM india_company_cache WHERE symbol=?`)
   .bind(sym).first(),300,null);
  if(!row?.payload_json)return null;
  const payload=JSON.parse(row.payload_json);
  if(payload?.fin?.revenue?.length){
   // Never serve source-note wording written by an older build.
   refreshSourceNote(payload.fin,{symbol:sym});
   indiaVendorCache.set(sym,payload);return payload;}
 }catch(e){/* cache is best effort */}
 return null;
}
async function writeIndiaCache(db,sym,payload){
 refreshSourceNote(payload?.fin,{symbol:sym});
 indiaVendorCache.set(sym,payload);
 if(!db)return;
 try{
  const json=JSON.stringify(payload);
  if(json.length>524288)return;
  await ensureIndiaCacheTable(db);
  await withDeadline(db.prepare(`INSERT INTO india_company_cache(symbol,payload_json,updated_at)
   VALUES(?,?,?) ON CONFLICT(symbol) DO UPDATE SET
   payload_json=excluded.payload_json,updated_at=excluded.updated_at`)
   .bind(sym,json,Date.now()).run(),1500,null);
 }catch(e){/* cache is best effort */}
}
const indiaAnnualInFlight=new Map();
const indiaRefreshCheckedAt=new Map();
const maxYearOf=fin=>Math.max(0,...(fin?.years||[]).map(Number).filter(isFinite));
const maxReportYear=reports=>Math.max(0,...(reports||[]).map(r=>r.year||0));
// Static majors are instant but must not freeze in time: once a newer
// fiscal year is due (or the snapshot is over six months old) the entry
// is stale and a background refresh re-discovers the annual report.
export function indiaStaticStale(entry,now=Date.now()){
 if(!entry?.fin?.revenue?.length)return true;
 const latest=Math.max(maxYearOf(entry.fin),maxReportYear(entry.reports));
 if(latest<expectedIndiaReportYear(now))return true;
 return now-Date.parse(INDIA_STATIC_GENERATED_AT)>180*864e5;
}
// One refresh pass for an Indian company: BSE annual-report discovery
// (forceDiscovery, so a newly filed report is found even for embedded
// majors) plus a vendor summary refresh, cached in D1. The next load
// merges the new year instantly, extending the year axis. Never throws.
export async function refreshIndiaCompany(symbol,env={},opts={}){
 const sym=symbol.toUpperCase();
 const now=opts.now||Date.now();
 const base=sym.replace(/\.(NS|BO)$/i,'');
 const entry=INDIA_STATIC[base]||Object.values(INDIA_STATIC).find(v=>v.scrip===base);
 const cached=opts.basePayload||await readIndiaCache(env?.DB||null,sym).catch(()=>null);
 const holder={};
 const reports=await indiaAnnualReports(sym,holder,
  {db:env?.DB||null,budgetMs:opts.workBudgetMs||ANNUAL_REPORT_WORK_BUDGET_MS,
   forceDiscovery:true,scrip:entry?.scrip||cached?.scrip||opts.scrip}).catch(()=>[]);
 let vendorFin=null,vendorName=null,vendorPrice=null;
 // Skip the vendor refetch when the cached summary is still fresh;
 // the annual-report discovery is the point of this pass.
 const vendorFresh=cached?.fin?.revenue?.length&&
  now-(cached.vendorAt||0)<INDIA_CACHE_FRESH_MS;
 try{
  if(vendorFresh)throw new Error('vendor cache fresh');
  const qs=await fetchIndiaQuoteSummary(sym,Date.now()+(opts.vendorBudgetMs||6000));
  let fx=1;
  const fc=qs?.quoteSummary?.result?.[0]?.financialData?.financialCurrency;
  if(fc&&fc!=='INR'){
   const fxChart=await fetchJsonWithTimeout(
    `https://query1.finance.yahoo.com/v8/finance/chart/${fc}INR=X?range=5d&interval=1d`,
    {headers:{'user-agent':YAHOO_UA}},600).catch(()=>null);
   fx=fxChart?.chart?.result?.[0]?.meta?.regularMarketPrice||1;
  }
  const built=qs?buildIndiaFinancials(qs,sym,fx):null;
  if(built?.revenue?.length){vendorFin=built;
   const q=qs.quoteSummary.result[0];
   vendorName=q.price?.longName||q.price?.shortName||null;
   vendorPrice=q.price?.regularMarketPrice?.raw||null;}
 }catch(e){/* vendor refresh is best effort */}
 const prevReports=cached?.annualReports?.length?cached.annualReports:(entry?.reports||[]);
 const mergedReports=reports.length?reports:prevReports;
 const payload={
  name:vendorName||cached?.name||entry?.name||sym,
  exchange:cached?.exchange||entry?.exchange||(sym.endsWith('.BO')?'BSE':'NSE'),
  scrip:holder.bseCode||entry?.scrip||cached?.scrip||null,
  priceSnapshot:vendorPrice??cached?.priceSnapshot??entry?.priceSnapshot??null,
  fin:vendorFin||cached?.fin||entry?.fin||null,
  annualReports:mergedReports,
  vendorAt:vendorFin?now:(cached?.vendorAt||0),
  annualCheckedAt:now,
  annualLatestYear:maxReportYear(mergedReports)||null,
 };
 if(payload.fin){refreshSourceNote(payload.fin,{symbol:sym});
  await writeIndiaCache(env?.DB||null,sym,payload);}
 indiaRefreshCheckedAt.set(sym,now);
 const latestYear=Math.max(maxYearOf(payload.fin),maxReportYear(mergedReports));
 return{symbol:sym,latestYear,reportYears:mergedReports.map(r=>r.year),
  vendorRefreshed:!!vendorFin,checkedAt:now,
  updated:latestYear>Math.max(maxYearOf(entry?.fin),maxReportYear(entry?.reports),
   maxYearOf(cached?.fin),maxReportYear(cached?.annualReports))};
}
// Queue a throttled background refresh after the response. Returns the
// promise, or null when a check already ran inside the recheck window.
export function scheduleIndiaRefresh(symbol,env={},ctx=null,opts={}){
 const sym=symbol.toUpperCase();
 const now=opts.now||Date.now();
 if(indiaAnnualInFlight.has(sym))return indiaAnnualInFlight.get(sym);
 const lastChecked=Math.max(indiaRefreshCheckedAt.get(sym)||0,
  opts.lastCheckedAt||0);
 if(!opts.force&&now-lastChecked<INDIA_ANNUAL_RECHECK_MS)return null;
 indiaRefreshCheckedAt.set(sym,now);
 const promise=(async()=>{
  await new Promise(r=>setTimeout(r,25)); // let the response flush first
  return refreshIndiaCompany(sym,env,opts);
 })().catch(()=>null).finally(()=>indiaAnnualInFlight.delete(sym));
 indiaAnnualInFlight.set(sym,promise);
 try{ctx?.waitUntil?.(promise);}catch(e){}
 return promise;
}
// Weekly cron entry (separate Worker, see wrangler.cron.toml): refresh a
// rotating slice of stale static majors plus cached India companies, so
// new annual reports are picked up even if nobody loads the company.
// Bounded per run; rotation covers every major within a few weeks.
export async function scheduledRefresh(env={},ctx=null,opts={}){
 const now=opts.now||Date.now();
 const max=opts.maxCompanies||12;
 const stale=Object.keys(INDIA_STATIC)
  .filter(sym=>indiaStaticStale(INDIA_STATIC[sym],now));
 const week=Math.floor(now/(7*864e5));
 const offset=stale.length?(week*max)%stale.length:0;
 const slice=[...stale.slice(offset),...stale.slice(0,offset)].slice(0,max);
 const results=[];
 for(const sym of slice){
  const r=await refreshIndiaCompany(sym+'.NS',env,
   {now,workBudgetMs:opts.workBudgetMs}).catch(()=>null);
  if(r)results.push(r);
 }
 // Cached non-embedded companies whose latest year is behind due year.
 if(env?.DB&&results.length<max){
  try{
   const rows=await env.DB.prepare(
    'SELECT symbol,payload_json FROM india_company_cache LIMIT 200').all();
   for(const row of rows?.results||[]){
    if(results.length>=max)break;
    if(slice.some(sym=>row.symbol.startsWith(sym)))continue;
    let payload=null;try{payload=JSON.parse(row.payload_json);}catch(e){}
    const latest=Math.max(maxYearOf(payload?.fin),
     maxReportYear(payload?.annualReports));
    if(latest>=expectedIndiaReportYear(now))continue;
    if(now-(payload?.annualCheckedAt||0)<INDIA_ANNUAL_RECHECK_MS)continue;
    const r=await refreshIndiaCompany(row.symbol,env,
     {now,workBudgetMs:opts.workBudgetMs,basePayload:payload}).catch(()=>null);
    if(r)results.push(r);
   }
  }catch(e){/* cache table may not exist yet */}
 }
 return{checkedAt:new Date(now).toISOString(),staleMajors:stale.length,
  refreshed:results};
}

// Hard response deadline for every India load. Sub-budgets leaked
// (crumb handshake, D1 reads, body reads), so the whole load is raced
// against the budget: stale memory cache if we have it, else a fast
// retry error. Never a multi-minute hang.
export async function indiaCompany(symbol,env={},ctx=null,opts={}){
 const budgetMs=opts.responseBudgetMs||INDIA_VENDOR_RESPONSE_BUDGET_MS;
 const out=await withDeadline(indiaCompanyInner(symbol,env,ctx,opts),budgetMs+400);
 if(out!==TIMEOUT)return out;
 const sym=symbol.toUpperCase();
 const cached=indiaVendorCache.get(sym);
 if(cached?.fin?.revenue?.length){
  const fin=refreshSourceNote(structuredClone(cached.fin),{symbol:sym});
  if(fin.dataQuality)fin.dataQuality.note=(fin.dataQuality.note||'')+
   ' Live load exceeded the response budget, so the cached summary is shown.';
  return{name:cached.name||sym,ticker:sym,cik:null,sic:'',
   exchange:cached.exchange||(sym.endsWith('.BO')?'BSE':'NSE'),...fin,
   price:cached.priceSnapshot||null,priceSource:'Cached price (live load timed out)',
   filings:[],vendorCached:true};
 }
 throw new Error('Company data is taking too long to load. Please retry in a few seconds.');
}
async function indiaCompanyInner(symbol,env={},ctx=null,opts={}){
 const sym=symbol.toUpperCase();
 const started=Date.now();
 // Fast path for the embedded majors: annual-report figures and the
 // vendor cross-check snapshot are pre-parsed in src/india-static.js, so
 // the only network call is the live price, capped at 800ms with the
 // snapshot price as labelled fallback. No PDF parse, no quoteSummary.
 if(!opts.bypassStatic){
  const base=sym.replace(/\.(NS|BO)$/i,'');
  const entry=INDIA_STATIC[base]||
   Object.values(INDIA_STATIC).find(v=>v.scrip===base);
  if(entry?.fin?.revenue?.length){
   const now=opts.now||Date.now();
   const stale=indiaStaticStale(entry,now);
   // A background/cron refresh may already have cached a newer year in
   // D1; serve that instead of the frozen static snapshot. The D1 read
   // only runs when the snapshot is stale (or already in memory), so
   // the fresh fast path stays a single price fetch.
   const cached=(stale||indiaVendorCache.has(sym))
    ?await readIndiaCache(env?.DB||null,sym).catch(()=>null):null;
   const staticLatest=Math.max(maxYearOf(entry.fin),maxReportYear(entry.reports));
   const cachedLatest=Math.max(maxYearOf(cached?.fin),
    maxReportYear(cached?.annualReports));
   const useCached=!!(cached?.fin?.revenue?.length&&cachedLatest>staticLatest);
   const chart=await fetchJsonWithTimeout(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=1d`,
    {headers:{'user-agent':YAHOO_UA}},opts.priceTimeoutMs||800).catch(()=>null);
   const meta=chart?.chart?.result?.[0]?.meta||{};
   const fin=refreshSourceNote(
    structuredClone(useCached?cached.fin:entry.fin),{symbol:sym});
   fin.bseCode=entry.scrip;
   const reports=structuredClone(useCached?(cached.annualReports||[])
    :(cached?.annualReports?.length&&cachedLatest>staticLatest
      ?cached.annualReports:(entry.reports||[])));
   if(reports.length)mergeAnnualReports(fin,reports);else deriveFinancials(fin);
   attachFreshness(fin,{now,market:'IN',
    sourceCheckedAt:cached?.annualCheckedAt
     ?new Date(cached.annualCheckedAt).toISOString():INDIA_STATIC_GENERATED_AT});
   const filings=reports.map(r=>({form:`Annual report FY${r.year-1}-${String(r.year).slice(2)} (${r.parsed.basis})`,
    filed:r.filed,accession:r.scrip,url:r.url}));
   const livePrice=meta.regularMarketPrice||null;
   let refreshQueued=false;
   if(stale&&fin.dataQuality?.freshness?.latestYear<expectedIndiaReportYear(now)){
    refreshQueued=!!scheduleIndiaRefresh(sym,env,ctx,
     {now,workBudgetMs:opts.workBudgetMs,
      lastCheckedAt:cached?.annualCheckedAt||0,
      basePayload:cached||undefined});
    if(refreshQueued)fin.annualRefreshPending=true;
   }
   if(fin.dataQuality)fin.dataQuality.note=(fin.dataQuality.note||'')+
    (useCached
     ?' Figures were refreshed automatically from the latest BSE annual report and cached; the new year is included above.'
     :` Annual-report figures were pre-parsed from the BSE filings on ${INDIA_STATIC_GENERATED_AT.slice(0,10)} and cross-checked against the vendor summary; no PDF is parsed at request time.`)+
    (refreshQueued?' A newer annual report is due; discovery is running in the background and the new year will appear on the next load once parsed.':'')+
    (livePrice?'':' Live price did not return within the response budget, so the snapshot price is shown.');
   return{name:meta.longName||meta.shortName||cached?.name||entry.name,ticker:sym,cik:null,sic:'',
    exchange:meta.fullExchangeName||entry.exchange||(sym.endsWith('.BO')?'BSE':'NSE'),
    ...fin,price:livePrice||cached?.priceSnapshot||entry.priceSnapshot||null,
    priceSource:livePrice?'Yahoo Finance delayed quote'
     :`Snapshot price ${INDIA_STATIC_GENERATED_AT.slice(0,10)} (live quote timed out)`,
    filings,staticData:!useCached,...(useCached?{refreshedData:true}:{})};
  }
 }
 // Non-embedded India: vendor summary first, inside a hard 1.9s budget.
 // The annual report is never waited on: it starts only after the vendor
 // response is ready, runs in the background via waitUntil, and caches
 // (D1 + memory) so the next load merges it instantly.
 const budgetMs=opts.responseBudgetMs||INDIA_VENDOR_RESPONSE_BUDGET_MS;
 const deadline=started+budgetMs;
 let fin=null,name=sym,exchange=sym.endsWith('.BO')?'BSE':'NSE',
  price=null,priceSource='Yahoo Finance delayed quote',usedCache=false;
 const chartPromise=fetchJsonWithTimeout(
  `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=1d`,
  {headers:{'user-agent':YAHOO_UA}},2500).catch(()=>null);
 const cached=await readIndiaCache(env?.DB||null,sym);
 const cacheFresh=cached&&Date.now()-(cached.vendorAt||0)<INDIA_CACHE_FRESH_MS;
 if(cacheFresh){
  fin=structuredClone(cached.fin);name=cached.name||sym;
  exchange=cached.exchange||exchange;usedCache=true;
 }else{
  const qs=await fetchIndiaQuoteSummary(sym,deadline-100);
  let fx=1;
  const fc=qs?.quoteSummary?.result?.[0]?.financialData?.financialCurrency;
  if(fc&&fc!=='INR'&&deadline-Date.now()>400){
   const fxChart=await fetchJsonWithTimeout(
    `https://query1.finance.yahoo.com/v8/finance/chart/${fc}INR=X?range=5d&interval=1d`,
    {headers:{'user-agent':YAHOO_UA}},Math.min(600,deadline-Date.now()-50)).catch(()=>null);
   fx=fxChart?.chart?.result?.[0]?.meta?.regularMarketPrice||1;
  }
  const built=qs?buildIndiaFinancials(qs,sym,fx):null;
  if(built?.revenue?.length){
   fin=built;
   const q=qs.quoteSummary.result[0];
   name=q.price?.longName||q.price?.shortName||sym;
   price=q.price?.regularMarketPrice?.raw||null;
   const payload={name,exchange,priceSnapshot:price,fin:structuredClone(fin),
    annualReports:cached?.annualReports||[],vendorAt:Date.now(),
    annualCheckedAt:cached?.annualCheckedAt||0};
   indiaVendorCache.set(sym,payload);
   try{ctx?.waitUntil?.((async()=>{await new Promise(r=>setTimeout(r,25));
    await writeIndiaCache(env?.DB||null,sym,payload);})());}catch(e){}
  }else if(cached?.fin?.revenue?.length){
   // Yahoo slow or rejecting: stale cache beats an error or a hang.
   fin=structuredClone(cached.fin);name=cached.name||sym;
   exchange=cached.exchange||exchange;usedCache=true;
   if(fin.dataQuality)fin.dataQuality.note=(fin.dataQuality.note||'')+
    ' Live vendor summary did not return within the response budget, so the cached summary is shown.';
  }
 }
 if(!fin?.revenue?.length)
  throw new Error('No annual financials found for '+sym+'. Check the NSE symbol, for example RELIANCE, TCS, HDFCBANK.');
 // Base note regenerated current; annual-report merge below and the
 // per-load sentences after it append to current wording only. The
 // stale-cache sentence appended above is re-added here if it applied.
 const staleCacheNote=usedCache&&fin.dataQuality?.note?.includes(
  'cached summary is shown')
  ?' Live vendor summary did not return within the response budget, so the cached summary is shown.':'';
 refreshSourceNote(fin,{symbol:sym});
 if(staleCacheNote)fin.dataQuality.note+=staleCacheNote;
 const chart=await withDeadline(chartPromise,Math.max(400,deadline-Date.now()),null);
 const meta=chart?.chart?.result?.[0]?.meta||{};
 if(meta.longName||meta.shortName)name=meta.longName||meta.shortName;
 if(meta.fullExchangeName)exchange=meta.fullExchangeName;
 if(meta.regularMarketPrice)price=meta.regularMarketPrice;
 if(!price&&cached?.priceSnapshot){price=cached.priceSnapshot;
  priceSource='Cached price (live quote timed out)';}
 // Merge annual reports already cached from a previous background parse.
 const filings=[];
 const cachedReports=cached?.annualReports||[];
 if(cachedReports.length){
  mergeAnnualReports(fin,structuredClone(cachedReports));
  for(const r of cachedReports)filings.push({
   form:`Annual report FY${r.year-1}-${String(r.year).slice(2)} (${r.parsed.basis})`,
   filed:r.filed,accession:r.scrip,url:r.url});
 }
 // Re-check discovery when no report is cached yet or a newer fiscal
 // year is due, throttled to one attempt a day. Background only: the
 // vendor response returns first and the new year merges next load.
 const now=opts.now||Date.now();
 const latestLoaded=Math.max(maxYearOf(fin),maxReportYear(cachedReports));
 const refreshDue=!cachedReports.length||
  latestLoaded<expectedIndiaReportYear(now);
 if(refreshDue){
  const queued=scheduleIndiaRefresh(sym,env,ctx,
   {now,workBudgetMs:opts.workBudgetMs,
    lastCheckedAt:cached?.annualCheckedAt||0,
    basePayload:{name,exchange,priceSnapshot:price,
     fin:structuredClone(fin),annualReports:cachedReports,
     vendorAt:cached?.vendorAt||Date.now(),
     annualCheckedAt:cached?.annualCheckedAt||0}});
  if(queued||indiaAnnualInFlight.has(sym)){
   fin.annualReportPending=true;
   if(fin.dataQuality)fin.dataQuality.note=(fin.dataQuality.note||'')+
    (cachedReports.length
     ?' A newer annual report is due; discovery is running in the background and the new year will appear on the next load once parsed.'
     :' The vendor summary is shown first; the company annual report is loading in the background and will be cached for the next load if parsing succeeds.');
  }
 }
 attachFreshness(fin,{now,market:'IN',
  sourceCheckedAt:cached?.annualCheckedAt
   ?new Date(cached.annualCheckedAt).toISOString():null});
 deriveFinancials(fin);
 return{name,ticker:sym,cik:null,sic:'',exchange,...fin,price,priceSource,
  filings,...(usedCache?{vendorCached:true}:{})};
}
// ---- UK + EU (ESEF annual reports, vendor-first load) ----
// Same contract as India: hard response deadline, labelled vendor
// summary first for non-majors, official filing parsed in background
// and cached in D1, filing figures win on the next load. Majors are
// pre-parsed in src/europe-static.js so they are instant and
// filing-first. ESEF discovery is slow, so it never blocks a load.
export const EUROPE_VENDOR_RESPONSE_BUDGET_MS=1900;
const europeCache=new Map();
const europeInFlight=new Map();
const europeCheckedAt=new Map();
let europeCacheTableReady=false,europeCacheTablePromise=null;
export function _resetEuropeCaches(){europeCache.clear();europeInFlight.clear();
 europeCheckedAt.clear();europeCacheTableReady=false;europeCacheTablePromise=null;}
async function ensureEuropeCacheTable(db){
 if(!db||europeCacheTableReady)return;
 if(!europeCacheTablePromise)europeCacheTablePromise=(async()=>{
  await db.prepare(`CREATE TABLE IF NOT EXISTS europe_company_cache(
   symbol TEXT PRIMARY KEY,payload_json TEXT NOT NULL,updated_at INTEGER NOT NULL)`).run();
  europeCacheTableReady=true;
 })().catch(e=>{europeCacheTablePromise=null;throw e;});
 await withDeadline(europeCacheTablePromise,1500,null);
}
async function readEuropeCache(db,sym){
 const mem=europeCache.get(sym);
 if(mem){refreshSourceNote(mem.fin,{symbol:sym});
  refreshSourceNote(mem.esefFin,{symbol:sym});return mem;}
 if(!db)return null;
 try{
  const row=await withDeadline(db.prepare(
   `SELECT payload_json FROM europe_company_cache WHERE symbol=?`)
   .bind(sym).first(),300,null);
  if(!row?.payload_json)return null;
  const payload=JSON.parse(row.payload_json);
  if(payload?.fin?.revenue?.length||payload?.esefFin?.revenue?.length){
   // Never serve source-note wording written by an older build
   // (SAP.DE cached promise fault); figures stay exactly as cached.
   refreshSourceNote(payload.fin,{symbol:sym});
   refreshSourceNote(payload.esefFin,{symbol:sym});
   europeCache.set(sym,payload);return payload;}
 }catch(e){/* cache is best effort */}
 return null;
}
async function writeEuropeCache(db,sym,payload){
 refreshSourceNote(payload?.fin,{symbol:sym});
 refreshSourceNote(payload?.esefFin,{symbol:sym});
 europeCache.set(sym,payload);
 if(!db)return;
 try{
  const json=JSON.stringify(payload);
  if(json.length>524288)return;
  await ensureEuropeCacheTable(db);
  await withDeadline(db.prepare(`INSERT INTO europe_company_cache(symbol,payload_json,updated_at)
   VALUES(?,?,?) ON CONFLICT(symbol) DO UPDATE SET
   payload_json=excluded.payload_json,updated_at=excluded.updated_at`)
   .bind(sym,json,Date.now()).run(),1500,null);
 }catch(e){/* cache is best effort */}
}
const ESEF_UA={'User-Agent':'ResearchDesk researchdesk@example.com',
 Accept:'application/vnd.api+json'};
async function esefJson(url,timeoutMs){
 const r=await fetchWithTimeout(url,{headers:ESEF_UA},timeoutMs);
 if(!r.ok)throw new Error('ESEF HTTP '+r.status);
 return withDeadline(r.json(),timeoutMs);
}
// Background ESEF discovery: entity by name, latest filing, xBRL-JSON
// parse, D1 cache. Bounded, throttled to one attempt a day per symbol,
// never throws. A later load merges filing figures over vendor only
// when a parseable filing was actually found; many German issuers are
// absent from the index, so vendor figures may remain for them.
export async function refreshEuropeCompany(symbol,name,env={},opts={}){
 const sym=symbol.toUpperCase();const meta=euMetaForSymbol(sym);
 if(!meta)return null;
 const budget=opts.workBudgetMs||180000;const deadline=Date.now()+budget;
 const left=()=>deadline-Date.now();
 try{
  let lei=opts.lei||EUROPE_STATIC[sym]?.lei||null,entityName=name;
  if(!lei){
   const first=String(name||sym).trim()||sym;
   const filter=encodeURIComponent(JSON.stringify(
    [{name:'name',op:'ilike',val:'%'+first+'%'}]));
   const d=await esefJson(
    `https://filings.xbrl.org/api/entities?filter=${filter}&page[size]=25`,
    Math.min(90000,left()));
   const rows=(d?.data||[]).map(x=>({lei:x.attributes.identifier,name:x.attributes.name}));
   const target=normName(name);
   const hit=rows.find(r=>normName(r.name)===target)
    ||rows.find(r=>namesCompatible(r.name,name))
    ||null;
   if(!hit)throw new Error('no ESEF entity for '+name);
   lei=hit.lei;entityName=hit.name;
  }
  const fd=await esefJson(
   `https://filings.xbrl.org/api/entities/${lei}/filings?page[size]=50`,
   Math.min(120000,left()));
  const filings=(fd?.data||[]).map(x=>x.attributes)
   .filter(a=>a.json_url&&a.period_end)
   .sort((a,b)=>a.period_end<b.period_end?-1:1);
  const filing=filings.at(-1);
  if(!filing)throw new Error('no ESEF filing for '+entityName);
  const doc=await esefJson('https://filings.xbrl.org'+filing.json_url,
   Math.min(120000,left()));
  const esefFin=parseEsefFacts(doc,{country:filing.country||meta.country,lei,
   fxoId:filing.fxo_id,periodEnd:filing.period_end,dateAdded:filing.date_added,
   reportUrl:'https://filings.xbrl.org'+filing.report_url,
   jsonUrl:'https://filings.xbrl.org'+filing.json_url});
  if(!esefFin?.revenue?.length)throw new Error('ESEF parse empty for '+entityName);
  const cached=await readEuropeCache(env?.DB||null,sym).catch(()=>null);
  const payload={...(cached||{}),name:entityName,lei,esefFin,
   filing:{periodEnd:filing.period_end,dateAdded:filing.date_added,
    reportUrl:'https://filings.xbrl.org'+filing.report_url},
   esefCheckedAt:Date.now()};
  await writeEuropeCache(env?.DB||null,sym,payload);
  europeCheckedAt.set(sym,Date.now());
  return{symbol:sym,lei,latestYear:Math.max(...esefFin.years.map(Number))};
 }catch(e){
  europeCheckedAt.set(sym,Date.now());
  return{symbol:sym,error:String(e.message||e)};
 }
}
export function scheduleEuropeRefresh(symbol,name,env={},ctx=null,opts={}){
 const sym=symbol.toUpperCase();const now=opts.now||Date.now();
 if(europeInFlight.has(sym))return europeInFlight.get(sym);
 const last=Math.max(europeCheckedAt.get(sym)||0,opts.lastCheckedAt||0);
 if(!opts.force&&now-last<24*3600e3)return null;
 europeCheckedAt.set(sym,now);
 const promise=(async()=>{
  await new Promise(r=>setTimeout(r,25));
  return refreshEuropeCompany(sym,name,env,opts);
 })().catch(()=>null).finally(()=>europeInFlight.delete(sym));
 europeInFlight.set(sym,promise);
 try{ctx?.waitUntil?.(promise);}catch(e){}
 return promise;
}
// Optional UK Companies House link when a free key is configured in
// the Worker environment. No key, no call, no chat request for one.
export async function companiesHouseSearch(name,env={},timeoutMs=3000){
 const key=env?.COMPANIES_HOUSE_API_KEY;
 if(!key||!name)return null;
 try{
  const r=await fetchWithTimeout(
   'https://api.company-information.service.gov.uk/search/companies?q='+
   encodeURIComponent(name)+'&items_per_page=5',
   {headers:{Authorization:'Basic '+btoa(key+':')}},timeoutMs);
  if(!r.ok)return null;
  const d=await withDeadline(r.json(),timeoutMs,null);
  const item=(d?.items||[])[0];
  return item?{companyNumber:item.company_number,title:item.title,
   url:'https://find-and-update.company-information.service.gov.uk/company/'+item.company_number}:null;
 }catch(e){return null;}
}
function europePrice(meta,chartMeta,qsPrice){
 let price=chartMeta?.regularMarketPrice||qsPrice||null;
 let note='';
 const cur=chartMeta?.currency||'';
 if(price&&cur==='GBp'){price=price/100;note=' London quote converted from pence to pounds.';}
 return{price,note};
}
export async function europeCompany(symbol,env={},ctx=null,opts={}){
 const budgetMs=opts.responseBudgetMs||EUROPE_VENDOR_RESPONSE_BUDGET_MS;
 const out=await withDeadline(europeCompanyInner(symbol,env,ctx,opts),budgetMs+1800);
 if(out!==TIMEOUT)return out;
 const sym=symbol.toUpperCase();const cached=europeCache.get(sym);
 if(cached?.fin?.revenue?.length){
  const fin=refreshSourceNote(structuredClone(cached.fin),{symbol:sym});
  if(cached.esefFin)mergeEsefFinancials(fin,structuredClone(cached.esefFin));
  deriveFinancials(fin);
  return{name:cached.name||sym,ticker:sym,cik:null,sic:'',
   exchange:euMetaForSymbol(sym)?.exchange||'Europe',...fin,
   price:cached.priceSnapshot||null,
   priceSource:'Cached price (live load timed out)',filings:[],vendorCached:true};
 }
 throw new Error('Company data is taking too long to load. Please retry in a few seconds.');
}
async function europeCompanyInner(symbol,env={},ctx=null,opts={}){
 const sym=symbol.toUpperCase();const meta=euMetaForSymbol(sym);
 if(!meta)throw new Error('Unsupported European symbol '+sym);
 const started=Date.now();const budgetMs=opts.responseBudgetMs||EUROPE_VENDOR_RESPONSE_BUDGET_MS;
 const deadline=started+budgetMs;
 const chartPromise=fetchJsonWithTimeout(
  `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=1d`,
  {headers:{'user-agent':YAHOO_UA}},2500).catch(()=>null);
 const cached=await readEuropeCache(env?.DB||null,sym);
 const staticEntry=EUROPE_STATIC[sym]||null;
 let fin=null,name=staticEntry?.name||cached?.name||sym,usedCache=false;
 const cacheFresh=cached?.fin?.revenue?.length&&
  Date.now()-(cached.vendorAt||0)<24*3600e3;
 if(cacheFresh){
  fin=structuredClone(cached.fin);usedCache=true;
 }else{
  let qs=await fetchIndiaQuoteSummary(sym,deadline-100).catch(()=>null);
  let built=qs?buildEuropeVendorFinancials(qs,sym,meta):null;
  if(!built?.revenue?.length&&!cached?.fin?.revenue?.length&&!staticEntry){
   // Cold crumb handshake can eat the first budget (JD.L measured);
   // one bounded retry beats an error page.
   qs=await fetchIndiaQuoteSummary(sym,Date.now()+1400).catch(()=>null);
   built=qs?buildEuropeVendorFinancials(qs,sym,meta):null;
  }
  if(built?.revenue?.length){
   fin=built;
   const q=qs.quoteSummary.result[0];
   name=q.price?.longName||q.price?.shortName||name;
   const payload={...(cached||{}),name,fin:structuredClone(fin),
    priceSnapshot:null,vendorAt:Date.now(),
    esefCheckedAt:cached?.esefCheckedAt||0};
   europeCache.set(sym,payload);
   try{ctx?.waitUntil?.((async()=>{await new Promise(r=>setTimeout(r,25));
    await writeEuropeCache(env?.DB||null,sym,payload);})());}catch(e){}
  }else if(cached?.fin?.revenue?.length){
   fin=structuredClone(cached.fin);usedCache=true;
  }else if(staticEntry?.fin?.revenue?.length){
   // Filing-only fallback: vendor slow, static ESEF figures serve.
   fin={...structuredClone(staticEntry.fin),
    riskFreeRate:meta.riskFreeRate,equityRiskPremium:meta.equityRiskPremium,
    taxRate:meta.taxRate,sector:'',beta:null};
  }
 }
 if(!fin?.revenue?.length)
  throw new Error('No annual financials found for '+sym+'. Check the ticker, for example HSBA.L, ASML.AS or MC.PA.');
 fin.market='EU';fin.country=meta.country;
 // Regenerate base source note from current source/country; a cached
 // or static payload must not serve superseded wording. Filing merge
 // below overwrites with the filing note when a filing is merged.
 refreshSourceNote(fin,{symbol:sym,country:meta.country});
 fin.riskFreeRate=meta.riskFreeRate;fin.equityRiskPremium=meta.equityRiskPremium;
 fin.taxRate=meta.taxRate;
 // Filing figures win: cached ESEF first, then pre-parsed static.
 const filings=[];
 const esefFin=cached?.esefFin||staticEntry?.fin||null;
 if(esefFin){
  mergeEsefFinancials(fin,structuredClone(esefFin));
  const f=cached?.filing||staticEntry?.filing;
  if(f)filings.push({form:`ESEF annual report (${meta.country})`,
   filed:(f.dateAdded||'').slice(0,10),accession:esefFin.esef?.fxoId||'',
   url:f.reportUrl});
 }
 const chart=await withDeadline(chartPromise,Math.max(400,deadline-Date.now()),null);
 const chartMeta=chart?.chart?.result?.[0]?.meta||{};
 if(chartMeta.longName||chartMeta.shortName)name=chartMeta.longName||chartMeta.shortName;
 const{price,note:priceNote}=europePrice(meta,chartMeta,null);
 let priceSource='Yahoo Finance delayed quote (vendor, personal-use terms)'+priceNote;
 let finalPrice=price;
 if(!finalPrice&&cached?.priceSnapshot){finalPrice=cached.priceSnapshot;
  priceSource='Cached price (live quote timed out)';}
 // Filing currency can differ from listing currency (HSBC, Shell,
 // AstraZeneca report USD, list in GBP). Convert the price into the
 // reporting currency at the live vendor FX rate, labelled, so price,
 // EPS and valuation never mix currencies silently.
 if(finalPrice&&fin.currency&&fin.currency!==meta.currency){
  const pair=`${meta.currency}${fin.currency}=X`;
  const fx=await fetchJsonWithTimeout(
   `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(pair)}?range=1d&interval=1d`,
   {headers:{'user-agent':YAHOO_UA}},700).catch(()=>null);
  const rate=fx?.chart?.result?.[0]?.meta?.regularMarketPrice;
  if(rate>0){
   finalPrice=finalPrice*rate;
   priceSource+=` Price converted from ${meta.currency} to reporting currency ${fin.currency} at ${pair} ${rate}.`;
  }else if(fin.dataQuality){
   fin.dataQuality.note=(fin.dataQuality.note||'')+
    ` Warning: listing currency ${meta.currency} differs from reporting currency ${fin.currency} and the FX rate could not be loaded, so price and valuation currencies may not match. Retry before sign-off.`;
  }
 }
 // Background ESEF discovery when no filing is merged yet, or the
 // merged filing is over 18 months old. Never blocks this response.
 const latestEnd=fin.periodEnds?.at(-1);
 const filingStale=!esefFin||(latestEnd&&
  Date.now()-Date.parse(latestEnd)>550*864e5);
 if(filingStale){
  const queued=scheduleEuropeRefresh(sym,name,env,ctx,
   {lastCheckedAt:cached?.esefCheckedAt||0,lei:staticEntry?.lei||cached?.lei});
  if(queued||europeInFlight.has(sym)){
   fin.annualReportPending=true;
   if(fin.dataQuality)fin.dataQuality.note=(fin.dataQuality.note||'')+
    ' ESEF annual-report discovery is running in the background. If a parseable filing is found and cached, filing figures will replace vendor figures on a later load; if this issuer is absent from the filings.xbrl.org index (common for German listings) or its filing does not parse, vendor figures will remain and must be verified against the company annual report before sign-off.';
  }
 }
 if(meta.country==='GB'&&env?.COMPANIES_HOUSE_API_KEY){
  const ch=await companiesHouseSearch(name,env,
   Math.min(600,Math.max(100,deadline-Date.now()))).catch(()=>null);
  if(ch)filings.push({form:'Companies House record',filed:'',
   accession:ch.companyNumber,url:ch.url});
 }
 attachFreshness(fin,{market:'EU',
  sourceCheckedAt:cached?.esefCheckedAt
   ?new Date(cached.esefCheckedAt).toISOString()
   :(staticEntry?EUROPE_STATIC_GENERATED_AT:null)});
 deriveFinancials(fin);
 return{name,ticker:sym,cik:null,sic:'',exchange:meta.exchange,...fin,
  price:finalPrice,priceSource,filings,
  ...(staticEntry&&esefFin?{staticData:true}:{}),
  ...(usedCache?{vendorCached:true}:{})};
}
export function europeStaticSearch(q){
 const query=String(q||'').toLowerCase();if(!query)return[];
 const home=Object.entries(EU_HOME_COMPANIES)
  .filter(([t,n])=>t.toLowerCase().includes(query)||n.toLowerCase().includes(query))
  .map(([ticker,name])=>({ticker,name,cik:null,market:'EU',
   exchange:euMetaForSymbol(ticker)?.exchange||'Europe',
   country:euMetaForSymbol(ticker)?.country}));
 return[...home,...Object.values(EUROPE_STATIC)
  .filter(x=>x.ticker.toLowerCase().includes(query)||
   x.name.toLowerCase().includes(query))
  .map(x=>({ticker:x.ticker,name:x.name,cik:null,market:'EU',
   exchange:x.exchange||euMetaForSymbol(x.ticker)?.exchange||'Europe',
   country:x.country}))];
}
async function europeSearch(q){
 yahooCrumb(false,Date.now()+1200).catch(()=>{}); // warm crumb while user picks
 try{
  const d=await fetchJsonWithTimeout(
   'https://query1.finance.yahoo.com/v1/finance/search?q='+
   encodeURIComponent(q)+'&quotesCount=20&newsCount=0',
   {headers:{'user-agent':YAHOO_UA}},2000);
  const rows=(d?.quotes||[]).filter(x=>x.quoteType==='EQUITY'&&isEuSymbol(x.symbol))
   .map(x=>{const meta=euMetaForSymbol(x.symbol);
    return{ticker:x.symbol,name:x.longname||x.shortname,cik:null,market:'EU',
     exchange:x.exchDisp||meta.exchange,country:meta.country};});
  return[...europeStaticSearch(q),...rows];
 }catch(e){return europeStaticSearch(q);}
}
async function indiaSearch(q){
 yahooCrumb(false,Date.now()+1200).catch(()=>{}); // warm crumb cache while the user picks a result
 try{
  const d=await fetchJsonWithTimeout('https://query1.finance.yahoo.com/v1/finance/search?q='+encodeURIComponent(q)+'&quotesCount=20&newsCount=0',
   {headers:{'user-agent':YAHOO_UA}},2000);
  if(!d)return[];
  return(d.quotes||[]).filter(x=>['NSI','BSE'].includes(x.exchange)&&x.quoteType==='EQUITY')
   .map(x=>({ticker:x.symbol,name:x.longname||x.shortname,cik:null,market:'IN',
    exchange:x.exchDisp||(x.exchange==='NSI'?'NSE':'BSE')}));
 }catch(e){return[];}
}

export default{
 // Cron Worker entry (wrangler.cron.toml): weekly refresh of stale
 // India majors and cached companies. Pages ignores this handler.
 async scheduled(event,env,ctx=null){
  const run=scheduledRefresh(env,ctx);
  try{ctx?.waitUntil?.(run);}catch(e){}
  return run;
 },
 async fetch(req,env,ctx=null){
 const url=new URL(req.url);const p=url.pathname;
 try{
  // Old device after a newer login elsewhere: clear logout message on
  // the next API call, whatever endpoint it hits. Login, signup and
  // logout stay reachable so the user can sign in again here.
  if(env.DB&&req.headers.get('authorization')&&
     !['/api/auth/login','/api/auth/signup','/api/auth/logout'].includes(p)){
   const reason=await revokedSessionReason(req,env);
   if(reason==='signed_in_elsewhere')
    return json({error:'You were signed out because this account was signed in on another device. Only one active login is allowed per account.',
     code:'signed_in_elsewhere'},401);
  }
  if(p==='/api/search'){
   const u=await user(req,env);if(env.DB&&(!u||u.status!=='approved'))return json({error:'approval required'},403);
   const q=(url.searchParams.get('q')||'').toLowerCase();if(q.length<1)return json([]);
   const [all,india,europe]=await Promise.all([tickers(),indiaSearch(q),europeSearch(q)]);
   const us=all.filter(x=>x.ticker.toLowerCase().includes(q)||x.title.toLowerCase().includes(q)).slice(0,25)
    .map(x=>({ticker:x.ticker,name:x.title,cik:x.cik_str,market:'US',exchange:'US'}));
   return json(dedupeSearch([...india,...europe,...us],q).slice(0,14));}
  if(p==='/api/company'){
   const u=env.DB?await withDeadline(user(req,env),1200):null;
   if(u===TIMEOUT)return json({error:'Sign-in check timed out. Please retry.'},503);
   if(env.DB&&(!u||u.status!=='approved'))return json({error:'approval required'},403);
   const ticker=url.searchParams.get('ticker')||'';
   if(url.searchParams.get('market')==='IN'||/\.(NS|BO)$/i.test(ticker))
    return json(await indiaCompany(ticker,env,ctx));
   if(url.searchParams.get('market')==='EU'||isEuSymbol(ticker))
    return json(await europeCompany(ticker,env,ctx));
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
   // One active login per account: revoke all previous sessions for
   // this user (owner/admin included) before issuing the new one.
   // Failed or unapproved logins above never reach here, so they do
   // not disturb the existing session.
   await ensureSessionSchema(env);
   const t=token();
   const issue=async()=>{
    await env.DB.prepare(`UPDATE sessions SET revoked_reason='signed_in_elsewhere'
     WHERE user_id=? AND revoked_reason IS NULL`).bind(u.id).run();
    await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)')
     .bind(await sha(t),u.id,Date.now()+30*864e5,Date.now()).run();
   };
   try{await issue();}
   catch(e){await issue();} // racing login won the unique index; revoke it and retry once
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
