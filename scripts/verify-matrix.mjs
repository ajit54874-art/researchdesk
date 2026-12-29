// Full regression matrix: US + India + UK/EU, every calculation,
// report completeness, PPT/PDF strictness, Apply lock, horizons,
// previous error classes as fixtures. Exit 1 on any failure; do not
// publish on failure. Run: node scripts/verify-matrix.mjs
import{readFileSync}from'fs';
import{deriveAssumptions,prepareReport,recommend,MODELS,valueCompany,
 companyFactorProfile,scenarioAnalysis,buyDecision}from'../public/model.js';
import{buildReportHtml}from'../public/report.js';
import{buildPrintDocument}from'../public/print.js';
import{buildReportPptx}from'../public/pptx.js';
import{dedupeSearch,deriveFinancials}from'../src/worker.js';

let pass=0,fail=0;const failures=[];
const check=(name,cond,detail='')=>{
 if(cond)pass++;else{fail++;failures.push(name+(detail?' :: '+detail:''));}};
const base={priceSource:'Yahoo Finance delayed quote (vendor)',
 years:['2021','2022','2023','2024','2025'],
 periodEnds:['2021-12-31','2022-12-31','2023-12-31','2024-12-31','2025-12-31'],
 filings:[{form:'10-K',filed:'2026-02-01',url:'https://example.com/filing'}],
 dataQuality:{derived:[],missing:[]}};
const C=[
 {...base,name:'MICROSOFT CORP',ticker:'MSFT',market:'US',currency:'USD',sector:'Software',sic:'7372',
  revenue:[168088,198270,211915,245122,281724],ebit:[69916,83383,88523,109433,128528],
  netIncome:[61271,72361,72361,88136,101832],da:[10700,12000,13500,15000,18000],
  capex:[20622,28107,28107,44477,64551],cfo:[76740,89035,87582,118548,136162],
  shares:7430,price:510,netDebt:-30000,debt:60000,cash:90000,equity:238268,
  eps:[8.05,9.65,9.68,11.86,13.64],roe:.43},
 {...base,name:'NVIDIA CORP',ticker:'NVDA',market:'US',currency:'USD',sector:'Semiconductors',sic:'3674',
  years:['2022','2023','2024','2025','2026'],
  periodEnds:['2022-01-30','2023-01-29','2024-01-28','2025-01-26','2026-01-25'],
  revenue:[26914,26974,79774,130497,215938],ebit:[10041,4224,32972,81453,130387],
  netIncome:[9752,4368,29760,72880,120067],da:[1551,1878,1903,2134,2843],
  capex:[976,1833,1069,3236,6042],cfo:[9108,5641,28090,64089,102000],
  shares:24400,price:180,netDebt:-40000,debt:10000,cash:50000,equity:120000,
  eps:[0.39,0.17,1.19,2.94,4.90],roe:.9},
 {...base,name:'RELIANCE INDUSTRIES',ticker:'RELIANCE',market:'IN',currency:'INR',unit:'crore',
  sector:'Energy',revenue:[700000,880000,960000,1010000,1075675],
  ebit:[70000,82000,98000,108000,121261],netIncome:[53000,67000,74000,78000,80775],
  da:[32000,38000,46000,52000,57688],capex:[90000,110000,125000,130000,122916],
  cfo:[110000,130000,145000,155000,165000],shares:1353,price:1225,
  netDebt:120000,debt:320000,cash:200000,equity:950000,
  eps:[39,49,55,58,59.69],roe:.09,riskFreeRate:.068,equityRiskPremium:.055,taxRate:.2517},
 {...base,name:'SUZLON ENERGY',ticker:'SUZLON',market:'IN',currency:'INR',unit:'crore',
  sector:'Renewable energy',revenue:[6500,6000,6500,10500,13300],
  ebit:[300,350,500,1200,1800],netIncome:[-200,100,300,900,1400],
  da:[150,140,150,180,220],capex:[100,120,200,400,600],
  cfo:[200,300,500,900,1200],shares:1370,price:53,netDebt:-1000,debt:500,cash:1500,
  equity:6500,eps:[-0.15,0.07,0.22,0.66,1.02],roe:.22,
  riskFreeRate:.068,equityRiskPremium:.055,taxRate:.2517},
 {...base,name:'HSBC Holdings plc',ticker:'HSBA.L',market:'EU',country:'GB',exchange:'London',
  currency:'GBP',sector:'Banks - Diversified',
  revenue:[45000,50000,66000,62000,65000],ebit:[18000,17000,30000,31000,32000],
  netIncome:[12000,11000,22000,21000,22000],da:[3000,3100,3200,3300,3400],
  capex:[2500,2600,2700,2800,2900],cfo:[25000,24000,40000,38000,40000],
  shares:17000,price:9.5,netDebt:150000,debt:200000,cash:50000,equity:170000,
  eps:[0.65,0.60,1.25,1.20,1.28],roe:.12,riskFreeRate:.045,equityRiskPremium:.055,taxRate:.25,
  annualReport:{basis:'consolidated ESEF',url:'https://filings.xbrl.org/x'}},
 {...base,name:'ASML Holding N.V.',ticker:'ASML.AS',market:'EU',country:'NL',exchange:'Amsterdam',
  currency:'EUR',sector:'Semiconductor Equipment',
  revenue:[18611,21173,27559,28263,32700],ebit:[7044,7321,9512,9700,11500],
  netIncome:[6135,6396,8115,7600,9600],da:[863,876,1048,1100,1200],
  capex:[901,1282,2156,1800,2000],cfo:[11593,9435,6536,11000,13000],
  shares:394,price:1298,netDebt:-2000,debt:4600,cash:6600,equity:20000,
  eps:[14.95,16.07,20.59,19.30,24.40],roe:.48,riskFreeRate:.028,equityRiskPremium:.055,taxRate:.258,
  annualReport:{basis:'consolidated ESEF',url:'https://filings.xbrl.org/x'}},
 {...base,name:'LVMH',ticker:'MC.PA',market:'EU',country:'FR',exchange:'Paris',
  currency:'EUR',sector:'Luxury Goods',
  revenue:[64215,79184,86153,84683,88000],ebit:[17151,21055,22802,19571,21000],
  netIncome:[12036,14084,15235,12550,14000],da:[3200,3600,4100,4300,4500],
  capex:[4800,5600,7200,6100,6000],cfo:[18700,20100,18300,18800,20000],
  shares:500,price:620,netDebt:8000,debt:22000,cash:14000,equity:68000,
  eps:[23.9,28.0,30.3,25.0,27.9],roe:.20,riskFreeRate:.032,equityRiskPremium:.055,taxRate:.25,
  annualReport:{basis:'consolidated ESEF',url:'https://filings.xbrl.org/x'}},
 {...base,name:'Iberdrola',ticker:'IBE.MC',market:'EU',country:'ES',exchange:'Madrid',
  currency:'EUR',sector:'Utilities - Regulated Electric',
  revenue:[39114,53611,49215,44402,46000],ebit:[5500,6800,8100,7500,7800],
  netIncome:[4100,4400,4800,5700,6000],da:[4200,4600,5000,5200,5400],
  capex:[9000,10500,11000,10000,9500],cfo:[11000,12000,14000,13500,14000],
  shares:6400,price:16,netDebt:48000,debt:55000,cash:7000,equity:62000,
  eps:[0.64,0.68,0.75,0.89,0.93],roe:.10,riskFreeRate:.032,equityRiskPremium:.06,taxRate:.25,
  annualReport:{basis:'consolidated ESEF',url:'https://filings.xbrl.org/x'}},
 {...base,name:'Novo Nordisk',ticker:'NOVO-B.CO',market:'EU',country:'DK',exchange:'Copenhagen',
  currency:'DKK',sector:'Drug Manufacturers',
  revenue:[140800,176954,232261,290403,330000],ebit:[58000,74400,102500,128300,145000],
  netIncome:[47500,55600,83680,100988,115000],da:[6000,7000,9000,11000,13000],
  capex:[12000,25000,45000,65000,70000],cfo:[60000,59000,102000,115000,130000],
  shares:4450,price:420,netDebt:20000,debt:60000,cash:40000,equity:160000,
  eps:[10.6,12.4,18.7,22.6,25.8],roe:.65,riskFreeRate:.026,equityRiskPremium:.055,taxRate:.22,
  annualReport:{basis:'consolidated ESEF',url:'https://filings.xbrl.org/x'}},
 {...base,name:'Loss Growth Co',ticker:'LOSS',market:'US',currency:'USD',sector:'Software',sic:'7372',
  revenue:[800,1200,1800,2600,3600],ebit:[-500,-400,-250,-80,120],
  netIncome:[-520,-430,-280,-110,60],da:[60,80,110,140,180],
  capex:[120,160,220,300,380],cfo:[-300,-180,-60,120,320],
  shares:400,price:28,netDebt:-900,debt:100,cash:1000,equity:2400,
  eps:[-1.3,-1.08,-0.7,-0.28,0.15],roe:.025},
];
const selFrom=ids=>{const w=Math.floor(100/ids.length);
 return ids.map((id,i)=>({id,on:true,weight:i===0?100-w*(ids.length-1):w}));};
let reports=0,ppts=0,prints=0;
for(const company of C){
 const rec=recommend(company.sector,company.sic);
 check(company.ticker+' recommended models exist',rec.ids.length>=2,rec.ids.join(','));
 for(const horizon of[1,5,10]){
  const assump=deriveAssumptions(company,horizon);
  const vals={};for(const k in assump)vals[k]=assump[k].value;
  // Calculation checks
  const f=companyFactorProfile(company);
  check(company.ticker+' CAPM costEquity',Math.abs(f.costEquity-
   Math.min(.17,Math.max(.055,f.riskFreeRate+f.beta*f.equityRiskPremium)))<1e-9);
  check(company.ticker+' WACC weights sum 1',
   Math.abs(f.equityWeight+f.debtWeight-1)<1e-9);
  check(company.ticker+' WACC in QC range',vals.wacc>.03&&vals.wacc<.20,String(vals.wacc));
  check(company.ticker+' terminal growth sane',vals.terminalGrowth>0&&vals.terminalGrowth<=.04);
  check(company.ticker+' assumptions evidence',Object.values(assump)
   .every(a=>a.evidence&&a.confidence));
  // Apply lock: exactly ticked subset, DCF unticked stays unticked
  const subset=selFrom(rec.ids.filter(id=>id!=='dcf-fcff').slice(0,2).length>=2
   ?rec.ids.filter(id=>id!=='dcf-fcff').slice(0,2):rec.ids.slice(0,2));
  for(const audience of['sell','buy']){
   const prepared=prepareReport({company,assumptions:assump,values:{...vals},
    selected:subset,horizon,audience,manualKeys:[]});
   check(`${company.ticker} h${horizon} ${audience} QC`,prepared.qc.ok,
    JSON.stringify(prepared.qc.failures));
   const usedIds=prepared.valuation.used||[];
   check(`${company.ticker} h${horizon} ${audience} Apply lock exact`,
    JSON.stringify([...usedIds].sort())===
    JSON.stringify(subset.map(s=>s.id).sort()),usedIds.join(','));
   // Weighted target recompute
   const v=prepared.valuation;
   if(v.used?.length&&v.pv!=null){
    const wsum=subset.filter(s2=>v.used.includes(s2.id)).reduce((s2,x)=>s2+x.weight,0);
    const recomputed=subset.filter(s2=>v.used.includes(s2.id))
     .reduce((s2,x)=>s2+v.vals[x.id]*x.weight/wsum,0);
    check(`${company.ticker} h${horizon} ${audience} target weighted`,
     Math.abs(recomputed-v.pv)<Math.max(0.02,Math.abs(v.pv)*0.001),
     recomputed+' vs '+v.pv);
    check(`${company.ticker} h${horizon} ${audience} EV bridge`,
     Math.abs((v.ev-company.netDebt-(company.minorities||0))/company.shares
      -v.vals['dcf-fcff'])<0.02 || !v.used.includes('dcf-fcff'));
   }
   check(`${company.ticker} h${horizon} ${audience} bear<base<bull strict`,
    prepared.bear.target<v.target&&v.target<prepared.bull.target,
    `${prepared.bear.target} / ${v.target} / ${prepared.bull.target}`);
   if(audience==='sell'&&horizon===1&&prepared.rating){
    const r=v.target/company.price-1;
    const expect=r>.15?'Buy':r>=0?'Hold':'Sell';
    check(company.ticker+' rating band',prepared.rating.startsWith(expect),
     prepared.rating+' return '+r);
   }
   if(audience==='buy'){
    check(company.ticker+' buy decision valid',
     ['Long','Short','Pass'].includes(prepared.decision.call));
    const sc=scenarioAnalysis({valuation:v,bear:prepared.bear,bull:prepared.bull,
     price:company.price,horizon,probabilities:{bear:25,base:50,bull:25}});
    check(company.ticker+' scenario probabilities sum',
     Math.abs(sc.probabilities.bear+sc.probabilities.base+sc.probabilities.bull-1)<1e-9);
   }
   const html=buildReportHtml({company,prepared,selected:subset,horizon,
    audience,date:'29/12/2026'});
   reports++;
   check(`${company.ticker} ${audience} no em dash`,!html.includes('\u2014'));
   check(`${company.ticker} ${audience} no Front page`,!/front page/i.test(html));
   check(`${company.ticker} ${audience} DRAFT sign-off`,/DRAFT/.test(html));
   check(`${company.ticker} ${audience} no NaN/undefined`,
    !/NaN|undefined|\[object/.test(html));
   if(audience==='sell')for(const s of['Investment thesis','Financial analysis',
     'Valuation','Risks','Appendix'])
    check(`${company.ticker} sell section ${s}`,html.includes(s));
   if(audience==='buy')for(const s of['Decision:','Kill criteria','Pre-mortem','Scenarios'])
    check(`${company.ticker} buy section ${s}`,html.includes(s));
   const print=buildPrintDocument(html,company.name+' report');
   prints++;
   check(`${company.ticker} ${audience} print doc`,print.includes('<html')&&
    !print.includes('\u2014'));
   const pptx=buildReportPptx({company,audience,horizon,rating:prepared.rating,
    selected:subset,vals:prepared.values,assumptions:prepared.assumptions,
    valuation:prepared.valuation,bear:prepared.bear,bull:prepared.bull,
    horizonProfile:prepared.horizonProfile,reconciliation:prepared.reconciliation,
    decision:prepared.decision,scenarios:prepared.scenarios,date:'29/12/2026'});
   ppts++;
   const bytes=Buffer.from(pptx.bytes);
   check(`${company.ticker} ${audience} pptx zip`,bytes.slice(0,2).toString()==='PK');
   const text=bytes.toString('latin1');
   check(`${company.ticker} ${audience} pptx no corrupt algn`,!text.includes('algn="c"'));
   check(`${company.ticker} ${audience} pptx 10 slides`,
    (text.match(/ppt\/slides\/slide\d+\.xml/g)||[]).length>=10);
  }
 }
 // Sell vs buy must differ
 const a1=deriveAssumptions(company,1),vals={};
 for(const k in a1)vals[k]=a1[k].value;
 const sel=selFrom(rec.ids);
 const sell=buildReportHtml({company,selected:sel,horizon:1,audience:'sell',
  prepared:prepareReport({company,assumptions:a1,values:{...vals},selected:sel,horizon:1,audience:'sell'})});
 const buy=buildReportHtml({company,selected:sel,horizon:1,audience:'buy',
  prepared:prepareReport({company,assumptions:a1,values:{...vals},selected:sel,horizon:1,audience:'buy'})});
 check(company.ticker+' sell != buy',sell!==buy&&sell.length>buy.length);
}
// Previous error fixtures
check('dedupe NSE/BSE one row',dedupeSearch([
 {ticker:'RELIANCE.NS',name:'Reliance Industries Limited',market:'IN',exchange:'NSE'},
 {ticker:'RELIANCE.BO',name:'Reliance Industries Limited',market:'IN',exchange:'BSE'}],
 'reliance').length===1);
check('dedupe LVMH Paris home, Frankfurt secondary dropped',(()=>{
 const out=dedupeSearch([
  {ticker:'MOH.F',name:'LVMH Mo\u00ebt Hennessy Louis Vuitton SE',market:'EU',exchange:'Frankfurt',country:'DE'},
  {ticker:'MC.PA',name:'LVMH MOET HENNESSY LOUIS VUITTON',market:'EU',exchange:'Paris',country:'FR'}],'lvmh');
 return out.length===1&&out[0].ticker==='MC.PA';})());
check('dedupe distinct group companies kept',(()=>{
 const out=dedupeSearch([
  {ticker:'RELIANCE.NS',name:'Reliance Industries Limited',market:'IN',exchange:'NSE'},
  {ticker:'RPOWER.NS',name:'Reliance Power Limited',market:'IN',exchange:'NSE'},
  {ticker:'VOW3.DE',name:'Volkswagen AG',market:'EU',exchange:'XETRA'},
  {ticker:'VOW.DE',name:'Volkswagen Financial Services AG',market:'EU',exchange:'XETRA'}],'');
 return out.length===4;})());
check('multiples-only sensitivity not flat',(()=>{
 const asml=C.find(c=>c.ticker==='ASML.AS');
 const a=deriveAssumptions(asml,1),vals={};
 for(const k in a)vals[k]=a[k].value;
 const sel=[{id:'ev-ebitda',on:true,weight:50},{id:'pe',on:true,weight:50}];
 const prepared=prepareReport({company:asml,assumptions:a,values:vals,
  selected:sel,horizon:1,audience:'sell',manualKeys:[]});
 const html=buildReportHtml({company:asml,prepared,selected:sel,horizon:1,
  audience:'sell',date:'29/12/2026'});
 const sens=html.split('<h3>Sensitivity</h3>')[1].split('</table>')[0];
 const cells=[...sens.matchAll(/<td>€([\d,]+\.\d\d)<\/td>/g)].map(m=>m[1]);
 return cells.length===25&&new Set(cells).size>=20&&
  prepared.bear.target<prepared.valuation.target&&
  prepared.valuation.target<prepared.bull.target;})());
check('dedupe ADR home wins',dedupeSearch([
 {ticker:'ASML',name:'ASML Holding N.V.',cik:937966,market:'US',exchange:'US'},
 {ticker:'ASML.AS',name:'ASML Holding N.V.',market:'EU',exchange:'Amsterdam'}],
 'asml')[0].ticker==='ASML.AS');
const derived=deriveFinancials({years:['2024','2025'],periodEnds:['2024-12-31','2025-12-31'],
 revenue:[1000,1100],ebit:[null,null],netIncome:[null,120],da:[null,null],
 capex:[null,null],cfo:[200,220],grossProfit:[400,440],pretaxIncome:[150,160],
 taxExpense:[30,40],interest:[20,20],dividends:[null,null],shares:100,
 equity:800,cash:100,ebitda:[220,240],fcf:[120,130],debt:300,netDebt:200,eps:[null,null],
 derived:{revenue:[false,false],ebit:[],netIncome:[false,false],da:[],capex:[]},
 sources:{},dataQuality:{derived:[],missing:[]}});
check('derivation EBIT from pretax+interest',derived.ebit[1]===180,String(derived.ebit));
check('derivation net income from pretax-tax',derived.netIncome[0]===120);
check('derivation DA/capex not NA if calculable',
 derived.da.every(v=>v!=null)||derived.capex.every(v=>v!=null),
 JSON.stringify({da:derived.da,capex:derived.capex}));
// Phone viewport logic in CSS + progress markup contract
const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
check('phone media query exists',/@media[^{]*max-width/.test(css));
check('table wrap prevents overflow',/table-wrap/.test(css)&&/overflow-x:\s*auto/.test(css));
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
check('workflow steps labelled',app.includes('Search company')&&
 app.includes('Choose models')&&app.includes('Check assumptions')&&
 app.includes('Generate report'));
check('workflow locked state text',app.includes('Locked, select a company first'));
check('single active session UI contract',
 app.includes('signed_in_elsewhere')&&app.includes('Only one active login per account'));
const workerSrc=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
check('single active session server contract',
 workerSrc.includes("revoked_reason='signed_in_elsewhere'")&&
 workerSrc.includes('idx_sessions_one_active')&&
 workerSrc.includes('signed in on another device'));
console.log(`Matrix: ${pass} pass, ${fail} fail; ${reports} reports, ${ppts} PPTX, ${prints} print docs, ${C.length} companies x horizons 1/5/10 x sell/buy`);
for(const f of failures)console.log('FAIL',f);
process.exit(fail?1:0);
