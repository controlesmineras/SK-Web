const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {placement,locationPatch,locationSummary}=require('../inspection-location.js');
const history=require('../asset-history.js');
const window={SKAssetHistory:history};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../asset-record-rules.js'),'utf8'),{window});
const rules=window.SKAssetRules;

test('el campo resume la mina y el sitio y omite el separador cuando solo se conoce el destino',()=>{
 assert.equal(locationSummary('Sandra K','Socavón, Nivel 4, Corte 370'),'Mina Sandra K. - Nivel 4, corte 370');
 assert.equal(locationSummary('Segovia',''),'Segovia');
 assert.equal(locationSummary('Providencia','Plaza Blending'),'Mina Providencia - Plaza Blending');
 assert.equal(locationSummary('','Socavón'),'Socavón');
 assert.equal(locationSummary('',''),'Seleccionar ubicación');
});

test('la pantalla separa el destino de fuera de mina de los detalles del socavón',()=>{
 for(const [ubicacion,mine] of [['Mina Sandra K','Sandra K'],['Mina Providencia','Providencia'],['A Segovia','Segovia']]){
  assert.deepEqual(placement({ubicacion},rules,history),{minaActual:mine,ubicacion:'',locationWarehouse:''});
 }
 assert.deepEqual(placement({mina:'Providencia',minaActual:'Sandra K',ubicacion:'Socavón',nivel:'4',corteLugar:'380w'},rules,history),{
  minaActual:'Sandra K',ubicacion:'Socavón, Nivel 4, Corte 380w',locationWarehouse:''
 });
 assert.equal(placement({mina:'Providencia',ubicacion:'Patio anterior'},rules,history).minaActual,'');
});

test('la pantalla recupera Bodega y su nombre desde una ficha compatible con inventario antiguo',()=>{
 const structured={minaActual:'Sandra K',locationWarehouseId:'plaza',locationWarehouse:'Bodega renombrada'};
 assert.deepEqual(placement({...structured,ubicacion:'Bodega de Superficie'},rules,history),{
  minaActual:'Sandra K',ubicacion:'Bodega',locationWarehouse:'Bodega renombrada'
 });
 assert.equal(placement({...structured,ubicacion:'Socavón'},rules,history).locationWarehouse,'');
 assert.deepEqual(placement({ubicacion:'Bodega de Superficie'},rules,history),{
  minaActual:'Sandra K',ubicacion:'Bodega',locationWarehouse:'Plaza Blending'
 });
 assert.equal(rules.custody({ubicacion:'DESMIN · Nivel 5'}).warehouse,'');
 assert.equal(rules.custody({ubicacion:'Operación',areaActual:'Producción',minaActual:'Sandra K'}).warehouse,'');
 assert.equal(rules.custody({ubicacion:'Inventario de Producción'}).warehouse,'');
});

test('los cambios de ubicación validan y guardan la bodega de la mina seleccionada',()=>{
 const catalog={locationMines:()=>['Sandra K','Segovia'],locationWarehouses:mine=>mine==='Sandra K'?['Bodega renombrada']:['Taller'],
  locationWarehouseId:(mine,name)=>mine==='Sandra K'&&name==='Bodega renombrada'?'plaza':''};
 const place={minaActual:'Sandra K',ubicacion:'Bodega',locationWarehouse:'Bodega renombrada'};
 assert.deepEqual(locationPatch(place,catalog),{...place,locationVersion:2,locationWarehouseId:'plaza'});
 assert.throws(()=>locationPatch({...place,minaActual:''},catalog),/mina/);
 assert.throws(()=>locationPatch({...place,locationWarehouse:''},catalog),/bodega/);
 assert.throws(()=>locationPatch({...place,minaActual:'Segovia'},catalog),/bodega/);
 const general={minaActual:'Segovia',ubicacion:'',locationWarehouse:''};
 assert.deepEqual(locationPatch(general,catalog),{...general,locationVersion:2,locationWarehouseId:''});
 const tunnel={minaActual:'Segovia',ubicacion:'Socavón, Nivel 4, Corte 370',locationWarehouse:''};
 assert.deepEqual(locationPatch(tunnel,catalog),{...tunnel,locationVersion:2,locationWarehouseId:''});
});

test('la ubicación heredada reconoce un destino documentado y conserva el detalle disponible',()=>{
 const actual=rules.custody({mina:'Sandra K',ubicacion:'Providencia · Socavón, Nivel 4, Corte 370'});
 assert.equal(actual.mine,'Providencia');
 assert.equal(actual.detail,'Socavón, Nivel 4, Corte 370');
 assert.equal(actual.differentMine,true);
 assert.equal(rules.custody({mina:'Providencia',ubicacion:'Inventario de Producción'}).mine,'');
});

test('el catálogo de bodegas conserva la identidad de la bodega renombrada y separa cada mina',async()=>{
 const {IDBFactory}=require('fake-indexeddb');
 const db=await new Promise((resolve,reject)=>{
  const open=new IDBFactory().open('catalogo',1);
  open.onupgradeneeded=()=>open.result.createObjectStore('inventoryCriteria',{keyPath:'id'});
  open.onsuccess=()=>resolve(open.result);
  open.onerror=()=>reject(open.error);
 });
 let master=true;
 const window={SKAssetRules:rules,SKAdminAuth:{canManageCriteria:()=>master},dispatchEvent(){}};
 const document={querySelector:()=>null,currentScript:{hasAttribute:()=>true}};
 const source=fs.readFileSync(path.join(__dirname,'../form-option-catalog.js'),'utf8')
  .replace('window.SKFormOptions={','window.SKFormOptions={changeOption,');
 vm.runInNewContext(source,{window,document,db,Event,CustomEvent});
 const catalog=window.SKFormOptions;
 assert.deepEqual([...catalog.locationWarehouses('Sandra K')],['Plaza Blending','Producción Nivel 4 N.']);
 assert.deepEqual([...catalog.locationWarehouses('Segovia')],[]);
 await catalog.changeOption('location.warehouse.sandra k','Producción Nivel 4 N.','Bodega del nivel cuatro');
 assert.equal(catalog.locationWarehouseId('Sandra K','Bodega del nivel cuatro'),'production');
 assert.equal(catalog.locationWarehouseName('Sandra K','production'),'Bodega del nivel cuatro');
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../asset-record-rules.js'),'utf8'),{window});
 assert.deepEqual(placement({ubicacion:'Producción'},window.SKAssetRules),{
  minaActual:'Sandra K',ubicacion:'Bodega',locationWarehouse:'Bodega del nivel cuatro'
 });
 assert.equal(window.SKAssetRules.custody({ubicacion:'Producción',locationWarehouse:'Nombre histórico',locationWarehouseId:'production'}).warehouse,'Nombre histórico');
 assert.equal(catalog.locationWarehouseId('Segovia','Bodega del nivel cuatro'),'');
 assert.deepEqual([...catalog.locationWarehouses('Sandra K')],['Plaza Blending','Bodega del nivel cuatro']);
 await catalog.changeOption('location.warehouse.segovia',null,'Taller central');
 await assert.rejects(catalog.changeOption('location.warehouse.segovia',null,'TALLER CENTRAL'),/ya existe/);
 await catalog.changeOption('location.warehouse.segovia','Taller central',null);
 assert.deepEqual([...catalog.locationWarehouses('Segovia')],[]);
 await catalog.changeOption('asset.owner',null,'Mina del Sur');
 await catalog.changeOption('location.warehouse.mina del sur',null,'Depósito');
 assert.deepEqual([...catalog.locationWarehouses('Mina del Sur')],['Depósito']);
 master=false;
 await assert.rejects(catalog.changeOption('location.warehouse.segovia',null,'Otra'),/administrador maestro/);
 db.close();
});
