// Pre-parse UK/EU majors from ESEF annual reports into
// src/europe-static.js. filings.xbrl.org is slow (30-80s a query), so
// this runs offline, yearly, like build-india-static.mjs. Companies
// whose ESEF filing cannot be found keep vendor-only coverage and are
// reported, never silently dropped from the list.
// Usage: node scripts/build-europe-static.mjs [TICKER ...]
import{writeFileSync,readFileSync,existsSync,mkdirSync,rmdirSync}from'fs';
import{parseEsefFacts,euMetaForSymbol}from'../src/europe.js';

export const EUROPE_MAJORS=[
 ['HSBA.L','HSBC Holdings'],['SHEL.L','Shell'],['AZN.L','AstraZeneca'],
 ['ULVR.L','Unilever'],['BP.L','BP p.l.c.'],['RIO.L','Rio Tinto'],
 ['LSEG.L','London Stock Exchange Group'],['DGE.L','Diageo'],
 ['BARC.L','Barclays'],['GSK.L','GSK'],['REL.L','RELX'],['VOD.L','Vodafone Group'],
 ['ASML.AS','ASML Holding'],['INGA.AS','ING Groep'],
 ['MC.PA','LVMH'],['OR.PA','L\'Oreal'],['TTE.PA','TotalEnergies'],
 ['SAN.PA','Sanofi'],['AIR.PA','Airbus'],
 ['IBE.MC','Iberdrola'],['ITX.MC','Industria de Diseno Textil'],['SAN.MC','Banco Santander'],
 ['ENEL.MI','Enel'],['NOVO-B.CO','Novo Nordisk'],
 ['ERIC-B.ST','Telefonaktiebolaget LM Ericsson'],['VOLV-B.ST','Volvo'],['NOKIA.HE','Nokia'],
 ['EQNR.OL','Equinor'],
];
// filings.xbrl.org closes Node fetch connections (UND_ERR_SOCKET,
// measured 29 Dec 2026) while curl succeeds, so the offline harvest
// shells out to curl. The Worker path is background-only, so a similar
// close there only delays ESEF merge, never blocks a load.
import{execFile}from'child_process';
function curlJson(url,timeoutMs){
 return new Promise((resolve,reject)=>{
  execFile('curl',['-g','-sS','--fail','--retry','2','-m',String(Math.ceil(timeoutMs/1000)),
   '-A','ResearchDesk researchdesk@example.com',
   '-H',url.includes('/api/')?'Accept: application/vnd.api+json':'Accept: */*',url],
   {maxBuffer:64*1024*1024},(err,stdout)=>{
    if(err)return reject(new Error('curl: '+err.message));
    try{resolve(JSON.parse(stdout));}catch(e){reject(e);}
   });
 });
}
async function getJson(url,timeoutMs=120000,retries=5){
 let last;
 for(let i=0;i<retries;i++){
  try{return await curlJson(url,timeoutMs);}
  catch(e){last=e;await new Promise(s=>setTimeout(s,3000*(i+1)));}
 }
 throw last;
}
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
async function findEntity(name){
 const filter=encodeURIComponent(JSON.stringify(
  [{name:'name',op:'ilike',val:'%'+name+'%'}]));
 const d=await getJson(`https://filings.xbrl.org/api/entities?filter=${filter}&page[size]=25`);
 const rows=(d.data||[]).map(x=>({lei:x.attributes.identifier,name:x.attributes.name}));
 const target=norm(name);
 return rows.find(r=>norm(r.name)===target)
  ||rows.find(r=>norm(r.name).startsWith(target)||target.startsWith(norm(r.name)))
  ||null;
}
async function latestFiling(lei){
 const d=await getJson(`https://filings.xbrl.org/api/entities/${lei}/filings?page[size]=50`);
 const rows=(d.data||[]).map(x=>x.attributes)
  .filter(a=>a.json_url&&a.period_end)
  .sort((a,b)=>a.period_end<b.period_end?-1:1);
 return rows.at(-1)||null;
}
export async function harvestOne(ticker,name){
 const meta=euMetaForSymbol(ticker);
 const entity=await findEntity(name);
 if(!entity)throw new Error('no ESEF entity');
 const filing=await latestFiling(entity.lei);
 if(!filing)throw new Error('no ESEF filing for '+entity.name);
 const doc=await getJson('https://filings.xbrl.org'+filing.json_url,180000);
 const fin=parseEsefFacts(doc,{country:filing.country||meta.country,
  lei:entity.lei,fxoId:filing.fxo_id,periodEnd:filing.period_end,
  dateAdded:filing.date_added,
  reportUrl:'https://filings.xbrl.org'+filing.report_url,
  jsonUrl:'https://filings.xbrl.org'+filing.json_url});
 if(!fin?.revenue?.length)throw new Error('ESEF parse empty');
 return{ticker,name:entity.name,lei:entity.lei,country:filing.country||meta.country,
  exchange:meta.exchange,fin,
  filing:{periodEnd:filing.period_end,dateAdded:filing.date_added,
   reportUrl:'https://filings.xbrl.org'+filing.report_url}};
}
async function main(){
 const only=process.argv.slice(2);
 const list=EUROPE_MAJORS.filter(([t])=>!only.length||only.includes(t));
 const out={},failed=[];
 const queue=[...list];
 async function worker(){
  while(queue.length){
   const[ticker,name]=queue.shift();
   const t0=Date.now();
   try{
    const entry=await harvestOne(ticker,name);
    out[ticker]=entry;await writeStatic(out,failed);
    console.log(ticker,'OK',entry.fin.years.join('-'),entry.fin.currency,
     'rev',entry.fin.revenue.at(-1),Math.round((Date.now()-t0)/1000)+'s');
   }catch(e){
    failed.push({ticker,name,error:String(e.message||e)});
    console.log(ticker,'FAIL',String(e.message||e),Math.round((Date.now()-t0)/1000)+'s');
   }
  }
 }
 await Promise.all([worker(),worker()]);
 await writeStatic(out,failed);
 console.log('Wrote majors; failed',failed.map(f=>f.ticker).join(',')||'none');
}
async function writeStatic(out,failed){
 const lock=new URL('../src/.europe-static.lock',import.meta.url);
 for(let i=0;i<100;i++){try{mkdirSync(lock);break;}
  catch(e){await new Promise(r=>setTimeout(r,500));}}
 try{await writeStaticLocked(out,failed);}finally{
  try{rmdirSync(lock);}catch(e){}}
}
async function writeStaticLocked(out,failed){
 // Merge with any existing static file so a partial rerun keeps majors.
 let prev={};
 if(existsSync(new URL('../src/europe-static.js',import.meta.url))){
  try{
   const mod=await import('../src/europe-static.js?x='+Date.now());
   prev=mod.EUROPE_STATIC||{};
  }catch(e){}
 }
 const merged={...prev,...out};
 const generatedAt=new Date().toISOString();
 const body=`// Pre-parsed ESEF annual-report financials for UK/EU majors,\n// generated ${generatedAt} by scripts/build-europe-static.mjs.\n// Regenerate yearly. Companies not here load vendor-first with\n// background ESEF discovery, like non-embedded India companies.\nexport const EUROPE_STATIC_GENERATED_AT=${JSON.stringify(generatedAt)};\nexport const EUROPE_STATIC=${JSON.stringify(merged)};\n`;
 writeFileSync(new URL('../src/europe-static.js',import.meta.url),body);
 console.log('Wrote',Object.keys(merged).length,'majors; failed',
  failed.map(f=>f.ticker).join(',')||'none');
 writeFileSync(new URL('../src/europe-static-failures.json',import.meta.url),
  JSON.stringify({generatedAt,failed},null,1));
}
if(import.meta.url===`file://${process.argv[1]}`)main();
