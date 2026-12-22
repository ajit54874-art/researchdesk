// Offline generator for src/india-static.js. Run manually (yearly, when
// new annual reports file):  node scripts/build-india-static.mjs
// Parses each embedded company's BSE annual-report PDFs and snapshots the
// Yahoo vendor summary for cross-check/fallback, so the Worker never
// downloads or parses a PDF at request time. Companies whose PDF parse
// fails are recorded with reports:[] and keep the labelled vendor path.
import {writeFileSync} from 'node:fs';
import {INDIA_ANNUAL_REPORTS,fetchAnnualReportPdf,buildIndiaFinancials,
 mergeAnnualReports,expectedIndiaReportYear} from '../src/worker.js';

const UA={'user-agent':'Mozilla/5.0'};
async function crumb(){
 let cookie='';
 try{const r=await fetch('https://fc.yahoo.com',{headers:UA});
  cookie=(r.headers.get('set-cookie')||'').split(';')[0];}catch(e){}
 try{const r=await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb',
  {headers:{...UA,...(cookie?{cookie}:{})}});
  return{crumb:await r.text(),cookie};}catch(e){return{crumb:'',cookie};}
}
const {crumb:cr,cookie}=await crumb();
const mods='incomeStatementHistory,balanceSheetHistory,cashflowStatementHistory,price,assetProfile,defaultKeyStatistics,financialData,summaryDetail';

async function vendor(sym){
 for(let attempt=0;attempt<3;attempt++){
  try{
   const [chartRes,qsRes]=await Promise.all([
    fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=1d`,{headers:UA}),
    fetch(`https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(sym)}?modules=${mods}&crumb=${encodeURIComponent(cr)}`,
     {headers:{...UA,...(cookie?{cookie}:{})}})]);
   const chart=await chartRes.json().catch(()=>null);
   const qs=await qsRes.json().catch(()=>null);
   let fx=1;
   const fc=qs?.quoteSummary?.result?.[0]?.financialData?.financialCurrency;
   if(fc&&fc!=='INR'){
    const fxRes=await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${fc}INR=X?range=5d&interval=1d`,{headers:UA});
    const fxChart=await fxRes.json().catch(()=>null);
    fx=fxChart?.chart?.result?.[0]?.meta?.regularMarketPrice||1;
   }
   const fin=buildIndiaFinancials(qs,sym,fx);
   const meta=chart?.chart?.result?.[0]?.meta||{};
   if(fin.revenue.length&&fin.shares)
    return{fin,name:meta.longName||meta.shortName||sym,
     exchange:meta.fullExchangeName||'NSE',price:meta.regularMarketPrice||null};
  }catch(e){/* retry */}
  await new Promise(r=>setTimeout(r,1500*(attempt+1)));
 }
 return null;
}

async function buildOne(sym){
 const [scrip,rows]=INDIA_ANNUAL_REPORTS[sym];
 const reports=[];
 for(const [year,file,filed] of [...rows].sort((a,b)=>b[0]-a[0])){
  let rep=null;
  for(let attempt=0;attempt<2&&!rep;attempt++){
   const stats={};
   rep=await fetchAnnualReportPdf({year,file,filed},scrip,{timeoutMs:180000,maxBytes:120e6,stats});
   if(!rep){console.log(`  ${sym} FY${year} parse failed: ${stats.reason||'unknown'}`);
   if(stats.reason==='unparsed'||stats.reason==='too-large')break; // deterministic
   }
  }
  if(rep)reports.push(rep);
 }
 const v=await vendor(sym+'.NS');
 // Unit correction: some reports state million/'000/billion in a header
 // the parser did not see, leaving fields off by a power of ten. Detect
 // it against the vendor same-year profit/revenue and rescale (EPS and
 // share count are per-share/count, never scaled), recorded on the report.
 if(v)for(const rep of reports){
  const F=rep.parsed.fields;let ratio=null;
  rep.parsed.years.forEach((y,k)=>{
   const i=v.fin.years.indexOf(String(y));if(i<0||ratio!=null)return;
   const a=F.ownersProfit?.[k]||F.profitYear?.[k]||F.revenue?.[k];
   const b=(F.ownersProfit||F.profitYear)?v.fin.netIncome[i]:v.fin.revenue[i];
   if(a>0&&b>0)ratio=b/a;
  });
  if(ratio!=null&&(ratio<0.35||ratio>2.8)){
   const factor=[0.0001,0.001,0.01,0.1,10,100,1000,10000]
    .find(f=>ratio/f>0.7&&ratio/f<1.45); // near-exact power of ten only
   if(factor){
    for(const [k,pair] of Object.entries(F))
     if(Array.isArray(pair)&&k!=='eps'&&k!=='weightedShares')
      F[k]=pair.map(x=>x==null?null:x*factor);
    rep.parsed.unitCorrection=factor;
    console.log(`  ${sym} FY${rep.year} unit rescale x${factor} (vendor ratio ${ratio.toFixed(3)})`);
   }
  }
 }
 // Vendor cross-check: merge on a clone; mergeAnnualReports itself
 // rejects implausible parses (order-of-magnitude vs vendor).
 let crossCheck=null;
 if(v&&reports.length){
  const clone=structuredClone(v.fin);
  mergeAnnualReports(clone,structuredClone(reports));
  const i=clone.years.length-1;
  crossCheck={appliedFields:clone.annualReport?.fields||[],
   vendorRevenue:v.fin.revenue[i]??null,annualRevenue:clone.revenue[i]??null,
   vendorNetIncome:v.fin.netIncome[i]??null,annualNetIncome:clone.netIncome[i]??null,
   ok:!!clone.annualReport};
 }
 console.log(`${sym}: reports=${reports.map(r=>r.year).join(',')||'none'} vendor=${v?'ok':'FAILED'} crossCheck=${crossCheck?crossCheck.ok:'n/a'}`);
 return[sym,{scrip,name:v?.name||sym,exchange:v?.exchange||'NSE',
  priceSnapshot:v?.price??null,fin:v?.fin||null,reports,crossCheck}];
}

const syms=Object.keys(INDIA_ANNUAL_REPORTS);
let previous={};
try{previous=(await import('../src/india-static.js')).INDIA_STATIC||{};}catch(e){}
const out={};let next=0;
const todo=syms.filter(sym=>{
 const prev=previous[sym];
 const want=INDIA_ANNUAL_REPORTS[sym][1].length;
 const wantYear=Math.max(...INDIA_ANNUAL_REPORTS[sym][1].map(r=>r[0]));
 const haveYear=Math.max(0,...(prev?.reports||[]).map(r=>r.year||0));
 const sane=!prev?.crossCheck?.annualRevenue||!prev?.crossCheck?.vendorRevenue||
  (prev.crossCheck.annualRevenue/prev.crossCheck.vendorRevenue>0.35&&
   prev.crossCheck.annualRevenue/prev.crossCheck.vendorRevenue<2.8);
 if(prev?.fin&&prev.reports?.length>=want&&haveYear>=wantYear&&prev.crossCheck?.ok&&sane){out[sym]=prev;return false;}
 return true;});
console.log('Reusing',syms.length-todo.length,'complete entries; rebuilding',todo.length);
const indexLatest=Math.max(...syms.map(sym=>Math.max(...INDIA_ANNUAL_REPORTS[sym][1].map(r=>r[0]))));
const dueYear=expectedIndiaReportYear();
if(indexLatest<dueYear)console.log(`WARNING: embedded annual-report index ends FY${indexLatest} but FY${dueYear} is due. `+
 'The live Worker auto-discovers new reports into D1, but refresh INDIA_ANNUAL_REPORTS in src/worker.js '+
 'with the new BSE filing names so the static snapshot also rolls forward.');
async function lane(){while(next<todo.length){const sym=todo[next++];
 const [k,val]=await buildOne(sym);out[k]=val;}}
await Promise.all([lane(),lane(),lane(),lane()]);

const ordered={};for(const s of syms)ordered[s]=out[s];
const generatedAt=new Date().toISOString();
const header=`// GENERATED by scripts/build-india-static.mjs on ${generatedAt.slice(0,10)} - do not edit by hand.
// Pre-parsed BSE annual-report statements (INR crore) plus a Yahoo vendor
// summary snapshot for cross-check/fallback, for the ${syms.length} embedded
// Indian majors. The Worker serves these instantly and never downloads or
// parses a PDF at request time; only the live price is fetched. Each
// report carries its BSE filing URL as source. Regenerate yearly when new
// annual reports are filed: node scripts/build-india-static.mjs
export const INDIA_STATIC_GENERATED_AT=${JSON.stringify(generatedAt)};
export const INDIA_STATIC=`;
writeFileSync(new URL('../src/india-static.js',import.meta.url),
 header+JSON.stringify(ordered)+';\n');
const withReports=syms.filter(s=>ordered[s].reports.length);
const withVendor=syms.filter(s=>ordered[s].fin);
console.log(`\nWrote src/india-static.js: ${syms.length} companies, `+
 `${withReports.length} with annual reports, ${withVendor.length} with vendor snapshot`);
console.log('No annual report:',syms.filter(s=>!ordered[s].reports.length).join(', ')||'none');
console.log('No vendor:',syms.filter(s=>!ordered[s].fin).join(', ')||'none');
