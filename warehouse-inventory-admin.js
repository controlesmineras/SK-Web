// Inventarios de bodega
(()=>{
'use strict';
const warehouses={plaza:'Plaza Blending',production:'Producción',desmin:'DESMIN',obras:'Obras Civiles',selectivos:'Selectivos'};
const protocol='warehouse-inventory-v1';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('es');
const format=new Intl.NumberFormat('es-CO',{maximumFractionDigits:9});
const displayDate=value=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('es-CO',{timeZone:'America/Bogota'}):'—';
const key=(owner,warehouse)=>'sk-warehouse-inventory-v1:'+encodeURIComponent(owner)+':'+warehouse;
const clone=value=>JSON.parse(JSON.stringify(value));
let section,draft,report,history=[],warehouse='plaza',owner='',busy=false,view=0,lastSnapshot=null;
const $=selector=>section.querySelector(selector);
function administrator(){
 window.SKAdminAuth?.requireActive?.();
 if(!window.SKAdminAuth?.isAdmin?.())throw new Error('Solo un administrador puede gestionar inventarios.');
 const username=window.SKAdminAuth.user()?.username;
 if(!username)throw new Error('Inicia sesión en SK Web.');
 return username;
}
function parseCount(row,input){
 if(!input||String(input.raw).trim()===''&&!input.bad)return null;
 const observed=input.reference?input.reference.observedQuantity:row.quantity;
 const value=Number(input.raw),physical=input.mode==='difference'?observed+value:value;
 if(input.bad||!Number.isFinite(value)||!Number.isFinite(physical)||physical<0||physical>Number.MAX_SAFE_INTEGER)
  throw new Error('El saldo físico debe estar entre cero y '+Number.MAX_SAFE_INTEGER+'.');
 if(row.integerOnly&&!Number.isSafeInteger(physical))throw new Error('El elemento requiere cantidades enteras.');
 return {physical,difference:physical-observed};
}
function requestRows(value){
 const rows=[];
 for(const row of value.rows){
  let count;
  try{count=parseCount(row,value.values[row.itemId])}catch(error){throw new Error(row.name+': '+error.message)}
  const reference=value.values[row.itemId]?.reference;
  if(count)rows.push({itemId:row.itemId,quantity:count.physical,observedQuantity:reference?reference.observedQuantity:row.quantity,
   stockRevision:reference?reference.stockRevision:row.stockRevision});
 }
 if(!rows.length)throw new Error('Ingresa al menos un conteo.');
 return rows;
}
function prepareRequest(value){
 return value.attempt?clone(value.attempt):{mode:'save',warehouse:value.warehouse,operationId:value.operationId,sampledAt:value.importMeta?.sampledAt||value.sampledAt,rows:requestRows(value)};
}
function importProvenance(value,source){
 const lab=source.labId,hasSource=source.environment!==undefined||lab!==undefined,hasFile=value.environment!==undefined||value.labId!==undefined;
 if(hasSource&&(!(source.environment==='test'&&typeof lab==='string'&&/^[-a-zA-Z0-9_]{1,200}$/.test(lab))||
    value.environment!=='test'||value.labId!==lab)||!hasSource&&hasFile)
  throw new Error('El archivo y la consulta actual no pertenecen al mismo laboratorio.');
}
function connection(){return {url:window.SK_SYNC_CONFIG?.apiUrl||'',token:window.SKAdminAuth?.token?.()||''}}
function snapshotIsCurrent(){
 const source=connection();return lastSnapshot&&lastSnapshot.owner===owner&&lastSnapshot.warehouse===warehouse&&lastSnapshot.view===view&&
  lastSnapshot.url===source.url&&lastSnapshot.token===source.token;
}
function importedChanged(row,input){return !!input?.reference&&(input.reference.stockRevision!==row.stockRevision||Math.abs(input.reference.observedQuantity-row.quantity)>1e-9)}
function prepareImport(value,currentDraft,source){
 if(!value||typeof value!=='object'||Array.isArray(value)||value.protocol!=='inventory-import-v1'||value.valid!==true||
   !Array.isArray(value.errors)||value.errors.length||!Array.isArray(value.rows)||!value.rows.length||
   typeof value.sampledAt!=='string'||!Number.isFinite(Date.parse(value.sampledAt))||Date.parse(value.sampledAt)>Date.now()+300000)
  throw new Error('El archivo no es una revisión de conteo compatible. Corrígelo y expórtalo desde el escritorio.');
 importProvenance(value,source);
 const catalog=new Map(currentDraft.rows.map(row=>[row.itemId,row])),seen=new Set(),entries=[];
 for(const row of value.rows){
  if(!row||typeof row.itemId!=='string'||!row.itemId||!Object.hasOwn(warehouses,row.warehouseId))throw new Error('El archivo contiene un elemento o una bodega sin identificar.');
  const id=JSON.stringify([row.warehouseId,row.itemId]);
  if(seen.has(id))throw new Error('El archivo repite un elemento en la misma bodega.');
  seen.add(id);
  if(!Number.isFinite(row.quantity)||row.quantity<0||row.quantity>Number.MAX_SAFE_INTEGER||
    !Number.isFinite(row.observedQuantity)||row.observedQuantity<0||row.observedQuantity>Number.MAX_SAFE_INTEGER||
    typeof row.stockRevision!=='string'||!row.stockRevision.trim()||row.stockRevision.length>500||row.stockRevision.includes('\u0000'))
   throw new Error('El archivo contiene una cantidad o revisión de origen no válida.');
  if(row.warehouseId!==currentDraft.warehouse)continue;
  const item=catalog.get(row.itemId);
  if(!item||item.isFixedAsset===true)throw new Error('El elemento '+row.itemId+' no pertenece al catálogo editable de esta bodega. Los activos fijos se gestionan por ficha.');
  const input={raw:String(row.quantity),mode:'physical',bad:false,reference:{observedQuantity:row.observedQuantity,stockRevision:row.stockRevision}};
  try{parseCount(item,input)}catch(error){throw new Error(item.name+': '+error.message)}
  entries.push([row.itemId,input]);
 }
 if(!entries.length)throw new Error('El archivo no contiene conteos para '+warehouses[currentDraft.warehouse]+'. Selecciona la bodega correspondiente.');
 if(entries.length>3000)throw new Error('Un inventario admite como máximo 3000 elementos.');
 return {values:Object.fromEntries(entries),importMeta:{sampledAt:value.sampledAt,count:entries.length,skippedRows:value.rows.length-entries.length,
  ...(source.environment!==undefined?{environment:source.environment,labId:source.labId}:{}),sourceUrl:source.url}};
}
function acknowledged(value,result){
 const sent=prepareRequest(value),inventory=result?.inventory;
 if(value.importMeta){try{importProvenance(value.importMeta,result||{})}catch{return false}}
 return result?.protocol===protocol&&result.warehouse===value.warehouse&&result.operationId===sent.operationId&&
  ['accepted','already-applied'].includes(result.status)&&inventory?.id===sent.operationId&&Array.isArray(inventory.rows)&&
  inventory.rows.length===sent.rows.length&&sent.rows.every(row=>inventory.rows.some(saved=>saved.itemId===row.itemId&&
   Number.isFinite(saved.physical)&&Math.abs(saved.physical-row.quantity)<=1e-9));
}
function store(value){localStorage.setItem(key(value.owner,value.warehouse),JSON.stringify(value))}
function restore(username,target){
 const text=localStorage.getItem(key(username,target));
 if(!text)return null;
 const value=JSON.parse(text);
 if(value.owner!==username||value.warehouse!==target||value.protocol!==protocol||!Array.isArray(value.rows)||!value.values||!value.operationId)
  throw new Error('No se pudo leer el borrador guardado.');
 return value;
}
function message(text){$('#warehouseInventoryStatus').textContent=text||''}
function hasValues(value=draft){return value&&Object.values(value.values).some(input=>input.bad||String(input.raw).trim()!=='')}
function current(version,username,target){return view===version&&owner===username&&warehouse===target&&window.SKAdminAuth?.user?.()?.username===username}
function mount(){
 if(section)return;
 section=document.createElement('section');section.id='warehouseInventory';section.className='view';
 section.innerHTML=`<div class="sectionHead"><h2>Inventario de bodega</h2></div>
  <div class="warehouseInventoryToolbar">
   <label>Bodega<select id="warehouseInventoryWarehouse">${Object.entries(warehouses).map(([id,name])=>`<option value="${id}">${name}</option>`).join('')}</select></label>
   <label>Buscar<input id="warehouseInventorySearch" type="search" placeholder="Elemento" autocomplete="off"></label>
   <label>Catálogo<select id="warehouseInventoryCatalog"><option value="">Todos</option><option value="common">Elementos comunes</option><option value="spare">Repuestos YT / Columna</option></select></label>
   <label>Registrar<select id="warehouseInventoryMode"><option value="physical">Cantidad física</option><option value="difference">Diferencia (+ / −)</option></select></label>
  </div>
  <div class="warehouseInventoryActions">
   <button type="button" id="warehouseInventoryRefresh">Actualizar saldos</button>
   <button type="button" id="warehouseInventoryImport">Importar conteo</button>
   <input type="file" id="warehouseInventoryImportFile" accept=".json,application/json" aria-label="Archivo de conteo preparado en el escritorio" hidden>
   <button type="button" id="warehouseInventoryClear">Limpiar conteo</button>
   <button type="button" id="warehouseInventoryHistory">Historial</button>
   <button type="button" id="warehouseInventoryBack" hidden>Volver al conteo</button>
  </div>
  <p id="warehouseInventoryStamp" class="warehouseInventoryStamp"></p>
  <label id="warehouseInventoryHistoryLabel" hidden>Inventario guardado<select id="warehouseInventoryHistorySelect"><option value="">Selecciona un inventario</option></select></label>
  <p id="warehouseInventorySummary" role="status"></p>
  <div class="warehouseInventoryTable"><table><thead><tr><th scope="col">Elemento</th><th scope="col">Saldo de referencia</th><th scope="col">Cantidad física</th><th scope="col">Diferencia</th></tr></thead><tbody id="warehouseInventoryRows"></tbody></table></div>
  <div class="warehouseInventoryActions"><button type="button" id="warehouseInventorySave">Guardar inventario</button></div>
  <p id="warehouseInventoryStatus" class="status" role="status" aria-live="polite"></p>`;
 document.querySelector('main').append(section);
 $('#warehouseInventoryWarehouse').onchange=()=>open({warehouse:$('#warehouseInventoryWarehouse').value});
 $('#warehouseInventorySearch').oninput=renderRows;
 $('#warehouseInventoryCatalog').onchange=renderRows;
 $('#warehouseInventoryMode').onchange=()=>{if(draft){draft.mode=$('#warehouseInventoryMode').value;try{store(draft)}catch(error){message(error.message)}}renderRows()};
 $('#warehouseInventoryRefresh').onclick=()=>loadSnapshot(true);
 $('#warehouseInventoryImport').onclick=()=>{if(!snapshotIsCurrent())message('Actualiza los saldos para comprobar el catálogo y el laboratorio antes de importar.');else $('#warehouseInventoryImportFile').click()};
 $('#warehouseInventoryImportFile').onchange=importFile;
 $('#warehouseInventoryClear').onclick=clear;
 $('#warehouseInventorySave').onclick=save;
 $('#warehouseInventoryHistory').onclick=()=>loadHistory();
 $('#warehouseInventoryHistorySelect').onchange=()=>loadHistory($('#warehouseInventoryHistorySelect').value);
 $('#warehouseInventoryBack').onclick=()=>{report=null;$('#warehouseInventoryHistoryLabel').hidden=true;render();message('')};
 $('#warehouseInventoryRows').addEventListener('input',inputCount);
 for(const event of ['online','offline'])window.addEventListener(event,controls);
}
function controls(){
 if(!section)return;
 const pending=Boolean(draft?.attempt),editable=!busy&&!pending&&!report&&window.SKAdminAuth?.isAdmin?.();
 $('#warehouseInventoryWarehouse').disabled=busy;
 $('#warehouseInventoryMode').disabled=!editable;
 $('#warehouseInventoryCatalog').disabled=Boolean(report);
 $('#warehouseInventoryRefresh').disabled=busy||pending||!navigator.onLine;
 $('#warehouseInventoryImport').disabled=!editable||!draft;
 $('#warehouseInventoryImportFile').disabled=!editable||!draft;
 $('#warehouseInventoryClear').disabled=!editable||!hasValues();
 $('#warehouseInventoryHistory').disabled=busy||!navigator.onLine;
 $('#warehouseInventoryHistorySelect').disabled=busy;
 $('#warehouseInventorySave').hidden=Boolean(report);
 $('#warehouseInventorySave').disabled=busy||!draft||!navigator.onLine||!window.SKAdminAuth?.isAdmin?.();
 $('#warehouseInventorySave').textContent=busy?'Guardando…':pending?'Confirmar guardado':'Guardar inventario';
 $('#warehouseInventoryBack').hidden=!report&&$('#warehouseInventoryHistoryLabel').hidden;
 section.querySelectorAll('[data-count-item]').forEach(input=>{input.disabled=!editable});
}
function summary(){
 let counted=0,differences=0,invalid=0,changed=0;
 for(const row of draft?.rows||[]){try{const input=draft.values[row.itemId],count=parseCount(row,input);if(count){counted++;if(Math.abs(count.difference)>1e-9)differences++;if(importedChanged(row,input))changed++}}catch{invalid++}}
 $('#warehouseInventorySummary').textContent=report?report.rows.length+' elementos · '+report.rows.filter(row=>Math.abs(row.difference)>1e-9).length+' con diferencias':
  counted+' contados · '+differences+' con diferencias'+(invalid?' · '+invalid+' por revisar':'')+(changed?' · '+changed+' referencias del archivo cambiaron':'');
 controls();
}
function renderRows(){
 const mode=draft?.mode||'physical',query=norm($('#warehouseInventorySearch').value),kind=$('#warehouseInventoryCatalog').value;
 const rows=(report?.rows||draft?.rows||[]).filter(row=>(!query||norm([row.name,row.itemId,row.unit,row.spareEquipment].join(' ')).includes(query))&&
  (!kind||(kind==='spare')===Boolean(row.spareEquipment)));
 $('#warehouseInventoryRows').innerHTML=rows.map(row=>{
  let count,error='',raw='',reference=null;
  if(report)count={physical:row.physical,difference:row.difference};
  else{
   const input=draft.values[row.itemId];
   reference=input?.reference;
   try{count=parseCount(row,input)}catch(e){error=e.message}
   raw=input?.mode===mode?input.raw:count?String(mode==='physical'?count.physical:count.difference):'';
  }
  const output=value=>value==null?'—':format.format(value);
  const field=`<input type="number" inputmode="${mode==='difference'?'text':'decimal'}" step="${row.integerOnly?'1':'any'}" ${mode==='physical'?'min="0"':''} value="${esc(raw)}" data-count-item="${esc(row.itemId)}" data-mode="${mode}" aria-label="${mode==='physical'?'Cantidad física':'Diferencia'} de ${esc(row.name)}" aria-invalid="${Boolean(error)}">`;
  const changed=reference&&importedChanged(row,draft.values[row.itemId]);
  return `<tr data-inventory-item="${esc(row.itemId)}"><th scope="row">${esc(row.name)}${row.unit?`<small>${esc(row.unit)}</small>`:''}${reference?'<small>Conteo importado</small>':''}<small data-count-error>${esc(error)}</small></th>
   <td>${output(report?row.expected:reference?reference.observedQuantity:row.quantity)}${changed?`<small data-count-import-review>Consulta actual: ${output(row.quantity)} · referencia distinta; requiere revisión</small>`:''}</td><td data-count-physical>${!report&&mode==='physical'?field:output(count?.physical)}</td>
   <td data-count-difference>${!report&&mode==='difference'?field:output(count?.difference)}</td></tr>`;
 }).join('')||'<tr><td colspan="4">No hay elementos para mostrar.</td></tr>';
 summary();
}
function render(){
 $('#warehouseInventoryWarehouse').value=warehouse;
 $('#warehouseInventoryMode').value=draft?.mode||'physical';
 $('#warehouseInventoryStamp').textContent=report?'Inventario · '+displayDate(report.recordedAt)+' · '+(report.recordedByName||''):
  draft?'Saldos de referencia · '+displayDate(draft.sampledAt)+(draft.importMeta?' · Conteo importado: '+displayDate(draft.importMeta.sampledAt)+(draft.importMeta.skippedRows?' · '+draft.importMeta.skippedRows+' filas de otras bodegas sin cargar':''):'')+
   (draft.attempt?' · Guardado por confirmar':hasValues()?' · Borrador local':''):'';
 renderRows();
}
function inputCount(event){
 const input=event.target.closest('[data-count-item]');
 if(!input||!draft||draft.attempt||busy||report)return;
 try{if(administrator()!==owner)return}catch(error){message(error.message);controls();return}
 const row=draft.rows.find(row=>row.itemId===input.dataset.countItem);
 if(!row)return;
 const reference=draft.values[row.itemId]?.reference;
 draft.values[row.itemId]={raw:input.value,bad:input.validity.badInput,mode:input.dataset.mode,...(reference?{reference}: {})};
 const tr=input.closest('tr'),other=tr.querySelector(input.dataset.mode==='physical'?'[data-count-difference]':'[data-count-physical]');
 let error='';
 try{const count=parseCount(row,draft.values[row.itemId]);other.textContent=count?format.format(input.dataset.mode==='physical'?count.difference:count.physical):'—'}
 catch(e){other.textContent='—';error=e.message}
 input.setAttribute('aria-invalid',String(Boolean(error)));tr.querySelector('[data-count-error]').textContent=error;
 try{store(draft);message('Borrador guardado en este equipo.')}catch(error){message('No se pudo guardar el borrador: '+error.message)}
 summary();
}
async function open(options={}){
 mount();
 if(busy)return;
 const version=++view;
 try{
  owner=administrator();warehouse=Object.hasOwn(warehouses,options.warehouse)?options.warehouse:warehouse;
  draft=null;report=null;history=[];lastSnapshot=null;draft=restore(owner,warehouse);
  $('#warehouseInventorySearch').value='';$('#warehouseInventoryCatalog').value='';$('#warehouseInventoryHistoryLabel').hidden=true;
  render();message(draft?.attempt?'El guardado necesita confirmación.':draft?.importMeta?'Conteo importado recuperado. Actualiza saldos para comprobar el laboratorio; se conservará la referencia del archivo.':draft&&hasValues()?'Borrador recuperado.':'');
  if(!draft&&navigator.onLine)await loadSnapshot(false);
  else if(!draft)message('Conéctate para consultar los saldos.');
 }catch(error){draft=null;report=null;history=[];owner='';render();message(error.message);controls()}
}
async function loadSnapshot(review=false){
 if(busy||draft?.attempt)return;
 const version=view,username=owner,target=warehouse,source=connection();
 try{
  if(administrator()!==username)return;
  if(!navigator.onLine)throw new Error('Conéctate para consultar los saldos.');
  if(review&&hasValues()&&!window.confirm('¿Actualizar los saldos y conservar el conteo para revisión?'))return;
  busy=true;controls();message('Consultando saldos…');
  const snapshot=await window.SKAdminAuth.request('adminWarehouseInventoryV1',{mode:'get',warehouse:target});
  if(!current(version,username,target)||source.url!==connection().url||source.token!==connection().token)return;
  if(snapshot.protocol!==protocol||snapshot.warehouse!==target||!Array.isArray(snapshot.rows)||!Number.isFinite(Date.parse(snapshot.sampledAt)))
   throw new Error('Actualiza el servicio central para gestionar inventarios.');
  const ids=new Set();
  for(const row of snapshot.rows){
   if(!row.itemId||ids.has(row.itemId)||!Number.isFinite(row.quantity)||typeof row.stockRevision!=='string')throw new Error('El servicio devolvió un saldo sin confirmar.');
   ids.add(row.itemId);
  }
  if(snapshot.environment!==undefined||snapshot.labId!==undefined)importProvenance(snapshot,snapshot);
  if(review&&draft?.importMeta){
   importProvenance(draft.importMeta,snapshot);
   if(draft.importMeta.sourceUrl!==source.url)throw new Error('Este conteo importado pertenece a otro servicio. El borrador se conserva.');
  }
  if(review&&draft){
   const missing=draft.rows.filter(row=>{
    const input=draft.values[row.itemId];
    return !ids.has(row.itemId)&&input&&(input.bad||String(input.raw).trim()!=='');
   });
   if(missing.length)throw new Error('El catálogo cambió. Revisa o limpia el conteo de: '+missing.map(row=>row.name).join(', ')+'. El borrador se conserva.');
  }
  const values={};
  if(review&&draft)for(const row of draft.rows){
   if(!ids.has(row.itemId))continue;
   try{const input=draft.values[row.itemId],count=parseCount(row,input);if(count)values[row.itemId]={raw:String(count.physical),mode:'physical',bad:false,...(input?.reference?{reference:clone(input.reference)}:{})}}catch{values[row.itemId]=draft.values[row.itemId]}
  }
  const next={protocol,owner:username,warehouse:target,sampledAt:snapshot.sampledAt,rows:snapshot.rows,values,mode:'physical',operationId:crypto.randomUUID(),
   ...(snapshot.environment!==undefined?{environment:snapshot.environment,labId:snapshot.labId}:{}),...(review&&draft?.importMeta?{importMeta:clone(draft.importMeta)}:{})};
  store(next);draft=next;report=null;history=snapshot.history||[];
  lastSnapshot={...source,owner:username,warehouse:target,view:version,...(snapshot.environment!==undefined?{environment:snapshot.environment,labId:snapshot.labId}:{})};
  $('#warehouseInventoryHistoryLabel').hidden=true;
  render();message(hasValues()?draft.importMeta?'Consulta actualizada. Se conservan el saldo y la revisión del archivo; revisa las referencias distintas antes de guardar.':'Saldos actualizados. Revisa las diferencias antes de guardar.':'');
 }catch(error){if(current(version,username,target))message(error.message)}
 finally{busy=false;if(current(version,username,target)){render();controls()}}
}
async function importFile(event){
 const input=event?.target||$('#warehouseInventoryImportFile'),file=input.files?.[0];
 if(!file)return;
 const version=view,username=owner,target=warehouse,original=draft,source=lastSnapshot;
 try{
  if(busy||report||!draft||draft.attempt)return;
  if(administrator()!==username)return;
  if(!snapshotIsCurrent())throw new Error('Actualiza los saldos para comprobar el catálogo y el laboratorio antes de importar.');
  if(!Number.isFinite(file.size)||file.size>5*1024*1024)throw new Error('El archivo de conteo debe tener como máximo 5 MiB.');
  const text=await file.text();
  if(!current(version,username,target)||draft!==original||busy||report||draft.attempt||!snapshotIsCurrent()||lastSnapshot!==source)return;
  let value;try{value=JSON.parse(text.replace(/^\uFEFF/,''))}catch{throw new Error('No se pudo leer el JSON. Exporta una revisión válida desde el escritorio.');}
  const prepared=prepareImport(value,draft,source);
  if(hasValues()&&!window.confirm('¿Reemplazar el conteo local de '+warehouses[target]+' con las '+prepared.importMeta.count+' filas del archivo?'))return;
  const next={...draft,...prepared,mode:'physical',operationId:crypto.randomUUID()};
  store(next);draft=next;$('#warehouseInventorySearch').value='';$('#warehouseInventoryCatalog').value='';render();
  message(prepared.importMeta.count+' conteos cargados para revisión en '+warehouses[target]+'.'+
   (prepared.importMeta.skippedRows?' Las '+prepared.importMeta.skippedRows+' filas de otras bodegas quedan sin cargar; selecciona cada bodega e importa el archivo allí.':'')+
   ' No se ha enviado ningún cambio. Pulsa Guardar inventario después de revisar.');
 }catch(error){if(current(version,username,target))message(error.message)}
 finally{input.value='';controls()}
}
function clear(){
 if(busy||draft?.attempt||!draft)return;
 try{
  if(administrator()!==owner)return;
  if(hasValues()&&!window.confirm('¿Limpiar el conteo de esta bodega?'))return;
  const next={...draft,values:{},operationId:crypto.randomUUID()};delete next.importMeta;store(next);draft=next;render();message('');
 }catch(error){message(error.message)}
}
async function save(){
 if(busy||!draft||report)return;
 const version=view,username=owner,target=warehouse,saved=draft;
 try{
  if(administrator()!==username)return;
  if(!navigator.onLine)throw new Error('Conéctate para guardar el inventario.');
  const payload=prepareRequest(saved);
  if(saved.importMeta){
   if(saved.importMeta.sourceUrl!==connection().url)throw new Error('Este conteo importado pertenece a otro servicio.');
   if(snapshotIsCurrent())importProvenance(saved.importMeta,lastSnapshot);
   else if(!saved.attempt)throw new Error('Actualiza los saldos para comprobar el laboratorio antes de guardar el conteo importado.');
   const source=connection();
   busy=true;controls();message('Comprobando el laboratorio antes de guardar…');
   const verification=await window.SKAdminAuth.request('adminWarehouseInventoryV1',{mode:'get',warehouse:target});
   if(!current(version,username,target)||source.url!==connection().url||source.token!==connection().token||administrator()!==username)
    throw new Error('La conexión o la sesión cambió durante la comprobación. Revisa el acceso antes de guardar.');
   if(verification.protocol!==protocol||verification.warehouse!==target)throw new Error('No se pudo comprobar el laboratorio antes de guardar.');
   importProvenance(saved.importMeta,verification);
  }
  if(saved.attempt)store(saved);
  else{
   saved.attempt=payload;
   try{store(saved)}catch(error){delete saved.attempt;throw error}
  }
  busy=true;controls();message('Guardando inventario…');
  const result=await window.SKAdminAuth.request('adminWarehouseInventoryV1',payload);
  if(!acknowledged(saved,result))throw new Error('No se recibió la confirmación del inventario. Reintenta el guardado.');
  localStorage.removeItem(key(username,target));
  if(current(version,username,target)){
   report=result.inventory;draft=null;$('#warehouseInventoryCatalog').value='';render();message('Inventario confirmado.');
   $('#warehouseInventoryHistoryLabel').hidden=true;
  }
  window.dispatchEvent(new Event('skweb-inventory-refresh'));
  window.skSyncApi?.schedule?.(100);
 }catch(error){
  const rejected=/cantidad cambió en la base central|revisión.*cambi|criterio no permite|existencia fue retirada|requiere una cantidad entera|rol.*Administrador|solo un administrador|Solicitud no válida/i.test(error.message);
  if(rejected){delete saved.attempt;saved.operationId=crypto.randomUUID();try{store(saved)}catch{}}
  if(current(version,username,target))message(error.message+(rejected?' Revisa los saldos y el conteo.':' El borrador se conserva.'));
 }finally{busy=false;if(current(version,username,target)){render();controls()}}
}
async function loadHistory(id=''){
 if(busy)return;
 const version=view,username=owner,target=warehouse;
 try{
  if(administrator()!==username)return;
  if(window.SKHistoryClient)return await window.SKHistoryClient.open({warehouse:target,series:['warehouseInventories'],...(id?{id}:{}),title:'Historial de inventarios'});
  if(!navigator.onLine)throw new Error('Conéctate para consultar el historial.');
  busy=true;controls();message('Consultando inventarios…');
  const result=await window.SKAdminAuth.request('adminWarehouseInventoryV1',{mode:'history',warehouse:target,...(id?{id}:{})});
  if(!current(version,username,target))return;
  if(result.protocol!==protocol||result.warehouse!==target||!Array.isArray(result.history))throw new Error('No se recibió el historial.');
  history=result.history;
  $('#warehouseInventoryHistorySelect').innerHTML='<option value="">Selecciona un inventario</option>'+history.map(row=>
   `<option value="${esc(row.id)}">${esc(displayDate(row.recordedAt)+' · '+(row.recordedByName||''))}</option>`).join('');
  $('#warehouseInventoryHistorySelect').value=id;
  $('#warehouseInventoryHistoryLabel').hidden=false;
  report=result.inventory||null;if(report)$('#warehouseInventoryCatalog').value='';render();message(history.length?'':'No hay inventarios guardados.');
 }catch(error){if(current(version,username,target))message(error.message)}
 finally{busy=false;controls()}
}
window.SKWarehouseInventory={mount,open};
})();
