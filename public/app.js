import{MODELS,recommend,deriveAssumptions,valueCompany,qcReport,fmt,pct}from'/model.js';
const app=document.getElementById('app'),userbar=document.getElementById('userbar'),popup=document.getElementById('popup');
let token=localStorage.getItem('rd_token'),me=null,company=null,assump=null,selected=[],horizon=1,audience='sell',applied=false;
const api=async(p,o={})=>{const r=await fetch(p,{...o,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})}});
 const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||r.status);return d;};
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function boot(){
 if(token){try{me=await api('/api/auth/me');}catch(e){token=null;localStorage.removeItem('rd_token');}}
 userbar.innerHTML=me?`${esc(me.name)} ${me.role==='admin'&&me.pending?`<button class="secondary" onclick="showUsers()">Users (${me.pending} pending)</button>`:me.role==='admin'?'<button class="secondary" onclick="showUsers()">Users</button>':''} <button class="secondary" onclick="logout()">Sign out</button>`:'';
 if(!me)return loginView();
 homeView();
}
window.logout=async()=>{await api('/api/auth/logout',{method:'POST'}).catch(()=>{});localStorage.removeItem('rd_token');location.reload();};
function loginView(){
 app.innerHTML=`<div class="card"><h1>Sign in</h1><p class="small">No entry without a valid user id and password. New accounts need admin approval.</p>
 <input id="email" placeholder="Email (user id)"><input id="pw" type="password" placeholder="Password">
 <button onclick="login()">Sign in</button><p id="msg" class="small"></p></div>
 <div class="card"><h2>Create account</h2><input id="name" placeholder="Full name"><input id="email2" placeholder="Email">
 <input id="pw2" type="password" placeholder="Password, 8+ characters"><input id="owner" placeholder="Owner setup code, first account only">
 <button onclick="signup()">Create account</button></div>`;
}
window.login=async()=>{try{const d=await api('/api/auth/login',{method:'POST',body:JSON.stringify({email:document.getElementById('email').value,password:document.getElementById('pw').value})});
 token=d.token;localStorage.setItem('rd_token',token);boot();}catch(e){document.getElementById('msg').textContent=e.message;}};
window.signup=async()=>{try{const d=await api('/api/auth/signup',{method:'POST',body:JSON.stringify({name:document.getElementById('name').value,email:document.getElementById('email2').value,password:document.getElementById('pw2').value,ownerCode:document.getElementById('owner').value})});
 alert(d.message);}catch(e){alert(e.message);}};
window.showUsers=async()=>{const users=await api('/api/users');
 app.innerHTML=`<div class="card"><h1>Users</h1><p class="small">Pending badge in the header is the notification. Email notification needs an email service.</p>
 <table><tr><th>Name</th><th>Email</th><th>Status</th><th>Action</th></tr>
 ${users.map(u=>`<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${u.status}</td><td>
 <button class="secondary" onclick="setStatus('${u.id}','approved')">Approve</button>
 <button class="secondary" onclick="setStatus('${u.id}','suspended')">Suspend</button>
 <button class="secondary" onclick="setStatus('${u.id}','rejected')">Reject</button>
 <button class="secondary" onclick="setStatus('${u.id}','remove')">Remove</button></td></tr>`).join('')}</table>
 <p><button onclick="boot()">Back</button></p></div>`;};
window.setStatus=async(id,status)=>{await api('/api/users/status',{method:'POST',body:JSON.stringify({id,status})});boot();};
function homeView(){
 company=null;applied=false;
 app.innerHTML=`<div class="card"><h1>1. Search and select company</h1>
 <p class="small">US listed companies, live SEC EDGAR filings. Reporting in local currency, USD.</p>
 <input id="q" placeholder="Type company name or ticker, for example Microsoft or MSFT" autocomplete="off">
 <div id="results" class="dropdown"></div><div id="work"></div></div>`;
 q.oninput=async()=>{if(q.value.length<1){results.innerHTML='';return;}
  const d=await api('/api/search?q='+encodeURIComponent(q.value));
  results.innerHTML=d.map(x=>`<div onclick="pick(${x.cik},'${x.ticker}','${esc(x.name).replaceAll("'","")}')"><b>${x.ticker}</b> ${esc(x.name)}</div>`).join('');};
}
window.pick=async(cik,ticker,name)=>{
 q.value=name;results.innerHTML='';
 work.innerHTML='<p>Loading SEC EDGAR filings...</p>';
 company=await api(`/api/company?cik=${cik}&ticker=${ticker}`);
 assump=deriveAssumptions(company);
 const rec=recommend(company.sector,company.sic);
 const w=Math.floor(100/rec.ids.length);
 selected=MODELS.map(m=>({id:m.id,on:rec.ids.includes(m.id),weight:rec.ids.includes(m.id)?w:0}));
 selected.find(s=>s.on).weight+=100-w*rec.ids.length;
 renderWork(rec);
};
function aVals(){const o={};for(const k in assump)o[k]=assump[k].value;return o;}
function renderWork(rec){
 const fin=(label,arr,key)=>`<tr><td>${label}</td>${arr.map((v,i)=>`<td class="num" onclick="sourcePop('${key}',${i})">${fmt(v,0)}</td>`).join('')}</tr>`;
 work.innerHTML=`
 <h2>${esc(company.name)} (${company.ticker})</h2>
 <p class="small">${esc(company.sector)} | Price $${fmt(company.price)} (${esc(company.priceSource)}) | USD million unless per share. Tap any number for its SEC source.</p>
 <table><tr><th>USD m</th>${company.years.map(y=>`<th>${y}</th>`).join('')}</tr>
 ${fin('Revenue',company.revenue,'revenue')}${fin('EBIT',company.ebit,'ebit')}${fin('Net income',company.netIncome,'netIncome')}
 ${fin('Depreciation',company.da,'da')}${fin('Capex',company.capex,'capex')}</table>
 <div class="card"><h2>2. Valuation models and target timeline</h2>
 <p class="small"><b>Recommended for this industry:</b> ${esc(rec.reason)}</p>
 ${MODELS.map(m=>{const s=selected.find(x=>x.id===m.id);return`<div class="row" style="align-items:center">
  <label style="flex:3"><input type="checkbox" style="width:auto" ${s.on?'checked':''} onchange="toggleModel('${m.id}',this.checked)">
  ${m.name} ${rec.ids.includes(m.id)?'<span class="badge">RECOMMENDED</span>':''}<br><span class="small">${m.use}</span></label>
  <input style="flex:1" type="number" value="${s.weight}" onchange="setWeight('${m.id}',this.value)" aria-label="weight percent"></div>`;}).join('')}
 <p id="wmsg" class="small"></p>
 <button onclick="applySelection()">Apply selection</button>
 <button class="secondary" onclick="replaceRecommended()">Replace with recommended set</button>
 <h3>Target timeline: <span id="hlab">${horizon} year</span></h3>
 <input class="slider" type="range" min="1" max="10" value="${horizon}" oninput="setHorizon(this.value)">
 </div>
 <div class="card"><h2>3. Assumptions, evidence based</h2>
 ${Object.entries(assump).map(([k,a])=>`<div class="row"><label style="flex:2"><b>${k}</b><br><span class="small">${esc(a.evidence)} Confidence: ${a.confidence}.</span></label>
 <input style="flex:1" type="number" step="0.001" value="${a.value}" onchange="setAssump('${k}',this.value)"></div>`).join('')}
 </div>
 <div class="card" id="controls"><h2>4. Generate report, one click</h2>
 <div class="row"><button class="secondary" onclick="setAudience('sell')">Generate sell-side report</button>
 <button class="secondary" onclick="setAudience('buy')">Generate buy-side memo</button></div>
 <p class="small">Report is generated from your selected models, timeframe and assumptions. Analyst can edit after generation, sign off before sharing.</p></div>
 <div id="report"></div>`;
 window._rec=rec;
}
window.setHorizon=v=>{horizon=+v;document.getElementById('hlab').textContent=horizon+' year';};
window.setAssump=(k,v)=>{assump[k].value=+v;};
window.setAudience=a=>{audience=a;generate();};
window.toggleModel=(id,on)=>{const s=selected.find(x=>x.id===id);s.on=on;if(!on)s.weight=0;applied=false;renderWork(window._rec);};
window.setWeight=(id,v)=>{selected.find(x=>x.id===id).weight=+v;applied=false;};
window.applySelection=()=>{
 const total=selected.filter(s=>s.on&&s.id!=='reverse').reduce((a,s)=>a+s.weight,0);
 if(Math.round(total)!==100){document.getElementById('wmsg').textContent=`Weights must total 100%. Current total ${total}%.`;return;}
 applied=true;document.getElementById('wmsg').textContent='Selection applied and locked: '+selected.filter(s=>s.on).map(s=>s.id+' '+s.weight+'%').join(', ');
};
window.replaceRecommended=()=>{const rec=window._rec;const w=Math.floor(100/rec.ids.length);
 selected=MODELS.map(m=>({id:m.id,on:rec.ids.includes(m.id),weight:rec.ids.includes(m.id)?w:0}));
 selected.find(s=>s.on).weight+=100-w*rec.ids.length;applied=false;renderWork(rec);};
window.sourcePop=(key,i)=>{const s=company.sources[key]?.[i]||company.sources[key]?.at(-1);
 popup.classList.remove('hidden');
 popup.innerHTML=s?`<b>Source</b><p>XBRL tag: ${esc(s.tag)}<br>Form ${esc(s.form)}, filed ${esc(s.filed)}, period end ${esc(s.end)}<br>Accession ${esc(s.accession)}</p>
 <p><a href="${s.url}" target="_blank" rel="noopener">Open company report in new window</a></p>
 <button class="secondary" onclick="popup.classList.add('hidden')">Close</button>`:'Source not reported in filing.';};
window.generate=()=>{
 if(!applied){alert('Click Apply selection first. Your exact ticks will be locked.');return;}
 const sel=selected.filter(s=>s.on);
 const v=valueCompany(company,aVals(),sel,horizon);
 const bear=valueCompany(company,{...aVals(),growth:aVals().growth-0.03,ebitMargin:aVals().ebitMargin-0.02},sel,horizon);
 const bull=valueCompany(company,{...aVals(),growth:aVals().growth+0.03,ebitMargin:aVals().ebitMargin+0.02},sel,horizon);
 const title=audience==='sell'?'Sell-side equity research report':'Buy-side investment committee memo';
 const rating=audience==='buy'?'No published rating':(v.sanity?'Rating withheld, sanity check':(v.rating||'Rating unavailable, price missing')+(v.rating?' (model implied)':''));
 const cover={rating,price:fmt(company.price),target:fmt(v.target),totalReturn:pct(v.totalReturn),annualised:pct(v.annualised)};
 const sections=audience==='sell'?['rating','target','catalysts','estimates','risks','disclosures']:['variant view','downside','sizing','break triggers','estimates','risks','conclusion'];
 const qc=qcReport({company,assumptions:assump,values:aVals(),selected:sel,horizon,audience,valuation:v,bear,bull,cover,sections});
 if(!qc.ok){
  document.getElementById('report').innerHTML=`<div class="card"><h2>QC check failed, report not generated</h2>
  <p>The pre-report QC agent found ${qc.failures.length} issue(s). Fix these first, a false report will not be shown.</p>
  <ul>${qc.failures.map(f=>`<li><b>${esc(f.check)}</b><br><span class="small">Fix: ${esc(f.fix)}</span></li>`).join('')}</ul>
  ${qc.warnings.length?`<h3>Analyst flags</h3><ul>${qc.warnings.map(f=>`<li><b>${esc(f.check)}</b><br><span class="small">${esc(f.fix)}</span></li>`).join('')}</ul>`:''}</div>`;
  document.getElementById('report').scrollIntoView({behavior:'smooth'});return;
 }
 const qcFlags=qc.warnings.length?`<div class="card"><h2>QC analyst flags</h2><ul>${qc.warnings.map(f=>`<li><b>${esc(f.check)}</b><br><span class="small">${esc(f.fix)}</span></li>`).join('')}</ul></div>`:'';
 document.getElementById('report').innerHTML=qcFlags+`<article class="report" contenteditable="true">
 <p class="small">ResearchDesk | ${title} | DRAFT until analyst sign-off | ${new Date().toLocaleDateString('en-GB')}</p>
 <h1>${esc(company.name)} (${company.ticker})</h1>
 <div class="cover"><div>Rating<b>${rating}</b></div><div>Price<b>$${fmt(company.price)}</b></div>
 <div>${horizon}-year target<b>$${fmt(v.target)}</b></div><div>Implied return<b>${pct(v.totalReturn)}</b>${pct(v.annualised)} a year</div></div>
 ${v.sanity?`<p class="warn">Sanity check: model value is more than 40% from the market price. Market implied growth is ${pct(v.impliedGrowth)} against assumed ${pct(aVals().growth)}. This usually means the market is pricing faster growth, higher margins, or a lower discount rate than the model, or the model multiples are too conservative. Do not publish until the analyst reconciles that gap in writing.</p>`:''}
 <h2>Key points</h2><ul>
 <li>Revenue ${fmt(company.revenue.at(-1),0)} USD m in ${company.years.at(-1)}, EBIT margin ${pct(company.ebit.at(-1)/company.revenue.at(-1))}.</li>
 <li>Valuation uses ${sel.map(s=>s.id).join(', ')} at the weights applied by the analyst.</li>
 <li>Bear case $${fmt(bear.target)}, base $${fmt(v.target)}, bull $${fmt(bull.target)} at ${horizon} year horizon.</li></ul>
 <h2>1. Investment thesis</h2>
 <p>The model value of $${fmt(v.pv)} a share today rolls to a ${horizon} year target of $${fmt(v.target)}, against a price of $${fmt(company.price)}. The gap is explained by assumed growth of ${pct(aVals().growth)}, EBIT margin of ${pct(aVals().ebitMargin)} and WACC of ${pct(aVals().wacc)}, compared with growth of ${pct(v.impliedGrowth)} implied by the current price. Catalysts to watch are the next filing, margin delivery against the assumption range, and capex returning toward depreciation.</p>
 <h2>2. Valuation</h2>
 <table><tr><th>Model</th><th>Value a share, USD</th><th>Weight</th></tr>
 ${sel.map(s=>`<tr><td>${s.id}</td><td>${fmt(v.vals[s.id])}</td><td>${s.weight}%</td></tr>`).join('')}</table>
 <p>Terminal value is ${pct(v.tvShare)} of enterprise value. Ratings use 12-month total return bands: Buy above 15%, Hold from -5% to 15%, Sell below -5%. Longer horizons show total and annualised return.</p>
 <h2>3. Estimates and financial summary</h2>
 <h3>Historical financials, USD m</h3>
 <table><tr><th>USD m</th>${company.years.map(y=>`<th>${y}</th>`).join('')}</tr>
 <tr><td>Revenue</td>${company.revenue.map(x=>`<td>${fmt(x,0)}</td>`).join('')}</tr>
 <tr><td>EBIT</td>${company.ebit.map(x=>`<td>${fmt(x,0)}</td>`).join('')}</tr>
 <tr><td>Net income</td>${company.netIncome.map(x=>`<td>${fmt(x,0)}</td>`).join('')}</tr>
 <tr><td>EPS, USD</td>${(company.eps||[]).map(x=>`<td>${fmt(x)}</td>`).join('')}</tr></table>
 <h3>Forecast, USD m</h3>
 <table><tr><th>Forecast year</th>${v.rows.slice(0,5).map(r=>`<th>+${r.year}E</th>`).join('')}</tr>
 <tr><td>Revenue</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.revenue,0)}</td>`).join('')}</tr>
 <tr><td>EBIT</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.ebit,0)}</td>`).join('')}</tr>
 <tr><td>Net income</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.netIncome,0)}</td>`).join('')}</tr>
 <tr><td>Free cash flow to firm</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.fcff,0)}</td>`).join('')}</tr>
 <tr><td>Free cash flow to equity</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.fcfe,0)}</td>`).join('')}</tr>
 <tr><td>EPS, USD</td>${v.rows.slice(0,5).map(r=>`<td>${company.shares?fmt(r.netIncome/company.shares):'n/a'}</td>`).join('')}</tr></table>
 <h3>Key ratios</h3>
 <table><tr><th>Ratio</th><th>Latest actual</th><th>+1E</th><th>+3E</th><th>+5E</th></tr>
 <tr><td>Revenue growth</td><td>${pct(company.revenue.at(-1)/company.revenue.at(-2)-1)}</td><td>${pct(v.rows[0].revenue/company.revenue.at(-1)-1)}</td><td>${pct(v.rows[2].revenue/v.rows[1].revenue-1)}</td><td>${pct(v.rows[4].revenue/v.rows[3].revenue-1)}</td></tr>
 <tr><td>EBIT margin</td><td>${pct(company.ebit.at(-1)/company.revenue.at(-1))}</td><td>${pct(v.rows[0].ebit/v.rows[0].revenue)}</td><td>${pct(v.rows[2].ebit/v.rows[2].revenue)}</td><td>${pct(v.rows[4].ebit/v.rows[4].revenue)}</td></tr>
 <tr><td>Net margin</td><td>${pct(company.netIncome.at(-1)/company.revenue.at(-1))}</td><td>${pct(v.rows[0].netIncome/v.rows[0].revenue)}</td><td>${pct(v.rows[2].netIncome/v.rows[2].revenue)}</td><td>${pct(v.rows[4].netIncome/v.rows[4].revenue)}</td></tr>
 <tr><td>P/E at current price</td><td>${company.eps?.at(-1)?fmt(company.price/company.eps.at(-1),1):'n/a'}</td><td>${company.shares?fmt(company.price/(v.rows[0].netIncome/company.shares),1):'n/a'}</td><td>${company.shares?fmt(company.price/(v.rows[2].netIncome/company.shares),1):'n/a'}</td><td>${company.shares?fmt(company.price/(v.rows[4].netIncome/company.shares),1):'n/a'}</td></tr>
 <tr><td>FCF yield</td><td>n/a</td><td>${company.shares&&company.price?fmt(v.rows[0].fcfe/company.shares/company.price*100,1)+'%':'n/a'}</td><td>${company.shares&&company.price?fmt(v.rows[2].fcfe/company.shares/company.price*100,1)+'%':'n/a'}</td><td>${company.shares&&company.price?fmt(v.rows[4].fcfe/company.shares/company.price*100,1)+'%':'n/a'}</td></tr>
 <tr><td>ROE</td><td>${pct(company.roe)}</td><td colspan="3">See assumptions, equity rolls with retained earnings in full model</td></tr>
 <tr><td>Net debt, USD m</td><td>${fmt(company.netDebt,0)}</td><td colspan="3">Backend sourced from filing, cash and debt in appendix sources</td></tr></table>
 <p class="small">Forecasts are model estimates from the assumptions above, not company guidance or consensus. Ratios use current price where shown.</p>
 ${audience==='sell'?`<h2>4. Catalysts and what to watch</h2><p>Next filing, guidance change, margin delivery against the assumption range, capex intensity, and capital return. Rating and target are for external clients and must be confirmed by the named analyst at sign-off, with conflicts and disclosures in the appendix.</p>`:`<h2>4. Variant view and portfolio decision</h2><p>Market implied growth is ${pct(v.impliedGrowth)} against our assumed ${pct(aVals().growth)}. The variant view is that gap. Downside to bear case is ${pct(bear.target/company.price-1)}, upside to bull case is ${pct(bull.target/company.price-1)}. Size the position so bear case loss fits the portfolio risk budget, add only on evidence that growth or margin is tracking above the break triggers, and exit or trim if revenue growth or EBIT margin falls outside the historical range for two filings. This memo is internal, no rating is published.</p>`}
 <h2>5. Risks</h2>
 <p>Key risks are growth below the assumed path, margin compression, capex staying above depreciation, higher discount rates, and filing restatements. Break triggers: revenue growth or EBIT margin outside the historical range shown in assumptions, or net debt rising while free cash flow falls.</p>
 ${audience==='buy'?`<h2>6. Conclusion for the investment committee</h2><p>Expected return is ${pct(v.totalReturn)} over ${horizon} years, downside to the bear case is ${pct(bear.target/company.price-1)}. Position size should reflect that downside and liquidity. No rating is published in a buy-side memo.</p>`:''}
 <h2>Appendix: sources, method, disclosures</h2>
 <p>Financials from SEC EDGAR XBRL filings. ${company.filings.slice(0,3).map(f=>`<a href="${f.url}" target="_blank" rel="noopener">${f.form} filed ${f.filed}</a>`).join(', ')}. Price source: ${esc(company.priceSource)}. Arithmetic is deterministic code, AI does not calculate figures. Consensus is not shown because no licensed consensus feed is connected. This draft needs analyst sign-off. Not investment advice.</p>
 </article>
 <p id="controls"><button onclick="window.print()">Download or print PDF</button></p>`;
 document.getElementById('report').scrollIntoView({behavior:'smooth'});
};
boot();
