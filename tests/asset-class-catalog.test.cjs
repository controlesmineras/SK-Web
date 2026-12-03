const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const {randomUUID}=require('node:crypto');
const {IDBFactory}=require('fake-indexeddb');

test('la clase del catálogo queda disponible para registrar activos y sincronizar',async()=>{
  const indexedDB=new IDBFactory();
  const db=await new Promise((resolve,reject)=>{
    const open=indexedDB.open('catalogo',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('inventoryCriteria',{keyPath:'id'});
    open.onsuccess=()=>resolve(open.result);
    open.onerror=()=>reject(open.error);
  });
  const all=store=>new Promise((resolve,reject)=>{
    const read=db.transaction(store).objectStore(store).getAll();
    read.onsuccess=()=>resolve(read.result);
    read.onerror=()=>reject(read.error);
  });
  const seed=db.transaction('inventoryCriteria','readwrite');
  const table=seed.objectStore('inventoryCriteria');
  table.add({id:'viejo',CI_ELEMENTO:'Bomba',CI_ES_A_FIJO:'Sí'});
  table.add({id:'comun',name:'Tornillo',secondaryName:'Perno'});
  table.add({id:'retirado',name:'Archivado',isFixedAsset:true,active:false});
  const events=[];
  let admin=true;
  const window={
    SKAdminAuth:{isAdmin:()=>admin},
    addEventListener(){},dispatchEvent:event=>events.push(event.type)
  };
  const document={querySelector:()=>null};
  const ctx=vm.createContext({window,document,all,db,Event});
  const readScript=file=>readFileSync(join(__dirname,'..',file),'utf8');
  vm.runInContext(readScript('asset-admin-ui.js'),ctx);
  vm.runInContext(readScript('inventory-admin.js').replace('window.SKInventoryAdmin={mount','window.SKInventoryAdmin={saveClassCriterion,mount'),ctx);
  const inventory=window.SKInventoryAdmin,catalog=window.SKAssetAdminUI;
  const item=name=>({id:randomUUID(),name,unit:'Unidad',isFixedAsset:true,usesSerial:true,syncState:'pending'});
  const attempts=await Promise.allSettled([inventory.saveClassCriterion(item('Cámara térmica')),inventory.saveClassCriterion(item('CAMARA TERMICA'))]);
  assert.deepEqual(attempts.map(result=>result.status),['fulfilled','rejected']);
  assert.match(attempts[1].reason.message,/ya está utilizado/);
  await assert.rejects(inventory.openNewClass(' perno '),/Tornillo/);
  await assert.rejects(inventory.saveClassCriterion({...item('Equipo'),secondaryName:'Perno'}),/Tornillo/);
  await assert.rejects(inventory.openNewClass('  '),/nombre/);
  admin=false;
  await assert.rejects(inventory.openNewClass('Nueva clase'),/administrador/);
  await assert.rejects(inventory.saveClassCriterion(item('Nueva clase')),/administrador/);
  const classes=Array.from(await catalog.activeClassCriteria());
  assert.deepEqual(classes.map(row=>row.name),['Bomba','Cámara térmica']);
  assert.equal(classes[1].usesSerial,true);
  assert.equal(classes[1].syncState,'pending');
  assert.deepEqual(events,['skweb-local-change']);
  db.close();
});
