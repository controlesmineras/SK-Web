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
  const events=[],schedules=[];
  let admin=true;
  const window={
    SKAdminAuth:{isAdmin:()=>admin},
    skSyncApi:{schedule:delay=>schedules.push(delay)},
    addEventListener(){},dispatchEvent:event=>events.push(event.type)
  };
  const document={querySelector:()=>null};
  const mark=()=>({id:randomUUID(),createdAt:'2026-12-03',updatedAt:'2026-12-03',syncState:'pending'});
  const script=readFileSync(join(__dirname,'../asset-admin-ui.js'),'utf8');
  vm.runInNewContext(script,{window,document,all,db,mark,Event});
  const catalog=window.SKAssetAdminUI;
  const attempts=await Promise.allSettled([catalog.addClass('  Cámara   térmica '),catalog.addClass('CAMARA TERMICA')]);
  assert.deepEqual(attempts.map(result=>result.status),['fulfilled','rejected']);
  assert.match(attempts[1].reason.message,/ya está registrado/);
  await assert.rejects(catalog.addClass(' perno '),/Tornillo/);
  await assert.rejects(catalog.addClass('  '),/nombre/);
  admin=false;
  await assert.rejects(catalog.addClass('Nueva clase'),/administrador/);
  const classes=Array.from(await catalog.activeClassCriteria());
  assert.deepEqual(classes.map(row=>row.name),['Bomba','Cámara térmica']);
  const added=classes[1];
  assert.equal(added.unit,'Unidad');
  assert.equal(added.isFixedAsset,true);
  assert.equal(added.syncState,'pending');
  assert.deepEqual(events,['skweb-local-change','skweb-inventory-refresh']);
  assert.equal(schedules.length,1);
  db.close();
});
