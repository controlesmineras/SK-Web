'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {createRemoteSession,cleanConfig,snapshotForDisk,csvCell,inventoryCsv,importTemplateCsv,readBounded,atomicWrite,historyFilters,isTrustedCaller,approvedAdminConfig}=require('../main.cjs');
const {WAREHOUSE_IDS}=require('../lib/data.cjs');
const endpoint='https://script.google.com/macros/s/test-deployment/exec';
const markers={environment:'test',labId:'SK-lab-test'};
function snapshot(){return {ok:true,protocol:'inventory-overview-v1',sampledAt:'2026-12-13T20:00:00Z',...markers,
  warehouses:WAREHOUSE_IDS.map(id=>({id,label:id,enabled:true})),
  catalog:[{id:'item-1',name:'Llave',unit:'Unidad',isFixedAsset:false,isYtSpare:false,fractionable:false,spareEquipment:''}],
  balances:WAREHOUSE_IDS.map((warehouseId,index)=>({itemId:'item-1',warehouseId,quantity:index===0?3:0,stockRevision:'r-'+warehouseId,integerOnly:true})),loans:[],transfers:[],warnings:[]};}
const credentials=()=>({apiUrl:endpoint,username:'tester',password:'only-in-memory'});
const login=()=>({ok:true,...markers,token:'secret-session-token',expiresAt:Date.now()+3600000,user:{role:'admin'}});
function transport(overrides={}){
  const calls=[];
  return {calls,probeTestEndpoint:async url=>{calls.push(['probe',url]);return {ok:true,...markers};},request:async(url,action,payload)=>{calls.push([action,{...payload}]);return action==='adminLogin'?login():snapshot();},...overrides};
}
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}

test('test marker is checked before sending any credentials',async()=>{
  const service=transport({probeTestEndpoint:async()=>({ok:true,environment:'production'})}),session=createRemoteSession({transport:service});
  const input=credentials();await assert.rejects(session.connect(input),/pruebas/);
  assert.equal(service.calls.length,0);assert.equal(session.connected(),false);assert.equal(input.password,'');
});

test('login, overview and repeated refresh stay in the probed laboratory',async()=>{
  const service=transport(),session=createRemoteSession({transport:service}),input=credentials();
  const result=await session.connect(input);
  assert.equal(result.environment,'test');assert.equal(result.labId,markers.labId);assert.equal(session.connected(),true);assert.equal(input.password,'');
  assert.deepEqual(service.calls.map(row=>row[0]),['probe','adminLogin','adminInventoryOverviewV1']);
  assert.deepEqual(service.calls[1][1],{username:'tester',password:'only-in-memory'});
  await session.refresh();await session.refresh();
  assert.deepEqual(service.calls.slice(3).map(row=>row[0]),['probe','adminInventoryOverviewV1','probe','adminInventoryOverviewV1']);
});

test('mismatched lab in login stops before overview; mismatch in overview never connects',async()=>{
  for(const badAction of ['adminLogin','adminInventoryOverviewV1']){
    const calls=[],service=transport({request:async(_url,action)=>{calls.push(action);const value=action==='adminLogin'?login():snapshot();if(action===badAction)value.labId='different-lab';return value;}});
    const session=createRemoteSession({transport:service});await assert.rejects(session.connect(credentials()),/laboratorio/);
    assert.equal(session.connected(),false);assert.equal(calls.length,badAction==='adminLogin'?1:2);
  }
});

test('disconnect during the preflight cannot send credentials or reopen a session',async()=>{
  const gate=deferred(),service=transport({probeTestEndpoint:()=>gate.promise}),session=createRemoteSession({transport:service});
  const pending=session.connect(credentials());session.disconnect();gate.resolve({ok:true,...markers});
  await assert.rejects(pending,/cerró/);assert.equal(service.calls.length,0);assert.equal(session.connected(),false);
});

test('disconnect during overview discards the pending snapshot',async()=>{
  const gate=deferred(),atOverview=deferred(),service=transport({request:async(_url,action)=>{
    if(action==='adminLogin')return login();atOverview.resolve();return gate.promise;
  }}),session=createRemoteSession({transport:service});
  const pending=session.connect(credentials());await atOverview.promise;session.disconnect();gate.resolve(snapshot());
  await assert.rejects(pending,/cerró/);assert.equal(session.connected(),false);
});

test('redeploying the same URL is probed on refresh before any token is sent',async()=>{
  let changed=false;
  const service=transport({probeTestEndpoint:async()=>({ok:true,...markers,...(changed?{environment:'production'}:{})})});
  const session=createRemoteSession({transport:service});await session.connect(credentials());
  const count=service.calls.length;changed=true;await assert.rejects(session.refresh(),/pruebas/);
  assert.equal(service.calls.length,count);assert.equal(session.connected(),false);
});

test('expired sessions never send refresh requests',async()=>{
  let time=Date.now();const service=transport(),session=createRemoteSession({transport:service,now:()=>time});
  await session.connect(credentials());const count=service.calls.length;time+=7200000;
  await assert.rejects(session.refresh(),/Conecta/);assert.equal(service.calls.length,count);assert.equal(session.connected(),false);
});

test('configuration and snapshots keep no extra credentials and allow local copies without lab marker',()=>{
  assert.deepEqual(cleanConfig({apiUrl:endpoint,username:'tester',password:'never',token:'never',adminUrl:'https://example.com'}),{apiUrl:endpoint});
  assert.deepEqual(cleanConfig({apiUrl:'https://example.com'}),{apiUrl:''});assert.deepEqual(cleanConfig(null),{apiUrl:''});
  const value=snapshot();value.token='never';value.password='never';value.user={password:'never'};
  value.catalog[0].credential='never';const clean=snapshotForDisk(value);
  assert.equal(JSON.stringify(clean).includes('never'),false);assert.equal(clean.labId,markers.labId);
  delete value.environment;delete value.labId;assert.equal(snapshotForDisk(value).environment,undefined);
});

test('inventory exports preserve unknown quantities and escape spreadsheet formulas',()=>{
  const value=snapshot();value.balances[1].quantity=null;value.catalog[0].name='=HYPERLINK("bad")';
  const csv=inventoryCsv(value);assert.ok(csv.startsWith('\uFEFF'));assert.match(csv,/'=HYPERLINK/);
  assert.match(csv,/"3";"";"0";"0";"0";""\r\n$/);
  for(const text of ['=1+1',' +SUM(1)','-command','@formula','\ttext'])assert.ok(csvCell(text).startsWith('"\''));
  assert.equal(csvCell(-2),'"-2"');assert.equal(csvCell('A "quote"'),'"A ""quote"""');
});

test('templates omit fixed assets, unavailable or unversioned balances and never prefill count',()=>{
  const value=snapshot();value.balances[1].quantity=null;value.balances[2].stockRevision=null;value.warehouses[3].available=false;
  value.catalog.push({...value.catalog[0],id:'asset',isFixedAsset:true});value.balances.push({...value.balances[0],itemId:'asset'});
  const lines=importTemplateCsv(value).trim().split('\r\n');assert.equal(lines.length,3);
  assert.equal(lines[0],'"itemId";"bodega";"cantidadFisica";"nombre"');
  assert.ok(lines.slice(1).every(line=>/"item-1";"(?:plaza|selectivos)";"";"Llave"/.test(line)));
});

test('bounded reads and atomic writes keep existing files intact on invalid input',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'sk-desktop-test-'));
  try{
    const file=path.join(directory,'copy.json');atomicWrite(file,'original');assert.equal(readBounded(file,8),'original');
    assert.throws(()=>readBounded(file,4),/límite/);assert.equal(fs.readFileSync(file,'utf8'),'original');
    atomicWrite(file,'updated');assert.equal(fs.readFileSync(file,'utf8'),'updated');assert.deepEqual(fs.readdirSync(directory),['copy.json']);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});

test('IPC is restricted to the exact local main frame',()=>{
  const rendererUrl=pathToFileURL('/safe/renderer/index.html').href,frame={url:rendererUrl+'#main'},contents={mainFrame:frame},window={webContents:contents,isDestroyed:()=>false};
  assert.equal(isTrustedCaller({sender:contents,senderFrame:frame},window,rendererUrl),true);
  assert.equal(isTrustedCaller({sender:contents,senderFrame:{url:rendererUrl}},window,rendererUrl),false);
  assert.equal(isTrustedCaller({sender:{},senderFrame:frame},window,rendererUrl),false);
  frame.url='https://example.com';assert.equal(isTrustedCaller({sender:contents,senderFrame:frame},window,rendererUrl),false);
});

test('admin links require bundled test metadata and explicit test GitHub Pages path',()=>{
  const config={...markers,adminUrl:'https://sk-example.github.io/sk-web-pruebas/'};
  assert.equal(approvedAdminConfig(config).adminUrl,config.adminUrl);
  for(const adminUrl of ['https://sk-example.github.io/sk-web/','https://sk-example.github.io.evil.test/pruebas/','https://example.com/pruebas/','javascript:alert(1)'])
    assert.equal(approvedAdminConfig({...config,adminUrl}),null);
  assert.equal(approvedAdminConfig({labId:markers.labId,adminUrl:config.adminUrl}),null);
});

test('history maps renderer date filters without passing arbitrary query fields',()=>{
  assert.deepEqual(historyFilters({search:'taladro',dateFrom:'2026-12-01',dateTo:'2026-12-13',page:2,pageSize:50}),{search:'taladro',from:'2026-12-01',to:'2026-12-13',page:2,pageSize:50});
  assert.throws(()=>historyFilters({sql:'DELETE FROM registros'}),/filtros/);
});
