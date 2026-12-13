const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const clone=value=>JSON.parse(JSON.stringify(value));
const stamp='2026-12-13T18:00:00.000Z',today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bogota'}).format(new Date());
const tool={id:'tool',name:'Llave',unit:'Unidad',allowLoan:true};
const book=quantity=>({incomes:[],consumptions:[],warehouseMovements:quantity?[{id:'opening-'+quantity,itemId:'tool',kind:'opening',quantity,delta:quantity,revision:1,status:'synced',createdAt:stamp}]:[],warehouseRevision:quantity?1:0});
function runtime(change={}){
 const rows=new Map([
  ['sk-web-central.json',{inventoryCriteria:[tool],inventoryStock:[{id:'stock-tool',itemId:'tool',quantity:6,updatedAt:stamp}],assets:[],personal:[{id:'admin-person',documento:'100',nombre:'Administrador'},{id:'borrower',documento:'200',nombre:'Responsable'}],blendingDeliveries:[],blendingIncomes:[],updatedAt:stamp}],
  ['sk-web-production.json',book(4)],['sk-web-desmin.json',book(3)],['sk-web-obras.json',book(0)],['sk-web-selectivos.json',book(0)]
 ]);
 for(const [name,value] of Object.entries(change))rows.set(name,clone(value));
 const properties=new Map([
  ['SK_PRODUCTION_WAREHOUSE',JSON.stringify({enabled:true,transferStartAt:''})],['SK_AUTH_SECRET','test-secret'],
  ['SK_ADMIN_USERS',JSON.stringify([{id:'root',username:'root',role:'owner',enabled:true,personId:'admin-person',document:'100'},{id:'assistant',username:'assistant',role:'assistant',enabled:true,personId:'admin-person',document:'100'}])]
 ]);
 const reads=new Map();let held=false;
 const forbidden=()=>{throw Error('La consulta intentó escribir o recuperar datos');};
 const file=name=>({getId:()=>name,getBlob:()=>{assert.equal(held,true);reads.set(name,(reads.get(name)||0)+1);return{getDataAsString:()=>JSON.stringify(rows.get(name))};},setContent:forbidden});
 const ctx=vm.createContext({console,Date,Map,Set,Utilities:{formatDate:()=>today,
  base64DecodeWebSafe:value=>Buffer.from(value,'base64url'),base64EncodeWebSafe:value=>Buffer.from(value).toString('base64url'),
  newBlob:value=>({getDataAsString:()=>Buffer.from(value).toString()}),computeHmacSha256Signature:(value,key)=>crypto.createHmac('sha256',key).update(value).digest()},
  LockService:{getScriptLock:()=>({waitLock(){assert.equal(held,false);held=true;},releaseLock(){assert.equal(held,true);held=false;},hasLock:()=>held})},
  PropertiesService:{getScriptProperties:()=>({getProperty:key=>properties.get(key)||null,setProperty:forbidden,deleteProperty:forbidden})},
  CacheService:{getScriptCache:forbidden},DriveApp:{getFilesByName:name=>{let read=false;return{hasNext:()=>!read&&rows.has(name),next:()=>{read=true;return file(name);}};},getFileById:forbidden,createFile:forbidden}});
 vm.runInContext(fs.readFileSync('backend/apps-script/Code.gs','utf8'),ctx);
 vm.runInContext(fs.readFileSync('backend/apps-script/OperacionHistorial.gs','utf8'),ctx);
 ctx.json_=clone;ctx.productionImportPlaza_=forbidden;ctx.productionRecoverBridge_=forbidden;ctx.writeFile_=forbidden;ctx.productionSaveData_=forbidden;
 const token=(username='root',role='owner')=>{const payload=username+'|'+role+'|'+(Date.now()+3600000);return Buffer.from(payload).toString('base64url')+'.'+crypto.createHmac('sha256','test-secret').update(payload).digest('base64url');};
 const call=(value=token())=>ctx.doPost({postData:{contents:JSON.stringify({action:'adminInventoryOverviewV1',token:value})}});
 return {ctx,rows,reads,properties,call,token,privateSnapshot:()=>clone(ctx.inventoryOverviewSnapshot_())};
}
const quantity=(result,warehouse,item='tool')=>result.balances.find(row=>row.warehouseId===warehouse&&row.itemId===item)?.quantity;
const total=(result,item='tool')=>result.balances.filter(row=>row.itemId===item).reduce((sum,row)=>sum+row.quantity,0);
const transfer=(id,extra={})=>({id,itemId:'tool',quantity:2,exitKind:'warehouse',destinationWarehouseId:'desmin',deliveryType:'TRASLADO A BODEGAS',destination:'Bodega DESMIN',syncState:'synced',createdAt:stamp,...extra});

test('consulta un catálogo único y 6 + 4 + 3 disponibles sin escribir y leyendo cada fuente una vez',()=>{
 const r=runtime(),before=clone([...r.rows]),result=r.call();
 assert.equal(result.ok,true);assert.equal(result.protocol,'inventory-overview-v1');
 assert.deepEqual(result.catalog.map(row=>row.id),['tool']);
 assert.equal(quantity(result,'plaza'),6);assert.equal(quantity(result,'production'),4);assert.equal(quantity(result,'desmin'),3);assert.equal(total(result),13);
 assert.deepEqual([...r.reads.values()],[1,1,1,1,1]);assert.deepEqual([...r.rows],before);assert.deepEqual(result.warnings,[]);
});
test('trasladar dos unidades conserva 13 y un traslado aún no incorporado se muestra separado',()=>{
 const r=runtime(),central=r.rows.get('sk-web-central.json');central.inventoryStock[0].quantity=4;central.blendingDeliveries=[transfer('transfer-1')];
 const pending=r.call();assert.equal(total(pending),11);assert.equal(pending.transfers[0].quantity,2);assert.equal(pending.transfers[0].status,'in_transit');assert.equal(total(pending)+pending.transfers[0].quantity,13);
 const desmin=r.rows.get('sk-web-desmin.json');desmin.warehouseMovements.push({id:'plaza-transfer-1',kind:'transfer_in',itemId:'tool',quantity:2,delta:2,revision:2,status:'synced',sourceDeliveryId:'transfer-1',createdAt:stamp});
 const received=r.call();assert.equal(total(received),13);assert.equal(quantity(received,'desmin'),5);assert.equal(received.transfers.length,1);assert.equal(received.transfers[0].status,'received');
});
test('préstamos salen de disponibles: 11 en bodegas y dos pendientes con responsable',()=>{
 const r=runtime(),central=r.rows.get('sk-web-central.json');central.inventoryStock[0].quantity=4;central.blendingDeliveries=[{id:'loan',itemId:'tool',quantity:2,deliveryType:'PRÉSTAMO',recipientId:'borrower',destination:'Socavón',createdAt:stamp,syncState:'synced'}];
 const result=r.call();assert.equal(total(result),11);assert.equal(result.loans.length,1);assert.equal(result.loans[0].quantity,2);assert.equal(result.loans[0].personName,'Responsable');assert.equal(result.loans[0].warehouseId,'plaza');
});
test('un reintegro parcial de una bodega conserva solo la cantidad aún prestada',()=>{
 const r=runtime(),production=r.rows.get('sk-web-production.json');
 production.warehouseMovements.push({id:'loan-p',kind:'loan',itemId:'tool',quantity:2,delta:-2,status:'synced',personId:'borrower',revision:2,createdAt:stamp},{id:'return-p',kind:'return',loanId:'loan-p',itemId:'tool',quantity:1,delta:1,status:'synced',revision:3,createdAt:stamp});
 const result=r.call();assert.equal(quantity(result,'production'),3);assert.equal(result.loans[0].quantity,1);assert.equal(total(result)+result.loans[0].quantity,13);
});
test('un puente hacia Plaza no se recupera durante la consulta ni se cuenta dos veces',()=>{
 const r=runtime(),production=r.rows.get('sk-web-production.json');
 production.warehouseMovements.push({id:'out',kind:'transfer_out',itemId:'tool',quantity:2,delta:-2,status:'synced',bridgePending:true,revision:2,createdAt:stamp});
 const pending=r.call();assert.equal(total(pending),11);assert.equal(pending.transfers[0].status,'in_transit');
 const central=r.rows.get('sk-web-central.json');central.inventoryStock[0].quantity=8;central.blendingIncomes.push({id:'production-out',itemId:'tool',quantity:2,syncState:'synced',createdAt:stamp});
 const applied=r.call();assert.equal(total(applied),13);assert.equal(applied.transfers[0].status,'received');assert.equal(production.warehouseMovements.at(-1).bridgePending,true);
});
test('fuentes ausentes son desconocidas, nunca saldo cero',()=>{
 const r=runtime();r.rows.delete('sk-web-production.json');const result=r.call();
 assert.equal(result.ok,true);assert.equal(quantity(result,'production'),null);assert.equal(result.warehouses.find(row=>row.id==='production').available,false);assert.match(result.warnings.join(' '),/No se encontró.*Producción/);
});
test('una base histórica inválida se informa como desconocida y no se reemplaza por cero',()=>{
 const r=runtime();r.rows.get('sk-web-desmin.json').historyWarehouseBase='invalid';const result=r.call();
 assert.equal(quantity(result,'desmin'),null);assert.equal(result.warehouses.find(row=>row.id==='desmin').available,false);assert.match(result.warnings.join(' '),/histórica.*DESMIN/);
});
test('la custodia de préstamos heredados entre bodegas exige revisión antes de consolidar',()=>{
 const r=runtime(),central=r.rows.get('sk-web-central.json'),production=r.rows.get('sk-web-production.json');
 central.inventoryStock[0].quantity=4;central.blendingDeliveries.push(transfer('loan-to-production',{deliveryType:'PRÉSTAMO',destinationWarehouseId:'production',destination:'Producción',recipientId:'borrower'}));
 production.warehouseMovements.push({id:'plaza-loan-to-production',itemId:'tool',kind:'transfer_in',sourceLoan:true,sourceDeliveryId:'loan-to-production',quantity:2,delta:2,status:'synced',revision:2});
 const result=r.call();assert.equal(quantity(result,'production'),null);assert.equal(result.loans[0].quantity,2);assert.match(result.warnings.join(' '),/custodia/);
});
test('solo administradores acceden y una cuenta desactivada en Personal no obtiene el snapshot',()=>{
 const r=runtime();assert.equal(r.call(r.token('assistant','assistant')).ok,false);assert.deepEqual([...r.reads.keys()],['sk-web-central.json']);
 r.rows.get('sk-web-central.json').personal[0].active=false;
 const denied=r.call();assert.equal(denied.ok,false);assert.match(denied.error,/no tiene acceso/);assert.equal(r.call('altered-token').ok,false);
});
test('la función privada devuelve objeto para migración en editor sin ContentService',()=>{
 const r=runtime(),result=r.privateSnapshot();assert.equal(result.protocol,'inventory-overview-v1');assert.equal(total(result),13);
});
test('los alias de repuestos comparten una sola fila y saldo de Producción',()=>{
 const r=runtime(),central=r.rows.get('sk-web-central.json'),production=r.rows.get('sk-web-production.json');
 const a={id:'spare-a',name:'Pieza YT29',isYtSpare:true,spareEquipment:'YT29',productionPartId:'legacy-part'},b={...a,id:'spare-b'};
 central.inventoryCriteria.push(a,b);central.parts=[{id:'legacy-part',clase:'YT',detalle:'29',nombre:'Pieza'}];
 production.incomes=[{id:'initial',kind:'initial',partId:'legacy-part',origen:'YT29',cantidad:10,fechaISO:today}];production.consumptions=[{id:'use',partId:'spare-b',origen:'YT29',cantidad:2,fechaISO:today}];
 const result=r.call();assert.equal(result.ok,true);assert.deepEqual(result.catalog.filter(row=>row.isYtSpare).map(row=>row.id),['spare-a']);assert.equal(quantity(result,'production','spare-a'),8);assert.equal(result.balances.some(row=>row.itemId==='spare-b'),false);
});
test('las bases archivadas y un movimiento restaurado conservan su saldo sin sumarlo otra vez',()=>{
 const r=runtime(),desmin=r.rows.get('sk-web-desmin.json');desmin.warehouseMovements=[{id:'restored',itemId:'tool',kind:'income',delta:2,quantity:2,revision:4,status:'synced'}];
 desmin.historyState={version:1,warehouseBaseRevision:4};desmin.historyWarehouseBase={$tool:3};desmin.historyReceipts={warehouseMovements:{$restored:{v:'known',e:2}}};
 const result=r.call();assert.equal(quantity(result,'desmin'),3);assert.equal(total(result),13);
});
test('activos: identidad única, ubicación y disponibilidad; préstamos, bajas, daños y tránsito no se suman',()=>{
 const r=runtime(),central=r.rows.get('sk-web-central.json');central.inventoryCriteria.push({id:'drill',name:'Taladro',isFixedAsset:true});
 const asset=(id,extra={})=>({id,criteriaId:'drill',clase:'Taladro',estado:'Operativo/a',ubicacion:'Bodega de Superficie',mina:'Sandra K',...extra});
 central.assets=[asset('one'),asset('one'),asset('production',{ubicacion:'Producción'}),asset('loan'),asset('repair',{estado:'En reparación'}),asset('retired',{estado:'Dado de baja'}),asset('lost',{estado:'Extraviado/a'}),asset('transit',{ubicacion:'Bodega DESMIN'})];
 central.blendingDeliveries=[{id:'asset-loan',itemId:'drill',assetId:'loan',quantity:1,deliveryType:'PRÉSTAMO',recipientId:'borrower',destination:'Socavón',syncState:'synced',createdAt:stamp},transfer('asset-transfer',{itemId:'drill',assetId:'transit',quantity:1})];
 const before=clone(central.assets),result=r.call();assert.equal(result.ok,true);assert.equal(quantity(result,'plaza','drill'),1);assert.equal(quantity(result,'production','drill'),1);assert.equal(quantity(result,'desmin','drill'),0);assert.equal(total(result,'drill'),2);assert.deepEqual(central.assets,before);assert.equal(result.loans[0].assetId,'loan');
});
