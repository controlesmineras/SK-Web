// La ficha y el historial comparten ubicacion. Novedades la desglosa solo al capturar o corregir.
function createInspectionLocation(){
 'use strict';
 const clean=value=>String(value??'').trim();
 const fold=value=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 // Solo palabras completas del vocabulario de mina. Los nombres y códigos quedan como se escribieron.
 const spelling=new Map(['guía','socavón','túnel','galería','ventilación','producción','bodega','corte','nivel','plomo']
  .map(word=>[fold(word),word]));
 spelling.set('socabon','socavón');
 function correctPlace(value){
  return clean(value).replace(/\s+/g,' ').replace(/(^|[\s,(])([\p{L}\p{M}]+)(?=$|[\s,.)])/gu,(match,separator,word,index)=>{
   const corrected=spelling.get(fold(word));
   if(!corrected)return match;
   const capital=index===0||word[0]===word[0].toUpperCase();
   return separator+(capital?corrected[0].toUpperCase()+corrected.slice(1):corrected);
  });
 }
 function suggestions(values){
  // El catálogo de altas y los registros anteriores conservan la bodega de Producción.
  const levelFour=/^bodega(?: (?:de )?produccion)?\s*[-–—]?\s*(?:n\.?|nivel)\s*4$/;
  return [...new Set(values.map(clean).filter(value=>value&&!levelFour.test(fold(value).replace(/\s+/g,' '))))];
 }
 function split(value){
  const match=/^socav[oó]n(?:\s*[,·]\s*(.+))?$/i.exec(clean(value));
  if(!match)return null;
  const tail=clean(match[1]);
  const level=/^nivel\s+(\d+)(?:\s*[,·]\s*(.+))?$/i.exec(tail);
  return {nivel:level?.[1]||'',corteLugar:level?clean(level[2]):tail};
 }
 function format(nivel,corteLugar){
  const level=clean(nivel),place=correctPlace(corteLugar);
  if(level&&!/^\d+$/.test(level))throw new Error('En Nivel ingresa solo números.');
  const cut=/^\d+[a-z]*$/i.test(place)?'Corte '+place:place;
  return ['Socavón',level&&'Nivel '+level,cut].filter(Boolean).join(', ');
 }
 function attachDetail(form,{currentLocation=()=>'',picker=false}={}){
  const location=form.elements.ubicacion,label=location.closest('label');
  location.lang='es-CO';location.spellcheck=true;location.setAttribute('autocorrect','off');
  const field=document.createElement('div'),edit=document.createElement('button');
  const select=document.createElement('select'),custom=document.createElement('label');
  if(picker)select.setAttribute('aria-label','Ubicación');
  const other=new Option('Otra ubicación…','');
  field.className='novLocationField';label.replaceWith(field);
  location.replaceWith(select);
  custom.append('Otra ubicación',location);
  field.append(label,edit,custom);
  edit.type='button';edit.textContent='Editar nivel y corte';edit.setAttribute('aria-haspopup','dialog');
  const available=()=>!location.disabled&&!location.readOnly;
  const display=value=>window.SKAssetRules.displayLocation(value);
  const parts=value=>split(display(value));
  const catalogLabel=value=>window.SKFormOptions?.optionLabel?.('asset.location',value)??value;
  let previous=location.value,dialog=null,applying=false,enteringOther=false;
  function closeDetail(){
   if(dialog){dialog.close();dialog.remove();dialog=null;}
  }
  function reset(){
   closeDetail();
   enteringOther=false;
   update();
  }
  function update(){
   const raw=clean(location.value),before=catalogLabel(display(currentLocation()));
   const inMine=parts(raw),locked=!available();
   if(locked)closeDetail();
   const catalog=window.SKFormOptions?.values('asset.location')||['Plaza Blending','Socavón','Extraviado'];
   const values=suggestions([...catalog.map(catalogLabel),...(picker?['Bodega']:[]),'Socavón','Desechado/a',parts(before)?'':before]
    .map(value=>/^socav[oó]n(?: \(interior de mina\))?$/i.test(clean(value))?'Socavón':value));
   if(locked&&raw&&!values.includes(raw))values.push(raw);
   const options=values.map(value=>{
    if(value!=='Socavón')return new Option(value,value);
    const detail=inMine&&display(raw).replace(/^socav[oó]n[,·]?\s*/i,'');
    return new Option('Socavón (interior de mina)'+(detail?' · '+detail:''),'Socavón');
   });
   select.replaceChildren(new Option(picker?'Sin ubicación registrada':before?'Sin cambio · '+before:'Sin cambio',''),...options,other);
   select.disabled=locked;
   select.value=inMine?'Socavón':raw;
   const free=!locked&&(enteringOther||Boolean(raw&&!inMine&&!values.includes(raw)));
   if(free)other.selected=true;
   custom.hidden=!free;
   edit.hidden=locked||free||!parts(raw||currentLocation());
   if(!dialog)previous=location.value;
  }
  function apply(value){
   applying=true;
   location.value=value;
   for(const name of ['input','change'])location.dispatchEvent(new Event(name,{bubbles:true}));
   applying=false;
   update();
  }
  function open(fromSelect=false){
   if(dialog||!available())return;
   const raw=clean(location.value);
   const selected=parts(raw||currentLocation());
   if(!fromSelect&&!selected)return;
   const initial=selected&&(selected.nivel||selected.corteLugar)?selected:
    (selected&&parts(previous||currentLocation()))||{nivel:'',corteLugar:''};
   const restore=fromSelect?location.value:previous;
   dialog=document.createElement('dialog');
   dialog.className='novLocationDialog';
   dialog.setAttribute('aria-labelledby','novLocationTitle');
   const example='370, plomo, guía, bodega Producción';
   dialog.innerHTML=`<form>
    <h3 id="novLocationTitle">Ubicación en socavón</h3>
    <label>Nivel<input name="nivel" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="4" title="Ingresa solo números" autofocus></label>
    <div class="novRoleField">
     <label><span>Corte o lugar</span><input name="corteLugar" type="text" lang="es-CO" spellcheck="true" autocorrect="off" autocomplete="off" placeholder="${example}"></label>
     <details class="novRoleHelp"><summary class="assetFieldInfo" aria-label="Información sobre corte o lugar"></summary>
      <p>Ingresa el corte o la ubicación específica. Por ejemplo, ${example}.</p>
     </details>
    </div>
    <p role="alert" hidden></p>
    <div><button type="button" class="secondary">Cancelar</button><button type="submit">Aceptar</button></div>
   </form>`;
   const detail=dialog.querySelector('form'),{nivel,corteLugar}=detail.elements;
   nivel.value=initial.nivel;corteLugar.value=initial.corteLugar;
   nivel.addEventListener('beforeinput',e=>{if(e.data&&/\D/.test(e.data))e.preventDefault();});
   function finish(value,accepted=false){
    closeDetail();
    if(accepted)enteringOther=false;
    if(location.value!==value)apply(value);else update();
    (custom.hidden?select:location).focus({preventScroll:true});
   }
   detail.querySelector('[type="button"]').onclick=()=>finish(restore);
   dialog.oncancel=e=>{e.preventDefault();finish(restore);};
   detail.onsubmit=e=>{
    e.preventDefault();
    let value;
    try{
     value=format(nivel.value,corteLugar.value);
     window.SKRecordLimits?.check({ubicacion:value});
    }catch(error){
     const message=detail.querySelector('[role="alert"]');
     message.textContent=error.message;message.hidden=false;return;
    }
    finish(value,true);
   };
   document.body.append(dialog);
   dialog.showModal();
   nivel.focus();nivel.select();
  }
  function input(event){
   if(applying||dialog||!available()||event.isComposing)return;
   if(event.type==='change'||/^socab[oó]n$/i.test(clean(location.value)))location.value=correctPlace(location.value);
   const value=clean(location.value);
   edit.hidden=true;
   if(/^socav[oó]n$/i.test(value)||(event.type==='change'&&parts(value)))open();
   else if(event.type==='change')previous=location.value;
  }
  select.onchange=()=>{
   if(!available())return;
   if(other.selected){
    enteringOther=true;
    apply('');
    location.focus();
   }else if(select.value==='Socavón'){
    open(true);
   }else{
    enteringOther=false;
    apply(select.value);
   }
  };
  edit.onclick=()=>open();
  location.addEventListener('focus',()=>{if(!dialog)previous=location.value;});
  location.addEventListener('input',input);
  location.addEventListener('change',input);
  form.addEventListener('reset',()=>{closeDetail();queueMicrotask(reset)});
  form.closest('dialog')?.addEventListener('close',reset);
  update();
  return {update,reset};
 }
 const editors=new WeakMap();
 function placement(asset,rules){
  const custody=rules.custody(asset),mine=custody.mine;
  if(custody.warehouse)return {minaActual:mine,ubicacion:'Bodega',locationWarehouse:custody.warehouse};
  let detail=rules.inspectionLocation(asset);
  const destination=detail.split(/\s*·\s*/);
  if(mine&&fold(destination[0]).replace(/^(?:mina |a )/,'')===fold(mine))detail=destination.slice(1).join(' · ');
  return {minaActual:mine,ubicacion:detail,locationWarehouse:''};
 }
 function locationPatch(place,catalog){
  if(!catalog.locationMines().includes(place.minaActual))throw new Error('Selecciona la mina actual.');
  if(place.ubicacion==='Bodega'&&!catalog.locationWarehouses(place.minaActual).includes(place.locationWarehouse)){
   throw new Error('Selecciona una bodega de la mina indicada.');
  }
  return {...place,locationVersion:2,locationWarehouseId:place.ubicacion==='Bodega'?
   catalog.locationWarehouseId(place.minaActual,place.locationWarehouse)||'':''};
 }
 function locationSummary(mine,detail){
  const area=clean(mine),name=fold(area).replace(/^(?:mina |a )/,'');
  const head=name==='segovia'?'Segovia':/^sandra k\.?$/.test(name)?'Mina Sandra K.':
   !area?'':/^mina\s/i.test(area)?area:'Mina '+area;
  const place=clean(detail).replace(/^socav[oó]n,\s*(?=nivel\s+\d)/i,'').replace(/,\s*Corte\b/g,', corte');
  return [head,place].filter(Boolean).join(' - ')||'Seleccionar ubicación';
 }
 function attach(form,settings={}){
  if(!settings.currentProfile)return attachDetail(form,settings);
  const location=form.elements.ubicacion,mine=form.elements.minaActual;
  const label=location.closest('label'),button=document.createElement('button');
  button.type='button';button.className='novLocationButton';button.setAttribute('aria-haspopup','dialog');
  location.type='hidden';label.append(button);
  // La mina y el detalle se confirman juntos desde Ubicación.
  mine.closest('label').hidden=true;
  let staged=null,dialog=null;
  const initial=()=>placement(settings.currentProfile()||{},window.SKAssetRules);
  const display=value=>{const name=window.SKAssetRules.displayLocation(value);return window.SKFormOptions?.optionLabel('asset.location',name)??name;};
  const locked=()=>location.readOnly||location.disabled;
  function show(){
   const value=staged||initial(),raw=locked()?location.value:value.ubicacion;
   const detail=raw==='Bodega'&&value.locationWarehouse?value.locationWarehouse:display(raw);
   const text=locationSummary(value.minaActual,detail);
   button.textContent=text;
   button.setAttribute('aria-label',locked()?'Ubicación: '+text:'Editar ubicación: '+text);
   button.disabled=locked();
  }
  function update(){
   if(dialog&&locked())dialog.close();
   show();
  }
  function reset(){
   if(dialog)dialog.close();
   staged=null;show();
  }
  function open(){
   if(dialog||locked())return;
   const original=staged||initial(),catalog=window.SKFormOptions;
   const screen=document.createElement('dialog');dialog=screen;
   screen.className='novLocationDialog';
   screen.setAttribute('aria-label','Ubicación del activo');
   screen.innerHTML='<form><h3>Ubicación del activo</h3><label>Mina<select name="mine" aria-label="Mina" autofocus></select></label><label>Ubicación<input name="ubicacion" type="text" autocomplete="off"></label><label hidden>Bodega<select name="warehouse"></select></label><p role="alert" hidden></p><div><button type="button" class="secondary">Cancelar</button><button type="submit">Aceptar</button></div></form>';
   const draft=screen.querySelector('form'),fields=draft.elements;
   const mineField=fields.mine,place=fields.ubicacion,warehouse=fields.warehouse;
   function populate(control,list,placeholder,value){
    control.replaceChildren(new Option(placeholder,''),...list.map(name=>new Option(name,name)));
    control.value=value;
   }
   const mines=catalog.locationMines();
   populate(mineField,[...new Set([...mines,original.minaActual].filter(Boolean))],'Seleccionar mina…',original.minaActual);
   place.value=display(original.ubicacion);
   const originalDetail=()=>mineField.value===original.minaActual?original.ubicacion:'';
   const selector=attachDetail(draft,{currentLocation:originalDetail,picker:true});
   const message=draft.querySelector('[role="alert"]');
   function warehouses(value){
    const active=fold(clean(place.value))==='bodega',names=catalog.locationWarehouses(mineField.value);
    const previous=mineField.value===original.minaActual&&value===original.locationWarehouse&&value;
    populate(warehouse,[...new Set([...names,previous].filter(Boolean))],'Seleccionar bodega…',value||'');
    warehouse.closest('label').hidden=!active;warehouse.disabled=!active;warehouse.setAttribute('aria-required',String(active));
    if(active&&!names.length&&!previous){
     message.textContent='Esta mina no tiene bodegas configuradas en Catálogos de opciones.';message.hidden=false;
    }else message.hidden=true;
   }
   warehouses(original.locationWarehouse);
   mineField.onchange=()=>{
    place.value=display(originalDetail());
    selector.reset();
    warehouses(mineField.value===original.minaActual?original.locationWarehouse:'');
   };
   place.addEventListener('input',()=>warehouses(warehouse.value));
   place.addEventListener('change',()=>warehouses(warehouse.value));
   warehouse.onchange=()=>{message.hidden=true};
   screen.querySelector('button.secondary').onclick=()=>screen.close();
   draft.onsubmit=event=>{
    event.preventDefault();
    const raw=catalog.catalogValue('asset.location',clean(place.value));
    const next={minaActual:mineField.value,ubicacion:fold(clean(raw))==='bodega'?'Bodega':raw,
     locationWarehouse:fold(clean(raw))==='bodega'?warehouse.value:''};
    // La ficha puede contener valores históricos retirados, que siguen siendo válidos si no se tocan.
    const same=base=>next.minaActual===base.minaActual&&next.ubicacion===catalog.catalogValue('asset.location',display(base.ubicacion))&&next.locationWarehouse===base.locationWarehouse;
    if(same(original)){screen.close();return;}
    const revert=same(initial());
    if(!revert){
     try{locationPatch(next,catalog);}catch(error){message.textContent=error.message;message.hidden=false;return;}
    }
    staged=revert?null:next;
    const nextMine=staged?.minaActual||settings.originalRecord?.minaActual||'';
    if(nextMine&&![...mine.options].some(option=>option.value===nextMine))mine.add(new Option(nextMine,nextMine));
    mine.value=nextMine;location.value=staged?.ubicacion??settings.originalRecord?.ubicacion??'';
    for(const name of ['input','change'])location.dispatchEvent(new Event(name,{bubbles:true}));
    show();screen.close();
   };
   screen.addEventListener('close',()=>{selector.reset();screen.remove();if(dialog===screen)dialog=null;},{once:true});
   document.body.append(screen);screen.showModal();
  }
  function write(data){
   if(locked()){
    if(settings.originalRecord?.ubicacion&&settings.originalRecord.ubicacion!==location.value){
     data.locationWarehouse='';data.locationWarehouseId='';
    }
    return;
   }
   if(!staged)return;
   Object.assign(data,locationPatch(staged,window.SKFormOptions));
  }
  editors.set(form,write);button.onclick=open;
  form.addEventListener('reset',()=>queueMicrotask(reset));
  form.closest('dialog')?.addEventListener('close',reset);
  update();
  return {update,reset};
 }
 function write(form,data){editors.get(form)?.(data)}
 return {split,format,attach,write,suggestions,placement,locationPatch,locationSummary};
}
if(typeof window!=='undefined')window.SKInspectionLocation=createInspectionLocation();
if(typeof module==='object'&&module.exports)module.exports=createInspectionLocation();
