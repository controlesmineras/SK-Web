'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {openHistory,queryHistory,closeHistory}=require('../lib/history.cjs');

const fields=['serie','id','tipo','elemento_id','activo_id','hora_registro','fecha_movimiento','sincronizado_en','cantidad','saldo_anterior','saldo_nuevo','registrado_por','perfil','solicitado_por','bodeguero','referencia_id','datos'];
const normalized=value=>String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
function fixture(t,{legacy=false,source='central',rows=[]}={}){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'sk-history-')),file=path.join(directory,'historico.sqlite');
  const db=new DatabaseSync(file);
  db.exec('CREATE TABLE fuente (id TEXT PRIMARY KEY,bodega TEXT NOT NULL)');
  db.prepare('INSERT INTO fuente VALUES (?,?)').run('copied-source-id',source);
  const all=legacy?fields:[...fields,'fecha_orden','busqueda','version'];
  db.exec('CREATE TABLE registros ('+all.map(column=>column+(['cantidad','saldo_anterior','saldo_nuevo'].includes(column)?' REAL':' TEXT')).join(',')+',PRIMARY KEY(serie,id))');
  const insert=db.prepare('INSERT INTO registros ('+all.join(',')+') VALUES ('+all.map(()=>'?').join(',')+')');
  for(const input of rows){
    const row={serie:'blendingDeliveries',id:'one',tipo:'ENTREGA',elemento_id:'tool',cantidad:2,registrado_por:'Andrea',hora_registro:'2026-12-13T15:00:00.000Z',fecha_movimiento:'2026-12-13',fecha_orden:'2026-12-13T15:00:00.000Z',...input};
    row.datos=typeof input.datos==='string'?input.datos:JSON.stringify(input.datos??{id:row.id,itemName:'Llave',quantity:row.cantidad});
    row.busqueda=normalized(row.datos);row.version='fixture';insert.run(...all.map(column=>row[column]??null));
  }
  db.close();
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return file;
}
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('opens a real SQLite copy with metadata and leaves its bytes unchanged',t=>{
  const file=fixture(t,{rows:[{}]}),before=hash(file),handle=openHistory(file);
  t.after(()=>closeHistory(handle));assert.deepEqual(handle,{fileName:'historico.sqlite',warehouse:'plaza',count:1});
  assert.equal(handle.db,undefined);const result=queryHistory(handle,{});
  assert.equal(result.rows[0].datos.itemName,'Llave');assert.equal(result.rows[0].serie,'blendingDeliveries');assert.equal(result.total,1);
  assert.equal(hash(file),before);assert.equal(closeHistory(handle),true);assert.equal(closeHistory(handle),false);
  assert.throws(()=>queryHistory(handle),/Abre un archivo/);
});

test('paginates deterministically with a maximum of 200 rows and no duplicate results',t=>{
  const rows=Array.from({length:245},(_,index)=>({id:'id-'+String(index).padStart(4,'0')}));
  const handle=openHistory(fixture(t,{source:'production',rows}));t.after(()=>closeHistory(handle));
  const first=queryHistory(handle,{pageSize:1000}),second=queryHistory(handle,{page:2,pageSize:200});
  assert.equal(first.pageSize,200);assert.equal(first.rows.length,200);assert.equal(first.total,245);assert.equal(first.hasMore,true);
  assert.equal(second.rows.length,45);assert.equal(second.hasMore,false);assert.equal(second.warehouse,'production');
  assert.equal(new Set([...first.rows,...second.rows].map(row=>row.id)).size,245);
});

test('date-only filters include the full Bogotá day without crossing into adjacent days',t=>{
  const dates=['2026-12-13T04:59:59.999Z','2026-12-13T05:00:00.000Z','2026-12-14T04:59:59.999Z','2026-12-14T05:00:00.000Z'];
  const handle=openHistory(fixture(t,{rows:dates.map((fecha_orden,index)=>({id:'day-'+index,fecha_orden}))}));t.after(()=>closeHistory(handle));
  const result=queryHistory(handle,{from:'2026-12-13',to:'2026-12-13'});
  assert.deepEqual(result.rows.map(row=>row.id),['day-2','day-1']);
  assert.throws(()=>queryHistory(handle,{from:'2026-12-14',to:'2026-12-13'}),/posterior/);
  assert.throws(()=>queryHistory(handle,{from:'2026-02-30'}),/fecha/);
  assert.throws(()=>queryHistory(handle,{from:'2026-02-30T00:00:00Z'}),/fecha/);
});

test('text searches are literal parameters, including percent, underscores and SQL-like input',t=>{
  const handle=openHistory(fixture(t,{rows:[
    {id:'percent',datos:{name:'Hélice 100%_ lista'}},{id:'normal',datos:{name:'Helice 100A lista'}},
    {id:'quote',datos:{name:"Texto ' OR 1=1 --"}}
  ]}));t.after(()=>closeHistory(handle));
  assert.deepEqual(queryHistory(handle,{search:'hélice 100%_'}).rows.map(row=>row.id),['percent']);
  assert.deepEqual(queryHistory(handle,{search:"' OR 1=1 --"}).rows.map(row=>row.id),['quote']);
  assert.equal(queryHistory(handle,{itemId:"tool' OR 1=1 --"}).total,0);
  assert.throws(()=>queryHistory(handle,{sql:'DELETE FROM registros'}),/filtros/);assert.equal(queryHistory(handle).total,3);
});

test('series, item, asset and row filters combine and invalid pagination is rejected',t=>{
  const handle=openHistory(fixture(t,{rows:[{id:'one',activo_id:'asset1'},{id:'two',serie:'novelties',activo_id:'asset1'}]}));t.after(()=>closeHistory(handle));
  assert.deepEqual(queryHistory(handle,{series:['novelties'],assetId:'asset1',itemId:'tool',id:'two'}).rows.map(row=>row.id),['two']);
  for(const filters of [{page:0},{page:-1},{page:1.5},{pageSize:0},{page:Number.MAX_SAFE_INTEGER,pageSize:200},{series:[]}])assert.throws(()=>queryHistory(handle,filters));
});

test('reads the previous SQLite schema without migrating it and tolerates malformed detail JSON',t=>{
  const file=fixture(t,{legacy:true,source:'produccion',rows:[
    {id:'old',fecha_movimiento:'2026-12-13',hora_registro:'2026-12-15T15:30:00.000Z',datos:{name:'Hélice, anterior'}},
    {id:'malformed',fecha_movimiento:'2026-12-12',datos:'{invalid JSON'}
  ]}),before=hash(file),handle=openHistory(file);t.after(()=>closeHistory(handle));
  const result=queryHistory(handle,{from:'2026-12-13',to:'2026-12-13',search:'helice'});
  assert.equal(result.total,1);assert.equal(result.rows[0].fecha_orden,'2026-12-13T15:30:00.000Z');assert.equal(result.warehouse,'production');
  assert.equal(queryHistory(handle,{id:'malformed'}).rows[0].datos,'{invalid JSON');assert.equal(hash(file),before);
});

test('rejects a non-SQLite file, an unrelated schema and an unknown source',t=>{
  const file=fixture(t),handle=openHistory(file);closeHistory(handle);
  assert.throws(()=>openHistory('relative.sqlite'),/Selecciona/);
  const notSql=path.join(path.dirname(file),'text.sqlite');fs.writeFileSync(notSql,'a text file');assert.throws(()=>openHistory(notSql),/no es una base SQLite/);
  const unrelated=path.join(path.dirname(file),'unrelated.sqlite'),db=new DatabaseSync(unrelated);db.exec('CREATE TABLE other (id TEXT)');db.close();assert.throws(()=>openHistory(unrelated),/tablas del histórico/);
  assert.throws(()=>openHistory(fixture(t,{source:'unknown'})),/identificar la bodega/);
});

test('does not accept a view masquerading as the historical table',t=>{
  const file=fixture(t),db=new DatabaseSync(file);db.exec('DROP TABLE registros; CREATE VIEW registros AS SELECT id,bodega FROM fuente;');db.close();
  assert.throws(()=>openHistory(file),/tablas del histórico/);
});
