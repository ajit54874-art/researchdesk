import test from 'node:test';import assert from 'node:assert';
import{readFileSync}from'node:fs';
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');

test('progress replaces confusing pills with clear labelled steps',()=>{
 for(const label of['Search company','Choose models','Check assumptions','Generate report'])
  assert.ok(app.includes(`label:'${label}'`),label);
 assert.ok(app.includes('aria-label="Report progress"'));
 assert.ok(app.includes('How it works'));
 assert.ok(!app.includes('class="steps"'),'old step pills removed');
 assert.ok(!css.includes('.steps'),'old pill styles removed');
 for(const id of['step-search','step-models','step-assumptions','step-generate'])
  assert.ok(app.includes(`id="${id}"`),id);
 assert.ok(app.includes('Step 2 of 4: Choose models'));
 assert.ok(app.includes('Step 3 of 4: Check assumptions'));
 assert.ok(app.includes('Step 4 of 4: Generate report'));
});

test('steps are clickable only where valid, with visible locked state',()=>{
 assert.ok(app.includes('const locked=n>1&&!company'),'steps 2-4 locked before a company is selected');
 assert.ok(app.includes("btn.disabled=st.locked"));
 assert.ok(app.includes('Locked, select a company first'));
 assert.ok(app.includes('window.goToStep=n=>{'));
 assert.ok(app.includes('if(n>1&&!company)return;'),'click guard matches disabled state');
 assert.ok(app.includes("target.scrollIntoView({behavior:'smooth',block:'start'})"));
});

test('current step updates as the user progresses',()=>{
 assert.ok(app.includes("aria-current=\"step\""),'current step exposed to assistive tech');
 assert.ok(app.includes('You are here'));
 assert.ok(app.includes('applied=false;currentStep=2;\n renderWork(rec);\n setCurrentStep(2);'),'company pick moves to Choose models');
 assert.ok(app.includes('updateLiveTarget();setCurrentStep(3);\n};'),'applying models moves to Check assumptions');
 assert.ok(app.includes('setCurrentStep(3);\n};'),'editing an assumption marks Check assumptions current');
 assert.ok(app.includes('setCurrentStep(4);\n el(\'report\').scrollIntoView'),'generating moves to Generate report');
 assert.ok(app.includes("window.addEventListener('scroll'"),'scroll position also updates the current step');
 assert.ok(app.includes("const done=n===1?!!company:n===2?applied"),'done state tracks company and applied models');
});

test('progress styling distinguishes current, done and locked, and fits phone',()=>{
 for(const rule of['.progress ol{display:grid;grid-template-columns:repeat(4',
  '.progress button.is-current{background:var(--navy)',
  '.progress button.is-done .progress-num',
  '.progress button.is-locked{',
  '.progress button:disabled{cursor:not-allowed}'])
  assert.ok(css.includes(rule),rule);
 assert.ok(css.includes('.progress ol{grid-template-columns:1fr 1fr}'),'two by two on phone, labels stay readable');
 assert.ok(css.includes('.progress{display:none!important}')||css.includes('.progress,.no-print'),'progress hidden in print');
});
