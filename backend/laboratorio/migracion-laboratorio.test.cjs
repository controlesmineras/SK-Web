const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const clone=value=>JSON.parse(JSON.stringify(value)),hash=value=>crypto.createHash('sha256').update(value).digest('base64url');
const source=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
function blob(value,name=''){
 const bytes=Buffer.isBuffer(value)?value:Buffer.from(String(value));
 return {getBytes:()=>[...bytes],getDataAsString:()=>bytes.toString(),getName:()=>name};
}
function iterator(rows){let index=0;return {hasNext:()=>index<rows.length,next:()=>rows[index++]};}
function sandbox(){
 const keys=['central','production','desmin','obras','selectivos'],warehouses=['plaza',...keys.slice(1)],now='2026-12-13T20:00:00.000Z';
 const files=new Map(),folders=new Map(),reads=[],created=[],logs=[],state={snapshotChanges:null,creationChanges:null,invalidManifest:false};
 const build={sourceCommit:'a'.repeat(40),sourceSha256:'b'.repeat(64),sourceDirty:false,files:[]};
 const config={version:1,mode:'test',ready:true,id:'lab',scriptId:'test-project',sourceScriptId:'original-project',...build,
  rootFolderId:'root',workingFolderId:'working',baselineFolderId:'baseline',archiveFolderId:'archive',reportsFolderId:'reports',sources:{},histories:{}};
 const central={inventoryCriteria:[{id:'item',name:'Llave',unit:'Unidad'}],assets:[],personal:[{id:'private-person',nombre:'PRIVATE NAME'}]};
 const overview={ok:true,protocol:'inventory-overview-v1',sampledAt:now,
  warehouses:warehouses.map(id=>({id,label:id,enabled:true,available:true})),
  catalog:[{id:'item',name:'Llave',unit:'Unidad',isFixedAsset:false,isYtSpare:false,fractionable:false,spareEquipment:'',aliases:['item']}],
  balances:warehouses.map((warehouseId,index)=>({itemId:'item',warehouseId,quantity:[6,4,3,0,0][index],stockRevision:'v1',integerOnly:true})),loans:[],transfers:[],warnings:[]};
 const properties={SK_LAB_MANIFEST_FILE_ID:'lab-manifest',SK_LAB_MANIFEST_SHA256:'verified-manifest',SK_LAB_SOURCE_SCRIPT_ID:'original-project'};
 function file(id,name,content,parent='working'){
  const record={id,name,body:content,updatedAt:now,parent};
  const view={getId:()=>id,getName:()=>name,getUrl:()=>`https://drive.google.com/file/d/${id}/view`,isTrashed:()=>false,
   getBlob:()=>{reads.push(id);return blob(record.body,name);},getLastUpdated:()=>new Date(record.updatedAt),getParents:()=>iterator([folders.get(record.parent)]),
   setContent:()=>{throw Error('SOURCE WRITE FORBIDDEN');},setTrashed:()=>{throw Error('DELETE FORBIDDEN');}};
  Object.assign(record,{view});files.set(id,record);return view;
 }
 for(const id of ['root','working','baseline','archive','reports'])folders.set(id,{
  getId:()=>id,isTrashed:()=>false,getParents:()=>iterator(id==='root'?[]:[folders.get('root')]),
  createFile:input=>{assert.equal(id,'reports');const name=input.getName(),createdFile=file('artifact-'+(created.length+1),name,input.getDataAsString(),'reports');created.push(createdFile);if(state.creationChanges)state.creationChanges(created.length);return createdFile;}
 });
 for(const key of keys){
  const body=JSON.stringify(key==='central'?central:{schema:1,warehouseMovements:[]});
  file('work-'+key,'sk-web-'+key+'.json',body);
  config.sources[key]={sourceId:'original-'+key,baselineId:'base-'+key,workingId:'work-'+key,sha256:hash(body)};
 }
 const context=vm.createContext({console:{log:value=>logs.push(value)},SK_LAB_ONLY_:true,SK_LAB_BUILD_:build,SK_LAB_MANIFEST_ID_KEY_:'SK_LAB_MANIFEST_FILE_ID',SK_LAB_MANIFEST_HASH_KEY_:'SK_LAB_MANIFEST_SHA256',
  SK_LAB_FILES_:Object.fromEntries(keys.map(key=>[key,'sk-web-'+key+'.json'])),
  PropertiesService:{getScriptProperties:()=>({getProperty:key=>properties[key]||null,getProperties:()=>({...properties})})},ScriptApp:{getScriptId:()=> 'test-project'},
  DriveApp:{getFolderById:id=>{if(!folders.has(id))throw Error('UNAUTHORIZED FOLDER');return folders.get(id);},getFilesByName:name=>iterator([...files.values()].filter(row=>row.name===name).map(row=>row.view))},
  Utilities:{newBlob:(value,type,name)=>blob(value,name),getUuid:()=> 'run-1'},
  skLabConfig_:()=>{if(state.invalidManifest)throw Error('MANIFEST INVALID');return clone(config);},
  skLabHash_:value=>hash(Buffer.from(value.getBytes())),
  skLabInFolder_:(value,id)=>{const parents=value.getParents();while(parents.hasNext())if(parents.next()?.getId()===id)return true;return false;},
  skLabFile_:id=>{assert.ok([...Object.values(config.sources),...Object.values(config.histories)].some(row=>row.workingId===id));if(!files.has(id))throw Error('MISSING WORKING COPY');return files.get(id).view;},
  inventoryOverviewSnapshot_:capture=>{if(state.snapshotChanges)state.snapshotChanges();capture(clone(central));return clone(overview);}
 });
 vm.runInContext(source('migracion.cjs')+'\n'+source('MigracionLaboratorio.gs')+'\n'+source('Descubrimiento.gs'),context);
 const artifact=role=>JSON.parse(created.find(row=>row.getName().startsWith(role+'-')).getBlob().getDataAsString());
 return {context,config,build,files,folders,created,reads,logs,state,properties,central,overview,file,artifact};
}
test('el ejecutor guarda cinco archivos nuevos y trazables sin modificar ninguna copia de datos',()=>{
 const s=sandbox(),original=[...s.files].map(([id,row])=>[id,row.body]);
 const result=s.context.ejecutarMigracionLaboratorio();
 assert.equal(result.status,'ready');assert.equal(result.applied,false);assert.equal(s.created.length,5);
 for(const [id,body] of original)assert.equal(s.files.get(id).body,body);
 assert.deepEqual(s.artifact('snapshot').central,s.central);assert.equal(s.artifact('candidato').balances.reduce((total,row)=>total+row.quantity,0),13);
 const desktop=s.artifact('consulta-escritorio');assert.equal(desktop.protocol,'inventory-overview-v1');assert.equal(desktop.environment,'test');assert.equal(desktop.labId,'lab');
 assert.equal(desktop.central,undefined);assert.deepEqual(desktop.catalog,s.overview.catalog);
 const manifest=s.artifact('ejecucion');assert.equal(manifest.sourceCommit,s.build.sourceCommit);assert.equal(manifest.laboratoryManifest.fileId,'lab-manifest');
 assert.equal(manifest.workingSources.before.length,5);assert.equal(s.artifact('reporte').checks.workingSourcesStable,true);
 for(const metadata of Object.values(manifest.artifacts))assert.equal(metadata.sha256,hash(s.files.get(metadata.fileId).body));
 assert.equal(result.manifest.sha256,hash(s.files.get(result.manifest.fileId).body));
 assert.ok(s.reads.every(id=>id.startsWith('work-')||id.startsWith('artifact-')));assert.doesNotMatch(s.logs.join(''),/PRIVATE NAME/);
});
test('las ausencias documentadas conservan fuentes estables y saldos desconocidos sin abrir IDs ficticios',()=>{
 const s=sandbox(),at=s.overview.sampledAt;
 for(const key of ['desmin','obras','selectivos']){
  s.config.sources[key]={available:false,status:'missing',expectedName:'sk-web-'+key+'.json',
   absence:{method:'exact-drive-name',before:{checkedAt:at,count:0},after:{checkedAt:at,count:0}}};
  s.files.delete('work-'+key);s.overview.warehouses.find(row=>row.id===key).available=false;
  s.overview.balances.find(row=>row.warehouseId===key).quantity=null;
 }
 const result=s.context.ejecutarMigracionLaboratorio(),report=s.artifact('reporte');
 assert.equal(result.status,'blocked');assert.equal(report.checks.workingSourcesStable,true);assert.equal(report.checks.sourceIsolation,true);
 assert.ok(!report.issues.some(row=>row.code==='working-source-changed'));
 assert.equal(s.artifact('candidato').balances.length,2);assert.equal(s.artifact('candidato').balances.reduce((sum,row)=>sum+row.quantity,0),10);
 const missing=s.artifact('ejecucion').workingSources.before.filter(row=>row.declaredMissing);
 assert.equal(missing.length,3);assert.ok(missing.every(row=>row.fileId===null&&row.available===false&&row.stable===true));
 assert.ok(s.reads.every(id=>id==='work-central'||id==='work-production'||id.startsWith('artifact-')));
});
test('perder una copia existente no se confunde con una ausencia declarada',()=>{
 const s=sandbox();s.files.delete('work-desmin');
 s.context.ejecutarMigracionLaboratorio();const report=s.artifact('reporte');
 assert.equal(report.status,'blocked');assert.equal(report.checks.workingSourcesStable,false);
 assert.ok(report.issues.some(row=>row.code==='working-source-changed'&&row.details.key==='desmin'));
});
test('cambios durante el snapshot o durante el guardado bloquean el informe aunque el candidato sea legible',()=>{
 for(const moment of ['snapshot','creation']){
  const s=sandbox(),change=()=>{const row=s.files.get('work-production');row.body='{"schema":2}';row.updatedAt='2026-12-13T20:01:00.000Z';};
  if(moment==='snapshot')s.state.snapshotChanges=change;else s.state.creationChanges=index=>{if(index===1)change();};
  const result=s.context.ejecutarMigracionLaboratorio();assert.equal(result.status,'blocked');
  assert.equal(s.artifact('reporte').checks.workingSourcesStable,false);assert.ok(s.artifact('reporte').issues.some(row=>row.code==='working-source-changed'));
  assert.equal(s.artifact('ejecucion').status,'blocked');assert.equal(result.applied,false);
 }
});
test('un cambio de fecha con el mismo contenido también impide una captura lista',()=>{
 const s=sandbox();s.state.snapshotChanges=()=>{s.files.get('work-desmin').updatedAt='2026-12-13T20:02:00.000Z';};
 assert.equal(s.context.ejecutarMigracionLaboratorio().status,'blocked');
});
test('un manifiesto inválido o una carpeta de trabajo como destino no producen archivos',()=>{
 for(const problem of ['manifest','folder']){
  const s=sandbox();if(problem==='manifest')s.state.invalidManifest=true;else s.config.reportsFolderId=s.config.workingFolderId;
  assert.throws(()=>s.context.ejecutarMigracionLaboratorio());assert.equal(s.created.length,0);assert.equal(s.reads.length,0);
 }
});
test('si cambia el manifiesto durante el guardado no se emite un manifiesto de ejecución completa',()=>{
 const s=sandbox();s.state.creationChanges=index=>{if(index===1)s.state.invalidManifest=true;};
 assert.throws(()=>s.context.ejecutarMigracionLaboratorio(),/MANIFEST INVALID/);
 assert.ok(s.created.every(row=>!row.getName().startsWith('ejecucion-')));
});
test('un paquete con cambios sin commit queda para revisión y conserva su huella propia',()=>{
 const s=sandbox();s.build.sourceDirty=true;
 const result=s.context.ejecutarMigracionLaboratorio();assert.equal(result.status,'review');assert.equal(s.artifact('ejecucion').sourceDirty,true);
});
test('el inspector muestra todos los candidatos exactos sin seleccionar fuentes ni exponer datos personales',()=>{
 const s=sandbox();s.file('second-central','sk-web-central.json',JSON.stringify({schema:7,inventoryCriteria:[{name:'PRIVATE INVENTORY'}],personal:[{nombre:'ANOTHER PRIVATE NAME'}]}));
 s.file('similar-name','sk-web-central.json.backup','{}');
 const result=clone(s.context.inspeccionarFuentesLaboratorio()),central=result.sources.find(row=>row.key==='central');
 assert.equal(result.selectionRequired,true);assert.equal(central.status,'ambiguous');assert.equal(central.candidates.length,2);assert.equal(result.sources.length,5);
 assert.deepEqual(central.candidates.map(row=>row.fileId),['second-central','work-central']);assert.equal(s.created.length,0);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE NAME|ANOTHER PRIVATE NAME|PRIVATE INVENTORY|similar-name/);
 assert.equal(s.properties.SK_LAB_SOURCE_IDS,undefined);
});
test('el inspector rechaza proyectos originales, configurados o con credenciales previas antes de leer',()=>{
 for(const mode of ['original','configured','credentials','unknown']){
  const s=sandbox();if(mode==='original')s.properties.SK_LAB_SOURCE_SCRIPT_ID='test-project';
  if(mode==='configured')s.properties.SK_LAB_CONFIG='{}';if(mode==='credentials')s.properties.SK_AUTH_SECRET='existing';if(mode==='unknown')delete s.properties.SK_LAB_SOURCE_SCRIPT_ID;
  assert.throws(()=>s.context.inspeccionarFuentesLaboratorio());assert.equal(s.reads.length,0);assert.equal(s.created.length,0);
 }
});
test('el paquete incluye transformación portátil, ejecutor privado y huellas del contenido generado',()=>{
 const {archivosLaboratorio}=require('./empaquetar.cjs'),files=archivosLaboratorio();
 for(const name of ['Migracion.gs','MigracionLaboratorio.gs','Descubrimiento.gs','PaqueteLaboratorio.gs'])assert.ok(files.has(name));
 const metadata=vm.runInNewContext(files.get('PaqueteLaboratorio.gs')+'\nSK_LAB_BUILD_');
 assert.match(metadata.sourceCommit,/^[0-9a-f]{40}$/);assert.match(metadata.sourceSha256,/^[0-9a-f]{64}$/);assert.equal(typeof metadata.sourceDirty,'boolean');
 for(const row of metadata.files)assert.equal(row.sha256,crypto.createHash('sha256').update(files.get(row.name)).digest('hex'));
 assert.doesNotMatch(files.get('PaqueteLaboratorio.gs'),/originalScriptId|sourceScriptId|sourceId|workingId/);
 assert.doesNotMatch(files.get('Code.gs'),/inspeccionarFuentesLaboratorio|ejecutarMigracionLaboratorio/);
});
