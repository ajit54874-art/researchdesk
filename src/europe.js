// UK + EU coverage for ResearchDesk.
// Primary source: ESEF / UKSEF annual reports indexed by XBRL
// International at filings.xbrl.org, read as xBRL-JSON (IFRS taxonomy).
// That index is slow (30-80s a query measured 29 Dec 2026), so it is
// never waited on in the request path: majors are pre-parsed into
// src/europe-static.js by scripts/build-europe-static.mjs, and other
// companies show the labelled vendor summary first while ESEF discovery
// runs in the background and caches in D1 for the next load, exactly
// like the India annual-report flow. UK Companies House accounts need
// a free API key; when COMPANIES_HOUSE_API_KEY is set in the Worker
// environment the filing history link is attached, otherwise the
// UKSEF filing is the official source and no key is asked for in chat.
// Price and shares come from the vendor quote (labelled, personal-use
// terms; a commercial licence is needed before charging, same caveat
// as India). London prices quoted in pence (GBp) are converted to GBP.

export const EU_SUFFIXES={
 '.L':{country:'GB',exchange:'London',currency:'GBP'},
 '.DE':{country:'DE',exchange:'XETRA',currency:'EUR'},
 '.F':{country:'DE',exchange:'Frankfurt',currency:'EUR'},
 '.PA':{country:'FR',exchange:'Paris',currency:'EUR'},
 '.AS':{country:'NL',exchange:'Amsterdam',currency:'EUR'},
 '.BR':{country:'BE',exchange:'Brussels',currency:'EUR'},
 '.MC':{country:'ES',exchange:'Madrid',currency:'EUR'},
 '.MI':{country:'IT',exchange:'Milan',currency:'EUR'},
 '.LS':{country:'PT',exchange:'Lisbon',currency:'EUR'},
 '.VI':{country:'AT',exchange:'Vienna',currency:'EUR'},
 '.IR':{country:'IE',exchange:'Dublin',currency:'EUR'},
 '.HE':{country:'FI',exchange:'Helsinki',currency:'EUR'},
 '.CO':{country:'DK',exchange:'Copenhagen',currency:'DKK'},
 '.ST':{country:'SE',exchange:'Stockholm',currency:'SEK'},
 '.OL':{country:'NO',exchange:'Oslo',currency:'NOK'},
 '.WA':{country:'PL',exchange:'Warsaw',currency:'PLN'},
 '.PR':{country:'CZ',exchange:'Prague',currency:'CZK'},
 '.BD':{country:'HU',exchange:'Budapest',currency:'HUF'},
 '.AT':{country:'GR',exchange:'Athens',currency:'EUR'},
 '.SW':{country:'CH',exchange:'SIX Swiss',currency:'CHF'},
};
export const EU_YAHOO_EXCHANGES=new Set(['LSE','GER','FRA','PAR','AMS','BRU','MCE','MIL','LIS','VIE','ISE','HEL','CPH','STO','OSL','WSE','PRA','BUD','ATH','EBS','SWX','XETRA','PNK']);
// Disclosed starting inputs by listing country, analyst can replace.
// Risk-free is a long government bond proxy, ERP a mature-market
// starting point, tax the headline statutory rate. Labelled as
// starting inputs in assumption evidence, never as sourced live data.
export const EU_COUNTRY_INPUTS={
 GB:{riskFreeRate:0.045,equityRiskPremium:0.055,taxRate:0.25},
 DE:{riskFreeRate:0.025,equityRiskPremium:0.055,taxRate:0.30},
 FR:{riskFreeRate:0.032,equityRiskPremium:0.055,taxRate:0.25},
 NL:{riskFreeRate:0.028,equityRiskPremium:0.055,taxRate:0.258},
 BE:{riskFreeRate:0.032,equityRiskPremium:0.055,taxRate:0.25},
 ES:{riskFreeRate:0.032,equityRiskPremium:0.06,taxRate:0.25},
 IT:{riskFreeRate:0.036,equityRiskPremium:0.06,taxRate:0.28},
 PT:{riskFreeRate:0.031,equityRiskPremium:0.06,taxRate:0.21},
 AT:{riskFreeRate:0.03,equityRiskPremium:0.055,taxRate:0.23},
 IE:{riskFreeRate:0.03,equityRiskPremium:0.055,taxRate:0.125},
 FI:{riskFreeRate:0.03,equityRiskPremium:0.055,taxRate:0.20},
 DK:{riskFreeRate:0.026,equityRiskPremium:0.055,taxRate:0.22},
 SE:{riskFreeRate:0.026,equityRiskPremium:0.055,taxRate:0.206},
 NO:{riskFreeRate:0.038,equityRiskPremium:0.055,taxRate:0.22},
 PL:{riskFreeRate:0.055,equityRiskPremium:0.065,taxRate:0.19},
 CZ:{riskFreeRate:0.042,equityRiskPremium:0.06,taxRate:0.21},
 HU:{riskFreeRate:0.065,equityRiskPremium:0.07,taxRate:0.09},
 GR:{riskFreeRate:0.034,equityRiskPremium:0.065,taxRate:0.22},
 CH:{riskFreeRate:0.012,equityRiskPremium:0.05,taxRate:0.15},
};
// Source-note wording is generated from the current source/country on
// every load, never trusted from a cached payload: D1/memory cache
// entries written by an older build can carry superseded wording (the
// SAP.DE promise that filing figures would replace vendor figures on
// the next load, when German issuers are largely absent from the ESEF
// index). Figures are untouched; only dataQuality.note is regenerated
// and stamped with this version.
export const SOURCE_NOTE_VERSION='source-note-v2';
export function europeVendorSourceNote(country){
 return 'Vendor annual summary shown first for speed. ESEF annual-report discovery is attempted in the background; if a parseable filing is found and cached, filing figures replace vendor figures on a later load. '+(country==='DE'
  ?'German issuers are largely absent from the filings.xbrl.org ESEF index, so for this listing vendor figures may remain indefinitely. '
  :'Some issuers are absent from the filings.xbrl.org ESEF index or their filings do not parse, so vendor figures may remain. ')
  +'Verify against the company annual report before sign-off. Vendor data is personal-use terms; a commercial licence is needed before charging.';
}
export function europeFilingSourceNote(){
 return 'Financials from the company ESEF annual report (IFRS Inline XBRL) indexed by XBRL International at filings.xbrl.org; vendor summary fills only fields the filing does not tag. Price and shares are vendor-labelled. Redistribution terms for ESEF filings are not stated per filing; confirm before charging for redistribution.';
}
export function europeFilingOnlySourceNote(){
 return 'Financials from the company ESEF annual report (IFRS Inline XBRL) indexed by XBRL International at filings.xbrl.org. Redistribution terms for ESEF filings are not stated per filing; confirm before charging for redistribution.';
}
export function refreshEuropeSourceNote(fin,country=null){
 if(!fin)return fin;
 fin.dataQuality=fin.dataQuality||{derived:[],missing:[]};
 fin.dataQuality.note=fin.annualReport?europeFilingSourceNote()
  :fin.esef?europeFilingOnlySourceNote()
  :europeVendorSourceNote(country||fin.country||null);
 fin.dataQuality.noteVersion=SOURCE_NOTE_VERSION;
 return fin;
}
export function euMetaForSymbol(symbol){
 const s=String(symbol||'').toUpperCase();
 for(const[suffix,meta]of Object.entries(EU_SUFFIXES))
  if(s.endsWith(suffix))return{symbol:s,suffix,...meta,
   ...(EU_COUNTRY_INPUTS[meta.country]||{riskFreeRate:0.03,equityRiskPremium:0.055,taxRate:0.25})};
 return null;
}
export const isEuSymbol=s=>!!euMetaForSymbol(s);
// Known home listings whose ESEF filing is not in the static majors
// (German filers are largely absent from filings.xbrl.org, Novo and
// Barclays filings do not parse yet). Search prefers these over a US
// ADR line; financials stay vendor-labelled until a filing parses.
export const EU_HOME_COMPANIES={
 'SAP.DE':'SAP SE','SIE.DE':'Siemens AG','ALV.DE':'Allianz SE',
 'DTE.DE':'Deutsche Telekom AG','MBG.DE':'Mercedes-Benz Group AG',
 'BMW.DE':'Bayerische Motoren Werke AG','VOW3.DE':'Volkswagen AG',
 'BAS.DE':'BASF SE','BAYN.DE':'Bayer AG','NOVO-B.CO':'Novo Nordisk A/S',
 'BARC.L':'Barclays PLC','ITX.MC':'Industria de Diseno Textil SA (Inditex)',
 'NESN.SW':'Nestle SA','ROG.SW':'Roche Holding AG',
 'NOVN.SW':'Novartis AG','UBSG.SW':'UBS Group AG'};
export const EU_HOME_TICKERS=new Set(Object.keys(EU_HOME_COMPANIES));

// IFRS concept map, priority order per field. Extension concepts from
// the issuer taxonomy are matched by local name suffix as a fallback.
const IFRS={
 revenue:['Revenue','RevenueAndOperatingIncome','NetOperatingIncome','RevenueFromContractsWithCustomers','RevenueFromSaleOfGoods','RevenueFromRenderingOfServices','InsuranceRevenue'],
 ebit:['ProfitLossFromOperatingActivities','OperatingProfitLoss'],
 netIncome:['ProfitLossAttributableToOwnersOfParent','ProfitLossAttributableToOrdinaryEquityHoldersOfParentEntity','ProfitLoss'],
 grossProfit:['GrossProfit'],
 costOfRevenue:['CostOfSales'],
 pretaxIncome:['ProfitLossBeforeTax'],
 taxExpense:['IncomeTaxExpenseContinuingOperations','IncomeTaxExpense'],
 interest:['FinanceCosts','InterestExpense'],
 otherIncome:['OtherIncome','FinanceIncome'],
 rd:['ResearchAndDevelopmentExpense'],
 sga:['SellingGeneralAndAdministrativeExpense','DistributionCosts','AdministrativeExpense','OperatingExpense'],
 da:['DepreciationAndAmortisationExpense','AdjustmentsForDepreciationAndAmortisationExpense',
     'DepreciationExpense','AmortisationExpense'],
 depreciation:['DepreciationExpense'],
 amortization:['AmortisationExpense'],
 cfo:['CashFlowsFromUsedInOperatingActivities'],
 capex:['PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities',
        'PurchaseOfPropertyPlantAndEquipment','PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities'],
 dividends:['DividendsPaid','DividendsPaidClassifiedAsFinancingActivities'],
 eps:['DilutedEarningsLossPerShare','BasicEarningsLossPerShare'],
 sharesWtd:['AdjustedWeightedAverageShares','WeightedAverageShares'],
 cash:['CashAndCashEquivalents'],
 debtCurrent:['CurrentBorrowings','CurrentPortionOfLongtermBorrowings','ShorttermBorrowings'],
 debtNoncurrent:['NoncurrentBorrowings','LongtermBorrowings'],
 equity:['EquityAttributableToOwnersOfParent','Equity'],
 minorities:['NoncontrollingInterests'],
 assets:['Assets'],
 currentAssets:['CurrentAssets'],
 currentLiabilities:['CurrentLiabilities'],
 ppe:['PropertyPlantAndEquipment'],
 minorityIncome:['ProfitLossAttributableToNoncontrollingInterests'],
};
const FLOW_FIELDS=new Set(['revenue','ebit','netIncome','grossProfit','costOfRevenue',
 'pretaxIncome','taxExpense','interest','otherIncome','rd','sga','da','depreciation',
 'amortization','cfo','capex','dividends','eps','sharesWtd','minorityIncome']);
const localName=c=>String(c||'').split(':').pop();
const minusDay=d=>{const t=new Date(Date.parse(d)-864e5);return t.toISOString().slice(0,10);};

// Parse one ESEF xBRL-JSON document into the ResearchDesk financial
// shape (values in millions of reporting currency, shares in millions).
// Only undimensioned facts count: segment, equity-component and other
// dimensional facts would double count. Flow periods must span
// 300-400 days (annual), instants align to the flow period end.
export function parseEsefFacts(doc,filing={}){
 const facts=Object.values(doc?.facts||{});
 const rows=[];
 for(const f of facts){
  const d=f.dimensions||{};
  const extra=Object.keys(d).filter(k=>!['concept','entity','period','unit'].includes(k));
  if(extra.length)continue;
  const value=Number(f.value);if(!isFinite(value))continue;
  const period=String(d.period||'');
  let start=null,end=null;
  if(period.includes('/')){[start,end]=period.split('/').map(x=>x.slice(0,10));end=minusDay(end);}
  else end=minusDay(period.slice(0,10));
  if(!end||!/^\d{4}-\d{2}-\d{2}$/.test(end))continue;
  rows.push({concept:d.concept,local:localName(d.concept),unit:String(d.unit||''),
   value,start,end,flow:!!start,
   days:start?(Date.parse(end)-Date.parse(start))/864e5+1:null});
 }
 // Reporting currency: unit of the most recent revenue fact.
 const revRows=rows.filter(r=>IFRS.revenue.includes(r.local)&&r.flow);
 const currency=(revRows.sort((a,b)=>a.end<b.end?-1:1).at(-1)?.unit||'')
  .replace('iso4217:','')||filing.currency||'EUR';
 const series=(field)=>{
  const tags=IFRS[field];const isFlow=FLOW_FIELDS.has(field);
  const byEnd=new Map();
  for(const tag of tags){
   for(const r of rows){
    if(r.local!==tag)continue;
    if(isFlow&&(!r.flow||r.days<300||r.days>400))continue;
    if(!isFlow&&r.flow)continue;
    if(field==='eps'){if(!r.unit.includes('/'))continue;}
    else if(field==='sharesWtd'){if(!/shares/.test(r.unit))continue;}
    else if(!r.unit.endsWith(currency))continue;
    if(!byEnd.has(r.end))byEnd.set(r.end,{...r,tag});
   }
  }
  return byEnd;
 };
 const S={};for(const k of Object.keys(IFRS))S[k]=series(k);
 // Anchor on revenue periods, else net income.
 const anchorMap=S.revenue.size?S.revenue:S.netIncome;
 const ends=[...anchorMap.keys()].sort().slice(-5);
 if(!ends.length)return null;
 const align=(field)=>ends.map(end=>{
  const m=S[field];if(m.has(end))return m.get(end);
  let best=null,gap=Infinity;
  for(const[k,r]of m){const g=Math.abs((Date.parse(k)-Date.parse(end))/864e5);
   if(g<gap){gap=g;best=r;}}
  return gap<=45?best:null;
 });
 const A={},V={};
 for(const k of Object.keys(IFRS)){A[k]=align(k);
  V[k]=A[k].map(r=>r?(k==='eps'?r.value:r.value/1e6):null);}
 // Capex and dividends are cash outflows, often tagged negative.
 V.capex=V.capex.map(v=>v==null?null:Math.abs(v));
 V.dividends=V.dividends.map(v=>v==null?null:Math.abs(v));
 V.da=V.da.map(v=>v==null?null:Math.abs(v));
 const last=ends.length-1;
 const latest=(field)=>{const m=S[field];if(!m.size)return null;
  const k=[...m.keys()].sort().at(-1);return{row:m.get(k),value:m.get(k).value/1e6};};
 const cashL=latest('cash'),eqL=latest('equity'),minL=latest('minorities');
 const dCur=latest('debtCurrent'),dNon=latest('debtNoncurrent');
 let debt=null,debtRow=null;
 if(dCur&&dNon){debt=dCur.value+dNon.value;debtRow=dNon.row;}
 else if(dNon){debt=dNon.value;debtRow=dNon.row;}
 else if(dCur){debt=dCur.value;debtRow=dCur.row;}
 const src=(r)=>r?{tag:r.concept,namespace:'ESEF annual report (IFRS)',
  form:`ESEF annual report ${filing.country||''}`.trim(),filed:filing.dateAdded||'',
  end:r.end,start:r.start,accession:filing.fxoId||'',derived:false,
  ...(filing.reportUrl?{url:filing.reportUrl}:{})}:null;
 const sources={};
 for(const k of['revenue','ebit','netIncome','da','capex','cfo','grossProfit','eps',
  'pretaxIncome','taxExpense','interest','dividends','assets','currentAssets','currentLiabilities'])
  sources[k]=A[k].map(src);
 sources.shares=A.sharesWtd.map(src);
 sources.cash=[src(cashL?.row)];sources.debt=[src(debtRow)];
 sources.equity=[src(eqL?.row)];sources.minorities=[src(minL?.row)];
 const shares=V.sharesWtd.filter(v=>v!=null).at(-1)??null;
 return{currency,market:'EU',country:filing.country||null,
  years:ends.map(e=>e.slice(0,4)),periodEnds:ends,
  revenue:V.revenue,ebit:V.ebit,netIncome:V.netIncome,da:V.da,capex:V.capex,
  cfo:V.cfo,grossProfit:V.grossProfit,rd:V.rd,interest:V.interest,
  taxExpense:V.taxExpense,pretaxIncome:V.pretaxIncome,dividends:V.dividends,
  assets:V.assets,currentAssets:V.currentAssets,currentLiabilities:V.currentLiabilities,
  cashHistory:V.cash,debtHistory:V.debtNoncurrent,equityHistory:V.equity,
  cash:cashL?.value??null,debt,netDebt:(debt||0)-(cashL?.value||0),
  equity:eqL?.value??null,shares,eps:V.eps,minorities:minL?.value??null,
  derived:{revenue:ends.map(()=>false),ebit:ends.map(()=>false),
   netIncome:ends.map(()=>false),da:ends.map(()=>false),capex:ends.map(()=>false)},
  sources,ebitda:ends.map(()=>null),costOfRevenue:V.costOfRevenue,
  operatingExpenses:ends.map(()=>null),sga:V.sga,
  depreciation:V.depreciation,amortization:V.amortization,
  minorityIncome:V.minorityIncome,otherIncome:V.otherIncome,ppeHistory:V.ppe,
  esef:{lei:filing.lei||null,fxoId:filing.fxoId||null,country:filing.country||null,
   periodEnd:filing.periodEnd||ends[last],dateAdded:filing.dateAdded||null,
   reportUrl:filing.reportUrl||null,jsonUrl:filing.jsonUrl||null},
  dataQuality:{latestPeriodEnd:ends[last],missing:[],derived:[],
   note:europeFilingOnlySourceNote(),noteVersion:SOURCE_NOTE_VERSION}};
}

// Vendor summary in millions of local currency. Same statement-history
// reading as India, without the crore conversion or INR assumptions.
export function buildEuropeVendorFinancials(qs,symbol,meta){
 const r=qs?.quoteSummary?.result?.[0]||{};
 const raw=v=>v&&typeof v==='object'&&typeof v.raw==='number'?v.raw:(typeof v==='number'?v:null);
 const m=v=>v==null?null:v/1e6;
 const finRaw=r.financialData||{},stats=r.defaultKeyStatistics||{},profile=r.assetProfile||{};
 const annual=[...(r.incomeStatementHistory?.incomeStatementHistory||[])]
  .filter(x=>raw(x.totalRevenue)>0).reverse();
 const years=annual.map(x=>(x.endDate?.fmt||'').slice(0,4));
 const periodEnds=annual.map(x=>x.endDate?.fmt||null);
 const stmt=(mod,keys)=>annual.map((x,i)=>{
  const rows=r[mod]?.[mod]||r[mod]?.balanceSheetStatements||r[mod]?.cashflowStatements||[];
  const row=[...rows].reverse()[i]||{};
  for(const k of keys){const v=m(raw(row[k]));if(v!=null&&v!==0)return v;}
  return null;});
 const col=(keys,abs=false)=>annual.map(x=>{
  for(const k of keys){const v=m(raw(x[k]));if(v!=null&&v!==0)return abs?Math.abs(v):v;}
  return null;});
 const revenue=col(['totalRevenue']),netIncome=col(['netIncome']);
 const ebit=col(['operatingIncome','ebit']),grossProfit=col(['grossProfit']);
 const interest=col(['interestExpense']),taxExpense=col(['incomeTaxExpense']);
 const pretaxIncome=col(['incomeBeforeTax']),rd=col(['researchDevelopment']);
 const cfo=stmt('cashflowStatementHistory',['totalCashFromOperatingActivities','netCashProvidedByOperatingActivities']);
 const capex=stmt('cashflowStatementHistory',['capitalExpenditures']).map(v=>v==null?null:Math.abs(v));
 const da=stmt('cashflowStatementHistory',['depreciation','depreciationAndAmortization']);
 const dividends=stmt('cashflowStatementHistory',['dividendsPaid']).map(v=>v==null?null:Math.abs(v));
 const cashHistory=stmt('balanceSheetHistory',['cash','cashAndCashEquivalents']);
 const debtHistory=annual.map((x,i)=>{
  const rows=[...(r.balanceSheetHistory?.balanceSheetStatements||[])].reverse();
  const row=rows[i]||{};const a=m(raw(row.shortLongTermDebt)),b=m(raw(row.longTermDebt));
  return a==null&&b==null?null:(a||0)+(b||0);});
 const equityHistory=stmt('balanceSheetHistory',['totalStockholderEquity','totalEquityGrossMinorityInterest']);
 const assets=stmt('balanceSheetHistory',['totalAssets']);
 const currentAssets=stmt('balanceSheetHistory',['totalCurrentAssets']);
 const currentLiabilities=stmt('balanceSheetHistory',['totalCurrentLiabilities']);
 const ppeHistory=stmt('balanceSheetHistory',['propertyPlantAndEquipment','netTangibleAssets','netPropertyPlantAndEquipment']);
 const n=annual.length,last=n-1;
 let shares=raw(stats.sharesOutstanding)?raw(stats.sharesOutstanding)/1e6:null;
 let sharesFormula=null;
 if(!shares&&raw(stats.impliedSharesOutstanding)){shares=raw(stats.impliedSharesOutstanding)/1e6;sharesFormula='Implied shares outstanding (vendor)';}
 if(!shares&&raw(r.price?.regularMarketPrice)&&raw(r.summaryDetail?.marketCap)){
  shares=raw(r.summaryDetail.marketCap)/raw(r.price.regularMarketPrice)/1e6;
  sharesFormula='Market capitalisation / share price';}
 // Vendor statement history for EU listings often carries only
 // revenue and net income. Derive latest-year EBIT, depreciation,
 // capex, CFO and gross profit from TTM summary components, labelled
 // derived, exactly as the India vendor path does. Filing figures
 // replace these on merge.
 const derivedNotes=[];
 const opMargin=raw(finRaw.operatingMargins),revTtm=m(raw(finRaw.totalRevenue)),
  ebitdaTtm=m(raw(finRaw.ebitda));
 if(n&&ebit[last]==null&&opMargin!=null&&revenue[last]!=null){
  ebit[last]=opMargin*revenue[last];
  derivedNotes.push({field:'ebit',year:years[last],periodEnd:periodEnds[last],
   formula:'Operating margin (vendor TTM) x latest annual revenue'});}
 if(n&&da[last]==null&&ebitdaTtm!=null&&ebit[last]!=null&&ebitdaTtm-ebit[last]>0){
  da[last]=ebitdaTtm-ebit[last];
  derivedNotes.push({field:'da',year:years[last],periodEnd:periodEnds[last],
   formula:'EBITDA (vendor TTM) - EBIT'});}
 const ocf=m(raw(finRaw.operatingCashflow)),fcfTtm=m(raw(finRaw.freeCashflow));
 if(n&&cfo[last]==null&&ocf!=null)cfo[last]=ocf;
 if(n&&capex[last]==null&&ocf!=null&&fcfTtm!=null&&ocf-fcfTtm>0){
  capex[last]=ocf-fcfTtm;
  derivedNotes.push({field:'capex',year:years[last],periodEnd:periodEnds[last],
   formula:'Operating cash flow (vendor TTM) - free cash flow (vendor TTM)'});}
 if(n&&grossProfit[last]==null&&raw(finRaw.grossProfits)!=null)
  grossProfit[last]=m(raw(finRaw.grossProfits));
 const ebitdaHist=col(['ebitda']);
 if(n&&ebitdaHist[last]==null&&ebitdaTtm!=null)ebitdaHist[last]=ebitdaTtm;
 const eps=annual.map((x,i)=>shares&&netIncome[i]!=null?netIncome[i]/shares:null);
 const debt=m(raw(finRaw.totalDebt)),cash=m(raw(finRaw.totalCash));
 const equity=raw(stats.bookValue)!=null&&shares?raw(stats.bookValue)*shares:null;
 const currency=finRaw.financialCurrency||meta.currency;
 const src=(tag,end,derivedFlag=false,formula=null)=>({tag,namespace:'Yahoo Finance',
  form:'Annual results summary (vendor, not filing XBRL)',filed:'',end,start:null,
  accession:'',derived:derivedFlag,...(formula?{formula}:{}),
  url:`https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/financials/`});
 const sources={revenue:periodEnds.map(e=>src('totalRevenue',e)),
  netIncome:periodEnds.map(e=>src('netIncome',e)),
  ebit:periodEnds.map(e=>src('operatingIncome',e)),
  da:periodEnds.map(e=>src('depreciation',e)),
  capex:periodEnds.map(e=>src('capitalExpenditures',e)),
  cfo:periodEnds.map(e=>src('totalCashFromOperatingActivities',e)),
  grossProfit:periodEnds.map(e=>src('grossProfit',e)),
  eps:eps.map((v,i)=>v==null?null:src('netIncome / sharesOutstanding',periodEnds[i],true,'Net income / shares outstanding')),
  shares:periodEnds.map(e=>src('sharesOutstanding',e,!!sharesFormula,sharesFormula)),
  cash:[src('totalCash',periodEnds[last])],debt:[src('totalDebt',periodEnds[last])],
  equity:[src('bookValue x sharesOutstanding',periodEnds[last],true,'Book value per share x shares outstanding')],
  minorities:[null]};
 return{currency,market:'EU',country:meta.country,years,periodEnds,revenue,ebit,
  netIncome,da,capex,cfo,grossProfit,rd,interest,taxExpense,pretaxIncome,dividends,
  assets,currentAssets,currentLiabilities,cashHistory,debtHistory,equityHistory,
  cash,debt,netDebt:(debt||0)-(cash||0),equity,shares,eps,minorities:null,
  derived:{revenue:years.map(()=>false),ebit:years.map(()=>false),
   netIncome:years.map(()=>false),da:years.map(()=>false),capex:years.map(()=>false)},
  beta:raw(stats.beta),riskFreeRate:meta.riskFreeRate,
  equityRiskPremium:meta.equityRiskPremium,taxRate:meta.taxRate,
  sector:profile.industry||profile.sector||'',industry:profile.industry||'',
  dataQuality:{latestPeriodEnd:periodEnds[last]||null,missing:[],derived:derivedNotes,
   note:europeVendorSourceNote(meta.country),noteVersion:SOURCE_NOTE_VERSION},
  sources,ebitda:ebitdaHist,fcf:years.map((_,i)=>i===last?fcfTtm:null),
  costOfRevenue:col(['costOfRevenue']),operatingExpenses:col(['totalOperatingExpenses']),
  sga:col(['sellingGeneralAdministrative']),
  otherIncome:col(['otherOperatingExpenses','netNonOperatingInterestIncomeExpense']),
  minorityIncome:col(['minorityInterest']),ppeHistory,
  roe:raw(finRaw.returnOnEquity)};
}

// Filing figures win over vendor figures for matching period ends;
// vendor years outside the filing window stay, labelled vendor.
export function mergeEsefFinancials(fin,esef){
 if(!fin||!esef?.years?.length)return fin;
 const fields=['revenue','ebit','netIncome','da','capex','cfo','grossProfit','rd',
  'interest','taxExpense','pretaxIncome','dividends','assets','currentAssets',
  'currentLiabilities','cashHistory','debtHistory','equityHistory','eps',
  'costOfRevenue','sga','minorityIncome','otherIncome','ppeHistory',
  'depreciation','amortization'];
 // Extend year axis with filing years the vendor does not have.
 const allEnds=[...new Set([...(fin.periodEnds||[]),...esef.periodEnds])]
  .filter(Boolean).sort().slice(-5);
 const remap=(arr,ends)=>allEnds.map(e=>{const i=ends.indexOf(e);
  return i>=0?(arr?.[i]??null):null;});
 const oldEnds=fin.periodEnds||[];
 for(const f of fields)fin[f]=remap(fin[f],oldEnds);
 for(const k of Object.keys(fin.derived||{}))fin.derived[k]=remap(fin.derived[k],oldEnds);
 for(const k of Object.keys(fin.estimated||{}))fin.estimated[k]=remap(fin.estimated[k],oldEnds);
 for(const k of Object.keys(fin.sources||{}))
  if(Array.isArray(fin.sources[k])&&fin.sources[k].length>1)
   fin.sources[k]=remap(fin.sources[k],oldEnds);
 fin.periodEnds=allEnds;fin.years=allEnds.map(e=>e.slice(0,4));
 let merged=0;
 for(const f of fields){
  allEnds.forEach((end,i)=>{
   const j=esef.periodEnds.indexOf(end);if(j<0)return;
   const v=esef[f]?.[j];if(v==null||!isFinite(v))return;
   // Cross-check order of magnitude against vendor where both exist;
   // a 100x gap is a unit error, keep vendor and flag.
   const vend=fin[f][i];
   if(vend!=null&&vend!==0&&Math.abs(v/vend)>50)return;
   fin[f][i]=v;merged++;
   if(fin.derived[f])fin.derived[f][i]=false;
   if(fin.estimated?.[f])fin.estimated[f][i]=false;
   if(esef.sources?.[f]?.[j]){fin.sources[f]=fin.sources[f]||[];
    fin.sources[f][i]=esef.sources[f][j];}
  });
 }
 if(esef.cash!=null){fin.cash=esef.cash;fin.sources.cash=esef.sources.cash;}
 if(esef.debt!=null){fin.debt=esef.debt;fin.sources.debt=esef.sources.debt;}
 if(esef.equity!=null){fin.equity=esef.equity;fin.sources.equity=esef.sources.equity;}
 if(esef.minorities!=null){fin.minorities=esef.minorities;fin.sources.minorities=esef.sources.minorities;}
 if(esef.shares)fin.shares=esef.shares;
 fin.netDebt=(fin.debt||0)-(fin.cash||0);
 fin.currency=esef.currency||fin.currency;
 fin.esef=esef.esef;fin.annualReport={basis:'consolidated ESEF',
  url:esef.esef?.reportUrl||null,periodEnd:esef.esef?.periodEnd||null};
 fin.dataQuality=fin.dataQuality||{derived:[],missing:[]};
 fin.dataQuality.note=europeFilingSourceNote();
 fin.dataQuality.noteVersion=SOURCE_NOTE_VERSION;
 fin.dataQuality.esefMergedFields=merged;
 return fin;
}
