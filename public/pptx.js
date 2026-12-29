// Fixed-template PPTX export. No external library or CDN: a .pptx is a ZIP
// of XML parts, generated here in the browser (stored, uncompressed entries).
// Two templates, one engine. Sell-side: polished external deck, navy/teal,
// serif display headings, rounded rating cards. Buy-side: blunt internal
// decision memo deck, charcoal/amber on warm paper, sharp blocks, uppercase
// headings, INTERNAL stamp. Structure, titles and visual language differ.
import{valueCompany,scenarioValues,fmt,pct,formatAssumption,buySideStance,buyDecision,MODELS,ASSUMPTION_SLIDERS}from'./model.js';

export const PPTX_SLIDE_TITLES={
 sell:['Cover','Rating, target and key estimates','Investment thesis','Valuation and target price','Sensitivity','Forecasts','Ratios','Catalysts, risks and rating review','Assumptions and company factors','Appendix: sources and disclosures'],
 buy:['Decision cover','Decision: Long, Short or Pass','Variant view and reverse DCF','Scenarios, probabilities and asymmetry','Sensitivity: what breaks it','Internal estimates','Drivers and ratios','Pre-mortem, sizing and kill criteria','Assumptions we own','Appendix: internal sources and controls']};

const NAVY='0B1F3A',NAVY2='16365E',TEAL='0B6E4F',LIGHT='E8EDF4',LIGHT2='F2F5F9',GREY='52627A',WHITE='FFFFFF',AMBER='B7791F',RED='A63D40';
const EMU=914400,W=13.333,H=7.5;
const CHARCOAL='1C1917',PAPER='F7F2E7',AMBER2='D97706',INK='292524',MUTED='78716C',CREAM='EFE7D6';
const THEMES={
 sell:{bg:WHITE,ink:NAVY,accent:TEAL,header:NAVY,sub:'BCD0EA',card:LIGHT2,cardLine:'D9E0EA',font:'Calibri',display:'Georgia',round:true,stamp:'FOR EXTERNAL CLIENTS'},
 buy:{bg:PAPER,ink:INK,accent:AMBER2,header:CHARCOAL,sub:'F5D6A0',card:CREAM,cardLine:'D6C7A8',font:'Arial',display:'Arial',round:false,stamp:'INTERNAL ONLY'}};
let _theme=THEMES.sell;
// Strip characters XML 1.0 / DrawingML text cannot carry: control chars,
// noncharacters, and literal tab/newline inside a:t (PowerPoint repairs or
// blanks slides containing them, LibreOffice tolerates them).
const clean=s=>String(s??'').replaceAll('\u2014',', ').replaceAll('\u2013','-')
 .replace(/[\u0000-\u001F\u007F\uFFFE\uFFFF]/g,' ');
const esc=s=>clean(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
let _sym='$';const money=v=>v==null||!isFinite(v)?'n/a':_sym+fmt(v);
const unitOf=c=>c.unit==='crore'?'INR crore':(c.currency||'USD')+' m';
const num=(v,d=0)=>v==null||!isFinite(v)?'n/a':fmt(v,d);
const modelName=id=>MODELS.find(m=>m.id===id)?.name||id;

// ---------- ZIP (stored entries, CRC32) ----------
const CRC_TABLE=(()=>{const t=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
export function crc32(bytes){let c=0xFFFFFFFF;for(const b of bytes)c=CRC_TABLE[(c^b)&0xFF]^(c>>>8);return(c^0xFFFFFFFF)>>>0;}
export function zipStore(files){
 const enc=new TextEncoder(),chunks=[],central=[];let offset=0;
 const u16=v=>[v&255,(v>>8)&255],u32=v=>[v&255,(v>>8)&255,(v>>16)&255,(v>>>24)&255];
 for(const f of files){
  const name=enc.encode(f.name),data=typeof f.data==='string'?enc.encode(f.data):f.data,crc=crc32(data);
  const local=new Uint8Array([0x50,0x4B,3,4,...u16(20),...u16(0x0800),...u16(0),...u16(0),...u16(0x21),
   ...u32(crc),...u32(data.length),...u32(data.length),...u16(name.length),...u16(0)]);
  chunks.push(local,name,data);
  central.push(new Uint8Array([0x50,0x4B,1,2,...u16(20),...u16(20),...u16(0x0800),...u16(0),...u16(0),...u16(0x21),
   ...u32(crc),...u32(data.length),...u32(data.length),...u16(name.length),...u16(0),...u16(0),...u16(0),...u16(0),
   ...u32(0),...u32(offset)]),name);
  offset+=local.length+name.length+data.length;
 }
 const centralSize=central.reduce((a,c)=>a+c.length,0);
 const end=new Uint8Array([0x50,0x4B,5,6,...u16(0),...u16(0),...u16(files.length),...u16(files.length),
  ...u32(centralSize),...u32(offset),...u16(0)]);
 const all=[...chunks,...central,end],out=new Uint8Array(all.reduce((a,c)=>a+c.length,0));
 let pos=0;for(const c of all){out.set(c,pos);pos+=c.length;}
 return out;
}

// ---------- Drawing primitives ----------
let shapeId=1;
// OOXML is strict about enumerations and positive extents: an invalid value
// (for example algn="c" instead of "ctr") makes PowerPoint declare the file
// corrupted and blank the affected slides, while LibreOffice opens it fine.
// Normalise every enum/number that reaches the XML.
const emu=v=>Number.isFinite(v)?Math.round(v*EMU):0;
const emuPos=v=>Math.max(1,emu(v));
const xfrmP=(x,y,w,h)=>`<p:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emuPos(w)}" cy="${emuPos(h)}"/></p:xfrm>`;
const xfrm=(x,y,w,h)=>`<a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emuPos(w)}" cy="${emuPos(h)}"/></a:xfrm>`;
const ALIGNS={l:'l',left:'l',ctr:'ctr',c:'ctr',center:'ctr',centre:'ctr',r:'r',right:'r',just:'just',justLow:'justLow',dist:'dist',thaiDist:'thaiDist'};
const ANCHORS={t:'t',top:'t',ctr:'ctr',c:'ctr',center:'ctr',middle:'ctr',b:'b',bottom:'b',dist:'dist',just:'just'};
const safeColor=c=>/^[0-9A-Fa-f]{6}$/.test(c||'')?String(c).toUpperCase():_theme.ink;
const safeFont=f=>clean(f||_theme.font).replace(/["<>]/g,'')||_theme.font;
const safeSize=s=>Math.max(100,Math.round((Number.isFinite(s)?s:14)*100));
function run(text,{size=14,bold=false,color=null,italic=false,font=null}={}){
 return`<a:r><a:rPr lang="en-GB" sz="${safeSize(size)}"${bold?' b="1"':''}${italic?' i="1"':''}><a:solidFill><a:srgbClr val="${safeColor(color)}"/></a:solidFill><a:latin typeface="${esc(safeFont(font))}"/></a:rPr><a:t>${esc(text)}</a:t></a:r>`;
}
function para(text,opt={}){
 const{size=14,bold=false,color=null,spaceAfter=6,bullet=false,italic=false,line=110,font=null}=opt;
 const align=ALIGNS[opt.align]||'l';
 const bulletXml=bullet?`<a:buClr><a:srgbClr val="${_theme.accent}"/></a:buClr><a:buFont typeface="${_theme.font}"/><a:buChar char="${_theme===THEMES.buy?'\u25AA':'\u2022'}"/>`:'<a:buNone/>';
 const parts=(Array.isArray(text)?text:[{text,size,bold,color:color||_theme.ink,italic,font}])
  .filter(p=>clean(p.text??'')!=='');
 const lnSpc=Math.round((Number.isFinite(line)?line:110)*1000);
 const spcAft=Math.max(0,Math.round((Number.isFinite(spaceAfter)?spaceAfter:0)*100));
 const body=parts.length?parts.map(p=>run(p.text,{size:p.size??size,bold:p.bold??bold,color:p.color??color??_theme.ink,italic:p.italic??italic,font:p.font??font})).join('')
  :`<a:endParaRPr lang="en-GB" sz="${safeSize(size)}"/>`;
 return`<a:p><a:pPr algn="${align}" marL="${bullet?228600:0}" indent="${bullet?-228600:0}"><a:lnSpc><a:spcPct val="${lnSpc}"/></a:lnSpc><a:spcAft><a:spcPts val="${spcAft}"/></a:spcAft>${bulletXml}</a:pPr>${body}</a:p>`;
}
function textBox(x,y,w,h,paras,{anchor='t',fill=null,lineColor=null}={}){
 const id=shapeId++;
 const fillXml=fill?`<a:solidFill><a:srgbClr val="${safeColor(fill)}"/></a:solidFill>`:'<a:noFill/>';
 const lineXml=lineColor?`<a:ln><a:solidFill><a:srgbClr val="${safeColor(lineColor)}"/></a:solidFill></a:ln>`:'<a:ln><a:noFill/></a:ln>';
 return`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(x,y,w,h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fillXml}${lineXml}</p:spPr><p:txBody><a:bodyPr wrap="square" anchor="${ANCHORS[anchor]||'t'}"><a:normAutofit fontScale="90000" lnSpcReduction="10000"/></a:bodyPr><a:lstStyle/>${paras.join('')}</p:txBody></p:sp>`;
}
function rect(x,y,w,h,fill,{round=false,lineColor=null}={}){
 const id=shapeId++;
 return`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(x,y,w,h)}<a:prstGeom prst="${round?'roundRect':'rect'}">${round?'<a:avLst><a:gd name="adj" fmla="val 7000"/></a:avLst>':'<a:avLst/>'}</a:prstGeom><a:solidFill><a:srgbClr val="${safeColor(fill)}"/></a:solidFill>${lineColor?`<a:ln><a:solidFill><a:srgbClr val="${safeColor(lineColor)}"/></a:solidFill></a:ln>`:'<a:ln><a:noFill/></a:ln>'}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-GB"/></a:p></p:txBody></p:sp>`;
}
function table(x,y,w,rows,colWidths,{headerFill=null,fontSize=11.5,rowH=0.34,aligns=null}={}){headerFill=headerFill||_theme.header;
 const id=shapeId++,total=colWidths.reduce((a,b)=>a+b,0);
 const cols=colWidths.map(c=>`<a:gridCol w="${emuPos(w*(Number.isFinite(c)?c:1)/(total||1))}"/>`).join('');
 const trs=rows.map((row,ri)=>{
  const cells=row.map((cell,ci)=>{
   const isHeader=ri===0,fill=isHeader?headerFill:(ri%2?_theme.card:_theme.bg);
   const align=aligns?.[ci]||(ci===0?'l':'r');
   return`<a:tc><a:txBody><a:bodyPr wrap="square" anchor="ctr"><a:normAutofit fontScale="85000"/></a:bodyPr><a:lstStyle/>${para(String(cell??'n/a'),{size:fontSize,bold:isHeader||ci===0,color:isHeader?WHITE:_theme.ink,align,spaceAfter:0})}</a:txBody><a:tcPr marL="91440" marR="91440" marT="27432" marB="27432" anchor="ctr"><a:lnB><a:solidFill><a:srgbClr val="D9E0EA"/></a:solidFill></a:lnB><a:solidFill><a:srgbClr val="${safeColor(fill)}"/></a:solidFill></a:tcPr></a:tc>`;
  }).join('');
  return`<a:tr h="${emuPos(rowH)}">${cells}</a:tr>`;
 }).join('');
 return`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrmP(x,y,w,rowH*rows.length)}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid>${cols}</a:tblGrid>${trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}
function headerFooter(title,page,company,audience){
 const buy=audience==='buy';
 if(buy)return[
  rect(0,0,0.28,H,CHARCOAL),rect(0.28,0,W-0.28,0.14,AMBER2),
  textBox(0.62,0.34,9.2,0.62,[para(title.toUpperCase(),{size:23,bold:true,color:CHARCOAL,spaceAfter:0})]),
  rect(10.55,0.3,2.25,0.5,RED),
  textBox(10.65,0.4,2.05,0.32,[para('INTERNAL ONLY',{size:12,bold:true,color:WHITE,align:'ctr',spaceAfter:0})]),
  rect(0.62,1.02,12.15,0.035,CHARCOAL),
  textBox(0.62,7.08,10.2,0.3,[para(`${company.name} (${company.ticker}) | BUY-SIDE DECISION MEMO | NO PUBLISHED RATING | DRAFT`,{size:9,bold:true,color:MUTED,spaceAfter:0})]),
  textBox(11.9,7.08,0.9,0.3,[para(String(page).padStart(2,'0'),{size:11,bold:true,color:AMBER2,align:'r',spaceAfter:0})])];
 return[
  rect(0,0,W,0.92,NAVY),
  textBox(0.55,0.16,8.8,0.55,[para(title,{size:24,bold:true,color:WHITE,spaceAfter:0,font:'Georgia'})],{anchor:'ctr'}),
  textBox(9.55,0.2,3.25,0.45,[para('ResearchDesk',{size:15,bold:true,color:WHITE,align:'r',spaceAfter:0,font:'Georgia'}),
   para('FOR EXTERNAL CLIENTS',{size:8,bold:true,color:'BCD0EA',align:'r',spaceAfter:0})],{anchor:'ctr'}),
  rect(0,0.92,W,0.045,TEAL),
  textBox(0.55,7.08,9.5,0.3,[para(`${company.name} (${company.ticker}) | Sell-side equity research | DRAFT until analyst sign-off`,{size:9,color:GREY,spaceAfter:0})]),
  textBox(11.9,7.08,0.9,0.3,[para(String(page),{size:10,bold:true,color:GREY,align:'r',spaceAfter:0})])];
}
function kpiCards(cards,y=1.35){
 const w=2.92,gap=0.18;let out=[];
 cards.forEach((c,i)=>{
  const x=0.55+i*(w+gap);
  out.push(rect(x,y,w,1.25,_theme.card,{round:_theme.round,lineColor:_theme.cardLine}));
  out.push(rect(x,y,w,0.07,i===1?_theme.accent:_theme.header));
  out.push(textBox(x+0.18,y+0.16,w-0.36,0.32,[para(_theme===THEMES.buy?c.label.toUpperCase():c.label,{size:10.5,bold:true,color:_theme===THEMES.buy?MUTED:GREY,spaceAfter:0})]));
  out.push(textBox(x+0.18,y+0.46,w-0.36,0.5,[para(c.value,{size:21,bold:true,color:_theme.ink,spaceAfter:0,font:_theme.display})]));
  if(c.sub)out.push(textBox(x+0.18,y+0.94,w-0.36,0.28,[para(c.sub,{size:9.5,color:GREY,spaceAfter:0})]));
 });
 return out.join('');
}
const bullets=(items,size=15)=>items.map(t=>para(t,{size,bullet:true,spaceAfter:9,line:112}));

// ---------- Slide content ----------
function sensitivityRows(d){
 const {company,vals,selected,horizon}=d;
 const marginSteps=[-0.02,-0.01,0,0.01,0.02],growthSteps=[-0.02,-0.01,0,0.01,0.02];
 const rows=[['EBIT margin \\ Growth',...growthSteps.map(g=>pct(vals.growth+g))]];
 for(const dm of marginSteps){
  rows.push([pct(vals.ebitMargin+dm),...growthSteps.map(dg=>{
   try{return money(valueCompany(company,scenarioValues(vals,dg,dm,horizon),selected,horizon).target);}
   catch(e){return'n/a';}
  })]);
 }
 return rows;
}
function ratioRows(d){
 const c=d.company,v=d.valuation,rows=v.rows;
 const epsAt=i=>c.shares?rows[i].netIncome/c.shares:null;
 const peAt=i=>epsAt(i)>0?c.price/epsAt(i):null;
 return[
  ['Ratio',`Latest actual (${c.years?.at(-1)||'year n/a'})`,'+1E','+3E','+5E'],
  ['Revenue growth',pct(c.revenue.at(-1)/c.revenue.at(-2)-1),pct(rows[0].revenue/c.revenue.at(-1)-1),pct(rows[2].revenue/rows[1].revenue-1),pct(rows[4].revenue/rows[3].revenue-1)],
  ['EBIT margin',pct(c.ebit.at(-1)/c.revenue.at(-1)),pct(rows[0].ebit/rows[0].revenue),pct(rows[2].ebit/rows[2].revenue),pct(rows[4].ebit/rows[4].revenue)],
  ['Net margin',pct(c.netIncome.at(-1)/c.revenue.at(-1)),pct(rows[0].netIncome/rows[0].revenue),pct(rows[2].netIncome/rows[2].revenue),pct(rows[4].netIncome/rows[4].revenue)],
  ['EPS, '+(c.currency||'USD'),num(c.eps?.at(-1),2),num(epsAt(0),2),num(epsAt(2),2),num(epsAt(4),2)],
  ['P/E at current price',c.eps?.at(-1)>0?num(c.price/c.eps.at(-1),1)+'x':c.eps?.at(-1)<0?'neg. EPS':'n/a',peAt(0)?num(peAt(0),1)+'x':'n/a',peAt(2)?num(peAt(2),1)+'x':'n/a',peAt(4)?num(peAt(4),1)+'x':'n/a'],
  ['FCF yield',c.cfo?.at(-1)!=null&&c.capex?.at(-1)!=null&&c.shares&&c.price?pct((c.cfo.at(-1)-c.capex.at(-1))/c.shares/c.price):'n/a',...[0,2,4].map(i=>c.shares&&c.price?pct(rows[i].fcfe/c.shares/c.price):'n/a')],
  ['ROE',pct(c.roe),'','',''],
  ['Net debt, '+unitOf(c),num(c.netDebt),'','','']];
}
function buildSlides(d){
 _theme=d.audience==='buy'?THEMES.buy:THEMES.sell;
 _sym=({INR:'₹',USD:'$',GBP:'£',EUR:'€',CHF:'CHF ',SEK:'kr ',DKK:'kr ',NOK:'kr ',PLN:'zł ',CZK:'Kč ',HUF:'Ft '})[d.company.currency]||((d.company.currency||'USD')+' ');
 const c=d.company,v=d.valuation,bear=d.bear,bull=d.bull,vals=d.vals,h=d.horizon,buy=d.audience==='buy';
 const date=d.date||new Date().toLocaleDateString('en-GB');
 const latestYear=c.years?.at(-1)||'latest year';const stance=buySideStance(v,bear,c.price);const dec=d.decision||buyDecision({valuation:v,bear,bull,price:c.price,horizon:h,sellRating:d.rating});const sc=dec.scenarios;const downside=(isFinite(bear.pv)?bear.pv:bear.target)/c.price-1,upside=bull.target/c.price-1;
 const ebitMargin=c.ebit.at(-1)/c.revenue.at(-1);
 const slides=[];
 // 1 Cover
 slides.push([
  rect(0,0,W,H,buy?CHARCOAL:NAVY),rect(0,5.92,W,0.08,buy?AMBER2:TEAL),...(buy?[rect(0,0,0.28,H,AMBER2),rect(9.9,0.42,2.75,0.55,RED),textBox(10.0,0.55,2.55,0.32,[para('INTERNAL ONLY',{size:13,bold:true,color:WHITE,align:'ctr',spaceAfter:0})])]:[]),
  textBox(0.7,0.55,7.5,0.5,[para(buy?'RESEARCHDESK // INVESTMENT COMMITTEE':'ResearchDesk',{size:buy?14:20,bold:true,color:WHITE,spaceAfter:0,font:_theme.display})]),
  textBox(9.4,0.62,3.2,0.4,[para(buy?'':'SELL-SIDE RESEARCH',{size:12,bold:true,color:_theme.sub,align:'r',spaceAfter:0})]),
  textBox(0.7,1.55,11.9,1.25,[para(buy?`${c.name} (${c.ticker})`.toUpperCase():`${c.name} (${c.ticker})`,{size:buy?34:40,bold:true,color:WHITE,spaceAfter:4,font:_theme.display}),
   para(c.sector||'',{size:15,color:_theme.sub,spaceAfter:0})]),
  textBox(0.7,3.05,11.9,0.55,[para(buy?`Decision: ${dec.call} | ${dec.conviction} conviction | Indicative size ${pct(dec.indicativeSizeNav)} of NAV. No published rating.`:`${d.rating} | 12-month target price ${money(v.target12)}`,{size:22,bold:true,color:WHITE,spaceAfter:0})]),
  ...(buy?[['Call',dec.call],['Price / entry',money(c.price)],['Probability-weighted value',money(sc.weightedValue)],['Expected return a year',pct(sc.annualisedExpected)]]:[['Rating',d.rating],['Price',money(c.price)],['12-month target price',money(v.target12)],[`${h}-year target`,money(v.target)]]).map((k,i)=>{
   const x=0.7+i*3.02;
   return rect(x,4.05,2.82,1.28,buy?INK:NAVY2,{round:_theme.round,lineColor:buy?AMBER2:null})+
    textBox(x+0.2,4.22,2.45,0.32,[para(buy?k[0].toUpperCase():k[0],{size:10.5,bold:true,color:_theme.sub,spaceAfter:0})])+
    textBox(x+0.2,4.56,2.45,0.62,[para(k[1],{size:k[1].length>18?15:20,bold:true,color:WHITE,spaceAfter:0})]);
  }),
  textBox(0.7,6.25,11.9,0.75,[para(`DRAFT until analyst sign-off | ${date} | Financials: ${c.market==='IN'?(c.annualReport?'INR crore, company annual report (BSE filing)':'INR crore, vendor annual summary'):c.market==='EU'?(c.annualReport?(c.currency||'EUR')+' m, ESEF annual report (IFRS)':(c.currency||'EUR')+' m, vendor summary, ESEF loading'):'SEC EDGAR XBRL (10-K)'} | Price: ${c.priceSource||'n/a'}`,{size:11,color:_theme.sub,spaceAfter:2}),
   para('Automatically generated draft. Not personal investment advice. Forecasts are model estimates, not company guidance or consensus.',{size:10,color:_theme.sub,spaceAfter:0})])].join(''));
 // 2 Key points
 const keyPoints=[
  `Revenue ${num(c.revenue.at(-1))} ${unitOf(c)} in ${latestYear}, EBIT margin ${pct(ebitMargin)}, ROE ${pct(c.roe)}.`,
  `Model value ${money(v.pv)} a share today rolls to a ${h}-year target of ${money(v.target)} against a price of ${money(c.price)}.`,
  `Bear ${money(bear.target)} (${pct(sc.probabilities.bear)}), base ${money(v.target)} (${pct(sc.probabilities.base)}), bull ${money(bull.target)} (${pct(sc.probabilities.bull)}). Probability-weighted ${money(sc.weightedValue)}.`,
  `Valuation uses ${d.selected.map(s=>`${modelName(s.id)} ${s.weight}%`).join(', ')}.`,
  buy?`Variant perception: consensus Not available. Reverse DCF implied growth is ${pct(v.impliedGrowth)} against our assumed ${pct(vals.growth)}.`
     :`Rating is set on 12-month total return only. Longer horizons show total and annualised return.`,
  v.sanity?'Sanity check: model value is more than 40% from price. Rating withheld until the analyst reconciles the gap in writing.'
          :`Assumed growth ${pct(vals.growth)}, EBIT margin ${pct(vals.ebitMargin)}, WACC ${pct(vals.wacc)}, all company-specific and evidence based.`];
 slides.push([...headerFooter(buy?'Decision: Long, Short or Pass':'Rating, target and key estimates',2,c,d.audience),
  kpiCards([{label:'Price',value:money(c.price)},{label:`${h}-year target`,value:money(v.target),sub:`${pct(v.totalReturn)} total`},
   {label:'Bear / Bull',value:`${money(bear.target)} / ${money(bull.target)}`},{label:buy?'Call':'Rating',value:buy?dec.call:d.rating}],1.25),
  textBox(0.65,2.95,12.05,3.15,bullets(keyPoints,16)),
  rect(0.65,6.18,12.05,0.62,buy?CHARCOAL:NAVY,{round:_theme.round}),
  textBox(0.9,6.32,11.55,0.38,[para(buy?`Decision: ${dec.call}. ${dec.reason}`:'Bottom line for clients: Buy above 15% 12-month return, Sell below 0%, otherwise Hold. Every assumption is traceable to filing evidence.',{size:12.5,bold:true,color:WHITE,spaceAfter:0})],{anchor:'ctr'})].join(''));
 // 3 Thesis
 slides.push([...headerFooter(buy?'Variant view and reverse DCF':'Investment thesis',3,c,d.audience),
  textBox(0.65,1.35,7.55,5.35,[
   para(buy?`The price implies growth of ${pct(v.impliedGrowth)}. Our internal view assumes growth of ${pct(vals.growth)}, EBIT margin of ${pct(vals.ebitMargin)} and WACC of ${pct(vals.wacc)}. The position only works if our side of that gap is right, and we own the downside if it is not.`:`The gap between price and value is explained by assumed growth of ${pct(vals.growth)}, EBIT margin of ${pct(vals.ebitMargin)} and WACC of ${pct(vals.wacc)}, compared with growth of ${pct(v.impliedGrowth)} implied by the current price. For clients, estimate delivery against that implied path is what moves the rating.`,{size:16,spaceAfter:14,line:118}),
   ...bullets([
    'Growth fades toward terminal growth over the horizon. Margin mean-reverts, capex moves toward depreciation, multiples normalise.',
    'Assumptions are derived from this company only: revenue acceleration, margin and capex trends, FCF conversion, leverage, ROE, size and SIC.',
    buy?'The position only works if our variant view on growth or margin is right. Break triggers are on slide 8.'
       :'Catalysts: next filing, guidance change, margin delivery against the assumption range, capex intensity, capital return.'],15)]),
  rect(8.55,1.35,4.2,5.3,_theme.card,{round:_theme.round,lineColor:_theme.cardLine}),
  textBox(8.85,1.6,3.65,4.9,[
   para(buy?'Evidence we need':'What must go right',{size:16,bold:true,spaceAfter:10}),
   ...bullets([`Revenue growth near ${pct(vals.growth)} near term`,`EBIT margin near ${pct(vals.ebitMargin)}`,`Capex intensity falling toward depreciation`,`No filing restatement or leverage shock`],13.5),
   para(buy?'Kill criteria':'What would change our mind',{size:16,bold:true,spaceAfter:10}),
   ...bullets(['Growth or margin outside the historical range for two filings','Net debt rising while free cash flow falls'],13.5)])].join(''));
 // 4 Valuation football field
 const modelRows=[['Model','Value a share','Weight'],
  ...d.selected.map(s=>[modelName(s.id),money(v.vals[s.id]),s.weight+'%']),
  ['Blended model value today',money(v.pv),'100%'],
  [`${h}-year target`,money(v.target),''],
  ['Current price',money(c.price),'']];
 const barItems=[['Bear',bear.target,RED],['Base target',v.target,buy?AMBER2:TEAL],['Bull',bull.target,buy?CHARCOAL:NAVY],['Price',c.price,AMBER]];
 const maxBar=Math.max(...barItems.map(b=>b[1]||0),1);
 const bars=barItems.map((b,i)=>{
  const y=4.35+i*0.58,w=Math.max(0.25,7.4*(b[1]||0)/maxBar);
  return textBox(0.65,y,1.65,0.4,[para(b[0],{size:12,bold:true,spaceAfter:0})],{anchor:'ctr'})+
   rect(2.35,y+0.04,w,0.34,b[2],{round:_theme.round})+
   textBox(2.45+w,y,1.5,0.4,[para(money(b[1]),{size:12,bold:true,spaceAfter:0})],{anchor:'ctr'});
 }).join('');
 slides.push([...headerFooter(buy?'Scenarios, probabilities and asymmetry':'Valuation and target price',4,c,d.audience),
  table(0.65,1.3,7.1,modelRows,[3.4,1.9,1.1],{fontSize:12,rowH:0.38}),
  rect(8.15,1.3,4.55,2.65,_theme.card,{round:_theme.round,lineColor:_theme.cardLine}),
  textBox(8.45,1.52,4.0,2.25,[
   para('How to read this',{size:15,bold:true,spaceAfter:8}),
   ...bullets(buy?[`Downside to bear ${pct(downside)}, upside to bull ${pct(upside)}.`,
    `Probabilities bear ${pct(sc.probabilities.bear)}, base ${pct(sc.probabilities.base)}, bull ${pct(sc.probabilities.bull)}, editable and total 100%. Upside/downside ${isFinite(sc.upsideDownside)?fmt(sc.upsideDownside,1)+' to 1':'not meaningful'}.`,
    'Size from the bear-case loss the portfolio can tolerate, slide 8.']
   :[`Terminal value is ${pct(v.tvShare)} of enterprise value.`,
    'Rating uses 12-month bands: Buy above 15%, Hold 0% to 15%, Sell below 0%.',
    'Multiples start from this stock own current multiple with a quality haircut, labelled in assumptions.'],12)]),
  textBox(0.65,3.95,8,0.4,[para(buy?'Scenario values, horizon':'Football field, target horizon',{size:15,bold:true,spaceAfter:0})]),
  bars].join(''));
 // 5 Sensitivity
 slides.push([...headerFooter(buy?'Sensitivity: what breaks it':'Sensitivity',5,c,d.audience),
  textBox(0.65,1.28,12.05,0.75,[para(`${h}-year target sensitivity to EBIT margin (rows) and revenue growth (columns). Centre cell is the base case at margin ${pct(vals.ebitMargin)} and growth ${pct(vals.growth)}, WACC held at ${pct(vals.wacc)}.`,{size:13.5,color:GREY,spaceAfter:0})]),
  table(1.55,2.25,10.25,sensitivityRows(d),[1.7,1.7,1.7,1.7,1.7,1.7],{fontSize:14,rowH:0.58,aligns:['l','r','r','r','r','r']}),
  textBox(0.65,6.05,12.05,0.75,[para(buy?'Sensitivity is mechanical and is not a probability range. Use it to test whether sizing survives the bear case, not to justify a larger position.':'Sensitivity is mechanical. It does not change the rating, which is set on 12-month total return, and it is not a probability range. Bear and bull cases are on slide 4.',{size:12,color:GREY,spaceAfter:0})])].join(''));
 // 6 Forecasts
 const fc=v.rows.slice(0,5);
 const forecastRows=[[unitOf(c)+' unless per share',...fc.map(r=>`+${r.year}E`)],
  ['Revenue',...fc.map(r=>num(r.revenue))],
  ['EBIT',...fc.map(r=>num(r.ebit))],
  ['Net income',...fc.map(r=>num(r.netIncome))],
  ['Free cash flow to firm',...fc.map(r=>num(r.fcff))],
  ['Free cash flow to equity',...fc.map(r=>num(r.fcfe))],
  ['EPS, '+(c.currency||'USD'),...fc.map(r=>c.shares?num(r.netIncome/c.shares,2):'n/a')]];
 const histRows=[[`Historical,${unitOf(c)}`,...(c.years||[]).map(String)],
  ['Revenue',...c.revenue.map(x=>num(x))],
  ['EBIT',...c.ebit.map(x=>num(x))],
  ['Net income',...c.netIncome.map(x=>num(x))]];
 slides.push([...headerFooter(buy?'Internal estimates':'Forecasts',6,c,d.audience),
  textBox(0.65,1.22,12,0.4,[para('Forecast, model estimates from the assumptions on slide 9', {size:14,bold:true,spaceAfter:0})]),
  table(0.65,1.68,12.05,forecastRows,[3.1,1.8,1.8,1.8,1.8,1.8],{fontSize:12.5,rowH:0.42}),
  textBox(0.65,4.85,12,0.4,[para('Historical financials, '+(c.market==='IN'?(c.annualReport?'INR crore, annual report':'INR crore vendor summary'):c.market==='EU'?(c.annualReport?(c.currency||'EUR')+' m, ESEF annual report':(c.currency||'EUR')+' m vendor summary'):'SEC EDGAR XBRL'),{size:14,bold:true,spaceAfter:0})]),
  table(0.65,5.3,12.05,histRows,[3.1,...(c.years||[]).map(()=>1.8)],{fontSize:11.5,rowH:0.36})].join(''));
 // 7 Ratios
 slides.push([...headerFooter(buy?'Drivers and ratios':'Ratios',7,c,d.audience),
  table(0.85,1.45,11.65,ratioRows(d),[3.4,2.05,2.05,2.05,2.05],{fontSize:13,rowH:0.5}),
  textBox(0.85,6.15,11.65,0.7,[para('Ratios use the current price where shown. Forecast ratios move with the assumption sliders in ResearchDesk and must be regenerated after any analyst change.',{size:12,color:GREY,spaceAfter:0})])].join(''));
 // 8 Risks / buy-side decision
 if(buy){
  slides.push([...headerFooter('Pre-mortem, sizing and kill criteria',8,c,d.audience),
   kpiCards([{label:'Downside to bear value',value:pct(downside)},{label:'Upside to bull',value:pct(bull.target/c.price-1)},
    {label:'Expected return',value:pct(v.totalReturn),sub:`${pct(v.annualised)} a year`},{label:'Call',value:dec.call}],1.25),
   textBox(0.65,2.95,5.9,3.8,[para('Sizing and decision',{size:16,bold:true,spaceAfter:10}),
    ...bullets([`Maximum position equals NAV risk budget divided by bear downside ${pct(Math.abs(downside))}: a 0.5% NAV risk budget caps the position near ${downside<0?pct(0.005/Math.abs(downside)):'n/a'} of NAV before liquidity and concentration checks.`,
     'Add only on filing evidence above break triggers, or price near bear value with fundamentals intact.',
     'Trim near bull value without estimate upgrades. Internal only, no rating published.'],14.5)]),
   textBox(6.85,2.95,5.85,3.8,[para('Kill criteria and risks we own',{size:16,bold:true,spaceAfter:10}),
    ...bullets(['Revenue growth or EBIT margin outside the historical range for two filings: exit or trim.',
     'Capex staying above depreciation while FCF conversion falls.',
     'Higher discount rates, leverage shock, or filing restatement.'],14.5)])].join(''));
 }else{
  slides.push([...headerFooter('Catalysts, risks and rating review',8,c,d.audience),
   textBox(0.65,1.4,5.9,5.2,[para('Catalysts and what to watch',{size:16,bold:true,spaceAfter:10}),
    ...bullets(['Next filing and any guidance change.','Margin delivery against the assumption range on slide 9.',
     'Capex intensity and free cash flow conversion.','Capital return, buybacks and leverage.'],15)]),
   textBox(6.85,1.4,5.85,5.2,[para('Risks to rating and target price',{size:16,bold:true,spaceAfter:10}),
    ...bullets(['Upside risk: delivery above estimates could move the 12-month return into the next rating band.','Downside risk: growth below the assumed path or margin compression.','Capex staying above depreciation.',
     'Higher discount rates than the WACC on slide 9.','Filing restatements or segment disclosure changes.',
     'Break trigger: growth or margin outside the historical range, or net debt rising while FCF falls.'],15)])].join(''));
 }
 // 9 Assumptions and factors
 const assumptionRows=[['Assumption','Value used','Confidence','Key company factor']];
 for(const [k,a] of Object.entries(d.assumptions||{})){
  const f=(a.factors||[])[0];
  assumptionRows.push([ASSUMPTION_SLIDERS[k]?.label||k,formatAssumption(k,vals[k]),a.confidence||'n/a',f?`${f.factor}: ${f.observation}`:'See report appendix']);
 }
 slides.push([...headerFooter(buy?'Assumptions we own':'Assumptions and company factors',9,c,d.audience),
  textBox(0.65,1.2,12.05,0.65,[para(`${d.horizonProfile?.label||h+' year'} basis: ${d.horizonProfile?.basis||''} Full factor table for every assumption is in the written report.`,{size:11.5,color:GREY,spaceAfter:0})]),
  table(0.65,1.95,12.05,assumptionRows.slice(0,15),[2.1,1.55,1.55,6.85],{fontSize:10.5,rowH:0.315,aligns:['l','r','l','l']})].join(''));
 // 10 Appendix
 const filings=(c.filings||[]).slice(0,3).map(f=>`${f.form} filed ${f.filed}: ${f.url}`);
 slides.push([...headerFooter(buy?'Appendix: internal sources and controls':'Appendix: sources and disclosures',10,c,d.audience),
  textBox(0.65,1.4,7.6,5.3,[
   para('Sources and method',{size:16,bold:true,spaceAfter:10}),
   ...bullets([c.market==='IN'?(c.annualReport?'Financials in INR crore from the company published annual report filed on BSE ('+c.annualReport.basis+' statements). Vendor summary is only the fallback for fields the annual report parse could not read.':'Financials in INR crore from vendor annual summary for the NSE/BSE listing, not exchange XBRL. Verify standalone or consolidated basis against the BSE/NSE results filing before sign-off.'):c.market==='EU'?(c.annualReport?'Financials from the company ESEF annual report (IFRS Inline XBRL) at filings.xbrl.org. Vendor summary fills only untagged fields; price and shares are vendor-labelled.':'Financials from vendor annual summary. ESEF discovery is attempted in the background, but some issuers, notably many German listings, are absent from the filings.xbrl.org index or do not parse, so vendor figures may remain. Verify against the company annual report before sign-off.'):'Financials from SEC EDGAR XBRL filings, the US annual report (10-K) in machine-readable form. Tap any figure in ResearchDesk for its XBRL tag, form, filed date, accession and filing link.',
    `Price source: ${c.priceSource||'n/a'}.`,
    'Arithmetic is deterministic code. AI does not calculate figures.',
    'Consensus: Not available. No licensed consensus feed is connected, so no consensus gap is shown.',
    'Automatically generated draft. Not personal investment advice. Legal review required before publishing recommendations.',
    ...(c.dataQuality?.derived?.length?['Derived figures (from reported filing components): '+[...new Map(c.dataQuality.derived.map(d=>[d.field+'|'+d.formula,d])).values()].map(d=>`${d.field} = ${d.formula}`).join('; ')+'.']:[]),
    ...(c.dataQuality?.predecessor?[c.dataQuality.predecessor.note]:[]),...(c.dataQuality?.basisChange?[c.dataQuality.basisChange.note]:[]),...(c.dataQuality?.note?[c.dataQuality.note]:[]),
    ...(c.dataQuality?.freshness?.note?[c.dataQuality.freshness.note]:[]),
    ...(c.dataQuality?.missing?.length?['Not reported or calculable from source data: '+c.dataQuality.missing.join(', ')+'.']:[]),
    ...(d.reconciliation?.adjustments?.length?[`Agent assumptions were reconciled inside evidence ranges before generation (${d.reconciliation.adjustments.length} adjustment(s), detailed in the written report).`]
      :['Agent assumptions passed the sanity check without adjustment, or analyst-set values were used exactly as entered.'])],13.5)]),
  rect(8.55,1.4,4.15,5.25,_theme.card,{round:_theme.round,lineColor:_theme.cardLine}),
  textBox(8.82,1.62,3.65,4.9,[
   para('Disclosures',{size:15,bold:true,spaceAfter:9}),
   ...bullets(buy?['DRAFT until named analyst sign-off.','Internal buy-side memo. No published rating, not for external distribution.','Analyst must record personal holdings and conflicts before the committee relies on this.','Not investment advice.']
    :['DRAFT until named analyst sign-off.','Analyst certification and conflicts disclosure must be completed by the firm before distribution.','Rating distribution must be inserted by the firm, it is not generated here.','For external clients. Not investment advice to any individual reader.'],12),
   para('Filings',{size:13,bold:true,spaceAfter:6}),
   ...filings.map(f=>para(f,{size:8.5,color:GREY,spaceAfter:5}))])].join(''));
 return slides;
}

// ---------- PPTX package ----------
const XML_HEAD='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS='xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
function slideXml(shapes,bg=WHITE){
 return XML_HEAD+`<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}
const relsXml=items=>XML_HEAD+`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map((r,i)=>`<Relationship Id="rId${i+1}" Type="${r.type}" Target="${r.target}"/>`).join('')}</Relationships>`;
const REL={
 officeDoc:'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
 slide:'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide',
 slideLayout:'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout',
 slideMaster:'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster',
 theme:'http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme',
 coreProps:'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
 extProps:'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties',
 tableStyles:'http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles'};
function themeXml(audience){const t=audience==='buy'?THEMES.buy:THEMES.sell;
 const fills=['<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>','<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"/></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="50000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>','<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'];
 return XML_HEAD+`<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="ResearchDesk"><a:themeElements>
 <a:clrScheme name="ResearchDesk"><a:dk1><a:srgbClr val="${t.ink}"/></a:dk1><a:lt1><a:srgbClr val="${t.bg}"/></a:lt1><a:dk2><a:srgbClr val="${t.header}"/></a:dk2><a:lt2><a:srgbClr val="${t.card}"/></a:lt2><a:accent1><a:srgbClr val="${t.accent}"/></a:accent1><a:accent2><a:srgbClr val="${NAVY2}"/></a:accent2><a:accent3><a:srgbClr val="${GREY}"/></a:accent3><a:accent4><a:srgbClr val="${AMBER}"/></a:accent4><a:accent5><a:srgbClr val="${RED}"/></a:accent5><a:accent6><a:srgbClr val="${TEAL}"/></a:accent6><a:hlink><a:srgbClr val="0B4F8A"/></a:hlink><a:folHlink><a:srgbClr val="${GREY}"/></a:folHlink></a:clrScheme>
 <a:fontScheme name="ResearchDesk"><a:majorFont><a:latin typeface="${t.display}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${t.font}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>
 <a:fmtScheme name="ResearchDesk"><a:fillStyleLst>${fills.join('')}</a:fillStyleLst>
 <a:lnStyleLst>${[6350,12700,19050].map(w=>`<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>`).join('')}</a:lnStyleLst>
 <a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst>
 <a:bgFillStyleLst>${fills.join('')}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}
function masterXml(){
 return XML_HEAD+`<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${WHITE}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
 <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
 <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
 <p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="2800" b="1"><a:solidFill><a:srgbClr val="${NAVY}"/></a:solidFill><a:latin typeface="Calibri"/></a:defRPr></a:lvl1pPr></p:titleStyle>
 <p:bodyStyle><a:lvl1pPr><a:defRPr sz="1600"><a:solidFill><a:srgbClr val="${NAVY}"/></a:solidFill><a:latin typeface="Calibri"/></a:defRPr></a:lvl1pPr></p:bodyStyle>
 <p:otherStyle><a:lvl1pPr><a:defRPr sz="1400"><a:solidFill><a:srgbClr val="${NAVY}"/></a:solidFill><a:latin typeface="Calibri"/></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
}
function layoutXml(){
 return XML_HEAD+`<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
}
export function buildReportPptx(data){
 shapeId=2;
 const slides=buildSlides(data),n=slides.length;
 const contentTypes=XML_HEAD+`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="xml" ContentType="application/xml"/>
 <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
 <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
 <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
 <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
 <Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>
 ${slides.map((_,i)=>`<Override PartName="/ppt/slides/slide${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}
 <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
 <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
 const presentation=XML_HEAD+`<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
 <p:sldIdLst>${slides.map((_,i)=>`<p:sldId id="${256+i}" r:id="rId${i+2}"/>`).join('')}</p:sldIdLst>
 <p:sldSz cx="12192000" cy="6858000" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
 const title=`${data.company.name} (${data.company.ticker}) ${data.audience==='buy'?'Buy-side memo':'Sell-side research'} ${data.horizon} year`;
 const core=XML_HEAD+`<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>ResearchDesk</dc:creator><cp:lastModifiedBy>ResearchDesk</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created></cp:coreProperties>`;
 const appProps=XML_HEAD+`<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>ResearchDesk</Application><Slides>${n}</Slides></Properties>`;
 const files=[
  {name:'[Content_Types].xml',data:contentTypes},
  {name:'_rels/.rels',data:relsXml([{type:REL.officeDoc,target:'ppt/presentation.xml'},{type:REL.coreProps,target:'docProps/core.xml'},{type:REL.extProps,target:'docProps/app.xml'}])},
  {name:'docProps/core.xml',data:core},
  {name:'docProps/app.xml',data:appProps},
  {name:'ppt/presentation.xml',data:presentation},
  {name:'ppt/_rels/presentation.xml.rels',data:relsXml([{type:REL.slideMaster,target:'slideMasters/slideMaster1.xml'},
   ...slides.map((_,i)=>({type:REL.slide,target:`slides/slide${i+1}.xml`})),{type:REL.theme,target:'theme/theme1.xml'},{type:REL.tableStyles,target:'tableStyles.xml'}])},
  {name:'ppt/slideMasters/slideMaster1.xml',data:masterXml()},
  {name:'ppt/slideMasters/_rels/slideMaster1.xml.rels',data:relsXml([{type:REL.slideLayout,target:'../slideLayouts/slideLayout1.xml'},{type:REL.theme,target:'../theme/theme1.xml'}])},
  {name:'ppt/slideLayouts/slideLayout1.xml',data:layoutXml()},
  {name:'ppt/slideLayouts/_rels/slideLayout1.xml.rels',data:relsXml([{type:REL.slideMaster,target:'../slideMasters/slideMaster1.xml'}])},
  {name:'ppt/theme/theme1.xml',data:themeXml(data.audience)},
  {name:'ppt/tableStyles.xml',data:XML_HEAD+'<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>'},
  ...slides.flatMap((s,i)=>[
   {name:`ppt/slides/slide${i+1}.xml`,data:slideXml(s,i===0?(data.audience==='buy'?CHARCOAL:NAVY):(data.audience==='buy'?PAPER:WHITE))},
   {name:`ppt/slides/_rels/slide${i+1}.xml.rels`,data:relsXml([{type:REL.slideLayout,target:'../slideLayouts/slideLayout1.xml'}])}])];
 const safe=String(data.company.ticker||'company').replace(/\./g,'-').replace(/[^A-Za-z0-9_-]/g,'');
 return{bytes:zipStore(files),filename:`ResearchDesk-${safe}-${data.audience==='buy'?'buy-side':'sell-side'}-${data.horizon}year.pptx`,
  slideCount:n,titles:PPTX_SLIDE_TITLES[data.audience==='buy'?'buy':'sell']};
}
export function downloadReportPptx(data){
 const{bytes,filename}=buildReportPptx(data);
 const blob=new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
 const url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),4000);
 return filename;
}
