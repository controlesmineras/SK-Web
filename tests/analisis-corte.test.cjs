const {readFileSync}=require('node:fs'),vm=require('node:vm'),{test}=require('node:test'),assert=require('node:assert/strict');
const ejecutar=vm.runInNewContext(readFileSync(require.resolve('../backend/apps-script/AnalisisWeb.gs'),'utf8')+'\nanalisisCorteWeb_');
function corte(central,books={},items=[]){
 const libros=new Map(Object.entries({central,...books}).map(([k,book])=>[k,{book}]));
 return JSON.parse(JSON.stringify(ejecutar(central,libros,[...libros.keys()],items)));
}
test('incluye solo datos de consulta, conserva documentos e identifica repuestos de Producción',()=>{
 const x={personal:[null,{id:'a',nombre:'Demo',documento:'003',passwordHash:'privado',telefono:'privado'},{deleted:true,id:'b'}],
 inventoryCriteria:[{id:'i',productionPartId:'p'}],blendingDeliveries:[{id:'1',syncState:'synced',lines:[null,{bringsReplacement:false,pinHash:'privado'}],token:'privado',recipientName:'Demo'}]};
 const items=[{itemId:'i',group:'YT29'}];
 const r=corte(x,{},items);
 assert.equal(JSON.stringify(r).includes('privado'),false);
 assert.equal(items[0].productionPartId,'p');assert.equal(r.personal.length,1);assert.equal(r.personal[0].document,'003');
 assert.deepEqual(r.movimientosAnalisis[0].row.lines,[{bringsReplacement:false,line:2}]);assert.equal(r.parcialAnalisis,false);
});
test('omite reversados, eliminados, pendientes y activos de prueba, distingue los ingresos antiguos de producción',()=>{
 const datos=[null,{},{reversalOf:'0'},{deleted:true},{pending:true},{assetId:'a'},{isTest:true},{reversed:true},{syncState:'rejected'},{}];
 const x={closedTestAssets:[{id:'a'}],blendingIncomes:datos.map((r,i)=>r&&({id:String(i-1),syncState:'synced',...r}))};
 const prod={incomes:[{id:'p',cantidad:2,partId:'p',createdAt:'2026-12-20',registradoPor:'S'}]};
 const r=corte(x,{production:prod});assert.deepEqual(r.movimientosAnalisis.map(v=>v.row.id),['8','p']);
 assert.equal(r.personal,null);assert.equal(corte({historyState:{}}).parcialAnalisis,true);
});
test('el resumen web exige un permiso vigente y rechaza campos de escritura',()=>{
 const ctx=vm.createContext({verifyAnalisisToken_:v=>{if(v!=='valido')throw Error('Inválido');},json_:v=>v,
  skAnalitica_:(warehouse,fichas,web)=>[warehouse,fichas,web]});
 vm.runInContext(readFileSync(require.resolve('../backend/apps-script/AnalisisWeb.gs'),'utf8'),ctx);
 const q={action:'skAnalisisV1',sessionScope:'analisis',detalle:true,personal:true,fichas:true,warehouse:'central',token:'valido'};
 assert.deepEqual(ctx.analisisConsulta_(q),['central',true,true]);
 for(const cambio of [{token:'viejo'},{sessionScope:'admin'},{data:{}},{action:'sync'}])assert.throws(()=>ctx.analisisConsulta_({...q,...cambio}));
});

test('la consulta web separa la mina propietaria y la actual y respeta las bodegas de las fichas',()=>{
 const ctx=vm.createContext({verifyAnalisisToken_(){},json_:v=>v,assetReportLookup_:()=>()=>({})});
 vm.runInContext(readFileSync(require.resolve('../backend/apps-script/AnalisisWeb.gs'),'utf8'),ctx);
 const central={assets:[{id:'a',mina:'Providencia',minaActual:'Sandra K',ubicacion:'Bodega de Superficie',locationWarehouse:'Plaza renombrada',locationWarehouseId:'plaza'},
  {id:'cerrado',minaActual:'Carla',isTestAsset:true}]};
 ctx.skAnalitica_=()=>({...ctx.analisisCorteWeb_(central,new Map(),[],[]),
  assets:[{assetId:'a',owner:'Providencia'}],equipment:[{assetId:'a'},{assetId:'cerrado'}]});
 const r=ctx.analisisConsulta_({action:'skAnalisisV1',sessionScope:'analisis',detalle:true,fichas:true,personal:true,warehouse:'central'});
 assert.equal(r.assets[0].owner,'Providencia');assert.equal(r.assets[0].mine,'Sandra K');
 assert.equal(r.equipment[0].locationWarehouse,'Plaza renombrada');assert.equal(r.assets[0].locationWarehouseId,'plaza');
 assert.equal(r.equipment[1].mine,undefined);
});
