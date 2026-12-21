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
 const align=s=>rev.rows.map(r=>{const m=s.rows.find(x=>x.end===r.end);return m?m.val/1e6:null;});
 const last=s=>s.rows.at(-1)?s.rows.at(-1).val/1e6:null;
 const sources={};for(const [k,s] of Object.entries({revenue:rev,ebit,netIncome:ni,da,capex,cash,debt,equity,shares:sharesS,eps:epsS,minorities:minority})){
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
   if(status==='remove'){await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();
    await env.DB.prepare('DELETE FROM users WHERE id=? AND role!=?').bind(id,'admin').run();}
   else{await env.DB.prepare('UPDATE users SET status=? WHERE id=?').bind(status,id).run();
    if(status!=='approved')await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();}
   return json({ok:true});}
  return json({error:'not found'},404);
 }catch(e){return json({error:String(e.message||e)},500);}
}};
