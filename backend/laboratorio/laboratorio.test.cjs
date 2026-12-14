const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const source=fs.readFileSync(path.join(__dirname,'Laboratorio.gs'),'utf8');

function sandbox(){
  let nextId=1;
  const files=new Map(),folders=new Map(),values={},calls=[],logs=[];
  const keys=['central','production','desmin','obras','selectivos'];
  const ids=Object.fromEntries(keys.map(key=>[key,'original_file_'+key]));
  Object.assign(values,{SK_LAB_SOURCE_SCRIPT_ID:'original_script',SK_LAB_SOURCE_IDS:JSON.stringify(ids),
    SK_LAB_PRODUCTION_SETTINGS:JSON.stringify({enabled:true,allowSpareDelivery:false,transferStartAt:'2026-01-01T00:00:00Z'})});
  function blob(input,name=''){
    const bytes=Buffer.isBuffer(input)?Buffer.from(input):Array.isArray(input)?Buffer.from(input):Buffer.from(String(input));
    return {getBytes:()=>Array.from(bytes),getDataAsString:()=>bytes.toString(),getName:()=>name,
      setName:value=>blob(bytes,value),copyBlob:()=>blob(bytes,name)};
  }
  function iterator(rows){let i=0;return {hasNext:()=>i<rows.length,next:()=>rows[i++]};}
  function file(id,name,content,parentId){
    let body=Buffer.isBuffer(content)?content:Buffer.from(content),updatedAt=Date.parse('2026-12-13T00:00:00Z');
    const out={getId:()=>id,getName:()=>name,getUrl:()=>`https://drive.google.com/file/d/${id}/view`,getBlob:()=>blob(body,name),getLastUpdated:()=>new Date(updatedAt),touch:()=>{updatedAt+=1000;},
      getParents:()=>iterator(parentId?[folders.get(parentId)]:[]),isTrashed:()=>false,
      setContent:value=>{calls.push(['write',id]);body=Buffer.from(value);updatedAt+=1000;return out;},setTrashed:()=>{calls.push(['trash',id]);}};
    files.set(id,out);return out;
  }
  function folder(name,parentId){
    const id='folder_'+nextId++;
    const out={getId:()=>id,getName:()=>name,getUrl:()=>`https://drive.google.com/drive/folders/${id}`,getParents:()=>iterator(parentId?[folders.get(parentId)]:[]),
      isTrashed:()=>false,getSharingAccess:()=> 'PRIVATE',getEditors:()=>[],getViewers:()=>[],
      createFolder:name=>folder(name,id),
      getFilesByName:name=>iterator([...files.values()].filter(file=>{const parents=file.getParents();return file.getName()===name&&parents.hasNext()&&parents.next()?.getId()===id;})),
      createFile:(input,body)=>typeof input==='string'?file('copy_'+nextId++,input,body,id):file('copy_'+nextId++,input.getName(),Buffer.from(input.getBytes()),id)};
    folders.set(id,out);return out;
  }
  for(const key of keys)file(ids[key],`sk-web-${key}.json`,JSON.stringify(key==='central'?{inventoryCriteria:[],inventoryStock:[],assets:[],personal:[]}:{consumptions:[],incomes:[],warehouseMovements:[]}));
  const props={getProperty:key=>values[key]??null,getProperties:()=>({...values}),setProperty:(key,value)=>{values[key]=value;},setProperties:input=>Object.assign(values,input),deleteProperty:key=>delete values[key]};
  const context=vm.createContext({console:{log:value=>logs.push(value)},PropertiesService:{getScriptProperties:()=>props},ScriptApp:{getScriptId:()=> 'test_script'},
    SK_LAB_BUILD_:{sourceCommit:'a'.repeat(40),sourceDirty:false,sourceSha256:'b'.repeat(64)},
    historyRowVersion_:row=>crypto.createHash('sha256').update(JSON.stringify(row)).digest('base64url'),
    LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
    DriveApp:{Access:{PRIVATE:'PRIVATE'},getFileById:id=>{calls.push(['read',id]);if(!files.has(id))throw Error('missing');return files.get(id);},
      getFolderById:id=>folders.get(id),createFolder:name=>folder(name),getFilesByName:()=>{throw Error('GLOBAL SEARCH FORBIDDEN');}},
    MimeType:{PLAIN_TEXT:'text/plain'},Utilities:{DigestAlgorithm:{SHA_256:'sha256'},computeDigest:(_,bytes)=>Array.from(crypto.createHash('sha256').update(Buffer.from(bytes)).digest()),
      base64EncodeWebSafe:bytes=>Buffer.from(bytes).toString('base64url'),getUuid:()=>crypto.randomUUID(),formatDate:()=> '2026-12-13_170000',newBlob:(bytes,type,name)=>blob(bytes,name)}
  });
  vm.runInContext(source,context);
  return {context,values,files,folders,calls,ids,file,logs};
}

function declareMissing(s,keys){
  const ids=JSON.parse(s.values.SK_LAB_SOURCE_IDS),searches=[];
  for(const key of keys){delete ids[key];s.files.delete(s.ids[key]);}
  s.values.SK_LAB_SOURCE_IDS=JSON.stringify(ids);s.values.SK_LAB_MISSING_SOURCES=JSON.stringify(keys);
  s.context.DriveApp.getFilesByName=name=>{
    assert.ok(keys.some(key=>name===`sk-web-${key}.json`),'Solo puede buscarse el nombre exacto de una fuente declarada ausente.');
    searches.push(name);const rows=[...s.files.values()].filter(file=>file.getName()===name);let index=0;
    return {hasNext:()=>index<rows.length,next:()=>rows[index++]};
  };
  return searches;
}

test('sin configuración bloquea antes de cualquier acceso a Drive',()=>{
  const s=sandbox();assert.throws(()=>s.context.skLabDrive_(),/no está preparado/);assert.deepEqual(s.calls,[]);
  assert.equal(s.context.skLabResponse_({ok:true}).labId,'');
});
test('el proyecto original y un proyecto con credenciales previas no se preparan',()=>{
  const a=sandbox();a.values.SK_LAB_SOURCE_SCRIPT_ID='test_script';assert.throws(()=>a.context.prepararLaboratorioInventario(),/otro proyecto/);
  const b=sandbox();b.values.SK_AUTH_SECRET='existing';assert.throws(()=>b.context.prepararLaboratorioInventario(),/proyecto nuevo/);
  assert.equal(a.folders.size,0);assert.equal(b.folders.size,0);
});
test('la preparación conserva contenido e IDs internos y el backend solo cambia la copia de trabajo',()=>{
  const s=sandbox();const before=Object.fromEntries([...s.files].map(([id,file])=>[id,file.getBlob().getDataAsString()]));
  const result=s.context.prepararLaboratorioInventario();assert.equal(result.environment,'test');assert.ok(result.labId);
  assert.equal(JSON.parse(s.logs[0]).labId,result.labId);
  for(const secret of ['SK_AUTH_SECRET','SK_AUTH_SALT','SK_SYNC_KEY'])assert.ok(!s.logs.join('').includes(s.values[secret]));
  const config=JSON.parse(s.values.SK_LAB_CONFIG),adapter=s.context.skLabDrive_();
  for(const [key,entry] of Object.entries(config.sources)){
    assert.equal(s.files.get(entry.baselineId).getBlob().getDataAsString(),before[s.ids[key]]);
    assert.equal(s.files.get(entry.workingId).getBlob().getDataAsString(),before[s.ids[key]]);
    assert.throws(()=>adapter.getFileById(entry.sourceId),/original/);
    assert.throws(()=>adapter.getFileById(entry.baselineId),/referencia/);
  }
  const iterator=adapter.getFilesByName('sk-web-central.json');assert.equal(iterator.hasNext(),true);
  const copy=iterator.next();assert.equal(copy.getId(),config.sources.central.workingId);assert.equal(iterator.hasNext(),false);
  copy.setContent('{"changed":true}');
  for(const [id,body] of Object.entries(before))assert.equal(s.files.get(id).getBlob().getDataAsString(),body);
  assert.equal(s.context.comprobarReferenciasLaboratorio().ok,true);
  assert.equal(s.context.comprobarReferenciasLaboratorio().sources.find(row=>row.key==='central').workingMatches,false);
  assert.equal(s.context.skLabResponse_({ok:true}).labId,result.labId);
});
test('no crea una base alternativa, no busca originales y conserva versiones del histórico',()=>{
  const s=sandbox();s.context.prepararLaboratorioInventario();const adapter=s.context.skLabDrive_();
  assert.throws(()=>adapter.createFile('sk-web-central.json','{}'),/reemplazo/);
  assert.throws(()=>adapter.getFilesByName('otro.json'),/no autorizado/);
  assert.equal(adapter.getFoldersByName('SK - Histórico de inventario SQLite').hasNext(),false);
  assert.throws(()=>adapter.getFolderById('outside'),/no pertenece/);
  const file=adapter.getFilesByName('sk-web-central.json').next();assert.throws(()=>file.setTrashed(true),/conserva/);
});
test('IDs repetidos o una copia eliminada no permiten fallback',()=>{
  const a=sandbox();const ids=JSON.parse(a.values.SK_LAB_SOURCE_IDS);ids.production=ids.central;a.values.SK_LAB_SOURCE_IDS=JSON.stringify(ids);
  assert.throws(()=>a.context.prepararLaboratorioInventario(),/distintos/);
  const b=sandbox();b.context.prepararLaboratorioInventario();const config=JSON.parse(b.values.SK_LAB_CONFIG);
  b.files.delete(config.sources.central.workingId);assert.throws(()=>b.context.skLabDrive_().getFilesByName('sk-web-central.json'),/missing/);
});
test('copia únicamente fuentes existentes y conserva la ausencia explícita sin crear bases vacías',()=>{
  const s=sandbox(),missing=['desmin','obras','selectivos'],searches=declareMissing(s,missing);
  const originals=Object.fromEntries([...s.files].map(([id,file])=>[id,file.getBlob().getDataAsString()]));
  const result=s.context.prepararLaboratorioInventario(),config=JSON.parse(s.values.SK_LAB_CONFIG);
  assert.deepEqual(Array.from(result.sources),['central','production']);assert.deepEqual(Array.from(result.missingSources),missing);
  assert.deepEqual(searches,missing.concat(missing).map(key=>`sk-web-${key}.json`));
  assert.deepEqual(Object.keys(config.sources),['central','production',...missing]);
  for(const key of missing){
    const entry=config.sources[key];assert.equal(entry.available,false);assert.equal(entry.status,'missing');
    assert.equal(entry.expectedName,`sk-web-${key}.json`);assert.equal(entry.absence.method,'exact-drive-name');
    assert.equal(entry.absence.before.count,0);assert.equal(entry.absence.after.count,0);
    assert.ok(Date.parse(entry.absence.before.checkedAt)<=Date.parse(entry.absence.after.checkedAt));
    for(const field of ['sourceId','workingId','baselineId','sha256'])assert.equal(Object.hasOwn(entry,field),false);
    assert.equal([...s.files.values()].some(file=>file.getName()===entry.expectedName),false);
    assert.equal(config.histories[key],undefined);
  }
  const manifest=JSON.parse(s.files.get(s.values.SK_LAB_MANIFEST_FILE_ID).getBlob().getDataAsString());assert.deepEqual(manifest,config);
  s.context.DriveApp.getFilesByName=()=>{throw Error('NO GLOBAL LOOKUP AFTER CAPTURE');};
  const adapter=s.context.skLabDrive_(),beforeCount=s.files.size;
  for(const key of missing){
    assert.throws(()=>adapter.getFilesByName(`sk-web-${key}.json`),/declarada ausente/);
    assert.throws(()=>adapter.createFile(`sk-web-${key}.json`,'{}'),/reemplazo/);
    assert.throws(()=>adapter.getFolderById(config.archiveFolderId).createFile(s.context.Utilities.newBlob('','application/vnd.sqlite3',`sk-history-${key}-new.sqlite`)),/declarada ausente/);
  }
  assert.equal(s.files.size,beforeCount);
  const audit=s.context.comprobarReferenciasLaboratorio();assert.equal(audit.ok,true);
  for(const row of audit.sources.filter(row=>row.available===false)){
    assert.equal(row.referenceMatches,null);assert.equal(row.workingMatches,null);assert.equal(row.absence.after.count,0);
  }
  for(const [id,body] of Object.entries(originals))assert.equal(s.files.get(id).getBlob().getDataAsString(),body);
  assert.equal(s.calls.some(([action])=>action==='write'),false);
});
test('no omite fuentes sin declaración, no permite central ausente ni declaraciones contradictorias',()=>{
  for(const corrupt of [
    s=>{const ids=JSON.parse(s.values.SK_LAB_SOURCE_IDS);delete ids.desmin;s.values.SK_LAB_SOURCE_IDS=JSON.stringify(ids);},
    s=>{s.values.SK_LAB_MISSING_SOURCES='["central"]';},
    s=>{s.values.SK_LAB_MISSING_SOURCES='["desmin","desmin"]';},
    s=>{s.values.SK_LAB_MISSING_SOURCES='["otra"]';},
    s=>{s.values.SK_LAB_MISSING_SOURCES='["desmin"]';},
    s=>{declareMissing(s,['desmin']);s.values.SK_LAB_HISTORY_IDS='{"desmin":{"id":"history-absent","sha256":"hash"}}';}
  ]){
    const s=sandbox();corrupt(s);assert.throws(()=>s.context.prepararLaboratorioInventario(),/ausente|ausentes|obligatoria|opcionales|existentes/);
    assert.equal(s.folders.size,0);assert.equal(s.values.SK_LAB_CONFIG,undefined);assert.deepEqual(s.calls,[]);
  }
});
test('una ausencia falsa o un archivo aparecido durante la copia bloquea la activación',()=>{
  for(const appearOnSearch of [1,2]){
    const s=sandbox();declareMissing(s,['desmin']);let count=0;
    const search=s.context.DriveApp.getFilesByName;
    s.context.DriveApp.getFilesByName=name=>{
      if(++count===appearOnSearch)s.file('newly_found_desmin','sk-web-desmin.json','{"consumptions":[]}');
      return search(name);
    };
    assert.throws(()=>s.context.prepararLaboratorioInventario(),/declarada ausente, pero existe/);
    assert.equal(s.values.SK_LAB_CONFIG,undefined);assert.equal(s.values.SK_AUTH_SECRET,undefined);
    assert.equal(s.values.SK_LAB_MANIFEST_FILE_ID,undefined);assert.equal(s.calls.some(([action])=>action==='write'),false);
    if(appearOnSearch===1)assert.equal(s.folders.size,0);
    assert.equal([...s.files.values()].filter(file=>file.getName()==='sk-web-desmin.json').length,1);
  }
});
test('el overview real mantiene saldos nulos de fuentes ausentes y la sincronización de esas bodegas se rechaza',()=>{
  const s=sandbox(),missing=['desmin','obras','selectivos'];declareMissing(s,missing);
  const central=JSON.parse(s.files.get(s.ids.central).getBlob().getDataAsString());
  central.inventoryCriteria=[{id:'tool',name:'Llave',unit:'Unidad'}];central.inventoryStock=[{id:'stock-tool',itemId:'tool',quantity:6}];
  central.personal=[{id:'test-person',nombre:'Persona de pruebas'}];
  s.files.get(s.ids.central).setContent(JSON.stringify(central));s.calls.length=0;
  s.context.prepararLaboratorioInventario();const config=JSON.parse(s.values.SK_LAB_CONFIG);
  s.context.DriveApp.getFilesByName=()=>{throw Error('NO GLOBAL LOOKUP AFTER CAPTURE');};
  const code=fs.readFileSync(path.join(__dirname,'../apps-script/Code.gs'),'utf8').replace(/\bDriveApp\b/g,'skLabDrive_()');
  vm.runInContext(code,s.context);s.calls.length=0;
  const snapshot=s.context.inventoryOverviewSnapshot_();assert.equal(snapshot.ok,true);
  assert.equal(snapshot.balances.find(row=>row.itemId==='tool'&&row.warehouseId==='plaza').quantity,6);
  for(const key of missing){
    assert.equal(snapshot.warehouses.find(row=>row.id===key).available,false);
    assert.equal(snapshot.balances.find(row=>row.itemId==='tool'&&row.warehouseId===key).quantity,null);
  }
  assert.equal(snapshot.warehouses.find(row=>row.id==='production').available,true);
  s.context.findFile_=()=>config.sources.central.workingId;
  s.context.readFile_=id=>JSON.parse(s.context.skLabFile_(id).getBlob().getDataAsString());
  s.context.verifyProductionToken_=()=>({personId:'test-person'});s.context.productionCan_=()=>true;
  for(const key of missing){
    const target={id:key,file:`sk-web-${key}.json`,label:key};
    assert.throws(()=>s.context.productionWarehouseSync_({token:'test',pending:[]},target),/declarada ausente/);
    assert.throws(()=>s.context.productionSaveData_(null,{consumptions:[],incomes:[]},target),/reemplazo/);
  }
  assert.equal(s.calls.some(([action])=>action==='write'),false);
  assert.equal(s.calls.some(([action,id])=>action==='read'&&Object.values(s.ids).includes(id)),false);
});
test('la confirmación explícita inicializa cero registrado sin alterar ninguna referencia ni inventar movimientos',()=>{
  const s=sandbox(),keys=['desmin','obras','selectivos'];declareMissing(s,keys);s.context.prepararLaboratorioInventario();
  const baseline=JSON.parse(s.values.SK_LAB_CONFIG),manifestId=s.values.SK_LAB_MANIFEST_FILE_ID,manifestHash=s.values.SK_LAB_MANIFEST_SHA256;
  const before=Object.fromEntries([...s.files].map(([id,file])=>[id,file.getBlob().getDataAsString()])),configRaw=s.values.SK_LAB_CONFIG;
  s.values.SK_LAB_INITIAL_ZERO_SOURCES=JSON.stringify(keys);s.calls.length=0;
  const result=s.context.inicializarBodegasLaboratorio(),config=s.context.skLabConfig_();
  assert.equal(result.ok,true);assert.equal(result.physicalCountPending,true);assert.equal(result.registeredOpeningQuantity,0);
  assert.equal(s.values.SK_LAB_CONFIG,configRaw);assert.equal(s.values.SK_LAB_MANIFEST_FILE_ID,manifestId);assert.equal(s.values.SK_LAB_MANIFEST_SHA256,manifestHash);
  assert.deepEqual(JSON.parse(JSON.stringify(config.sources)),baseline.sources);
  assert.equal(s.files.size,Object.keys(before).length+4);assert.equal(s.calls.some(([action])=>action==='write'),false);
  for(const [id,body] of Object.entries(before))assert.equal(s.files.get(id).getBlob().getDataAsString(),body);
  for(const key of keys){
    assert.equal(config.sources[key].status,'missing');assert.equal(config.sources[key].available,false);
    const entry=config.initializations.sources[key],data=JSON.parse(s.context.skLabDrive_().getFilesByName(`sk-web-${key}.json`).next().getBlob().getDataAsString());
    assert.equal(data.schema,3);assert.equal(data.warehouseRevision,0);
    for(const series of ['consumptions','incomes','warehouseMovements','inventoryCounts','warehouseInventories'])assert.deepEqual(data[series],[]);
    assert.equal(config.initializations.confirmation.physicalCountPending,true);assert.ok(entry.workingId);
    for(const field of ['sourceId','baselineId'])assert.equal(entry[field],undefined);
    assert.throws(()=>s.context.skLabDrive_().getFileById(result.manifest.fileId),/no pertenece/);
  }
  const audit=s.context.comprobarReferenciasLaboratorio();assert.equal(audit.ok,true);
  assert.equal(audit.sources.filter(row=>row.status==='initialized-zero'&&row.referenceMatches===null&&row.initializationReferenceMatches&&row.workingMatches).length,3);
});
test('la inicialización exige claves ausentes explícitas y nunca reemplaza datos existentes o de una ejecución parcial',()=>{
  for(const request of [null,[],['central'],['production'],['desmin','desmin'],['desmin','unknown']]){
    const s=sandbox();declareMissing(s,['desmin']);s.context.prepararLaboratorioInventario();const count=s.files.size;
    if(request!==null)s.values.SK_LAB_INITIAL_ZERO_SOURCES=JSON.stringify(request);
    assert.throws(()=>s.context.inicializarBodegasLaboratorio(),/solo las bodegas ausentes/);
    assert.equal(s.files.size,count);assert.equal(s.values.SK_LAB_ZERO_INITIALIZATION,undefined);
  }
  const existing=sandbox();existing.context.prepararLaboratorioInventario();existing.values.SK_LAB_INITIAL_ZERO_SOURCES='["desmin"]';
  assert.throws(()=>existing.context.inicializarBodegasLaboratorio(),/solo las bodegas ausentes/);
  const partial=sandbox();declareMissing(partial,['desmin']);partial.context.prepararLaboratorioInventario();
  const config=JSON.parse(partial.values.SK_LAB_CONFIG),file=partial.file('partial-work','sk-web-desmin.json','{"keep":true}',config.workingFolderId);
  partial.values.SK_LAB_INITIAL_ZERO_SOURCES='["desmin"]';const count=partial.files.size;
  assert.throws(()=>partial.context.inicializarBodegasLaboratorio(),/ejecución parcial/);assert.equal(partial.files.size,count);
  assert.equal(file.getBlob().getDataAsString(),'{"keep":true}');assert.equal(partial.values.SK_LAB_ZERO_INITIALIZATION,undefined);
});
test('repetir la inicialización conserva cambios de prueba y un archivo perdido no se sustituye por cero',()=>{
  const s=sandbox();declareMissing(s,['desmin']);s.context.prepararLaboratorioInventario();s.values.SK_LAB_INITIAL_ZERO_SOURCES='["desmin"]';
  s.context.inicializarBodegasLaboratorio();const config=s.context.skLabConfig_(),id=config.initializations.sources.desmin.workingId;
  const work=s.context.skLabDrive_().getFileById(id),data=JSON.parse(work.getBlob().getDataAsString());
  data.warehouseMovements.push({id:'test-income',kind:'income',delta:2,quantity:2,itemId:'tool'});data.warehouseRevision=1;work.setContent(JSON.stringify(data));
  const count=s.files.size,pointer=s.values.SK_LAB_ZERO_INITIALIZATION,repeat=s.context.inicializarBodegasLaboratorio();
  assert.equal(repeat.alreadyInitialized,true);assert.equal(s.files.size,count);assert.equal(s.values.SK_LAB_ZERO_INITIALIZATION,pointer);
  assert.deepEqual(JSON.parse(s.files.get(id).getBlob().getDataAsString()),data);
  const audit=s.context.comprobarReferenciasLaboratorio();assert.equal(audit.ok,true);assert.equal(audit.sources.find(row=>row.key==='desmin').workingMatches,false);
  s.files.delete(id);assert.throws(()=>s.context.skLabDrive_().getFilesByName('sk-web-desmin.json'),/missing/);
  assert.throws(()=>s.context.inicializarBodegasLaboratorio(),/missing/);assert.equal(s.files.size,count-1);
});
test('alterar o perder la constancia adicional bloquea también escrituras previamente abiertas',()=>{
  for(const corrupt of [
    s=>delete s.values.SK_LAB_ZERO_INITIALIZATION,
    (s,pointer)=>s.files.delete(pointer.fileId),
    (s,pointer)=>s.files.get(pointer.fileId).setContent('{}'),
    (s,pointer)=>{pointer.sha256='changed';s.values.SK_LAB_ZERO_INITIALIZATION=JSON.stringify(pointer);},
    (s,pointer)=>{const value=JSON.parse(s.files.get(pointer.fileId).getBlob().getDataAsString());value.sources.desmin.workingId=JSON.parse(s.values.SK_LAB_CONFIG).sources.central.sourceId;
      const body=JSON.stringify(value);s.files.get(pointer.fileId).setContent(body);pointer.sha256=crypto.createHash('sha256').update(body).digest('base64url');s.values.SK_LAB_ZERO_INITIALIZATION=JSON.stringify(pointer);}
  ]){
    const s=sandbox();declareMissing(s,['desmin']);s.context.prepararLaboratorioInventario();s.values.SK_LAB_INITIAL_ZERO_SOURCES='["desmin"]';s.context.inicializarBodegasLaboratorio();
    const config=s.context.skLabConfig_(),id=config.initializations.sources.desmin.workingId,work=s.context.skLabDrive_().getFileById(id),before=work.getBlob().getDataAsString();
    corrupt(s,JSON.parse(s.values.SK_LAB_ZERO_INITIALIZATION));
    assert.throws(()=>s.context.skLabConfig_());assert.throws(()=>work.setContent('{"changed":true}'));
    assert.equal(s.files.get(id).getBlob().getDataAsString(),before);
  }
});
test('un archivo de bodega aparecido durante la inicialización impide activar el cero nuevo',()=>{
  const s=sandbox();declareMissing(s,['desmin']);s.context.prepararLaboratorioInventario();s.values.SK_LAB_INITIAL_ZERO_SOURCES='["desmin"]';
  const config=JSON.parse(s.values.SK_LAB_CONFIG),folder=s.folders.get(config.workingFolderId),create=folder.createFile;
  folder.createFile=(...args)=>{const file=create(...args);s.file('concurrent-copy','sk-web-desmin.json','{"existing":"keep"}',config.workingFolderId);return file;};
  assert.throws(()=>s.context.inicializarBodegasLaboratorio(),/otro archivo de bodega/);
  assert.equal(s.values.SK_LAB_ZERO_INITIALIZATION,undefined);assert.equal(s.files.get('concurrent-copy').getBlob().getDataAsString(),'{"existing":"keep"}');
  assert.throws(()=>s.context.skLabConfig_(),/sin constancia/);
});
test('una inicialización parcial nunca oculta copias nuevas de otras fuentes declaradas ausentes',()=>{
  for(const concurrent of [false,true]){
    const s=sandbox();declareMissing(s,['desmin','obras']);s.context.prepararLaboratorioInventario();s.values.SK_LAB_INITIAL_ZERO_SOURCES='["desmin"]';
    const config=JSON.parse(s.values.SK_LAB_CONFIG),folder=s.folders.get(config.workingFolderId);
    if(concurrent){const create=folder.createFile;folder.createFile=(...args)=>{const file=create(...args);s.file('orphan-obras','sk-web-obras.json','{"existing":"keep"}',config.workingFolderId);return file;};
      assert.throws(()=>s.context.inicializarBodegasLaboratorio(),/copia de obras sin constancia/);assert.equal(s.values.SK_LAB_ZERO_INITIALIZATION,undefined);
    }else{
      s.context.inicializarBodegasLaboratorio();s.file('orphan-obras','sk-web-obras.json','{"existing":"keep"}',config.workingFolderId);
      assert.throws(()=>s.context.skLabConfig_(),/copia de obras sin constancia/);assert.throws(()=>s.context.skLabDrive_());
    }
    assert.equal(s.files.get('orphan-obras').getBlob().getDataAsString(),'{"existing":"keep"}');
  }
});
test('la consulta y la migración reales usan cero registrado, conservan AF centrales y no inventan recepciones',()=>{
  const s=sandbox(),keys=['desmin','obras','selectivos'];declareMissing(s,keys);
  const central={inventoryCriteria:[{id:'tool',name:'Llave',unit:'Unidad'},{id:'drill',name:'Taladro',unit:'Unidad',isFixedAsset:true}],
    inventoryStock:[{id:'stock-tool',itemId:'tool',quantity:6}],assets:[{id:'af1',criteriaId:'drill',clase:'Taladro',estado:'Operativo',ubicacion:'Bodega DESMIN',minaPropietaria:'Sandra K.'}],personal:[],
    blendingDeliveries:[{id:'old-transfer',itemId:'tool',quantity:2,createdAt:'2026-12-01T10:00:00Z',destinationWarehouseId:'obras',exitKind:'warehouse',deliveryType:'TRASLADO A BODEGAS'}]};
  s.files.get(s.ids.central).setContent(JSON.stringify(central));s.context.prepararLaboratorioInventario();s.values.SK_LAB_INITIAL_ZERO_SOURCES=JSON.stringify(keys);s.context.inicializarBodegasLaboratorio();
  const config=s.context.skLabConfig_(),before=Object.fromEntries([...s.files].map(([id,file])=>[id,file.getBlob().getDataAsString()]));s.calls.length=0;
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../apps-script/Code.gs'),'utf8').replace(/\bDriveApp\b/g,'skLabDrive_()'),s.context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'migracion.cjs'),'utf8'),s.context);
  const overview=s.context.inventoryOverviewSnapshot_();
  for(const key of keys){assert.equal(overview.warehouses.find(row=>row.id===key).available,true);assert.equal(overview.balances.find(row=>row.itemId==='tool'&&row.warehouseId===key).quantity,0);}
  assert.equal(overview.balances.find(row=>row.itemId==='drill'&&row.warehouseId==='desmin').quantity,1);
  assert.equal(overview.transfers.find(row=>row.id==='plaza:old-transfer').status,'in_transit');
  const result=s.context.prepararMigracionInventarioPrueba_({overview,central,sourceManifest:{...config,manifestId:s.values.SK_LAB_MANIFEST_FILE_ID,manifestSha256:s.values.SK_LAB_MANIFEST_SHA256}});
  assert.equal(result.report.status,'review');assert.equal(result.report.checks.balancesPreserved,true);assert.equal(result.report.checks.originalSourcesComplete,false);
  assert.equal(result.report.checks.allSourcesAvailable,true);assert.equal(result.report.counts.initializedWarehouses,3);
  assert.deepEqual(JSON.parse(JSON.stringify(result.candidate.assets)),central.assets);
  assert.equal(result.candidate.assetAssignments.find(row=>row.assetId==='af1').available,true);
  assert.ok(!result.candidate.balances.some(row=>row.itemId==='drill'));assert.equal(result.candidate.transactions.length,0);
  for(const [id,body] of Object.entries(before))assert.equal(s.files.get(id).getBlob().getDataAsString(),body);
  assert.equal(s.calls.some(([action])=>action==='write'),false);
  assert.equal(s.calls.some(([action,id])=>action==='read'&&Object.values(s.ids).includes(id)),false);
});
test('una fuente compactada exige su SQLite antes de crear carpetas',()=>{
  const s=sandbox();s.files.get(s.ids.production).setContent(JSON.stringify({consumptions:[],historyState:{version:1}}));
  assert.throws(()=>s.context.prepararLaboratorioInventario(),/SQLite vigente/);assert.equal(s.folders.size,0);
});
test('un manifiesto perdido, modificado o una configuración distinta bloquea incluso escrituras ya preparadas',()=>{
  for(const corrupt of [
    s=>delete s.values.SK_LAB_MANIFEST_FILE_ID,
    s=>s.files.delete(s.values.SK_LAB_MANIFEST_FILE_ID),
    s=>s.files.get(s.values.SK_LAB_MANIFEST_FILE_ID).setContent('{}'),
    s=>{const config=JSON.parse(s.values.SK_LAB_CONFIG);config.createdAt='otra captura';s.values.SK_LAB_CONFIG=JSON.stringify(config);}
  ]){
    const s=sandbox();s.context.prepararLaboratorioInventario();
    const config=JSON.parse(s.values.SK_LAB_CONFIG),working=s.context.skLabDrive_().getFileById(config.sources.central.workingId);
    const before=working.getBlob().getDataAsString();corrupt(s);
    assert.throws(()=>s.context.skLabConfig_());assert.throws(()=>working.setContent('{"changed":true}'));
    assert.equal(s.files.get(config.sources.central.workingId).getBlob().getDataAsString(),before);
  }
});
test('la captura rechaza cambios de metadatos aunque el contenido regrese a la misma huella',()=>{
  for(const touchOnRead of [1,2]){
    const s=sandbox(),original=s.files.get(s.ids.central),getBlob=original.getBlob;let reads=0;
    original.getBlob=()=>{if(++reads===touchOnRead)original.touch();return getBlob();};
    assert.throws(()=>s.context.prepararLaboratorioInventario(),/cambió durante la captura/);
    assert.equal(s.folders.size,0);assert.equal(s.values.SK_LAB_CONFIG,undefined);
    assert.equal(s.calls.some(([action])=>action==='write'),false);
  }
});
test('el SQLite se copia y reasigna a la fuente de prueba sin modificar original ni referencia',async()=>{
  const initialize=require(require.resolve('sql.js/dist/sql-asm.js',{paths:[path.join(__dirname,'../archivo-inventario')]})),SQL=await initialize();
  const s=sandbox(),database=new SQL.Database();
  database.run('CREATE TABLE fuente (id TEXT PRIMARY KEY,bodega TEXT NOT NULL)');
  database.run('INSERT INTO fuente VALUES (?,?)',[s.ids.central,'central']);
  database.run('CREATE TABLE registros (serie TEXT,id TEXT,datos TEXT,version TEXT,PRIMARY KEY(serie,id))');
  const historical={id:'old-delivery',quantity:3},receiptVersion=s.context.historyRowVersion_(historical);
  database.run('INSERT INTO registros VALUES (?,?,?,?)',['blendingDeliveries','old-delivery',JSON.stringify(historical),receiptVersion]);
  const bytes=Buffer.from(database.export());database.close();
  const historyId='original_history_central',hash=crypto.createHash('sha256').update(bytes).digest('base64url');
  s.file(historyId,'central.sqlite',bytes);
  s.values.SK_LAB_HISTORY_IDS=JSON.stringify({central:{id:historyId,sha256:hash}});
  const data=JSON.parse(s.files.get(s.ids.central).getBlob().getDataAsString());data.historyState={version:1,epoch:1};
  data.historyReceipts={blendingDeliveries:{'$old-delivery':{v:receiptVersion}}};
  s.files.get(s.ids.central).setContent(JSON.stringify(data));s.calls.length=0;
  s.context.historySqlEngine_=()=>SQL;
  s.context.historyIntegrity_=db=>assert.equal(db.exec('PRAGMA integrity_check')[0].values[0][0],'ok');
  s.context.prepararLaboratorioInventario();const config=JSON.parse(s.values.SK_LAB_CONFIG),entry=config.histories.central;
  for(const id of [historyId,entry.baselineId])assert.deepEqual(Buffer.from(s.files.get(id).getBlob().getBytes()),bytes);
  const copied=new SQL.Database(Uint8Array.from(s.files.get(entry.workingId).getBlob().getBytes()));
  try{
    assert.deepEqual(copied.exec('SELECT id,bodega FROM fuente')[0].values,[[config.sources.central.workingId,'central']]);
    assert.equal(copied.exec('SELECT datos FROM registros')[0].values[0][0],'{"id":"old-delivery","quantity":3}');
  }finally{copied.close();}
  const version=JSON.parse(s.values.SK_HISTORY_SQL_central);assert.equal(version.sourceFileId,config.sources.central.workingId);assert.equal(version.id,entry.workingId);
  assert.equal(entry.verifiedReceipts,1);
  assert.equal(s.calls.some(([action])=>action==='write'),false);
});
test('una copia SQLite antigua o alterada no habilita una fuente que ya retiró registros del JSON',async()=>{
  const initialize=require(require.resolve('sql.js/dist/sql-asm.js',{paths:[path.join(__dirname,'../archivo-inventario')]})),SQL=await initialize();
  for(const mode of ['missing','old-version','wrong-content']){
    const s=sandbox(),database=new SQL.Database(),expected={id:'old-delivery',quantity:3},receiptVersion=s.context.historyRowVersion_(expected);
    database.run('CREATE TABLE fuente (id TEXT PRIMARY KEY,bodega TEXT NOT NULL)');
    database.run('INSERT INTO fuente VALUES (?,?)',[s.ids.central,'central']);
    database.run('CREATE TABLE registros (serie TEXT,id TEXT,datos TEXT,version TEXT,PRIMARY KEY(serie,id))');
    if(mode!=='missing'){
      const stored={...expected,quantity:1},version=mode==='wrong-content'?receiptVersion:s.context.historyRowVersion_(stored);
      database.run('INSERT INTO registros VALUES (?,?,?,?)',['blendingDeliveries',expected.id,JSON.stringify(stored),version]);
    }
    const bytes=Buffer.from(database.export());database.close();
    const historyId='original_history_central',hash=crypto.createHash('sha256').update(bytes).digest('base64url');
    s.file(historyId,'central.sqlite',bytes);s.values.SK_LAB_HISTORY_IDS=JSON.stringify({central:{id:historyId,sha256:hash}});
    const data=JSON.parse(s.files.get(s.ids.central).getBlob().getDataAsString());
    data.historyState={version:1,epoch:2};data.historyReceipts={blendingDeliveries:{'$old-delivery':{v:receiptVersion}}};
    s.files.get(s.ids.central).setContent(JSON.stringify(data));const original=s.files.get(s.ids.central).getBlob().getDataAsString();s.calls.length=0;
    s.context.historySqlEngine_=()=>SQL;s.context.historyIntegrity_=db=>assert.equal(db.exec('PRAGMA integrity_check')[0].values[0][0],'ok');
    assert.throws(()=>s.context.prepararLaboratorioInventario(),/registro archivado|versión archivada/);
    assert.equal(s.values.SK_LAB_CONFIG,undefined);assert.equal(s.values.SK_HISTORY_SQL_central,undefined);
    assert.equal(s.files.get(s.ids.central).getBlob().getDataAsString(),original);assert.deepEqual(Buffer.from(s.files.get(historyId).getBlob().getBytes()),bytes);
    assert.equal(s.calls.some(([action])=>action==='write'),false);
  }
});
test('los recibos de filas operativas no exigen una versión histórica antigua',()=>{
  const s=sandbox(),row={id:'present',quantity:7};
  const requirements=s.context.skLabHistoryRequirements_('production',{historyState:{version:1},incomes:[row],
    historyReceipts:{incomes:{'$present':{v:'earlier-version'},'$effect-only':{e:3}}}});
  assert.equal(requirements.length,0);
  assert.equal(s.context.skLabVerifyHistoryRows_('production',requirements,{prepare(){throw Error('No debe abrirse el índice de versiones');}}),0);
});
test('reconstruye recuperación de traslados desde las copias y el recuperador real solo modifica datos de prueba',()=>{
  const s=sandbox();
  const central=JSON.parse(s.files.get(s.ids.central).getBlob().getDataAsString());central.inventoryStock=[{id:'stock-tool',itemId:'tool',quantity:5}];
  s.files.get(s.ids.central).setContent(JSON.stringify(central));
  const movement={id:'transfer-out-test',kind:'transfer_out',itemId:'tool',itemName:'Llave',quantity:3,revision:1,status:'synced',bridgePending:true,createdAt:'2026-12-13T15:00:00.000Z'};
  s.files.get(s.ids.production).setContent(JSON.stringify({consumptions:[],incomes:[],warehouseRevision:1,warehouseMovements:[movement]}));
  s.files.get(s.ids.obras).setContent(JSON.stringify({warehouseMovements:[{...movement,id:'obras-transfer'}]}));
  s.files.get(s.ids.desmin).setContent(JSON.stringify({warehouseMovements:[{...movement,id:'already-done',bridgePending:false}]}));
  const originals=Object.fromEntries(Object.values(s.ids).map(id=>[id,s.files.get(id).getBlob().getDataAsString()]));s.calls.length=0;
  s.context.prepararLaboratorioInventario();const config=JSON.parse(s.values.SK_LAB_CONFIG);
  assert.equal(s.values.SK_PRODUCTION_BRIDGE,'pending');assert.equal(s.values.SK_OBRAS_BRIDGE,'pending');
  assert.equal(s.values.SK_DESMIN_BRIDGE,undefined);assert.equal(s.values.SK_SELECTIVOS_BRIDGE,undefined);
  assert.deepEqual(config.bridgeRecovery,{production:1,obras:1});
  const code=fs.readFileSync(path.join(__dirname,'../apps-script/Code.gs'),'utf8');
  vm.runInContext(code.slice(code.indexOf('function productionRecoverBridge_('),code.indexOf('// Fechas de traslados')).replace(/\bDriveApp\b/g,'skLabDrive_()'),s.context);
  const target={id:'production',file:'sk-web-production.json',bridge:'SK_PRODUCTION_BRIDGE',revision:'productionMovementRevision'};
  s.context.PROD_=target;
  s.context.productionDataFile_=target=>s.context.skLabDrive_().getFilesByName(target.file).next();
  s.context.productionReadData_=file=>JSON.parse(file.getBlob().getDataAsString());
  s.context.productionSaveData_=(file,data)=>file.setContent(JSON.stringify(data));
  s.context.writeFile_=(id,data)=>s.context.skLabDrive_().getFileById(id).setContent(JSON.stringify(data));
  s.context.nextRevision_=()=>new Date().toISOString();s.context.warehouseOriginalStamp_=row=>row.recordedAt||row.createdAt;s.context.plazaBalanceStamp_=()=>{};
  const workingId=config.sources.central.workingId,working=JSON.parse(s.files.get(workingId).getBlob().getDataAsString());
  s.context.productionRecoverBridge_(workingId,working,{hasLock:()=>true},target);
  const result=JSON.parse(s.files.get(workingId).getBlob().getDataAsString());
  assert.equal(result.inventoryStock[0].quantity,8);assert.equal(result.blendingIncomes.length,1);assert.equal(s.values.SK_PRODUCTION_BRIDGE,undefined);
  assert.equal(JSON.parse(s.files.get(config.sources.production.workingId).getBlob().getDataAsString()).warehouseMovements[0].bridgePending,false);
  for(const [id,body] of Object.entries(originals))assert.equal(s.files.get(id).getBlob().getDataAsString(),body);
  for(const entry of Object.values(config.sources))assert.equal(s.files.get(entry.baselineId).getBlob().getDataAsString(),originals[entry.sourceId]);
  assert.ok(s.calls.filter(([action])=>action==='write').every(([,id])=>Object.values(config.sources).some(entry=>entry.workingId===id)));
});
test('el manifiesto registra el commit y la huella del paquete, y un paquete sin procedencia no prepara datos',()=>{
  const s=sandbox();s.context.prepararLaboratorioInventario();const config=JSON.parse(s.values.SK_LAB_CONFIG);
  assert.equal(config.sourceCommit,'a'.repeat(40));assert.equal(config.sourceSha256,'b'.repeat(64));assert.equal(config.sourceDirty,false);
  const manifest=JSON.parse(s.files.get(s.values.SK_LAB_MANIFEST_FILE_ID).getBlob().getDataAsString());assert.equal(manifest.sourceCommit,config.sourceCommit);
  const missing=sandbox();delete missing.context.SK_LAB_BUILD_;assert.throws(()=>missing.context.prepararLaboratorioInventario(),/procedencia de código/);
  assert.equal(missing.folders.size,0);
});
test('el administrador de pruebas usa credenciales nuevas y retira la contraseña de preparación',()=>{
  const s=sandbox();s.context.prepararLaboratorioInventario();let accounts=[];
  const other=sandbox();other.context.prepararLaboratorioInventario();
  for(const key of ['SK_AUTH_SECRET','SK_AUTH_SALT','SK_SYNC_KEY']){assert.ok(s.values[key]);assert.notEqual(s.values[key],other.values[key]);}
  const password='contraseña-de-prueba';s.values.SK_LAB_ADMIN_PASSWORD=password;
  s.context.adminUsers_=()=>accounts;s.context.saveAdminUsers_=rows=>{accounts=rows;};
  s.context.hashPin_=(username,value)=>crypto.createHash('sha256').update(username+'|'+value+'|'+s.values.SK_AUTH_SALT).digest('hex');
  const result=s.context.crearAdministradorLaboratorio();assert.equal(result.username,'laboratorio');assert.equal(accounts.length,1);
  assert.equal(accounts[0].role,'owner');assert.notEqual(accounts[0].passwordHash,password);assert.equal(s.values.SK_LAB_ADMIN_PASSWORD,undefined);
  s.values.SK_LAB_ADMIN_PASSWORD=password;assert.throws(()=>s.context.crearAdministradorLaboratorio(),/ya está creado/);
});
test('el paquete reescribe todos los accesos a Drive y cierra doPost sin configuración',()=>{
  const {archivosLaboratorio}=require('./empaquetar.cjs');
  const files=archivosLaboratorio();
  const editorOnly=new Set(['Laboratorio.gs','MigracionLaboratorio.gs','Descubrimiento.gs']);
  for(const [name,body] of files)if(name.endsWith('.gs')&&!editorOnly.has(name))assert.doesNotMatch(body,/\bDriveApp\b/,name);
  assert.doesNotMatch(files.get('Code.gs'),/inspeccionarFuentesLaboratorio|ejecutarMigracionLaboratorio/);
  assert.match(files.get('Code.gs'),/function doPost\(e\)\{try\{skLabConfig_\(\);/);
  assert.match(files.get('Code.gs'),/function json_\(x\)\{x=skLabResponse_\(x\);/);
});
