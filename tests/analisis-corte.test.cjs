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
 const ctx=vm.createContext({verifyAnalisisToken_(){},json_:v=>v});
 vm.runInContext(readFileSync(require.resolve('../backend/apps-script/Code.gs'),'utf8'),ctx);
 ctx.json_=v=>v;ctx.verifyAnalisisToken_=()=>{};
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

test('el total de las fichas centrales es global, deduplicado y usa la custodia confirmada, incluso desde una bodega',()=>{
 const ctx=vm.createContext({});vm.runInContext(readFileSync(require.resolve('../backend/apps-script/Code.gs'),'utf8'),ctx);
 vm.runInContext(readFileSync(require.resolve('../backend/apps-script/AnalisisWeb.gs'),'utf8'),ctx);
 ctx.verifyAnalisisToken_=()=>{};ctx.json_=x=>JSON.parse(JSON.stringify(x));
 const date=d=>'2026-01-'+d+'T14:10:00Z';
 const central={assets:[
  {id:'solo-propiedad',mina:'Carla',areaAsignada:'Producción',ubicacion:'Inventario de Producción',clase:'Otra sin criterio'},
  {id:'sin-movimiento',minaActual:'Carla',areaActual:'Exploración',estado:'Dado de baja'},
  {id:'duplicado',minaActual:'Carla',areaActual:'Archivo',updatedAt:date('01')},
  {id:'duplicado',minaActual:'sandra k',ubicacion:'Bodega de Obras Civiles',updatedAt:date('03')},
  {id:'sale',minaActual:'Sandra K',areaActual:'Producción',ubicacion:'Bodega de Producción-N. 4'},
  {id:'regresa',minaActual:'Providencia',areaActual:'Preparación',ubicacion:'Mina Providencia'},
  {id:'recibido',minaActual:'Sandra K',areaActual:'Obras Civiles',ubicacion:'Bodega de Sostenimiento',obrasMovementRevision:3,updatedAt:date('09')},
  {id:'revista',mina:'Alianza',areaInicial:'Oficina'},
  {id:'clasico',clase:'Columna',ubicacion:'Mina Providencia · Socavón'},
  {clase:'Bomba antigua',estado:'Desechado/a',ubicacion:'Segovia'},
  {id:'extinta',clase:'Otra',updatedAt:date('01')},{id:'extinta',deleted:true,updatedAt:date('02')},
  {id:'prueba',isTestAsset:true},{id:'cerrada'},{id:'borrada',deletedAt:date('02')},
  {id:'sin-confirmar',syncState:'pending'},null,{},
  {id:'marcadores',minaActual:'Sin registrar',areaActual:'No aplica',ubicacion:'Sin asignar'},
  {id:'alias',minaActual:'Mina Sandra K.',areaActual:'Sin asignar',ubicacion:'Bodega de Superficie'},
  {id:'ubicacion-anterior',minaActual:'Carla',areaActual:'Sin asignar',ubicacion:'Bodega de Producción-N. 4'},
  {id:'duplicado',minaActual:'Segovia',updatedAt:date('10'),syncState:'pending'}
 ],closedTestAssets:[{id:'cerrada'}],blendingDeliveries:[
  {id:'externo',assetId:'sale',exitKind:'mine',deliveryType:'TRASLADO',destinationMine:'Carla',createdAt:date('03')},
  {id:'viejo',assetId:'recibido',exitKind:'mine',deliveryType:'TRASLADO',destinationMine:'Carla',createdAt:date('04')},
  {id:'fallido',assetId:'sale',exitKind:'mine',deliveryType:'TRASLADO',destinationMine:'Providencia',createdAt:date('05'),syncRejected:true},
  {id:'revertido',assetId:'solo-propiedad',exitKind:'mine',deliveryType:'TRASLADO',destinationMine:'Providencia',createdAt:date('03'),syncState:'synced'},
  {id:'REV',reversalOf:'revertido',assetId:'solo-propiedad',createdAt:date('05'),syncState:'synced'}],
  blendingIncomes:[{id:'ingreso',assetId:'regresa',createdAt:date('04')}],
  novelties:[{id:'vigente',assetId:'revista',datedNovelty:true,fechaNovedad:'2026-01-03',horaNovedad:'12:00',ubicacion:'Bodega',minaActual:'Carla',areaActual:'Taller',locationWarehouse:'Principal'},
   {id:'pendiente',assetId:'solo-propiedad',datedNovelty:true,fechaNovedad:'2026-01-04',horaNovedad:'12:00',minaActual:'Segovia',syncState:'pending'}]};
 let lecturas=0;
 ctx.skAnalitica_=warehouse=>{
  lecturas++;ctx.analisisCorteWeb_(central,new Map(),[warehouse],[]);
  return {warehouse,assets:[{assetId:'solo-propiedad',mine:'Carla',area:'Producción',owner:'Carla'}],equipment:[]};
 };
 const consultar=warehouse=>ctx.analisisConsulta_({action:'skAnalisisV1',sessionScope:'analisis',detalle:true,fichas:true,personal:true,warehouse});
 const comparacion=consultar('all'),scoped=consultar('production');
 assert.equal(lecturas,2);assert.deepEqual(scoped.activosPorMina,comparacion.activosPorMina);
 assert.equal(scoped.assets[0].currentMine,'');assert.equal(scoped.assets[0].currentArea,'');assert.equal(scoped.assets[0].owner,'Carla');
 const g=scoped.activosPorMina;
 assert.deepEqual(Object.keys(g).sort(),['bajas','minas','total']);assert.equal(g.total,12);assert.equal(g.bajas,2);
 const a=Object.fromEntries(g.minas.map(m=>[m.mina,Object.fromEntries(m.areas.map(v=>[v.area,[v.cantidad,v.bajas]]))]));
 assert.deepEqual(a,{'Sandra K':{Sostenimiento:[2,0],'Plaza Blending':[2,0]},Carla:{'Exploración':[1,1],'':[2,0],Taller:[1,0]},
  Providencia:{'':[1,0]},Segovia:{'':[1,1]},'':{'':[2,0]}});
 for(const grupo of g.minas)for(const campo of ['cantidad','bajas'])assert.equal(grupo.areas.reduce((n,r)=>n+r[campo],0),grupo[campo]);
 assert.equal(g.minas.reduce((n,r)=>n+r.cantidad,0),g.total);assert.equal(g.minas.reduce((n,r)=>n+r.bajas,0),g.bajas);
 assert.equal(JSON.stringify(g).includes('solo-propiedad'),false);
});
