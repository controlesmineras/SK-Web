const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {readFileSync}=require('node:fs'),{join}=require('node:path');
const code=readFileSync(join(__dirname,'../backend/apps-script/Code.gs'),'utf8');
const history=require('../asset-history.js');
const clone=value=>JSON.parse(JSON.stringify(value));
const stamp='2026-01-09T18:40:00Z',master={username:'admin',name:'Administrador maestro',role:'owner',principal:true};
const retired={id:'asset-a',mina:'Carla',minaActual:'Segovia',clase:'YT',serial:'SK-1',estado:'Dado/a de baja',ubicacion:'Desechado/a',disponibleEntrega:'No',updatedAt:stamp};
const request={assetId:retired.id,expectedUpdatedAt:stamp,operationId:'correccion-0001',state:'Operativo/a',reason:'El acta identifica otro número de serie.'};
function server(asset=retired,archived=[]){
 let book={assets:[clone(asset)],novelties:[],blendingIncomes:[],blendingDeliveries:[],inventoryStock:[{id:'equipo',quantity:1}],updatedAt:stamp},writes=0,locked=false;
 const api=vm.createContext({LockService:{getScriptLock:()=>({waitLock(){assert.equal(locked,false);locked=true},releaseLock(){locked=false}})}});
 vm.runInContext(code,api);
 Object.assign(api,{findFile_:()=>'file',readFile_:()=>clone(book),writeFile_:(_,data)=>{assert.ok(locked);writes++;book=clone(data)},json_:clone,
  historyRestoreRows_(){},historyRestoreAsset_(working,id){for(const row of archived)if(row.assetId===id&&!working.novelties.some(e=>e.id===row.id))working.novelties.push(clone(row))}});
 return {api,book:()=>clone(book),writes:()=>writes,correct:(patch={},auth=master)=>api.adminCorrectLegacyRetirement_({...request,...patch},auth),
  sync:(input,auth=master)=>api.adminSyncAuthorized_(clone(input),'',auth),edit:(q,auth=master)=>api.adminEditNovelty_(clone(q),auth)};
}
const syncEvent=(id,day,details={})=>({id,assetId:retired.id,datedNovelty:true,fechaNovedad:'2026-01-'+day,horaNovedad:'12:00',descripcion:'Revista física',syncState:'pending',createdAt:stamp,updatedAt:stamp,...details});
const revert=(e,kind='revert')=>({...e,syncState:'pending',noveltyAction:{id:'acción-'+e.id+'-'+kind,kind,status:'pending',requestedAt:stamp}});
test('la baja heredada requiere el maestro real, revisión y motivo; conserva propietario y existencias y se confirma una sola vez',()=>{
 const s=server(),before=s.book();
 for(const auth of [{role:'owner',username:'admin'},{role:'owner',principal:true,username:'otra'},{role:'admin',principal:true,username:'admin'}]){
  assert.throws(()=>s.correct({},auth),/maestro/);
 }
 for(const [key,value,pattern] of [['state','Dado/a de baja',/catálogo/],['state','Inventado',/catálogo/],['reason',' ',/motivo/],['expectedUpdatedAt','vieja',/cambió/]]){
  assert.throws(()=>s.correct({[key]:value}),pattern);
 }
 assert.deepEqual(s.book(),before);assert.equal(s.writes(),0);
 const result=s.correct();
 assert.equal(result.asset.estado,'Operativo/a');assert.equal(result.asset.ubicacion,'');assert.equal(result.asset.disponibleEntrega,'No');
 for(const key of ['mina','minaActual','serial'])assert.equal(result.asset[key],retired[key]);
 assert.equal(result.novelty.kind,'retirementCorrection');assert.equal(result.novelty.assetBefore.estado,retired.estado);
 assert.equal(result.novelty.assetAfter.estado,result.asset.estado);assert.equal(result.novelty.registeredBy,master.username);assert.equal(result.novelty.observaciones,request.reason);
 assert.equal(result.novelty.id,'retirement-correction-'+request.operationId);assert.equal(result.novelty.operationId,request.operationId);
 for(const key of ['inventoryStock','blendingIncomes','blendingDeliveries'])assert.deepEqual(s.book()[key],before[key]);
 assert.deepEqual(s.correct(),result);assert.equal(s.writes(),1);
 assert.throws(()=>s.correct({reason:'Otro motivo'}),/otra corrección/);assert.equal(s.writes(),1);
 assert.throws(()=>s.correct({operationId:'correccion-0002',expectedUpdatedAt:result.asset.updatedAt}),/ya no figura/);
 assert.throws(()=>s.sync({novelties:[revert(result.novelty)]}),/conserva en el historial/);
 assert.throws(()=>s.edit({id:result.novelty.id,assetId:retired.id,operationId:'modificar',baseRevision:result.novelty.updatedAt,values:{estado:'Averiado/a'}}),/conserva en el historial/);
 assert.equal(history.timeline(s.book(),retired.id)[0].raw.id,result.novelty.id);
});
test('una baja vigente archivada se corrige desde su novedad; historial antiguo y copias revertidas no impiden corregir un legado',()=>{
 const active=syncEvent('archivada','09',{estado:'Dado/a de baja',descripcion:'Dado de baja'});
 const asset={...retired,currentNoveltyId:active.id};
 const s=server(asset,[active]);assert.throws(()=>s.correct(),/novedad de baja vigente/);assert.equal(s.writes(),0);
 const past=server(asset,[{...active,historyOnly:true}]);assert.equal(past.correct().ok,true);
 const undone=server(asset,[{...active,reversed:true}]);assert.equal(undone.correct().ok,true);
 const undated={id:'baja-legacy',assetId:asset.id,estado:'Desechado/a',createdAt:stamp};
 assert.equal(history.currentRetirement({...retired,fechaNovedad:'2026-01-09',horaNovedad:'13:40'},[undated]).id,undated.id);
});
test('la baja bloquea ficha, movimientos, consumos con referencias antiguas y reportes nuevos, incluso al maestro',()=>{
 const s=server(),before=s.book();
 for(const rows of [{assets:[{...retired,estado:'Operativo/a',syncState:'pending'}]},{assets:[{...retired,deleted:true,syncState:'pending'}]},
  ...['blendingIncomes','blendingDeliveries'].map(name=>({[name]:[{id:'operacion',assetId:retired.id,syncState:'pending'}]})),
  ...['assetId','ytId','equipoId','equipmentAssetId'].map(key=>({consumptions:[{id:'consumo',[key]:retired.id,syncState:'pending'}]})),
  {novelties:[syncEvent('nuevo','11',{estado:'Operativo/a'})]}]){
  assert.throws(()=>s.sync(rows),/dado de baja/);assert.deepEqual(s.book(),before);
 }
 assert.throws(()=>s.sync({novelties:[syncEvent('retirement-correction-falsa','11',{kind:'retirementCorrection'})]}),/conserva en el historial/);
 assert.equal(s.writes(),0);
 const pending=syncEvent('sin-conexion','11',{estado:'Operativo/a',ubicacion:'Bodega de Superficie'});
 assert.equal(history.project(retired,{novelties:[pending]}).asset.estado,retired.estado);
 const testAsset=server({...retired,isTestAsset:true});
 testAsset.api.testAssetLifecycleReady_=()=>true;
 assert.throws(()=>testAsset.api.adminCloseTestAsset_({assetId:retired.id,expectedMark:'',expectedUpdatedAt:stamp},master),/dado de baja/);
 assert.equal(testAsset.writes(),0);
 assert.equal(history.operationStatus(retired,{allowRetired:true}),'No');
 assert.equal(history.availableInWarehouse({...retired,ubicacion:'Bodega de Superficie'},'Bodega de Superficie',{allowRetired:true,allowNonOperational:true}),false);
});
test('corregir el reporte de baja no autoriza traslado o reasignación ni borrar el historial',()=>{
 const asset={...retired,estado:'Operativo/a',ubicacion:'Taller'},s=server(asset);
 const older=syncEvent('anterior','10',{estado:'Averiado/a'}),down=syncEvent('baja','11',{descripcion:'Dado de baja',locationVersion:2,minaActual:'Segovia'});
 s.sync({novelties:[older,down]});const book=s.book(),report=book.novelties.find(e=>e.id==='baja');
 const edit={id:report.id,assetId:asset.id,baseRevision:report.updatedAt,operationId:'editar-baja',values:{descripcion:'Revista física',estado:'Operativo/a'}};
 assert.throws(()=>s.edit(edit,{username:'admin',role:'owner'}),/maestro/);
 assert.throws(()=>s.edit({...edit,values:{...edit.values,ubicacion:'Otra bodega'}}),/ubicación/);
 assert.throws(()=>s.edit({...edit,values:{...edit.values,responsableId:'otro'}}),/custodia/);
 assert.throws(()=>s.sync({novelties:[revert(book.novelties.find(e=>e.id===older.id))]}),/maestro/);
 assert.throws(()=>s.sync({novelties:[revert(report,'delete')]}),/maestro/);
 assert.throws(()=>s.edit({...edit,id:older.id}),/maestro/);
 const fixed=s.edit(edit);
 assert.equal(fixed.asset.estado,'Operativo/a');assert.equal(fixed.asset.ubicacion,'Taller');
 assert.equal(fixed.novelty.editedBy,'admin');assert.deepEqual(s.edit(edit),fixed);
});
