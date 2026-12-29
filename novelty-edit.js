(()=>{
 'use strict';
 const read=(store,id)=>idbResult(db.transaction(store).objectStore(store).get(id));
 const catalogLabel=(key,value)=>window.SKFormOptions?.optionLabel?.(key,value)??value;
 const clean=value=>String(value||'').trim();
 const personLabel=person=>[person.nombre,person.documento].filter(Boolean).join(' · ');
 const description=value=>clean(value).replace(/\s*\([^()]*\)\s*$/,'').trim();
 let opening=false;
 async function open(id,selected){
  if(!window.SKAdminAuth?.isAdmin?.())throw new Error('Solo un administrador puede editar novedades.');
  if(opening||document.getElementById('noveltyEditDialog'))return;
  opening=true;
  try{await openEditor(id,selected)}finally{opening=false}
 }
 async function openEditor(id,selected){
  const local=await read('novelties',id);
  if(selected&&local?.syncState==='pending')throw new Error('Esta novedad tiene cambios pendientes. Sincroniza antes de editarla.');
  const original=selected||local;
  if(original?.kind==='warehouseAssetMovement')throw new Error('El movimiento confirmado en la bodega es de solo lectura.');
  if(!original||original.deleted||original.reversed||original.reversedAt||original.reversado||original.syncState==='pending')
   throw new Error('Selecciona una novedad vigente y sincronizada.');
  const [asset,people,currentDocuments]=await Promise.all([assetForOperation(original.assetId,undefined,original,'edit'),all('personal'),window.SKActasAdmin.rows('ACTA')]);
  const documents=[...new Map([...(window.SKHistoryClient?.documentIndex?.()||[]).filter(row=>!row.deleted&&row.tipo!=='OFICIO'),...currentDocuments].map(row=>[row.id,row])).values()];
  if(!asset||asset.deleted)throw new Error('Este activo ya no está disponible.');
  const dialog=document.createElement('dialog');dialog.id='noveltyEditDialog';dialog.setAttribute('aria-labelledby','noveltyEditTitle');
  dialog.innerHTML='<h2 id="noveltyEditTitle">Editar novedad</h2><p class="editAsset"></p><form><div class="editFields"></div><p class="editFeedback" role="status" hidden></p><div class="editActions"><button type="button" class="secondary">Cancelar</button><button type="submit">Guardar cambios</button></div></form>';
  dialog.querySelector('.editAsset').textContent=assetLabel(asset);
  const form=dialog.querySelector('form'),fields=form.querySelector('.editFields'),feedback=form.querySelector('[role="status"]');
  function field(label,name,tag,type,value){
   const wrapper=document.createElement('label'),control=document.createElement(tag);
   control.name=name;if(type)control.type=type;control.value=value||'';
   wrapper.append(label,control);fields.append(wrapper);return control;
  }
  function choices(label,name,values,value,blank='Sin cambio'){
   const select=field(label,name,'select');select.add(new Option(blank,''));
   for(const item of new Set([...values,value].filter(Boolean)))select.add(new Option(name==='descripcion'?catalogLabel('novelty.description',item):item,item));
   select.value=value||'';return select;
  }
  const when=window.SKAssetHistory.localTime(original.occurredAt||original.createdAt);
  field('Fecha de la novedad','fechaNovedad','input','date',original.fechaNovedad||when.date).required=true;
  field('Hora de la novedad','horaNovedad','input','time',original.horaNovedad||when.time).required=true;
  const options=key=>window.SKFormOptions?.values(key)||[];
  const rules=window.SKNoveltyForm,rescuer=rules.isRescuer(asset);
  const types=rules.descriptionsFor(asset,options('novelty.description')).map(description);
  const savedType=description(original.descripcion),legacyType=!rules.allowsDescription(asset,savedType);
  const type=choices('Novedad','descripcion',types,legacyType?'':savedType,legacyType?'Conservar novedad registrada':'Seleccionar novedad…');
  type.required=!legacyType;
  choices('Mina actual','minaActual',window.SKFormOptions.locationMines(),original.minaActual);
  choices('Área actual','areaActual',window.SKAssetRules.custodyAreas(),window.SKAssetRules.custodyAreaName(original.areaActual));
  const peopleList=document.createElement('datalist');peopleList.id='noveltyEditPeople';form.append(peopleList);
  const byLabel=new Map();
  for(const person of people.filter(p=>p.id&&!p.deleted).sort((a,b)=>clean(a.nombre).localeCompare(clean(b.nombre),'es'))){
   const label=personLabel(person);if(!label)continue;
   const key=byLabel.has(label)?label+' · '+person.id:label;byLabel.set(key,person);peopleList.append(new Option(key,key));
  }
  const personFields=[];
  const recorder=field('Quién registra','','input','text',window.SKAssetHistoryUI.registeredByLines({kind:'novelty',raw:original}).join(' · '));
  recorder.id='novEditRecorder';recorder.readOnly=true;recorder.className='derived';
  function personField(label,idField,nameField,docField,legacy){
   const name=original[nameField]||original[legacy],doc=original[docField],previous=people.find(person=>person.id===original[idField]);
   const saved=personLabel({nombre:name||previous?.nombre,documento:doc||previous?.documento})||original[idField]||'';
   const input=field(label,idField,'input','search',saved);input.setAttribute('list',peopleList.id);
   input.placeholder='Buscar por nombre o documento…';input.autocomplete='off';
   input.addEventListener('input',()=>input.setCustomValidity(''));
   personFields.push({input,saved,idField,nameField,docField});
   return input;
  }
  const responsible=personField('Responsable','responsableId','responsableNombre','documentoResponsable','nombreResponsable');
  const responsibleField=document.createElement('div');
  responsibleField.className='novRoleField';
  const responsibleLabel=responsible.closest('label');
  const help=document.querySelector('#noveltyForm .novRoleHelp').cloneNode(true);
  help.open=false;
  responsibleLabel.replaceWith(responsibleField);
  responsibleField.append(responsibleLabel,help);
  personField('Bodeguero/a que entrega o recibe','bodegueroId','bodegueroNombre','documentoBodeguero','nombreBodeguero');
  const state=choices('Estado','estado',options(rescuer?'asset.state.autorrescatador':'asset.state.standard'),original.estado);
  const location=field('Ubicación','ubicacion','input','text',catalogLabel('asset.location',original.ubicacion));location.placeholder='Escribe la ubicación';
  const historic=original.assetAfter||original.assetBefore||{};
  const correctionOnly=window.SKAdminAuth.retiredReadOnly?.(asset)===true;
  const inspectionLocation=correctionOnly?{update(){}}:window.SKInspectionLocation.attach(form,{originalRecord:original,currentProfile:()=>({
   ...historic,minaActual:original.minaActual||historic.minaActual,
   ubicacion:original.ubicacion||historic.ubicacion,
   locationWarehouse:original.ubicacion?original.locationWarehouse:historic.locationWarehouse,
   locationWarehouseId:original.ubicacion?original.locationWarehouseId:historic.locationWarehouseId
  })});
  const color=choices('Color del visor','estadoVisor',options('asset.viewerColor'),original.estadoVisor,'Seleccionar color…');
  const acta=choices('Acta','actaId',[],'','Seleccionar acta registrada…');
  for(const row of documents){
   const date=window.SKDateCalendar.displayDate(row.fecha);
   acta.add(new Option([window.SKActasAdmin.actaLabel(row),date,row.motivo||row.area].filter(Boolean).join(' · '),row.id));
  }
  if(original.actaId&&!documents.some(row=>row.id===original.actaId))acta.add(new Option('Acta anterior no disponible',original.actaId));
  acta.value=original.actaId||'';
  const notes=field('Observaciones','observaciones','textarea','',original.observaciones||original.notes);notes.rows=2;
  function conditional(control,visible){
   control.closest('label').hidden=!visible;control.disabled=!visible;control.required=visible;
  }
  let manualState=window.SKAssetHistory.isRetirementNotice(type.value)||window.SKAssetHistory.isLossNotice(state.value)?'':state.value;
  let manualLocation=window.SKAssetHistory.isRetiredState(state.value)||window.SKAssetHistory.isLossNotice(location.value)?'':location.value;
  function update(){
   const retirement=window.SKAssetHistory.isRetirementNotice(type.value);
   conditional(color,!correctionOnly&&rescuer&&rules.isVisorChange(type.value));
   conditional(acta,/^dad[oa](?:\/[oa])? de baja mediante acta$/i.test(type.value));
   const loss=window.SKAssetHistory.isLossNotice(type.value);
   state.disabled=retirement||loss;
   if(retirement||loss){
    const forcedState=loss?window.SKAssetHistory.lossFields().estado:rescuer?'Dado de baja':'Dado/a de baja';
    if(![...state.options].some(option=>option.value===forcedState))state.add(new Option(forcedState,forcedState));
    state.value=forcedState;
   }else state.value=manualState;
   location.readOnly=loss||window.SKAssetHistory.isRetiredState(state.value);
   location.value=loss?'Extraviado':location.readOnly?'Desechado/a':manualLocation;
   inspectionLocation.update();
   if(!location.readOnly)manualLocation=location.value;
  }
  if(correctionOnly){
   for(const control of [form.elements.minaActual,form.elements.areaActual,location,...personFields.map(field=>field.input),color]){
    control.disabled=true;control.closest('label').hidden=true;
   }
  }
  type.onchange=update;state.onchange=()=>{manualState=state.value;update()};location.oninput=location.onchange=()=>{manualLocation=location.value};update();
  let saving=false,lastDraft='',operationId='';
  const cancel=form.querySelector('.editActions [type="button"]'),save=form.querySelector('.editActions [type="submit"]');
  if(correctionOnly&&window.SKAdminAuth.canChangeNovelty(asset,original,'revert')){
   dialog.querySelector('h2').textContent='Corregir baja';
   const revert=document.createElement('button');revert.type='button';revert.textContent='Revertir baja y recuperar la ficha anterior';
   revert.onclick=async()=>{
    if(saving)return;
    saving=true;revert.disabled=true;
    try{if(await window.SKAssetHistoryUI.changeNovelty(id,'revert',selected))dialog.close();}
    catch(error){feedback.hidden=false;feedback.textContent=error.message;}
    finally{saving=false;revert.disabled=false;}
   };
   form.querySelector('.editActions').prepend(revert);
  }
  cancel.onclick=()=>dialog.close();dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault()});
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  form.onsubmit=async event=>{
   event.preventDefault();if(saving||!dialog.open)return;
   const values=Object.fromEntries(new FormData(form));
   if(values.ubicacion)values.ubicacion=values.ubicacion===catalogLabel('asset.location',original.ubicacion)
    ?original.ubicacion:(window.SKFormOptions?.catalogValue?.('asset.location',values.ubicacion)??values.ubicacion);
   for(const {input,saved,idField,nameField,docField} of personFields){
    delete values[idField];const value=clean(input.value);if(value===saved)continue;
    const person=byLabel.get(value);
    if(value&&!person){input.setCustomValidity('Selecciona un funcionario del listado.');input.reportValidity();return;}
    values[idField]=person?.id||'';values[nameField]=person?.nombre||'';values[docField]=person?.documento||'';
   }
   Object.assign(values,{estado:state.value,estadoVisor:color.disabled?'':color.value,actaId:acta.disabled?'':acta.value});
   if(legacyType&&!type.value){delete values.descripcion;delete values.estadoVisor;}
   if(values.observaciones===(original.observaciones||original.notes||''))delete values.observaciones;
   try{
    if(correctionOnly){
     for(const key of Object.keys(values))if(!['fechaNovedad','horaNovedad','descripcion','estado','observaciones','actaId'].includes(key))delete values[key];
    }else window.SKInspectionLocation.write(form,values);
    window.SKRecordLimits?.check(values,original);
   }catch(error){feedback.hidden=false;feedback.textContent=error.message;return;}
   const draft=JSON.stringify(values);
   if(draft!==lastDraft){operationId=uuid();lastDraft=draft;}
   saving=true;form.inert=true;cancel.disabled=save.disabled=true;feedback.hidden=false;feedback.textContent='Guardando corrección…';
   try{
    const current=await assetForOperation(asset.id,undefined,original,'edit');
    if(values.descripcion)rules.assertDescription(current,values.descripcion);
    await window.skSyncApi.editNovelty({id,assetId:asset.id,baseRevision:original.updatedAt||original.createdAt||'',operationId,values},selected);
   }catch(error){
    saving=false;form.inert=false;cancel.disabled=save.disabled=false;
    feedback.textContent=error.message;return;
   }
   dialog.close();
   const status=document.querySelector('#noveltySaveStatus');
   if(status){delete status.dataset.noveltyId;status.hidden=false;status.textContent='✓ Cambios guardados en la novedad.';}
   try{await refresh({savedNoveltyId:id})}catch(error){console.error(error)}
  };
  document.body.append(dialog);dialog.showModal();
 }
 async function correctRetirement(id){
  const auth=window.SKAdminAuth,history=window.SKAssetHistory;
  if(!auth?.canCorrectRetirement?.())throw new Error('Solo el administrador maestro puede corregir la baja.');
  if(opening||document.getElementById('noveltyEditDialog'))return;
  opening=true;
  try{
   const tx=db.transaction(assetProfileTables);
   const [stored,events]=await Promise.all([idbResult(tx.objectStore('assets').get(id)),idbResult(tx.objectStore('novelties').index('assetId').getAll(id))]);
   const asset=stored&&await currentAssetProfile(tx,stored);
   if(!asset||asset.deleted||!history.isRetired(asset))throw new Error('La ficha ya no está dada de baja. Vuelve a consultarla.');
   const pending=events.some(row=>row.syncState==='pending');
   if(stored.syncState==='pending'||pending)throw new Error('Sincroniza los cambios pendientes de este activo antes de corregir la baja.');
   let retirement=history.currentRetirement(asset,events);
   if(!retirement&&window.SKHistoryClient?.state?.()){
    if(!navigator.onLine)throw new Error('Conéctate para comprobar la baja en el historial.');
    if(asset.currentNoveltyId){
     const row=await window.SKHistoryClient.record({warehouse:'plaza',series:['novelties'],id:asset.currentNoveltyId,assetId:id});
     if(row)retirement=history.currentRetirement(asset,[row]);
    }else{
     const entries=await window.SKHistoryClient.collect({warehouse:'plaza',series:['novelties'],assetId:id});
     retirement=history.currentRetirement(asset,entries.filter(entry=>entry.confirmed).map(entry=>entry.row));
    }
   }
   if(!auth.canCorrectRetirement())throw new Error('La sesión cambió. Vuelve a abrir la ficha.');
   if(retirement){await openEditor(retirement.id,retirement);return;}
   if(!navigator.onLine||!window.skSyncApi.retiredAssetCorrectionAvailable())throw new Error('Conéctate y sincroniza SK Web para corregir la baja sin novedad vinculada.');
   openLegacyCorrection(asset);
  }finally{opening=false}
 }
 function openLegacyCorrection(asset){
  const dialog=document.createElement('dialog');dialog.id='noveltyEditDialog';dialog.setAttribute('aria-labelledby','retirementCorrectionTitle');
  dialog.innerHTML='<h2 id="retirementCorrectionTitle">Corregir baja</h2><p class="editAsset"></p><p>La ficha no tiene una novedad de baja para revertir. Indica el estado correcto y el motivo. La corrección quedará en el historial.</p><form><div class="editFields"><label>Estado correcto<select name="state" required><option value="">Seleccionar estado…</option></select></label><label>Motivo de la corrección<textarea name="reason" required maxlength="500" rows="3"></textarea></label></div><p role="status" aria-live="polite"></p><div class="editActions"><button type="button" class="secondary">Cancelar</button><button type="submit">Corregir baja</button></div></form>';
  dialog.querySelector('.editAsset').textContent=assetLabel(asset);
  const form=dialog.querySelector('form'),state=form.elements.state,reason=form.elements.reason,status=form.querySelector('[role="status"]');
  const rescuer=window.SKNoveltyForm.isRescuer(asset);
  for(const value of window.SKFormOptions.values(rescuer?'asset.state.autorrescatador':'asset.state.standard')){
   if(!window.SKAssetHistory.isRetired({estado:value}))state.add(new Option(value,value));
  }
  let saving=false,previousDraft,operationId;
  form.querySelector('[type="button"]').onclick=()=>dialog.close();
  dialog.oncancel=event=>{if(saving)event.preventDefault()};
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  form.onsubmit=async event=>{
   event.preventDefault();if(saving)return;
   const values={state:state.value,reason:reason.value.trim()};
   if(!values.reason){reason.focus();status.textContent='Indica el motivo de la corrección.';return;}
   const draft=JSON.stringify(values);
   if(draft!==previousDraft){previousDraft=draft;operationId=uuid();}
   saving=true;form.inert=true;status.textContent='Guardando la corrección…';
   try{
    const result=await window.skSyncApi.correctLegacyRetirement({assetId:asset.id,expectedUpdatedAt:asset.updatedAt||asset.createdAt||'',operationId,...values});
    dialog.close();
    await refresh({savedNoveltyId:result.novelty.id});await window.SKAssetAdminUI?.hydrateEdit?.();
   }catch(error){status.textContent=error.message;}
   finally{form.inert=false;saving=false;}
  };
  document.body.append(dialog);dialog.showModal();state.focus();
 }
 window.SKNoveltyEdit={open,correctRetirement};
})();
