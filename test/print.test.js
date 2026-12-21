import test from 'node:test';import assert from 'node:assert';
import{readFileSync}from'node:fs';
import{buildPrintDocument,openPrintWindow}from'../public/print.js';

const ARTICLE='<article id="generatedReport" class="report"><h1>AMAZON COM INC (AMZN)</h1>'+
 '<div class="cover"><div>Rating<b>Hold</b></div><div>Price<b>$264.38</b></div></div>'+
 '<h2>Key points</h2><p>Revenue 716,924 USD m.</p></article>';

test('print document contains only the report, with its own styles',()=>{
 const doc=buildPrintDocument(ARTICLE,'AMAZON COM INC (AMZN)');
 assert.ok(doc.includes(ARTICLE));
 assert.ok(doc.includes('<title>AMAZON COM INC (AMZN)</title>'));
 assert.ok(doc.includes('@page{margin:14mm}'));
 assert.ok(doc.includes('.cover{'));
 // No workspace chrome can leak into the print window.
 for(const banned of['Search and select company','Valuation models','id="app"','id="work"','userbar'])
  assert.ok(!doc.includes(banned),banned);
 assert.ok(!doc.includes('—'),'no em dash');
});

test('print document escapes the title',()=>{
 const doc=buildPrintDocument(ARTICLE,'A <b> & "C"');
 assert.ok(doc.includes('<title>A &lt;b&gt; &amp; &quot;C&quot;</title>'));
});

test('openPrintWindow writes the standalone document and reports success',()=>{
 let written='';
 const fakeArticle={cloneNode:()=>({removeAttribute(){},querySelectorAll:()=>[],
  outerHTML:ARTICLE})};
 const ok=openPrintWindow(fakeArticle,'AMZN',()=>({document:{
  open(){},write(s){written=s;},close(){}}}));
 assert.equal(ok,true);
 assert.ok(written.includes(ARTICLE));
});

test('openPrintWindow reports failure for missing report or blocked popup',()=>{
 assert.equal(openPrintWindow(null,'x',()=>({document:{}})),false);
 const fakeArticle={cloneNode:()=>({removeAttribute(){},querySelectorAll:()=>[],
  outerHTML:ARTICLE})};
 assert.equal(openPrintWindow(fakeArticle,'x',()=>null),false);
});

test('app print buttons use the standalone print window, not window.print',()=>{
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 assert.ok(app.includes("from'./print.js'"));
 assert.equal((app.match(/onclick="printReport\(\)"/g)||[]).length,2);
 // window.print survives only as the popup-blocked fallback.
 assert.equal((app.match(/window\.print\(\)/g)||[]).length,1);
});

test('print CSS never hides an ancestor of the report article',()=>{
 const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
 const printBlock=css.slice(css.indexOf('@media print'));
 // The blank-PDF bug: #report is nested inside .card > #work in the
 // generated flow, so this rule hid the whole report.
 assert.ok(!printBlock.includes('#app>*:not(#report)'));
 assert.ok(printBlock.includes('#app>*:not(:has(article.report))'));
 assert.ok(printBlock.includes('#work>*:not(#report)'));
 assert.ok(printBlock.includes('#report>*:not(article.report)'));
});
