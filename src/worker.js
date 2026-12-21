// ResearchDesk Worker API. Pages serves public/, this handles /api/*
// D1 binding: DB. Without DB, auth is unavailable (fail closed), EDGAR search still works.
const UA='ResearchDesk researchdesk@example.com';
const json=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json'}});
const enc=new TextEncoder();
async function hashPw(pw,salt){
 const key=await crypto.subtle.importKey('raw',enc.encode(pw),'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations:100000,hash:'SHA-256'},key,256);
 return [...new Uint8Array(bits)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
const token=()=>crypto.randomUUID()+crypto.randomUUID();
async function sha(s){const b=await crypto.subtle.digest('SHA-256',enc.encode(s));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');}
async function user(req,env){
 if(!env.DB)return null;const t=(req.headers.get('authorization')||'').replace('Bearer ','');if(!t)return null;
 const th=await sha(t);
 return env.DB.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`).bind(th,Date.now()).first();
}
let savedReportsTableReady=false;
async function ensureSavedReportsTable(env){
 if(savedReportsTableReady)return;
 await env.DB.prepare(`CREATE TABLE IF NOT EXISTS saved_reports(
  id TEXT PRIMARY KEY,user_id TEXT NOT NULL,title TEXT NOT NULL,ticker TEXT NOT NULL,
  company_name TEXT NOT NULL,audience TEXT NOT NULL CHECK(audience IN ('sell','buy')),
  horizon INTEGER NOT NULL CHECK(horizon BETWEEN 1 AND 10),rating TEXT,price REAL,target REAL,
  report_html TEXT NOT NULL,state_json TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)`).run();
 await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_saved_reports_user_updated
  ON saved_reports(user_id, updated_at DESC)`).run();
 savedReportsTableReady=true;
}
export function sanitizeReportHtml(html){
 return String(html||'')
  .replace(/<(script|style|iframe|object|embed|form|link|meta|base)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'')
  .replace(/<(script|style|iframe|object|embed|form|link|meta|base|input|button)\b[^>]*\/?>/gi,'')
  .replace(/\son\w+\s*=\s*"[^"]*"/gi,'')
  .replace(/\son\w+\s*=\s*'[^']*'/gi,'')
  .replace(/\son\w+\s*=\s*[^\s>]+/gi,'')
  .replace(/\s(srcdoc|formaction|xlink:href)\s*=\s*"[^"]*"/gi,'')
  .replace(/\s(srcdoc|formaction|xlink:href)\s*=\s*'[^']*'/gi,'')
  .replace(/(href|src)\s*=\s*"\s*javascript:[\s\S]*?"/gi,'$1="#"')
  .replace(/(href|src)\s*=\s*'\s*javascript:[\s\S]*?'/gi,"$1='#'");
}
const cleanText=(v,max)=>String(v??'').trim().slice(0,max);
const finiteOrNull=v=>typeof v==='number'&&isFinite(v)?v:null;
export function validateSavedReport(body){
 if(!body||typeof body!=='object'||Array.isArray(body))return{error:'Report payload is required.'};
 const title=cleanText(body.title,180),ticker=cleanText(body.ticker,24).toUpperCase();
 const companyName=cleanText(body.companyName,180),audience=cleanText(body.audience,8);
 const horizon=Number(body.horizon),rating=cleanText(body.rating,80)||null;
 const price=finiteOrNull(body.price),target=finiteOrNull(body.target);
 const reportHtml=sanitizeReportHtml(body.reportHtml);
 const state=body.state&&typeof body.state==='object'&&!Array.isArray(body.state)?body.state:null;
 if(!title||!ticker||!companyName)return{error:'Title, ticker and company name are required.'};
 if(!['sell','buy'].includes(audience))return{error:'Audience must be sell or buy.'};
 if(!Number.isInteger(horizon)||horizon<1||horizon>10)return{error:'Horizon must be a whole number from 1 to 10.'};
 if(reportHtml.length<20)return{error:'Report content is required.'};
 if(reportHtml.length>500000)return{error:'Report content is too large to save.'};
 if(!state)return{error:'Report state is required so the report can be reopened.'};
 let stateJson;
 try{stateJson=JSON.stringify(state);}catch(e){return{error:'Report state could not be saved.'};}
 if(stateJson.length>750000)return{error:'Report state is too large to save.'};
 const id=body.id?cleanText(body.id,80):null;
 if(body.id&&!id)return{error:'Saved report id is invalid.'};
 return{value:{id,title,ticker,companyName,audience,horizon,rating,price,target,reportHtml,stateJson}};
}
const reportMeta=r=>r?{id:r.id,title:r.title,ticker:r.ticker,companyName:r.companyName||r.company_name,
 audience:r.audience,horizon:r.horizon,rating:r.rating,price:r.price,target:r.target,
 createdAt:r.createdAt??r.created_at,updatedAt:r.updatedAt??r.updated_at}:null;
async function edgar(url){const r=await fetch(url,{headers:{'User-Agent':UA,'Accept-Encoding':'gzip, deflate',Host:new URL(url).host}});if(!r.ok)throw new Error('EDGAR '+r.status);return r;}
let tickersCache=null;
async function tickers(){if(tickersCache)return tickersCache;const r=await edgar('https://www.sec.gov/files/company_tickers.json');tickersCache=Object.values(await r.json());return tickersCache;}
function series(facts,tags,unit='USD'){
 for(const tag of tags){const u=facts?.facts?.['us-gaap']?.[tag]?.units?.[unit];if(!u)continue;
  const rows=u.filter(x=>x.form==='10-K'&&x.fp==='FY'&&x.val!=null);
  const byEnd={};for(const x of rows)byEnd[x.end]=x;
  const sorted=Object.values(byEnd).sort((a,b)=>a.end<b.end?-1:1).slice(-5);
  if(sorted.length)return{tag,rows:sorted};}
 return{tag:tags[0],rows:[]};
}
async function company(cik,ticker){
 const pad=String(cik).padStart(10,'0');
 const [sub,facts]=await Promise.all([
  edgar(`https://data.sec.gov/submissions/CIK${pad}.json`).then(r=>r.json()),
  edgar(`https://data.sec.gov/api/xbrl/companyfacts/CIK${pad}.json`).then(r=>r.json())]);
 const get=(tags,unit)=>series(facts,tags,unit);
 const rev=get(['RevenueFromContractWithCustomerExcludingAssessedTax','Revenues','SalesRevenueNet']);
 const ebit=get(['OperatingIncomeLoss']);const ni=get(['NetIncomeLoss']);
 const da=get(['DepreciationDepletionAndAmortization','DepreciationAmortizationAndAccretionNet']);
 const capex=get(['PaymentsToAcquirePropertyPlantAndEquipment']);
 const cash=get(['CashAndCashEquivalentsAtCarryingValue','CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents']);
 const debt=get(['LongTermDebtNoncurrent','LongTermDebt']);const equity=get(['StockholdersEquity']);
 const sharesS=get(['WeightedAverageNumberOfDilutedSharesOutstanding'],'shares');
 const epsS=get(['EarningsPerShareDiluted'],'USD/shares');
 const minority=get(['MinorityInterest']);
 const cfo=get(['NetCashProvidedByUsedInOperatingActivities']);
 const assets=get(['Assets']);const currentAssets=get(['AssetsCurrent']);
 const currentLiabilities=get(['LiabilitiesCurrent']);
 const grossProfit=get(['GrossProfit']);
 const rd=get(['ResearchAndDevelopmentExpense']);
 const interest=get(['InterestExpense','InterestExpenseDebt']);
 const taxExpense=get(['IncomeTaxExpenseBenefit']);
 const pretaxIncome=get(['IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest','IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments']);
 const dividends=get(['PaymentsOfDividendsCommonStock','PaymentsOfDividends']);
 const align=s=>rev.rows.map(r=>{const m=s.rows.find(x=>x.end===r.end);return m?m.val/1e6:null;});
 const last=s=>s.rows.at(-1)?s.rows.at(-1).val/1e6:null;
 const sources={};for(const [k,s] of Object.entries({revenue:rev,ebit,netIncome:ni,da,capex,cash,debt,equity,shares:sharesS,eps:epsS,minorities:minority,cfo,assets,currentAssets,currentLiabilities,grossProfit,rd,interest,taxExpense,pretaxIncome,dividends})){
  sources[k]=s.rows.map(r=>({tag:s.tag,form:r.form,filed:r.filed,end:r.end,accession:r.accn,
   url:`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${(r.accn||'').replaceAll('-','')}/${r.accn}-index.html`}));}
 let price=null,priceSource='n/a';
 try{const r=await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=5d&interval=1d`,{headers:{'user-agent':'Mozilla/5.0'}});
  const d=await r.json();const meta=d?.chart?.result?.[0]?.meta;if(meta?.regularMarketPrice){price=meta.regularMarketPrice;priceSource='Yahoo Finance delayed quote';}}catch(e){}
 if(!price){try{const r=await fetch(`https://stooq.com/q/l/?s=${ticker.toLowerCase()}.us&f=sd2t2ohlcv&h&e=csv`);
  const txt=await r.text();const line=txt.trim().split('\n')[1];if(line){const v=parseFloat(line.split(',')[6]);if(v>0){price=v;priceSource='Stooq delayed quote';}}}catch(e){}}
 const recent=sub.filings?.recent;const filings=[];
 if(recent)for(let i=0;i<Math.min(8,recent.form.length);i++)filings.push({form:recent.form[i],filed:recent.filingDate[i],accession:recent.accessionNumber[i],
  url:`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${recent.accessionNumber[i].replaceAll('-','')}/${recent.primaryDocument[i]}`});
 return{name:sub.name,ticker,cik:Number(cik),sector:sub.sicDescription||'',sic:sub.sic||'',currency:'USD',
  years:rev.rows.map(r=>r.end.slice(0,4)),revenue:align(rev),ebit:align(ebit),netIncome:align(ni),da:align(da),capex:align(capex),
  cash:last(cash),debt:last(debt),netDebt:(last(debt)||0)-(last(cash)||0),equity:last(equity),
  cfo:align(cfo),assets:align(assets),currentAssets:align(currentAssets),currentLiabilities:align(currentLiabilities),
  grossProfit:align(grossProfit),rd:align(rd),interest:align(interest),taxExpense:align(taxExpense),
  pretaxIncome:align(pretaxIncome),dividends:align(dividends),
  cashHistory:align(cash),debtHistory:align(debt),equityHistory:align(equity),
  shares:sharesS.rows.at(-1)?sharesS.rows.at(-1).val/1e6:null,
  eps:epsS.rows.map(r=>r.val),minorities:last(minority),price,priceSource,sources,filings,
  roe:last(equity)&&ni.rows.at(-1)?(ni.rows.at(-1).val/1e6)/last(equity):null};
}
export default{async fetch(req,env){
 const url=new URL(req.url);const p=url.pathname;
 try{
  if(p==='/api/search'){
   const u=await user(req,env);if(env.DB&&(!u||u.status!=='approved'))return json({error:'approval required'},403);
   const q=(url.searchParams.get('q')||'').toLowerCase();if(q.length<1)return json([]);
   const all=await tickers();
   return json(all.filter(x=>x.ticker.toLowerCase().includes(q)||x.title.toLowerCase().includes(q)).slice(0,12)
    .map(x=>({ticker:x.ticker,name:x.title,cik:x.cik_str})));}
  if(p==='/api/company'){
   const u=await user(req,env);if(env.DB&&(!u||u.status!=='approved'))return json({error:'approval required'},403);
   return json(await company(url.searchParams.get('cik'),url.searchParams.get('ticker')));}
  if(p==='/api/reports'||p.startsWith('/api/reports/')){
   if(!env.DB)return json({error:'Database not configured. Create D1 and bind DB, see README.'},503);
   const u=await user(req,env);
   if(!u||u.status!=='approved')return json({error:'approval required'},403);
   await ensureSavedReportsTable(env);
   const reportId=p==='/api/reports'?null:decodeURIComponent(p.slice('/api/reports/'.length));
   if(reportId&&reportId.includes('/'))return json({error:'not found'},404);
   if(p==='/api/reports'&&req.method==='GET'){
    const r=await env.DB.prepare(`SELECT id,title,ticker,company_name AS companyName,audience,horizon,rating,price,target,
     created_at AS createdAt,updated_at AS updatedAt FROM saved_reports
     WHERE user_id=? ORDER BY updated_at DESC LIMIT 100`).bind(u.id).all();
    return json((r.results||[]).map(reportMeta));
   }
   if(p==='/api/reports'&&req.method==='POST'){
    const checked=validateSavedReport(await req.json().catch(()=>null));
    if(checked.error)return json({error:checked.error},400);
    const v=checked.value,now=Date.now();
    if(v.id){
     const r=await env.DB.prepare(`UPDATE saved_reports SET title=?,ticker=?,company_name=?,audience=?,horizon=?,
      rating=?,price=?,target=?,report_html=?,state_json=?,updated_at=? WHERE id=? AND user_id=?`)
      .bind(v.title,v.ticker,v.companyName,v.audience,v.horizon,v.rating,v.price,v.target,v.reportHtml,v.stateJson,now,v.id,u.id).run();
     if(!r?.meta?.changes)return json({error:'Saved report not found.'},404);
     const row=await env.DB.prepare(`SELECT id,title,ticker,company_name AS companyName,audience,horizon,rating,price,target,
      created_at AS createdAt,updated_at AS updatedAt FROM saved_reports WHERE id=? AND user_id=?`).bind(v.id,u.id).first();
     return json(reportMeta(row));
    }
    const id=crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO saved_reports(id,user_id,title,ticker,company_name,audience,horizon,rating,price,target,
     report_html,state_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
     .bind(id,u.id,v.title,v.ticker,v.companyName,v.audience,v.horizon,v.rating,v.price,v.target,v.reportHtml,v.stateJson,now,now).run();
    return json(reportMeta({...v,id,createdAt:now,updatedAt:now}),201);
   }
   if(reportId&&req.method==='GET'){
    const row=await env.DB.prepare(`SELECT id,title,ticker,company_name AS companyName,audience,horizon,rating,price,target,
     report_html AS reportHtml,state_json AS stateJson,created_at AS createdAt,updated_at AS updatedAt
     FROM saved_reports WHERE id=? AND user_id=?`).bind(reportId,u.id).first();
    if(!row)return json({error:'Saved report not found.'},404);
    let state={};try{state=JSON.parse(row.stateJson||'{}');}catch(e){}
    return json({...reportMeta(row),reportHtml:row.reportHtml,state});
   }
   if(reportId&&req.method==='DELETE'){
    const r=await env.DB.prepare('DELETE FROM saved_reports WHERE id=? AND user_id=?').bind(reportId,u.id).run();
    if(!r?.meta?.changes)return json({error:'Saved report not found.'},404);
    return json({ok:true});
   }
   return json({error:'method not allowed'},405);
  }
  if(!env.DB&&p.startsWith('/api/auth'))return json({error:'Database not configured. Create D1 and bind DB, see README.'},503);
  if(p==='/api/auth/signup'&&req.method==='POST'){
   const{name,email,password,ownerCode}=await req.json();
   if(!name||!email||!password||password.length<8)return json({error:'Name, email and 8+ character password required'},400);
   const count=await env.DB.prepare('SELECT COUNT(*) c FROM users').first();
   const isOwner=count.c===0;
   if(isOwner&&env.OWNER_SETUP_CODE&&ownerCode!==env.OWNER_SETUP_CODE)return json({error:'Owner setup code required for first account'},403);
   const salt=crypto.randomUUID();const id=crypto.randomUUID();
   try{await env.DB.prepare('INSERT INTO users(id,name,email,pw_hash,salt,role,status,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .bind(id,name,email.toLowerCase(),await hashPw(password,salt),salt,isOwner?'admin':'user',isOwner?'approved':'pending',Date.now()).run();}
   catch(e){return json({error:String(e.message||e).includes('UNIQUE')?'Account already exists':'Signup failed: '+String(e.message||e)},409);}
   return json({status:isOwner?'approved':'pending',message:isOwner?'Admin account created. Sign in.':'Account created. Waiting for admin approval.'});}
  if(p==='/api/auth/login'&&req.method==='POST'){
   const{email,password}=await req.json();
   const u=await env.DB.prepare('SELECT * FROM users WHERE email=?').bind((email||'').toLowerCase()).first();
   if(!u||await hashPw(password||'',u.salt)!==u.pw_hash)return json({error:'Invalid user id or password'},401);
   if(u.status!=='approved')return json({error:'Waiting for admin approval',status:u.status},403);
   const t=token();await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await sha(t),u.id,Date.now()+30*864e5).run();
   return json({token:t,user:{name:u.name,email:u.email,role:u.role}});}
  if(p==='/api/auth/me'){const u=await user(req,env);if(!u)return json({error:'not signed in'},401);
   let pending=0;if(u.role==='admin'){const r=await env.DB.prepare("SELECT COUNT(*) c FROM users WHERE status='pending'").first();pending=r.c;}
   return json({name:u.name,email:u.email,role:u.role,status:u.status,pending});}
  if(p==='/api/auth/logout'&&req.method==='POST'){const t=(req.headers.get('authorization')||'').replace('Bearer ','');
   await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha(t)).run();return json({ok:true});}
  if(p==='/api/users'){const u=await user(req,env);if(!u||u.role!=='admin')return json({error:'admin only'},403);
   const r=await env.DB.prepare('SELECT id,name,email,role,status,created_at FROM users ORDER BY created_at').all();return json(r.results);}
  if(p==='/api/users/status'&&req.method==='POST'){const u=await user(req,env);if(!u||u.role!=='admin')return json({error:'admin only'},403);
   const{id,status}=await req.json();
   if(status==='remove'){await ensureSavedReportsTable(env);
    await env.DB.prepare('DELETE FROM saved_reports WHERE user_id=?').bind(id).run();
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();
    await env.DB.prepare('DELETE FROM users WHERE id=? AND role!=?').bind(id,'admin').run();}
   else{await env.DB.prepare('UPDATE users SET status=? WHERE id=?').bind(status,id).run();
    if(status!=='approved')await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();}
   return json({ok:true});}
  return json({error:'not found'},404);
 }catch(e){return json({error:String(e.message||e)},500);}
}};
