import test from 'node:test';import assert from 'node:assert';
import{recommend,deriveAssumptions,valueCompany}from'../public/model.js';
test('bank recommendation',()=>{assert.ok(recommend('National Commercial Banks').ids.includes('residual'));});
test('deterministic valuation',()=>{
 const c={revenue:[100,110,121],ebit:[20,22,24],netIncome:[14,15,17],da:[3,3,3],capex:[4,4,4],shares:10,price:30,netDebt:20,equity:80,eps:[1.4,1.5,1.7],roe:.2};
 const a={};for(const k in deriveAssumptions(c))a[k]=deriveAssumptions(c)[k].value;
 const sel=[{id:'dcf-fcff',weight:60},{id:'pe',weight:40}];
 assert.equal(valueCompany(c,a,sel,1).target,valueCompany(c,a,sel,1).target);
 assert.ok(valueCompany(c,a,sel,5).target>valueCompany(c,a,sel,1).target);
});
test('fcfe only respected',()=>{
 const c={revenue:[100,110],ebit:[20,22],netIncome:[14,15],da:[3,3],capex:[4,4],shares:10,price:30,netDebt:20,equity:80,eps:[1.4,1.5]};
 const a={};for(const k in deriveAssumptions(c))a[k]=deriveAssumptions(c)[k].value;
 const v=valueCompany(c,a,[{id:'dcf-fcfe',weight:100}],1);
 assert.deepEqual(v.used,['dcf-fcfe']);
});
test('amazon like fixture plausible and horizon works',()=>{
 const c={revenue:[469822,514000,575000,638000,716924],ebit:[24879,12248,36852,68593,80300],netIncome:[33364,-2722,30425,59248,77000],da:[34000,42000,48000,54000,60000],capex:[61000,63000,48000,83000,110000],shares:10600,price:264.38,netDebt:-20000,equity:280000,eps:[3.2,-0.27,2.9,5.53,7.17],roe:.27};
 const a={};for(const k in deriveAssumptions(c))a[k]=deriveAssumptions(c)[k].value;
 assert.ok(a.peMultiple>25);assert.ok(a.ebitMargin>0.08);
 const sel=[{id:'dcf-fcff',weight:34},{id:'ev-ebitda',weight:33},{id:'pe',weight:33}];
 const v1=valueCompany(c,a,sel,1),v5=valueCompany(c,a,sel,5);
 assert.ok(v1.target>150&&v1.target<300);assert.ok(v5.target>v1.target);assert.equal(v1.sanity,false);
});

import{qcReport,fmt,pct}from'../public/model.js';
function qcFixture(c,horizon=5,audience='sell'){
 const assump=deriveAssumptions(c);const a={};for(const k in assump)a[k]=assump[k].value;
 const sel=[{id:'dcf-fcff',weight:34},{id:'ev-ebitda',weight:33},{id:'pe',weight:33}];
 const v=valueCompany(c,a,sel,horizon);
 const bear=valueCompany(c,{...a,growth:a.growth-0.03,ebitMargin:a.ebitMargin-0.02},sel,horizon);
 const bull=valueCompany(c,{...a,growth:a.growth+0.03,ebitMargin:a.ebitMargin+0.02},sel,horizon);
 const cover={rating:audience==='buy'?'No published rating':(v.rating||'Rating unavailable')+' (model implied)',price:fmt(c.price),target:fmt(v.target),totalReturn:pct(v.totalReturn),annualised:pct(v.annualised)};
 const sections=audience==='sell'?['rating','target','catalysts','estimates','risks','disclosures']:['variant view','downside','sizing','break triggers','estimates','risks','conclusion'];
 return{company:c,assumptions:assump,values:a,selected:sel,horizon,audience,valuation:v,bear,bull,cover,sections};
}
const AMZN={name:'AMAZON COM INC',ticker:'AMZN',priceSource:'Yahoo Finance delayed quote',revenue:[469822,514000,575000,638000,716924],ebit:[24879,12248,36852,68593,80300],netIncome:[33364,-2722,30425,59248,77000],da:[34000,42000,48000,54000,60000],capex:[61000,63000,48000,83000,110000],shares:10600,price:264.38,netDebt:-20000,equity:280000,eps:[3.2,-0.27,2.9,5.53,7.17],roe:.27};
const MSFT={name:'MICROSOFT CORP',ticker:'MSFT',priceSource:'Yahoo Finance delayed quote',revenue:[168088,198270,211915,245122,281724],ebit:[69916,83383,88523,109433,128528],netIncome:[61271,72361,72361,88136,101832],da:[10700,12000,13500,15000,18000],capex:[20622,28107,28107,44477,64551],shares:7430,price:510,netDebt:-30000,equity:238268,eps:[8.05,9.65,9.68,11.86,13.64],roe:.43};
const AAPL={name:'APPLE INC',ticker:'AAPL',priceSource:'Yahoo Finance delayed quote',revenue:[365817,394328,383285,391035,416161],ebit:[108949,119437,114301,123216,133050],netIncome:[94680,99803,96995,93736,112010],da:[11284,11104,11519,11445,11698],capex:[11085,10708,10959,9447,12715],shares:14800,price:270,netDebt:55000,equity:65000,eps:[5.61,6.11,6.13,6.08,7.46],roe:1.5};
test('QC passes AMZN MSFT AAPL at 5 year horizon, sell and buy',()=>{
 for(const c of [AMZN,MSFT,AAPL]){
  const sell=qcReport(qcFixture(c,5,'sell'));
  assert.equal(sell.ok,true,c.ticker+' sell: '+JSON.stringify(sell.failures));
  const buy=qcReport(qcFixture(c,5,'buy'));
  assert.equal(buy.ok,true,c.ticker+' buy: '+JSON.stringify(buy.failures));
 }
});
test('QC horizon: 5 year target differs and mismatch is blocked',()=>{
 const f=qcFixture(AMZN,5,'sell');
 assert.equal(f.valuation.horizon,5);
 assert.ok(f.valuation.target>f.valuation.target12);
 const bad=qcReport({...f,horizon:1});
 assert.equal(bad.ok,false);assert.ok(bad.failures.some(x=>/Horizon mismatch/.test(x.check)));
});
test('QC blocks missing price and null cover',()=>{
 const f=qcFixture(MSFT,1,'sell');
 const bad=qcReport({...f,company:{...MSFT,price:null,priceSource:'n/a'},cover:{...f.cover,price:'n/a',rating:'null (model implied)'}});
 assert.equal(bad.ok,false);
 assert.ok(bad.failures.some(x=>/price is missing/i.test(x.check)));
 assert.ok(bad.failures.some(x=>/Cover field/.test(x.check)));
});
test('QC blocks sanity failure and unlabelled multiple',()=>{
 const f=qcFixture(AAPL,1,'sell');
 const assump=JSON.parse(JSON.stringify(f.assumptions));assump.peMultiple.evidence='Generic starting point.';
 const bad=qcReport({...f,assumptions:assump,valuation:{...f.valuation,sanity:true,pv:f.company.price*0.4}});
 assert.equal(bad.ok,false);
 assert.ok(bad.failures.some(x=>/sanity/i.test(x.check)));
 assert.ok(bad.failures.some(x=>/not labelled|generic/i.test(x.check)));
});
test('QC flags assumption outside historical range',()=>{
 const f=qcFixture(AMZN,5,'sell');
 const values={...f.values,ebitMargin:0.35};
 const v=valueCompany(f.company,values,f.selected,5);
 const bear=valueCompany(f.company,{...values,growth:values.growth-0.03,ebitMargin:values.ebitMargin-0.02},f.selected,5);
 const bull=valueCompany(f.company,{...values,growth:values.growth+0.03,ebitMargin:values.ebitMargin+0.02},f.selected,5);
 const cover={rating:(v.rating||'Hold')+' (model implied)',price:fmt(f.company.price),target:fmt(v.target),totalReturn:pct(v.totalReturn),annualised:pct(v.annualised)};
 const qc=qcReport({...f,values,valuation:v,bear,bull,cover});
 assert.ok(qc.warnings.some(x=>/ebitMargin.*outside its historical range/.test(x.check)),JSON.stringify(qc));
});
test('QC blocks wrong audience sections and rating not on 12m',()=>{
 const buy=qcFixture(MSFT,5,'buy');
 const badBuy=qcReport({...buy,sections:['rating','estimates','risks'],cover:{...buy.cover,rating:'Buy (model implied)'}});
 assert.equal(badBuy.ok,false);
 assert.ok(badBuy.failures.some(x=>/published rating|missing/.test(x.check)));
 const sell=qcFixture(MSFT,5,'sell');
 const wrongRating=sell.valuation.rating==='Buy'?'Sell':'Buy';
 const badSell=qcReport({...sell,valuation:{...sell.valuation,rating:wrongRating},cover:{...sell.cover,rating:wrongRating+' (model implied)'}});
 assert.equal(badSell.ok,false);
 assert.ok(badSell.failures.some(x=>/12-month/.test(x.check)));
});

import{sliderRange,formatAssumption,liveTargetPreview}from'../public/model.js';
test('assumption sliders include current value and format clearly',()=>{
 const growth=sliderRange('growth',0.115);
 assert.ok(growth.min<=0.115&&growth.max>=0.115);
 assert.equal(formatAssumption('growth',0.115),'11.5%');
 const pe=sliderRange('peMultiple',92);
 assert.ok(pe.max>=92);
 assert.equal(formatAssumption('peMultiple',33.24),'33.2x');
});
test('live target preview moves with assumptions and checks weights',()=>{
 const assump=deriveAssumptions(MSFT);const a={};for(const k in assump)a[k]=assump[k].value;
 const sel=[{id:'dcf-fcff',on:true,weight:34},{id:'ev-ebitda',on:true,weight:33},{id:'pe',on:true,weight:33}];
 const base=liveTargetPreview(MSFT,a,sel,5);
 const stronger=liveTargetPreview(MSFT,{...a,growth:a.growth+0.03,ebitMargin:a.ebitMargin+0.02},sel,5);
 assert.equal(base.ok,true,base.message);
 assert.ok(stronger.target>base.target);
 const badWeights=liveTargetPreview(MSFT,a,[{id:'dcf-fcff',on:true,weight:50}],5);
 assert.equal(badWeights.ok,false);
 assert.match(badWeights.message,/Weights total 50%/);
});

import{prepareReport,reconcileAssumptions}from'../public/model.js';
function valuesOf(assump){const a={};for(const k in assump)a[k]=assump[k].value;return a;}
test('daPct missing filing values are not a 0 percent historical range',()=>{
 const missingDa={...AMZN,da:[null,null,0,null,null],capex:[null,63000,null,null,110000]};
 const assump=deriveAssumptions(missingDa);
 assert.equal(assump.daPct.range,null);
 assert.ok(assump.daPct.value>0);
 assert.match(assump.daPct.evidence,/not reported|not presented as a historical/);
 assert.ok(assump.capexPct.range[0]>0);
 assert.ok(assump.capexPct.value>=assump.capexPct.range[0]&&assump.capexPct.value<=assump.capexPct.range[1]);
 const tinyDa={...AMZN,da:[100,120,110,130,140]};
 const tiny=deriveAssumptions(tinyDa);
 assert.ok(tiny.daPct.value>=tiny.daPct.range[0]&&tiny.daPct.value<=tiny.daPct.range[1],
  'selected daPct must stay inside its reported range');
 const prepared=prepareReport({company:missingDa,assumptions:assump,values:valuesOf(assump),
  selected:[{id:'dcf-fcff',weight:34,on:true},{id:'ev-ebitda',weight:33,on:true},{id:'pe',weight:33,on:true}],
  horizon:5,audience:'sell'});
 assert.equal(prepared.qc.ok,true,JSON.stringify(prepared.qc.failures));
 assert.ok(!prepared.qc.warnings.some(x=>/daPct.*0\.0% to 0\.0%/.test(x.check)));
});
test('agent assumptions auto-reconcile sanity failure, no QC block',()=>{
 // DCF-only Amazon-like case with missing depreciation: starting model value
 // is far below price, as in the reported screenshot pattern.
 const company={...AMZN,da:[null,null,null,null,null],netDebt:50000};
 const assump=deriveAssumptions(company);const a=valuesOf(assump);
 const sel=[{id:'dcf-fcff',weight:100,on:true}];
 const starting=valueCompany(company,a,sel,5);
 assert.equal(starting.sanity,true,'fixture must start outside sanity band: '+starting.pv);
 const prepared=prepareReport({company,assumptions:assump,values:a,selected:sel,horizon:5,audience:'sell'});
 assert.equal(prepared.qc.ok,true,JSON.stringify(prepared.qc.failures));
 assert.equal(prepared.valuation.sanity,false);
 assert.ok(prepared.reconciliation.adjustments.length>0);
 assert.ok(Math.abs(prepared.valuation.pv/company.price-1)<=0.4);
 for(const adj of prepared.reconciliation.adjustments){
  assert.ok(adj.range,'adjustment must document its range: '+adj.key);
  assert.ok(adj.to>=adj.range[0]-1e-9&&adj.to<=adj.range[1]+1e-9,
   `${adj.key} reconciled outside range: ${adj.to} not in ${adj.range}`);
 }
});
test('manual assumption change is not auto-reconciled and QC can block',()=>{
 const company={...AMZN,da:[null,null,null,null,null],netDebt:50000};
 const assump=deriveAssumptions(company);const a={...valuesOf(assump),growth:0.01};
 const sel=[{id:'dcf-fcff',weight:100,on:true}];
 const prepared=prepareReport({company,assumptions:assump,values:a,selected:sel,horizon:5,
  audience:'sell',manualKeys:['growth']});
 assert.deepEqual(prepared.reconciliation.adjustments,[]);
 assert.equal(prepared.values.growth,0.01,'manual value must be used exactly as entered');
 assert.equal(prepared.qc.ok,false);
 assert.ok(prepared.qc.failures.some(x=>/sanity/i.test(x.check)));
});
test('auto assumptions for AMZN MSFT AAPL prepare without QC failure',()=>{
 for(const company of [AMZN,MSFT,AAPL]){
  const assump=deriveAssumptions(company);
  const sel=[{id:'dcf-fcff',weight:34,on:true},{id:'ev-ebitda',weight:33,on:true},{id:'pe',weight:33,on:true}];
  for(const audience of ['sell','buy']){
   const prepared=prepareReport({company,assumptions:assump,values:valuesOf(assump),
    selected:sel,horizon:5,audience});
   assert.equal(prepared.qc.ok,true,company.ticker+' '+audience+': '+JSON.stringify(prepared.qc.failures));
   assert.ok(!prepared.qc.warnings.some(x=>/outside its historical range/.test(x.check)),
    company.ticker+' auto assumption should not warn outside range: '+JSON.stringify(prepared.qc.warnings));
  }
 }
});
test('unreconcilable auto model is disclosed draft, not QC failure',()=>{
 const assump=deriveAssumptions(AMZN);
 const prepared=prepareReport({company:AMZN,assumptions:assump,values:valuesOf(assump),
  selected:[{id:'nav',weight:100,on:true}],horizon:5,audience:'sell'});
 assert.equal(prepared.qc.ok,true,JSON.stringify(prepared.qc.failures));
 assert.equal(prepared.rating,'Rating withheld, sanity check');
 assert.ok(prepared.qc.warnings.some(x=>/more than 40%/.test(x.check)));
 const rec=reconcileAssumptions({company:AMZN,assumptions:assump,values:valuesOf(assump),
  selected:[{id:'nav',weight:100}],horizon:5,manualKeys:['growth']});
 assert.equal(rec.applied,false);
});
