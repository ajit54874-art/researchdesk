import{MODELS,recommend,deriveAssumptions,applyHorizonAssumptions,horizonProfile,valueCompany,prepareReport,sliderRange,formatAssumption,liveTargetPreview,fmt,pct}from'/model.js';
import{downloadReportPptx}from'./pptx.js';
import{openPrintWindow}from'./print.js';
const app=document.getElementById('app'),userbar=document.getElementById('userbar'),popup=document.getElementById('popup');
const el=id=>document.getElementById(id);
let token=localStorage.getItem('rd_token'),me=null,company=null,assump=null,selected=[],horizon=1,audience='sell',applied=false;
let currentSavedId=null,generatedSnapshot=null,lastReportHtml='',sampleLoading=false;
let manualAssumptions=new Set();
const api=async(p,o={})=>{const r=await fetch(p,{...o,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})}});
 const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||r.status);return d;};
const curSym=()=>company?.currency==='INR'?'₹':'$';
const unitLabel=()=>company?.unit==='crore'?'INR crore':(company?.currency||'USD')+' m';
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function boot(){
 if(token){try{me=await api('/api/auth/me');}catch(e){token=null;localStorage.removeItem('rd_token');}}
 userbar.innerHTML=me?`<span style="display:inline-block;line-height:1.1">${esc(me.name)}${me.role==='admin'?'<br><span class="small">Owner</span>':''}</span> <button class="secondary" onclick="showLibrary()">Saved reports</button> ${me.role==='admin'&&me.pending?`<button class="secondary" onclick="showUsers()">Users (${me.pending} pending)</button>`:me.role==='admin'?'<button class="secondary" onclick="showUsers()">Users</button>':''} <button class="secondary" onclick="logout()">Sign out</button>`:'';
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
window.goHome=()=>homeView();
window.showUsers=async()=>{const users=await api('/api/users');
 app.innerHTML=`<div class="card"><h1>Users</h1><p class="small">Pending badge in the header is the notification. Email notification needs an email service.</p>
 <table><tr><th>Name</th><th>Email</th><th>Status</th><th>Action</th></tr>
 ${users.map(u=>`<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${u.status}</td><td>
 <button class="secondary" onclick="setStatus('${u.id}','approved')">Approve</button>
 <button class="secondary" onclick="setStatus('${u.id}','suspended')">Suspend</button>
 <button class="secondary" onclick="setStatus('${u.id}','rejected')">Reject</button>
 <button class="secondary" onclick="setStatus('${u.id}','remove')">Remove</button></td></tr>`).join('')}</table>
 <p><button onclick="goHome()">Back to search</button></p></div>`;};
window.setStatus=async(id,status)=>{await api('/api/users/status',{method:'POST',body:JSON.stringify({id,status})});boot();};
function searchCardHtml(){
 return`<div class="card"><h1>1. Search and select company</h1>
 <p class="small">US listed companies from SEC EDGAR filings, and Indian companies in INR crore from their published annual reports filed on BSE. One row per company, even if listed on both NSE and BSE. Search RELIANCE, TCS, HDFCBANK or MSFT.</p>
 <div class="actions">
  <button id="sampleBtn" onclick="loadSample()">Try Microsoft sample report</button>
  <button class="secondary" onclick="showLibrary()">My saved reports</button>
 </div>
 <p id="homeMsg" class="small">New here? The sample loads Microsoft, applies the recommended models and generates a sell-side report in one click.</p>
 <input id="q" placeholder="Type company name or ticker, for example Reliance, TCS, HDFCBANK, Microsoft or MSFT" autocomplete="off">
 <div id="results" class="dropdown"></div><div id="work"></div></div>`;
}
function bindSearch(){
 const qEl=el('q'),resultsEl=el('results');if(!qEl||!resultsEl)return;
 qEl.oninput=async()=>{if(qEl.value.length<1){resultsEl.innerHTML='';return;}
  const d=await api('/api/search?q='+encodeURIComponent(qEl.value));
  resultsEl.innerHTML=d.map(x=>`<div onclick="pick(${x.cik||'null'},'${x.ticker}','${esc(x.name).replaceAll("'","")}','${x.market||'US'}')"><b>${x.ticker.replace(/\.(NS|BO)$/,'')}</b> ${esc(x.name)} <span class="small">${esc(x.exchange||'')}</span></div>`).join('');};
}
function ensureWorkShell(){
 if(el('work'))return;
 app.innerHTML=searchCardHtml();bindSearch();
 if(company&&el('q'))el('q').value=company.name;
}
function homeView(){
 company=null;assump=null;selected=[];applied=false;currentSavedId=null;generatedSnapshot=null;lastReportHtml='';manualAssumptions=new Set();
 app.innerHTML=searchCardHtml();bindSearch();
}
window.loadSample=async()=>{
 if(sampleLoading)return;
 sampleLoading=true;
 if(!el('q'))homeView();
 const btn=el('sampleBtn'),msg=el('homeMsg');
 if(btn){btn.disabled=true;btn.textContent='Loading Microsoft sample...';}
 if(msg)msg.textContent='Loading Microsoft from SEC EDGAR, applying recommended models and running QC.';
 try{
  horizon=1;audience='sell';
  const results=await api('/api/search?q='+encodeURIComponent('MSFT'));
  const msft=results.find(x=>x.ticker==='MSFT');
  if(!msft)throw new Error('Microsoft was not found in the live company search.');
  await pick(msft.cik,msft.ticker,msft.name);
  applySelection();
  if(!applied)throw new Error('Recommended model weights could not be applied.');
  setAudience('sell');
  const note=document.createElement('p');
  note.className='small sample-note';
  note.textContent='Sample report: Microsoft, recommended models, 1-year sell-side view. Change any assumption slider to see the live target move, then regenerate.';
  el('report')?.prepend(note);
 }catch(e){
  if(msg)msg.textContent='Sample could not load: '+e.message;
  else alert('Sample could not load: '+e.message);
 }finally{
  sampleLoading=false;
  const currentBtn=el('sampleBtn');
  if(currentBtn){currentBtn.disabled=false;currentBtn.textContent='Try Microsoft sample report';}
 }
};
function captureReportHtml(){
 const reportEl=el('report');
 if(reportEl&&reportEl.innerHTML.trim())lastReportHtml=reportEl.innerHTML;
}
window.backToWorkspace=()=>{
 if(company&&assump&&selected.length){
  renderWork(window._rec||recommend(company.sector,company.sic));
  if(lastReportHtml&&el('report')){
   el('report').innerHTML=lastReportHtml;
   if(generatedSnapshot&&lastReportHtml.includes('generatedReport')&&!lastReportHtml.includes('data-save-report'))
    el('report').insertAdjacentHTML('beforeend',reportControlsHtml());
  }
 }else homeView();
};
const audienceLabel=a=>a==='buy'?'Buy-side memo':'Sell-side report';
const savedDate=v=>v?new Date(v).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'}):'';
window.showLibrary=async()=>{
 captureReportHtml();
 app.innerHTML=`<div class="card"><h1>My saved reports</h1>
 <p class="small">Only you can see, open or delete reports in your library.</p>
 <div class="actions"><button class="secondary" onclick="backToWorkspace()">Back to workspace</button>
 <button onclick="loadSample()">Try Microsoft sample report</button></div>
 <div id="library"><p>Loading saved reports...</p></div></div>`;
 try{
  const reports=await api('/api/reports');
  const box=el('library');if(!box)return;
  if(!reports.length){
   box.innerHTML=`<p>No saved reports yet.</p><p class="small">Generate a report, check it, then click Save report. It will appear here for reopening, editing and PDF download.</p>`;
   return;
  }
  box.innerHTML=reports.map(r=>`<div class="library-item">
   <div><b>${esc(r.title)}</b><br><span class="small">${esc(r.ticker)} | ${audienceLabel(r.audience)} | ${r.horizon}-year target $${fmt(r.target)} | Price $${fmt(r.price)}${r.rating?' | '+esc(r.rating):''}<br>Saved ${savedDate(r.updatedAt)}</span></div>
   <div class="actions"><button onclick="openSavedReport('${r.id}')">Open</button>
   <button class="secondary" onclick="deleteSavedReport('${r.id}')">Delete</button></div></div>`).join('');
 }catch(e){
  const box=el('library');if(box)box.innerHTML=`<p class="warn">Saved reports could not load: ${esc(e.message)}</p>`;
 }
};
window.openSavedReport=async(id)=>{
 app.innerHTML='<div class="card"><p>Opening saved report...</p></div>';
 try{
  const r=await api('/api/reports/'+encodeURIComponent(id));
  currentSavedId=r.id;
  generatedSnapshot=r.state?.snapshot||r.state||null;
  lastReportHtml=r.reportHtml;
  app.innerHTML=`<div class="card no-print"><h1>${esc(r.title)}</h1>
  <p class="small">${esc(r.ticker)} | ${audienceLabel(r.audience)} | ${r.horizon}-year target $${fmt(r.target)} | Saved ${savedDate(r.updatedAt)}. Edit the report below, then save changes.</p>
  <div class="actions">
   <button class="secondary" onclick="showLibrary()">Back to saved reports</button>
   ${generatedSnapshot?.company?'<button class="secondary" onclick="restoreSavedInputs()">Restore inputs</button>':''}
   <button data-save-report onclick="saveReport()">Save changes</button>
   <button class="secondary" onclick="printReport()">Download or print PDF</button>
   <button class="secondary" onclick="downloadPptx()">Download PPT</button>
   <button class="secondary" onclick="deleteSavedReport('${r.id}')">Delete</button>
  </div><p id="saveMsg" class="small"></p></div>
  <div id="report">${r.reportHtml}</div>`;
  const article=el('report')?.querySelector('article');
  if(article){article.id='generatedReport';article.contentEditable='true';}
 }catch(e){
  app.innerHTML=`<div class="card"><h1>Saved report could not open</h1><p class="warn">${esc(e.message)}</p>
  <button class="secondary" onclick="showLibrary()">Back to saved reports</button></div>`;
 }
};
window.restoreSavedInputs=()=>{
 const s=generatedSnapshot;
 if(!s?.company)return;
 captureReportHtml();
 company=s.company;assump=s.assump;selected=s.selected;horizon=s.horizon||1;audience=s.audience||'sell';applied=true;manualAssumptions=new Set(s.manualKeys||[]);
 window._rec=s.rec||recommend(company.sector,company.sic);
 renderWork(window._rec);
 if(el('report'))el('report').innerHTML=lastReportHtml+reportControlsHtml();
 const article=el('report')?.querySelector('article');
 if(article){article.id='generatedReport';article.contentEditable='true';}
 el('report')?.scrollIntoView({behavior:'smooth'});
};
window.deleteSavedReport=async(id)=>{
 if(!confirm('Delete this saved report? This cannot be undone.'))return;
 try{
  await api('/api/reports/'+encodeURIComponent(id),{method:'DELETE'});
  if(currentSavedId===id){currentSavedId=null;generatedSnapshot=null;lastReportHtml='';}
  showLibrary();
 }catch(e){alert('Delete failed: '+e.message);}
};
window.pick=async(cik,ticker,name,market='US')=>{
 const qEl=el('q'),resultsEl=el('results'),workEl=el('work');
 if(qEl)qEl.value=name;
 if(resultsEl)resultsEl.innerHTML='';
 if(workEl)workEl.innerHTML=market==='IN'?'<p>Loading Indian annual financials in INR crore...</p>':'<p>Loading SEC EDGAR filings...</p>';
 company=await api(`/api/company?cik=${cik||''}&ticker=${encodeURIComponent(ticker)}&market=${market}`);
 assump=deriveAssumptions(company,horizon);manualAssumptions=new Set();
 for(const k in assump)assump[k].autoValue=assump[k].value;
 currentSavedId=null;generatedSnapshot=null;lastReportHtml='';
 const rec=recommend(company.sector,company.sic);
 const w=Math.floor(100/rec.ids.length);
 selected=MODELS.map(m=>({id:m.id,on:rec.ids.includes(m.id),weight:rec.ids.includes(m.id)?w:0}));
 selected.find(s=>s.on).weight+=100-w*rec.ids.length;
 applied=false;
 renderWork(rec);
};
function factorTableHtml(a){
 if(!a?.factors?.length)return'';
 return`<details class="factor-details"><summary>Company factors behind this assumption</summary>
 <table><tr><th>Factor</th><th>This company</th><th>Effect</th></tr>
 ${a.factors.map(f=>`<tr><td>${esc(f.factor)}</td><td>${esc(f.observation)}</td><td>${esc(f.effect)}</td></tr>`).join('')}</table></details>`;
}
function aVals(){const o={};for(const k in assump)o[k]=assump[k].value;return o;}
function renderWork(rec){
 ensureWorkShell();
 for(const k in assump)if(assump[k].autoValue==null)assump[k].autoValue=assump[k].value;
 const fin=(label,arr,key)=>`<tr><td>${label}</td>${arr.map((v,i)=>`<td class="num" onclick="sourcePop('${key}',${i})">${fmt(v,0)}${company.derived?.[key]?.[i]?' <span title="'+(company.estimated?.[key]?.[i]?'Estimated from this company reported ratio, tap for formula':'Derived from reported filing components, tap for formula')+'">†</span>':''}</td>`).join('')}</tr>`;
 const dq=company.dataQuality||{};
 const dqNote=[dq.predecessor?esc(dq.predecessor.note):'',
  dq.derived?.length?'† Derived or estimated from reported figures, tap the figure for the formula.':'',
  dq.missing?.length?`Still not reported or calculable: ${dq.missing.join(', ')}.`:'',dq.basisChange?esc(dq.basisChange.note):'',dq.note?esc(dq.note):''].filter(Boolean).join(' ');
 el('work').innerHTML=`
 <h2>${esc(company.name)} (${company.ticker})</h2>
 <p class="small">${esc(company.sector)}${company.exchange?' | '+esc(company.exchange):''} | Price ${curSym()}${fmt(company.price)} (${esc(company.priceSource)}) | ${unitLabel()} unless per share. Tap any number for its source.</p>
 ${dqNote?`<p class="small">${dqNote}</p>`:''}
 <table><tr><th>${unitLabel()}</th>${company.years.map((y,i)=>`<th>${y}<br><span class="small">${esc(company.periodEnds?.[i]||'')}</span></th>`).join('')}</tr>
 ${fin('Revenue',company.revenue,'revenue')}${fin('EBIT',company.ebit,'ebit')}${fin('Net income',company.netIncome,'netIncome')}
 ${fin('Depreciation',company.da,'da')}${fin('Capex',company.capex,'capex')}</table>
 <div class="card"><h2>2. Valuation models and target timeline</h2>
 <p class="small"><b>Recommended for this industry:</b> ${esc(rec.reason)}</p>
 ${MODELS.map(m=>{const s=selected.find(x=>x.id===m.id);return`<div class="row" style="align-items:center">
  <label style="flex:3"><input type="checkbox" style="width:auto" ${s.on?'checked':''} onchange="toggleModel('${m.id}',this.checked)">
  ${m.name} ${rec.ids.includes(m.id)?'<span class="badge">RECOMMENDED</span>':''}<br><span class="small">${m.use}</span></label>
  <input style="flex:1" type="number" value="${s.weight}" oninput="setWeight('${m.id}',this.value)" aria-label="weight percent"></div>`;}).join('')}
 <p id="wmsg" class="small"></p>
 <button onclick="applySelection()">Apply selection</button>
 <button class="secondary" onclick="replaceRecommended()">Replace with recommended set</button>
 <h3>Target timeline: <span id="hlab">${horizon} year</span></h3>
 <input class="slider" type="range" min="1" max="10" value="${horizon}" oninput="setHorizon(this.value)">
 </div>
 <div class="card"><h2>3. Assumptions, evidence based</h2>
 <p class="small">Agent assumptions are company-specific, derived from this company's revenue acceleration, margin and capex trends, FCF conversion, leverage, ROE, size and SIC, not sector averages. Two companies in the same industry will not get the same growth, margin, WACC or multiples unless their evidence is truly the same. Open the factor table under any assumption to see why. They also adjust automatically to the selected timeframe: 1 year uses recent growth, margin and current multiples, while 5 to 10 years fade growth toward terminal growth, mean-revert margin, move capex toward depreciation, normalise multiples, keep WACC stable and widen the scenario band at lower confidence. They are reconciled automatically inside their evidence ranges before a report is generated. If you move a slider or type your own value, that assumption becomes analyst-set: it stays exactly as entered when the timeframe changes, and QC can block the report if it fails. Reset returns to agent assumptions for the selected timeframe.</p>
 <p id="horizonBasis" class="small"><b>${esc(horizonProfile(horizon).label)} basis:</b> ${esc(horizonProfile(horizon).basis)} ${esc(horizonProfile(horizon).confidenceNote)}</p>
 <p><button class="secondary" onclick="resetAgentAssumptions()">Reset to agent assumptions</button> <span id="manualMsg" class="small"></span></p>
 <div id="livePreview" class="live-preview" aria-live="polite"></div>
 ${Object.entries(assump).map(([k,a])=>{const cfg=sliderRange(k,a.value);return`<div class="assumption">
  <div class="assumption-head"><label for="slider-${k}"><b>${esc(cfg.label)}</b></label>
  <span id="assumpVal-${k}" class="assumption-value">${formatAssumption(k,a.value)}</span></div>
  <p class="small" id="assumpEvidence-${k}">${esc(a.evidence)} Confidence: ${a.confidence}.</p>
  <div id="assumpFactors-${k}">${factorTableHtml(a)}</div>
  <div class="slider-row">
   <input id="slider-${k}" class="slider" type="range" min="${cfg.min}" max="${cfg.max}" step="${cfg.step}" value="${a.value}"
    oninput="setAssump('${k}',this.value)" aria-label="${esc(cfg.label)} slider">
   <input id="assump-${k}" type="number" step="${cfg.step}" value="${a.value}"
    oninput="setAssump('${k}',this.value)" aria-label="${esc(cfg.label)} value">
  </div></div>`;}).join('')}
 </div>
 <div class="card" id="controls"><h2>4. Generate report, one click</h2>
 <div class="row"><button class="secondary" onclick="setAudience('sell')">Generate sell-side report</button>
 <button class="secondary" onclick="setAudience('buy')">Generate buy-side memo</button></div>
 <p class="small">Report is generated from your selected models, timeframe and assumptions. Analyst can edit after generation, sign off before sharing.</p></div>
 <div id="report"></div>`;
 window._rec=rec;
 updateLiveTarget();
}
function updateLiveTarget(){
 const box=el('livePreview');if(!box||!company||!assump)return;
 const preview=liveTargetPreview(company,aVals(),selected,horizon,{assumptions:assump,manualKeys:[...manualAssumptions]});
 const manualMsg=el('manualMsg');if(manualMsg)manualMsg.textContent=manualAssumptions.size?`Analyst-set assumption(s): ${[...manualAssumptions].join(', ')}. QC checks these exactly as entered.`:'All assumptions are agent-selected and will auto-reconcile if needed.';
 if(!preview.ok){
  box.innerHTML=`<b>Live target preview</b><span>${esc(preview.message)}</span>`;
  return;
 }
 box.innerHTML=`<div><span class="small">${horizon}-year live target</span><b>${curSym()}${fmt(preview.target)}</b></div>
 <div><span class="small">Model value today</span><b>${curSym()}${fmt(preview.pv)}</b></div>
 <div><span class="small">Implied return</span><b>${pct(preview.totalReturn)}</b><span class="small">${pct(preview.annualised)} a year</span></div>
 <div><span class="small">12-month rating check</span><b>${preview.sanity?(manualAssumptions.size?'QC blocked':'Rating withheld'):esc(preview.rating||'Check price')}</b></div>
 ${preview.message?`<p class="warn">${esc(preview.message)}</p>`:'<p class="small">Preview only. Generate the report to run full QC and save it.</p>'}`;
}
window.setHorizon=v=>{
 horizon=+v;const label=el('hlab');if(label)label.textContent=horizon+' year';
 if(company&&assump){
  // Agent assumptions move to the new timeframe basis live. Analyst-set
  // values are preserved exactly; only their evidence and agent autoValue
  // update, so returning to the agent value clears the manual flag.
  assump=applyHorizonAssumptions(company,assump,[...manualAssumptions],horizon);
  const hp=horizonProfile(horizon),basisEl=el('horizonBasis');
  if(basisEl)basisEl.innerHTML=`<b>${esc(hp.label)} basis:</b> ${esc(hp.basis)} ${esc(hp.confidenceNote)}`;
  for(const k in assump){
   const a=assump[k],slider=el('slider-'+k),input=el('assump-'+k),valLabel=el('assumpVal-'+k),ev=el('assumpEvidence-'+k),factorsEl=el('assumpFactors-'+k);
   if(slider){const cfg=sliderRange(k,a.value);slider.min=cfg.min;slider.max=cfg.max;slider.value=a.value;}
   if(input)input.value=a.value;
   if(valLabel)valLabel.textContent=formatAssumption(k,a.value);
   if(ev)ev.textContent=a.evidence+' Confidence: '+a.confidence+'.';
   if(factorsEl)factorsEl.innerHTML=factorTableHtml(a);
  }
 }
 updateLiveTarget();
};
window.setAssump=(k,v)=>{
 if(String(v).trim()==='')return;
 const value=Number(v);if(!assump?.[k]||!isFinite(value))return;
 assump[k].value=value;
 if(assump[k].autoValue==null)assump[k].autoValue=value;
 if(Math.abs(value-assump[k].autoValue)>1e-9)manualAssumptions.add(k);else manualAssumptions.delete(k);
 const slider=el('slider-'+k),input=el('assump-'+k),label=el('assumpVal-'+k);
 if(slider&&Number(slider.value)!==value)slider.value=value;
 if(input&&Number(input.value)!==value)input.value=value;
 if(label)label.textContent=formatAssumption(k,value);
 updateLiveTarget();
};
window.resetAgentAssumptions=(regenerate=false)=>{
 if(!company)return;
 assump=deriveAssumptions(company,horizon);manualAssumptions=new Set();
 for(const k in assump)assump[k].autoValue=assump[k].value;
 renderWork(window._rec||recommend(company.sector,company.sic));
 if(regenerate&&applied)generate();
};
window.setAudience=a=>{audience=a;generate();};
window.toggleModel=(id,on)=>{const s=selected.find(x=>x.id===id);s.on=on;if(!on)s.weight=0;applied=false;renderWork(window._rec);};
window.setWeight=(id,v)=>{selected.find(x=>x.id===id).weight=+v;applied=false;updateLiveTarget();};
window.applySelection=()=>{
 const total=selected.filter(s=>s.on&&s.id!=='reverse').reduce((a,s)=>a+s.weight,0);
 if(Math.round(total)!==100){el('wmsg').textContent=`Weights must total 100%. Current total ${total}%.`;updateLiveTarget();return;}
 applied=true;el('wmsg').textContent='Selection applied and locked: '+selected.filter(s=>s.on).map(s=>s.id+' '+s.weight+'%').join(', ');
 updateLiveTarget();
};
window.replaceRecommended=()=>{const rec=window._rec;const w=Math.floor(100/rec.ids.length);
 selected=MODELS.map(m=>({id:m.id,on:rec.ids.includes(m.id),weight:rec.ids.includes(m.id)?w:0}));
 selected.find(s=>s.on).weight+=100-w*rec.ids.length;applied=false;renderWork(rec);};
window.sourcePop=(key,i)=>{const s=company.sources[key]?.[i];
 popup.classList.remove('hidden');
 if(!s){popup.innerHTML=`<b>Source</b><p>Not reported in the source data and not calculable from reported components for this period.</p>
 <button class="secondary" onclick="popup.classList.add('hidden')">Close</button>`;return;}
 const comp=s.components?.length?`<p>Components:<br>${s.components.map(c=>`${esc(c.tag)} (${esc(c.form)}, filed ${esc(c.filed)}, period end ${esc(c.end)})`).join('<br>')}</p>`:'';
 popup.innerHTML=`<b>Source: ${s.derived?'Derived':'Reported'}</b>
 <p>${s.derived?`Formula: ${esc(s.formula||'calculated from reported components')}<br>`:''}Field: ${esc(s.tag)}<br>Form ${esc(s.form)}${s.filed?', filed '+esc(s.filed):''}, period ${s.start?esc(s.start)+' to ':''}${esc(s.end)}${s.accession?'<br>Accession '+esc(s.accession):''}</p>
 ${comp}
 <p><a href="${s.url}" target="_blank" rel="noopener">Open company report in new window</a></p>
 <button class="secondary" onclick="popup.classList.add('hidden')">Close</button>`;};
const cloneJson=v=>JSON.parse(JSON.stringify(v));
// Print only the report: open a standalone window containing just the
// report article. Printing the app page hid the report with its workspace
// ancestors and produced a blank PDF. If the popup is blocked, fall back
// to printing this page, where the @media print CSS isolates the article.
window.printReport=()=>{
 const article=el('generatedReport')||document.querySelector('#report article.report')||document.querySelector('article.report');
 if(!article){alert('Generate a report first, then download the PDF.');return;}
 const title=article.querySelector('h1')?.textContent?.trim()||generatedSnapshot?.title||'ResearchDesk report';
 if(!openPrintWindow(article,title))window.print();
};
function reportControlsHtml(){
 return`<div id="controls" class="actions no-print">
 <button data-save-report onclick="saveReport()">${currentSavedId?'Save changes':'Save report'}</button>
 <button class="secondary" onclick="printReport()">Download or print PDF</button>
 <button class="secondary" onclick="downloadPptx()">Download PPT</button>
 <button class="secondary" onclick="showLibrary()">My saved reports</button>
 </div><p id="saveMsg" class="small no-print"></p>`;
}
window.saveReport=async()=>{
 const article=el('generatedReport');
 const msg=el('saveMsg');
 if(!article||!generatedSnapshot?.company){
  if(msg)msg.textContent='Generate a report first, then save it.';
  else alert('Generate a report first, then save it.');
  return;
 }
 const s=generatedSnapshot;
 const payload={id:currentSavedId||undefined,title:s.title,ticker:s.company.ticker,companyName:s.company.name,
  audience:s.audience,horizon:s.horizon,rating:s.rating,price:s.price,target:s.target,
  reportHtml:article.outerHTML,state:{snapshot:s}};
 const buttons=document.querySelectorAll('[data-save-report]');
 buttons.forEach(b=>{b.disabled=true;b.textContent='Saving...';});
 if(msg)msg.textContent='Saving to your library...';
 try{
  const saved=await api('/api/reports',{method:'POST',body:JSON.stringify(payload)});
  currentSavedId=saved.id;
  buttons.forEach(b=>{b.disabled=false;b.textContent='Save changes';});
  if(msg)msg.textContent='Saved to your library. Only you can open or delete it.';
  captureReportHtml();
 }catch(e){
  buttons.forEach(b=>{b.disabled=false;b.textContent=currentSavedId?'Save changes':'Save report';});
  if(msg)msg.textContent='Save failed: '+e.message;
  else alert('Save failed: '+e.message);
 }
};
window.downloadPptx=()=>{
 const s=generatedSnapshot;
 if(!s?.company){alert('Generate a report first, then download the PPT.');return;}
 try{
  let ppt=s.ppt;
  if(!ppt){
   // Older saved report: rebuild the same fixed-template data from its
   // saved inputs through the normal QC and reconciliation path.
   const vals={};for(const k in s.assump)vals[k]=s.assump[k].value;
   const prepared=prepareReport({company:s.company,assumptions:s.assump,values:vals,
    selected:s.selected.filter(x=>x.on),horizon:s.horizon,audience:s.audience,manualKeys:s.manualKeys||[]});
   if(!prepared.qc.ok)throw new Error('Saved inputs no longer pass QC. Restore inputs, check assumptions and regenerate before downloading PPT.');
   ppt={vals:prepared.values,assumptions:prepared.assumptions,valuation:prepared.valuation,bear:prepared.bear,bull:prepared.bull};
   s.ppt=ppt;s.horizonProfile=prepared.horizonProfile;s.reconciliation=prepared.reconciliation;
  }
  downloadReportPptx({company:s.company,audience:s.audience,horizon:s.horizon,rating:s.rating,
   selected:s.selected.filter(x=>x.on),vals:ppt.vals,assumptions:ppt.assumptions,
   valuation:ppt.valuation,bear:ppt.bear,bull:ppt.bull,
   horizonProfile:s.horizonProfile,reconciliation:s.reconciliation});
 }catch(e){alert('PPT download failed: '+e.message);}
};
window.generate=()=>{
 if(!applied){alert('Click Apply selection first. Your exact ticks will be locked.');return;}
 const sel=selected.filter(s=>s.on);
 // Agent-selected assumptions auto-reconcile inside evidence ranges.
 // Analyst-set assumptions are used exactly as entered and can QC-block.
 const prepared=prepareReport({company,assumptions:assump,values:aVals(),selected:sel,horizon,audience,manualKeys:[...manualAssumptions]});
 const vals=prepared.values,v=prepared.valuation,bear=prepared.bear,bull=prepared.bull;
 const title=audience==='sell'?'Sell-side equity research report':'Buy-side investment committee memo';
 const rating=prepared.rating,qc=prepared.qc,reconciliation=prepared.reconciliation;
 if(!qc.ok){
  currentSavedId=null;generatedSnapshot=null;
  const manual=manualAssumptions.size>0;
  el('report').innerHTML=`<div class="card"><h2>${manual?'QC check failed, report not generated':'Report cannot be generated yet'}</h2>
  <p>${manual?`Your analyst-set assumption(s) (${esc([...manualAssumptions].join(', '))}) were used exactly as entered and failed ${qc.failures.length} QC check(s). Fix them below, or reset to agent assumptions and the agent will reconcile automatically.`:'The required company data is incomplete, so a credible report cannot be generated yet. This is a data issue, not an assumption choice.'}</p>
  <ul>${qc.failures.map(f=>`<li><b>${esc(f.check)}</b><br><span class="small">Fix: ${esc(f.fix)}</span></li>`).join('')}</ul>
  ${qc.warnings.length?`<h3>Analyst flags</h3><ul>${qc.warnings.map(f=>`<li><b>${esc(f.check)}</b><br><span class="small">${esc(f.fix)}</span></li>`).join('')}</ul>`:''}
  ${manual?'<p><button onclick="resetAgentAssumptions(true)">Reset to agent assumptions and generate</button></p>':''}</div>`;
  lastReportHtml=el('report').innerHTML;el('report').scrollIntoView({behavior:'smooth'});return;
 }
 // Show the reconciled agent values in the assumption editor, so what the
 // user sees is exactly what the report used.
 if(!manualAssumptions.size){
  assump=prepared.assumptions;
  for(const k in assump){assump[k].autoValue=assump[k].value;
   const slider=el('slider-'+k),input=el('assump-'+k),label=el('assumpVal-'+k);
   if(slider)slider.value=assump[k].value;
   if(input)input.value=assump[k].value;
   if(label)label.textContent=formatAssumption(k,assump[k].value);}
  updateLiveTarget();
 }
 const qcFlags=manualAssumptions.size&&qc.warnings.length?`<div class="card"><h2>QC analyst flags</h2><ul>${qc.warnings.map(f=>`<li><b>${esc(f.check)}</b><br><span class="small">${esc(f.fix)}</span></li>`).join('')}</ul></div>`:'';
 const reconciliationHtml=reconciliation.adjustments.length?`<h3>Assumption reconciliation</h3>
 <p>Starting model value was ${curSym()}${fmt(reconciliation.initialValuation?.pv)} a share against a price of ${curSym()}${fmt(company.price)}. Before generating this report, agent-selected assumptions were reconciled inside their evidence ranges to a model value of ${curSym()}${fmt(v.pv)} a share. No assumption was moved outside its range shown below.</p>
 <table><tr><th>Assumption</th><th>Agent starting value</th><th>Reconciled value</th><th>Range used</th><th>Reason</th></tr>
 ${reconciliation.adjustments.map(adj=>`<tr><td>${esc(adj.key)}</td><td>${formatAssumption(adj.key,adj.from)}</td><td>${formatAssumption(adj.key,adj.to)}</td><td>${adj.range?formatAssumption(adj.key,adj.range[0])+' to '+formatAssumption(adj.key,adj.range[1]):'n/a'} (${esc(adj.rangeSource||'evidence range')})</td><td>${esc(adj.reason)}</td></tr>`).join('')}</table>`
 :(manualAssumptions.size?`<h3>Assumption reconciliation</h3><p>Analyst-set assumption(s) (${esc([...manualAssumptions].join(', '))}) were used exactly as entered. No auto-reconciliation was applied to analyst-set values.</p>`
 :`<h3>Assumption reconciliation</h3><p>Agent-selected assumptions passed the sanity check without adjustment. Model value is ${curSym()}${fmt(v.pv)} a share against a price of ${curSym()}${fmt(company.price)}.</p>`);
 currentSavedId=null;
 generatedSnapshot={company:cloneJson(company),assump:cloneJson(assump),selected:cloneJson(selected),horizon,audience,
  manualKeys:[...manualAssumptions],reconciliation:cloneJson(reconciliation),horizonProfile:cloneJson(prepared.horizonProfile),scenarioDeltas:cloneJson(prepared.scenarioDeltas),
  ppt:{vals:cloneJson(vals),assumptions:cloneJson(prepared.assumptions),valuation:cloneJson(v),bear:cloneJson(bear),bull:cloneJson(bull)},
  rec:cloneJson(window._rec||recommend(company.sector,company.sic)),rating,price:company.price,target:v.target,
  title:`${company.name} (${company.ticker}) - ${audienceLabel(audience)} - ${horizon} year`};
 el('report').innerHTML=qcFlags+`<article id="generatedReport" class="report" contenteditable="true">
 <p class="small">ResearchDesk | ${title} | DRAFT until analyst sign-off | ${new Date().toLocaleDateString('en-GB')}</p>
 <h1>${esc(company.name)} (${company.ticker})</h1>
 <div class="cover"><div>Rating<b>${rating}</b></div><div>Price<b>${curSym()}${fmt(company.price)}</b></div>
 <div>${horizon}-year target<b>${curSym()}${fmt(v.target)}</b></div><div>Implied return<b>${pct(v.totalReturn)}</b>${pct(v.annualised)} a year</div></div>
 ${v.sanity?`<p class="warn">Sanity check: model value is more than 40% from the market price. Market implied growth is ${pct(v.impliedGrowth)} against assumed ${pct(vals.growth)}. This usually means the market is pricing faster growth, higher margins, or a lower discount rate than the model, or the model multiples are too conservative. Do not publish until the analyst reconciles that gap in writing.</p>`:''}
 <h2>Key points</h2><ul>
 <li>Revenue ${fmt(company.revenue.at(-1),0)} ${unitLabel()} in ${company.years.at(-1)}, EBIT margin ${pct(company.ebit.at(-1)/company.revenue.at(-1))}.</li>
 <li>Valuation uses ${sel.map(s=>s.id).join(', ')} at the weights applied by the analyst.</li>
 <li>Bear case ${curSym()}${fmt(bear.target)}, base ${curSym()}${fmt(v.target)}, bull ${curSym()}${fmt(bull.target)} at ${horizon} year horizon.</li></ul>
 <h2>1. Investment thesis</h2>
 <p>The model value of ${curSym()}${fmt(v.pv)} a share today rolls to a ${horizon} year target of ${curSym()}${fmt(v.target)}, against a price of ${curSym()}${fmt(company.price)}. The gap is explained by assumed growth of ${pct(vals.growth)}, EBIT margin of ${pct(vals.ebitMargin)} and WACC of ${pct(vals.wacc)}, compared with growth of ${pct(v.impliedGrowth)} implied by the current price. Catalysts to watch are the next filing, margin delivery against the assumption range, and capex returning toward depreciation.</p>
 <h2>2. Valuation</h2>
 <table><tr><th>Model</th><th>Value a share, ${esc(company.currency||'USD')}</th><th>Weight</th></tr>
 ${sel.map(s=>`<tr><td>${s.id}</td><td>${fmt(v.vals[s.id])}</td><td>${s.weight}%</td></tr>`).join('')}</table>
 <p>Terminal value is ${pct(v.tvShare)} of enterprise value. Ratings use 12-month total return bands: Buy above 15%, Hold from -5% to 15%, Sell below -5%. Longer horizons show total and annualised return.</p>
 <p><b>Timeframe basis (${horizon} year):</b> ${esc(prepared.horizonProfile.basis)} ${esc(prepared.horizonProfile.confidenceNote)} Bear and bull cases use growth ${pct(prepared.scenarioDeltas.growthDelta)} and margin ${pct(prepared.scenarioDeltas.marginDelta)} either side of base, a band that widens with the horizon. Assumption evidence in the workspace shows the horizon basis for each input.</p>
 ${reconciliationHtml}
 <h3>Company factor table by assumption</h3>
 <p class="small">Each agent assumption is derived from this company's own filing history. Beta is labelled as a proxy where no market beta is connected, and multiples start from this stock's own current multiple with a quality haircut, not a sector generic.</p>
 <table><tr><th>Assumption</th><th>Value used</th><th>Company factors</th></tr>
 ${Object.entries(prepared.assumptions).map(([k,a])=>`<tr><td>${esc(k)}</td><td>${formatAssumption(k,vals[k])}</td><td>${(a.factors||[]).map(f=>`<b>${esc(f.factor)}:</b> ${esc(f.observation)} (${esc(f.effect)})`).join('<br>')}</td></tr>`).join('')}</table>
 <h2>3. Estimates and financial summary</h2>
 <h3>Historical financials, ${unitLabel()}</h3>
 <table><tr><th>${unitLabel()}</th>${company.years.map((y,i)=>`<th>${y}<br><span class="small">${esc(company.periodEnds?.[i]||'')}</span></th>`).join('')}</tr>
 <tr><td>Revenue</td>${company.revenue.map((x,i)=>`<td>${fmt(x,0)}${company.derived?.revenue?.[i]?' †':''}</td>`).join('')}</tr>
 <tr><td>EBIT</td>${company.ebit.map((x,i)=>`<td>${fmt(x,0)}${company.derived?.ebit?.[i]?' †':''}</td>`).join('')}</tr>
 <tr><td>Net income</td>${company.netIncome.map((x,i)=>`<td>${fmt(x,0)}${company.derived?.netIncome?.[i]?' †':''}</td>`).join('')}</tr>
 <tr><td>EPS, ${esc(company.currency||'USD')}</td>${(company.eps||[]).map(x=>`<td>${fmt(x)}</td>`).join('')}</tr></table>
 <h3>Forecast, ${unitLabel()}</h3>
 <table><tr><th>Forecast year</th>${v.rows.slice(0,5).map(r=>`<th>+${r.year}E</th>`).join('')}</tr>
 <tr><td>Revenue</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.revenue,0)}</td>`).join('')}</tr>
 <tr><td>EBIT</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.ebit,0)}</td>`).join('')}</tr>
 <tr><td>Net income</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.netIncome,0)}</td>`).join('')}</tr>
 <tr><td>Free cash flow to firm</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.fcff,0)}</td>`).join('')}</tr>
 <tr><td>Free cash flow to equity</td>${v.rows.slice(0,5).map(r=>`<td>${fmt(r.fcfe,0)}</td>`).join('')}</tr>
 <tr><td>EPS, ${esc(company.currency||'USD')}</td>${v.rows.slice(0,5).map(r=>`<td>${company.shares?fmt(r.netIncome/company.shares):'n/a'}</td>`).join('')}</tr></table>
 <h3>Key ratios</h3>
 <table><tr><th>Ratio</th><th>Latest actual (${company.years.at(-1)})</th><th>+1E</th><th>+3E</th><th>+5E</th></tr>
 <tr><td>Revenue growth</td><td>${pct(company.revenue.at(-1)/company.revenue.at(-2)-1)}</td><td>${pct(v.rows[0].revenue/company.revenue.at(-1)-1)}</td><td>${pct(v.rows[2].revenue/v.rows[1].revenue-1)}</td><td>${pct(v.rows[4].revenue/v.rows[3].revenue-1)}</td></tr>
 <tr><td>EBIT margin</td><td>${pct(company.ebit.at(-1)/company.revenue.at(-1))}</td><td>${pct(v.rows[0].ebit/v.rows[0].revenue)}</td><td>${pct(v.rows[2].ebit/v.rows[2].revenue)}</td><td>${pct(v.rows[4].ebit/v.rows[4].revenue)}</td></tr>
 <tr><td>Net margin</td><td>${pct(company.netIncome.at(-1)/company.revenue.at(-1))}</td><td>${pct(v.rows[0].netIncome/v.rows[0].revenue)}</td><td>${pct(v.rows[2].netIncome/v.rows[2].revenue)}</td><td>${pct(v.rows[4].netIncome/v.rows[4].revenue)}</td></tr>
 <tr><td>P/E at current price</td><td>${company.eps?.at(-1)>0?fmt(company.price/company.eps.at(-1),1):company.eps?.at(-1)<0?'neg. EPS':'n/a'}</td><td>${company.shares?fmt(company.price/(v.rows[0].netIncome/company.shares),1):'n/a'}</td><td>${company.shares?fmt(company.price/(v.rows[2].netIncome/company.shares),1):'n/a'}</td><td>${company.shares?fmt(company.price/(v.rows[4].netIncome/company.shares),1):'n/a'}</td></tr>
 <tr><td>FCF yield</td><td>${company.cfo?.at(-1)!=null&&company.capex?.at(-1)!=null&&company.shares&&company.price?fmt((company.cfo.at(-1)-company.capex.at(-1))/company.shares/company.price*100,1)+'%':'n/a'}</td><td>${company.shares&&company.price?fmt(v.rows[0].fcfe/company.shares/company.price*100,1)+'%':'n/a'}</td><td>${company.shares&&company.price?fmt(v.rows[2].fcfe/company.shares/company.price*100,1)+'%':'n/a'}</td><td>${company.shares&&company.price?fmt(v.rows[4].fcfe/company.shares/company.price*100,1)+'%':'n/a'}</td></tr>
 <tr><td>ROE</td><td>${pct(company.roe)}</td><td colspan="3">See assumptions, equity rolls with retained earnings in full model</td></tr>
 <tr><td>Net debt, ${unitLabel()}</td><td>${fmt(company.netDebt,0)}</td><td colspan="3">Backend sourced, cash and debt in appendix sources</td></tr></table>
 <p class="small">Forecasts are model estimates from the assumptions above, not company guidance or consensus. Ratios use current price where shown.</p>
 ${audience==='sell'?`<h2>4. Catalysts and what to watch</h2><p>Next filing, guidance change, margin delivery against the assumption range, capex intensity, and capital return. Rating and target are for external clients and must be confirmed by the named analyst at sign-off, with conflicts and disclosures in the appendix.</p>`:`<h2>4. Variant view and portfolio decision</h2><p>Market implied growth is ${pct(v.impliedGrowth)} against our assumed ${pct(vals.growth)}. The variant view is that gap. Downside to bear case is ${pct(bear.target/company.price-1)}, upside to bull case is ${pct(bull.target/company.price-1)}. Size the position so bear case loss fits the portfolio risk budget, add only on evidence that growth or margin is tracking above the break triggers, and exit or trim if revenue growth or EBIT margin falls outside the historical range for two filings. This memo is internal, no rating is published.</p>`}
 <h2>5. Risks</h2>
 <p>Key risks are growth below the assumed path, margin compression, capex staying above depreciation, higher discount rates, and filing restatements. Break triggers: revenue growth or EBIT margin outside the historical range shown in assumptions, or net debt rising while free cash flow falls.</p>
 ${audience==='buy'?`<h2>6. Conclusion for the investment committee</h2><p>Expected return is ${pct(v.totalReturn)} over ${horizon} years, downside to the bear case is ${pct(bear.target/company.price-1)}. Position size should reflect that downside and liquidity. No rating is published in a buy-side memo.</p>`:''}
 <h2>Appendix: sources, method, disclosures</h2>
 <p>${company.market==='IN'?(company.annualReport?'Financials in INR crore from the company published annual report filed on BSE ('+esc(company.annualReport.basis)+' statements). Vendor summary is only the fallback for fields the annual report parse could not read.':'Financials in INR crore from vendor annual summary for the NSE/BSE listing, not exchange XBRL. Verify standalone or consolidated basis against the BSE/NSE results filing before sign-off.'):'Financials from SEC EDGAR XBRL filings, the US annual report (10-K) in machine-readable form.'}${company.dataQuality?.predecessor?' '+esc(company.dataQuality.predecessor.note):''}${company.dataQuality?.derived?.length?' Figures marked † are derived from reported filing components: '+[...new Map(company.dataQuality.derived.map(d=>[d.field+'|'+d.formula,d])).values()].map(d=>`${esc(d.field)} = ${esc(d.formula)}`).join('; ')+'.':''}${company.dataQuality?.missing?.length?' Not reported or calculable from source data: '+esc(company.dataQuality.missing.join(', '))+'.':''} ${company.filings.slice(0,3).map(f=>`<a href="${f.url}" target="_blank" rel="noopener">${f.form} filed ${f.filed}</a>`).join(', ')}. Price source: ${esc(company.priceSource)}. Arithmetic is deterministic code, AI does not calculate figures. Consensus is not shown because no licensed consensus feed is connected. This draft needs analyst sign-off. Not investment advice.</p>
 </article>
 ${reportControlsHtml()}`;
 lastReportHtml=el('report').innerHTML;
 el('report').scrollIntoView({behavior:'smooth'});
};
boot();
