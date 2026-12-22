// Report documents. Sell-side and buy-side are different products, not the
// same text with a different heading:
//
// Sell-side (external clients): published rating on 12-month return, target
// price, investment thesis, catalysts, estimates, risks to the rating,
// rating definitions and firm disclosures (analyst certification, conflicts,
// distribution). No position sizing, no portfolio language.
//
// Buy-side (internal investment committee): no published rating and no
// target price. Internal stance, decision asked, variant view against what
// the price already implies, scenario asymmetry, position sizing from a
// risk budget, entry/add/trim/exit triggers, monitoring dashboard and kill
// criteria, ending in a plain IC conclusion paragraph. Never for external
// distribution.
//
// Shared legitimately: the underlying filing financials, forecast table and
// assumption evidence, because both sides work from the same numbers. The
// framing, decision language and required sections around them differ.
import{fmt,pct,formatAssumption,buySideStance,MODELS}from'./model.js';

const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const modelName=id=>MODELS.find(m=>m.id===id)?.name||id;

export function buildReportHtml({company:c,prepared,selected:sel,horizon,audience,manualKeys=[],date}){
 const v=prepared.valuation,bear=prepared.bear,bull=prepared.bull,vals=prepared.values;
 const buy=audience==='buy';
 const sym=c.currency==='INR'?'₹':'$';
 const unit=c.unit==='crore'?'INR crore':(c.currency||'USD')+' m';
 const money=x=>sym+fmt(x);
 const when=date||new Date().toLocaleDateString('en-GB');
 const stance=buySideStance(v,bear,c.price);
 const downside=bear.target/c.price-1,upside=bull.target/c.price-1;
 const downsideToday=(isFinite(bear.pv)?bear.pv:bear.target)/c.price-1;
 const asymmetry=downside<0?upside/Math.abs(downside):null;
 const latestMargin=c.ebit.at(-1)/c.revenue.at(-1);
 const reconciliation=prepared.reconciliation;

 const sanity=v.sanity?`<p class="warn">Sanity check: model value is more than 40% from the market price. Market implied growth is ${pct(v.impliedGrowth)} against assumed ${pct(vals.growth)}. ${buy?'Do not size a position until the analyst reconciles that gap in writing.':'Do not publish until the analyst reconciles that gap in writing.'}</p>`:'';

 const reconciliationHtml=reconciliation.adjustments.length?`<h3>Assumption reconciliation</h3>
 <p>Starting model value was ${money(reconciliation.initialValuation?.pv)} a share against a price of ${money(c.price)}. Before generating this ${buy?'memo':'report'}, agent-selected assumptions were reconciled inside their evidence ranges to a model value of ${money(v.pv)} a share. No assumption was moved outside its range shown below.</p>
 <table><tr><th>Assumption</th><th>Agent starting value</th><th>Reconciled value</th><th>Range used</th><th>Reason</th></tr>
 ${reconciliation.adjustments.map(adj=>`<tr><td>${esc(adj.key)}</td><td>${formatAssumption(adj.key,adj.from)}</td><td>${formatAssumption(adj.key,adj.to)}</td><td>${adj.range?formatAssumption(adj.key,adj.range[0])+' to '+formatAssumption(adj.key,adj.range[1]):'n/a'} (${esc(adj.rangeSource||'evidence range')})</td><td>${esc(adj.reason)}</td></tr>`).join('')}</table>`
 :(manualKeys.length?`<h3>Assumption reconciliation</h3><p>Analyst-set assumption(s) (${esc(manualKeys.join(', '))}) were used exactly as entered. No auto-reconciliation was applied to analyst-set values.</p>`
 :`<h3>Assumption reconciliation</h3><p>Agent-selected assumptions passed the sanity check without adjustment. Model value is ${money(v.pv)} a share against a price of ${money(c.price)}.</p>`);

 const factorTable=`<h3>Company factor table by assumption</h3>
 <p class="small">Each agent assumption is derived from this company's own filing history. Beta is labelled as a proxy where no market beta is connected, and multiples start from this stock's own current multiple with a quality haircut, not a sector generic.</p>
 <table><tr><th>Assumption</th><th>Value used</th><th>Company factors</th></tr>
 ${Object.entries(prepared.assumptions).map(([k,a])=>`<tr><td>${esc(k)}</td><td>${formatAssumption(k,vals[k])}</td><td>${(a.factors||[]).map(f=>`<b>${esc(f.factor)}:</b> ${esc(f.observation)} (${esc(f.effect)})`).join('<br>')}</td></tr>`).join('')}</table>`;

 const estimates=`<h3>Historical financials, ${unit}</h3>
 <table><tr><th>${unit}</th>${c.years.map((y,i)=>`<th>${y}<br><span class="small">${esc(c.periodEnds?.[i]||'')}</span></th>`).join('')}</tr>
 <tr><td>Revenue</td>${c.revenue.map((x,i)=>`<td>${fmt(x,0)}${c.derived?.revenue?.[i]?' †':''}</td>`).join('')}</tr>
 <tr><td>EBIT</td>${c.ebit.map((x,i)=>`<td>${fmt(x,0)}${c.derived?.ebit?.[i]?' †':''}</td>`).join('')}</tr>
 <tr><td>Net income</td>${c.netIncome.map((x,i)=>`<td>${fmt(x,0)}${c.derived?.netIncome?.[i]?' †':''}</td>`).join('')}</tr>
 <tr><td>EPS, ${esc(c.currency||'USD')}</td>${(c.eps||[]).map(x=>`<td>${fmt(x)}</td>`).join('')}</tr></table>
 <h3>Forecast, ${unit}</h3>
 <table><tr><th>Forecast year</th>${v.rows.slice(0,5).map(r=>`<th>+${r.year}E</th>`).join('')}</tr>
 <tr><td>Revenue</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.revenue,0)}</td>`).join('')}</tr>
 <tr><td>EBIT</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.ebit,0)}</td>`).join('')}</tr>
 <tr><td>Net income</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.netIncome,0)}</td>`).join('')}</tr>
 <tr><td>Free cash flow to firm</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.fcff,0)}</td>`).join('')}</tr>
 <tr><td>Free cash flow to equity</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.fcfe,0)}</td>`).join('')}</tr>
 <tr><td>EPS, ${esc(c.currency||'USD')}</td>${v.rows.slice(0,5).map(r=>`<td>${c.shares?fmt(r.netIncome/c.shares):'n/a'}</td>`).join('')}</tr></table>
 <h3>Key ratios</h3>
 <table><tr><th>Ratio</th><th>Latest actual (${c.years.at(-1)})</th><th>+1E</th><th>+3E</th><th>+5E</th></tr>
 <tr><td>Revenue growth</td><td>${pct(c.revenue.at(-1)/c.revenue.at(-2)-1)}</td><td>${pct(v.rows[0].revenue/c.revenue.at(-1)-1)}</td><td>${pct(v.rows[2].revenue/v.rows[1].revenue-1)}</td><td>${pct(v.rows[4].revenue/v.rows[3].revenue-1)}</td></tr>
 <tr><td>EBIT margin</td><td>${pct(latestMargin)}</td><td>${pct(v.rows[0].ebit/v.rows[0].revenue)}</td><td>${pct(v.rows[2].ebit/v.rows[2].revenue)}</td><td>${pct(v.rows[4].ebit/v.rows[4].revenue)}</td></tr>
 <tr><td>Net margin</td><td>${pct(c.netIncome.at(-1)/c.revenue.at(-1))}</td><td>${pct(v.rows[0].netIncome/v.rows[0].revenue)}</td><td>${pct(v.rows[2].netIncome/v.rows[2].revenue)}</td><td>${pct(v.rows[4].netIncome/v.rows[4].revenue)}</td></tr>
 <tr><td>P/E at current price</td><td>${c.eps?.at(-1)>0?fmt(c.price/c.eps.at(-1),1):c.eps?.at(-1)<0?'neg. EPS':'n/a'}</td><td>${c.shares?fmt(c.price/(v.rows[0].netIncome/c.shares),1):'n/a'}</td><td>${c.shares?fmt(c.price/(v.rows[2].netIncome/c.shares),1):'n/a'}</td><td>${c.shares?fmt(c.price/(v.rows[4].netIncome/c.shares),1):'n/a'}</td></tr>
 <tr><td>FCF yield</td><td>${c.cfo?.at(-1)!=null&&c.capex?.at(-1)!=null&&c.shares&&c.price?fmt((c.cfo.at(-1)-c.capex.at(-1))/c.shares/c.price*100,1)+'%':'n/a'}</td><td>${c.shares&&c.price?fmt(v.rows[0].fcfe/c.shares/c.price*100,1)+'%':'n/a'}</td><td>${c.shares&&c.price?fmt(v.rows[2].fcfe/c.shares/c.price*100,1)+'%':'n/a'}</td><td>${c.shares&&c.price?fmt(v.rows[4].fcfe/c.shares/c.price*100,1)+'%':'n/a'}</td></tr>
 <tr><td>ROE</td><td>${pct(c.roe)}</td><td colspan="3">See assumptions, equity rolls with retained earnings in full model</td></tr>
 <tr><td>Net debt, ${unit}</td><td>${fmt(c.netDebt,0)}</td><td colspan="3">Backend sourced, cash and debt in appendix sources</td></tr></table>`;

 const valuationTable=`<table><tr><th>Model</th><th>Value a share, ${esc(c.currency||'USD')}</th><th>Weight</th></tr>
 ${sel.map(s=>`<tr><td>${esc(modelName(s.id))}</td><td>${fmt(v.vals[s.id])}</td><td>${s.weight}%</td></tr>`).join('')}</table>
 <p>Terminal value is ${pct(v.tvShare)} of enterprise value. <b>Timeframe basis (${horizon} year):</b> ${esc(prepared.horizonProfile.basis)} ${esc(prepared.horizonProfile.confidenceNote)} Bear and bull cases use growth ${pct(prepared.scenarioDeltas.growthDelta)} and margin ${pct(prepared.scenarioDeltas.marginDelta)} either side of base, a band that widens with the horizon.</p>`;

 const sources=`<p>${c.market==='IN'?(c.annualReport?'Financials in INR crore from the company published annual report filed on BSE ('+esc(c.annualReport.basis)+' statements). Vendor summary is only the fallback for fields the annual report parse could not read.':'Financials in INR crore from vendor annual summary for the NSE/BSE listing, not exchange XBRL. Verify standalone or consolidated basis against the BSE/NSE results filing before sign-off.'):'Financials from SEC EDGAR XBRL filings, the US annual report (10-K) in machine-readable form.'}${c.dataQuality?.predecessor?' '+esc(c.dataQuality.predecessor.note):''}${c.dataQuality?.derived?.length?' Figures marked † are derived from reported filing components: '+[...new Map(c.dataQuality.derived.map(d=>[d.field+'|'+d.formula,d])).values()].map(d=>`${esc(d.field)} = ${esc(d.formula)}`).join('; ')+'.':''}${c.dataQuality?.missing?.length?' Not reported or calculable from source data: '+esc(c.dataQuality.missing.join(', '))+'.':''} ${(c.filings||[]).slice(0,3).map(f=>`<a href="${f.url}" target="_blank" rel="noopener">${f.form} filed ${f.filed}</a>`).join(', ')}. Price source: ${esc(c.priceSource)}. Arithmetic is deterministic code, AI does not calculate figures. Consensus is not shown because no licensed consensus feed is connected.</p>`;

 if(!buy){
  return`<article id="generatedReport" class="report" contenteditable="true">
 <p class="small">ResearchDesk | Sell-side equity research report | For external clients | DRAFT until analyst sign-off | ${when}</p>
 <h1>${esc(c.name)} (${c.ticker})</h1>
 <div class="cover"><div>Rating<b>${esc(prepared.rating)}</b></div><div>Price<b>${money(c.price)}</b></div>
 <div>12-month target price<b>${money(v.target12)}</b></div><div>${horizon}-year target<b>${money(v.target)}</b>${pct(v.totalReturn)} total, ${pct(v.annualised)} a year</div></div>
 ${sanity}
 <h2>Recommendation and key points</h2>
 <p>We rate ${esc(c.name)} <b>${esc(prepared.rating)}</b> with a 12-month target price of ${money(v.target12)} against a price of ${money(c.price)}, an implied 12-month return of ${pct(v.ret12)}. The rating is set only on that 12-month return: Buy above 15%, Hold from -5% to 15%, Sell below -5%. The ${horizon}-year target of ${money(v.target)} is the same model value rolled forward and is shown for horizon context, it does not set the rating.</p>
 <ul>
 <li>Revenue ${fmt(c.revenue.at(-1),0)} ${unit} in ${c.years.at(-1)}, EBIT margin ${pct(latestMargin)}, ROE ${pct(c.roe)}.</li>
 <li>Our estimates assume revenue growth of ${pct(vals.growth)} and EBIT margin of ${pct(vals.ebitMargin)}, against growth of ${pct(v.impliedGrowth)} implied by the current price.</li>
 <li>Bear case ${money(bear.target)}, base ${money(v.target)}, bull case ${money(bull.target)} at the ${horizon} year horizon. Clients should read the bear case as the downside if growth and margin both miss by the scenario deltas shown in valuation.</li></ul>
 <h2>1. Investment thesis</h2>
 <p>The model value of ${money(v.pv)} a share today rolls to a ${horizon} year target of ${money(v.target)}, against a price of ${money(c.price)}. The gap is explained by assumed growth of ${pct(vals.growth)}, EBIT margin of ${pct(vals.ebitMargin)} and WACC of ${pct(vals.wacc)}, compared with growth of ${pct(v.impliedGrowth)} implied by the current price. For clients, the question is whether delivery tracks our estimates or the lower path the price implies. Estimate revisions, not multiple expansion alone, are what would move the rating from here.</p>
 <h2>2. Catalysts and calendar</h2>
 <p>Next filing and any guidance change, margin delivery against the assumption range, capex intensity returning toward depreciation, free cash flow conversion, and capital return or leverage change. A filing that confirms growth and margin at or above our estimates supports the target price. A guidance cut, margin miss or capex step-up without revenue payoff would force estimate cuts and a rating review. No catalyst dates are shown because no licensed corporate calendar is connected, the analyst must add confirmed dates before distribution.</p>
 <h2>3. Valuation and target price</h2>
 ${valuationTable}
 <p>Target price derivation: blended model value ${money(v.pv)} a share today, rolled at the cost of equity of ${pct(vals.costEquity)} to ${money(v.target12)} at 12 months and ${money(v.target)} at ${horizon} years. Valuation uses ${sel.map(s=>modelName(s.id)+' '+s.weight+'%').join(', ')} at the weights applied by the analyst. Multiples start from this stock's own current multiple with a quality haircut, labelled in the assumption evidence, they are not presented as a peer median because no licensed peer feed is connected.</p>
 ${reconciliationHtml}
 ${factorTable}
 <h2>4. Estimates and financial summary</h2>
 <p>These are our published estimates for clients. They are model estimates from the assumptions above, not company guidance and not consensus. No licensed consensus feed is connected, so no consensus comparison is shown and none should be inferred. We would revise estimates on filing evidence for growth, margin, capex or tax moving outside the assumption ranges.</p>
 ${estimates}
 <h2>5. Risks to our rating and target price</h2>
 <p>Upside risk to the rating: growth or margin delivery above our estimates, capex falling faster toward depreciation, or a lower discount rate would raise fair value and could move the 12-month return into the next rating band. Downside risk: growth below the assumed path, margin compression, capex staying above depreciation, higher discount rates, leverage shock or filing restatement would cut estimates and the target price. Break trigger for a rating review: revenue growth or EBIT margin outside the historical range shown in assumptions for two filings, or net debt rising while free cash flow falls.</p>
 <h2>Appendix: sources, method and disclosures</h2>
 ${sources}
 <h3>Rating definitions</h3>
 <p>Buy: expected 12-month total return above 15%. Hold: expected 12-month total return from -5% to 15%. Sell: expected 12-month total return below -5%. Ratings are set on the 12-month target price only. The firm must insert its current rating distribution before this report is distributed, distribution percentages are not generated by this tool.</p>
 <h3>Analyst certification and conflicts</h3>
 <p>DRAFT. Before distribution the named analyst must certify that the views expressed are their own and not influenced by any issuer, and the firm must complete its conflicts disclosure: analyst and firm holdings in this security, investment banking or corporate access relationships with the issuer, market making, and any other material interest. None of those facts are known to this tool and none are asserted here. Distribution may be restricted in some jurisdictions. This report is for external clients of the firm, is not investment advice to any individual reader, and past filing data does not guarantee future results.</p>
 </article>`;
 }

 // Buy-side internal memo.
 const sizeRows=[0.0025,0.005,0.01].map(risk=>{
  const maxPos=downsideToday<0?risk/Math.abs(downsideToday):null;
  return`<tr><td>${pct(risk)} of NAV</td><td>${maxPos==null?'n/a, bear fair value is above price':pct(maxPos)+' of NAV'}</td><td>${maxPos==null?'n/a':money(c.price)+' entry, bear fair value '+money(bear.pv)}</td></tr>`;}).join('');
 return`<article id="generatedReport" class="report" contenteditable="true">
 <p class="small">ResearchDesk | Buy-side investment committee memo | Internal use only, not for external distribution | No published rating | DRAFT until analyst sign-off | ${when}</p>
 <h1>${esc(c.name)} (${c.ticker})</h1>
 <div class="cover"><div>Internal stance<b>${esc(stance.stance)}</b></div><div>Price<b>${money(c.price)}</b></div>
 <div>Fair value today<b>${money(v.pv)}</b></div><div>Expected return, ${horizon} year<b>${pct(v.totalReturn)}</b>${pct(v.annualised)} a year, downside to bear fair value ${pct(downsideToday)}</div></div>
 ${sanity}
 <h2>Decision asked of the investment committee</h2>
 <p>${esc(stance.reason)} The decision asked is whether to ${stance.stance.startsWith('Candidate')?'approve initiating or adding, at a size set by the bear case below':stance.stance.startsWith('Avoid')?'avoid new capital here and trim any existing holding into strength':'keep this on watch with no or only starter capital until entry price or evidence improves'}. This memo publishes no rating for clients. It exists to decide how much of our own capital, if any, this idea deserves.</p>
 <h2>1. Variant view: what is priced in, what we think</h2>
 <p>The current price of ${money(c.price)} implies revenue growth of about ${pct(v.impliedGrowth)} on our discount rate. Our internal view assumes growth of ${pct(vals.growth)}, EBIT margin of ${pct(vals.ebitMargin)} and WACC of ${pct(vals.wacc)}, giving fair value of ${money(v.pv)} a share today and an expected ${horizon} year value of ${money(v.target)}. The variant view is that gap between implied and assumed growth and margin. The position only works if our side of that gap is right. Evidence that would prove the variant view: filing growth and margin tracking at or above our assumptions while capex intensity falls toward depreciation. Evidence that would kill it is listed under break triggers, and it should be acted on without waiting for a sell-side downgrade.</p>
 <ul>
 <li>Latest actuals: revenue ${fmt(c.revenue.at(-1),0)} ${unit} in ${c.years.at(-1)}, EBIT margin ${pct(latestMargin)}, ROE ${pct(c.roe)}, net debt ${fmt(c.netDebt,0)} ${unit}.</li>
 <li>Our edge, if any, is estimate accuracy against the implied path, not access to a published rating. If we cannot explain why the market implied path is wrong, we have no variant view and should not own it.</li></ul>
 <h2>2. Scenarios and asymmetry</h2>
 <table><tr><th>Scenario, ${horizon} year</th><th>Value a share</th><th>Return from price</th></tr>
 <tr><td>Bear</td><td>${money(bear.target)}</td><td>${pct(downside)}</td></tr>
 <tr><td>Base</td><td>${money(v.target)}</td><td>${pct(v.totalReturn)}</td></tr>
 <tr><td>Bull</td><td>${money(bull.target)}</td><td>${pct(upside)}</td></tr></table>
 <p>Upside to bull is ${pct(upside)} against downside to bear of ${pct(downside)}${asymmetry==null?'':`, an asymmetry ratio of ${fmt(asymmetry,1)} to 1`}. Scenarios move growth by ${pct(prepared.scenarioDeltas.growthDelta)} and margin by ${pct(prepared.scenarioDeltas.marginDelta)} either side of base. They are mechanical sensitivities, not probabilities, and no probability weighting is asserted. Judge the idea on whether the asymmetry compensates for the chance our variant view is simply wrong.</p>
 <h2>3. Valuation, internal fair value</h2>
 ${valuationTable}
 <p>Internal fair value uses ${sel.map(s=>modelName(s.id)+' '+s.weight+'%').join(', ')}. This is a capital allocation input, not a published client number. If fair value moves because our assumptions move, the stance and sizing must be re-approved, not quietly carried.</p>
 ${reconciliationHtml}
 ${factorTable}
 <h2>4. Position sizing and portfolio fit</h2>
 <p>Size from the loss we can tolerate if the bear case happens, not from conviction language. Maximum position equals the NAV risk budget divided by downside to bear-case fair value today of ${pct(Math.abs(downsideToday))} (bear fair value ${money(bear.pv)} against price ${money(c.price)}; the ${horizon} year bear value ${money(bear.target)} is rolled forward and must not be used for sizing):</p>
 <table><tr><th>Risk budget if bear case hits</th><th>Maximum position</th><th>Basis</th></tr>${sizeRows}</table>
 <p>These are ceilings before liquidity, existing exposure, factor and sector concentration, and mandate limits, none of which this tool can see. The portfolio manager must check average daily volume, current holdings with the same growth and margin drivers, and correlation in a drawdown before dealing. If the position cannot be exited inside the mandate liquidity limit at bear-case prices, size down regardless of the table.</p>
 <h2>5. Entry, add, trim and exit triggers</h2>
 <ul>
 <li>Entry: only at or below a price where annualised expected return still clears the hurdle after costs. At ${money(c.price)} expected return is ${pct(v.annualised)} a year over ${horizon} years.</li>
 <li>Add: filing evidence that growth or margin is tracking above our assumptions, or a price fall toward bear value ${money(bear.target)} with fundamentals intact, re-approved at the new size.</li>
 <li>Trim: price approaching bull value ${money(bull.target)} without estimate upgrades, or position drift above the sizing ceiling.</li>
 <li>Exit: any kill criterion below, or the variant view gap closing because price reached fair value with no new evidence.</li></ul>
 <h2>6. Monitoring dashboard and break triggers</h2>
 <table><tr><th>Metric to monitor each filing</th><th>Our assumption</th><th>Break trigger</th></tr>
 <tr><td>Revenue growth</td><td>${pct(vals.growth)}</td><td>Outside historical range, or below implied growth ${pct(v.impliedGrowth)} with no offsetting margin, for two filings</td></tr>
 <tr><td>EBIT margin</td><td>${pct(vals.ebitMargin)}</td><td>Outside historical range for two filings</td></tr>
 <tr><td>Capex / revenue vs depreciation / revenue</td><td>${pct(vals.capexPct)} vs ${pct(vals.daPct)}</td><td>Capex staying above depreciation while FCF conversion falls</td></tr>
 <tr><td>Net debt, ${unit}</td><td>${fmt(c.netDebt,0)} latest actual</td><td>Net debt rising while free cash flow falls</td></tr>
 <tr><td>Discount rate</td><td>WACC ${pct(vals.wacc)}</td><td>Rate or leverage shock that lifts WACC outside its evidence range</td></tr></table>
 <p>Review this memo at every filing and on any guidance change. Kill criteria: growth or margin outside the historical range for two filings, filing restatement, leverage shock, or evidence that the market implied path was right and our variant view was wrong. On a kill criterion the default action is exit or trim first and debate afterwards.</p>
 <h2>7. Internal estimates and financial summary</h2>
 <p>Internal forecasts for sizing and monitoring. They are model estimates from the assumptions above, not company guidance and not consensus. No licensed consensus feed is connected. What matters internally is forecast error against these numbers each filing, because that error is the variant view being tested.</p>
 ${estimates}
 <h2>8. Risks we own</h2>
 <p>We own the downside in full: growth below the assumed path, margin compression, capex staying above depreciation, higher discount rates, concentration with existing holdings, illiquidity in a drawdown, and filing restatements. There is no client to distribute this risk to and no rating to hide behind. If the bear case loss at the approved size would force selling elsewhere, the size is wrong.</p>
 <h2>9. Conclusion for the investment committee</h2>
 <p>Internal stance is ${esc(stance.stance.toLowerCase())}. Expected return is ${pct(v.totalReturn)} over ${horizon} years, ${pct(v.annualised)} a year, against downside to bear fair value today of ${pct(downsideToday)} and bull-case upside of ${pct(upside)} at the horizon. Approve capital only at a size whose bear-case loss fits the risk budget in section 4, monitor against the dashboard in section 6, and exit on kill criteria without waiting for external research to change its mind. No rating is published in a buy-side memo and this document must not be shared outside the firm.</p>
 <h2>Appendix: internal sources and controls</h2>
 ${sources}
 <p>Internal controls: DRAFT until named analyst sign-off. The analyst must record any personal holding or conflict before the committee relies on this memo, that fact is not known to this tool. Fair value, stance and sizing must be regenerated after any assumption change. Not investment advice and not for external distribution.</p>
 </article>`;
}
