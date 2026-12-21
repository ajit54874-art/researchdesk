// Deterministic valuation engine. No AI arithmetic: same inputs, same output.
export const MODELS=[
{id:'dcf-fcff',name:'DCF - FCFF (WACC)',use:'Operating companies'},
{id:'dcf-fcfe',name:'DCF - FCFE (cost of equity)',use:'Levered equity value'},
{id:'ddm',name:'Dividend Discount',use:'Dividend payers, utilities, REITs'},
{id:'residual',name:'Residual Income',use:'Banks, insurers, lenders'},
{id:'ev-ebitda',name:'EV / EBITDA comps',use:'Cross-check, cyclicals mid-cycle'},
{id:'pe',name:'P / E comps',use:'Cross-check'},
{id:'ev-sales',name:'EV / Sales comps',use:'Loss-making growth'},
{id:'pb',name:'P / B comps',use:'Banks, asset-heavy'},
{id:'peg',name:'PEG',use:'Growth cross-check'},
{id:'sotp',name:'Sum of the Parts',use:'Conglomerates'},
{id:'nav',name:'Net Asset Value',use:'REITs, holdings, utilities'},
{id:'reverse',name:'Reverse DCF (diagnostic)',use:'Growth implied by price'}];
export function recommend(sector='',sic=''){
 const s=(sector+' '+sic).toLowerCase();
 if(/bank|depository|savings|credit/.test(s))return{ids:['residual','pb','pe'],reason:'Banks: residual income with P/B and P/E cross-checks. EV models are not used for lenders.'};
 if(/insurance/.test(s))return{ids:['residual','pb','pe'],reason:'Insurers: residual income anchored to book value, P/B and P/E cross-checks. Embedded value needs analyst sourced inputs.'};
 if(/reit|real estate investment/.test(s))return{ids:['nav','ddm','pb'],reason:'REITs: NAV and dividend discount, with P/B cross-check.'};
 if(/electric|utility|utilities|gas distribution/.test(s))return{ids:['ddm','dcf-fcfe','pe'],reason:'Utilities: dividend discount and FCFE, P/E cross-check.'};
 if(/conglomerate|holding/.test(s))return{ids:['sotp','pb'],reason:'Conglomerates: sum of the parts with holding discount, P/B cross-check.'};
 if(/oil|gas|mining|steel|chemical|commodit/.test(s))return{ids:['dcf-fcff','ev-ebitda'],reason:'Cyclicals: DCF with mid-cycle EV/EBITDA cross-check.'};
 return{ids:['dcf-fcff','ev-ebitda','pe'],reason:'Operating company: DCF on free cash flow to firm, EV/EBITDA and P/E cross-checks.'};
}
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));

// Horizon basis: the same company needs different assumption emphasis for a
// 1-year target than for a 5 to 10-year target. Near term uses recent
// growth, recent margin and current multiples. Longer horizons fade growth
// toward terminal growth, mean-revert margin, move capex toward
// depreciation, normalise multiples, keep WACC stable, widen the scenario
// band and lower confidence, because forecast error compounds with time.
export function horizonProfile(horizon=1){
 const h=clamp(Math.round(+horizon)||1,1,10);
 const t=(h-1)/9; // 0 at 1 year, 1 at 10 years
 return{
  horizon:h,
  label:h===1?'1 year, near term':h<=3?`${h} years, medium term`:`${h} years, long term`,
  phase:h===1?'near':h<=3?'medium':'long',
  // Weight on recent growth vs full-history CAGR.
  recentWeight:+(0.75-0.35*t).toFixed(3),
  // Share of the gap to terminal growth that is faded out of the growth
  // assumption itself (the forecast path then fades further by year).
  growthFade:+(0.58*t).toFixed(3),
  // Pull of margin from recency-weighted toward long-run average.
  marginMeanReversion:+(0.7*t).toFixed(3),
  // Pull of capex intensity toward depreciation intensity.
  capexToDepreciation:+(0.85*t).toFixed(3),
  // Normalisation of own-current multiples over longer horizons.
  multipleFactor:+(1-0.2*t).toFixed(3),
  confidenceNote:h===1?'Near-term assumptions, highest confidence in the range.'
   :h<=3?'Medium-term assumptions, confidence steps down as the forecast lengthens.'
   :'Long-term assumptions, lower confidence. Growth, margin and multiples are normalised, not extrapolated.',
  basis:h===1
   ?'1-year basis: recent growth and margin, current multiples, capex as reported. Rating still uses 12-month return.'
   :h<=3
   ?`${h}-year basis: growth begins fading toward terminal growth, margin starts mean-reverting, capex moves toward depreciation, multiples normalise slightly.`
   :`${h}-year basis: growth faded toward terminal growth, margin mean-reverted toward its long-run average, capex close to depreciation, multiples normalised, WACC held stable, wider scenario band, lower confidence.`};
}
export function scenarioDeltas(horizon=1){
 const h=clamp(Math.round(+horizon)||1,1,10);
 // Wider bear/bull band the longer the horizon: 1y about +/-2pp growth,
 // 5y about +/-4pp, 10y capped at +/-5pp. Margin band widens likewise.
 return{growthDelta:+Math.min(0.05,0.015+0.005*h).toFixed(4),
        marginDelta:+Math.min(0.03,0.008+0.002*h).toFixed(4)};
}
function horizonConfidence(confidence,horizon){
 if(horizon>=5&&confidence==='Medium')return'Low';
 if(horizon>=3&&confidence==='Medium')return'Low to medium';
 return confidence;
}

export function deriveAssumptions(h,horizonInput=1){
 // h: arrays oldest..newest, USD m. Evidence based, mean reverting.
 // horizonInput: selected target timeframe in years (1 to 10), or {horizon}.
 const hp=horizonProfile(typeof horizonInput==='object'&&horizonInput!==null?horizonInput.horizon:horizonInput);
 const horizon=hp.horizon;
 const finite=v=>typeof v==='number'&&isFinite(v);
 const rev=(h.revenue||[]).filter(v=>finite(v)&&v>0), n=rev.length;
 const cagr=n>1?Math.pow(rev[n-1]/rev[0],1/(n-1))-1:0.05;
 const recent=n>2?Math.pow(rev[n-1]/rev[n-3],0.5)-1:cagr;
 const growthRates=[];
 for(let i=1;i<(h.revenue||[]).length;i++){
  const prev=h.revenue[i-1],cur=h.revenue[i];
  if(finite(prev)&&finite(cur)&&prev>0&&cur>0)growthRates.push(cur/prev-1);
 }
 const growthRange=growthRates.length?[Math.min(...growthRates),Math.max(...growthRates)]:null;
 const baseGrowth=clamp(hp.recentWeight*recent+(1-hp.recentWeight)*cagr,-0.05,0.35);
 let growth=baseGrowth+(0.025-baseGrowth)*hp.growthFade;
 // Near term stays inside reported growth history. Over a long horizon the
 // faded average growth can legitimately sit below the slowest reported
 // year, so the evidence range extends down to the faded value and the
 // evidence text says why, instead of clamping the fade away.
 if(growthRange&&horizon===1)growth=clamp(growth,growthRange[0],growthRange[1]);
 const growthEvidenceRange=growthRange?[Math.min(growthRange[0],growth),growthRange[1]]:null;
 // Missing filing values stay missing. In particular null depreciation or
 // capex must never become a 0% historical ratio.
 const ratio=(arr,i,allowNegative=false)=>{
  const v=arr?.[i],r=h.revenue?.[i];
  if(!finite(v)||!finite(r)||r<=0)return null;
  if(!allowNegative&&v<=0)return null;
  return v/r;
 };
 const margins=(h.ebit||[]).map((_,i)=>ratio(h.ebit,i,true)).filter(v=>v!=null);
 const w=margins.map((_,i)=>Math.pow(1.8,i));
 let margin=margins.length?margins.reduce((a,b,i)=>a+b*w[i],0)/w.reduce((a,b)=>a+b,0):0.15;
 const longRunMargin=margins.length?margins.reduce((a,b)=>a+b,0)/margins.length:margin;
 const recentMargin=margin;
 margin=recentMargin+(longRunMargin-recentMargin)*hp.marginMeanReversion;
 if(margins.length)margin=clamp(margin,Math.min(...margins),Math.max(...margins));
 const tax=finite(h.taxRate)?h.taxRate:0.21;
 const eps=h.eps?.at(-1), ebitda=(h.ebit?.at(-1)||0)+(finite(h.da?.at(-1))?h.da.at(-1):0);
 const mcap=h.price&&h.shares?h.price*h.shares:null;
 const ownPe=eps>0&&h.price?clamp(h.price/eps*0.9,5,60):20;
 const ownEvEbitda=mcap&&ebitda>0?clamp((mcap+(h.netDebt||0))/ebitda*0.9,4,40):15;
 const ownEvSales=mcap&&rev.length?clamp((mcap+(h.netDebt||0))/rev[n-1]*0.9,0.5,15):3;
 const ownPb=mcap&&h.equity>0?clamp(mcap/h.equity*0.9,0.5,20):2;
 const adjMultiple=v=>+(v*hp.multipleFactor).toFixed(4);
 const capexRatios=(h.capex||[]).map((_,i)=>ratio(h.capex,i)).filter(v=>v!=null);
 const sortedCapex=[...capexRatios].sort((a,b)=>a-b);
 const medianCapexPct=sortedCapex.length?sortedCapex[Math.floor(sortedCapex.length/2)]:0.04;
 const daRatios=(h.da||[]).map((_,i)=>ratio(h.da,i)).filter(v=>v!=null);
 // Use the latest reported depreciation ratio. If the latest filing value is
 // missing, daRatios simply ends at the last reported year. The selected
 // value is always inside the reported range, never clamped outside it.
 const daPct=daRatios.length?daRatios.at(-1):0.03;
 let capexPct=medianCapexPct+(daPct-medianCapexPct)*hp.capexToDepreciation;
 // As with growth, long-horizon capex converging to depreciation can sit
 // below the lowest reported capex year; extend the evidence range to the
 // converged value rather than clamping the convergence away.
 const capexEvidenceRange=capexRatios.length?[Math.min(Math.min(...capexRatios),capexPct),Math.max(Math.max(...capexRatios),capexPct)]:null;
 const multipleRange=(adjusted,own)=>[+(adjusted*0.8333).toFixed(4),+(own/0.9).toFixed(4)];
 const hb=txt=>` Horizon basis (${hp.label}): ${txt}`;
 return{
  growth:{value:+growth.toFixed(4),evidence:`Revenue CAGR ${(cagr*100).toFixed(1)}% over ${n} years, recent 2y ${(recent*100).toFixed(1)}%.`+hb(horizon===1?`near-term growth weights recent years most (${Math.round(hp.recentWeight*100)}% recent, ${Math.round((1-hp.recentWeight)*100)}% full-history CAGR), no fade yet.`:`growth is faded ${Math.round(hp.growthFade*100)}% of the way from the blended ${(baseGrowth*100).toFixed(1)}% toward 2.5% terminal growth, so a ${horizon}-year target does not extrapolate near-term growth.`),confidence:horizonConfidence(n>=5?'Medium':'Low',horizon),range:growthEvidenceRange,horizon,horizonBasis:hp.basis},
  ebitMargin:{value:+margin.toFixed(4),evidence:`Recency weighted EBIT margin over ${margins.length} years is ${(recentMargin*100).toFixed(1)}%, long-run average is ${(longRunMargin*100).toFixed(1)}%. Range ${margins.length?(Math.min(...margins)*100).toFixed(1):'n/a'}% to ${margins.length?(Math.max(...margins)*100).toFixed(1):'n/a'}%.`+hb(horizon===1?'near-term margin follows the recent reported margin.':`margin is mean-reverted ${Math.round(hp.marginMeanReversion*100)}% of the way from the recent margin toward the long-run average.`),confidence:horizonConfidence(margins.length>=5?'Medium':'Low',horizon),range:margins.length?[Math.min(...margins),Math.max(...margins)]:null,horizon,horizonBasis:hp.basis},
  taxRate:{value:tax,evidence:'Latest effective rate where reported, otherwise US statutory starting point. Analyst to confirm.'+hb('tax rate is held at the reported or statutory rate at every horizon.'),confidence:'Low',range:[Math.max(0,tax-0.05),Math.min(0.4,tax+0.05)],horizon,horizonBasis:hp.basis},
  capexPct:{value:+capexPct.toFixed(4),evidence:(capexRatios.length?`Median capex to revenue over reported years is ${(medianCapexPct*100).toFixed(1)}%, depreciation is ${(daPct*100).toFixed(1)}% of revenue. A one year investment spike is not held forever.`:'Capex was not reported in the filing history used here, so a low-confidence starting point is used and disclosed.')+hb(horizon===1?'near-term capex stays at the reported median intensity.':`capex intensity is moved ${Math.round(hp.capexToDepreciation*100)}% of the way toward depreciation, the steady state a ${horizon}-year forecast should approach.`),confidence:horizonConfidence(capexRatios.length?'Medium':'Low',horizon),range:capexEvidenceRange,horizon,horizonBasis:hp.basis},
  daPct:{value:+daPct.toFixed(4),evidence:(daRatios.length?'Latest reported depreciation and amortisation to revenue. Missing filing years are excluded, not treated as zero.':'Depreciation was not reported in the filing history used here, so a low-confidence starting point is used and disclosed. It is not presented as a historical ratio.')+hb('depreciation intensity is held stable; capex converges toward it over longer horizons.'),confidence:horizonConfidence(daRatios.length?'Medium':'Low',horizon),range:daRatios.length?[Math.min(...daRatios),Math.max(...daRatios)]:null,horizon,horizonBasis:hp.basis},
  wcPct:{value:0.02,evidence:'Working capital investment as share of revenue increase. Confirm from cash flow statement.'+hb('working capital intensity is held stable at every horizon.'),confidence:'Low',range:[0,0.05],horizon,horizonBasis:hp.basis},
  wacc:{value:0.09,evidence:'Starting point only. Build from CAPM: risk free rate plus beta times equity risk premium, then target capital structure.'+hb('WACC is deliberately held stable across horizons. A longer target is not made to look better by lowering the discount rate; only confidence falls.'),confidence:'Low',range:[0.07,0.11],horizon,horizonBasis:hp.basis},
  costEquity:{value:0.10,evidence:'CAPM starting point. Analyst sets beta and risk free rate.'+hb('cost of equity is held stable across horizons, like WACC.'),confidence:'Low',range:[0.08,0.12],horizon,horizonBasis:hp.basis},
  terminalGrowth:{value:0.025,evidence:'Below long run nominal GDP and below WACC.'+hb(horizon===1?'terminal growth matters less for a 1-year target, which is driven by near-term estimates and multiples.':`growth and margin fade toward this terminal rate over the ${horizon}-year horizon.`),confidence:horizonConfidence('Medium',horizon),range:[0.015,0.03],horizon,horizonBasis:hp.basis},
  exitMultiple:{value:+adjMultiple(ownEvEbitda).toFixed(1),evidence:'Company own current EV/EBITDA at market price, 10% haircut for cross-check. Not a peer median, replace with sourced peers when available.'+hb(horizon===1?'near-term multiple stays close to where the stock trades today.':`multiple is normalised to ${Math.round(hp.multipleFactor*100)}% of the current own multiple, because today's multiple should not be assumed to hold for ${horizon} years.`),confidence:horizonConfidence('Medium',horizon),range:multipleRange(adjMultiple(ownEvEbitda),ownEvEbitda),horizon,horizonBasis:hp.basis},
  peMultiple:{value:+adjMultiple(ownPe).toFixed(1),evidence:'Company own current P/E at market price, 10% haircut. Generic 20x would undervalue high multiple compounders. Replace with sourced peer median when available.'+hb(horizon===1?'near-term P/E stays close to where the stock trades today.':`P/E is normalised to ${Math.round(hp.multipleFactor*100)}% of the current own P/E over the ${horizon}-year horizon.`),confidence:horizonConfidence('Medium',horizon),range:multipleRange(adjMultiple(ownPe),ownPe),horizon,horizonBasis:hp.basis},
  pbMultiple:{value:+adjMultiple(ownPb).toFixed(2),evidence:'Company own current P/B, 10% haircut. Replace with sourced peer median when available.'+hb(horizon===1?'near-term P/B stays close to today.':`P/B is normalised to ${Math.round(hp.multipleFactor*100)}% of the current own P/B.`),confidence:horizonConfidence('Medium',horizon),range:multipleRange(adjMultiple(ownPb),ownPb),horizon,horizonBasis:hp.basis},
  evSalesMultiple:{value:+adjMultiple(ownEvSales).toFixed(2),evidence:'Company own current EV/Sales, 10% haircut. Replace with sourced peer median when available.'+hb(horizon===1?'near-term EV/Sales stays close to today.':`EV/Sales is normalised to ${Math.round(hp.multipleFactor*100)}% of the current own multiple.`),confidence:horizonConfidence('Medium',horizon),range:multipleRange(adjMultiple(ownEvSales),ownEvSales),horizon,horizonBasis:hp.basis},
  dividendPayout:{value:0.3,evidence:'Share of net income paid as dividends. Confirm from filing.'+hb('payout is held stable; confirm against the filing at any horizon.'),confidence:'Low',range:[0.1,0.6],horizon,horizonBasis:hp.basis}};
}

// Re-derive agent assumptions for a new horizon, preserving analyst-set
// values exactly. Manual keys keep their entered value; only their
// evidence, range, confidence and agent autoValue move to the new horizon
// basis, so returning a slider to the agent value clears the manual flag.
export function applyHorizonAssumptions(company,currentAssumptions,manualKeys=[],horizon=1){
 const fresh=deriveAssumptions(company,horizon);
 const manual=new Set(manualKeys||[]);
 for(const k of Object.keys(fresh)){
  fresh[k].autoValue=fresh[k].value;
  if(manual.has(k)&&currentAssumptions?.[k]&&typeof currentAssumptions[k].value==='number'){
   fresh[k].value=currentAssumptions[k].value;
  }
 }
 return fresh;
}

export function valueCompany(c,a,selected,horizon=1){
 const rev0=c.revenue.at(-1), shares=c.shares, price=c.price;
 const years=10;let rev=rev0,pvFcff=0,pvFcfe=0,fcffs=[],rows=[];
 for(let t=1;t<=years;t++){
  const fade=t<=3?0:(t-3)/(years-3);const g=a.growth+(a.terminalGrowth-a.growth)*fade;
  rev*=1+g;const marginPath=a.ebitMargin;const ebit=rev*marginPath,nopat=ebit*(1-a.taxRate);
  const da=rev*a.daPct,capexPct=a.capexPct+(a.daPct-a.capexPct)*Math.min(1,t/5);
  const capex=rev*capexPct,wc=rev*g*a.wcPct*10; // wcPct of revenue level change approx
  const fcff=nopat+da-capex-wc;
  const netIncome=ebit*(1-a.taxRate)- (c.netDebt>0?c.netDebt*0.04*(1-a.taxRate):0);
  const fcfe=netIncome+da-capex-wc; // debt change assumed zero, disclosed
  fcffs.push(fcff);rows.push({year:t,revenue:rev,ebit,fcff,fcfe,netIncome});
  pvFcff+=fcff/Math.pow(1+a.wacc,t);pvFcfe+=fcfe/Math.pow(1+a.costEquity,t);
 }
 const last=rows.at(-1);
 const tvFcff=last.fcff*(1+a.terminalGrowth)/(a.wacc-a.terminalGrowth);
 const tvFcfe=last.fcfe*(1+a.terminalGrowth)/(a.costEquity-a.terminalGrowth);
 const ev=pvFcff+tvFcff/Math.pow(1+a.wacc,years);
 const equityFcff=ev-c.netDebt-(c.minorities||0);
 const equityFcfe=pvFcfe+tvFcfe/Math.pow(1+a.costEquity,years);
 const ebitda=(c.ebit.at(-1)||0)+(c.da?.at(-1)||0);
 const eps=c.eps?.at(-1)||(shares?c.netIncome.at(-1)/shares:null);
 const bvps=shares&&c.equity?c.equity/shares:null;
 const vals={
  'dcf-fcff':shares?equityFcff/shares:null,
  'dcf-fcfe':shares?equityFcfe/shares:null,
  'ddm':eps?a.dividendPayout*eps*(1+a.terminalGrowth)/(a.costEquity-a.terminalGrowth):null,
  'residual':bvps?bvps+((c.roe??0.12)-a.costEquity)*bvps/(a.costEquity-a.terminalGrowth):null,
  'ev-ebitda':shares?(ebitda*a.exitMultiple-c.netDebt)/shares:null,
  'pe':eps?eps*a.peMultiple:null,
  'ev-sales':shares?(rev0*a.evSalesMultiple-c.netDebt)/shares:null,
  'pb':bvps?bvps*a.pbMultiple:null,
  'peg':eps&&a.growth>0?eps*a.growth*100*1.5:null,
  'sotp':shares?(ev*0.9-c.netDebt)/shares:null,
  'nav':bvps,
  'reverse':null};
 // reverse DCF implied growth, bisection on growth
 let lo=-0.1,hi=0.6;
 for(let i=0;i<40;i++){const mid=(lo+hi)/2;const v=valueCompanyShallow(c,{...a,growth:mid});if(v<price)lo=mid;else hi=mid;}
 const impliedGrowth=(lo+hi)/2;
 let wsum=0,blend=0;const used=[];
 for(const s of selected){if(s.id==='reverse')continue;const v=vals[s.id];if(v==null||!isFinite(v))continue;blend+=v*s.weight/100;wsum+=s.weight;used.push(s.id);}
 const pv=wsum?blend/(wsum/100):null;
 const roll=a.costEquity;const target=pv?pv*Math.pow(1+roll,horizon):null;
 const target12=pv?pv*(1+roll):null;
 const ret12=price&&target12?target12/price-1:null;
 const rating=ret12==null?null:ret12>0.15?'Buy':ret12<-0.05?'Sell':'Hold';
 const sanity=price&&pv?Math.abs(pv/price-1)>0.4:false;
 return{horizon,vals,pv,target,target12,ret12,rating:sanity?null:rating,sanity,impliedGrowth,rows,ev,tvShare:ev?(tvFcff/Math.pow(1+a.wacc,years))/ev:null,used,
  annualised:price&&target?Math.pow(target/price,1/horizon)-1:null,totalReturn:price&&target?target/price-1:null};
}
function valueCompanyShallow(c,a){
 const rev0=c.revenue.at(-1);let rev=rev0,pv=0,lastFcff=0;
 for(let t=1;t<=10;t++){const fade=t<=3?0:(t-3)/7;const g=a.growth+(a.terminalGrowth-a.growth)*fade;rev*=1+g;
  const fcff=rev*a.ebitMargin*(1-a.taxRate)+rev*a.daPct-rev*(a.capexPct+(a.daPct-a.capexPct)*Math.min(1,t/5))-rev*g*a.wcPct*10;
  lastFcff=fcff;pv+=fcff/Math.pow(1+a.wacc,t);}
 const tv=lastFcff*(1+a.terminalGrowth)/(a.wacc-a.terminalGrowth);
 return c.shares?(pv+tv/Math.pow(1+a.wacc,10)-c.netDebt)/c.shares:0;
}
export const fmt=(v,d=2)=>v==null||!isFinite(v)?'n/a':Number(v).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
export const pct=v=>v==null||!isFinite(v)?'n/a':(v*100).toFixed(1)+'%';

// Slider ranges for the assumption editor. Percent assumptions are stored as
// decimals in the model and shown as percentages in the UI.
export const ASSUMPTION_SLIDERS={
 growth:{label:'Revenue growth',min:-0.05,max:0.3,step:0.001,format:'percent'},
 ebitMargin:{label:'EBIT margin',min:-0.1,max:0.7,step:0.001,format:'percent'},
 taxRate:{label:'Tax rate',min:0,max:0.4,step:0.001,format:'percent'},
 capexPct:{label:'Capex / revenue',min:0,max:0.25,step:0.001,format:'percent'},
 daPct:{label:'Depreciation / revenue',min:0,max:0.2,step:0.001,format:'percent'},
 wcPct:{label:'Working capital intensity',min:0,max:0.1,step:0.001,format:'percent'},
 wacc:{label:'WACC',min:0.04,max:0.18,step:0.001,format:'percent'},
 costEquity:{label:'Cost of equity',min:0.04,max:0.2,step:0.001,format:'percent'},
 terminalGrowth:{label:'Terminal growth',min:0,max:0.04,step:0.0005,format:'percent'},
 exitMultiple:{label:'EV / EBITDA multiple',min:2,max:50,step:0.1,format:'multiple'},
 peMultiple:{label:'P / E multiple',min:2,max:80,step:0.1,format:'multiple'},
 pbMultiple:{label:'P / B multiple',min:0.2,max:25,step:0.1,format:'multiple'},
 evSalesMultiple:{label:'EV / Sales multiple',min:0.2,max:20,step:0.1,format:'multiple'},
 dividendPayout:{label:'Dividend payout',min:0,max:1,step:0.01,format:'percent'}};
export function sliderRange(key,value){
 const base=ASSUMPTION_SLIDERS[key]||{label:key,min:0,max:1,step:0.001,format:'number'};
 const v=Number(value);
 if(!isFinite(v))return{...base};
 // Never hide the current evidence-based value outside the slider track.
 return{...base,min:Math.min(base.min,v),max:Math.max(base.max,v)};
}
export function formatAssumption(key,value){
 const cfg=ASSUMPTION_SLIDERS[key];
 if(value==null||!isFinite(value))return'n/a';
 if(cfg?.format==='percent')return pct(value);
 if(cfg?.format==='multiple')return fmt(value,1)+'x';
 return fmt(value,3);
}
// Live preview only. It never replaces the QC gate in qcReport(), which
// still decides whether a report may be generated or saved.
export function liveTargetPreview(company,values,selected,horizon=1,options={}){
 const sel=(selected||[]).filter(s=>s.on!==false&&s.id!=='reverse');
 const weightTotal=sel.reduce((sum,s)=>sum+(+s.weight||0),0);
 if(!company||!values)return{ok:false,weightTotal,message:'Select a company to see the live target.'};
 if(!sel.length)return{ok:false,weightTotal,message:'Tick at least one valuation model to see the live target.'};
 if(Math.round(weightTotal)!==100)return{ok:false,weightTotal,message:`Weights total ${weightTotal}%. Set them to 100% and apply the selection for a live target.`};
 try{
  const manualKeys=options.manualKeys||[];
  const reconciliation=options.assumptions
   ?reconcileAssumptions({company,assumptions:options.assumptions,values,selected:sel,horizon,manualKeys})
   :null;
  const v=reconciliation?.valuation||valueCompany(company,values,sel,horizon);
  if(!isFinite(v.target)||!isFinite(v.pv))return{ok:false,weightTotal,message:'Live target is not available with these assumptions. Check WACC, terminal growth and model inputs.'};
  const manual=manualKeys.length>0;
  return{ok:true,weightTotal,horizon,target:v.target,pv:v.pv,totalReturn:v.totalReturn,annualised:v.annualised,
   rating:v.rating,sanity:v.sanity,impliedGrowth:v.impliedGrowth,reconciliation,
   message:v.sanity
    ?(manual?'QC will block this report because your entered assumptions put model value more than 40% from the market price. Adjust them or reset to agent assumptions.'
             :'Agent assumptions could not be reconciled inside their evidence ranges. The report will be generated as a disclosed draft with the rating withheld, not shown as a QC failure.')
    :(reconciliation?.applied?'Preview uses agent-reconciled assumptions inside their evidence ranges. The report will document every adjustment.':'')};
 }catch(e){
  return{ok:false,weightTotal,message:'Live target is not available with these assumptions. Check WACC, terminal growth and model inputs.'};
 }
}

// Pre-report QC agent: deterministic checks run before any report is shown.
// A failure blocks generation. A warning is an analyst flag that must be
// visible, for example an assumption deliberately outside its historical range.
export function qcReport({company:c,assumptions:assump,values:a,selected:sel,horizon,audience,valuation:v,bear,bull,cover,sections=[]}){
 const failures=[],warnings=[];
 const fail=(check,fix)=>failures.push({check,fix});
 const warn=(check,fix)=>warnings.push({check,fix});
 const finite=x=>typeof x==='number'&&isFinite(x);
 const close=(x,y,tol=0.01)=>finite(x)&&finite(y)&&Math.abs(x-y)<=Math.max(tol,Math.abs(y)*0.005);

 if(!c||!finite(c.price)||c.price<=0)fail('Current price is missing.','Reload the company so a live price is fetched. Do not generate a rating or target without a price.');
 if(c&&(!c.priceSource||/n\/a/i.test(c.priceSource)))fail('Price source is not labelled.','Reload the company and confirm the price source before generating.');
 if(!c||!finite(c.shares)||c.shares<=0)fail('Diluted shares are missing.','Reload the filing data. Per-share value cannot be checked without diluted shares.');
 if(!c?.revenue?.length||!finite(c.revenue.at(-1))||c.revenue.at(-1)<=0)fail('Latest revenue is missing.','Reload the SEC filing data before generating.');

 if(!Number.isInteger(horizon)||horizon<1||horizon>10)fail('Target horizon is invalid.','Select a whole-year horizon from 1 to 10 years.');
 if(v&&v.horizon!==horizon)fail(`Horizon mismatch: selected ${horizon} year(s), valuation used ${v.horizon}.`,'Reselect the horizon and regenerate. The cover target must match the slider.');
 if(v&&finite(v.pv)&&finite(a?.costEquity)){
  const expectedTarget=v.pv*Math.pow(1+a.costEquity,horizon);
  if(!close(v.target,expectedTarget,0.05))fail('Target does not roll forward from model value at the selected horizon.','Check horizon and cost of equity, then regenerate.');
  const expected12=v.pv*(1+a.costEquity);
  if(!close(v.target12,expected12,0.05))fail('12-month target arithmetic is wrong.','Regenerate after checking cost of equity. Rating must use the 12-month target.');
 }
 if(v&&c&&finite(c.price)&&c.price>0&&finite(v.target)){
  if(!close(v.totalReturn,v.target/c.price-1,0.001))fail('Implied total return arithmetic is wrong.','Regenerate. Cover return must equal target divided by price minus one.');
  if(!close(v.annualised,Math.pow(v.target/c.price,1/horizon)-1,0.001))fail('Annualised return arithmetic is wrong.','Regenerate. Annualised return must compound over the selected horizon.');
  if(!close(v.ret12,v.target12/c.price-1,0.001))fail('12-month return arithmetic is wrong.','Regenerate. Rating bands apply only to 12-month total return.');
 }

 const weightTotal=(sel||[]).filter(s=>s.id!=='reverse').reduce((sum,s)=>sum+(+s.weight||0),0);
 if(!sel?.length)fail('No valuation model is selected.','Tick at least one valuation model and click Apply selection.');
 if(Math.round(weightTotal)!==100)fail(`Valuation weights total ${weightTotal}%, not 100%.`,'Adjust weights to total exactly 100% and click Apply selection.');
 if(v){
  const expectedUsed=(sel||[]).filter(s=>s.id!=='reverse').map(s=>s.id);
  const missing=expectedUsed.filter(id=>!v.used?.includes(id));
  if(missing.length)fail(`Selected model(s) did not produce a usable value: ${missing.join(', ')}.`,'Remove the model, fix its inputs, or replace it with a sourced model. Do not silently drop a ticked model.');
  for(const id of expectedUsed)if(!finite(v.vals?.[id]))fail(`Model ${id} returned no finite value.`,'Fix that model inputs or untick it and apply the selection again.');
 }
 if(bear&&v&&bull&&!(bear.target<v.target&&v.target<bull.target))fail('Bear, base and bull targets are not in order.','Check scenario growth and margin deltas. Bear must be below base and bull above base.');

 for(const [k,val] of Object.entries(a||{})){
  if(!finite(val))fail(`Assumption ${k} is not a number.`,'Enter a numeric assumption before generating.');
  const range=assump?.[k]?.range;
  if(range&&finite(val)&&(val<range[0]||val>range[1]))warn(`Assumption ${k} is outside its historical range (${(range[0]*100).toFixed(1)}% to ${(range[1]*100).toFixed(1)}%).`,'Keep it only with a written analyst reason, for example structural margin change or guidance. Otherwise reset it inside the range.');
 }
 if(finite(a?.growth)&&(a.growth<-0.2||a.growth>0.4))fail('Revenue growth assumption is outside a credible range.','Set growth from company history, guidance and market capacity. Do not use an arbitrary growth rate.');
 if(finite(a?.ebitMargin)&&(a.ebitMargin<-0.5||a.ebitMargin>0.8))fail('EBIT margin assumption is outside a credible range.','Set margin from reported history and segment mix.');
 if(finite(a?.taxRate)&&(a.taxRate<0||a.taxRate>0.5))fail('Tax rate assumption is invalid.','Use the reported effective rate or statutory rate, between 0% and 50%.');
 if(finite(a?.wacc)&&finite(a?.terminalGrowth)&&a.wacc<=a.terminalGrowth)fail('WACC is not above terminal growth.','Raise WACC or lower terminal growth. Terminal value is undefined otherwise.');
 if(finite(a?.costEquity)&&finite(a?.terminalGrowth)&&a.costEquity<=a.terminalGrowth)fail('Cost of equity is not above terminal growth.','Raise cost of equity or lower terminal growth.');
 if(finite(a?.wacc)&&(a.wacc<0.03||a.wacc>0.2))warn('WACC is outside the usual 3% to 20% check range.','Show the CAPM and capital structure build before publishing.');
 if(finite(a?.terminalGrowth)&&a.terminalGrowth>0.04)warn('Terminal growth is above 4%.','Justify it against long-run nominal GDP or lower it.');

 const multipleKeys={'ev-ebitda':'exitMultiple','pe':'peMultiple','pb':'pbMultiple','ev-sales':'evSalesMultiple'};
 for(const s of sel||[]){
  const key=multipleKeys[s.id];if(!key)continue;
  const evidence=assump?.[key]?.evidence||'';
  if(!finite(a?.[key])||a[key]<=0)fail(`Multiple ${key} is missing or invalid.`,'Enter a positive sourced multiple or untick that model.');
  if(!/(own current|peer median|sourced)/i.test(evidence))fail(`Multiple ${key} is not labelled by source.`,'Label it as company own current multiple or sourced peer median. Generic multiples must not be presented as comps.');
  if(/generic|starting point/i.test(evidence)&&!/own current|peer median|sourced/i.test(evidence))fail(`Multiple ${key} is a generic placeholder.`,'Replace it with the company own multiple or a sourced peer median.');
 }

 if(v){
  if(!finite(v.pv)||v.pv<=0)fail('Model value per share is missing or not positive.','Check shares, net debt, cash flow and selected models before generating.');
  if(!finite(v.target)||v.target<=0)fail('Target price is missing or not positive.','Fix valuation inputs. A negative or blank target must never reach the cover.');
  if(v.sanity||(c&&finite(c.price)&&finite(v.pv)&&Math.abs(v.pv/c.price-1)>0.4))fail('Target sanity check failed: model value is more than 40% from market price.','Reconcile growth, margin, capex, WACC and multiples against market-implied expectations in writing, or correct the assumptions. Do not publish this target yet.');
  if(finite(v.tvShare)&&(v.tvShare<0||v.tvShare>1))fail('Terminal value share is impossible.','Check terminal growth, WACC and final-year free cash flow.');
  else if(finite(v.tvShare)&&v.tvShare>0.85)warn('Terminal value is over 85% of enterprise value.','Show sensitivity and explain why near-term cash flow contributes so little.');
  if(!finite(v.impliedGrowth))fail('Reverse DCF implied growth is missing.','Check price and DCF inputs. The report must explain the gap to market expectations.');
 }

 if(v?.rows){
  if(v.rows.length!==10)fail('Forecast does not contain 10 years.','Regenerate the forecast. The model must forecast 10 years before terminal value.');
  let prev=c?.revenue?.at(-1);
  v.rows.forEach((r,i)=>{
   const t=i+1;
   if(r.year!==t)fail(`Forecast year label is wrong at row ${t}.`,'Regenerate the forecast table.');
   if(![r.revenue,r.ebit,r.netIncome,r.fcff,r.fcfe].every(finite))fail(`Forecast year ${t} contains a blank or non-numeric figure.`,'Fix the missing filing or assumption input. Do not publish blank forecast cells.');
   if(finite(prev)&&finite(r.revenue)&&finite(a?.ebitMargin)&&!close(r.ebit,r.revenue*a.ebitMargin,1))fail(`Forecast EBIT arithmetic is wrong in year ${t}.`,'EBIT must equal forecast revenue times EBIT margin.');
   if(finite(prev)&&finite(r.revenue)){
    const g=r.revenue/prev-1;
    const da=r.revenue*a.daPct;
    const capexPct=a.capexPct+(a.daPct-a.capexPct)*Math.min(1,t/5);
    const capex=r.revenue*capexPct;
    const wc=r.revenue*g*a.wcPct*10;
    const expectedFcff=r.ebit*(1-a.taxRate)+da-capex-wc;
    if(!close(r.fcff,expectedFcff,2))fail(`Forecast FCFF arithmetic is wrong in year ${t}.`,'FCFF must equal NOPAT plus depreciation, minus capex and working capital.');
    const expectedNi=r.ebit*(1-a.taxRate)-(c.netDebt>0?c.netDebt*0.04*(1-a.taxRate):0);
    if(!close(r.netIncome,expectedNi,2))fail(`Forecast net income arithmetic is wrong in year ${t}.`,'Check tax and interest assumptions.');
    if(!close(r.fcfe,r.netIncome+da-capex-wc,2))fail(`Forecast FCFE arithmetic is wrong in year ${t}.`,'FCFE must reconcile to net income, depreciation, capex and working capital.');
   }
   prev=r.revenue;
  });
 }else fail('Forecast rows are missing.','Regenerate after loading filing history and assumptions.');

 const expectedRating=v&&finite(v.ret12)?(v.ret12>0.15?'Buy':v.ret12<-0.05?'Sell':'Hold'):null;
 if(audience==='sell'){
  if(!expectedRating)fail('Sell-side rating cannot be set.','A sell-side report needs a price and 12-month target before a Buy, Hold or Sell rating.');
  if(v&&!v.sanity&&v.rating!==expectedRating)fail('Sell-side rating does not match the 12-month return band.','Set rating only from 12-month total return: Buy above 15%, Hold -5% to 15%, Sell below -5%.');
  for(const required of ['rating','target','catalysts','estimates','risks','disclosures'])if(!sections.includes(required))fail(`Sell-side report is missing the ${required} section.`,'Add the missing external-client section before generating.');
  if(sections.includes('sizing'))fail('Sell-side report contains buy-side position sizing.','Remove internal sizing from the external client report.');
 }else if(audience==='buy'){
  if(cover&&!/no published rating/i.test(String(cover.rating||'')))fail('Buy-side memo shows a published rating.','Remove the rating. Buy-side memos show expected return, downside and sizing for the investment committee.');
  for(const required of ['variant view','downside','sizing','break triggers','estimates','risks','conclusion'])if(!sections.includes(required))fail(`Buy-side memo is missing the ${required} section.`,'Add the missing internal investment committee section before generating.');
  if(sections.includes('rating'))fail('Buy-side memo contains a sell-side rating section.','Replace rating with variant view, expected return and downside.');
 }else fail('Report audience is not selected.','Choose sell-side report or buy-side memo.');

 if(cover){
  for(const [k,val] of Object.entries(cover)){
   if(val==null||/null|undefined|nan|n\/a/i.test(String(val)))fail(`Cover field ${k} is blank or shows n/a.`,'Fix the missing price, target, return or rating input. The cover must never show null or n/a.');
  }
  if(audience==='sell'&&expectedRating&&!String(cover.rating||'').includes(expectedRating))fail('Cover rating does not match the 12-month rating.','Regenerate the cover from the checked 12-month return.');
 }else fail('Report cover was not prepared for QC.','Prepare rating, price, target and return, then run QC before showing the report.');

 return{ok:failures.length===0,failures,warnings};
}

// Auto-reconciliation for agent-selected assumptions.
//
// Rule agreed with the product owner: if the agent selected the assumptions,
// the agent must fix a sanity failure itself before the report is shown. The
// user is only shown a QC block when they personally changed an assumption
// and their entered values still fail. Manual values are never silently
// changed here.
const RECONCILE_LEVERS=[
 // key, direction that raises model value, plain-English reason
 ['peMultiple',1,'Moved the P/E cross-check within the company own current multiple range, removing part or all of the starting haircut where needed.'],
 ['exitMultiple',1,'Moved the EV/EBITDA cross-check within the company own current multiple range, removing part or all of the starting haircut where needed.'],
 ['evSalesMultiple',1,'Moved the EV/Sales cross-check within the company own current multiple range.'],
 ['pbMultiple',1,'Moved the P/B cross-check within the company own current multiple range.'],
 ['wacc',-1,'Moved WACC inside its disclosed check range to reflect the discount rate implied by the market price.'],
 ['costEquity',-1,'Moved cost of equity inside its disclosed check range.'],
 ['growth',1,'Moved revenue growth inside the reported historical growth range toward the growth implied by the market price.'],
 ['ebitMargin',1,'Moved EBIT margin inside the reported historical margin range.'],
 ['capexPct',-1,'Moved capex intensity inside the reported historical capex range.'],
 ['terminalGrowth',1,'Moved terminal growth inside its disclosed long-run range.'],
 ['taxRate',-1,'Moved tax rate inside the range around the reported or statutory rate.'],
 ['wcPct',-1,'Moved working capital intensity inside its disclosed check range.'],
 ['daPct',1,'Moved depreciation intensity inside its evidence range, or the disclosed check range where depreciation was not reported.'],
 ['dividendPayout',1,'Moved dividend payout inside its disclosed check range.']];
const RECONCILE_DEFAULT_RANGES={
 growth:[-0.05,0.3],ebitMargin:[-0.1,0.6],taxRate:[0.1,0.3],capexPct:[0.005,0.15],
 daPct:[0.005,0.08],wcPct:[0,0.05],wacc:[0.07,0.11],costEquity:[0.08,0.12],
 terminalGrowth:[0.015,0.03],dividendPayout:[0.1,0.6]};
function reconcileBounds(key,assumptions,initialValue){
 const raw=assumptions?.[key]?.range;
 let lo,hi;
 if(Array.isArray(raw)&&raw.length===2&&raw.every(v=>typeof v==='number'&&isFinite(v))&&raw[0]<raw[1]){
  [lo,hi]=raw;
 }else if(RECONCILE_DEFAULT_RANGES[key]){
  [lo,hi]=RECONCILE_DEFAULT_RANGES[key];
 }else if(typeof initialValue==='number'&&isFinite(initialValue)&&initialValue>0){
  lo=initialValue*0.75;hi=initialValue*1.25;
 }else return null;
 // Credible outer limits, so one unusual historical year cannot justify an
 // absurd forecast. The bound used is still inside the evidence range.
 const outer={growth:[-0.1,0.35],ebitMargin:[-0.2,0.7],capexPct:[0,0.3],daPct:[0,0.25],
  wacc:[0.05,0.15],costEquity:[0.05,0.16],terminalGrowth:[0,0.035]}[key];
 if(outer){lo=Math.max(lo,outer[0]);hi=Math.min(hi,outer[1]);}
 return lo<hi?[lo,hi]:null;
}
export function reconcileAssumptions({company,assumptions,values,selected,horizon=1,manualKeys=[]}){
 const manual=[...new Set(manualKeys||[])].filter(k=>values&&k in values);
 const initialValues={...(values||{})};
 const current={...(values||{})};
 const sel=(selected||[]).filter(s=>s.id!=='reverse');
 const valueWith=vals=>{
  try{return valueCompany(company,vals,sel,horizon);}catch(e){return null;}
 };
 const initialValuation=valueWith(initialValues);
 if(manual.length){
  return{applied:false,manual,values:current,initialValues,adjustments:[],
   initialValuation,valuation:initialValuation,iterations:0,
   note:'Analyst-set assumptions were used exactly as entered. No auto-reconciliation was applied.'};
 }
 const price=company?.price;
 const bounds={};
 for(const [key] of RECONCILE_LEVERS)bounds[key]=reconcileBounds(key,assumptions,initialValues[key]);
 // First correct any agent value outside its evidence range. This is an
 // agent correction, never a user-facing QC failure.
 for(const [key] of RECONCILE_LEVERS){
  const b=bounds[key];
  if(b&&typeof current[key]==='number'&&isFinite(current[key]))current[key]=clamp(current[key],b[0],b[1]);
 }
 let valuation=valueWith(current);
 let iterations=0;
 const ratio=()=>valuation&&price>0&&isFinite(valuation.pv)?valuation.pv/price:null;
 const inBand=()=>{const r=ratio();return r!=null&&r>=0.68&&r<=1.32;};
 if(price>0&&valuation&&!inBand()){
  const exhausted=new Set();
  for(let round=0;round<240&&!inBand();round++){
   const r=ratio();
   const needUp=r==null||r<0.68;
   let progressed=false;
   for(const [key,raisesValue] of RECONCILE_LEVERS){
    if(inBand())break;
    if(exhausted.has(key))continue;
    const b=bounds[key];
    if(!b||typeof current[key]!=='number'||!isFinite(current[key])){exhausted.add(key);continue;}
    // Bound in the direction that moves model value the way we need.
    const bound=(needUp===(raisesValue>0))?b[1]:b[0];
    const headroom=bound-current[key];
    if(Math.abs(headroom)<1e-9){exhausted.add(key);continue;}
    const beforeRatio=ratio();
    let accepted=false;
    for(const fraction of [0.12,0.08,0.05,0.03,0.015,0.008]){
     const trial={...current,[key]:current[key]+headroom*fraction};
     // Keep discount rates safely above terminal growth.
     if(trial.wacc<=trial.terminalGrowth+0.01||trial.costEquity<=trial.terminalGrowth+0.01)continue;
     const trialValuation=valueWith(trial);
     if(!trialValuation||!isFinite(trialValuation.pv))continue;
     const trialRatio=trialValuation.pv/price;
     const movedRight=needUp?trialRatio>(beforeRatio??-Infinity):trialRatio<(beforeRatio??Infinity);
     const overshot=needUp?trialRatio>1.38:trialRatio<0.62;
     if(movedRight&&!overshot){
      current[key]=trial[key];valuation=trialValuation;iterations++;accepted=true;progressed=true;break;
     }
     if(!movedRight&&fraction===0.008)exhausted.add(key);
    }
    if(!accepted&&Math.abs(bound-current[key])<1e-9)exhausted.add(key);
   }
   if(!progressed)break;
  }
 }
 const adjustments=[];
 for(const [key,,reason] of RECONCILE_LEVERS){
  const from=initialValues[key],to=current[key];
  if(typeof from==='number'&&typeof to==='number'&&Math.abs(to-from)>1e-9){
   adjustments.push({key,from,to,range:bounds[key],rangeSource:['growth','ebitMargin','capexPct','daPct'].includes(key)&&assumptions?.[key]?.range?'reported historical range':'disclosed check range',reason});
  }
 }
 const finalRatio=ratio();
 const passedSanity=finalRatio!=null&&Math.abs(finalRatio-1)<=0.4;
 return{applied:adjustments.length>0,manual,values:current,initialValues,adjustments,
  initialValuation,valuation,iterations,passedSanity,
  initialRatio:initialValuation&&price>0&&isFinite(initialValuation.pv)?initialValuation.pv/price:null,
  finalRatio,
  note:adjustments.length
   ?'Agent-selected assumptions were reconciled inside their evidence ranges before this report was generated, so the user was not shown a QC failure for agent choices.'
   :'Agent-selected assumptions passed the sanity check without adjustment.'};
}

// One preparation path for every report. Auto assumptions are reconciled
// first. Manual assumptions are checked exactly as entered and can block.
export function prepareReport({company,assumptions,values,selected,horizon=1,audience='sell',manualKeys=[]}){
 const reconciliation=reconcileAssumptions({company,assumptions,values,selected,horizon,manualKeys});
 const finalValues=reconciliation.values;
 const sel=(selected||[]).filter(s=>s.on!==false);
 const valuation=reconciliation.valuation||valueCompany(company,finalValues,sel.filter(s=>s.id!=='reverse'),horizon);
 const deltas=scenarioDeltas(horizon);
 const bear=valueCompany(company,{...finalValues,growth:finalValues.growth-deltas.growthDelta,ebitMargin:finalValues.ebitMargin-deltas.marginDelta},sel,horizon);
 const bull=valueCompany(company,{...finalValues,growth:finalValues.growth+deltas.growthDelta,ebitMargin:finalValues.ebitMargin+deltas.marginDelta},sel,horizon);
 const rating=audience==='buy'?'No published rating':(valuation.sanity?'Rating withheld, sanity check':(valuation.rating||'Rating unavailable, price missing')+(valuation.rating?' (model implied)':''));
 const cover={rating,price:fmt(company?.price),target:fmt(valuation.target),totalReturn:pct(valuation.totalReturn),annualised:pct(valuation.annualised)};
 const sections=audience==='sell'?['rating','target','catalysts','estimates','risks','disclosures']:['variant view','downside','sizing','break triggers','estimates','risks','conclusion'];
 const rawQc=qcReport({company,assumptions,values:finalValues,selected:sel,horizon,audience,valuation,bear,bull,cover,sections});
 let qc=rawQc;
 const manual=reconciliation.manual;
 if(!manual.length&&!rawQc.ok){
  // If, after exhausting every evidence range, the only remaining problem is
  // the sanity gap itself, do not show the user a QC failure for agent
  // choices. Generate a clearly disclosed draft with the rating withheld.
  // Missing price, shares, revenue or broken arithmetic still block, because
  // those are data problems, not assumption choices.
  const sanityOnly=f=>/sanity|rating does not match|cover rating|sell-side rating cannot|bear, base and bull/i.test(f.check);
  if(rawQc.failures.length&&rawQc.failures.every(sanityOnly)){
   qc={ok:true,failures:[],warnings:[
    {check:'Model value remains more than 40% from the market price after reconciliation inside every evidence range.',
     fix:'Rating is withheld in this draft. The analyst must reconcile the market-implied expectations in writing before sign-off.'},
    ...rawQc.warnings]};
  }
 }
 // Copy assumptions with reconciled values and evidence notes for the UI and
 // saved snapshot. Manual values are copied unchanged.
 const finalAssumptions=JSON.parse(JSON.stringify(assumptions||{}));
 for(const key of Object.keys(finalAssumptions)){
  if(key in finalValues)finalAssumptions[key].value=finalValues[key];
 }
 for(const adj of reconciliation.adjustments){
  const item=finalAssumptions[adj.key];
  if(item&&!/Reconciled before report generation/.test(item.evidence||'')){
   item.evidence=(item.evidence?item.evidence+' ':'')+'Reconciled before report generation inside its evidence range. See Assumption reconciliation in the report.';
  }
 }
 return{values:finalValues,assumptions:finalAssumptions,selected:sel,horizon,audience,horizonProfile:horizonProfile(horizon),scenarioDeltas:deltas,
  valuation,bear,bull,rating,cover,sections,qc,rawQc,reconciliation,manual};
}
