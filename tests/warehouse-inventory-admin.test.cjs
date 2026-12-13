const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const source=fs.readFileSync('warehouse-inventory-admin.js','utf8').replace('window.SKWarehouseInventory={mount,open};',
 'window.SKWarehouseInventory={mount,open,parseCount,requestRows,prepareRequest,prepareImport,importFile,inputCount,clear,acknowledged,save,loadSnapshot,restore,key,state:()=>({draft,report,busy})};');
const plain=value=>JSON.parse(JSON.stringify(value));
const protocol='warehouse-inventory-v1';
const sample={itemId:'item-1',name:'Brocas',unit:'Unidad',quantity:8,stockRevision:'revision-1',integerOnly:true};
const snapshot={ok:true,protocol,warehouse:'plaza',sampledAt:'2026-12-13T18:00:00Z',rows:[sample],history:[]};
function app(response){
 const data=new Map(),nodes=new Map(),requests=[],events=[];
 const node=selector=>{if(!nodes.has(selector))nodes.set(selector,{value:'',textContent:'',innerHTML:'',hidden:false,disabled:false,addEventListener(){},append(){}});return nodes.get(selector)};
 const section={querySelector:node,querySelectorAll:()=>[]};
 let username='admin',admin=true,storageFailure=false,token='session-1';
 const window={SK_SYNC_CONFIG:{apiUrl:'https://test.invalid/exec'},addEventListener(){},confirm:()=>true,dispatchEvent:event=>events.push(event.type),skSyncApi:{schedule:()=>events.push('sync')},SKAdminAuth:{
  requireActive(){},token:()=>token,user:()=>({username}),isAdmin:()=>admin,request:async(action,body)=>{requests.push({action,...plain(body)});return response?response(body):plain(snapshot)}
 }};
 const localStorage={getItem:key=>data.get(key)||null,setItem:(key,value)=>{if(storageFailure)throw Error('Almacenamiento lleno');data.set(key,value)},removeItem:key=>data.delete(key)};
 const ctx=vm.createContext({window,document:{createElement:()=>section,querySelector:node},localStorage,navigator:{onLine:true},crypto:webcrypto,Event:class{constructor(type){this.type=type}}});
 vm.runInContext(source,ctx);
 return {api:window.SKWarehouseInventory,window,ctx,data,node,requests,events,user:value=>{username=value},token:value=>{token=value},admin:value=>{admin=value},storageFailure:value=>{storageFailure=value}};
}
function receipt(request,status='accepted'){
 return {ok:true,protocol,warehouse:request.warehouse,operationId:request.operationId,status,inventory:{id:request.operationId,recordedAt:'2026-12-13T18:30:00Z',recordedByName:'Administrador',
  rows:request.rows.map(row=>({itemId:row.itemId,name:'Brocas',expected:row.observedQuantity,physical:row.quantity,difference:row.quantity-row.observedQuantity}))}};
}
test('un campo vacío no equivale a cero; diferencias positivas y negativas conservan el saldo físico',()=>{
 const {api}=app();
 assert.equal(api.parseCount(sample,undefined),null);
 assert.equal(api.parseCount(sample,{raw:'',mode:'physical'}),null);
 assert.deepEqual(plain(api.parseCount(sample,{raw:'0',mode:'physical'})),{physical:0,difference:-8});
 assert.deepEqual(plain(api.parseCount(sample,{raw:'-3',mode:'difference'})),{physical:5,difference:-3});
 assert.deepEqual(plain(api.parseCount(sample,{raw:'4',mode:'difference'})),{physical:12,difference:4});
 assert.throws(()=>api.parseCount(sample,{raw:'-9',mode:'difference'}),/cero/);
 assert.throws(()=>api.parseCount(sample,{raw:'1.5',mode:'physical'}),/enteras/);
 assert.throws(()=>api.parseCount(sample,{raw:'',bad:true,mode:'physical'}),/cero/);
 assert.throws(()=>api.parseCount(sample,{raw:'Infinity',mode:'physical'}),/cero/);
 assert.throws(()=>api.parseCount({...sample,integerOnly:false},{raw:String(Number.MAX_SAFE_INTEGER+1),mode:'physical'}),/cero/);
 assert.throws(()=>api.parseCount({...sample,integerOnly:false},{raw:String(Number.MAX_SAFE_INTEGER),mode:'difference'}),/cero/);
 assert.equal(api.parseCount({...sample,integerOnly:false},{raw:String(Number.MAX_SAFE_INTEGER),mode:'physical'}).physical,Number.MAX_SAFE_INTEGER);
 assert.equal(api.parseCount({...sample,integerOnly:false},{raw:'0.25',mode:'difference'}).physical,8.25);
});
test('solo envía las filas contadas, incluidos cero y una diferencia de cero',()=>{
 const {api}=app();
 const value={rows:[sample,{...sample,itemId:'blank'},{...sample,itemId:'equal'}],values:{'item-1':{raw:'0',mode:'physical'},blank:{raw:'',mode:'physical'},equal:{raw:'0',mode:'difference'}}};
 assert.deepEqual(plain(api.requestRows(value)).map(row=>[row.itemId,row.quantity]),[['item-1',0],['equal',8]]);
 assert.throws(()=>api.requestRows({...value,values:{}}),/al menos/);
});
test('el borrador se recupera por usuario y bodega y puede editarse sin conexión',async()=>{
 const a=app();await a.api.open();
 const saved=a.api.state().draft;saved.values['item-1']={raw:'6',mode:'physical'};
 a.data.set(a.api.key('admin','plaza'),JSON.stringify(saved));
 a.ctx.navigator.onLine=false;await a.api.open();
 assert.equal(a.api.state().draft.values['item-1'].raw,'6');assert.equal(a.requests.length,1);
 assert.equal(a.api.restore('otro','plaza'),null);assert.equal(a.api.restore('admin','desmin'),null);
 a.user('otro');await a.api.open();assert.equal(a.api.state().draft,null);
 assert.ok(a.data.has(a.api.key('admin','plaza')));
});
test('respuesta perdida conserva el mismo identificador y el mismo payload hasta confirmar',async()=>{
 let attempts=0;const a=app(request=>{if(request.mode==='get')return plain(snapshot);if(++attempts===1)throw Error('Respuesta perdida');return receipt(request,'already-applied')});
 await a.api.open();a.api.state().draft.values['item-1']={raw:'-3',mode:'difference'};
 await a.api.save();
 const pending=a.api.state().draft;assert.ok(pending.attempt);assert.equal(pending.attempt.rows[0].quantity,5);
 assert.ok(a.data.has(a.api.key('admin','plaza')));assert.match(a.node('#warehouseInventoryStatus').textContent,/conserva/);
 pending.values['item-1']={raw:'99',mode:'physical'};
 await a.api.save();
 assert.deepEqual(a.requests[1],a.requests[2]);
 assert.equal(a.api.state().draft,null);assert.equal(a.api.state().report.rows[0].physical,5);
 assert.equal(a.data.has(a.api.key('admin','plaza')),false);assert.ok(a.events.includes('sync'));
});
test('doble toque solo envía una solicitud de guardado',async()=>{
 let finish;const a=app(request=>request.mode==='get'?plain(snapshot):new Promise(resolve=>{finish=()=>resolve(receipt(request))}));
 await a.api.open();a.api.state().draft.values['item-1']={raw:'0',mode:'physical'};
 const first=a.api.save();await a.api.save();assert.equal(a.requests.filter(row=>row.mode==='save').length,1);
 finish();await first;assert.equal(a.api.state().report.rows[0].physical,0);
});
test('un conflicto conserva el conteo para revisar saldos y no confirma el inventario',async()=>{
 let balance=8;const a=app(request=>{if(request.mode==='get')return {...plain(snapshot),rows:[{...sample,quantity:balance,stockRevision:'revision-'+balance}]};throw Error('La cantidad cambió en la base central.');});
 await a.api.open();a.api.state().draft.values['item-1']={raw:'-3',mode:'difference'};
 const oldId=a.api.state().draft.operationId;await a.api.save();
 assert.equal(a.api.state().draft.attempt,undefined);assert.notEqual(a.api.state().draft.operationId,oldId);
 assert.equal(a.api.state().draft.values['item-1'].raw,'-3');assert.equal(a.api.state().report,null);
 balance=10;await a.api.loadSnapshot(true);
 const next=a.api.state().draft;assert.equal(next.rows[0].quantity,10);assert.equal(next.values['item-1'].raw,'5');
 assert.equal(a.api.parseCount(next.rows[0],next.values['item-1']).difference,-5);
});
test('respuesta genérica o de otro inventario deja el borrador pendiente',async()=>{
 const a=app(request=>request.mode==='get'?plain(snapshot):{...receipt(request),operationId:'another-operation'});
 await a.api.open();a.api.state().draft.values['item-1']={raw:'4',mode:'physical'};await a.api.save();
 assert.ok(a.api.state().draft.attempt);assert.equal(a.api.state().report,null);assert.ok(!a.events.includes('sync'));
});
test('sin espacio para persistir el envío no sale ninguna solicitud',async()=>{
 const a=app();await a.api.open();a.api.state().draft.values['item-1']={raw:'6',mode:'physical'};a.storageFailure(true);await a.api.save();
 assert.equal(a.requests.length,1);assert.equal(a.api.state().draft.values['item-1'].raw,'6');
 assert.equal(a.api.state().draft.attempt,undefined);
 assert.equal(a.node('#warehouseInventoryMode').disabled,false);
 assert.match(a.node('#warehouseInventoryStatus').textContent,/Almacenamiento/);
});
test('un error de almacenamiento al reintentar conserva un envío de resultado incierto',async()=>{
 const a=app(request=>request.mode==='get'?plain(snapshot):Promise.reject(Error('Respuesta perdida')));
 await a.api.open();a.api.state().draft.values['item-1']={raw:'6',mode:'physical'};await a.api.save();
 const attempt=plain(a.api.state().draft.attempt);a.storageFailure(true);await a.api.save();
 assert.equal(a.requests.length,2);assert.deepEqual(plain(a.api.state().draft.attempt),attempt);
 assert.equal(a.node('#warehouseInventoryMode').disabled,true);
});
test('actualizar el catálogo no descarta conteos válidos o inválidos de elementos retirados',async()=>{
 for(const input of [{raw:'0',mode:'physical'},{raw:'-3',mode:'difference'},{raw:'',bad:true,mode:'physical'}]){
  let removed=false;const a=app(()=>({...plain(snapshot),rows:removed?[]:[sample]}));
  await a.api.open();a.api.state().draft.values['item-1']=input;
  const original=plain(a.api.state().draft);a.data.set(a.api.key('admin','plaza'),JSON.stringify(original));
  removed=true;await a.api.loadSnapshot(true);
  assert.deepEqual(plain(a.api.state().draft),original);
  assert.deepEqual(JSON.parse(a.data.get(a.api.key('admin','plaza'))),original);
  assert.match(a.node('#warehouseInventoryStatus').textContent,/Revisa o limpia.*Brocas/);
 }
});
test('auxiliar no descarga ni guarda inventarios; permisos y menú retiran los ajustes',async()=>{
 const a=app();a.admin(false);await a.api.open();assert.equal(a.requests.length,0);
 const auth=fs.readFileSync('admin-auth.js','utf8'),nav=fs.readFileSync('admin-home-navigation.js','utf8');
 assert.doesNotMatch(auth.match(/const assistantViews=([^;]+)/)[1],/inventoryQuantities|warehouseInventory/);
 assert.doesNotMatch(nav.match(/const buttons=limited\?`([^`]+)`/)[1],/inventoryQuantities|warehouseInventory/);
 assert.match(nav,/data-open="warehouseInventory"/);
});

const lab={environment:'test',labId:'lab-copy-1'};
function importReview(changes={}){
 return {protocol:'inventory-import-v1',valid:true,errors:[],sampledAt:'2026-12-12T18:00:00Z',...lab,
  rows:[{itemId:'item-1',warehouseId:'plaza',name:'Brocas',quantity:6,observedQuantity:8,stockRevision:'revision-1'}],...changes};
}
async function importFile(a,value){
 const text=JSON.stringify(value),target=a.node('#warehouseInventoryImportFile');
 target.files=[{size:Buffer.byteLength(text),text:async()=>text}];target.value='conteo.json';
 await target.onchange({target});
}
test('una revisión del escritorio se prepara sin solicitudes y solo Guardar confirma los conteos originales',async()=>{
 const {prepareImport}=require('../desktop/lib/data.cjs');
 const overview={ok:true,protocol:'inventory-overview-v1',sampledAt:'2026-12-12T18:00:00Z',...lab,
  warehouses:[{id:'plaza',label:'Plaza Blending',enabled:true,available:true}],
  catalog:[{id:'item-1',name:'Brocas',unit:'Unidad',isFixedAsset:false,isYtSpare:false,fractionable:false,spareEquipment:''}],
  balances:[{itemId:'item-1',warehouseId:'plaza',quantity:8,stockRevision:'revision-1',integerOnly:true}],loans:[],transfers:[],warnings:[]};
 const prepared=prepareImport('itemId;bodega;cantidadFisica\nitem-1;plaza;6',overview);
 const a=app(request=>request.mode==='get'?{...plain(snapshot),...lab}:{...receipt(request),...lab});
 await a.api.open();await importFile(a,prepared);
 assert.equal(a.requests.length,1);assert.equal(a.requests[0].mode,'get');assert.deepEqual(a.events,[]);
 const draft=a.api.state().draft;assert.equal(draft.values['item-1'].raw,'6');assert.deepEqual(plain(draft.values['item-1'].reference),{observedQuantity:8,stockRevision:'revision-1'});
 assert.match(a.node('#warehouseInventoryRows').innerHTML,/Conteo importado/);assert.match(a.node('#warehouseInventoryStatus').textContent,/No se ha enviado ningún cambio/);
 assert.equal(a.node('#warehouseInventoryImportFile').value,'');
 await a.api.save();
 assert.equal(a.requests.length,3);assert.deepEqual(a.requests[2].rows,[{itemId:'item-1',quantity:6,observedQuantity:8,stockRevision:'revision-1'}]);
 assert.equal(a.requests[1].mode,'get');assert.equal(a.requests[2].sampledAt,prepared.sampledAt);assert.equal(a.api.state().report.rows[0].physical,6);assert.equal(a.api.state().draft,null);
});
test('una referencia importada en conflicto se conserva al guardar, actualizar saldos y editar la diferencia',async()=>{
 let balance=10;
 const a=app(request=>request.mode==='get'?{...plain(snapshot),...lab,rows:[{...sample,quantity:balance,stockRevision:'revision-'+balance}]}:Promise.reject(Error('La cantidad cambió en la base central.')));
 await a.api.open();await importFile(a,importReview());
 assert.match(a.node('#warehouseInventoryRows').innerHTML,/Consulta actual: 10/);assert.match(a.node('#warehouseInventorySummary').textContent,/referencias del archivo cambiaron/);
 await a.api.save();assert.equal(a.api.state().draft.attempt,undefined);assert.equal(a.api.state().report,null);
 assert.equal(a.requests[2].rows[0].observedQuantity,8);assert.equal(a.requests[2].rows[0].stockRevision,'revision-1');
 balance=12;await a.api.loadSnapshot(true);
 const after=a.api.prepareRequest(a.api.state().draft);assert.equal(after.rows[0].quantity,6);assert.equal(after.rows[0].observedQuantity,8);assert.equal(after.rows[0].stockRevision,'revision-1');
 const other={textContent:''},error={textContent:''},tr={querySelector:selector=>selector==='[data-count-error]'?error:other};
 const input={value:'-1',validity:{badInput:false},dataset:{countItem:'item-1',mode:'difference'},setAttribute(){},closest:selector=>selector==='tr'?tr:input};
 a.api.inputCount({target:input});
 const edited=a.api.prepareRequest(a.api.state().draft);assert.equal(edited.rows[0].quantity,7);assert.equal(edited.rows[0].observedQuantity,8);assert.equal(edited.rows[0].stockRevision,'revision-1');
 assert.equal(edited.sampledAt,importReview().sampledAt);assert.match(a.node('#warehouseInventoryRows').innerHTML,/Consulta actual: 12/);
});
test('el archivo de varias bodegas carga solo la seleccionada y mantiene visible lo que falta importar',async()=>{
 const a=app(()=>({...plain(snapshot),...lab}));await a.api.open();
 const value=importReview();value.rows.push({...value.rows[0],warehouseId:'desmin',quantity:2,stockRevision:'2|3',observedQuantity:3});
 await importFile(a,value);
 assert.equal(a.api.state().draft.importMeta.skippedRows,1);assert.equal(a.api.prepareRequest(a.api.state().draft).rows.length,1);
 assert.match(a.node('#warehouseInventoryStamp').textContent,/1 filas de otras bodegas sin cargar/);assert.match(a.node('#warehouseInventoryStatus').textContent,/selecciona cada bodega/);
 const before=plain(a.api.state().draft);await importFile(a,importReview({rows:[value.rows[1]]}));
 assert.deepEqual(plain(a.api.state().draft),before);assert.match(a.node('#warehouseInventoryStatus').textContent,/no contiene conteos para Plaza Blending/);assert.equal(a.requests.length,1);
});
test('versiones, procedencia, catálogo, activos, cantidades y revisiones inválidas no alteran el borrador',async()=>{
 const a=app(()=>({...plain(snapshot),...lab}));await a.api.open();a.api.state().draft.values['item-1']={raw:'4',mode:'physical'};
 const badFiles=[importReview({protocol:'inventory-import-v2'}),importReview({valid:false}),importReview({errors:[{message:'pendiente'}]}),
  importReview({labId:'other-lab'}),importReview({labId:undefined,environment:undefined}),
  ...[{itemId:'fixed-asset'}, {quantity:1.5},{quantity:-1},{quantity:'6'},{observedQuantity:null},{stockRevision:''},{stockRevision:12}].map(change=>{
   const value=importReview();Object.assign(value.rows[0],change);return value;
  })];
 const duplicate=importReview();duplicate.rows.push({...duplicate.rows[0]});badFiles.push(duplicate);
 for(const value of badFiles){const before=plain(a.api.state().draft);await importFile(a,value);assert.deepEqual(plain(a.api.state().draft),before);}
 assert.equal(a.requests.length,1);assert.equal(a.events.length,0);
 const fixed=app(()=>({...plain(snapshot),...lab,rows:[{...sample,isFixedAsset:true}]}));await fixed.api.open();await importFile(fixed,importReview());
 assert.match(fixed.node('#warehouseInventoryStatus').textContent,/activos fijos/);assert.deepEqual(plain(fixed.api.state().draft.values),{});
 const unmarked=app();await unmarked.api.open();await importFile(unmarked,importReview());assert.match(unmarked.node('#warehouseInventoryStatus').textContent,/mismo laboratorio/);
});
test('cancelar el reemplazo o fallar el guardado local conserva el conteo previo sin enviar solicitudes',async()=>{
 for(const failure of ['cancel','storage']){
  const a=app(()=>({...plain(snapshot),...lab}));await a.api.open();a.api.state().draft.values['item-1']={raw:'4',mode:'physical'};
  const before=plain(a.api.state().draft);if(failure==='cancel')a.window.confirm=()=>false;else a.storageFailure(true);
  await importFile(a,importReview());assert.deepEqual(plain(a.api.state().draft),before);assert.equal(a.requests.length,1);assert.equal(a.events.length,0);
 }
});
test('restaurar una importación exige verificar el laboratorio y un endpoint distinto no recibe el conteo',async()=>{
 const a=app(()=>({...plain(snapshot),...lab}));await a.api.open();await importFile(a,importReview());await a.api.open();
 await a.api.save();assert.equal(a.requests.length,1);assert.match(a.node('#warehouseInventoryStatus').textContent,/Actualiza los saldos/);
 await a.api.loadSnapshot(true);assert.equal(a.requests.length,2);assert.equal(a.api.prepareRequest(a.api.state().draft).rows[0].observedQuantity,8);
 a.window.SK_SYNC_CONFIG.apiUrl='https://another.invalid/exec';await a.api.save();assert.equal(a.requests.length,2);assert.match(a.node('#warehouseInventoryStatus').textContent,/otro servicio/);
});
test('cambiar de sesión mientras se lee el archivo o importar un archivo enorme no carga datos',async()=>{
 const a=app(()=>({...plain(snapshot),...lab}));await a.api.open();
 let finish;const target=a.node('#warehouseInventoryImportFile');target.files=[{size:100,text:()=>new Promise(resolve=>{finish=resolve})}];
 const reading=target.onchange({target});a.token('session-2');finish(JSON.stringify(importReview()));await reading;
 assert.deepEqual(plain(a.api.state().draft.values),{});assert.equal(a.requests.length,1);
 await a.api.loadSnapshot(true);let read=false;target.files=[{size:5*1024*1024+1,text:async()=>{read=true;return '{}'}}];
 await target.onchange({target});assert.equal(read,false);assert.match(a.node('#warehouseInventoryStatus').textContent,/5 MiB/);assert.equal(a.requests.length,2);
});
test('un guardado importado incierto conserva operación y referencia al reintentar y no admite otro archivo',async()=>{
 let calls=0;const a=app(request=>request.mode==='get'?{...plain(snapshot),...lab}:++calls===1?Promise.reject(Error('Respuesta perdida')):{...receipt(request,'already-applied'),...lab});
 await a.api.open();await importFile(a,importReview());await a.api.save();const pending=plain(a.api.state().draft.attempt);
 const other=importReview();other.rows[0].quantity=99;await importFile(a,other);assert.deepEqual(plain(a.api.state().draft.attempt),pending);
 await a.api.open();await a.api.save();const writes=a.requests.filter(row=>row.mode==='save');assert.equal(writes.length,2);assert.deepEqual(writes[0],writes[1]);assert.equal(a.api.state().report.rows[0].physical,6);
});
test('una respuesta con otro laboratorio no confirma ni elimina el conteo importado',async()=>{
 const a=app(request=>request.mode==='get'?{...plain(snapshot),...lab}:{...receipt(request),...lab,labId:'other-lab'});
 await a.api.open();await importFile(a,importReview());await a.api.save();
 assert.equal(a.api.state().report,null);assert.ok(a.api.state().draft.attempt);assert.ok(a.data.has(a.api.key('admin','plaza')));
 assert.equal(a.events.length,0);assert.match(a.node('#warehouseInventoryStatus').textContent,/No se recibió la confirmación/);
});
test('un reintento comprueba labId antes de enviar si la misma URL cambió de laboratorio',async()=>{
 let currentLab='lab-copy-1';
 const a=app(request=>request.mode==='get'?{...plain(snapshot),environment:'test',labId:currentLab}:Promise.reject(Error('Respuesta perdida')));
 await a.api.open();await importFile(a,importReview());await a.api.save();
 const pending=plain(a.api.state().draft.attempt);assert.ok(pending);assert.equal(a.requests.filter(row=>row.mode==='save').length,1);
 await a.api.open();currentLab='other-lab';await a.api.save();
 assert.equal(a.requests.filter(row=>row.mode==='save').length,1);assert.equal(a.requests.at(-1).mode,'get');
 assert.deepEqual(plain(a.api.state().draft.attempt),pending);assert.match(a.node('#warehouseInventoryStatus').textContent,/mismo laboratorio/);
});
