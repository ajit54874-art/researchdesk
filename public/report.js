// Two different products from one fact pack and valuation engine, per
// Buy_vs_Sell_Side_Agent_Spec.docx. Sell-side: comprehensive external report,
// rating then explanation. Buy-side: short internal decision memo, decision
// then evidence, Long / Short / Pass. Numbers are calculated in model.js;
// this file only writes commentary around supplied figures. Missing data is
// stated as Not available, never guessed. No interactive decision box: the
// buy-side decision is a plain header, per product owner rule.
import{fmt,pct,formatAssumption,valueCompany,scenarioValues,MODELS}from'./model.js';
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const modelName=id=>MODELS.find(m=>m.id===id)?.name||id;
const NA='Not available';

export function buildReportHtml({company:c,prepared,selected:sel,horizon,audience,manualKeys=[],date}){
 const v=prepared.valuation,bear=prepared.bear,bull=prepared.bull,vals=prepared.values;
 const buy=audience==='buy',dec=prepared.decision,sc=prepared.scenarios;
 const sym=({INR:'₹',USD:'$',GBP:'£',EUR:'€',CHF:'CHF ',SEK:'kr ',DKK:'kr ',NOK:'kr ',PLN:'zł ',CZK:'Kč ',HUF:'Ft '})[c.currency]||((c.currency||'USD')+' '),unit=c.unit==='crore'?'INR crore':(c.currency||'USD')+' m';
 const money=x=>sym+fmt(x),when=date||new Date().toLocaleDateString('en-GB');
 const latestMargin=c.ebit.at(-1)/c.revenue.at(-1);
 const mktCap=c.shares&&c.price?c.shares*c.price:null;
 const compliance=`<p class="small">Automatically generated draft. Not personal investment advice. DRAFT until named analyst sign-off. No analyst name, certification, company meeting or conflict disclosure is fabricated by this tool. Publishing recommendations can fall under rules such as the EU Market Abuse Regulation, FINRA rules in the US, or SEBI research analyst rules in India. Get legal review before release.</p>`;
 const sanity=v.sanity?`<p class="warn">Sanity check: model value is more than 40% from the market price. Market implied growth is ${pct(v.impliedGrowth)} against assumed ${pct(vals.growth)}. ${buy?'Call is Pass until the analyst reconciles that gap in writing.':'Rating is withheld until the analyst reconciles that gap in writing.'}</p>`:'';
 const reconciliation=prepared.reconciliation;
 const reconciliationHtml=reconciliation.adjustments.length?`<h3>Assumption reconciliation</h3>
 <p>Starting model value was ${money(reconciliation.initialValuation?.pv)} a share against a price of ${money(c.price)}. Agent-selected assumptions were reconciled inside their evidence ranges to ${money(v.pv)} a share. No assumption was moved outside its range.</p>
 <div class="table-wrap"><table class="text-table"><colgroup><col style="width:14%"><col style="width:16%"><col style="width:16%"><col style="width:22%"><col style="width:32%"></colgroup><tr><th>Assumption</th><th>Agent starting value</th><th>Reconciled value</th><th>Range used</th><th>Reason</th></tr>
 ${reconciliation.adjustments.map(a=>`<tr><td>${esc(a.key)}</td><td>${formatAssumption(a.key,a.from)}</td><td>${formatAssumption(a.key,a.to)}</td><td>${a.range?formatAssumption(a.key,a.range[0])+' to '+formatAssumption(a.key,a.range[1]):NA} (${esc(a.rangeSource||'evidence range')})</td><td>${esc(a.reason)}</td></tr>`).join('')}</table></div>`
 :(manualKeys.length?`<h3>Assumption reconciliation</h3><p>Analyst-set assumption(s) (${esc(manualKeys.join(', '))}) were used exactly as entered. No auto-reconciliation was applied.</p>`
 :`<h3>Assumption reconciliation</h3><p>Agent-selected assumptions passed the sanity check without adjustment. Model value is ${money(v.pv)} a share against a price of ${money(c.price)}.</p>`);
 const factorTable=`<h3>Assumption evidence and company factors</h3>
 <p class="small">Each assumption is derived from this company's own filing history. Beta is labelled as a proxy where no market beta is connected. Multiples start from this stock's own current multiple with a quality haircut, not a sector generic and not a peer median.</p>
 <div class="table-wrap"><table class="text-table"><colgroup><col style="width:15%"><col style="width:13%"><col style="width:36%"><col style="width:36%"></colgroup><tr><th>Assumption</th><th>Value used</th><th>Evidence</th><th>Company factors</th></tr>
 ${Object.entries(prepared.assumptions).map(([k,a])=>`<tr><td>${esc(k)}</td><td>${formatAssumption(k,vals[k])}</td><td>${esc(a.evidence||NA)} Confidence: ${esc(a.confidence||NA)}.</td><td>${(a.factors||[]).map(f=>`<b>${esc(f.factor)}:</b> ${esc(f.observation)} (${esc(f.effect)})`).join('<br>')||NA}</td></tr>`).join('')}</table></div>`;
 const histTable=`<div class="table-wrap"><table class="num-table"><tr><th>${unit}</th>${c.years.map((y,i)=>`<th>${y}<br><span class="small">${esc(c.periodEnds?.[i]||'')}</span></th>`).join('')}</tr>
 ${[['Revenue',c.revenue,'revenue'],['EBIT',c.ebit,'ebit'],['Net income',c.netIncome,'netIncome'],['Depreciation and amortisation',c.da,'da'],['Capex',c.capex,'capex'],['Operating cash flow',c.cfo,'cfo']].map(([label,arr,key])=>`<tr><td>${label}</td>${c.years.map((_,i)=>`<td>${arr?.[i]==null?NA:fmt(arr[i],0)}${c.derived?.[key]?.[i]?' †':''}</td>`).join('')}</tr>`).join('')}
 <tr><td>EPS, ${esc(c.currency||'USD')}</td>${c.years.map((_,i)=>`<td>${c.eps?.[i]==null?NA:fmt(c.eps[i])}</td>`).join('')}</tr></table></div>`;
 const forecastTable=`<div class="table-wrap"><table class="num-table"><tr><th>Forecast, ${unit}</th>${v.rows.slice(0,5).map(r=>`<th>+${r.year}E</th>`).join('')}</tr>
 ${[['Revenue','revenue'],['EBIT','ebit'],['Net income','netIncome'],['Free cash flow to firm','fcff'],['Free cash flow to equity','fcfe']].map(([label,key])=>`<tr><td>${label}</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r[key],0)}</td>`).join('')}</tr>`).join('')}
 <tr><td>EPS, ${esc(c.currency||'USD')}</td>${v.rows.slice(0,5).map(r=>`<td>${c.shares?fmt(r.netIncome/c.shares):NA}</td>`).join('')}</tr></table></div>`;
 const ratioTable=`<div class="table-wrap"><table class="num-table"><tr><th>Ratio</th><th>Latest actual (${c.years.at(-1)})</th><th>+1E</th><th>+3E</th><th>+5E</th></tr>
 <tr><td>Revenue growth</td><td>${pct(c.revenue.at(-1)/c.revenue.at(-2)-1)}</td><td>${pct(v.rows[0].revenue/c.revenue.at(-1)-1)}</td><td>${pct(v.rows[2].revenue/v.rows[1].revenue-1)}</td><td>${pct(v.rows[4].revenue/v.rows[3].revenue-1)}</td></tr>
 <tr><td>EBIT margin</td><td>${pct(latestMargin)}</td><td>${pct(v.rows[0].ebit/v.rows[0].revenue)}</td><td>${pct(v.rows[2].ebit/v.rows[2].revenue)}</td><td>${pct(v.rows[4].ebit/v.rows[4].revenue)}</td></tr>
 <tr><td>Net margin</td><td>${pct(c.netIncome.at(-1)/c.revenue.at(-1))}</td><td>${pct(v.rows[0].netIncome/v.rows[0].revenue)}</td><td>${pct(v.rows[2].netIncome/v.rows[2].revenue)}</td><td>${pct(v.rows[4].netIncome/v.rows[4].revenue)}</td></tr>
 <tr><td>P/E at current price</td><td>${c.eps?.at(-1)>0?fmt(c.price/c.eps.at(-1),1):c.eps?.at(-1)<0?'neg. EPS':NA}</td>${[0,2,4].map(i=>`<td>${c.shares&&v.rows[i].netIncome>0?fmt(c.price/(v.rows[i].netIncome/c.shares),1):NA}</td>`).join('')}</tr>
 <tr><td>FCF yield</td><td>${c.cfo?.at(-1)!=null&&c.capex?.at(-1)!=null&&c.shares&&c.price?pct((c.cfo.at(-1)-c.capex.at(-1))/c.shares/c.price):NA}</td>${[0,2,4].map(i=>`<td>${c.shares&&c.price?pct(v.rows[i].fcfe/c.shares/c.price):NA}</td>`).join('')}</tr>
 <tr><td>ROE</td><td>${pct(c.roe)}</td><td colspan="3">Equity roll-forward in full model, not restated here</td></tr>
 <tr><td>Net debt, ${unit}</td><td>${fmt(c.netDebt,0)}</td><td colspan="3">Backend sourced, see appendix sources</td></tr></table></div>`;
 const valuationTable=`<div class="table-wrap"><table class="num-table compact-table"><tr><th>Model</th><th>Value a share, ${esc(c.currency||'USD')}</th><th>Weight</th></tr>
 ${sel.map(s=>`<tr><td>${esc(modelName(s.id))}</td><td>${fmt(v.vals[s.id])}</td><td>${s.weight}%</td></tr>`).join('')}
 <tr><td>Blended model value today</td><td>${fmt(v.pv)}</td><td>100%</td></tr></table></div>
 <p>DCF bridge: enterprise value ${fmt(v.ev,0)} ${unit}, less net debt ${fmt(c.netDebt,0)} ${unit}${c.minorities?', less minorities '+fmt(c.minorities,0)+' '+unit:''}, over diluted shares ${fmt(c.shares,0)} ${c.unit==='crore'?'crore':'m'}. WACC ${pct(vals.wacc)}, cost of equity ${pct(vals.costEquity)}, terminal growth ${pct(vals.terminalGrowth)}. Terminal value is ${pct(v.tvShare)} of enterprise value. Timeframe basis (${horizon} year): ${esc(prepared.horizonProfile.basis)} ${esc(prepared.horizonProfile.confidenceNote)}</p>`;
 const sensitivity=(()=>{const gs=[-0.02,-0.01,0,0.01,0.02],ms=[-0.02,-0.01,0,0.01,0.02];
  return`<div class="table-wrap"><table class="num-table"><tr><th>EBIT margin \\ Growth</th>${gs.map(g=>`<th>${pct(vals.growth+g)}</th>`).join('')}</tr>
  ${ms.map(dm=>`<tr><td>${pct(vals.ebitMargin+dm)}</td>${gs.map(dg=>{try{return`<td>${money(valueCompany(c,scenarioValues(vals,dg,dm,horizon),sel,horizon).target)}</td>`;}catch(e){return`<td>${NA}</td>`;}}).join('')}</tr>`).join('')}</table></div>
  <p class="small">${horizon}-year value sensitivity, WACC held at ${pct(vals.wacc)}. Multiples are scaled for the forecast EBITDA, EPS and sales each growth and margin path implies at the horizon, so a multiples-only valuation still moves. Mechanical sensitivity, not a probability range.</p>`;})();
 const scenarioTable=`<div class="table-wrap"><table class="text-table mixed-table"><colgroup><col style="width:18%"><col style="width:16%"><col style="width:13%"><col style="width:20%"><col style="width:33%"></colgroup><tr><th>Scenario, ${horizon} year</th><th>Value a share</th><th>Probability</th><th>Return from price</th><th>Assumptions</th></tr>
 ${sc.rows.map(r=>`<tr><td>${r.name}</td><td>${money(r.value)}</td><td>${pct(r.probability)}</td><td>${pct(r.value/c.price-1)}</td><td>${r.name==='Base'?'Growth '+pct(vals.growth)+', EBIT margin '+pct(vals.ebitMargin):'Growth and margin '+(r.name==='Bear'?'below':'above')+' base by '+pct(prepared.scenarioDeltas.growthDelta)+' and '+pct(prepared.scenarioDeltas.marginDelta)+', multiples scaled for forecast earnings on that path'}</td></tr>`).join('')}
 <tr><td>Probability-weighted value</td><td>${money(sc.weightedValue)}</td><td>100%</td><td>${pct(sc.expectedReturn)} total, ${pct(sc.annualisedExpected)} a year</td><td>Probabilities are editable assumptions and total 100%</td></tr></table></div>
 <p>Upside to bull ${pct(sc.upside)}, downside to bear ${pct(sc.downside)}, upside/downside ${isFinite(sc.upsideDownside)?fmt(sc.upsideDownside,1)+' to 1':'not meaningful, bear value is above price'}.</p>`;
 const consensusNote=c.consensus?`Consensus is connected in the fact pack.`:`Consensus: ${NA}. No licensed consensus feed is connected, so no consensus estimate, gap or peer comparison is shown and none should be inferred.`;
 const sources=`<p>${c.market==='IN'?(c.annualReport?'Financials in INR crore from the company published annual report filed on BSE ('+esc(c.annualReport.basis)+' statements). Vendor summary is only the fallback for fields the annual report parse could not read.':'Financials in INR crore from vendor annual summary for the NSE/BSE listing, not exchange XBRL. Verify standalone or consolidated basis against the BSE/NSE results filing before sign-off.'):c.market==='EU'?(c.annualReport?'Financials in '+(c.currency||'local currency')+' million from the company ESEF annual report (IFRS Inline XBRL) indexed by XBRL International at filings.xbrl.org. Vendor summary fills only fields the filing does not tag, and price and shares are vendor-labelled.':'Financials in '+(c.currency||'local currency')+' million from vendor annual summary shown first for speed. ESEF annual-report discovery is attempted in the background, but some issuers, notably many German listings, are absent from the filings.xbrl.org index or their filings do not parse, so vendor figures may remain. Verify against the company annual report before sign-off.'):'Financials from SEC EDGAR XBRL filings, the US annual report (10-K) in machine-readable form.'}${c.dataQuality?.predecessor?' '+esc(c.dataQuality.predecessor.note):''}${c.dataQuality?.derived?.length?' Figures marked † are derived or estimated from reported components: '+[...new Map(c.dataQuality.derived.map(d=>[d.field+'|'+d.formula,d])).values()].map(d=>`${esc(d.field)} = ${esc(d.formula)}`).join('; ')+'.':''}${c.dataQuality?.missing?.length?' Stale or missing, flagged visibly: '+esc(c.dataQuality.missing.join(', '))+'.':''}${c.dataQuality?.freshness?.note?' '+esc(c.dataQuality.freshness.note):''} ${(c.filings||[]).slice(0,3).map(f=>`<a href="${f.url}" target="_blank" rel="noopener">${f.form} filed ${f.filed}</a>`).join(', ')}. Price source: ${esc(c.priceSource)}. Every number traces to a source or formula above. Arithmetic is deterministic code, commentary does not calculate figures. ${consensusNote}</p>`;

 if(!buy){
  const headline=prepared.rating.startsWith('Buy')?'Growth and margin delivery support upside to target'
   :prepared.rating.startsWith('Sell')?'Price already assumes more than our estimates deliver'
   :'Fairly valued on our estimates, delivery decides the next move';
  return`<article id="generatedReport" class="report sell-report" contenteditable="true">
 <p class="small">ResearchDesk | Sell-side equity research report | For external clients | DRAFT until analyst sign-off | ${when}</p>
 <h1>${esc(c.name)} (${c.ticker})</h1>
 <h2 class="headline">${headline}</h2>
 <div class="cover"><div>Rating<b>${esc(prepared.rating)}</b></div><div>Price<b>${money(c.price)}</b></div>
 <div>12-month target<b>${money(v.target12)}</b>${pct(v.ret12)} implied return</div><div>Market cap<b>${mktCap==null?NA:fmt(mktCap,0)+' '+unit}</b></div></div>
 ${sanity}
 <h2>Key estimates and thesis in brief</h2>
 <ul>
 <li>Revenue ${fmt(c.revenue.at(-1),0)} ${unit} in ${c.years.at(-1)}, EBIT margin ${pct(latestMargin)}, ROE ${pct(c.roe)}.</li>
 <li>Our estimates assume revenue growth of ${pct(vals.growth)} and EBIT margin of ${pct(vals.ebitMargin)}, against growth of ${pct(v.impliedGrowth)} implied by the current price.</li>
 <li>Bear case ${money(bear.target)}, base ${money(v.target)}, bull case ${money(bull.target)} at the ${horizon} year horizon, probability-weighted ${money(sc.weightedValue)}.</li></ul>
 <p>Key risk: delivery below the growth or margin path in our estimates. Price chart against index: ${NA}, no licensed price history or index feed is connected. Key estimates: revenue +1E ${fmt(v.rows[0].revenue,0)} ${unit}, EBIT +1E ${fmt(v.rows[0].ebit,0)} ${unit}, EPS +1E ${c.shares?money(v.rows[0].netIncome/c.shares):NA}. Rating rule: Buy if expected 12-month total return is above 15%, Sell if below 0%, otherwise Hold. The ${horizon}-year target is horizon context and does not set the rating.</p>
 ${compliance}
 <section class="report-section"><h2>1. Investment thesis</h2>
 <div class="table-wrap"><table class="text-table"><colgroup><col style="width:16%"><col style="width:30%"><col style="width:30%"><col style="width:24%"></colgroup><tr><th>Argument</th><th>Claim</th><th>Evidence in fact pack</th><th>Financial impact</th></tr>
 <tr><td>Growth path</td><td>Revenue growth of ${pct(vals.growth)} near term, fading to terminal growth of ${pct(vals.terminalGrowth)}.</td><td>Latest revenue ${fmt(c.revenue.at(-1),0)} ${unit}; price implies growth of ${pct(v.impliedGrowth)}.</td><td>Forecast revenue +1E ${fmt(v.rows[0].revenue,0)} ${unit}, +5E ${fmt(v.rows[4].revenue,0)} ${unit}.</td></tr>
 <tr><td>Margin path</td><td>EBIT margin of ${pct(vals.ebitMargin)}.</td><td>Latest actual EBIT margin ${pct(latestMargin)} in ${c.years.at(-1)}.</td><td>Forecast EBIT +1E ${fmt(v.rows[0].ebit,0)} ${unit}.</td></tr>
 <tr><td>Cash conversion</td><td>Capex intensity moves toward depreciation over five years.</td><td>Capex ${pct(vals.capexPct)} of revenue against depreciation ${pct(vals.daPct)} in assumptions.</td><td>FCFF +1E ${fmt(v.rows[0].fcff,0)} ${unit}, +5E ${fmt(v.rows[4].fcff,0)} ${unit}.</td></tr>
 <tr><td>Valuation gap</td><td>Model value ${money(v.pv)} a share today against price ${money(c.price)}.</td><td>Models and weights in section 7, assumption evidence in appendix.</td><td>12-month target ${money(v.target12)}, implied return ${pct(v.ret12)}.</td></tr></table></div>
 <p>For clients, the question is whether delivery tracks our estimates or the path the price implies. Estimate revisions, not multiple expansion alone, are what would move the rating from here. Catalysts: next filing and any guidance change, margin delivery against the assumption range, capex intensity returning toward depreciation, free cash flow conversion, and capital return or leverage change. Catalyst dates: ${NA}, no licensed corporate calendar is connected. The analyst must add confirmed dates before distribution.</p></section>
 <section class="report-section"><h2>2. Company overview</h2>
 <p>${esc(c.name)} (${c.ticker}) is listed${c.market==='IN'?' in India':c.market==='EU'?(' in '+(c.country||'Europe')+' ('+(c.exchange||'Europe')+')'):' in the US'}${c.sector?' in '+esc(c.sector):''}. Revenue model, history, segments, geography, management and major shareholders: ${NA} in the connected fact pack. This tool does not invent company description from the ticker. The analyst must complete this section from the annual report business section before distribution, and every added fact needs a source and date.</p>
 <p>What the fact pack does establish: latest revenue ${fmt(c.revenue.at(-1),0)} ${unit}, net income ${fmt(c.netIncome.at(-1),0)} ${unit}, diluted shares ${fmt(c.shares,0)} ${c.unit==='crore'?'crore':'m'}, net debt ${fmt(c.netDebt,0)} ${unit}, market cap ${mktCap==null?NA:fmt(mktCap,0)+' '+unit} at the current price.</p></section>
 <section class="report-section"><h2>3. Industry and competition</h2>
 <p>Market size, industry growth, competitive structure, market share and regulation: ${NA}. No licensed industry or peer feed is connected. Peer multiples are therefore not presented as comparables. Valuation multiples in this report start from this stock's own current multiple with a quality haircut, labelled in assumption evidence. The analyst must add sourced industry and peer analysis before this section can support a published rating.</p></section>
 <section class="report-section"><h2>4. Financial analysis</h2>
 <p>History below is filing-sourced or derived and labelled. Growth, margins, returns, cash flow and leverage should be read together: a high margin with weak cash conversion or rising net debt is not the same quality of earnings as cash-backed profit.</p>
 ${histTable}${ratioTable}
 <p>Latest actual year is ${c.years.at(-1)}. ROE is ${pct(c.roe)}. Net debt is ${fmt(c.netDebt,0)} ${unit}. Operating cash flow and capex history are in the table where reported or calculable, otherwise ${NA} and flagged in the appendix.</p></section>
 <section class="report-section"><h2>5. Forecasts</h2>
 <p>Forecasts are model estimates from stated assumptions, not company guidance and not consensus. Revenue is built from the growth driver because segment or driver splits are ${NA} in the fact pack. Every assumption is stated in the appendix evidence table.</p>
 ${forecastTable}
 <p>Assumptions: growth ${pct(vals.growth)} fading to ${pct(vals.terminalGrowth)}, EBIT margin ${pct(vals.ebitMargin)}, tax ${pct(vals.taxRate)}, capex ${pct(vals.capexPct)} of revenue moving toward depreciation ${pct(vals.daPct)}, working capital intensity ${pct(vals.wcPct)}. ${consensusNote}</p></section>
 <section class="report-section"><h2>6. Valuation</h2>
 ${valuationTable}
 <p>Target derivation: blended model value ${money(v.pv)} a share today, rolled at cost of equity ${pct(vals.costEquity)} to ${money(v.target12)} at 12 months and ${money(v.target)} at ${horizon} years. Model weighting is exactly as applied by the analyst. Banks, insurers, REITs and loss-making firms must use suitable models instead of a standard DCF by default; the recommended set for this company is shown in the model selector and the applied weights are above.</p>
 <h3>Scenarios</h3>${scenarioTable}
 <h3>Sensitivity</h3>${sensitivity}
 ${reconciliationHtml}</section>
 <section class="report-section"><h2>7. Risks to our rating and target price</h2>
 <p>Upside risk: growth or margin delivery above our estimates, capex falling faster toward depreciation, or a lower discount rate would raise fair value and could move the 12-month return into the next rating band. Downside risk: growth below the assumed path, margin compression, capex staying above depreciation, higher discount rates, leverage shock or filing restatement would cut estimates and the target price. Rating review trigger: revenue growth or EBIT margin outside the historical range in assumption evidence for two filings, or net debt rising while free cash flow falls.</p></section>
 <section class="report-section"><h2>8. ESG and governance</h2>
 <p>Material ESG and governance issues: ${NA} in the connected fact pack. No ESG score is generated. The analyst must review the annual report governance, related-party, auditor and sustainability disclosures and record only material issues with sources before distribution.</p></section>
 <section class="report-section"><h2>Appendix: statements, ratios, sources and disclosures</h2>
 <h3>Income statement and cash flow history, ${unit}</h3>${histTable}
 <h3>Balance sheet items in fact pack</h3>
 <div class="table-wrap"><table class="text-table"><colgroup><col style="width:40%"><col style="width:60%"></colgroup><tr><th>Item</th><th>Latest</th></tr>
 <tr><td>Net debt</td><td>${fmt(c.netDebt,0)} ${unit}</td></tr>
 <tr><td>Equity</td><td>${c.equity==null?NA:fmt(c.equity,0)+' '+unit}</td></tr>
 <tr><td>Minorities</td><td>${c.minorities==null?NA:fmt(c.minorities,0)+' '+unit}</td></tr>
 <tr><td>Diluted shares</td><td>${fmt(c.shares,0)} ${c.unit==='crore'?'crore':'m'}</td></tr></table></div>
 <p>Full balance sheet and cash flow statement lines beyond the fact pack: ${NA}. Open the filing links below for the complete statements.</p>
 <h3>Ratios</h3>${ratioTable}
 ${factorTable}
 <h3>Sources and method</h3>${sources}
 <h3>Rating definitions</h3>
 <p>Buy: expected 12-month total return above 15%. Hold: expected 12-month total return from 0% to 15%. Sell: expected 12-month total return below 0%. Ratings are set on the 12-month target only. The firm must insert its current rating distribution before distribution; distribution percentages are not generated by this tool.</p>
 <h3>Analyst certification and conflicts</h3>
 <p>DRAFT. Before distribution the named analyst must certify that the views expressed are their own and not influenced by any issuer, and the firm must complete conflicts disclosure: analyst and firm holdings, investment banking or corporate access relationships, market making, and any other material interest. None of those facts are known to this tool and none are asserted here. Distribution may be restricted in some jurisdictions. For external clients, not investment advice to any individual reader.</p>
 ${compliance}</section>
 </article>`;
 }

 // Buy-side memo: decision first, blunt, only what changes the decision.
 const sizeRows=[0.0025,0.005,0.01].map(risk=>{
  const maxPos=dec.bearDownsideToday<0?risk/Math.abs(dec.bearDownsideToday):null;
  return`<tr><td>${pct(risk)} of NAV</td><td>${maxPos==null?NA+', bear fair value is above price':pct(Math.min(maxPos,sc.config.maxPositionNav))+' of NAV'}</td></tr>`;}).join('');
 return`<article id="generatedReport" class="report buy-report" contenteditable="true">
 <p class="small">ResearchDesk | Buy-side investment committee memo | Internal use only, not for external distribution | No published rating | DRAFT until analyst sign-off | ${when}</p>
 <h1>${esc(c.name)} (${c.ticker})</h1>
 <h2 class="headline">Decision: ${esc(dec.call)} | ${esc(dec.conviction)} conviction | Indicative size ${pct(dec.indicativeSizeNav)} of NAV | ${horizon} year horizon</h2>
 <div class="cover"><div>Call<b>${esc(dec.call)}</b></div><div>Price / entry<b>${money(c.price)}</b></div>
 <div>Probability-weighted value<b>${money(sc.weightedValue)}</b>${pct(sc.annualisedExpected)} a year expected</div>
 <div>Exit levels bear / base / bull<b>${money(bear.target)} / ${money(v.target)} / ${money(bull.target)}</b></div></div>
 ${sanity}
 <p><b>We decide ${esc(dec.call)}.</b> ${esc(dec.reason)} Position size is indicative only because portfolio, liquidity and mandate data are ${NA} in the fact pack. ${dec.callDifference?esc(dec.callDifference):'Sell-side rating and buy-side call are consistent on current inputs, but they answer different questions.'} No published rating is made in this memo.</p>
 ${compliance}
 <h2>1. Thesis: what must be true</h2>
 <ul>
 <li>Growth near ${pct(vals.growth)} near term must be delivered. Latest revenue is ${fmt(c.revenue.at(-1),0)} ${unit}.</li>
 <li>EBIT margin near ${pct(vals.ebitMargin)} must hold. Latest actual margin is ${pct(latestMargin)}.</li>
 <li>Capex intensity must move toward depreciation so profit converts to cash. Capex assumption ${pct(vals.capexPct)} of revenue, depreciation ${pct(vals.daPct)}.</li></ul>
 <p>If those three are not true, we do not have a thesis, we have a hope. Size and exit rules below assume we act when evidence breaks them.</p>
 <h2>2. Variant perception</h2>
 <p>Our estimate: growth ${pct(vals.growth)}, EBIT margin ${pct(vals.ebitMargin)}, fair value today ${money(v.pv)} a share. Consensus: ${NA}. ${consensusNote} We therefore cannot claim a measured consensus gap or an informational edge. The only variant we can state from the fact pack is against market-implied expectations in section 3. If we do not differ meaningfully from what the price implies, the correct call is Pass.</p>
 <h2>3. Market-implied expectations: reverse DCF</h2>
 <p>At price ${money(c.price)}, reverse DCF implied revenue growth is ${pct(v.impliedGrowth)} on WACC ${pct(vals.wacc)} and our margin path. Our assumed growth is ${pct(vals.growth)}. The gap is ${pct(vals.growth-v.impliedGrowth)}. That gap is the bet. Evidence for us: filing growth and margin at or above assumptions while capex falls toward depreciation. Evidence against us: growth tracking the implied path or below, margin outside its historical range, or net debt rising while free cash flow falls.</p>
 <h2>4. Business in brief</h2>
 <p>${esc(c.name)}${c.sector?', '+esc(c.sector)+',':''} latest revenue ${fmt(c.revenue.at(-1),0)} ${unit}, EBIT margin ${pct(latestMargin)}, ROE ${pct(c.roe)}, net debt ${fmt(c.netDebt,0)} ${unit}, market cap ${mktCap==null?NA:fmt(mktCap,0)+' '+unit}. Segments, geography, management and shareholders: ${NA} in the fact pack. We do not describe the company at length here. Only economics that move value matter for this decision, and they are in key drivers.</p>
 <h2>5. Key drivers</h2>
 <div class="table-wrap"><table class="text-table"><colgroup><col style="width:20%"><col style="width:18%"><col style="width:18%"><col style="width:44%"></colgroup><tr><th>Driver</th><th>Our view</th><th>Consensus</th><th>Why it moves value</th></tr>
 <tr><td>Revenue growth</td><td>${pct(vals.growth)}</td><td>${NA}</td><td>Compounds forecast revenue and terminal value</td></tr>
 <tr><td>EBIT margin</td><td>${pct(vals.ebitMargin)}</td><td>${NA}</td><td>Directly sets NOPAT and FCFF</td></tr>
 <tr><td>Capex / revenue</td><td>${pct(vals.capexPct)}</td><td>${NA}</td><td>Sets cash conversion against depreciation ${pct(vals.daPct)}</td></tr>
 <tr><td>WACC</td><td>${pct(vals.wacc)}</td><td>${NA}</td><td>Discounts every forecast year and terminal value</td></tr>
 <tr><td>Terminal growth</td><td>${pct(vals.terminalGrowth)}</td><td>${NA}</td><td>Terminal value is ${pct(v.tvShare)} of enterprise value</td></tr></table></div>
 <h2>6. Scenarios</h2>
 ${scenarioTable}
 <p>Probabilities are editable assumptions in ResearchDesk and must total 100%. Decision rule: Long only if probability-weighted annualised return is above the ${pct(sc.config.hurdleAnnual)} hurdle and upside/downside is at least ${sc.config.minUpsideDownside} to 1. Short only on clearly negative expected return, with borrow cost and squeeze risk checked before dealing. Otherwise Pass.</p>
 <p>Valuation models: ${sel.map(s=>modelName(s.id)+' '+s.weight+'%').join(', ')}. Blended fair value today ${money(v.pv)}.</p>
 <h2>7. Catalysts</h2>
 <p>Next filing, guidance change, margin delivery, capex intensity, capital return or leverage change. Expected dates and expected effect: ${NA}, no licensed corporate calendar is connected. Do not trade a catalyst date that is not confirmed. Review this memo at every filing.</p>
 <h2>8. Pre-mortem and bear case</h2>
 <p>Assume we lost money. The likely story: growth tracked the market-implied ${pct(v.impliedGrowth)} or lower, margin compressed below ${pct(vals.ebitMargin)}, capex stayed above depreciation, and the discount rate rose. Bear value is ${money(bear.target)} at the horizon, downside ${pct(sc.downside)} from price, and bear fair value today implies downside of ${pct(dec.bearDownsideToday)}. Strongest opposing argument: the market price already knows the growth path better than our model, consensus is ${NA} so we cannot prove we differ, and terminal value is ${pct(v.tvShare)} of enterprise value, so small assumption errors move value a lot. That argument wins unless filing evidence proves our drivers.</p>
 <h2>9. Position and portfolio fit</h2>
 <p>Indicative size ${pct(dec.indicativeSizeNav)} of NAV for a ${esc(dec.call)} call at ${esc(dec.conviction.toLowerCase())} conviction. Size logic: risk budget divided by bear downside today, capped at ${pct(sc.config.maxPositionNav)} of NAV for longs. Without portfolio data this is indicative only.</p>
 <div class="table-wrap"><table class="num-table compact-table"><tr><th>Risk budget if bear case hits</th><th>Maximum position</th></tr>${sizeRows}</table></div>
 <p>Liquidity, correlation, factor exposure, existing holdings and hedge: ${NA} in the fact pack. The portfolio manager must check average daily volume, same-driver holdings, drawdown correlation and mandate limits before dealing. For a Short call, borrow availability, borrow cost and squeeze risk must also be checked. If exit inside the liquidity limit at bear prices is not possible, size down or Pass.</p>
 <h2>10. Kill criteria and monitoring</h2>
 <div class="table-wrap"><table class="text-table"><colgroup><col style="width:22%"><col style="width:28%"><col style="width:50%"></colgroup><tr><th>Metric each filing</th><th>Our assumption</th><th>Kill / exit trigger</th></tr>
 <tr><td>Revenue growth</td><td>${pct(vals.growth)}</td><td>Below implied growth ${pct(v.impliedGrowth)} with no margin offset, or outside historical range for two filings</td></tr>
 <tr><td>EBIT margin</td><td>${pct(vals.ebitMargin)}</td><td>Outside historical range for two filings</td></tr>
 <tr><td>Capex vs depreciation</td><td>${pct(vals.capexPct)} vs ${pct(vals.daPct)} of revenue</td><td>Capex above depreciation while FCF conversion falls</td></tr>
 <tr><td>Net debt</td><td>${fmt(c.netDebt,0)} ${unit} latest</td><td>Net debt rising while free cash flow falls</td></tr>
 <tr><td>Price vs value</td><td>Weighted value ${money(sc.weightedValue)}</td><td>Price reaches bull value ${money(bull.target)} without estimate upgrades: trim or exit</td></tr></table></div>
 <p>Entry at or below ${money(c.price)} only while the decision rule still passes after costs. Add only on filing evidence above triggers or price near bear value with fundamentals intact, re-approved at new size. Exit on any kill criterion, filing restatement, leverage shock, or proof the market-implied path was right. Review date: next filing, date ${NA}.</p>
 <h2>Internal estimates</h2>
 ${forecastTable}
 ${reconciliationHtml}
 <h2>Appendix: internal sources and controls</h2>
 ${sources}
 <p>Assumption evidence: growth, margin, capex and discount rate are company-specific from filing history. Full factor table is in the sell-side appendix and ResearchDesk assumption panel.</p>
 <p>Internal controls: DRAFT until named analyst sign-off. Analyst must record personal holdings and conflicts before the committee relies on this memo; that fact is ${NA} to this tool. Regenerate after any assumption or probability change. Not investment advice, not for external distribution, no published rating.</p>
 </article>`;
}
