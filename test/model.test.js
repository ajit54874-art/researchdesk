import test from 'node:test';import assert from 'node:assert';
import{recommend,deriveAssumptions,valueCompany}from'../public/model.js';
test('bank recommendation',()=>{assert.ok(recommend('National Commercial Banks').ids.includes('residual'));});
test('deterministic valuation',()=>{
 const c={revenue:[100,110,121],ebit:[20,22,24],netIncome:[14,15,17],da:[3,3,3],capex:[4,4,4],shares:10,price:30,netDebt:20,equity:80,eps:[1.4,1.5,1.7],roe:.2};
 const a={};for(const k in deriveAssumptions(c))a[k]=deriveAssumptions(c)[k].value;
 const sel=[{id:'dcf-fcff',weight:60},{id:'pe',weight:40}];
 assert.equal(valueCompany(c,a,sel,1).target,valueCompany(c,a,sel,1).target);
 assert.ok(valueCompany(c,a,sel,5).target>valueCompany(c,a,sel,1).target);
});
test('fcfe only respected',()=>{
 const c={revenue:[100,110],ebit:[20,22],netIncome:[14,15],da:[3,3],capex:[4,4],shares:10,price:30,netDebt:20,equity:80,eps:[1.4,1.5]};
 const a={};for(const k in deriveAssumptions(c))a[k]=deriveAssumptions(c)[k].value;
 const v=valueCompany(c,a,[{id:'dcf-fcfe',weight:100}],1);
 assert.deepEqual(v.used,['dcf-fcfe']);
});
test('amazon like fixture plausible and horizon works',()=>{
 const c={revenue:[469822,514000,575000,638000,716924],ebit:[24879,12248,36852,68593,80300],netIncome:[33364,-2722,30425,59248,77000],da:[34000,42000,48000,54000,60000],capex:[61000,63000,48000,83000,110000],shares:10600,price:264.38,netDebt:-20000,equity:280000,eps:[3.2,-0.27,2.9,5.53,7.17],roe:.27};
 const a={};for(const k in deriveAssumptions(c))a[k]=deriveAssumptions(c)[k].value;
 assert.ok(a.peMultiple>25);assert.ok(a.ebitMargin>0.08);
 const sel=[{id:'dcf-fcff',weight:34},{id:'ev-ebitda',weight:33},{id:'pe',weight:33}];
 const v1=valueCompany(c,a,sel,1),v5=valueCompany(c,a,sel,5);
 assert.ok(v1.target>150&&v1.target<300);assert.ok(v5.target>v1.target);assert.equal(v1.sanity,false);
});
