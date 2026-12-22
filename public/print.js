// Print / PDF export for a generated report.
//
// The report article lives deep inside the workspace DOM
// (main#app > .card > #work > #report > article.report), so printing the
// app page and hiding everything else with CSS is fragile: hiding any
// ancestor of the article hides the report too, which produced a blank
// one-page PDF. Instead, open a standalone print window whose document
// contains only the report article plus its own print styles. That prints
// the same in every browser regardless of the workspace layout.
// styles.css still carries a fixed @media print block as a fallback for
// Ctrl+P on the app page itself.

const PRINT_CSS = `
@page{margin:14mm}
*{box-sizing:border-box}
body{margin:0;font-family:Georgia,serif;color:#14213d;background:#fff}
h1,h2,h3{color:#0b1f3a}
table{width:100%;border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px}
td,th{padding:8px;border-bottom:1px solid #e3e8f0;text-align:right}
td:first-child,th:first-child{text-align:left}
.small{font:13px Arial,sans-serif;color:#52627a}
.warn{background:#fff4e5;border:1px solid #e8b25a;padding:12px;border-radius:8px;font-family:Arial,sans-serif}
.report{background:#fff;padding:0;border:0}
.cover{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;border-top:4px solid #0b1f3a;border-bottom:1px solid #ccc;padding:16px 0;font-family:Arial,sans-serif}
.cover b{font-size:24px;display:block}
a{color:inherit;text-decoration:none}
button{display:none!important}
table{page-break-inside:avoid}
h1,h2,h3{page-break-after:avoid}
.report .headline{font-size:22px}.sell-report .report-section{break-before:page;page-break-before:always}
`;

const escTitle = s => String(s ?? 'ResearchDesk report')
  .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Pure string builder so tests can render the exact document that the
// print window receives, headlessly, and extract its PDF text.
export function buildPrintDocument(articleHtml, title = 'ResearchDesk report') {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    `<title>${escTitle(title)}</title><style>${PRINT_CSS}</style></head><body>` +
    articleHtml +
    '<script>window.addEventListener("load",function(){' +
    'setTimeout(function(){window.focus();window.print();},50);});' +
    'window.addEventListener("afterprint",function(){window.close();});' +
    '<\/script></body></html>';
}

// Clone the article and strip editing chrome so the print copy is clean
// even if the analyst edited the report in place.
export function cleanArticleHtml(article) {
  const clone = article.cloneNode(true);
  clone.removeAttribute('contenteditable');
  clone.querySelectorAll('[contenteditable]').forEach(n => n.removeAttribute('contenteditable'));
  clone.querySelectorAll('button,script').forEach(n => n.remove());
  return clone.outerHTML;
}

// Open the standalone print window. Returns true when the window opened.
// Returns false when there is no report or the browser blocked the popup,
// so the caller can fall back to printing the app page (whose @media
// print CSS also isolates the report).
export function openPrintWindow(article, title, openWindow) {
  if (!article) return false;
  const open = openWindow || ((url, target) => window.open(url, target));
  const win = open('', '_blank');
  if (!win || !win.document) return false;
  win.document.open();
  win.document.write(buildPrintDocument(cleanArticleHtml(article), title));
  win.document.close();
  return true;
}
