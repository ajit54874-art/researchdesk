import test from 'node:test';import assert from 'node:assert';
import{deriveAssumptions,prepareReport}from'../public/model.js';
import{buildReportPptx,PPTX_SLIDE_TITLES,crc32}from'../public/pptx.js';

const AMZN={name:'AMAZON COM INC',ticker:'AMZN',sector:'Retail-Catalog & Mail-Order Houses',sic:'5961',
 priceSource:'Yahoo Finance delayed quote',years:[2021,2022,2023,2024,2025],
 revenue:[469822,514000,575000,638000,716924],ebit:[24879,12248,36852,68593,80300],
 netIncome:[33364,-2722,30425,59248,77000],da:[34000,42000,48000,54000,60000],
 capex:[61000,63000,48000,83000,110000],shares:10600,price:264.38,netDebt:-20000,
 equity:280000,eps:[3.2,-0.27,2.9,5.53,7.17],roe:.27,
 filings:[{form:'10-K',filed:'2026-02-01',url:'https://www.sec.gov/example'}]};

function pptData(audience){
 const assump=deriveAssumptions(AMZN,5),vals={};
 for(const k in assump)vals[k]=assump[k].value;
 const selected=[{id:'dcf-fcff',on:true,weight:34},{id:'ev-ebitda',on:true,weight:33},{id:'pe',on:true,weight:33}];
 const p=prepareReport({company:AMZN,assumptions:assump,values:vals,selected,horizon:5,audience,manualKeys:[]});
 assert.equal(p.qc.ok,true,JSON.stringify(p.qc.failures));
 return{company:AMZN,audience,horizon:5,rating:p.rating,selected,vals:p.values,
  assumptions:p.assumptions,valuation:p.valuation,bear:p.bear,bull:p.bull,
  horizonProfile:p.horizonProfile,reconciliation:p.reconciliation,decision:p.decision,scenarios:p.scenarios,date:'21/12/2026'};
}
function unzipNames(bytes){
 // Stored ZIP: walk local headers, verify CRCs, return name to text map.
 const dec=new TextDecoder(),files=new Map();let pos=0;
 const u16=o=>bytes[o]|(bytes[o+1]<<8),u32=o=>(bytes[o]|(bytes[o+1]<<8)|(bytes[o+2]<<16)|(bytes[o+3]<<24))>>>0;
 while(pos+4<=bytes.length&&bytes[pos]===0x50&&bytes[pos+1]===0x4B&&bytes[pos+2]===3&&bytes[pos+3]===4){
  const crc=u32(pos+14),size=u32(pos+18),nameLen=u16(pos+26),extraLen=u16(pos+28);
  const name=dec.decode(bytes.slice(pos+30,pos+30+nameLen));
  const data=bytes.slice(pos+30+nameLen+extraLen,pos+30+nameLen+extraLen+size);
  assert.equal(crc32(data),crc,name+' CRC');
  files.set(name,dec.decode(data));
  pos+=30+nameLen+extraLen+size;
 }
 return files;
}
for(const audience of['sell','buy']){
 test(`PPTX ${audience}: fixed 10-slide template, valid zip package`,()=>{
  const{bytes,filename,slideCount,titles}=buildReportPptx(pptData(audience));
  assert.equal(slideCount,10);
  assert.deepEqual(titles,PPTX_SLIDE_TITLES[audience]);
  assert.match(filename,new RegExp(`ResearchDesk-AMZN-${audience}-side-5year\\.pptx`));
  assert.equal(bytes[0],0x50);assert.equal(bytes[1],0x4B);
  const files=unzipNames(bytes);
  for(const part of['[Content_Types].xml','_rels/.rels','ppt/presentation.xml',
   'ppt/slideMasters/slideMaster1.xml','ppt/slideLayouts/slideLayout1.xml','ppt/theme/theme1.xml',
   'docProps/core.xml','docProps/app.xml','ppt/tableStyles.xml'])assert.ok(files.has(part),part);
  const slideParts=[...files.keys()].filter(n=>/^ppt\/slides\/slide\d+\.xml$/.test(n));
  assert.equal(slideParts.length,10);
  const all=[...files.values()].join('\n');
  // PowerPoint strictness regressions (LibreOffice tolerated all of these):
  assert.ok(!all.includes('spcAft="'),'spcAft must be an element, not an attribute');
  assert.match(all,/<a:spcAft><a:spcPts val="\d+"\/><\/a:spcAft>/);
  assert.match(files.get('ppt/slides/slide4.xml'),/<p:graphicFrame>[\s\S]*?<p:xfrm><a:off /,'table transform must be p:xfrm');
  const frame=files.get('ppt/slides/slide4.xml').match(/<p:graphicFrame>[\s\S]*?<\/p:graphicFrame>/)[0];
  assert.ok(!frame.includes('<a:xfrm>'),'no a:xfrm in graphicFrame');
  assert.match(all,/<a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>\{5C22544A-7EE6-4342-B048-85BDC9FD1C3A\}<\/a:tableStyleId><\/a:tblPr>/);
  assert.match(all,/<a:tcPr[^>]*><a:lnB>/,'tcPr borders must come before fill');
  assert.ok(!/<a:tcPr[^>]*><a:solidFill>/.test(all),'no fill before lnB in tcPr');
  assert.ok(!all.includes('\u2014'),'no em dash in PPTX');assert.ok(!/front page/i.test(all),'no literal Front page in PPTX');
  // PowerPoint corruption regression (AAPL buy-side, 22 Dec 2026): the buy
  // deck stamped algn="c" on every slide. DrawingML alignment enumeration is
  // l/ctr/r/just/justLow/dist/thaiDist; PowerPoint blanks slides with an
  // invalid enum, LibreOffice tolerates it. Guard every enum/number emitted.
  assert.ok(!all.includes('algn="c"'),'algn must be ctr, never c');
  for(const m of all.matchAll(/algn="([^"]+)"/g))
   assert.ok(['l','ctr','r','just','justLow','dist','thaiDist'].includes(m[1]),'invalid algn '+m[1]);
  for(const m of all.matchAll(/anchor="([^"]+)"/g))
   assert.ok(['t','ctr','b','dist','just'].includes(m[1]),'invalid anchor '+m[1]);
  for(const m of all.matchAll(/<a:ext cx="(-?\d+)" cy="(-?\d+)"/g))
   assert.ok(+m[1]>=0&&+m[2]>=0,'negative shape extent');
  assert.ok(!/<a:t>\s*<\/a:t>/.test(all),'no empty text runs');
  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(all),'no XML-invalid characters');
  assert.match(files.get('ppt/presentation.xml'),/<p:sldSz cx="12192000" cy="6858000" type="screen16x9"\/>/);
  assert.match(files.get('ppt/slides/slide1.xml'),/AMAZON COM INC \(AMZN\)/);
  assert.match(files.get('ppt/slides/slide4.xml'),audience==='buy'?/Scenario values/:/Football field/);
  assert.match(files.get('ppt/slides/slide5.xml'),/WACC/);
  assert.match(files.get('ppt/slides/slide6.xml'),/Free cash flow to firm/);
  assert.match(files.get('ppt/slides/slide7.xml'),/EBIT margin/);
  assert.match(files.get('ppt/slides/slide9.xml'),audience==='buy'?/ASSUMPTIONS WE OWN/:/Assumptions and company factors/);
  assert.match(files.get('ppt/slides/slide10.xml'),/SEC EDGAR/);
  if(audience==='buy'){
   assert.match(files.get('ppt/slides/slide1.xml'),/Decision: (Long|Short|Pass)/);
   assert.match(files.get('ppt/slides/slide1.xml'),/No published rating/);
   assert.ok(!files.get('ppt/slides/slide1.xml').includes('target price'),'buy cover has no target price');
   assert.match(files.get('ppt/slides/slide1.xml'),/INTERNAL ONLY/);
   assert.match(files.get('ppt/slides/slide2.xml'),/DECISION: LONG, SHORT OR PASS/);
   assert.match(files.get('ppt/slides/slide2.xml'),/F7F2E7/,'buy deck warm paper background');
   assert.match(files.get('ppt/slides/slide2.xml'),/1C1917/,'buy deck charcoal');
   assert.match(files.get('ppt/slides/slide2.xml'),/typeface="Arial"/);
   assert.ok(!files.get('ppt/slides/slide2.xml').includes('Georgia'),'buy deck no sell serif');
   assert.match(files.get('ppt/slides/slide3.xml'),/VARIANT VIEW AND REVERSE DCF/);
   assert.match(files.get('ppt/slides/slide4.xml'),/SCENARIOS, PROBABILITIES AND ASYMMETRY/);
   assert.match(files.get('ppt/slides/slide8.xml'),/PRE-MORTEM, SIZING AND KILL CRITERIA/);
   assert.match(files.get('ppt/slides/slide8.xml'),/of NAV/);
   assert.match(files.get('ppt/slides/slide10.xml'),/APPENDIX: INTERNAL SOURCES AND CONTROLS/);
   assert.ok(!all.includes('Rating definitions'),'buy deck has no rating definitions');
  }else{
   assert.match(files.get('ppt/slides/slide1.xml'),/12-month target price/);
   assert.match(files.get('ppt/slides/slide1.xml'),/SELL-SIDE RESEARCH/);
   assert.match(files.get('ppt/slides/slide2.xml'),/Rating, target and key estimates/);
   assert.match(files.get('ppt/slides/slide2.xml'),/FOR EXTERNAL CLIENTS/);
   assert.match(files.get('ppt/slides/slide2.xml'),/0B1F3A/,'sell deck navy');
   assert.match(files.get('ppt/slides/slide2.xml'),/typeface="Georgia"/,'sell deck serif display');
   assert.ok(!all.includes('INTERNAL ONLY'),'sell deck no internal stamp');
   assert.match(files.get('ppt/slides/slide4.xml'),/Valuation and target price/);
   assert.match(files.get('ppt/slides/slide8.xml'),/Catalysts, risks and rating review/);
   assert.match(files.get('ppt/slides/slide10.xml'),/Analyst certification/);
   assert.ok(!all.includes('of NAV'),'sell deck has no position sizing');
   assert.ok(!all.includes('Internal stance'),'sell deck has no buy decision');
  }
 });
}
test('PPTX template is identical structure for another company',()=>{
 const other={...AMZN,name:'MICROSOFT CORP',ticker:'MSFT',price:510};
 const data=pptData('sell');data.company=other;
 const a=buildReportPptx(pptData('sell')),b=buildReportPptx(data);
 assert.equal(a.slideCount,b.slideCount);
 assert.deepEqual(a.titles,b.titles);
 assert.deepEqual([...unzipNames(a.bytes).keys()],[...unzipNames(b.bytes).keys()]);
});
test('sell and buy PPT templates are visually and structurally distinct',()=>{
 assert.notDeepEqual(PPTX_SLIDE_TITLES.sell,PPTX_SLIDE_TITLES.buy);
 const sell=[...unzipNames(buildReportPptx(pptData('sell')).bytes).values()].join('\n');
 const buy=[...unzipNames(buildReportPptx(pptData('buy')).bytes).values()].join('\n');
 assert.match(sell,/Georgia/);assert.match(buy,/F7F2E7/);assert.match(buy,/INTERNAL ONLY/);
 assert.ok(!sell.includes('F7F2E7'));assert.ok(!buy.includes('Georgia'));
});
