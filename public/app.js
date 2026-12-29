import{MODELS,recommend,deriveAssumptions,applyHorizonAssumptions,horizonProfile,valueCompany,prepareReport,sliderRange,formatAssumption,liveTargetPreview,fmt,pct}from'/model.js';
import{downloadReportPptx}from'./pptx.js';
import{openPrintWindow}from'./print.js';
import{buildReportHtml}from'./report.js';
const app=document.getElementById('app'),userbar=document.getElementById('userbar'),popup=document.getElementById('popup');
const el=id=>document.getElementById(id);
let scenarioProbabilities={bear:25,base:50,bull:25};
let token=localStorage.getItem('rd_token'),me=null,company=null,assump=null,selected=[],horizon=1,audience='sell',applied=false;
let currentSavedId=null,generatedSnapshot=null,lastReportHtml='',sampleLoading=false,currentStep=1;
let manualAssumptions=new Set();
const api=async(p,o={})=>{const r=await fetch(p,{...o,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})}});
 const d=await r.json().catch(()=>({}));
 if(!r.ok){const e=new Error(d.error||r.status);e.code=d.code;e.status=r.status;
  // Single active login per account: a newer login on another device
  // signs this device out immediately with a clear message.
  if(d.code==='signed_in_elsewhere'){token=null;me=null;localStorage.removeItem('rd_token');
   userbar.innerHTML='';loginView(d.error);}
  throw e;}
 return d;};
const CUR_SYM={INR:'₹',USD:'$',GBP:'£',EUR:'€',CHF:'CHF ',SEK:'kr ',DKK:'kr ',NOK:'kr ',PLN:'zł ',CZK:'Kč ',HUF:'Ft '};
const curSym=()=>CUR_SYM[company?.currency]||((company?.currency||'USD')+' ');
const unitLabel=()=>company?.unit==='crore'?'INR crore':(company?.currency||'USD')+' m';
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function boot(){
 let bootMessage='';
 if(token){try{me=await api('/api/auth/me');}catch(e){token=null;localStorage.removeItem('rd_token');
  if(e.code==='signed_in_elsewhere')bootMessage=e.message;}}
 userbar.innerHTML=me?`<span style="display:inline-block;line-height:1.1">${esc(me.name)}${me.role==='admin'?'<br><span class="small">Owner</span>':''}</span> <button class="secondary" onclick="showLibrary()">Saved reports</button> ${me.role==='admin'&&me.pending?`<button class="secondary" onclick="showUsers()">Users (${me.pending} pending)</button>`:me.role==='admin'?'<button class="secondary" onclick="showUsers()">Users</button>':''} <button class="secondary" onclick="logout()">Sign out</button>`:'';
 if(!me)return loginView(bootMessage);
 homeView();
}
window.logout=async()=>{await api('/api/auth/logout',{method:'POST'}).catch(()=>{});localStorage.removeItem('rd_token');location.reload();};
function loginView(message=''){
 app.innerHTML=`<div class="auth-grid"><div class="card auth-card"><p class="eyebrow">Institutional workspace</p><h1>Sign in</h1><p class="small">No entry without a valid user id and password. New accounts need admin approval. Only one active login per account: signing in here signs out any other device.</p>
 <input id="email" placeholder="Email (user id)"><input id="pw" type="password" placeholder="Password">
 <button onclick="login()">Sign in</button><p id="msg" class="small">${esc(message)}</p></div>
 <div class="card auth-card"><p class="eyebrow">New analyst</p><h2>Create account</h2><input id="name" placeholder="Full name"><input id="email2" placeholder="Email">
 <input id="pw2" type="password" placeholder="Password, 8+ characters"><input id="owner" placeholder="Owner setup code, first account only">
 <button onclick="signup()">Create account</button></div></div>`;
}
window.login=async()=>{token=null;try{const d=await api('/api/auth/login',{method:'POST',body:JSON.stringify({email:document.getElementById('email').value,password:document.getElementById('pw').value})});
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
const PROGRESS_STEPS=[
 {n:1,label:'Search company',target:'step-search'},
 {n:2,label:'Choose models',target:'step-models'},
 {n:3,label:'Check assumptions',target:'step-assumptions'},
 {n:4,label:'Generate report',target:'step-generate'}];
function progressState(n){
 const locked=n>1&&!company;
 const done=n===1?!!company:n===2?applied:n===3?!!generatedSnapshot||(applied&&currentStep===4):!!generatedSnapshot;
 return{locked,done,current:n===currentStep};
}
function progressHelpText(){
 if(currentStep===1)return company?'Company selected. Next, choose the valuation models in step 2.':'Start here: search and select a company. Steps 2 to 4 unlock after that.';
 if(currentStep===2)return applied?'Models applied. Next, check the assumptions in step 3.':'Choose the valuation models and timeframe, then click Apply selection.';
 if(currentStep===3)return applied?'Check the assumptions. When they look right, go to step 4 to generate the report.':'Check the assumptions here. Apply your model selection in step 2 before generating a report.';
 return generatedSnapshot?'Report generated below. You can edit it, save it, or download the PDF or PPT.':'Choose sell-side or buy-side to generate the report in one click.';
}
function progressHtml(){
 return`<nav class="progress" aria-label="Report progress"><p class="progress-title">How it works</p><ol>${PROGRESS_STEPS.map(s=>{
  const st=progressState(s.n);
  const status=st.locked?'Locked, select a company first':st.current?'You are here':st.done?'Done':'To do';
  return`<li><button type="button" data-progress-step="${s.n}" class="${st.current?'is-current':''}${st.done?' is-done':''}${st.locked?' is-locked':''}" ${st.current?'aria-current="step"':''} ${st.locked?'disabled title="Select a company first"':''} onclick="goToStep(${s.n})"><span class="progress-num" aria-hidden="true">${st.done?'✓':s.n}</span><span class="progress-label">${s.label}</span><span class="progress-state">${status}</span></button></li>`;}).join('')}</ol><p id="progressHelp" class="progress-help" aria-live="polite">${progressHelpText()}</p></nav>`;
}
let progressSpyBound=false;
function bindProgressSpy(){
 if(progressSpyBound)return;progressSpyBound=true;
 let ticking=false;
 window.addEventListener('scroll',()=>{
  if(ticking)return;ticking=true;
  requestAnimationFrame(()=>{
   ticking=false;
   if(!document.querySelector('[data-progress-step]'))return;
   if(!company){if(currentStep!==1)setCurrentStep(1);return;}
   const marks=[[4,'report'],[4,'step-generate'],[3,'step-assumptions'],[2,'step-models'],[1,'step-search']];
   for(const[n,id]of marks){const node=el(id);if(node&&node.getBoundingClientRect().top<=180){if(currentStep!==n)setCurrentStep(n);break;}}
  });
 },{passive:true});
}
function updateProgress(){
 bindProgressSpy();
 document.querySelectorAll('[data-progress-step]').forEach(btn=>{
  const n=+btn.dataset.progressStep,st=progressState(n);
  btn.classList.toggle('is-current',st.current);
  btn.classList.toggle('is-done',st.done);
  btn.classList.toggle('is-locked',st.locked);
  btn.disabled=st.locked;
  if(st.locked)btn.title='Select a company first';else btn.removeAttribute('title');
  if(st.current)btn.setAttribute('aria-current','step');else btn.removeAttribute('aria-current');
  const num=btn.querySelector('.progress-num');if(num)num.textContent=st.done?'✓':String(n);
  const state=btn.querySelector('.progress-state');
  if(state)state.textContent=st.locked?'Locked, select a company first':st.current?'You are here':st.done?'Done':'To do';
 });
 const help=el('progressHelp');if(help)help.textContent=progressHelpText();
}
function setCurrentStep(n){
 currentStep=n>1&&!company?1:n;
 updateProgress();
}
window.goToStep=n=>{
 if(n>1&&!company)return;
 const step=PROGRESS_STEPS.find(s=>s.n===n),target=step&&el(step.target);
 if(!target)return;
 setCurrentStep(n);
 target.scrollIntoView({behavior:'smooth',block:'start'});
};
function searchCardHtml(){
 return`<div class="card hero-card" id="step-search">${progressHtml()}<p class="eyebrow">SEC EDGAR, BSE and ESEF annual reports</p><h1>Search company</h1>
 <p class="small">US listed companies from SEC EDGAR filings, Indian companies in INR crore from annual reports filed on BSE, and UK and EU companies in local currency from ESEF annual reports (IFRS). One row per company across exchanges and countries. Search RELIANCE, MSFT, HSBA.L, ASML.AS or MC.PA.</p>
 <div class="actions">
  <button id="sampleBtn" onclick="loadSample()">Try Microsoft sample report</button>
  <button class="secondary" onclick="showLibrary()">My saved reports</button>
 </div>
 <p id="homeMsg" class="small">New here? The sample loads Microsoft, applies the recommended models and generates a buy & sell side report in one click.</p>
 <input id="q" placeholder="Type company name or ticker, for example Reliance, Microsoft, HSBC, ASML or LVMH" autocomplete="off">
 <div id="results" class="dropdown"></div><div id="work"></div></div>`;
}
function bindSearch(){
 const qEl=el('q'),resultsEl=el('results');if(!qEl||!resultsEl)return;
 qEl.oninput=async()=>{if(qEl.value.length<1){resultsEl.innerHTML='';return;}
  const d=await api('/api/search?q='+encodeURIComponent(qEl.value));
  resultsEl.innerHTML=d.map(x=>`<div class="result-row" onclick="pick(${x.cik||'null'},'${x.ticker}','${esc(x.name).replaceAll("'","")}','${x.market||'US'}')"><b>${x.ticker.replace(/\.(NS|BO|L|DE|F|PA|AS|BR|MC|MI|LS|VI|IR|HE|CO|ST|OL|WA|PR|BD|AT|SW)$/,'')}</b> ${esc(x.name)} <span class="small">${esc(x.exchange||'')}</span></div>`).join('');};
}
function ensureWorkShell(){
 if(el('work'))return;
 app.innerHTML=searchCardHtml();bindSearch();updateProgress();
 if(company&&el('q'))el('q').value=company.name;
}
function homeView(){
 company=null;assump=null;selected=[];applied=false;currentSavedId=null;generatedSnapshot=null;lastReportHtml='';manualAssumptions=new Set();currentStep=1;
 app.innerHTML=searchCardHtml();bindSearch();updateProgress();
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
  captureReportHtml();
  setAudience('buy');
  const note=document.createElement('p');
  note.className='small sample-note';
  note.textContent='Sample reports: Microsoft, recommended models, 1-year buy-side memo shown, sell-side report generated too. Use the Sell-side report and Buy-side memo buttons to switch. Change any assumption slider to see the live target move, then regenerate.';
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
  setCurrentStep(lastReportHtml?4:applied?3:2);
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
 company=s.company;assump=s.assump;selected=s.selected;horizon=s.horizon||1;audience=s.audience||'sell';if(s.scenarioProbabilities)scenarioProbabilities=s.scenarioProbabilities;applied=true;manualAssumptions=new Set(s.manualKeys||[]);
 window._rec=s.rec||recommend(company.sector,company.sic);
 renderWork(window._rec);
 if(el('report'))el('report').innerHTML=lastReportHtml+reportControlsHtml();
 const article=el('report')?.querySelector('article');
 if(article){article.id='generatedReport';article.contentEditable='true';}
 setCurrentStep(4);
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
 if(workEl)workEl.innerHTML=market==='IN'?'<p class="loading">Loading Indian annual financials in INR crore...</p>':market==='EU'?'<p class="loading">Loading UK/EU annual financials in local currency...</p>':'<p class="loading">Loading SEC EDGAR filings...</p>';
 company=await api(`/api/company?cik=${cik||''}&ticker=${encodeURIComponent(ticker)}&market=${market}`);
 assump=deriveAssumptions(company,horizon);manualAssumptions=new Set();
 for(const k in assump)assump[k].autoValue=assump[k].value;
 currentSavedId=null;generatedSnapshot=null;lastReportHtml='';
 const rec=recommend(company.sector,company.sic);
 const w=Math.floor(100/rec.ids.length);
 selected=MODELS.map(m=>({id:m.id,on:rec.ids.includes(m.id),weight:rec.ids.includes(m.id)?w:0}));
 selected.find(s=>s.on).weight+=100-w*rec.ids.length;
 applied=false;currentStep=2;
 renderWork(rec);
 setCurrentStep(2);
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
 <section class="company-panel"><div><p class="eyebrow">Selected company</p><h2>${esc(company.name)} <span>(${company.ticker})</span></h2></div><div class="price-chip"><span>Price</span><b>${curSym()}${fmt(company.price)}</b></div></section>
 <p class="small company-meta">${esc(company.sector)}${company.exchange?' | '+esc(company.exchange):''} | Price ${curSym()}${fmt(company.price)} (${esc(company.priceSource)}) | ${unitLabel()} unless per share. Latest actual year ${esc(company.years?.at(-1)||'n/a')}${company.dataQuality?.freshness?.status&&company.dataQuality.freshness.status!=='current'?' ('+esc(company.dataQuality.freshness.status.replaceAll('-',' '))+')':''}. Tap any number for its source.</p>
 ${dqNote?`<p class="small">${dqNote}</p>`:''}
 <div class="table-wrap"><table class="financials"><tr><th>${unitLabel()}</th>${company.years.map((y,i)=>`<th>${y}<br><span class="small">${esc(company.periodEnds?.[i]||'')}</span></th>`).join('')}</tr>
 ${fin('Revenue',company.revenue,'revenue')}${fin('EBIT',company.ebit,'ebit')}${fin('Net income',company.netIncome,'netIncome')}
 ${fin('Depreciation',company.da,'da')}${fin('Capex',company.capex,'capex')}</table></div>
 <div class="card section-card" id="step-models"><p class="eyebrow">Step 2 of 4: Choose models</p><h2>Valuation models and target timeline</h2>
 <p class="small"><b>Recommended for this industry:</b> ${esc(rec.reason)}</p>
 ${MODELS.map(m=>{const s=selected.find(x=>x.id===m.id);return`<div class="model-row ${s.on?'selected':''}">
  <label><input type="checkbox" ${s.on?'checked':''} onchange="toggleModel('${m.id}',this.checked)">
  ${m.name} ${rec.ids.includes(m.id)?'<span class="badge">RECOMMENDED</span>':''}<br><span class="small">${m.use}</span></label>
  <label class="weight-field"><span>Weight %</span><input type="number" value="${s.weight}" oninput="setWeight('${m.id}',this.value)" aria-label="weight percent"></label></div>`;}).join('')}
 <p id="wmsg" class="small"></p>
 <button onclick="applySelection()">Apply selection</button>
 <button class="secondary" onclick="replaceRecommended()">Replace with recommended set</button>
 <h3>Target timeline: <span id="hlab">${horizon} year</span></h3>
 <input class="slider" type="range" min="1" max="10" value="${horizon}" oninput="setHorizon(this.value)">
 </div>
 <div class="card section-card" id="step-assumptions"><p class="eyebrow">Step 3 of 4: Check assumptions</p><h2>Assumptions, evidence based</h2>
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
 <div class="card section-card generate-card" id="step-generate"><p class="eyebrow">Step 4 of 4: Generate report</p><h2>Choose report type, one click</h2>
 <div class="report-choices"><button class="sell-choice" onclick="setAudience('sell')"><b>Sell-side report</b><span>External clients. Rating, target, thesis, catalysts.</span></button>
 <button class="buy-choice" onclick="setAudience('buy')"><b>Buy-side memo</b><span>Internal IC. Decision, sizing, kill criteria.</span></button></div>
 <p class="small">Report is generated from your selected models, timeframe and assumptions. Analyst can edit after generation, sign off before sharing.</p>
 <h3>Scenario probabilities, editable, must total 100%</h3>
 <div class="row">${['bear','base','bull'].map(k=>`<label>${k[0].toUpperCase()+k.slice(1)} %<input type="number" min="0" max="100" step="1" value="${scenarioProbabilities[k]}" oninput="setScenarioProbability('${k}',this.value)"></label>`).join('')}</div>
 <p id="probMsg" class="small">Bear 25%, base 50%, bull 25%. Buy-side Long needs annualised expected return above 15% and upside/downside at least 2 to 1, otherwise Pass, or Short on clearly negative expected return.</p></div>
 <div id="report"></div>`;
 window._rec=rec;
 updateLiveTarget();
 updateProgress();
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
 setCurrentStep(3);
};
window.resetAgentAssumptions=(regenerate=false)=>{
 if(!company)return;
 assump=deriveAssumptions(company,horizon);manualAssumptions=new Set();
 for(const k in assump)assump[k].autoValue=assump[k].value;
 renderWork(window._rec||recommend(company.sector,company.sic));
 setCurrentStep(3);
 if(regenerate&&applied)generate();
};
window.setAudience=a=>{audience=a;generate();};
window.setScenarioProbability=(k,v)=>{scenarioProbabilities[k]=+v;const t=scenarioProbabilities.bear+scenarioProbabilities.base+scenarioProbabilities.bull;const m=el('probMsg');if(m)m.textContent=`Bear ${scenarioProbabilities.bear}%, base ${scenarioProbabilities.base}%, bull ${scenarioProbabilities.bull}%. Total ${t}%.`+(t===100?'':' Must total exactly 100% before generating.');};
window.toggleModel=(id,on)=>{const s=selected.find(x=>x.id===id);s.on=on;if(!on)s.weight=0;applied=false;currentStep=2;renderWork(window._rec);setCurrentStep(2);};
window.setWeight=(id,v)=>{selected.find(x=>x.id===id).weight=+v;applied=false;updateLiveTarget();setCurrentStep(2);};
window.applySelection=()=>{
 const total=selected.filter(s=>s.on&&s.id!=='reverse').reduce((a,s)=>a+s.weight,0);
 if(Math.round(total)!==100){el('wmsg').textContent=`Weights must total 100%. Current total ${total}%.`;updateLiveTarget();setCurrentStep(2);return;}
 applied=true;el('wmsg').textContent='Selection applied and locked: '+selected.filter(s=>s.on).map(s=>s.id+' '+s.weight+'%').join(', ');
 updateLiveTarget();setCurrentStep(3);
};
window.replaceRecommended=()=>{const rec=window._rec;const w=Math.floor(100/rec.ids.length);
 selected=MODELS.map(m=>({id:m.id,on:rec.ids.includes(m.id),weight:rec.ids.includes(m.id)?w:0}));
 selected.find(s=>s.on).weight+=100-w*rec.ids.length;applied=false;currentStep=2;renderWork(rec);setCurrentStep(2);};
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
    selected:s.selected.filter(x=>x.on),horizon:s.horizon,audience:s.audience,manualKeys:s.manualKeys||[],scenarioProbabilities:s.scenarioProbabilities});
   if(!prepared.qc.ok)throw new Error('Saved inputs no longer pass QC. Restore inputs, check assumptions and regenerate before downloading PPT.');
   ppt={vals:prepared.values,assumptions:prepared.assumptions,valuation:prepared.valuation,bear:prepared.bear,bull:prepared.bull,decision:prepared.decision,scenarios:prepared.scenarios};
   s.ppt=ppt;s.horizonProfile=prepared.horizonProfile;s.reconciliation=prepared.reconciliation;
  }
  downloadReportPptx({company:s.company,audience:s.audience,horizon:s.horizon,rating:s.rating,
   selected:s.selected.filter(x=>x.on),vals:ppt.vals,assumptions:ppt.assumptions,
   valuation:ppt.valuation,bear:ppt.bear,bull:ppt.bull,decision:ppt.decision||s.decision,scenarios:ppt.scenarios||s.scenarios,
   horizonProfile:s.horizonProfile,reconciliation:s.reconciliation});
 }catch(e){alert('PPT download failed: '+e.message);}
};
window.generate=()=>{
 if(!applied){setCurrentStep(2);alert('Click Apply selection first. Your exact ticks will be locked.');el('step-models')?.scrollIntoView({behavior:'smooth'});return;}
 const sel=selected.filter(s=>s.on);
 // Agent-selected assumptions auto-reconcile inside evidence ranges.
 // Analyst-set assumptions are used exactly as entered and can QC-block.
 const prepared=prepareReport({company,assumptions:assump,values:aVals(),selected:sel,horizon,audience,manualKeys:[...manualAssumptions],scenarioProbabilities});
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
  lastReportHtml=el('report').innerHTML;setCurrentStep(manual?3:4);el('report').scrollIntoView({behavior:'smooth'});return;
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
 currentSavedId=null;
 generatedSnapshot={company:cloneJson(company),assump:cloneJson(assump),selected:cloneJson(selected),horizon,audience,
  manualKeys:[...manualAssumptions],reconciliation:cloneJson(reconciliation),horizonProfile:cloneJson(prepared.horizonProfile),scenarioDeltas:cloneJson(prepared.scenarioDeltas),
  scenarioProbabilities:cloneJson(scenarioProbabilities),decision:cloneJson(prepared.decision),scenarios:cloneJson(prepared.scenarios),
  ppt:{vals:cloneJson(vals),assumptions:cloneJson(prepared.assumptions),valuation:cloneJson(v),bear:cloneJson(bear),bull:cloneJson(bull),decision:cloneJson(prepared.decision),scenarios:cloneJson(prepared.scenarios)},
  rec:cloneJson(window._rec||recommend(company.sector,company.sic)),rating,price:company.price,target:v.target,
  title:`${company.name} (${company.ticker}) - ${audienceLabel(audience)} - ${horizon} year`};
 el('report').innerHTML=qcFlags+buildReportHtml({company,prepared,selected:sel,horizon,audience,manualKeys:[...manualAssumptions]})+reportControlsHtml();
 lastReportHtml=el('report').innerHTML;
 setCurrentStep(4);
 el('report').scrollIntoView({behavior:'smooth'});
};
boot();
