const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const history=require('../asset-history.js');
const window={SKAssetHistory:history,addEventListener(){}},document={querySelector:()=>null};
const read=path=>readFileSync(join(__dirname,'..',path),'utf8');
const browser=vm.createContext({window,document});
for(const name of ['asset-record-rules','asset-sort','asset-search','asset-list-order'])vm.runInContext(read(name+'.js'),browser);
const rules=window.SKAssetRules;
const server=vm.createContext({});vm.runInContext(read('backend/apps-script/Code.gs'),server);
const asset={id:'yt1',clase:'YT',modelo:'29',mina:'Providencia',areaInicial:'Selectivos',minaActual:'Sandra K',areaActual:'Producción',
 ubicacion:'Socavón',observaciones:'Marcación legible',fechaNovedad:'2026-12-15',horaNovedad:'09:50',currentNoveltyId:'revista-1',descripcionNovedad:'Revista física'};
const notice={assetId:'yt1',id:'revista-1',fechaNovedad:'2026-12-15',horaNovedad:'09:50',descripcion:'Revista física',ubicacion:'Socavón, Nivel 4, Corte 370',observaciones:'Revisar <válvula>'};
const data={novelties:[notice,{...notice,id:'anulada',horaNovedad:'11:00',reversed:true,observaciones:'Anulada'},
 {...notice,id:'anterior',horaNovedad:'08:00',observaciones:'Antigua'},{...notice,id:'extemporánea',horaNovedad:'10:00',historyOnly:true,observaciones:'Solo historial'}]};
const expected='Sandra K · Producción · Socavón, Nivel 4, Corte 370';
test('El contador elimina el participio en singular, plural y vacío',()=>{
 assert.deepEqual([0,1,71].map(rules.assetCount),['0 activos','1 activo','71 activos']);
 const box={},status={};
 window.SKAssetOwnership.renderPickerRows(box,status,[asset],'','YT');
 assert.equal(status.textContent,'1 activo');
 assert.match(box.innerHTML,/Observaciones/);
 window.SKAssetOwnership.renderPickerRows(box,status,[asset],'no coincide','YT');
 assert.equal(status.textContent,'0 activos');
});
test('La consulta y los cuatro directorios completan Socavón solo con el reporte vigente',()=>{
 const events=history.timeline(data);
 const cells=window.SKAssetOwnership.pickerValues(asset,events);
 const directory=server.warehouseAssetDirectory_(data,[asset])[0];
 assert.equal(cells.location,expected);
 assert.equal(cells.observations,'Marcación legible (ficha) · Revisar <válvula> (novedad)');
 assert.equal(rules.custody(directory).location,expected);
 assert.equal(rules.observations(directory),cells.observations);
 assert.equal(directory.observacionesNovedad,notice.observaciones);
 assert.equal(asset.ubicacion,'Socavón');assert.equal(asset.observacionesNovedad,undefined);
 assert.equal(directory.novelties,undefined);
 const row=window.SKAssetOwnership.results([directory],'válvula 370')[0];
 assert.match(row.content,/&#60;<mark>válvula<\/mark>&#62;/);
 assert.doesNotMatch(row.content,/<válvula>|Antigua|Anulada|Solo historial/);
});
test('Una novedad sin observación o un traslado posterior no heredan notas ni cortes anteriores',()=>{
 const newer={...notice,id:'nueva',horaNovedad:'12:00',observaciones:'',ubicacion:'Socavón'};
 const events=history.timeline({novelties:[notice,newer]});
 const current={...asset,observacionesNovedad:'Antigua',horaNovedad:'12:00',currentNoveltyId:'nueva'};
 assert.equal(rules.observations(current,events),'Marcación legible');
 assert.equal(rules.custody(current,events).location,'Sandra K · Producción · Socavón');
 const moved={...asset,areaActual:'Obras Civiles',ubicacion:'Bodega Obras Civiles',fechaNovedad:'2026-12-16',currentNoveltyId:''};
 const [row]=server.warehouseAssetDirectory_(data,[moved]);
 assert.equal(rules.custody(row).location,'Sandra K · Sostenimiento');
 assert.equal(rules.observations(row),'Marcación legible');
 assert.equal(rules.observations({observaciones:'Única',observacionesNovedad:'Única'}),'Única');
});
test('Detalle libre, código antiguo y campos separados mantienen una sola ubicación',()=>{
 assert.equal(rules.custody({ubicacion:'Nivel 4 corte 380w'}).location,'Socavón, Nivel 4, Corte 380w');
 assert.equal(rules.custody({ubicacion:'Socavón · Nivel 4 · 370'}).location,'Socavón, Nivel 4, Corte 370');
 assert.equal(rules.custody({ubicacion:'Socavón',nivel:4,corteLugar:'Guía Norte'}).location,'Socavón, Nivel 4, Guía Norte');
 assert.equal(rules.custody({ubicacion:'Socavón',nivel:4,corteLugar:'370'}).location,'Socavón, Nivel 4, Corte 370');
 assert.equal(rules.custody({ubicacion:'Socavón'}).location,'Socavón');
 assert.equal(rules.custody({ubicacion:'Taller',nivel:4,corteLugar:'370'}).location,'Taller');
});
test('La consulta separa ubicación física, propiedad y área con los valores antiguos y actuales',()=>{
 const project=window.SKAssetOwnership.pickerValues;
 const cases=[
  [{mina:'Providencia',areaAsignada:'DESMIN'},'','',''],
  [{minaActual:'Mina Sandra K.',areaActual:'Obras Civiles',ubicacion:'Socavón',nivel:'4',corteLugar:'370'},'Sandra K','Sostenimiento','Socavón, Nivel 4, Corte 370'],
  [{minaActual:'SK',areaActual:'produccion',ubicacion:'Bodega',locationWarehouseId:'production',locationWarehouse:'Producción Nivel 4 N.'},'Sandra K','Producción','Bodega · Producción Nivel 4 N.'],
  [{minaActual:'Sin registro',ubicacion:'Bodega de Superficie',areaActual:'Sin asignación'},'Sandra K','Plaza Blending','Bodega · Plaza Blending'],
  [{minaActual:'A Segovia',ubicacion:'Segovia'},'Segovia','',''],
  [{ubicacion:'Mina Providencia · Bodega · Taller'},'Providencia','','Bodega · Taller'],
  [{ubicacion:'A Segovia · Taller externo'},'Segovia','','Taller externo'],
  [{minaActual:'Providencia',ubicacion:'Producción'},'Providencia','','Producción'],
  [{minaActual:'N/D',areaActual:'Sin área registrada',ubicacion:'Taller antiguo'},'','','Taller antiguo'],
 ];
 for(const [profile,mine,area,detail] of cases){
  const row=project({clase:'Taladro',mina:'Sandra K',...profile});
  assert.deepEqual([row.currentMineName,row.currentAreaName,row.locationDetail],[mine,area,detail]);
 }
});
test('El traslado fuera de mina presenta el destino vigente con el detalle documentado',()=>{
 const row={id:'traslado',clase:'Taladro',mina:'Sandra K',minaActual:'Sandra K',areaActual:'Producción',ubicacion:'Producción'};
 const move={id:'salida',assetId:row.id,exitKind:'mine',deliveryType:'TRASLADO',destinationMine:'Providencia',
  destination:'Mina Providencia · Taller',createdAt:'2026-12-20T18:20:00Z',syncState:'synced'};
 const projected=history.project(row,{blendingDeliveries:[move]});
 const cells=window.SKAssetOwnership.pickerValues(projected.asset,projected.events);
 assert.deepEqual([cells.mine,cells.currentMineName,cells.currentAreaName,cells.locationDetail],['Sandra K','Providencia','','Taller']);
 assert.equal(row.areaActual,'Producción');
});
test('La consulta usa la recepción posterior de otra bodega y las novedades fechadas vigentes',()=>{
 const getCells=(row,data)=>{
  const view=window.SKAssetOwnership.consultationProjection(row,history.project(row,data));
  return window.SKAssetOwnership.pickerValues(view.asset,view.profileEvents);
 };
 const received={id:'a',mina:'Providencia',minaActual:'Sandra K',areaActual:'Obras Civiles',ubicacion:'Bodega de Sostenimiento',
  obrasMovementRevision:3,updatedAt:'2026-01-09T16:00:00Z'};
 const dated={assetId:'a',id:'N',datedNovelty:true,fechaNovedad:'2026-01-03',horaNovedad:'10:20',locationVersion:2,ubicacion:'',minaActual:'Segovia'};
 const historyData={novelties:[dated],blendingDeliveries:[{assetId:'a',id:'S',createdAt:'2026-01-04T12:00:00Z',
  exitKind:'mine',deliveryType:'TRASLADO',destinationMine:'Carla'}]};
 let cells=getCells(received,historyData);
 assert.deepEqual([cells.currentMineName,cells.currentAreaName,cells.locationDetail],['Sandra K','Sostenimiento','Bodega · Sostenimiento']);
 historyData.novelties.push({assetId:'a',id:'observación',datedNovelty:true,fechaNovedad:'2026-01-10',horaNovedad:'11:00',descripcion:'Revista'});
 cells=getCells(received,historyData);
 assert.deepEqual([cells.currentMineName,cells.currentAreaName,cells.locationDetail],['Sandra K','Sostenimiento','Bodega · Sostenimiento']);
 historyData.novelties.push({...dated,id:'última',fechaNovedad:'2026-01-11',minaActual:'Carla',ubicacion:'Bodega',locationWarehouse:'Principal',areaActual:'Taller'},
  {...dated,id:'rechazada',fechaNovedad:'2026-01-12',syncRejected:true});
 cells=getCells(received,historyData);
 assert.deepEqual([cells.currentMineName,cells.currentAreaName,cells.locationDetail],['Carla','Taller','Bodega · Principal']);
 assert.equal(received.minaActual,'Sandra K');
});
