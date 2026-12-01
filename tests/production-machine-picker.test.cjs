const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('el buscador de consumos muestra la baja de la YT28 19 y permite elegir una YT habilitada',()=>{
 const app=fs.readFileSync('produccion/app.js','utf8');
 const input={value:'',blur(){}};
 const results={hidden:false,replaceChildren(...rows){this.rows=rows},querySelector(){return null}};
 const fields={tipoEquipo:{value:'YT'},assetId:{value:''}};
 const retired={id:'retired',clase:'YT',modelo:'28',marcaAnterior:'19',estado:'Dado/a de baja',ubicacion:'Desechado/a'};
 const working={id:'working',clase:'YT',modelo:'28',numeroMarcaActual:'20',estado:'Averiado/a'};
 const state={assets:[retired,working,{...retired,id:'deleted',deleted:true}]};
 const c=vm.createContext({window:{},state,fields,machineSearch:input,machineOptions:results,selectedMachineLabel:'',
  byId:()=>({}),norm:value=>String(value??'').toLowerCase(),
  document:{createElement:()=>({append(child){this.detail=child},setAttribute(){}})}});
 for(const file of ['asset-record-rules.js','asset-search.js'])vm.runInContext(fs.readFileSync(file,'utf8'),c);
 for(const [start,end] of [['const labelAsset=','const personLabel='],['function closeMachine()','function closeParts()'],['function availableForConsumption(','machineSearch.oninput=']]){
  vm.runInContext(app.slice(app.indexOf(start),app.indexOf(end)),c);
 }
 function search(value){
  input.value=value;results.hidden=false;c.filterMachines();return results.rows;
 }
 for(const value of ['19','baja','desechado']){
  const hits=search(value);
  assert.equal(hits.length,1);
  assert.match(hits[0].innerHTML.replaceAll(/<\/?mark>/g,''),/YT28 · 19/);
  assert.match(hits[0].detail.innerHTML.replaceAll(/<\/?mark>/g,''),/Dado\/a de baja · Ubicación: Desechado\/a/);
  assert.equal(hits[0].disabled,true);
  assert.equal(hits[0].onclick,undefined);
 }
 const models=search('YT28');
 assert.equal(models.length,2);
 models.find(row=>!row.disabled).onclick();
 assert.equal(c.selectedMachine().id,'working');
 working.estado='Dado/a de baja';
 assert.equal(c.selectedMachine(),undefined);
});
