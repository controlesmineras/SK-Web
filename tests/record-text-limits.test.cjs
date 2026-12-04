const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const source=read('backend/apps-script/Code.gs');
const rules=require('../record-text-limits.js');
const admin={username:'admin',role:'admin'};
function server(data){
 let cloud=structuredClone(data),writes=0;
 const api=vm.createContext({LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})}});
 vm.runInContext(source,api);
 Object.assign(api,{findFile_:()=>1,readFile_:()=>structuredClone(cloud),writeFile_:(_,next)=>{cloud=structuredClone(next);writes++},json_:x=>x});
 return {api,read:()=>cloud,writes:()=>writes};
}
test('el navegador y la base central utilizan las mismas reglas de longitud',()=>{
 const start='function createRecordTextLimits(){';
 const shared=read('record-text-limits.js').slice(read('record-text-limits.js').indexOf(start)).split('\nif(typeof module')[0].trim();
 assert.ok(source.includes(shared));
 for(const key of ['observaciones','notes','note','nota','observación']){
  rules.check({[key]:'ñ'.repeat(150)});assert.throws(()=>rules.check({[key]:'ñ'.repeat(151)}),/150 caracteres/);
 }
 rules.check({enlace:'a'.repeat(4096)});assert.throws(()=>rules.check({enlace:'a'.repeat(4097)}),/4096/);
 assert.throws(()=>rules.check({detalles:[{notes:'a'.repeat(151)}]}),/150/);
});
test('el presupuesto corresponde a un registro y el lote mantiene su capacidad',()=>{
 const {api}=server({});
 const row={id:'a',syncState:'pending',observaciones:'x'.repeat(150)};
 api.checkPendingText_({novelties:Array.from({length:1000},(_,i)=>({...row,id:String(i)}))},{});
 assert.throws(()=>rules.check({elementos:Array.from({length:150},()=>({texto:'a'.repeat(500)}))}),/registro es demasiado extenso/);
});
test('una fila histórica sigue legible y editable en otros campos; una observación nueva cumple los 150',()=>{
 const original={id:'old',assetId:'a',fechaNovedad:'2020-10-01',horaNovedad:'10:00',descripcion:'Revisión',observaciones:'H'.repeat(420),updatedAt:'2020-10-01T15:00:00Z'};
 const s=server({novelties:[original],assets:[{id:'a',clase:'YT',fechaNovedad:'2022-01-01',horaNovedad:'09:00'}]});
 s.api.checkPendingText_({novelties:[{...original,syncState:'pending',horaNovedad:'09:30'}]},s.read());
 const request={id:'old',assetId:'a',operationId:'ajuste',baseRevision:original.updatedAt,values:{horaNovedad:'08:40',observaciones:original.observaciones}};
 const updated=s.api.adminEditNovelty_(request,admin).novelty;
 assert.equal(updated.observaciones,original.observaciones);assert.equal(updated.horaNovedad,'08:40');
 assert.throws(()=>s.api.adminEditNovelty_({...request,operationId:'otro',baseRevision:updated.updatedAt,values:{observaciones:'Z'.repeat(151)}},admin),/150/);
 assert.equal(s.writes(),1);
 const corrected=s.api.adminEditNovelty_({...request,operationId:'breve',baseRevision:updated.updatedAt,values:{observaciones:'Recibido por el funcionario del turno.'}},admin);
 assert.equal(corrected.novelty.observaciones,'Recibido por el funcionario del turno.');
});
test('las cuatro páginas cargan las reglas también desde su caché offline',()=>{
 for(const dir of ['','plaza/','produccion/','frentes/']){
  const html=read(dir+'index.html'),sw=read(dir+'sw.js');
  const script=html.match(/src="([^"]*record-text-limits\.js\?v=[^"]+)"/)[1];
  assert.ok(sw.includes(script));assert.ok(html.includes('appVersionStamp'));
 }
});
