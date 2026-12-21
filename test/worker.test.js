import test from 'node:test';
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
import worker,{sanitizeReportHtml,validateSavedReport} from '../src/worker.js';

async function sha(s){
 const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
 return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
const meta=r=>({id:r.id,title:r.title,ticker:r.ticker,companyName:r.company_name,audience:r.audience,
 horizon:r.horizon,rating:r.rating,price:r.price,target:r.target,createdAt:r.created_at,updatedAt:r.updated_at});
class MockDB{
 constructor(users,sessions){this.users=users;this.sessions=sessions;this.reports=new Map();}
 prepare(sql){
  const run=async(args=[])=>this.execute(sql,args,'run');
  const first=async(args=[])=>this.execute(sql,args,'first');
  const all=async(args=[])=>this.execute(sql,args,'all');
  return{run:()=>run(),first:()=>first(),all:()=>all(),
   bind:(...args)=>({run:()=>run(args),first:()=>first(args),all:()=>all(args)})};
 }
 execute(sql,args,mode){
  const q=sql.replace(/\s+/g,' ');
  if(q.startsWith('CREATE TABLE')||q.startsWith('CREATE INDEX'))return{meta:{changes:0}};
  if(q.includes('SELECT u.* FROM sessions')){
   const userId=this.sessions.get(args[0]);
   return userId?this.users.get(userId):null;
  }
  if(q.startsWith('INSERT INTO saved_reports')){
   const [id,user_id,title,ticker,company_name,audience,horizon,rating,price,target,report_html,state_json,created_at,updated_at]=args;
   this.reports.set(id,{id,user_id,title,ticker,company_name,audience,horizon,rating,price,target,report_html,state_json,created_at,updated_at});
   return{meta:{changes:1}};
  }
  if(q.startsWith('UPDATE saved_reports')){
   const [title,ticker,company_name,audience,horizon,rating,price,target,report_html,state_json,updated_at,id,user_id]=args;
   const row=this.reports.get(id);
   if(!row||row.user_id!==user_id)return{meta:{changes:0}};
   Object.assign(row,{title,ticker,company_name,audience,horizon,rating,price,target,report_html,state_json,updated_at});
   return{meta:{changes:1}};
  }
  if(q.startsWith('DELETE FROM saved_reports')){
   const [id,user_id]=args;const row=this.reports.get(id);
   if(!row||row.user_id!==user_id)return{meta:{changes:0}};
   this.reports.delete(id);return{meta:{changes:1}};
  }
  if(q.includes('FROM saved_reports')&&q.includes('ORDER BY updated_at DESC')){
   const results=[...this.reports.values()].filter(r=>r.user_id===args[0])
    .sort((a,b)=>b.updated_at-a.updated_at).map(meta);
   return{results};
  }
  if(q.includes('FROM saved_reports')&&q.includes('WHERE id=? AND user_id=?')){
   const row=this.reports.get(args[0]);
   if(!row||row.user_id!==args[1])return null;
   return q.includes('report_html AS reportHtml')
    ?{...meta(row),reportHtml:row.report_html,stateJson:row.state_json}
    :meta(row);
  }
  throw new Error('Unhandled mock SQL: '+q);
 }
}
async function fixture(){
 const users=new Map([
  ['user-1',{id:'user-1',name:'Analyst One',email:'one@example.com',role:'user',status:'approved'}],
  ['user-2',{id:'user-2',name:'Analyst Two',email:'two@example.com',role:'user',status:'approved'}]]);
 const sessions=new Map([[await sha('token-1'),'user-1'],[await sha('token-2'),'user-2']]);
 return{DB:new MockDB(users,sessions)};
}
const payload=(over={})=>({title:'MICROSOFT CORP (MSFT) - Sell-side report - 1 year',ticker:'MSFT',
 companyName:'MICROSOFT CORP',audience:'sell',horizon:1,rating:'Hold (model implied)',price:510,target:540,
 reportHtml:'<article class="report"><h1>Microsoft</h1><p>Draft report.</p></article>',
 state:{snapshot:{company:{ticker:'MSFT',name:'MICROSOFT CORP'},horizon:1,audience:'sell'}},...over});
async function call(env,path,{method='GET',token,body}={}){
 const req=new Request('https://researchdesk.example'+path,{method,
  headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},
  body:body===undefined?undefined:JSON.stringify(body)});
 const res=await worker.fetch(req,env);
 return{status:res.status,data:await res.json()};
}

test('saved reports API is per user: save, list, open, update, delete',async()=>{
 const env=await fixture();
 assert.equal((await call(env,'/api/reports')).status,403);

 const saved=await call(env,'/api/reports',{method:'POST',token:'token-1',body:payload()});
 assert.equal(saved.status,201,JSON.stringify(saved.data));
 assert.ok(saved.data.id);
 assert.equal(saved.data.companyName,'MICROSOFT CORP');

 const ownList=await call(env,'/api/reports',{token:'token-1'});
 assert.equal(ownList.data.length,1);
 assert.equal(ownList.data[0].id,saved.data.id);
 assert.equal((await call(env,'/api/reports',{token:'token-2'})).data.length,0);

 const opened=await call(env,'/api/reports/'+saved.data.id,{token:'token-1'});
 assert.equal(opened.status,200);
 assert.match(opened.data.reportHtml,/Microsoft/);
 assert.equal(opened.data.state.snapshot.company.ticker,'MSFT');
 assert.equal((await call(env,'/api/reports/'+saved.data.id,{token:'token-2'})).status,404);
 assert.equal((await call(env,'/api/reports/'+saved.data.id,{method:'DELETE',token:'token-2'})).status,404);
 assert.equal((await call(env,'/api/reports',{method:'POST',token:'token-2',
  body:payload({id:saved.data.id,title:'Hijacked'})})).status,404);

 const updated=await call(env,'/api/reports',{method:'POST',token:'token-1',
  body:payload({id:saved.data.id,title:'Microsoft updated draft',
   reportHtml:'<article class="report"><h1>Microsoft updated</h1><p>Edited draft.</p></article>'})});
 assert.equal(updated.status,200,JSON.stringify(updated.data));
 assert.equal(updated.data.title,'Microsoft updated draft');
 assert.equal((await call(env,'/api/reports',{token:'token-1'})).data.length,1);

 assert.equal((await call(env,'/api/reports/'+saved.data.id,{method:'DELETE',token:'token-1'})).status,200);
 assert.equal((await call(env,'/api/reports',{token:'token-1'})).data.length,0);
});
test('saved report validation and HTML sanitising',async()=>{
 const env=await fixture();
 assert.equal((await call(env,'/api/reports',{method:'POST',token:'token-1',
  body:payload({audience:'public'})})).status,400);
 assert.match(validateSavedReport(payload({horizon:11})).error,/Horizon/);
 const clean=sanitizeReportHtml('<article onclick="x()"><script>alert(1)</script><a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)></article>');
 assert.doesNotMatch(clean,/script|onclick|onerror|javascript:/i);
});
test('saved reports migration creates table and user index',()=>{
 const sql=readFileSync(new URL('../migrations/0002_saved_reports.sql',import.meta.url),'utf8');
 assert.match(sql,/CREATE TABLE IF NOT EXISTS saved_reports/);
 assert.match(sql,/user_id TEXT NOT NULL/);
 assert.match(sql,/idx_saved_reports_user_updated/);
 assert.doesNotMatch(sql,/\u2014/);
});
