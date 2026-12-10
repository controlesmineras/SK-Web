// Captura compartida por Admin y las dos altas de Plaza. Solo modifica la ficha en edición.
(()=>{
 'use strict';
 const states=new WeakMap(),text=value=>String(value??'').trim();
 const id=()=>crypto.randomUUID?.()||`${Date.now()}-${Math.random()}`;
 const assetId=host=>text(host.elements?.id?.value);
 function normalize(rows){return (Array.isArray(rows)?rows:[]).map(row=>({id:text(row?.id)||id(),description:text(typeof row==='string'?row:row?.description)})).filter(row=>row.description)}
 function mount(host){
  if(!host)return null;if(states.has(host))return states.get(host);
  const section=document.createElement('section');section.className='assetAccessories';section.hidden=true;
  section.innerHTML=`<button type="button" role="switch" aria-label="¿Es inalámbrica?" aria-checked="false" data-cordless hidden>¿Es inalámbrica?<span aria-hidden="true">No</span></button>
   <small data-saved-accessories hidden>Los accesorios ya guardados se conservan en la ficha.</small>
   <div data-accessory-panel hidden>
    <h3>ACCESORIOS <small>Opcional</small></h3>
    <label>¿TRAE ACCESORIOS?<select data-accessory-choice aria-label="¿Trae accesorios?"><option value="">Sin especificar</option><option value="yes">Sí</option><option value="no">No</option></select></label>
    <div data-accessory-details hidden><div data-accessory-list></div><button type="button" data-accessory-add>+ Agregar accesorio</button></div>
   </div>`;
  const anchor=host.querySelector('.assetFormActions,.assetRegisterActions');
  if(anchor)anchor.before(section);else host.append(section);
  const state={section,toggle:section.querySelector('[data-cordless]'),panel:section.querySelector('[data-accessory-panel]'),choice:section.querySelector('[data-accessory-choice]'),details:section.querySelector('[data-accessory-details]'),list:section.querySelector('[data-accessory-list]'),key:assetId(host),readOnly:false,cordless:false};
  states.set(host,state);
  state.toggle.addEventListener('click',()=>{
   if(state.readOnly)return;
   state.cordless=!state.cordless;state.touched=true;render(state);changed(host);
  });
  state.choice.addEventListener('change',()=>{if(state.choice.value==='yes'&&!state.list.children.length)addRow(state);render(state)});
  section.querySelector('[data-accessory-add]').addEventListener('click',()=>{if(state.readOnly)return;addRow(state).focus();changed(host)});
  host.closest('form')?.addEventListener('reset',()=>reset(host));
  if(!document.querySelector('#assetAccessoriesStyle')){
   const style=document.createElement('style');style.id='assetAccessoriesStyle';style.textContent=`
    .assetAccessories{grid-column:1/-1;min-width:0}
    .assetAccessories[hidden],.assetAccessories [hidden]{display:none!important}
    .assetAccessories [data-cordless]{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:46px;margin:0;padding:8px 12px;background:#f4f7fa;color:#21344b;border:1px solid #cbd5dd;border-radius:9px;font-size:.95rem;font-weight:600;text-transform:none}
    .assetAccessories [data-cordless] span{display:flex;align-items:center;gap:8px}
    .assetAccessories [data-cordless] span:after{content:"";width:38px;height:22px;border-radius:12px;background:radial-gradient(circle at 11px center,#fff 8px,transparent 9px) #63778a}
    .assetAccessories [data-cordless][aria-checked=true]{color:#154d38;border-color:#529476;background:#e1f2e9}
    .assetAccessories [data-cordless][aria-checked=true] span:after{background:radial-gradient(circle at 27px center,#fff 8px,transparent 9px) #176946}
    .assetAccessories [data-cordless]:focus-visible{outline:3px solid #397497;outline-offset:2px}
    .assetAccessories [data-saved-accessories]{display:block;margin-top:6px;color:#42596c}
    .assetAccessories [data-accessory-panel]{padding:12px;border:1px solid #d4dfe7;border-radius:12px;background:#f7fafc}
    .assetAccessories [data-cordless]:not([hidden])~[data-accessory-panel]{margin-top:10px}
    .assetAccessories h3{margin:0 0 12px;font-size:1rem}.assetAccessories h3 small{font-size:.8rem;font-weight:400;margin-left:8px}
    .assetAccessoryRow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:end;margin:12px 0}.assetAccessoryRow label{margin:0!important;min-width:0}.assetAccessoryRow textarea{width:100%;box-sizing:border-box;resize:vertical;min-height:66px;font-weight:400}.assetAccessoryRow button{grid-column:2;min-width:42px;min-height:42px;padding:8px!important}.assetAccessories [data-accessory-add]{margin-top:8px}`;document.head.append(style);
  }
  return state;
 }
 function changed(host){host.dispatchEvent(new Event('input',{bubbles:true}))}
 function addRow(state,value={}){
  const row=document.createElement('div');row.className='assetAccessoryRow';row.dataset.accessoryId=text(value.id)||id();
  const label=document.createElement('label');label.append('DESCRIPCIÓN DEL ACCESORIO');
  const input=document.createElement('textarea');input.rows=2;input.placeholder='Ej.: batería marcada con las letras del equipo';input.value=text(value.description);input.disabled=state.readOnly;label.append(input);
  const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','Quitar accesorio');remove.disabled=state.readOnly;
  remove.addEventListener('click',()=>{if(state.readOnly)return;row.remove();changed(state.section.closest('form'))});
  row.append(label,remove);state.list.append(row);return input;
 }
 function render(state){
  const {section,toggle,panel,details,cordless,readOnly}=state;
  section.hidden=!state.ask&&!state.allow;
  toggle.hidden=!state.ask;toggle.disabled=toggle.hidden||readOnly;
  toggle.setAttribute('aria-checked',String(cordless));
  toggle.querySelector('span').textContent=cordless?'Sí':'No';
  panel.hidden=state.ask?!cordless:!state.allow;
  section.querySelector('[data-saved-accessories]').hidden=!(state.ask&&!cordless&&state.savedRows);
  details.hidden=state.choice.value!=='yes';
  state.choice.disabled=panel.hidden||readOnly;
  details.querySelectorAll('textarea,button').forEach(control=>{control.disabled=state.choice.disabled||details.hidden});
 }
 function reset(host){
  const state=states.get(host);if(!state)return;
  Object.assign(state,{key:assetId(host),classKey:'',cordless:false,touched:false,known:false,savedRows:false});
  state.choice.value='';state.list.replaceChildren();render(state);
 }
 function configure(host,criterion,readOnly=false){
  const state=mount(host);if(!state)return;
  const key=assetId(host),classKey=text(criterion?.id||criterion?.name);
  if(state.key!==key||(!key&&state.classKey&&classKey&&state.classKey!==classKey))reset(host);
  if(classKey)state.classKey=classKey;
  state.ask=!!(criterion?.isFixedAsset&&criterion.askCordless);
  state.allow=!!(criterion?.isFixedAsset&&criterion.allowAccessories);
  state.readOnly=readOnly;render(state);
 }
 function load(host,asset){
  const state=mount(host);reset(host);state.key=text(asset.id);
  state.known=typeof asset.isCordless==='boolean';state.cordless=asset.isCordless===true;
  const rows=normalize(asset.accessories);state.savedRows=rows.length>0;
  state.choice.value=asset.hasAccessories===false?'no':asset.hasAccessories===true||rows.length?'yes':'';
  rows.forEach(row=>addRow(state,row));
  if(state.choice.value==='yes'&&!rows.length)addRow(state);
  render(state);
 }
 function read(host){
  const state=states.get(host);if(!state||state.section.hidden||state.readOnly)return {};
  // En una ficha anterior, guardar otro dato no convierte una respuesta desconocida en «No».
  const result=state.ask&&(!state.key||state.known||state.touched)?{isCordless:state.cordless}:{};
  // El editor combina este resultado con la ficha guardada. No sobrescribir listas ocultas.
  if(state.panel.hidden)return result;
  const hasAccessories=state.choice.value==='yes'?true:state.choice.value==='no'?false:null;
  return {...result,hasAccessories,accessories:hasAccessories?normalize([...state.list.children].map(row=>({id:row.dataset.accessoryId,description:row.querySelector('textarea').value}))):[]};
 }
 window.SKAssetAccessories={mount,configure,load,read,reset,normalize};
})();
