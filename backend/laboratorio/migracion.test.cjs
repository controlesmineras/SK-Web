const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const {prepararMigracionInventarioPrueba_:prepare}=require('./migracion.cjs');
const clone=value=>JSON.parse(JSON.stringify(value));
function fixture(){
 const keys=['central','production','desmin','obras','selectivos'],warehouses=['plaza',...keys.slice(1)],at='2026-12-13T20:00:00.000Z';
 const sourceManifest={version:1,mode:'test',ready:true,id:'lab-1',scriptId:'script-lab',sourceScriptId:'script-original',sources:Object.fromEntries(keys.map(key=>[key,{sourceId:'original-'+key,baselineId:'baseline-'+key,workingId:'working-'+key,sha256:'hash-'+key,sourceUpdatedAt:at}]))};
 const item={id:'tool',name:'Llave',unit:'Unidad',isFixedAsset:false,isYtSpare:false,fractionable:false,spareEquipment:'',aliases:['tool']};
 const overview={ok:true,protocol:'inventory-overview-v1',sampledAt:at,warehouses:warehouses.map(id=>({id,label:id,enabled:true,available:true})),catalog:[item],
  balances:warehouses.map((warehouseId,index)=>({itemId:'tool',warehouseId,quantity:[6,4,3,0,0][index],stockRevision:'revision-'+warehouseId,integerOnly:true})),loans:[],transfers:[],warnings:[]};
 const central={inventoryCriteria:[{id:'tool',name:'Llave',unit:'Unidad',allowLoan:true}],assets:[],personal:[{id:'borrower',nombre:'Responsable'}],blendingIncomes:[{id:'old-income',quantity:999}],blendingDeliveries:[{id:'old-delivery',quantity:900}]};
 return {overview,central,sourceManifest};
}
function initializedFixture(){
 const input=fixture(),keys=['desmin','obras','selectivos'],at=input.overview.sampledAt,hash=value=>crypto.createHash('sha256').update(value).digest('base64url');
 const manifest=input.sourceManifest;manifest.manifestId='base-manifest';manifest.manifestSha256=hash('base');
 const initialData={schema:3,updatedAt:at,consumptions:[],incomes:[],warehouseMovements:[],inventoryCounts:[],warehouseInventories:[],warehouseRevision:0};
 manifest.initializations={schema:'laboratory-zero-initialization-v1',environment:'test',id:'initialization-1',labId:manifest.id,scriptId:manifest.scriptId,
  createdAt:at,sourceCommit:'a'.repeat(40),sourceSha256:'b'.repeat(64),sourceDirty:false,fileId:'init-manifest',sha256:hash('init'),
  baselineManifest:{fileId:manifest.manifestId,sha256:manifest.manifestSha256},confirmedSources:keys,
  confirmation:{kind:'user-declared-unstarted-inventory',registeredOpeningQuantity:0,physicalCountPending:true},initialData,
  sources:Object.fromEntries(keys.map(key=>[key,{expectedName:'sk-web-'+key+'.json',workingId:'initialized-'+key,initialSha256:hash(JSON.stringify(initialData))}]))};
 for(const key of keys){
  manifest.sources[key]={available:false,status:'missing',expectedName:'sk-web-'+key+'.json',absence:{method:'exact-drive-name',before:{checkedAt:at,count:0},after:{checkedAt:at,count:0}}};
  input.overview.balances.find(row=>row.warehouseId===key).quantity=0;
 }
 return input;
}
function addAsset(input,asset){
 input.central.inventoryCriteria.push({id:'drill',name:'Taladro',unit:'Unidad',isFixedAsset:true,usesSerial:true});
 input.overview.catalog.push({id:'drill',name:'Taladro',unit:'Unidad',isFixedAsset:true,isYtSpare:false,fractionable:false,spareEquipment:'',aliases:['drill']});
 input.central.assets.push(asset);
 input.overview.balances.push(...input.overview.warehouses.map(row=>({itemId:'drill',warehouseId:row.id,quantity:row.id==='plaza'?1:0,stockRevision:'assets-v1',integerOnly:true})));
}
const sum=candidate=>candidate.balances.reduce((value,row)=>value+row.quantity,0);
test('una fuente declarada ausente conserva su evidencia y no crea aperturas de saldo cero',()=>{
 const input=fixture(),at=input.overview.sampledAt;
 for(const key of ['desmin','obras','selectivos']){
  input.sourceManifest.sources[key]={available:false,status:'missing',expectedName:'sk-web-'+key+'.json',
   absence:{method:'exact-drive-name',before:{checkedAt:at,count:0},after:{checkedAt:at,count:0}}};
  input.overview.warehouses.find(row=>row.id===key).available=false;
  input.overview.balances.find(row=>row.warehouseId===key).quantity=null;
 }
 const {candidate,report}=prepare(input);
 assert.equal(report.status,'blocked');assert.equal(report.checks.sourceIsolation,true);assert.equal(report.checks.allSourcesAvailable,false);
 assert.equal(candidate.balances.length,2);assert.equal(sum(candidate),10);
 assert.equal(candidate.historyReferences.filter(row=>row.status==='missing').length,3);
 assert.ok(!report.issues.some(row=>row.code==='missing-source'));
 assert.equal(report.unknownBalances.length,3);assert.ok(report.unknownBalances.every(row=>row.quantity===null));
});
test('una inicialización autorizada conserva ausencia original y queda pendiente de primer conteo físico',()=>{
 const input=initializedFixture(),before=clone(input),{candidate,report}=prepare(input);
 assert.equal(report.status,'review');assert.equal(report.checks.sourceIsolation,true);assert.equal(report.checks.allSourcesAvailable,true);
 assert.equal(report.checks.originalSourcesComplete,false);assert.equal(report.checks.initializationsVerified,true);assert.equal(report.checks.balancesPreserved,true);
 assert.equal(report.counts.initializedWarehouses,3);assert.equal(candidate.balances.length,5);assert.equal(sum(candidate),10);
 for(const key of ['desmin','obras','selectivos']){
  const opening=candidate.balances.find(row=>row.warehouseId===key),reference=candidate.historyReferences.find(row=>row.sourceKey===key);
  assert.equal(opening.quantity,0);assert.equal(opening.initialization.physicalCountPending,true);
  assert.equal(reference.originalStatus,'missing');assert.equal(reference.originalFileId,undefined);assert.equal(reference.baselineFileId,undefined);
  assert.deepEqual(reference.absence,input.sourceManifest.sources[key].absence);
 }
 assert.equal(report.issues.filter(row=>row.code==='pending-first-inventory').length,3);assert.equal(candidate.transactions.length,0);assert.deepEqual(input,before);
});
test('un inventario pendiente no vuelve a cero los movimientos de prueba posteriores a la inicialización',()=>{
 const input=initializedFixture();input.overview.balances.find(row=>row.warehouseId==='desmin').quantity=2;
 const {candidate,report}=prepare(input),opening=candidate.balances.find(row=>row.warehouseId==='desmin');
 assert.equal(report.status,'review');assert.equal(opening.quantity,2);assert.equal(opening.initialization.registeredOpeningQuantity,0);
 assert.equal(report.checks.balancesPreserved,true);assert.equal(report.differences.find(row=>row.warehouseId==='desmin').difference,0);
});
test('una constancia ajena, inventada o sobre una fuente existente nunca habilita ceros para la migración',()=>{
 for(const corrupt of [
  input=>{input.sourceManifest.initializations.labId='other';},
  input=>{input.sourceManifest.initializations.baselineManifest.sha256='x'.repeat(43);},
  input=>{input.sourceManifest.initializations.confirmation.physicalCountPending=false;},
  input=>{input.sourceManifest.initializations.confirmedSources.push('production');},
  input=>{input.sourceManifest.initializations.initialData.inventoryCounts=[{id:'fake-count',status:'closed'}];},
  input=>{input.sourceManifest.sources.desmin=fixture().sourceManifest.sources.desmin;}
 ]){
  const input=initializedFixture();corrupt(input);const {candidate,report}=prepare(input);
  assert.equal(report.status,'blocked');assert.equal(report.checks.sourceIsolation,false);assert.equal(report.checks.initializationsVerified,false);
  assert.ok(report.issues.some(row=>row.code==='invalid-initialization'));assert.ok(!candidate.balances.some(row=>row.warehouseId==='obras'));
 }
 const collision=initializedFixture();collision.sourceManifest.initializations.sources.desmin.workingId=collision.sourceManifest.sources.central.sourceId;
 const report=prepare(collision).report;assert.equal(report.status,'blocked');assert.equal(report.checks.sourceIsolation,false);assert.ok(report.issues.some(row=>row.code==='source-collision'));
});
test('perder una fuente inicializada no permite reutilizar su cero declarado como saldo actual',()=>{
 const input=initializedFixture();input.overview.warehouses.find(row=>row.id==='desmin').available=false;
 input.overview.balances.find(row=>row.warehouseId==='desmin').quantity=null;
 const {candidate,report}=prepare(input);assert.equal(report.status,'blocked');assert.equal(report.checks.allSourcesAvailable,false);
 assert.ok(!candidate.balances.some(row=>row.warehouseId==='desmin'));assert.equal(report.differences.find(row=>row.warehouseId==='desmin').after,null);
});
test('una ausencia contradicha, incompleta o atribuida a central bloquea la procedencia',()=>{
 for(const invalid of ['evidence','evidence-time','ids','empty-ids','central']){
  const input=fixture(),key=invalid==='central'?'central':'desmin',at=input.overview.sampledAt;
  input.sourceManifest.sources[key]={available:false,status:'missing',expectedName:'sk-web-'+key+'.json',
   absence:{method:'exact-drive-name',before:{checkedAt:at,count:0},after:{checkedAt:at,count:0}}};
  if(invalid==='evidence')input.sourceManifest.sources[key].absence.after.count=1;
  if(invalid==='evidence-time')input.sourceManifest.sources[key].absence.after.checkedAt='2025-01-01T00:00:00.000Z';
  if(invalid==='ids')input.sourceManifest.sources[key].workingId='invented';
  if(invalid==='empty-ids')input.sourceManifest.sources[key].workingId=null;
  const result=prepare(input);assert.equal(result.report.status,'blocked');assert.equal(result.report.checks.sourceIsolation,false);
  assert.ok(result.report.issues.some(row=>row.code==='invalid-absence-evidence'));
 }
});
test('un saldo numérico no habilita una apertura cuando la fuente se documentó como ausente',()=>{
 const input=fixture(),at=input.overview.sampledAt;
 input.sourceManifest.sources.desmin={available:false,status:'missing',expectedName:'sk-web-desmin.json',
  absence:{method:'exact-drive-name',before:{checkedAt:at,count:0},after:{checkedAt:at,count:0}}};
 const {candidate,report}=prepare(input);
 assert.equal(candidate.warehouses.find(row=>row.id==='desmin').available,false);
 assert.ok(!candidate.balances.some(row=>row.warehouseId==='desmin'));assert.equal(report.status,'blocked');
 assert.ok(report.issues.some(row=>row.code==='unproven-balance'));assert.ok(report.issues.some(row=>row.code==='unproven-warehouse'));
});
test('una lectura no disponible impide aperturas numéricas y no figura como fuente completa',()=>{
 const input=fixture();input.overview.warehouses.find(row=>row.id==='production').available=false;
 const {candidate,report}=prepare(input);
 assert.equal(report.status,'blocked');assert.equal(report.checks.allSourcesAvailable,false);
 assert.ok(!candidate.balances.some(row=>row.warehouseId==='production'));
 assert.ok(report.issues.some(row=>row.code==='unproven-balance'));
});
test('los activos de una bodega no verificada conservan la ficha y disponibilidad desconocida',()=>{
 for(const missing of [true,false]){
  const input=fixture(),at=input.overview.sampledAt;
  addAsset(input,{id:'af-unknown',criteriaId:'drill',clase:'Taladro',ubicacion:'Bodega Desmin',estado:'Operativo',minaPropietaria:'Sandra K.'});
  input.overview.warehouses.find(row=>row.id==='desmin').available=false;
  for(const row of input.overview.balances)if(row.warehouseId==='desmin')row.quantity=null;
  if(missing)input.sourceManifest.sources.desmin={available:false,status:'missing',expectedName:'sk-web-desmin.json',
   absence:{method:'exact-drive-name',before:{checkedAt:at,count:0},after:{checkedAt:at,count:0}}};
  const {candidate,report}=prepare(input),assignment=candidate.assetAssignments.find(row=>row.assetId==='af-unknown');
  assert.equal(assignment.available,null);assert.equal(assignment.warehouseId,'desmin');
  assert.deepEqual(candidate.assets[0],input.central.assets[0]);
  const difference=report.differences.find(row=>row.warehouseId==='desmin'&&row.itemId==='drill');
  assert.equal(difference.before,null);assert.equal(difference.after,null);assert.equal(difference.comparable,false);
  assert.ok(!candidate.balances.some(row=>row.warehouseId==='desmin'));assert.equal(report.status,'blocked');
 }
});
test('crea aperturas 6+4+3=13 y conserva historia por referencia sin mutar ni reconstruir movimientos',()=>{
 const input=fixture(),before=clone(input),{candidate,report}=prepare(input);
 assert.equal(report.status,'ready');assert.equal(report.applied,false);assert.equal(report.requiresApproval,true);assert.equal(sum(candidate),13);
 assert.ok(candidate.balances.every(row=>row.kind==='opening'&&row.sourceSnapshot.sampledAt===input.overview.sampledAt));
 assert.equal(candidate.transactions.length,0);assert.equal(candidate.blendingIncomes,undefined);assert.equal(candidate.blendingDeliveries,undefined);
 assert.equal(candidate.historyReferences.length,5);assert.equal(candidate.historyReferences[0].baselineFileId,'baseline-central');assert.equal(candidate.catalog[0].allowLoan,true);
 assert.ok(report.differences.every(row=>row.comparable&&row.difference===0));assert.deepEqual(input,before);
});
test('un traslado aplicado conserva total 13 y su identidad separada de las aperturas',()=>{
 const input=fixture();input.overview.balances[0].quantity=4;input.overview.balances[2].quantity=5;
 input.overview.transfers=[{id:'transfer',itemId:'tool',sourceWarehouseId:'plaza',destinationWarehouseId:'desmin',quantity:2,status:'received',occurredAt:input.overview.sampledAt}];
 const {candidate,report}=prepare(input);assert.equal(report.status,'ready');assert.equal(sum(candidate),13);assert.deepEqual(candidate.transfers,input.overview.transfers);assert.equal(candidate.transactions.length,0);
});
test('préstamo mantiene 11 disponibles y dos pendientes, nunca los vuelve a sumar al saldo',()=>{
 const input=fixture();input.overview.balances[0].quantity=4;
 input.overview.loans=[{id:'loan',itemId:'tool',warehouseId:'plaza',assetId:'',personId:'borrower',personName:'Responsable',quantity:2,loanedAt:input.overview.sampledAt}];
 const {candidate,report}=prepare(input);assert.equal(report.status,'ready');assert.equal(sum(candidate),11);assert.equal(candidate.loans[0].quantity,2);assert.equal(sum(candidate)+candidate.loans[0].quantity,13);
 assert.equal(report.checks.loansPreserved,true);assert.deepEqual(report.loanDifferences,[{id:'loan',before:2,after:2,difference:0,comparable:true,responsiblePreserved:true}]);
});
test('saldo desconocido bloquea la migración y no se convierte en cero',()=>{
 const input=fixture();input.overview.balances[1].quantity=null;input.overview.warehouses[1].available=false;
 const {candidate,report}=prepare(input);assert.equal(report.status,'blocked');assert.equal(candidate.balances.some(row=>row.warehouseId==='production'),false);
 assert.equal(report.unknownBalances[0].quantity,null);assert.equal(report.checks.balancesPreserved,false);assert.equal(report.differences.find(row=>row.warehouseId==='production').comparable,false);
});
test('tránsito exige revisión sin inventar recepción ni modificar total disponible',()=>{
 const input=fixture();input.overview.balances[0].quantity=4;
 input.overview.transfers=[{id:'transit',itemId:'tool',sourceWarehouseId:'plaza',destinationWarehouseId:'desmin',quantity:2,status:'in_transit',occurredAt:input.overview.sampledAt}];
 const {candidate,report}=prepare(input);assert.equal(report.status,'review');assert.equal(sum(candidate),11);assert.equal(candidate.transfers[0].quantity,2);assert.equal(report.applied,false);
});
test('activos conservan ficha completa, mina y marcación; su cantidad se deriva y no crea apertura editable',()=>{
 const input=fixture(),asset={id:'AF-1',criteriaId:'drill',clase:'Taladro',serial:'SERIAL-1',marcaActual:'ABC',mina:'Providencia',minaOrigen:'Sandra K',estado:'Operativo/a',ubicacion:'Bodega de Superficie',disponibleEntrega:'Sí',legacyFields:{serialAnterior:'OLD'}};
 addAsset(input,asset);const {candidate,report}=prepare(input);
 assert.equal(report.status,'ready');assert.deepEqual(candidate.assets,[asset]);assert.equal(candidate.balances.some(row=>row.itemId==='drill'),false);assert.equal(candidate.assetAssignments[0].warehouseId,'plaza');assert.equal(candidate.assetAssignments[0].available,true);
 assert.equal(report.checks.fixedAssetsUnchanged,true);assert.equal(candidate.catalog.find(row=>row.id==='drill').usesSerial,true);
});
test('una ubicación distinta del snapshot produce diferencias y bloquea en vez de corregir la mina o el saldo',()=>{
 const input=fixture(),asset={id:'AF-1',criteriaId:'drill',clase:'Taladro',serial:'S',mina:'Providencia',estado:'Operativo/a',ubicacion:'Producción'};
 addAsset(input,asset);const {candidate,report}=prepare(input);assert.equal(report.status,'blocked');assert.equal(candidate.assets[0].mina,'Providencia');assert.equal(candidate.assets[0].ubicacion,'Producción');
 assert.ok(report.differences.some(row=>row.isFixedAsset&&row.difference!==0));assert.ok(report.issues.some(row=>row.code==='balance-difference'));
});
test('duplicados de fichas se reportan y las versiones conflictivas nunca quedan listas',()=>{
 const input=fixture(),asset={id:'AF-1',criteriaId:'drill',clase:'Taladro',serial:'S',mina:'Providencia',estado:'Operativo/a',ubicacion:'Bodega de Superficie'};
 addAsset(input,asset);input.central.assets.push(clone(asset));const same=prepare(input);assert.equal(same.report.status,'review');assert.equal(same.report.duplicateAssets.length,1);assert.equal(same.candidate.assets.length,1);
 input.central.assets[1].serial='DIFFERENT';const conflict=prepare(input);assert.equal(conflict.report.status,'blocked');assert.equal(conflict.report.duplicateAssets[0].conflict,true);assert.equal(conflict.candidate.assets[0].serial,'S');
});
test('alias que apuntan a dos criterios impiden aprobar un catálogo ambiguo',()=>{
 const input=fixture();input.central.inventoryCriteria.push({id:'other',name:'Otra llave',unit:'Unidad'});input.overview.catalog.push({...input.overview.catalog[0],id:'other',name:'Otra llave',aliases:['tool','other']});
 const {report}=prepare(input);assert.equal(report.status,'blocked');assert.ok(report.issues.some(row=>row.code==='ambiguous-alias'));
});
test('un criterio original omitido del catálogo común bloquea una pérdida silenciosa',()=>{
 const input=fixture();input.central.inventoryCriteria.push({id:'missing',name:'Elemento sin saldo',unit:'Unidad'});
 const {report}=prepare(input);assert.equal(report.status,'blocked');assert.ok(report.issues.some(row=>row.code==='omitted-criterion'));
});
test('un histórico compactado exige conservar la referencia completa a su copia SQLite',()=>{
 const input=fixture();input.central.historyState={version:1,epoch:2};
 const missing=prepare(input);assert.equal(missing.report.status,'blocked');assert.ok(missing.report.issues.some(row=>row.code==='missing-central-history'));
 input.sourceManifest.histories={central:{sourceId:'sqlite-original',baselineId:'sqlite-baseline',workingId:'sqlite-working',sha256:'sqlite-baseline-hash',sourceSha256:'sqlite-source-hash'}};
 const retained=prepare(input);assert.equal(retained.report.status,'ready');assert.deepEqual(retained.candidate.historyReferences[0].archive,input.sourceManifest.histories.central);assert.equal(retained.candidate.transactions.length,0);
});
test('custodia heredada entre bodegas conserva la advertencia y nunca queda lista automáticamente',()=>{
 const input=fixture();input.overview.warnings=['El préstamo antiguo está incorporado en Producción. Revisa su custodia.'];
 const {report}=prepare(input);assert.equal(report.status,'review');assert.ok(report.issues.some(row=>row.code==='legacy-custody'));
});
test('un manifiesto de producción o IDs compartidos bloquean el candidato',()=>{
 const input=fixture();input.sourceManifest.mode='production';assert.equal(prepare(input).report.status,'blocked');
 input.sourceManifest.mode='test';input.sourceManifest.sources.central.workingId=input.sourceManifest.sources.central.sourceId;
 const result=prepare(input);assert.equal(result.report.status,'blocked');assert.equal(result.report.checks.sourceIsolation,false);
});
test('la consulta marcada debe corresponder al laboratorio del manifiesto',()=>{
 for(const marker of [{environment:'test',labId:'another-lab'},{environment:'test'},{labId:'lab-1'}]){
  const input=fixture();Object.assign(input.overview,marker);
  const result=prepare(input);assert.equal(result.report.status,'blocked');
  assert.ok(result.report.issues.some(row=>row.code==='wrong-laboratory-overview'));
 }
 const input=fixture();Object.assign(input.overview,{environment:'test',labId:input.sourceManifest.id});
 assert.equal(prepare(input).report.status,'ready');
});
test('el mismo código ejecuta en Apps Script sin module, require ni APIs de Node',()=>{
 const ctx=vm.createContext({input:fixture()});vm.runInContext(fs.readFileSync(require.resolve('./migracion.cjs'),'utf8'),ctx);
 const result=clone(vm.runInContext('prepararMigracionInventarioPrueba_(input)',ctx));assert.equal(result.report.status,'ready');assert.equal(result.candidate.schema,'unified-inventory-v1');
});
