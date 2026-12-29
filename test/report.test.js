import test from 'node:test';import assert from 'node:assert';
import{deriveAssumptions,prepareReport,buyDecision,scenarioAnalysis,recommend}from'../public/model.js';
import{buildReportHtml}from'../public/report.js';
import{buildPrintDocument}from'../public/print.js';
import{buildReportPptx}from'../public/pptx.js';

const base={priceSource:'Yahoo Finance delayed quote',years:[2021,2022,2023,2024,2025],periodEnds:[],
 filings:[{form:'10-K',filed:'2025-07-30',url:'https://www.sec.gov/example'}]};
const COMPANIES=[
 {...base,name:'MICROSOFT CORP',ticker:'MSFT',sector:'Software',sic:'7372',revenue:[168088,198270,211915,245122,281724],ebit:[69916,83383,88523,109433,128528],netIncome:[61271,72361,72361,88136,101832],da:[10700,12000,13500,15000,18000],capex:[20622,28107,28107,44477,64551],cfo:[76740,89035,87582,118548,136162],shares:7430,price:510,netDebt:-30000,equity:238268,eps:[8.05,9.65,9.68,11.86,13.64],roe:.43},
 {...base,name:'JPMORGAN CHASE',ticker:'JPM',sector:'Bank',sic:'6021',revenue:[127000,132000,162000,180000,195000],ebit:[48000,37000,61000,68000,72000],netIncome:[48300,37600,49600,58500,62000],da:[5000,5200,5400,5600,5800],capex:[9000,9500,10000,10500,11000],cfo:[60000,55000,70000,75000,80000],shares:2800,price:290,netDebt:100000,equity:340000,eps:[15.4,12.6,16.2,19.7,21.5],roe:.18},
 {...base,name:'PROLOGIS REIT',ticker:'PLD',sector:'REIT real estate',sic:'6798',revenue:[4500,5400,7800,8100,8600],ebit:[3000,3400,4600,4800,5100],netIncome:[2500,2800,3200,3400,3600],da:[1200,1400,1900,2000,2100],capex:[1800,2200,2600,2400,2300],cfo:[3800,4400,6200,6500,6900],shares:925,price:115,netDebt:33000,equity:68000,eps:[2.7,3.0,3.5,3.7,3.9],roe:.05},
 {...base,name:'LOSS GROWTH CO',ticker:'LOSS',sector:'Software',sic:'7372',revenue:[800,1200,1800,2600,3600],ebit:[-500,-400,-250,-80,120],netIncome:[-520,-430,-280,-110,60],da:[60,80,110,140,180],capex:[120,160,220,300,380],cfo:[-300,-180,-60,120,320],shares:400,price:28,netDebt:-900,equity:2400,eps:[-1.3,-1.08,-0.7,-0.28,0.15],roe:.025},
 {...base,name:'RELIANCE INDUSTRIES',ticker:'RELIANCE',sector:'Energy',market:'IN',currency:'INR',unit:'crore',revenue:[700000,880000,960000,1010000,1075675],ebit:[70000,82000,98000,108000,121261],netIncome:[53000,67000,74000,78000,80775],da:[32000,38000,46000,52000,57688],capex:[90000,110000,125000,130000,122916],cfo:[110000,130000,145000,155000,165000],shares:1353,price:1225,netDebt:120000,equity:950000,eps:[39,49,55,58,59.69],roe:.09}];
function report(audience,company=COMPANIES[0],opts={}){
 const rec=recommend(company.sector,company.sic);
 const w=Math.floor(100/rec.ids.length);
 const sel=rec.ids.map((id,i)=>({id,on:true,weight:i===0?100-w*(rec.ids.length-1):w}));
 const assump=deriveAssumptions(company,5),vals={};
 for(const k in assump)vals[k]=assump[k].value;
 const prepared=prepareReport({company,assumptions:assump,values:vals,selected:sel,horizon:5,audience,manualKeys:[],...opts});
 assert.equal(prepared.qc.ok,true,company.ticker+' '+audience+': '+JSON.stringify(prepared.qc.failures));
 return{prepared,sel,html:buildReportHtml({company,prepared,selected:sel,horizon:5,audience,date:'22/12/2026'})};
}
const headings=h=>[...h.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map(m=>m[1].replace(/<[^>]+>/g,''));
const words=h=>h.replace(/<[^>]+>/g,' ').split(/\s+/).filter(Boolean).length;

test('sell-side follows spec structure, rating bands and compliance',()=>{
 const{html,prepared}=report('sell');
 for(const required of['For external clients','Key estimates and thesis in brief','1. Investment thesis','2. Company overview',
  '3. Industry and competition','4. Financial analysis','5. Forecasts','6. Valuation','7. Risks to our rating',
  '8. ESG and governance','Appendix: statements','Rating definitions','Analyst certification and conflicts',
  'Buy: expected 12-month total return above 15%','Sell: expected 12-month total return below 0%',
  'Automatically generated draft','Not personal investment advice','Consensus: Not available','Price chart against index: Not available'])
  assert.ok(html.includes(required),required);
 assert.match(html,new RegExp('Rating<b>'+prepared.rating.replace(/[()]/g,'\\$&')+'</b>'));
 assert.ok((html.match(/report-section/g)||[]).length>=8,'page-broken sections for 12-25 page print');
 for(const banned of['Decision: Long','Decision: Short','Decision: Pass','of NAV','kill criteria','Pre-mortem','variant perception'])
  assert.ok(!html.toLowerCase().includes(banned.toLowerCase()),banned);
 assert.ok(!html.includes('\u2014'));assert.ok(!/front page/i.test(html),'no literal Front page heading');
});

test('buy-side is decision-first Long/Short/Pass memo, no rating or decision box',()=>{
 const{html,prepared}=report('buy');
 for(const required of['Internal use only, not for external distribution','No published rating','Decision:',
  'conviction','Indicative size','1. Thesis: what must be true','2. Variant perception',
  '3. Market-implied expectations: reverse DCF','4. Business in brief','5. Key drivers','6. Scenarios',
  '7. Catalysts','8. Pre-mortem and bear case','9. Position and portfolio fit','10. Kill criteria and monitoring',
  'Consensus: Not available','Probability-weighted value','Automatically generated draft'])
  assert.ok(html.includes(required),required);
 assert.ok(['Long','Short','Pass'].includes(prepared.decision.call));
 assert.ok(!html.includes('decision-box')&&!/Decision box/.test(html),'plain decision header, no box');
 for(const banned of['Rating<b>','12-month target','For external clients','Rating definitions','Analyst certification'])
  assert.ok(!html.includes(banned),banned);
 assert.ok(words(html)<words(report('sell').html),'buy memo shorter than sell report');
 assert.ok(!html.includes('\u2014'));
});

test('decision rules section 6 and editable probabilities',()=>{
 const mk=(bear,base,bull,probs)=>buyDecision({valuation:{target:base,pv:base,sanity:false},
  bear:{target:bear,pv:bear},bull:{target:bull,pv:bull},price:100,horizon:1,probabilities:probs,sellRating:'Hold'});
 assert.equal(mk(70,130,190).call,'Long'); // weighted 130, +30%, U/D 3
 assert.equal(mk(70,115,160).call,'Pass'); // sample-like: return/hurdle or U/D fails
 assert.equal(mk(40,70,90).call,'Short');
 const sc=scenarioAnalysis({valuation:{target:120,pv:120},bear:{target:70,pv:70},bull:{target:150,pv:150},
  price:100,horizon:1,probabilities:{bear:25,base:50,bull:25}});
 assert.equal(sc.weightedValue,115);assert.equal(sc.probabilitiesValid,true);
 assert.equal(scenarioAnalysis({valuation:{target:120},bear:{target:70},bull:{target:150},price:100,
  probabilities:{bear:20,base:50,bull:20}}).probabilitiesValid,false);
 const assump=deriveAssumptions(COMPANIES[0],5),vals={};for(const k in assump)vals[k]=assump[k].value;
 const bad=prepareReport({company:COMPANIES[0],assumptions:assump,values:vals,
  selected:[{id:'dcf-fcff',on:true,weight:100}],horizon:5,audience:'buy',manualKeys:[],
  scenarioProbabilities:{bear:20,base:50,bull:20}});
 assert.equal(bad.qc.ok,false,'probabilities not totalling 100% must block');
});

test('five company types: sell/buy differ, shared facts match, PPT and PDF',()=>{
 for(const company of COMPANIES){
  const sell=report('sell',company),buy=report('buy',company);
  assert.equal(sell.prepared.valuation.pv,buy.prepared.valuation.pv,company.ticker+' shared valuation');
  assert.equal(sell.prepared.scenarios.weightedValue,buy.prepared.scenarios.weightedValue);
  const shared=headings(sell.html).filter(h=>headings(buy.html).includes(h));
  assert.deepEqual(shared,[],company.ticker+' shared headings '+shared);
  for(const [audience,r] of [['sell',sell],['buy',buy]]){
   const doc=buildPrintDocument(r.html,company.ticker+' '+audience);
   assert.ok(doc.includes(audience==='sell'?'Rating definitions':'Kill criteria'));
   assert.ok(!doc.includes('Search and select company'));
   const ppt=buildReportPptx({company,audience,horizon:5,rating:r.prepared.rating,selected:r.sel,
    vals:r.prepared.values,assumptions:r.prepared.assumptions,valuation:r.prepared.valuation,
    bear:r.prepared.bear,bull:r.prepared.bull,decision:r.prepared.decision,scenarios:r.prepared.scenarios,
    horizonProfile:r.prepared.horizonProfile,reconciliation:r.prepared.reconciliation});
   assert.equal(ppt.slideCount,10);assert.equal(ppt.bytes[0],0x50);
  }
 }
});

test('every report table is wrapped and classified so none overflow',()=>{
 for(const audience of['sell','buy']){
  const{html}=report(audience);
  const tables=html.match(/<table[^>]*>/g)||[];
  assert.ok(tables.length>=5,audience+' tables '+tables.length);
  for(const t of tables)assert.match(t,/class="(text-table|num-table)/,audience+' unclassified '+t);
  assert.equal((html.match(/<div class="table-wrap"><table/g)||[]).length,tables.length,audience+' unwrapped table');
  assert.equal((html.match(/<\/table><\/div>/g)||[]).length,tables.length,audience+' unclosed wrap');
  assert.ok(html.includes('<table class="text-table"><colgroup>')||html.includes('text-table mixed-table'),audience+' text column widths');
  const doc=buildPrintDocument(html,'overflow');
  for(const css of['.table-wrap{max-width:100%;overflow:visible','table-layout:fixed','overflow-wrap:break-word','.num-table{table-layout:auto;min-width:0}','tr{page-break-inside:avoid}'])
   assert.ok(doc.includes(css),'print css '+css);
 }
 const sell=report('sell').html;
 assert.ok(sell.includes('<th>Argument</th><th>Claim</th><th>Evidence in fact pack</th><th>Financial impact</th>'));
 assert.match(sell,/text-table"><colgroup><col style="width:16%"><col style="width:30%"><col style="width:30%"><col style="width:24%">/);
});

test('multiples-only ASML: sensitivity and scenarios are not flat',()=>{
 // Live fault 29 Dec 2026: ASML.AS with only EV/EBITDA + P/E applied
 // gave a sensitivity table of one repeated value and identical
 // bear/base/bull, because trailing multiples ignored growth/margin.
 const asml={...base,name:'ASML Holding N.V.',ticker:'ASML.AS',market:'EU',
  country:'NL',exchange:'Amsterdam',currency:'EUR',sector:'Semiconductor Equipment',
  revenue:[18611,21173,27559,28263,32700],ebit:[7044,7321,9512,9700,11500],
  netIncome:[6135,6396,8115,7600,9600],da:[863,876,1048,1100,1200],
  capex:[901,1282,2156,1800,2000],cfo:[11593,9435,6536,11000,13000],
  shares:394,price:1298,netDebt:-2000,debt:4600,cash:6600,equity:20000,
  eps:[14.95,16.07,20.59,19.30,24.40],roe:.48,riskFreeRate:.028,
  equityRiskPremium:.055,taxRate:.258,
  annualReport:{basis:'consolidated ESEF',url:'https://filings.xbrl.org/x'}};
 const sel=[{id:'ev-ebitda',on:true,weight:50},{id:'pe',on:true,weight:50}];
 for(const horizon of[1,5,10])for(const audience of['sell','buy']){
  const assump=deriveAssumptions(asml,horizon),vals={};
  for(const k in assump)vals[k]=assump[k].value;
  const prepared=prepareReport({company:asml,assumptions:assump,values:vals,
   selected:sel,horizon,audience,manualKeys:[]});
  assert.ok(prepared.bear.target<prepared.valuation.target,
   `h${horizon} ${audience} bear ${prepared.bear.target} < base ${prepared.valuation.target}`);
  assert.ok(prepared.valuation.target<prepared.bull.target,
   `h${horizon} ${audience} base < bull ${prepared.bull.target}`);
  const html=buildReportHtml({company:asml,prepared,selected:sel,horizon,
   audience,date:'29/12/2026'});
  if(audience==='sell'){
   const sens=html.split('<h3>Sensitivity</h3>')[1].split('</table>')[0];
   const cells=[...sens.matchAll(/<td>€([\d,]+\.\d\d)<\/td>/g)].map(m=>m[1]);
   assert.equal(cells.length,25,'5x5 sensitivity cells');
   assert.ok(new Set(cells).size>=20,
    `h${horizon} sensitivity not flat, unique cells ${new Set(cells).size}: ${cells.join(' ')}`);
   assert.match(html,/multiples are scaled for the forecast/i);
  }else{
   assert.match(html,/multiples scaled for forecast earnings/i);
  }
  // PPT sensitivity slide uses the same scaled values, not flat.
  const ppt=buildReportPptx({company:asml,audience,horizon,
   rating:prepared.rating,selected:sel,vals:prepared.values,
   assumptions:prepared.assumptions,valuation:prepared.valuation,
   bear:prepared.bear,bull:prepared.bull,decision:prepared.decision,
   scenarios:prepared.scenarios,horizonProfile:prepared.horizonProfile,
   reconciliation:prepared.reconciliation});
  const pptText=Buffer.from(ppt.bytes).toString('utf8');
  const moneyCells=[...pptText.matchAll(/€([\d,]+\.\d\d)/g)].map(m=>m[1]);
  assert.ok(new Set(moneyCells).size>=10,
   `h${horizon} ${audience} ppt values vary, unique ${new Set(moneyCells).size}`);
 }
});
