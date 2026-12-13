'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {endpoint,probeTestEndpoint,request}=require('../lib/api.cjs');
const url='https://script.google.com/macros/s/test-deployment/exec';
const health={ok:true,environment:'test',labId:'SK-lab-test'};
const json=value=>new Response(JSON.stringify(value),{status:200,headers:{'content-type':'application/json'}});

test('probe is GET without credentials and rejects an unmarked service',async()=>{
  let called=0;
  await probeTestEndpoint(url,async(destination,options)=>{
    called++;assert.equal(destination,url);assert.equal(options.method,'GET');assert.equal(options.credentials,'omit');assert.equal(options.body,undefined);return json(health);
  });assert.equal(called,1);
  await assert.rejects(probeTestEndpoint(url,async()=>json({ok:true,service:'SK Web'})),/pruebas/);
});

test('only the two read session actions may be posted with exact payload fields',async()=>{
  let called=0;const fetcher=async()=>{called++;return json(health);};
  await assert.rejects(request(url,'adminInventoryImportV1',{},fetcher),/solo permite consultar/);
  await assert.rejects(request(url,'adminLogin',{username:'a',password:'b',action:'write'},fetcher),/no permitidos/);
  assert.equal(called,0);
  await request(url,'adminInventoryOverviewV1',{token:'memory'},fetcher);assert.equal(called,1);
});

test('redirects drop POST credentials and never leave approved Google hosts',async()=>{
  const calls=[];
  await request(url,'adminLogin',{username:'tester',password:'private'},async(destination,options)=>{
    calls.push([destination,options]);return calls.length===1?new Response(null,{status:302,headers:{location:'https://script.googleusercontent.com/macros/echo?id=temporary'}}):json(health);
  });
  assert.equal(calls[0][1].method,'POST');assert.match(calls[0][1].body,/private/);
  assert.equal(calls[1][1].method,'GET');assert.equal(calls[1][1].body,undefined);
  let count=0;await assert.rejects(probeTestEndpoint(url,async()=>{count++;return new Response(null,{status:302,headers:{location:'https://evil.example/steal'}});}),/no permitida/);
  assert.equal(count,1);
  await assert.rejects(request(url,'adminLogin',{username:'tester',password:'private'},async()=>new Response(null,{status:307,headers:{location:'https://script.googleusercontent.com/redirect'}})),/reenviar/);
});

test('invalid endpoints are rejected before fetching and oversized health is bounded',async()=>{
  for(const candidate of ['http://script.google.com/macros/s/test/exec',url+'?action=adminLogin','https://script.google.com.evil.example/macros/s/test/exec','https://user:pass@script.google.com/macros/s/test/exec'])assert.throws(()=>endpoint(candidate));
  await assert.rejects(probeTestEndpoint(url,async()=>new Response('x'.repeat(1024*1024+1),{status:200})),/demasiado grande/);
});
