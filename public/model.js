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
export function deriveAssumptions(h){
 // h: arrays oldest..newest, USD m. Evidence based, mean reverting.
 const rev=h.revenue.filter(v=>v>0), n=rev.length;
 const cagr=n>1?Math.pow(rev[n-1]/rev[0],1/(n-1))-1:0.05;
 const recent=n>2?Math.pow(rev[n-1]/rev[n-3],0.5)-1:cagr;
 const growth=clamp(0.6*recent+0.4*cagr,-0.05,0.25);
 const margins=h.ebit.map((v,i)=>h.revenue[i]?v/h.revenue[i]:null).filter(v=>v!=null);
 const w=margins.map((_,i)=>Math.pow(1.8,i));const margin=margins.length?clamp(margins.reduce((a,b,i)=>a+b*w[i],0)/w.reduce((a,b)=>a+b,0),-0.2,0.6):0.15;
 const tax=h.taxRate??0.21;
 const eps=h.eps?.at(-1), ebitda=(h.ebit?.at(-1)||0)+(h.da?.at(-1)||0);
 const mcap=h.price&&h.shares?h.price*h.shares:null;
 const ownPe=eps>0&&h.price?clamp(h.price/eps*0.9,5,60):20;
 const ownEvEbitda=mcap&&ebitda>0?clamp((mcap+(h.netDebt||0))/ebitda*0.9,4,40):15;
 const ownEvSales=mcap&&rev.length?clamp((mcap+(h.netDebt||0))/rev[n-1]*0.9,0.5,15):3;
 const ownPb=mcap&&h.equity>0?clamp(mcap/h.equity*0.9,0.5,20):2;
 const capexRatios=(h.capex||[]).map((v,i)=>h.revenue[i]?v/h.revenue[i]:null).filter(v=>v!=null).sort((a,b)=>a-b);const capexPct=capexRatios.length?clamp(capexRatios[Math.floor(capexRatios.length/2)],0.005,0.25):0.04;
 const daPct=h.da?.length&&rev.length?clamp(h.da[h.da.length-1]/rev[n-1],0.005,0.2):0.03;
 return{
  growth:{value:+growth.toFixed(4),evidence:`Revenue CAGR ${(cagr*100).toFixed(1)}% over ${n} years, recent 2y ${(recent*100).toFixed(1)}%. Base blends both and fades to terminal growth.`,confidence:n>=5?'Medium':'Low',range:[Math.min(...rev.map((v,i)=>i?v/rev[i-1]-1:0).slice(1)),Math.max(...rev.map((v,i)=>i?v/rev[i-1]-1:0).slice(1))]},
  ebitMargin:{value:+margin.toFixed(4),evidence:`Recency weighted EBIT margin over ${margins.length} years, latest year weighted most, so old low margin years do not drag a structurally improved business. Range ${margins.length?(Math.min(...margins)*100).toFixed(1):'n/a'}% to ${margins.length?(Math.max(...margins)*100).toFixed(1):'n/a'}%.`,confidence:margins.length>=5?'Medium':'Low',range:margins.length?[Math.min(...margins),Math.max(...margins)]:null},
  taxRate:{value:tax,evidence:'Latest effective rate where reported, otherwise US statutory starting point. Analyst to confirm.',confidence:'Low'},
  capexPct:{value:+capexPct.toFixed(4),evidence:'Median capex to revenue over reported years, fading to steady state near depreciation. A one year investment spike is not held forever.',confidence:'Medium'},
  daPct:{value:+daPct.toFixed(4),evidence:'Latest depreciation and amortisation to revenue.',confidence:'Medium'},
  wcPct:{value:0.02,evidence:'Working capital investment as share of revenue increase. Confirm from cash flow statement.',confidence:'Low'},
  wacc:{value:0.09,evidence:'Starting point only. Build from CAPM: risk free rate plus beta times equity risk premium, then target capital structure.',confidence:'Low'},
  costEquity:{value:0.10,evidence:'CAPM starting point. Analyst sets beta and risk free rate.',confidence:'Low'},
  terminalGrowth:{value:0.025,evidence:'Below long run nominal GDP and below WACC.',confidence:'Medium'},
  exitMultiple:{value:+ownEvEbitda.toFixed(1),evidence:'Company own current EV/EBITDA at market price, 10% haircut for cross-check. Not a peer median, replace with sourced peers when available.',confidence:'Medium'},
  peMultiple:{value:+ownPe.toFixed(1),evidence:'Company own current P/E at market price, 10% haircut. Generic 20x would undervalue high multiple compounders. Replace with sourced peer median when available.',confidence:'Medium'},
  pbMultiple:{value:+ownPb.toFixed(2),evidence:'Company own current P/B, 10% haircut. Replace with sourced peer median when available.',confidence:'Medium'},
  evSalesMultiple:{value:+ownEvSales.toFixed(2),evidence:'Company own current EV/Sales, 10% haircut. Replace with sourced peer median when available.',confidence:'Medium'},
  dividendPayout:{value:0.3,evidence:'Share of net income paid as dividends. Confirm from filing.',confidence:'Low'}};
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
 return{vals,pv,target,target12,ret12,rating:sanity?null:rating,sanity,impliedGrowth,rows,ev,tvShare:ev?(tvFcff/Math.pow(1+a.wacc,years))/ev:null,used,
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
