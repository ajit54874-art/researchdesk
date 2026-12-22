import test from 'node:test';import assert from 'node:assert';
import{deriveAssumptions,prepareReport,buySideStance}from'../public/model.js';
import{buildReportHtml}from'../public/report.js';
import{buildPrintDocument}from'../public/print.js';

const MSFT={name:'MICROSOFT CORP',ticker:'MSFT',sector:'Software',priceSource:'Yahoo Finance delayed quote',
 years:[2021,2022,2023,2024,2025],periodEnds:[],revenue:[168088,198270,211915,245122,281724],
 ebit:[69916,83383,88523,109433,128528],netIncome:[61271,72361,72361,88136,101832],
 da:[10700,12000,13500,15000,18000],capex:[20622,28107,28107,44477,64551],
 cfo:[76740,89035,87582,118548,136162],shares:7430,price:510,netDebt:-30000,
 equity:238268,eps:[8.05,9.65,9.68,11.86,13.64],roe:.43,
 filings:[{form:'10-K',filed:'2025-07-30',url:'https://www.sec.gov/example'}]};
const SEL=[{id:'dcf-fcff',on:true,weight:34},{id:'ev-ebitda',on:true,weight:33},{id:'pe',on:true,weight:33}];
function report(audience,company=MSFT){
 const assump=deriveAssumptions(company,5),vals={};
 for(const k in assump)vals[k]=assump[k].value;
 const prepared=prepareReport({company,assumptions:assump,values:vals,selected:SEL,horizon:5,audience,manualKeys:[]});
 assert.equal(prepared.qc.ok,true,audience+': '+JSON.stringify(prepared.qc.failures));
 return{prepared,html:buildReportHtml({company,prepared,selected:SEL,horizon:5,audience,date:'22/12/2026'})};
}
const headings=h=>[...h.matchAll(/<h2>(.*?)<\/h2>/g)].map(m=>m[1]);

test('sell-side report is an external client document',()=>{
 const{html,prepared}=report('sell');
 for(const required of['For external clients','Recommendation and key points','Investment thesis',
  'Catalysts and calendar','Valuation and target price','12-month target price','Estimates and financial summary',
  'Risks to our rating and target price','Rating definitions','Analyst certification and conflicts',
  'rating distribution','Buy: expected 12-month total return above 15%'])
  assert.ok(html.includes(required),required);
 assert.match(html,new RegExp('Rating<b>'+prepared.rating.replace(/[()]/g,'\\$&')+'</b>'));
 // No internal portfolio language in a client document.
 for(const banned of['Position sizing','investment committee','Internal stance','of NAV','kill criteria','variant view'])
  assert.ok(!html.toLowerCase().includes(banned.toLowerCase()),banned);
 assert.ok(!html.includes('\u2014'),'no em dash');
});

test('buy-side memo is an internal IC document with no published rating',()=>{
 const{html}=report('buy');
 for(const required of['Internal use only, not for external distribution','No published rating',
  'Decision asked of the investment committee','Internal stance','Variant view: what is priced in',
  'Scenarios and asymmetry','Position sizing and portfolio fit','of NAV',
  'Entry, add, trim and exit triggers','Monitoring dashboard and break triggers','Kill criteria',
  'Risks we own','Conclusion for the investment committee','must not be shared outside the firm'])
  assert.ok(html.includes(required),required);
 // No sell-side publishing language.
 for(const banned of['Rating<b>','target price','For external clients','Rating definitions','Analyst certification'])
  assert.ok(!html.includes(banned),banned);
 assert.ok(!html.includes('\u2014'),'no em dash');
});

test('same company, sell and buy documents are materially different',()=>{
 const sell=report('sell').html,buy=report('buy').html;
 const hs=new Set(headings(sell)),hb=new Set(headings(buy));
 assert.ok(hs.size>=6&&hb.size>=9);
 const shared=[...hs].filter(h=>hb.has(h));
 assert.deepEqual(shared,[],'no shared section headings: '+shared.join(','));
 // Shared filing tables are legitimate; framing must still differ in bulk.
 const words=h=>new Set(h.replace(/<[^>]+>/g,' ').toLowerCase().replace(/[^a-z ]/g,' ')
  .split(/\s+/).filter(w=>w.length>3));
 const A=words(sell),B=words(buy),inter=[...A].filter(w=>B.has(w)).length;
 assert.ok(inter/(A.size+B.size-inter)<0.65,'word overlap too high');
 assert.ok(B.size-inter>100,'buy memo needs substantial unique content');
});

test('buy-side stance uses return and downside, never a rating word',()=>{
 const mk=(ann,down)=>buySideStance({annualised:ann,sanity:false},{target:100*(1+down)},100);
 assert.equal(mk(.15,-.2).stance,'Candidate to initiate or add');
 assert.equal(mk(.07,-.35).stance,'Watch, starter size only');
 assert.equal(mk(-.02,-.2).stance,'Avoid, or trim if held');
 assert.equal(mk(.02,-.1).stance,'Watch, no position');
 assert.equal(buySideStance({annualised:.2,sanity:true},{target:50},100).stance,'No decision yet');
 for(const s of[mk(.15,-.2),mk(.07,-.35),mk(-.02,-.2)])
  assert.ok(!/^(Buy|Hold|Sell)$/.test(s.stance));
});

test('print/PDF document carries the audience document only',()=>{
 for(const[audience,marker,banned]of[
  ['sell','Rating definitions','Position sizing'],
  ['buy','Conclusion for the investment committee','Rating definitions']]){
  const doc=buildPrintDocument(report(audience).html,'MSFT '+audience);
  assert.ok(doc.includes(marker),audience+' marker');
  assert.ok(!doc.includes(banned),audience+' banned '+banned);
  for(const chrome of['Search and select company','Valuation models','Generate sell-side'])
   assert.ok(!doc.includes(chrome),chrome);
 }
});
