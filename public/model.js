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

// Company-specific factor profile. Two companies in the same industry must
// not receive the same growth, margin, WACC or multiples merely because they
// share a sector label. Every assumption below is derived from this
// company's own filing history: revenue acceleration, margin and capex
// trends, free-cash-flow conversion, leverage, ROE/ROIC, size and SIC.
// Where a market input is not connected (beta, peer multiples), the proxy
// is labelled as a proxy, never presented as sourced market data.
const _finite=v=>typeof v==='number'&&isFinite(v);
const _avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
const _median=a=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y);return s[Math.floor(s.length/2)];};
const _stdev=a=>{if(a.length<2)return 0;const m=_avg(a);return Math.sqrt(_avg(a.map(v=>(v-m)**2)));};
const _slope=a=>{ // change per year, least squares on reported points
 const pts=a.map((v,i)=>[i,v]).filter(([,v])=>_finite(v));
 if(pts.length<2)return 0;
 const mx=_avg(pts.map(p=>p[0])),my=_avg(pts.map(p=>p[1]));
 const den=pts.reduce((s,p)=>s+(p[0]-mx)**2,0);
 return den?pts.reduce((s,p)=>s+(p[0]-mx)*(p[1]-my),0)/den:0;
};
const _last=a=>{const v=(a||[]).filter(_finite);return v.length?v.at(-1):null;};
const _p=v=>v==null||!isFinite(v)?'not reported':(v*100).toFixed(1)+'%';
const _x=v=>v==null||!isFinite(v)?'not reported':v.toFixed(2)+'x';
const _factor=(factor,observation,effect)=>({factor,observation,effect});

export function companyFactorProfile(h={}){
 const rev=(h.revenue||[]).filter(v=>_finite(v)&&v>0),n=rev.length;
 const ratioSeries=(arr,allowNegative=false,field=null)=>(h.revenue||[]).map((r,i)=>{
  if(field&&h.estimated?.[field]?.[i])return null; // estimates are not evidence
  const v=arr?.[i];
  if(!_finite(v)||!_finite(r)||r<=0)return null;
  if(!allowNegative&&v<=0)return null;
  return v/r;
 }).filter(v=>v!=null);
 const growthRates=[];
 for(let i=1;i<(h.revenue||[]).length;i++){
  const prev=h.revenue[i-1],cur=h.revenue[i];
  if(_finite(prev)&&_finite(cur)&&prev>0&&cur>0){
   const g=cur/prev-1;
   // A flagged reporting-basis change (standalone to consolidated) is not
   // organic growth and must not drive the growth assumption.
   if(h.basisChange&&i===(h.revenue.length-1)&&Math.abs(g)>0.5)continue;
   growthRates.push(g);
  }
 }
 const cagr=h.basisChange&&growthRates.length
  ?Math.pow(growthRates.reduce((a,g)=>a*(1+g),1),1/growthRates.length)-1
  :n>1?Math.pow(rev[n-1]/rev[0],1/(n-1))-1:0.05;
 const recentGrowth=h.basisChange?cagr:n>2?Math.pow(rev[n-1]/rev[n-3],0.5)-1:cagr;
 const latestGrowth=growthRates.length?growthRates.at(-1):cagr;
 const priorGrowth=growthRates.length>1?_avg(growthRates.slice(0,-1)):cagr;
 const acceleration=latestGrowth-priorGrowth;
 const growthVolatility=_stdev(growthRates);
 const margins=ratioSeries(h.ebit,true,'ebit');
 const marginTrend=_slope(margins);
 const marginVolatility=_stdev(margins);
 const capexRatios=ratioSeries(h.capex,false,'capex');
 const daRatios=ratioSeries(h.da,false,'da');
 const capexTrend=_slope(capexRatios);
 const daTrend=_slope(daRatios);
 const latestCapexPct=capexRatios.length?capexRatios.at(-1):null;
 const medianCapexPct=_median(capexRatios);
 const capexExpansion=latestCapexPct!=null&&medianCapexPct>0?latestCapexPct/medianCapexPct-1:0;
 const capexToDa=latestCapexPct!=null&&daRatios.length&&daRatios.at(-1)>0?latestCapexPct/daRatios.at(-1):null;
 // FCF conversion: reported operating cash flow less capex, over net income.
 // Without a cash-flow series, a labelled proxy from EBIT, tax, D&A, capex.
 const taxForProxy=_finite(h.taxRate)?h.taxRate:0.21;
 const fcfConversions=[];
 (h.revenue||[]).forEach((r,i)=>{
  const ni=h.netIncome?.[i],capex=h.capex?.[i];
  if(!_finite(ni)||ni<=0||!_finite(capex))return;
  if(h.estimated?.capex?.[i]||h.estimated?.cfo?.[i])return;
  if(_finite(h.cfo?.[i]))fcfConversions.push((h.cfo[i]-capex)/ni);
  else if(_finite(h.ebit?.[i])&&_finite(h.da?.[i]))
   fcfConversions.push((h.ebit[i]*(1-taxForProxy)+h.da[i]-capex)/ni);
 });
 const fcfConversion=_median(fcfConversions.slice(-3));
 const fcfConversionReported=(h.cfo||[]).some(_finite);
 const ebitdaLatest=(_last(h.ebit)||0)+(_last(h.da)||0);
 const netDebt=_finite(h.netDebt)?h.netDebt:0;
 const grossDebt=_finite(h.debt)?Math.max(h.debt,0):Math.max(netDebt,0);
 const leverage=ebitdaLatest>0?netDebt/ebitdaLatest:null;
 const debtToEquity=_finite(h.equity)&&h.equity>0?grossDebt/h.equity:null;
 const interestCoverage=_finite(h.interest?.at?.(-1))&&h.interest.at(-1)>0&&_last(h.ebit)!=null
  ?_last(h.ebit)/h.interest.at(-1):null;
 const roe=_finite(h.roe)?h.roe:(_finite(h.equity)&&h.equity>0&&_last(h.netIncome)!=null?_last(h.netIncome)/h.equity:null);
 const investedCapital=(_finite(h.equity)?h.equity:0)+Math.max(netDebt,0);
 const roic=investedCapital>0&&_last(h.ebit)!=null?_last(h.ebit)*(1-taxForProxy)/investedCapital:null;
 const revenueLatest=n?rev[n-1]:null;
 const marketCap=h.price&&h.shares?h.price*h.shares:null;
 // Size/maturity: revenue USD m on a log scale. USD 1bn is young, USD 500bn mature.
 const maturity=revenueLatest?clamp((Math.log10(revenueLatest)-3)/3,0,1):0.5;
 const sectorText=((h.sector||'')+' '+(h.sic||'')).toLowerCase();
 const sectorRisk=/bank|insurance|credit|depository/.test(sectorText)?0.1
  :/oil|gas|mining|steel|chemical|commodit|airline|auto/.test(sectorText)?0.18
  :/software|semiconductor|internet|biotech|pharma/.test(sectorText)?0.12
  :/utility|electric|gas distribution|food|beverage|retail/.test(sectorText)?-0.08:0;
 const sectorLabel=h.sector||(h.sic?`SIC ${h.sic}`:'sector not reported');
 // Beta: use a supplied market beta when present. Otherwise a labelled
 // proxy from sector, leverage, earnings/growth volatility, size and quality.
 const betaProxy=!_finite(h.beta);
 const beta=_finite(h.beta)?clamp(h.beta,0.3,2.5):clamp(
  0.82+sectorRisk
  +clamp((leverage??0)*0.09,-0.08,0.42)
  +clamp(growthVolatility*1.1,0,0.22)
  +clamp(marginVolatility*1.4,0,0.18)
  +(1-maturity)*0.14
  -clamp(((roe??0.1)-0.1)*0.35,-0.05,0.12)
  -clamp(((fcfConversion??0.7)-0.7)*0.08,-0.04,0.06),0.45,1.9);
 const riskFreeRate=_finite(h.riskFreeRate)?h.riskFreeRate:0.043;
 const equityRiskPremium=_finite(h.equityRiskPremium)?h.equityRiskPremium:0.05;
 const costEquity=clamp(riskFreeRate+beta*equityRiskPremium,0.055,0.17);
 const creditSpread=clamp(0.008+Math.max(leverage??0,0)*0.011+(interestCoverage!=null&&interestCoverage<3?0.02:0),0.005,0.06);
 const costDebtPreTax=riskFreeRate+creditSpread;
 // Effective tax from reported tax expense / pre-tax income when available.
 const taxRates=[];
 (h.revenue||[]).forEach((_,i)=>{
  const tax=h.taxExpense?.[i],pretax=h.pretaxIncome?.[i];
  if(_finite(tax)&&_finite(pretax)&&pretax>0)taxRates.push(clamp(tax/pretax,0,0.4));
 });
 const taxRate=_finite(h.taxRate)?h.taxRate:(_median(taxRates.slice(-3))??0.21);
 const costDebtAfterTax=costDebtPreTax*(1-taxRate);
 const equityWeight=marketCap&&marketCap+grossDebt>0?marketCap/(marketCap+grossDebt):0.85;
 const debtWeight=1-equityWeight;
 const wacc=clamp(equityWeight*costEquity+debtWeight*costDebtAfterTax,0.045,0.16);
 const terminalGrowth=clamp(0.016+clamp(recentGrowth,0,0.2)*0.035-maturity*0.004+sectorRisk*0.01,0.012,0.03);
 // Working capital: reported levels when available, else labelled proxy.
 const wcLevels=(h.revenue||[]).map((_,i)=>{
  if(_finite(h.workingCapital?.[i]))return h.workingCapital[i];
  if(_finite(h.currentAssets?.[i])&&_finite(h.currentLiabilities?.[i]))
   return h.currentAssets[i]-h.currentLiabilities[i];
  return null;
 });
 const wcIntensities=[];
 for(let i=1;i<wcLevels.length;i++){
  const dRev=(h.revenue[i]||0)-(h.revenue[i-1]||0);
  if(_finite(wcLevels[i])&&_finite(wcLevels[i-1])&&dRev>0)
   wcIntensities.push(clamp((wcLevels[i]-wcLevels[i-1])/dRev,-0.1,0.3));
 }
 const wcReported=wcIntensities.length>0;
 const wcPct=wcReported?clamp(_median(wcIntensities),0,0.08)
  :clamp(0.025-clamp(((fcfConversion??0.7)-0.7)*0.02,-0.01,0.015)+clamp(capexExpansion*0.008,-0.005,0.01),0.003,0.05);
 const payoutRatios=[];
 (h.revenue||[]).forEach((_,i)=>{
  const div=h.dividends?.[i],ni=h.netIncome?.[i];
  if(_finite(div)&&div>=0&&_finite(ni)&&ni>0)payoutRatios.push(clamp(div/ni,0,1));
 });
 const payoutReported=payoutRatios.length>0;
 const dividendPayout=payoutReported?clamp(_median(payoutRatios.slice(-3)),0,0.9):0.15;
 // Quality score drives the own-multiple haircut: stronger growth, margin,
 // ROE and cash conversion earn a smaller haircut; leverage and volatility
 // earn a larger one. This is why same-sector multiples differ.
 const latestMargin=margins.length?margins.at(-1):null;
 const quality=clamp(
  clamp(recentGrowth,-0.05,0.3)*0.55+clamp(latestMargin??0.1,-0.1,0.5)*0.45
  +clamp(roe??0.1,-0.1,0.6)*0.22+clamp(fcfConversion??0.7,-0.5,1.5)*0.09
  -clamp(Math.max(leverage??0,0)*0.018,0,0.09)-growthVolatility*0.35-marginVolatility*0.3,0,0.45);
 const multipleHaircut=clamp(0.18-quality*0.28,0.05,0.18);
 return{revenueLatest,marketCap,cagr,recentGrowth,latestGrowth,priorGrowth,acceleration,
  growthRates,growthVolatility,margins,marginTrend,marginVolatility,latestMargin,
  capexRatios,daRatios,capexTrend,daTrend,latestCapexPct,medianCapexPct,capexExpansion,capexToDa,
  fcfConversion,fcfConversionReported,ebitdaLatest,netDebt,grossDebt,leverage,debtToEquity,
  interestCoverage,roe,roic,maturity,sectorLabel,sectorRisk,beta,betaProxy,riskFreeRate,
  equityRiskPremium,costEquity,creditSpread,costDebtPreTax,costDebtAfterTax,taxRate,taxRates,
  equityWeight,debtWeight,wacc,terminalGrowth,wcPct,wcReported,dividendPayout,payoutReported,
  quality,multipleHaircut};
}

export function deriveAssumptions(h,horizonInput=1){
 // h: arrays oldest..newest, USD m. Company-specific, evidence based.
 const hp=horizonProfile(typeof horizonInput==='object'&&horizonInput!==null?horizonInput.horizon:horizonInput);
 const horizon=hp.horizon;
 const f=companyFactorProfile(h);
 const rev=(h.revenue||[]).filter(v=>_finite(v)&&v>0),n=rev.length;
 const growthRange=f.growthRates.length?[Math.min(...f.growthRates),Math.max(...f.growthRates)]:null;
 const baseGrowth=clamp(hp.recentWeight*f.recentGrowth+(1-hp.recentWeight)*f.cagr,-0.05,0.35);
 // Company-specific growth adjustments, each shown in the factor table.
 const accelAdj=clamp(f.acceleration*0.18,-0.02,0.02)*(horizon===1?1:0.6);
 const expansionAdj=clamp(f.capexExpansion*0.012,-0.008,0.015)*((f.fcfConversion??0.7)>0.5?1:0.5);
 const leverageAdj=f.leverage!=null&&f.leverage>3?-0.01:f.leverage!=null&&f.leverage>2?-0.005:0;
 const sizeAdj=-f.maturity*0.006;
 const volatilityAdj=-clamp(f.growthVolatility*0.06,0,0.012);
 const marginTrendAdj=clamp(f.marginTrend*0.25,-0.008,0.008);
 const companyGrowth=clamp(baseGrowth+accelAdj+expansionAdj+leverageAdj+sizeAdj+volatilityAdj+marginTrendAdj,-0.05,0.35);
 let growth=companyGrowth+(f.terminalGrowth-companyGrowth)*hp.growthFade;
 if(growthRange&&horizon===1)growth=clamp(growth,growthRange[0],growthRange[1]);
 const growthEvidenceRange=growthRange?[Math.min(growthRange[0],growth),Math.max(growthRange[1],growth)]:null;
 const margins=f.margins;
 const w=margins.map((_,i)=>Math.pow(1.8,i));
 const recentMargin=margins.length?margins.reduce((a,b,i)=>a+b*w[i],0)/w.reduce((a,b)=>a+b,0):0.15;
 const longRunMargin=margins.length?_avg(margins):recentMargin;
 // Margin follows this company's trend near term, then mean-reverts.
 const trendMargin=recentMargin+clamp(f.marginTrend,-0.03,0.03)*(horizon===1?0.7:0.35);
 const scaleAdj=clamp((f.latestGrowth||0)*0.03,-0.005,0.01);
 const capexDrag=-clamp(Math.max(f.capexExpansion,0)*0.008,0,0.01);
 let margin=trendMargin+(longRunMargin-trendMargin)*hp.marginMeanReversion+scaleAdj+capexDrag;
 if(margins.length)margin=clamp(margin,Math.min(...margins),Math.max(...margins));
 const tax=f.taxRate;
 const eps=h.eps?.at(-1),ebitda=f.ebitdaLatest,mcap=f.marketCap;
 const keep=1-f.multipleHaircut;
 const ownPe=eps>0&&h.price?clamp(h.price/eps*keep,5,60):20;
 const ownEvEbitda=mcap&&ebitda>0?clamp((mcap+f.netDebt)/ebitda*keep,4,40):15;
 const ownEvSales=mcap&&rev.length?clamp((mcap+f.netDebt)/rev[n-1]*keep,0.5,15):3;
 const ownPb=mcap&&h.equity>0?clamp(mcap/h.equity*keep,0.5,20):2;
 const adjMultiple=v=>+(v*hp.multipleFactor).toFixed(4);
 const capexRatios=f.capexRatios,daRatios=f.daRatios;
 const medianCapexPct=f.medianCapexPct??0.04;
 const daPct=daRatios.length?clamp(daRatios.at(-1)+f.daTrend*0.5,Math.min(...daRatios),Math.max(...daRatios)):0.03;
 const capexBase=clamp(medianCapexPct+clamp(f.capexTrend,-0.02,0.02)*0.7
  +clamp(f.latestGrowth,0,0.25)*0.02,-0.0,0.3);
 let capexPct=capexBase+(daPct-capexBase)*hp.capexToDepreciation;
 const capexEvidenceRange=capexRatios.length?[Math.min(Math.min(...capexRatios),capexPct),Math.max(Math.max(...capexRatios),capexPct)]:null;
 const multipleRange=(adjusted,own)=>[+(adjusted*0.8333).toFixed(4),+(own/keep).toFixed(4)];
 const hb=txt=>` Horizon basis (${hp.label}): ${txt}`;
 const signed=v=>(v>=0?'+':'')+(v*100).toFixed(1)+'pp';
 const growthFactors=[
  _factor('Revenue trend',`CAGR ${_p(f.cagr)}, recent 2y ${_p(f.recentGrowth)}, latest year ${_p(f.latestGrowth)}`,`Blended base ${_p(baseGrowth)}`),
  _factor('Acceleration',`Latest growth vs prior average ${signed(f.acceleration)}`,`${signed(accelAdj)} to growth`),
  _factor('Expansion capex',`Latest capex/revenue ${_p(f.latestCapexPct)} vs median ${_p(f.medianCapexPct)}, capex/D&A ${_x(f.capexToDa)}`,`${signed(expansionAdj)} to growth`),
  _factor('FCF conversion',`${f.fcfConversionReported?'Reported FCF':'Proxy FCF'} / net income ${_x(f.fcfConversion)}`,(f.fcfConversion??0.7)>0.5?'Expansion is cash-backed, full credit':'Weak conversion, expansion credit halved'),
  _factor('Size and maturity',`Revenue ${h.currency||'USD'} ${f.revenueLatest?Math.round(f.revenueLatest).toLocaleString('en-US'):'n/a'}${h.unit==='crore'?' crore':'m'}, maturity ${(f.maturity*100).toFixed(0)}%`,`${signed(sizeAdj)} size drag`),
  _factor('Leverage',`Net debt/EBITDA ${_x(f.leverage)}`,leverageAdj?`${signed(leverageAdj)} for leverage above 2x`:'No leverage drag'),
  _factor('Growth volatility',`Std dev of reported growth ${_p(f.growthVolatility)}`,`${signed(volatilityAdj)} uncertainty haircut`),
  _factor('Margin trend',`EBIT margin slope ${signed(f.marginTrend)} a year`,`${signed(marginTrendAdj)} operating leverage signal`)];
 const marginFactors=[
  _factor('Margin history',`Recent weighted ${_p(recentMargin)}, long-run ${_p(longRunMargin)}, range ${margins.length?_p(Math.min(...margins))+' to '+_p(Math.max(...margins)):'not reported'}`,'Anchors selected margin inside reported range'),
  _factor('Margin trend',`Slope ${signed(f.marginTrend)} a year, volatility ${_p(f.marginVolatility)}`,horizon===1?'Near-term margin follows trend':'Trend fades into mean reversion'),
  _factor('Scale',`Latest revenue growth ${_p(f.latestGrowth)}`,`${signed(scaleAdj)} scale effect`),
  _factor('Expansion cost',`Capex expansion vs median ${signed(f.capexExpansion)}`,`${signed(capexDrag)} near-term margin drag`)];
 const capexFactors=[
  _factor('Capex intensity trend',`Median ${_p(medianCapexPct)}, latest ${_p(f.latestCapexPct)}, slope ${signed(f.capexTrend)} a year`,'Selected capex follows this company trend, not sector average'),
  _factor('Expansion phase',`Capex/D&A ${_x(f.capexToDa)}`,f.capexToDa>1.3?'Investing above depreciation, expansion phase':'Capex near depreciation, maintenance phase'),
  _factor('Growth link',`Latest revenue growth ${_p(f.latestGrowth)}`,'Faster growth needs more capex intensity')];
 const waccFactors=[
  _factor('Beta',f.betaProxy?`Beta proxy ${_x(f.beta)} from sector (${f.sectorLabel}), leverage, volatility, size and quality. Not a market beta.`:`Market beta supplied ${_x(f.beta)}`,`Cost of equity ${_p(f.costEquity)} by CAPM`),
  _factor('CAPM inputs',`Risk-free ${_p(f.riskFreeRate)}, equity risk premium ${_p(f.equityRiskPremium)}`,'Disclosed starting inputs, analyst can replace'),
  _factor('Leverage',`Net debt/EBITDA ${_x(f.leverage)}, debt/equity ${_x(f.debtToEquity)}, interest cover ${_x(f.interestCoverage)}`,`Credit spread ${_p(f.creditSpread)}, after-tax cost of debt ${_p(f.costDebtAfterTax)}`),
  _factor('Capital structure',`Equity weight ${_p(f.equityWeight)}, debt weight ${_p(f.debtWeight)} at market cap and gross debt`,'WACC weights are this company structure'),
  _factor('Quality',`ROE ${_p(f.roe)}, ROIC ${_p(f.roic)}, FCF conversion ${_x(f.fcfConversion)}`,'Stronger quality lowers beta proxy')];
 const multipleFactors=ownLabel=>[
  _factor('Own current multiple',ownLabel,'Starting point is where this stock trades, not a sector generic'),
  _factor('Quality haircut',`Quality score ${f.quality.toFixed(2)} from growth ${_p(f.recentGrowth)}, margin ${_p(f.latestMargin)}, ROE ${_p(f.roe)}, FCF conversion ${_x(f.fcfConversion)}`,`Haircut ${_p(f.multipleHaircut)} instead of a fixed 10%`),
  _factor('Risk',`Leverage ${_x(f.leverage)}, growth volatility ${_p(f.growthVolatility)}`,'Higher leverage or volatility widens the haircut')];
 const common={horizon,horizonBasis:hp.basis};
 return{
  growth:{value:+growth.toFixed(4),factors:growthFactors,evidence:`Company-specific growth: CAGR ${_p(f.cagr)} over ${n} years, recent 2y ${_p(f.recentGrowth)}, acceleration ${signed(f.acceleration)}, expansion capex and size/leverage/volatility adjustments give ${_p(companyGrowth)} before horizon fade.`+hb(horizon===1?`near-term growth weights recent years most (${Math.round(hp.recentWeight*100)}% recent), with company factor adjustments.`:`growth is faded ${Math.round(hp.growthFade*100)}% of the way from company growth ${_p(companyGrowth)} toward terminal growth ${_p(f.terminalGrowth)}.`),confidence:horizonConfidence(n>=5?'Medium':'Low',horizon),range:growthEvidenceRange,...common},
  ebitMargin:{value:+margin.toFixed(4),factors:marginFactors,evidence:`Company margin: recent weighted ${_p(recentMargin)}, long-run ${_p(longRunMargin)}, trend ${signed(f.marginTrend)} a year.`+hb(horizon===1?'near-term margin follows this company trend and scale.':`margin is mean-reverted ${Math.round(hp.marginMeanReversion*100)}% toward the long-run average.`),confidence:horizonConfidence(margins.length>=5?'Medium':'Low',horizon),range:margins.length?[Math.min(...margins),Math.max(...margins)]:null,...common},
  taxRate:{value:+tax.toFixed(4),factors:[_factor('Effective tax',f.taxRates.length?`Reported tax/pre-tax median ${_p(tax)}`:'Tax expense not reported, statutory starting point used','Company rate where reported, otherwise disclosed fallback')],evidence:(f.taxRates.length?'Median reported effective tax rate from filing.':'Latest effective rate not reported, US statutory starting point. Analyst to confirm.')+hb('tax rate held at company reported or statutory rate.'),confidence:f.taxRates.length?'Medium':'Low',range:[Math.max(0,tax-0.05),Math.min(0.4,tax+0.05)],...common},
  capexPct:{value:+capexPct.toFixed(4),factors:capexFactors,evidence:(capexRatios.length?`Company capex: median ${_p(medianCapexPct)}, latest ${_p(f.latestCapexPct)}, trend ${signed(f.capexTrend)} a year, depreciation ${_p(daPct)}.`:'Capex was not reported in the filing history used here, so a low-confidence starting point is used and disclosed.')+hb(horizon===1?'near-term capex follows reported intensity and trend.':`capex intensity moves ${Math.round(hp.capexToDepreciation*100)}% toward depreciation.`),confidence:horizonConfidence(capexRatios.length?'Medium':'Low',horizon),range:capexEvidenceRange,...common},
  daPct:{value:+daPct.toFixed(4),factors:[_factor('Depreciation trend',daRatios.length?`Latest ${_p(daRatios.at(-1))}, slope ${signed(f.daTrend)} a year`:'Depreciation not reported','Selected inside reported range where available')],evidence:(daRatios.length?'Latest reported depreciation and amortisation to revenue, trend adjusted inside reported range. Missing filing years are excluded, not treated as zero.':'Depreciation was not reported in the filing history used here, so a low-confidence starting point is used and disclosed. It is not presented as a historical ratio.')+hb('depreciation intensity held stable; capex converges toward it.'),confidence:horizonConfidence(daRatios.length?'Medium':'Low',horizon),range:daRatios.length?[Math.min(...daRatios),Math.max(...daRatios)]:null,...common},
  wcPct:{value:+f.wcPct.toFixed(4),factors:[_factor('Working capital',f.wcReported?'Reported working-capital change per revenue increase':'Not reported, proxy from FCF conversion and capex expansion',f.wcReported?'Company reported intensity':'Labelled proxy, analyst to confirm from cash-flow statement')],evidence:(f.wcReported?'Median reported working-capital investment per unit of revenue increase.':'Working capital not reported in the data used here. Proxy from this company FCF conversion and capex expansion. Confirm from cash flow statement.')+hb('working capital intensity held stable.'),confidence:f.wcReported?'Medium':'Low',range:[0,Math.max(0.05,f.wcPct+0.02)],...common},
  wacc:{value:+f.wacc.toFixed(4),factors:waccFactors,evidence:`Company WACC build: ${f.betaProxy?'beta proxy':'market beta'} ${_x(f.beta)}, cost of equity ${_p(f.costEquity)}, after-tax cost of debt ${_p(f.costDebtAfterTax)}, equity weight ${_p(f.equityWeight)}.`+hb('WACC is held stable across horizons for this company. A longer target is not flattered by lowering the discount rate; only confidence falls.'),confidence:'Low',range:[Math.max(0.04,f.wacc-0.015),Math.min(0.16,f.wacc+0.015)],...common},
  costEquity:{value:+f.costEquity.toFixed(4),factors:waccFactors.slice(0,2),evidence:`CAPM: risk-free ${_p(f.riskFreeRate)} plus ${f.betaProxy?'beta proxy':'beta'} ${_x(f.beta)} times equity risk premium ${_p(f.equityRiskPremium)}.`+hb('cost of equity held stable across horizons, like WACC.'),confidence:'Low',range:[Math.max(0.04,f.costEquity-0.015),Math.min(0.18,f.costEquity+0.015)],...common},
  terminalGrowth:{value:+f.terminalGrowth.toFixed(4),factors:[_factor('Maturity and sector',`Revenue maturity ${(f.maturity*100).toFixed(0)}%, sector ${f.sectorLabel}, recent growth ${_p(f.recentGrowth)}`,'Larger, mature companies get lower terminal growth')],evidence:`Company terminal growth ${_p(f.terminalGrowth)} from size, maturity, sector and recent growth, below WACC.`+hb(horizon===1?'terminal growth matters less for a 1-year target.':`growth fades toward this company terminal rate over ${horizon} years.`),confidence:horizonConfidence('Medium',horizon),range:[Math.max(0.008,f.terminalGrowth-0.007),Math.min(0.035,f.terminalGrowth+0.007)],...common},
  exitMultiple:{value:+adjMultiple(ownEvEbitda).toFixed(1),factors:multipleFactors(`Own EV/EBITDA before haircut ${_x(mcap&&ebitda>0?(mcap+f.netDebt)/ebitda:null)}`),evidence:`Company own current EV/EBITDA at market price, quality haircut ${_p(f.multipleHaircut)}. Not a peer median, replace with sourced peers when available.`+hb(horizon===1?'near-term multiple stays close to where the stock trades today.':`multiple normalised to ${Math.round(hp.multipleFactor*100)}% of current own multiple.`),confidence:horizonConfidence('Medium',horizon),range:multipleRange(adjMultiple(ownEvEbitda),ownEvEbitda),...common},
  peMultiple:{value:+adjMultiple(ownPe).toFixed(1),factors:multipleFactors(`Own P/E before haircut ${_x(eps>0&&h.price?h.price/eps:null)}`),evidence:`Company own current P/E at market price, quality haircut ${_p(f.multipleHaircut)}. Generic 20x would ignore this company growth, margin and ROE. Replace with sourced peer median when available.`+hb(horizon===1?'near-term P/E stays close to where the stock trades today.':`P/E normalised to ${Math.round(hp.multipleFactor*100)}% of current own P/E.`),confidence:horizonConfidence('Medium',horizon),range:multipleRange(adjMultiple(ownPe),ownPe),...common},
  pbMultiple:{value:+adjMultiple(ownPb).toFixed(2),factors:multipleFactors(`Own P/B before haircut ${_x(mcap&&h.equity>0?mcap/h.equity:null)}, ROE ${_p(f.roe)}`),evidence:`Company own current P/B, quality haircut ${_p(f.multipleHaircut)}. Replace with sourced peer median when available.`+hb(horizon===1?'near-term P/B stays close to today.':`P/B normalised to ${Math.round(hp.multipleFactor*100)}% of current own P/B.`),confidence:horizonConfidence('Medium',horizon),range:multipleRange(adjMultiple(ownPb),ownPb),...common},
  evSalesMultiple:{value:+adjMultiple(ownEvSales).toFixed(2),factors:multipleFactors(`Own EV/Sales before haircut ${_x(mcap&&rev.length?(mcap+f.netDebt)/rev[n-1]:null)}`),evidence:`Company own current EV/Sales, quality haircut ${_p(f.multipleHaircut)}. Replace with sourced peer median when available.`+hb(horizon===1?'near-term EV/Sales stays close to today.':`EV/Sales normalised to ${Math.round(hp.multipleFactor*100)}% of current own multiple.`),confidence:horizonConfidence('Medium',horizon),range:multipleRange(adjMultiple(ownEvSales),ownEvSales),...common},
  dividendPayout:{value:+f.dividendPayout.toFixed(4),factors:[_factor('Dividend history',f.payoutReported?`Reported dividends/net income median ${_p(f.dividendPayout)}`:'Dividends not reported in data used here',f.payoutReported?'Company payout history':'Low-confidence placeholder, confirm from filing')],evidence:(f.payoutReported?'Median reported dividend payout from filing history.':'Share of net income paid as dividends not reported here. Confirm from filing.')+hb('payout held stable; confirm against filing.'),confidence:f.payoutReported?'Medium':'Low',range:[0,Math.min(0.9,Math.max(0.6,f.dividendPayout+0.2))],...common}};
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
 const rating=ret12==null?null:ret12>0.15?'Buy':ret12<0?'Sell':'Hold';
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
// Buy-side internal stance. This is NOT a published rating: it is the
// portfolio decision language an investment committee uses (initiate, watch,
// avoid), driven by annualised expected return AND downside to the bear
// case, because a buy-side team owns the loss, not just the forecast.
export function buySideStance(valuation,bear,price){
 if(!valuation||valuation.sanity||!isFinite(valuation.annualised)||!price)
  return{stance:'No decision yet',reason:'Model value is too far from price to size a position. Reconcile market-implied expectations first.'};
 const bearValue=bear&&(isFinite(bear.pv)?bear.pv:bear.target);const downside=isFinite(bearValue)?bearValue/price-1:null;
 const ann=valuation.annualised;
 if(ann>=0.10&&(downside==null||downside>-0.30))
  return{stance:'Candidate to initiate or add',downside,reason:`Annualised expected return ${pct(ann)} with bear-case downside ${pct(downside)} clears a normal hurdle rate if sizing respects the downside.`};
 if(ann>=0.05&&(downside==null||downside>-0.40))
  return{stance:'Watch, starter size only',downside,reason:`Annualised expected return ${pct(ann)} is positive but not enough compensation for bear-case downside ${pct(downside)} at full size.`};
 if(ann<0||(downside!=null&&downside<=-0.40))
  return{stance:'Avoid, or trim if held',downside,reason:`Annualised expected return ${pct(ann)} and bear-case downside ${pct(downside)} do not compensate the portfolio for the risk.`};
 return{stance:'Watch, no position',downside,reason:`Annualised expected return ${pct(ann)} is below a normal hurdle rate. Wait for a better entry price or stronger evidence.`};
}

// Spec decision engine (Buy_vs_Sell_Side_Agent_Spec.docx sections 6-7).
export const DECISION_DEFAULTS={hurdleAnnual:0.15,minUpsideDownside:2,shortAnnual:-0.10,
 scenarioProbabilities:{bear:0.25,base:0.50,bull:0.25},riskBudgetNav:0.005,maxPositionNav:0.05};
export function normaliseScenarioProbabilities(input){
 const d=DECISION_DEFAULTS.scenarioProbabilities;
 const raw={bear:input?.bear??d.bear,base:input?.base??d.base,bull:input?.bull??d.bull};
 // Accept percentages (25) or fractions (0.25).
 for(const k in raw)if(raw[k]>1)raw[k]/=100;
 const total=raw.bear+raw.base+raw.bull;
 if(![raw.bear,raw.base,raw.bull].every(v=>isFinite(v)&&v>=0)||total<=0)
  return{probabilities:{...d},total:1,valid:false};
 return{probabilities:raw,total,valid:Math.abs(total-1)<0.001};
}
export function scenarioAnalysis({valuation,bear,bull,price,horizon=1,probabilities,config={}}){
 const cfg={...DECISION_DEFAULTS,...config};
 const norm=normaliseScenarioProbabilities(probabilities||cfg.scenarioProbabilities);
 const p=norm.probabilities;
 const rows=[
  {name:'Bear',value:bear?.target,presentValue:bear?.pv,probability:p.bear},
  {name:'Base',value:valuation?.target,presentValue:valuation?.pv,probability:p.base},
  {name:'Bull',value:bull?.target,presentValue:bull?.pv,probability:p.bull}];
 const weightedValue=rows.reduce((a,r)=>a+(isFinite(r.value)?r.value*r.probability:0),0);
 const weightedPresentValue=rows.reduce((a,r)=>a+(isFinite(r.presentValue)?r.presentValue*r.probability:0),0);
 const expectedReturn=price>0?weightedValue/price-1:null;
 const annualisedExpected=price>0&&weightedValue>0?Math.pow(weightedValue/price,1/horizon)-1:null;
 const upside=bull?.target/price-1,downside=bear?.target/price-1;
 const upsideDownside=downside<0&&upside>0?upside/Math.abs(downside):(downside>=0?Infinity:0);
 return{rows,probabilities:p,probabilityTotal:norm.total,probabilitiesValid:norm.valid,
  weightedValue,weightedPresentValue,expectedReturn,annualisedExpected,upside,downside,upsideDownside,config:cfg};
}
export function buyDecision({valuation,bear,bull,price,horizon=1,probabilities,config={},sellRating}){
 const sc=scenarioAnalysis({valuation,bear,bull,price,horizon,probabilities,config});
 const cfg=sc.config;let call='Pass',conviction='Low',reason='';
 if(!sc.probabilitiesValid){reason='Scenario probabilities do not total 100%. Fix them before a capital decision.';}
 else if(valuation?.sanity){reason='Model value is more than 40% from price. Pass until market-implied expectations are reconciled in writing.';}
 else if(sc.annualisedExpected>cfg.hurdleAnnual&&sc.upsideDownside>=cfg.minUpsideDownside){
  call='Long';conviction=sc.annualisedExpected>cfg.hurdleAnnual*1.5&&sc.upsideDownside>=3?'High':'Medium';
  reason=`Probability-weighted annualised return ${pct(sc.annualisedExpected)} clears the ${pct(cfg.hurdleAnnual)} hurdle and upside/downside is ${fmt(sc.upsideDownside,1)} to 1, at or above the ${cfg.minUpsideDownside} to 1 rule.`;
 }else if(sc.annualisedExpected<cfg.shortAnnual&&sc.downside<0){
  call='Short';conviction=sc.annualisedExpected<cfg.shortAnnual*1.5?'Medium':'Low';
  reason=`Probability-weighted annualised return ${pct(sc.annualisedExpected)} is clearly negative. Borrow cost, availability and squeeze risk are not in the fact pack and must be checked before dealing.`;
 }else{
  reason=`Pass by rule: probability-weighted annualised return ${pct(sc.annualisedExpected)} against a ${pct(cfg.hurdleAnnual)} hurdle, upside/downside ${isFinite(sc.upsideDownside)?fmt(sc.upsideDownside,1)+' to 1':'not meaningful because bear value is above price'} against a ${cfg.minUpsideDownside} to 1 minimum.`;
 }
 const bearDownsideToday=bear&&price>0?(isFinite(bear.pv)?bear.pv:bear.target)/price-1:null;
 let indicativeSizeNav=0;
 if(call==='Long'&&bearDownsideToday<0)indicativeSizeNav=Math.min(cfg.maxPositionNav,cfg.riskBudgetNav/Math.abs(bearDownsideToday));
 if(call==='Short')indicativeSizeNav=Math.min(0.02,cfg.riskBudgetNav/Math.max(0.10,Math.abs(sc.upside||0.25)));
 const differs=(sellRating==='Buy'&&call!=='Long')||(sellRating==='Sell'&&call==='Long')||(sellRating==='Hold'&&call!=='Pass');
 return{call,conviction,reason,indicativeSizeNav,bearDownsideToday,scenarios:sc,
  entryPrice:price,exitLevels:{bear:bear?.target,base:valuation?.target,bull:bull?.target},
  callDifference:differs?`Sell-side rating is ${sellRating} on 12-month return, buy-side call is ${call} on probability-weighted return over ${horizon} year(s), the hurdle and upside/downside. Different questions can give different calls.`:null};
}
export function buildFactPack(company,prepared){
 const c=company||{};
 return{company:{name:c.name,ticker:c.ticker,sector:c.sector||'Not available',market:c.market||'Not available',
  price:c.price,priceSource:c.priceSource||'Not available',currency:c.currency,unit:c.unit},
  financials:{years:c.years,revenue:c.revenue,ebit:c.ebit,netIncome:c.netIncome,eps:c.eps,shares:c.shares,netDebt:c.netDebt},
  filings:c.filings||[],consensus:c.consensus||null,
  consensusStatus:c.consensus?'Connected':'Not available: no licensed consensus feed is connected.',
  peers:c.peers||null,news:c.news||null,
  staleData:c.dataQuality?.missing?.length?c.dataQuality.missing:[],
  valuation:prepared?{pv:prepared.valuation?.pv,target:prepared.valuation?.target,target12:prepared.valuation?.target12,
   impliedGrowth:prepared.valuation?.impliedGrowth}:null};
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
export function qcReport({company:c,assumptions:assump,values:a,selected:sel,horizon,audience,valuation:v,bear,bull,cover,sections=[],scenarios,decision}){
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
  if(finite(v.tvShare)&&v.tvShare<0)fail('Terminal value share is impossible.','Check terminal growth, WACC and final-year free cash flow.');
  else if(finite(v.tvShare)&&v.tvShare>1)warn('Terminal value is over 100% of enterprise value because forecast-period free cash flow has negative present value.','Show sensitivity and explain the investment phase: capex and working capital above near-term cash generation.');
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

 const expectedRating=v&&finite(v.ret12)?(v.ret12>0.15?'Buy':v.ret12<0?'Sell':'Hold'):null;
 if(audience==='sell'){
  if(!expectedRating)fail('Sell-side rating cannot be set.','A sell-side report needs a price and 12-month target before a Buy, Hold or Sell rating.');
  if(v&&!v.sanity&&v.rating!==expectedRating)fail('Sell-side rating does not match the 12-month return band.','Set rating only from 12-month total return: Buy above 15%, Hold 0% to 15%, Sell below 0%.');
  for(const required of ['key estimates','thesis','company overview','industry','financial analysis','forecasts','valuation','risks','esg','appendix','disclosures'])if(!sections.includes(required))fail(`Sell-side report is missing the ${required} section.`,'Add the missing external-client section before generating.');
  if(sections.includes('sizing'))fail('Sell-side report contains buy-side position sizing.','Remove internal sizing from the external client report.');
 }else if(audience==='buy'){
  if(cover&&!/no published rating/i.test(String(cover.rating||'')))fail('Buy-side memo shows a published rating.','Remove the rating. Buy-side memos show expected return, downside and sizing for the investment committee.');
  for(const required of ['decision','thesis','variant perception','market-implied expectations','business in brief','key drivers','scenarios','catalysts','pre-mortem','position','kill criteria'])if(!sections.includes(required))fail(`Buy-side memo is missing the ${required} section.`,'Add the missing internal investment committee section before generating.');
  if(sections.includes('rating'))fail('Buy-side memo contains a sell-side rating section.','Replace rating with variant view, expected return and downside.');
 }else fail('Report audience is not selected.','Choose sell-side report or buy-side memo.');

 if(scenarios&&!scenarios.probabilitiesValid)fail('Scenario probabilities do not total 100%.','Edit bear, base and bull probabilities so they total exactly 100%.');
 if(audience==='buy'&&decision&&!['Long','Short','Pass'].includes(decision.call))fail('Buy-side call is not Long, Short or Pass.','Apply the decision rules: hurdle, upside/downside, then Pass.');
 if(!c?.consensus)warn('Consensus data is not available.','State missing consensus in the report. Do not invent a consensus gap.');
 if(c?.dataQuality?.missing?.length)warn('Stale or missing data: '+c.dataQuality.missing.join(', ')+'.','Flag it visibly in the report appendix.');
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

// Scenario / sensitivity values for a growth and margin shift.
// Trailing multiples (EV/EBITDA, P/E, EV/Sales, P/B) are applied to
// latest actuals in valueCompany, so shifting growth and margin alone
// left a multiples-only valuation completely flat: identical bear,
// base and bull and a sensitivity table of one repeated number. That
// is false precision. A bear growth/margin path means lower forecast
// EBITDA, EPS and sales at the horizon, so each multiple is scaled by
// the forecast-driver ratio that path implies over the horizon. The
// DCF models already move with growth and margin directly; each model
// now reflects the scenario on its own basis, with no double count
// inside any single model. Base values (zero shift) are unchanged.
export function scenarioValues(values,growthDelta=0,marginDelta=0,horizon=1){
 const h=clamp(Math.round(+horizon)||1,1,10);
 const g=values.growth,m=values.ebitMargin,da=values.daPct||0;
 const revFactor=Math.pow((1+g+growthDelta)/Math.max(0.5,1+g),h);
 const ebitdaMargin=m+da;
 const ebitdaRatio=ebitdaMargin>0.01
  ?Math.max(0.05,(ebitdaMargin+marginDelta)/ebitdaMargin):1;
 const epsRatio=m>0.01?Math.max(0.05,(m+marginDelta)/m):ebitdaRatio;
 const scale=(v,f)=>typeof v==='number'&&isFinite(v)?+(v*clamp(f,0.4,2.5)).toFixed(4):v;
 return{...values,growth:g+growthDelta,ebitMargin:m+marginDelta,
  exitMultiple:scale(values.exitMultiple,revFactor*ebitdaRatio),
  peMultiple:scale(values.peMultiple,revFactor*epsRatio),
  evSalesMultiple:scale(values.evSalesMultiple,revFactor),
  pbMultiple:scale(values.pbMultiple,Math.sqrt(Math.max(0.05,revFactor)))};
}

// One preparation path for every report. Auto assumptions are reconciled
// first. Manual assumptions are checked exactly as entered and can block.
export function prepareReport({company,assumptions,values,selected,horizon=1,audience='sell',manualKeys=[],scenarioProbabilities,decisionConfig}){
 const reconciliation=reconcileAssumptions({company,assumptions,values,selected,horizon,manualKeys});
 const finalValues=reconciliation.values;
 const sel=(selected||[]).filter(s=>s.on!==false);
 const valuation=reconciliation.valuation||valueCompany(company,finalValues,sel.filter(s=>s.id!=='reverse'),horizon);
 const deltas=scenarioDeltas(horizon);
 const bear=valueCompany(company,scenarioValues(finalValues,-deltas.growthDelta,-deltas.marginDelta,horizon),sel,horizon);
 const bull=valueCompany(company,scenarioValues(finalValues,deltas.growthDelta,deltas.marginDelta,horizon),sel,horizon);
 const rating=audience==='buy'?'No published rating':(valuation.sanity?'Rating withheld, sanity check':(valuation.rating||'Rating unavailable, price missing')+(valuation.rating?' (model implied)':''));
 const cover={rating,price:fmt(company?.price),target:fmt(valuation.target),totalReturn:pct(valuation.totalReturn),annualised:pct(valuation.annualised)};
 const sections=audience==='sell'?['key estimates','thesis','company overview','industry','financial analysis','forecasts','valuation','risks','esg','appendix','disclosures']:['decision','thesis','variant perception','market-implied expectations','business in brief','key drivers','scenarios','catalysts','pre-mortem','position','kill criteria'];
 const sellRatingWord=valuation.rating;
 const decision=buyDecision({valuation,bear,bull,price:company?.price,horizon,probabilities:scenarioProbabilities,config:decisionConfig,sellRating:sellRatingWord});
 const scenarios=decision.scenarios;
 const rawQc=qcReport({company,assumptions,values:finalValues,selected:sel,horizon,audience,valuation,bear,bull,cover,sections,scenarios,decision});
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
  valuation,bear,bull,rating,cover,sections,qc,rawQc,reconciliation,manual,decision,scenarios,factPack:buildFactPack(company,{valuation})};
}
