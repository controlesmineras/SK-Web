const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const load=(globals={})=>{
 const window={addEventListener(){},SKAssetHistory:require('../asset-history.js')};
 const ctx=vm.createContext({window,...globals});
 for(const file of ['asset-record-rules.js','asset-field-compat.js','asset-search.js','asset-list-order.js']){
  vm.runInContext(fs.readFileSync(require.resolve('../'+file),'utf8'),ctx);
 }
 return {ctx,window,...window.SKAssetOwnership};
};
const base={id:'fixture',clase:'YT',mina:'Sandra K',ubicacion:'Mina Providencia'};
test('solo resalta otra mina identificada y respeta el origen antes que la propiedad',()=>{
 const {isAwayFromOrigin}=load();
 for(const asset of [base,{...base,mina:'Providencia',minaOrigen:'Sandra K.'},{...base,ubicacion:'Providencia'}]){
  assert.equal(isAwayFromOrigin(asset),true);
 }
 for(const asset of [
  {...base,ubicacion:'Mina Sandra K.'},{...base,mina:'SK 3-7',ubicacion:'Mina Sandra K.'},{...base,minaOrigen:'Providencia'},
  ...['Socavón','Bodega de Superficie','Bodega de Producción-N. 4','Segovia','Mina Sin registrar','Desechado/a',''].map(ubicacion=>({...base,ubicacion})),
  {...base,mina:'Sin registrar'}
 ])assert.equal(isAwayFromOrigin(asset),false,JSON.stringify(asset));
});
test('el marcador va en Ubicación y no reemplaza el estilo de baja',()=>{
 const {renderPickerRows}=load(),box={};
 renderPickerRows(box,null,[{...base,estado:'Dado/a de baja'},{...base,id:'local',ubicacion:'Socavón'}],'','');
 assert.match(box.innerHTML,/assetRowRetired/);
 assert.match(box.innerHTML,/Ubicación<\/span><span class="assetListValue assetLocationAway" title="Ubicado en otra mina">Mina Providencia/);
 assert.equal(box.innerHTML.split('assetLocationAway').length,2);
});

test('Consultas usa el origen de la ficha proyectada y conserva texto de ubicación',()=>{
 const body={},nodes=new Map();
 const document={getElementById(id){
  if(!nodes.has(id))nodes.set(id,{value:'',replaceChildren(){}});
  return nodes.get(id);
 }};
 document.getElementById('assetQueryList').querySelector=()=>({tBodies:[body],tHead:{rows:[{}]},style:{setProperty(){}}});
 const {ctx,window}=load({document,Option:class {}});
 const source=fs.readFileSync(require.resolve('../asset-query.js'),'utf8');
 vm.runInContext(source.replace(/ mount\(\);\n\}\)\(\);/,' window.drawFixture=fixture=>{rows=fixture;draw()};\n})();'),ctx);
 const asset={...base,mina:'Providencia'};
 const record=(asset,projection)=>({asset,projection,clase:'YT',searchIndex:'',values:window.SKAssetOwnership.pickerValues(asset)});
 window.drawFixture([record(asset,{asset:{...asset,minaOrigen:'Sandra K'}}),record({...base,id:'local',ubicacion:'Socavón'})]);
 const marked=body.innerHTML.match(/assetLocationAway" title="Ubicado en otra mina">([^<]*)/g);
 assert.deepEqual(marked,['assetLocationAway" title="Ubicado en otra mina">Mina Providencia']);
});
