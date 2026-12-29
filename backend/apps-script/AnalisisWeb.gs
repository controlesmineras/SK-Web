// Durante una consulta se reutiliza su corte central, sin abrir Drive por segunda vez.
let ubicacionesDelCorteWeb_=null;

// Datos mínimos de lectura para la aplicación web. Se reutiliza el mismo corte
// de cada bodega que calculó los saldos de Análisis de inventario.
function analisisCorteWeb_(central,libros,list,items){
 const personal=Array.isArray(central.personal)?central.personal.filter(p=>p&&!p.deleted&&!p.deletedAt&&!p.isTest).map(p=>({
  personId:String(p.id||''),person:String(p.nombre||p.name||''),document:String(p.documento??''),
  company:String(p.empresa||''),position:String(p.cargo||'')
 })):null;
 const catalogo=new Map((central.inventoryCriteria||[]).filter(Boolean).map(i=>[i.id,i]));
 for(const i of items){
  const criterio=catalogo.get(i.itemId);
  if(i.group&&criterio?.productionPartId)i.productionPartId=String(criterio.productionPartId);
  if(Array.isArray(criterio?.allowedWarehouses))i.allowedWarehouses=criterio.allowedWarehouses;
 }
 const pruebas=new Set([...(central.closedTestAssets||[]),...(central.assets||[]).filter(a=>a?.isTestAsset)].map(a=>a?.id).filter(Boolean));
 const campos=new Set(('id line syncEventId eventId itemId itemName criterionId partId nombreRepuesto partName assetId assetLabel isFixedAsset quantity cantidad unit unidad origen origin destino '+
 'kind deliveryType movementType exitKind incomeType destination destinationWarehouseId destinationMine destinationArea '+
 'sourceWarehouseId receivedFromProduction sourceDeliveryId sourceWarehouseMovementId sourceLoanId '+
 'createdAt occurredAt recordedAt fecha fechaISO date horaLocal horaRegistro sourceCreatedAt bringsReplacement '+
 'personId personName personDocument personCompany recipientId recipientName recipientDocument recipientCompany').split(' '));
 const ignorar=r=>!r||r.deleted||r.deletedAt||r.reversed||r.reversado||r.reversedAt||r.reversalOf||r.isTest||r.isTestAsset||pruebas.has(r.assetId)||r.pending||r.syncError||r.syncRejected||r.bridgePending||r.noveltyAction?.status==='pending';
 const simple=r=>{
  const fila={};
  for(const k of Object.keys(r)){
   if(!campos.has(k))continue;
   const v=r[k];
   if(typeof v==='string'||typeof v==='boolean'||Number.isFinite(v))fila[k]=v;
  }
  return fila;
 };
 const movimientosAnalisis=[];
 let parcialAnalisis=false;
 for(const warehouse of list){
  const book=libros.get(warehouse)?.book;
  // Una bodega que aún carece de archivo no tiene operaciones. skAnalitica_
  // ya indica su ausencia junto con los saldos.
  if(!book)continue;
  if(book.historyState||book.historyReceipts||book.historyWarehouseBase||book.historySpareBase)parcialAnalisis=true;
  const seriesEnBodega=warehouse==='central'?['blendingDeliveries','blendingIncomes','incomes']:['warehouseMovements','incomes'];
  for(const series of seriesEnBodega){
   if(!Array.isArray(book[series])){if(book[series]!=null)parcialAnalisis=true;continue;}
   const anulados=new Set(book[series].filter(r=>r?.reversalOf&&!r.deleted&&!r.pending&&!r.syncRejected&&!r.syncError&&
    (r.status==='synced'||r.syncState==='synced')).map(r=>r.reversalOf));
   for(const r of book[series]){
    if(ignorar(r)||anulados.has(r.id))continue;
    if((r.syncState&&r.syncState!=='synced')||(r.status&&r.status!=='synced'))continue;
    const confirmado=r.syncState==='synced'||r.status==='synced'||
      (warehouse==='production'&&series==='incomes'&&Number.isFinite(Date.parse(r.createdAt))&&Number.isFinite(r.cantidad)&&!!r.partId&&!!(r.registradoPor||r.sourceWarehouseMovementId||r.sourceDeliveryId));
    if(!confirmado)continue;
    if(!r.id){parcialAnalisis=true;continue;}
    const row=simple(r);
    const partes=[r.lines,r.items,r.parts].find(v=>Array.isArray(v)&&v.length);
    if(partes){
     row.lines=[];
     partes.forEach((p,i)=>{if(!ignorar(p))row.lines.push({...simple(p),line:p.line||i+1});});
     if(!row.lines.length)continue;
    }
    movimientosAnalisis.push({warehouse,series,confirmed:true,row});
   }
  }
 }
 if(ubicacionesDelCorteWeb_&&Array.isArray(central.assets)){
  ubicacionesDelCorteWeb_.resumen=analisisActivosPorMina_(central,pruebas,ubicacionesDelCorteWeb_.fichas);
 }
 return {personal,movimientosAnalisis,parcialAnalisis};
}

// El registro central contiene las fichas de todas las minas, aun en una consulta de una sola bodega.
function analisisActivosPorMina_(central,pruebas,fichas){
 const reglas=ASSET_OPERATION_RULES_,texto=v=>String(v??'').trim().replace(/\s+/g,' ');
 const pendiente=r=>r.pending||r.bridgePending||r.syncError||r.syncRejected||r._historyConfirmed===false||
  ['pending','conflict','rejected'].includes(r.status)||['pending','conflict','rejected'].includes(r.syncState)||r.noveltyAction?.status==='pending';
 const historial={};
 for(const serie of ['novelties','blendingIncomes','blendingDeliveries']){
  const rows=(central[serie]||[]).filter(r=>r?.assetId&&!r.isTest&&!r.isTestAsset&&!r.deleted&&!r.deletedAt&&!pendiente(r));
  const reversados=new Set(rows.filter(r=>r.reversalOf&&!r.reversed&&!r.reversado&&!r.reversedAt).map(r=>r.reversalOf));
  historial[serie]=rows.filter(r=>!r.historyOnly&&!r.reversalOf&&!r.reversed&&!r.reversado&&!r.reversedAt&&!reversados.has(r.id));
 }
 const proyectar=reglas.batchProjector(historial);
 const configuradas=locationCatalog_(central).options?.['asset.owner'];
 const minasRegistradas=Array.isArray(configuradas)?configuradas:[];
 const desconocido=v=>/^(?:[-–—]+|n[./]?a\.?|n[./]?d\.?|no (?:aplica|registra|registrad[oa])|ningun[oa]|sin (?:registrar|registro|asignar|asignacion|definir|dato(?:s)?|informacion|especificar|(?:mina|area)(?: registrada| asignada)?))$/.test(cargoNorm_(v));
 const valor=v=>desconocido(v)?'':texto(v);
 const normalizarMina=v=>cargoNorm_(v).replace(/^(?:a )?mina\s+/,'').replace(/\.+$/,'');
 const nombresMina=new Map([...minasRegistradas,'Sandra K','Providencia','El Silencio','Carla','Alianza','Segovia'].map(valor).filter(Boolean).map(v=>[normalizarMina(v),v]));
 for(const alias of ['sk','sk37','sandra-k','sandrak','a segovia'])nombresMina.set(alias,alias==='a segovia'?'Segovia':'Sandra K');
 const nombresArea=new Map(custodyAreas_().map(v=>[cargoNorm_(v),v]));
 const conId=new Map(),sinId=[];
 for(const a of central.assets){
  if(!a||typeof a!=='object'||pendiente(a))continue;
  const id=texto(a.id);
  if(id)conId.set(id,choose_(a,conId.get(id)));
  else if(a.clase||a.serial||a.numeroClase||a.numeroYT||a.marcaInterna||a.nuevaMarca)sinId.push(a);
 }
 const minas=new Map();let total=0,bajas=0;
 for(const a of [...conId.values(),...sinId]){
  if(a.deleted||a.deletedAt||a.isTest||a.isTestAsset||pruebas.has(a.id))continue;
  // Una ficha antigua sin ID cuenta una vez como fila central; no puede vincularse al historial de otra ficha.
  const vista=texto(a.id)?proyectar(a):{asset:a,events:[]};
  const revisionBodega=['production','desmin','obras','selectivos'].some(id=>Number(a[id+'MovementRevision'])>0);
  const recepcion=Date.parse(a.warehouseLastMovement?.at||(revisionBodega?a.updatedAt:''));
  const bodegaVigente=Number.isFinite(recepcion)&&!vista.events.some(evento=>evento.epoch>recepcion);
  let actual=bodegaVigente?a:{...vista.asset,...reglas.reportFields(a,vista.events)};
  if(!bodegaVigente){
   for(const evento of [...vista.events].reverse()){
    if(evento.kind!=='novelty'||!evento.raw.datedNovelty||reglas.isRetired(actual))continue;
    actual=reglas.applyDatedNovelty(actual,evento.raw)||actual;
   }
  }
  const lugar=texto(actual.ubicacion).split(/\s*·\s*/)[0];
  const minaDeclarada=valor(texto(actual.minaActual).replace(/^(?:a )?mina\s+/i,''));
  const minaLugar=nombresMina.get(normalizarMina(lugar))||valor(/^(?:a )?mina (.+)$/i.exec(lugar)?.[1]);
  const bodega=reglas.warehouseArea(warehouseReference_(lugar),actual);
  const mina=minaDeclarada?(nombresMina.get(normalizarMina(minaDeclarada))||minaDeclarada):minaLugar||(bodega?'Sandra K':'');
  const areaDeclarada=valor(warehouseReference_(actual.areaActual));
  const area=nombresArea.get(cargoNorm_(areaDeclarada))||areaDeclarada||(mina==='Sandra K'?bodega:'');
  const baja=Number(reglas.isRetired(actual));
  if(a.id)fichas.set(a.id,{mina,area,ubicacion:actual.ubicacion,locationWarehouse:actual.locationWarehouse,locationWarehouseId:actual.locationWarehouseId});
  const claveMina=cargoNorm_(mina),claveArea=cargoNorm_(area);
  if(!minas.has(claveMina))minas.set(claveMina,{mina,cantidad:0,bajas:0,areas:new Map()});
  const grupo=minas.get(claveMina);
  if(!grupo.areas.has(claveArea))grupo.areas.set(claveArea,{area,cantidad:0,bajas:0});
  const detalle=grupo.areas.get(claveArea);
  total++;bajas+=baja;grupo.cantidad++;grupo.bajas+=baja;detalle.cantidad++;detalle.bajas+=baja;
 }
 const comparar=campo=>(a,b)=>Number(!a[campo])-Number(!b[campo])||a[campo].localeCompare(b[campo],'es',{numeric:true,sensitivity:'base'});
 return {total,bajas,minas:[...minas.values()].map(g=>({...g,areas:[...g.areas.values()].sort(comparar('area'))})).sort(comparar('mina'))};
}

// Este punto de entrada recibe exclusivamente la sesión de solo lectura.
// AnalisisInventario.gs conserva los contratos de escritorio y sus validaciones.
function analisisConsulta_(q){
 if(q.sessionScope!=='analisis')throw Error('Sesión no autorizada.');
 if(q.action==='historyQueryV1'){
  if(typeof skLecturaHistorica_!=='function')throw Error('Falta el módulo de histórico de Análisis.');
  return skLecturaHistorica_(q);
 }
 if(q.action!=='skAnalisisV1'||q.detalle!==true||q.fichas!==true||q.personal!==true||
  Object.keys(q).some(k=>!['action','sessionScope','token','warehouse','detalle','fichas','personal'].includes(k)))
  throw Error('Solicitud no válida.');
 verifyAnalisisToken_(q.token);
 if(typeof skAnalitica_!=='function')throw Error('Falta el módulo Análisis de inventario.');
 ubicacionesDelCorteWeb_={fichas:new Map(),resumen:null};
 try{
  const resumen=skAnalitica_(q.warehouse,true,true);
  if(ubicacionesDelCorteWeb_.resumen)resumen.activosPorMina=ubicacionesDelCorteWeb_.resumen;
  for(const ficha of [...(resumen.assets||[]),...(resumen.equipment||[])]){
   const actual=ubicacionesDelCorteWeb_.fichas.get(ficha.assetId);
   if(!actual)continue;
   ficha.currentMine=ficha.mine=actual.mina;
   ficha.currentArea=ficha.area=actual.area;
   ficha.location=String(actual.ubicacion??'');
   ficha.locationWarehouse=String(actual.locationWarehouse||'');
   ficha.locationWarehouseId=String(actual.locationWarehouseId||'');
  }
  return json_(resumen);
 }finally{ubicacionesDelCorteWeb_=null;}
}
