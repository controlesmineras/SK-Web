const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');

const browser=vm.createContext({window:{addEventListener(){}}});
for(const file of ['asset-record-rules.js','asset-field-compat.js','asset-search.js','asset-list-order.js'])
 vm.runInContext(readFileSync(file,'utf8'),browser,{filename:file});
const {SKAssetRules:rules,SKAssetFields:fields,SKAssetOwnership:list}=browser.window;
const timestamp='2026-12-11T14:00:00Z';
const yt=(id,number,extra={})=>({
 id,clase:'YT',mina:'Sandra K',modelo:'28',serial:'serie-'+id,
 numeroClase:number,numeroYT:number,estado:'Operativo/a',ubicacion:'Bodega de Superficie',
 createdAt:timestamp,updatedAt:timestamp,syncState:'synced',...extra
});
const original=yt('original','4',{orden:'4',marcaActual:'IV',marcaInterna:'IV',numeroMarcaActual:'4',marcaAnterior:'4'});
const moved={...original,numeroClase:'5A',numeroYT:'5A',classNumberPolicy:'manual-v1',assetDetailsOnly:true};

function central(assets){
 let data={assets:structuredClone(assets),inventoryCriteria:[{id:'yt',name:'YT',isFixedAsset:true,usesSerial:true,active:true}],updatedAt:timestamp};
 let held=false;
 const lock={waitLock(){assert.equal(held,false);held=true;},releaseLock(){held=false;}};
 const c=vm.createContext({console,LockService:{getScriptLock:()=>lock}});
 vm.runInContext(readFileSync('backend/apps-script/Code.gs','utf8'),c);
 Object.assign(c,{
  json_:value=>value,findFile_:()=>'central',completePendingAssetMarks_:()=>false,
  readFile_:()=>structuredClone(data),
  writeFile_(_,value){assert.ok(held);data=structuredClone(value);}
 });
 return {
  sync(...rows){
   const pending=rows.map(row=>({...row,syncState:'pending'}));
   const result=c.adminSync_({assets:pending},'',{role:'admin',username:'test'});
   assert.equal(result.ok,true);
   assert.equal(held,false);
  },
  get:id=>data.assets.find(row=>row.id===id)
 };
}

test('5A se ve entre 5 y 6 y conserva la marca IV y su número 4',()=>{
 const row={...moved,numeroYT:'4'};
 assert.equal(fields.numero(row),'5A');
 const values=list.pickerValues(row);
 assert.equal(values.number,'5A');
 assert.equal(fields.marca(row),'IV');
 assert.equal(fields.canonical(row).numeroMarcaActual,'4');
 const rows=[yt('six','6',{clase:'YT29'}),row,yt('five','5',{modelo:'29'}),yt('ten','10')];
 assert.deepEqual(rows.sort(list.compare).map(fields.numero),['5','5A','6','10']);
 assert.equal(fields.numero({clase:'YT',numeroYT:'5A',orden:'4'}),'5A');
 assert.equal(fields.numero({clase:'YT',numeroYT:'IV',orden:'4'}),'4');
 assert.equal(fields.marca({clase:'YT',numeroYT:'IV',orden:'4'}),'IV');
});

test('La corrección libera el 4 y reserva 5A en ambos modelos de la misma mina',()=>{
 assert.equal(rules.mineIdentifierConflict([moved],yt('other','4')),null);
 assert.equal(rules.mineIdentifierConflict([moved],yt('other','5a',{clase:'YT 29',mina:'SK'})).field,'NÚMERO DE CLASE');
 assert.equal(rules.mineIdentifierConflict([moved],yt('other','5A',{mina:'Providencia'})),null);
 assert.equal(rules.mineIdentifierConflict([moved],yt('other','4',{numeroMarcaActual:'4'})).field,'NÚMERO DE MARCA');
 assert.equal(rules.mineIdentifierConflict([original],yt('other','04')).field,'NÚMERO DE CLASE');
});

test('Las altas usan el mayor entero de la mina, sin contar marcas, provisionales ni eliminados',()=>{
 const rows=[moved,yt('a','6',{marcaActual:'6'}),yt('b','7',{clase:'YT-29',marcaActual:'6CH',mina:'SK 3.7'}),
  yt('p','P55'),yt('c','68A',{orden:'90'}),yt('d','85',{deleted:true}),
  yt('e','101',{clase:'Columna'}),yt('f','45',{mina:'Providencia'}),
  yt('g','9',{estado:'Dado de baja'}),yt('h','',{numeroMarcaActual:'999'})];
 assert.equal(rules.automaticNumberEligible('YT'),true);
 assert.equal(rules.automaticNumberEligible('YT 29'),true);
 assert.equal(rules.automaticNumberEligible('Columna'),false);
 assert.equal(rules.classNumber(rows,yt('alt','')),'10');
 assert.equal(rules.classNumber(rows,yt('alt','',{clase:'YT28',mina:'Providencia'})),'46');
 assert.equal(rules.classNumber(rows,moved),'5A');
 assert.equal(rules.classNumber([],yt('alt','')),'1');
});

test('La base central acepta 4 → 5A, 5 → 4 y 5A → 5 sin modificar la marca',()=>{
 const db=central([original,yt('other','5')]);
 db.sync(moved);
 assert.equal(db.get('original').numeroClase,'5A');
 assert.throws(()=>db.sync(yt('other','5a',{modelo:'29'})),/NÚMERO DE CLASE/);
 db.sync(yt('other','4'));
 assert.equal(db.get('other').numeroClase,'4');
 db.sync({...moved,numeroClase:'5',numeroYT:'5'});
 const saved=db.get('original');
 assert.deepEqual([saved.numeroClase,saved.marcaActual,saved.numeroMarcaActual],['5','IV','4']);
});

test('La central respeta correcciones en el lote, resuelve altas concurrentes y conserva reintentos',()=>{
 const db=central([original,yt('a','6',{marcaActual:'6'}),yt('b','6',{marcaActual:'6CH'})]);
 const first=yt('new1','7',{classNumberPolicy:'auto-v1',modelo:'29'});
 const second=yt('new2','7',{classNumberPolicy:'auto-v1',createdAt:'2026-12-11T14:01:00Z'});
 const reserve=yt('b','7',{marcaActual:'6CH',classNumberPolicy:'manual-v1'});
 db.sync(second,reserve,first);
 assert.equal(db.get('b').numeroClase,'7');
 assert.equal(db.get('new1').numeroClase,'8');
 assert.equal(db.get('new2').numeroClase,'9');
 db.sync(first);
 assert.equal(db.get('new1').numeroClase,'8');
 db.sync({...second,numeroClase:'9A',numeroYT:'9A',classNumberPolicy:'manual-v1'});
 assert.equal(db.get('new2').numeroClase,'9A');
 db.sync({...first,id:'new3',serial:'third'});
 assert.equal(db.get('new3').numeroClase,'9');
 db.sync({...first,id:'new4',serial:'fourth',mina:'Providencia'});
 assert.equal(db.get('new4').numeroClase,'1');
});
