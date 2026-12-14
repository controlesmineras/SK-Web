'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {WAREHOUSE_IDS,validateOverview,inventoryRows,prepareImport}=require('../lib/data.cjs');

const makeItem=(id,name,extra={})=>({id,name,unit:'Unidad',isFixedAsset:false,isYtSpare:false,fractionable:false,spareEquipment:'',...extra});
function snapshot(){
  const catalog=[makeItem('tool-1','Llave, ajustable'),makeItem('cable-1','Cable',{fractionable:true,unit:'Metro'}),
    makeItem('part-1','Repuesto YT 29',{isYtSpare:true,spareEquipment:'YT29'}),makeItem('asset-1','Taladro',{isFixedAsset:true})];
  return {ok:true,protocol:'inventory-overview-v1',sampledAt:'2026-12-13T22:00:00.000Z',
    warehouses:WAREHOUSE_IDS.map(id=>({id,label:{plaza:'Plaza Blending',production:'Producción',desmin:'DESMIN',obras:'Obras Civiles',selectivos:'Selectivos'}[id],enabled:true})),
    catalog,balances:catalog.flatMap(item=>WAREHOUSE_IDS.map((warehouseId,index)=>({itemId:item.id,warehouseId,quantity:index===0?4:0,stockRevision:'r-'+warehouseId,integerOnly:!item.fractionable}))),
    loans:[{id:'loan1',itemId:'tool-1',warehouseId:'plaza',assetId:'',personId:'person1',personName:'Andrea',quantity:2,loanedAt:'2026-12-12T15:00:00Z'}],transfers:[],warnings:[]};
}

test('available inventory excludes outstanding loans and searches without changing source data',()=>{
  const data=snapshot(),before=structuredClone(data),rows=inventoryRows(data);
  assert.equal(rows.find(row=>row.itemId==='tool-1').totalAvailable,4);
  assert.equal(rows.find(row=>row.itemId==='tool-1').loanedQuantity,2);
  assert.equal(rows.find(row=>row.itemId==='tool-1').quantities.production,0);
  assert.deepEqual(inventoryRows(data,{kind:'spares'}).map(row=>row.itemId),['part-1']);
  assert.deepEqual(inventoryRows(data,{search:'taladro',kind:'fixed'}).map(row=>row.itemId),['asset-1']);
  assert.deepEqual(data,before);
});

test('missing balance or warehouse remains unknown rather than becoming zero',()=>{
  const data=snapshot();data.balances=data.balances.filter(row=>row.warehouseId!=='desmin');
  data.warehouses=data.warehouses.filter(row=>row.id!=='desmin');
  const row=inventoryRows(data)[0];assert.equal(row.quantities.desmin,null);assert.equal(row.totalAvailable,null);assert.equal(row.quantities.production,0);
  const missing=prepareImport('itemId;bodega;cantidadFisica\ntool-1;desmin;0',data);
  assert.equal(missing.valid,false);assert.match(missing.errors[0].message,/bodega/);
  assert.throws(()=>validateOverview(null),/copia válida/);assert.throws(()=>inventoryRows(null),/copia válida/);
  assert.equal(prepareImport('itemId;bodega;cantidadFisica\ntool-1;plaza;0',null).valid,false);
});

test('overview validation rejects duplicate balances, malformed quantities and unknown warehouses',()=>{
  for(const mutate of [data=>data.balances.push({...data.balances[0]}),data=>data.balances[0].quantity='0',data=>data.warehouses[0].id='unknown']){
    const data=snapshot();mutate(data);assert.throws(()=>validateOverview(data));
  }
  const data=snapshot();data.catalog[0].active=false;
  assert.equal(inventoryRows(data).some(row=>row.itemId==='tool-1'),false);
});

test('CSV with BOM, semicolon, quoted exact names and decimal comma prepares a review without operation IDs',()=>{
  const data=snapshot(),before=structuredClone(data);
  const result=prepareImport('\uFEFFitemId;bodega;cantidadFisica;nombre\r\n"Llave, ajustable";"Plaza Blending";0;"Nombre informativo"\r\ncable-1;production;"2,5";Cable\r\n',data);
  assert.equal(result.valid,true);assert.equal(result.rows.length,2);assert.equal(result.sampledAt,data.sampledAt);
  assert.deepEqual(result.rows[0],{itemId:'tool-1',warehouseId:'plaza',name:'Llave, ajustable',quantity:0,observedQuantity:4,stockRevision:'r-plaza'});
  assert.equal(result.rows[1].quantity,2.5);assert.equal(result.protocol,'inventory-import-v1');assert.deepEqual(data,before);
  assert.ok(result.rows.every(row=>!Object.hasOwn(row,'id')&&!Object.hasOwn(row,'operationId')));
});

test('comma CSV accepts escaped quotes and multiline informational names without losing row numbers',()=>{
  const data=snapshot();data.catalog[0].name='Llave "especial", grande';
  const result=prepareImport('itemId,bodega,cantidadFisica,nombre\n"Llave ""especial"", grande",plaza,3,"Texto\nsegunda línea"\nunknown,plaza,1,Otra',data);
  assert.equal(result.valid,false);assert.equal(result.rows[0].quantity,3);
  assert.equal(result.errors[0].line,4);assert.match(result.errors[0].message,/exacto/);
});

test('CSV rejects mixed separators, broken quotes and duplicate or unsupported headers',()=>{
  for(const csv of ['itemId;bodega;cantidadFisica\ntool-1,plaza,3','itemId,bodega,cantidadFisica\n"tool-1,plaza,3',
    'itemId;bodega;cantidadFisica;cantidadFisica\ntool-1;plaza;2;3','itemId;bodega;cantidadFisica;operationId\ntool-1;plaza;2;fake']){
    const result=prepareImport(csv,snapshot());assert.equal(result.valid,false);assert.ok(result.errors.length);
  }
  assert.equal(prepareImport('',snapshot()).valid,false);
  assert.equal(prepareImport('itemId;bodega;cantidadFisica',snapshot()).valid,false);
});

test('duplicate item and warehouse rows resolve across exact names and IDs and neither count is kept',()=>{
  const result=prepareImport('itemId;bodega;cantidadFisica\ntool-1;plaza;3\n"Llave, ajustable";"Plaza Blending";4',snapshot());
  assert.equal(result.valid,false);assert.equal(result.rows.length,0);assert.deepEqual(result.errors.map(row=>row.line),[2,3]);
  assert.ok(result.errors.every(row=>/repetidos/.test(row.message)));
});

test('CSV quantities reject negatives, invalid numbers, fractions for whole items and excessive values',()=>{
  for(const quantity of ['-1','1.2','1e3','NaN','Infinity','1 000','1.000,50','1000000001']){
    const result=prepareImport('itemId;bodega;cantidadFisica\ntool-1;plaza;'+quantity,snapshot());assert.equal(result.valid,false,quantity);
  }
  assert.equal(prepareImport('itemId;bodega;cantidadFisica\ncable-1;plaza;0.125',snapshot()).valid,true);
  assert.equal(prepareImport('itemId;bodega;cantidadFisica\npart-1;production;0.5',snapshot()).valid,false);
});

test('CSV excludes fixed and inactive elements, unknown names and ambiguous exact names',()=>{
  const data=snapshot();data.catalog.push(makeItem('inactive','Retirado',{active:false}),makeItem('ambiguous-a','Mismo nombre'),makeItem('ambiguous-b','Mismo nombre'));
  for(const identity of ['asset-1','inactive','taladro','Llave ajustable','Mismo nombre','unknown']){
    const result=prepareImport('itemId;bodega;cantidadFisica\n'+identity+';plaza;1',data);assert.equal(result.valid,false,identity);
  }
  assert.match(prepareImport('itemId;bodega;cantidadFisica\nMismo nombre;plaza;1',data).errors[0].message,/ambiguo/);
});

test('CSV requires an enabled warehouse and a known balance revision, including known zero',()=>{
  const data=snapshot();data.balances=data.balances.filter(row=>row.itemId!=='tool-1'||row.warehouseId!=='production');
  assert.match(prepareImport('itemId;bodega;cantidadFisica\ntool-1;production;0',data).errors[0].message,/No se conoce el saldo/);
  data.warehouses.find(row=>row.id==='desmin').enabled=false;
  assert.match(prepareImport('itemId;bodega;cantidadFisica\ntool-1;desmin;0',data).errors[0].message,/no está habilitada/);
  data.balances.find(row=>row.itemId==='tool-1'&&row.warehouseId==='plaza').stockRevision=null;
  assert.match(prepareImport('itemId;bodega;cantidadFisica\ntool-1;plaza;0',data).errors[0].message,/revisión verificable/);
});

test('explicit null balances remain unknown and cannot become import observations',()=>{
  const data=snapshot();data.balances.find(row=>row.itemId==='tool-1'&&row.warehouseId==='plaza').quantity=null;
  const normalized=validateOverview(data);assert.equal(normalized.balances[0].quantity,null);
  const row=inventoryRows(normalized).find(row=>row.itemId==='tool-1');assert.equal(row.quantities.plaza,null);assert.equal(row.totalAvailable,null);
  const preview=prepareImport('itemId;bodega;cantidadFisica\ntool-1;plaza;0',normalized);
  assert.equal(preview.valid,false);assert.equal(preview.rows.length,0);assert.match(preview.errors[0].message,/No se conoce el saldo/);
});

test('validated lab provenance, exact aliases, unavailable sources and transfer assets survive normalization',()=>{
  const data=snapshot();data.environment='test';data.labId='lab-copy-1';data.catalog[0].aliases=['legacy-tool'];
  data.warehouses.find(row=>row.id==='desmin').available=false;
  data.transfers=[{id:'transfer1',itemId:'asset-1',assetId:'asset-record1',sourceWarehouseId:'plaza',destinationWarehouseId:'production',quantity:1,status:'pending',occurredAt:''}];
  const current=validateOverview(data);assert.equal(current.environment,'test');assert.equal(current.labId,'lab-copy-1');
  assert.deepEqual(current.catalog[0].aliases,['legacy-tool']);assert.equal(current.transfers[0].assetId,'asset-record1');
  assert.equal(inventoryRows(current)[0].quantities.desmin,null);
  const preview=prepareImport('itemId;bodega;cantidadFisica\nlegacy-tool;plaza;1',current);
  assert.equal(preview.valid,true);assert.equal(preview.rows[0].itemId,'tool-1');assert.equal(preview.labId,'lab-copy-1');
  assert.equal(prepareImport('itemId;bodega;cantidadFisica\ntool-1;desmin;0',current).valid,false);
  for(const fields of [{environment:'production',labId:'lab-copy-1'},{environment:'test',labId:''},{labId:'lab-copy-1',environment:undefined}])
    assert.throws(()=>validateOverview({...data,...fields}),/procedencia/);
});

test('disabled warehouses remain unknown in the matrix even when a stale numeric balance exists',()=>{
  const data=snapshot();data.warehouses.find(row=>row.id==='production').enabled=false;
  const result=inventoryRows(data)[0];
  assert.equal(result.quantities.production,null);assert.equal(result.totalAvailable,null);
  const prepared=prepareImport('itemId;bodega;cantidadFisica\ntool-1;production;0',data);
  assert.equal(prepared.valid,false);assert.match(prepared.errors[0].message,/habilitada/);
});

test('numeric or blank local revisions cannot produce an import bundle or a template row',()=>{
  const {importTemplateCsv}=require('../main.cjs');
  for(const revision of [0,12,'',' \t\n',null,undefined]){
    const data=snapshot();data.balances[0].stockRevision=revision;
    const current=validateOverview(data);
    assert.equal(current.balances[0].stockRevision,null);
    assert.equal(current.balances[0].quantity,4);
    const result=prepareImport('itemId;bodega;cantidadFisica\ntool-1;plaza;2',current);
    assert.equal(result.valid,false);assert.equal(result.rows.length,0);assert.match(result.errors[0].message,/revisión verificable/);
    assert.doesNotMatch(importTemplateCsv(current),/"tool-1";"plaza"/);
  }
  const data=snapshot();data.balances[0].stockRevision='12';
  const valid=prepareImport('itemId;bodega;cantidadFisica\ntool-1;plaza;2',data);
  assert.equal(valid.valid,true);assert.equal(valid.rows[0].stockRevision,'12');
});

test('a copy with only Plaza and Production keeps the other three warehouses unknown',()=>{
  const data=snapshot(),present=new Set(['plaza','production']);
  data.warehouses=data.warehouses.filter(row=>present.has(row.id));
  data.balances=data.balances.filter(row=>present.has(row.warehouseId));
  const current=validateOverview(data),row=inventoryRows(current).find(item=>item.itemId==='tool-1');
  assert.deepEqual(current.warehouses.map(source=>source.id),['plaza','production']);
  assert.deepEqual(row.quantities,{plaza:4,production:0,desmin:null,obras:null,selectivos:null});
  assert.equal(row.totalAvailable,null);
  for(const id of ['desmin','obras','selectivos']){
    const result=prepareImport('itemId;bodega;cantidadFisica\ntool-1;'+id+';0',current);
    assert.equal(result.valid,false);assert.equal(result.rows.length,0);assert.match(result.errors[0].message,/bodega/);
  }
});
