'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const handles=new WeakMap();
const sourceNames={central:'plaza',plaza:'plaza',production:'production',produccion:'production',desmin:'desmin',obras:'obras',selectivos:'selectivos'};
const columns=['serie','id','tipo','elemento_id','activo_id','hora_registro','fecha_movimiento','sincronizado_en','cantidad','saldo_anterior','saldo_nuevo','registrado_por','perfil','solicitado_por','bodeguero','referencia_id','datos'];
const searchText=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

function timestamp(value){
  if(typeof value!=='string'||!value.trim())return NaN;
  const dateOnly=/^\d{4}-\d{2}-\d{2}$/.test(value);
  const normalized=dateOnly?value+'T00:00:00-05:00':
    /^\d{4}-\d{2}-\d{2}T/.test(value)&&!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)?value+'-05:00':value;
  const time=Date.parse(normalized);
  if(dateOnly&&Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)!==value)return NaN;
  return time;
}
function legacyDate(movement,registered){
  const day=typeof movement==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(movement)&&Number.isFinite(timestamp(movement))?movement:null;
  if(day){
    const time=timestamp(registered),clock=Number.isFinite(time)?new Date(time-5*3600000).toISOString().slice(11,23):'00:00:00.000';
    return new Date(timestamp(day+'T'+clock+'-05:00')).toISOString();
  }
  for(const value of [registered,movement]){const time=timestamp(value);if(Number.isFinite(time))return new Date(time).toISOString();}
  return '';
}
function filterString(value,label,maximum=250){
  if(typeof value!=='string'||value.length>maximum||value.includes('\u0000'))throw new Error('Filtro no válido: '+label+'.');
  return value;
}
function dateBound(value,end){
  filterString(value,'fecha',40);
  const time=timestamp(value);
  if(!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)||!Number.isFinite(time)||!Number.isFinite(timestamp(value.slice(0,10))))throw new Error('Escribe una fecha de consulta válida.');
  const date=new Date(time),exclusive=end&&value.length===10;
  if(exclusive)date.setUTCDate(date.getUTCDate()+1);
  return {value:date.toISOString(),exclusive};
}
function openHistory(filePath){
  if(typeof filePath!=='string'||!path.isAbsolute(filePath)||filePath.includes('\u0000'))throw new Error('Selecciona un archivo SQLite de este equipo.');
  const file=fs.statSync(filePath);
  if(!file.isFile())throw new Error('Selecciona un archivo SQLite, no una carpeta.');
  const descriptor=fs.openSync(filePath,'r'),header=Buffer.alloc(16);
  try{fs.readSync(descriptor,header,0,16,0);}finally{fs.closeSync(descriptor);}
  if(header.toString('latin1')!=='SQLite format 3\u0000')throw new Error('El archivo seleccionado no es una base SQLite.');
  let db;
  try{
    db=new DatabaseSync(filePath,{readOnly:true,allowExtension:false});
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;');
    const schema=db.prepare("SELECT name,type,sql FROM sqlite_schema WHERE name IN ('fuente','registros')").all();
    if(schema.length!==2||schema.some(row=>row.type!=='table'||/^\s*CREATE\s+VIRTUAL\s+TABLE/i.test(row.sql||'')))
      throw new Error('El archivo no tiene las tablas del histórico de SK Web.');
    const present=new Set(db.prepare('PRAGMA table_info(registros)').all().map(row=>row.name));
    if(columns.some(name=>!present.has(name)))throw new Error('El archivo no tiene las columnas del histórico de SK Web.');
    const sources=db.prepare('SELECT id,bodega FROM fuente').all();
    if(sources.length!==1||typeof sources[0].id!=='string'||!Object.hasOwn(sourceNames,sources[0].bodega))
      throw new Error('No se pudo identificar la bodega del archivo histórico.');
    db.function('sk_history_date',{deterministic:true},legacyDate);
    db.function('sk_history_text',{deterministic:true},searchText);
    const order=present.has('fecha_orden')?'fecha_orden':'sk_history_date(fecha_movimiento,hora_registro)';
    const search=present.has('busqueda')?'busqueda':'sk_history_text(datos)';
    const count=Number(db.prepare('SELECT COUNT(*) AS count FROM registros').get().count);
    if(!Number.isSafeInteger(count)||count<0)throw new Error('El tamaño del histórico no es válido.');
    const handle=Object.freeze({fileName:path.basename(filePath),warehouse:sourceNames[sources[0].bodega],count});
    handles.set(handle,{db,order,search,present});return handle;
  }catch(error){if(db)try{db.close();}catch{}throw error;}
}
function queryHistory(handle,filters={}){
  const state=handles.get(handle);
  if(!state)throw new Error('Abre un archivo histórico antes de consultar.');
  const allowed=new Set(['from','to','search','series','itemId','assetId','id','page','pageSize']);
  if(!filters||typeof filters!=='object'||Array.isArray(filters)||Object.keys(filters).some(key=>!allowed.has(key)))
    throw new Error('Los filtros del histórico no son válidos.');
  const page=filters.page===undefined?1:Number(filters.page),requested=filters.pageSize===undefined?50:Number(filters.pageSize);
  if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(requested)||requested<1)throw new Error('La página de consulta no es válida.');
  const pageSize=Math.min(200,requested),offset=(page-1)*pageSize;
  if(!Number.isSafeInteger(offset))throw new Error('La página de consulta no es válida.');
  const clauses=[],values=[];
  let from,to;
  if(filters.from!==undefined&&filters.from!==''){from=dateBound(filters.from,false);clauses.push(state.order+'>=?');values.push(from.value);}
  if(filters.to!==undefined&&filters.to!==''){to=dateBound(filters.to,true);clauses.push(state.order+(to.exclusive?'<?':'<=?'));values.push(to.value);}
  if(from&&to&&(from.value>to.value||to.exclusive&&from.value===to.value))throw new Error('La fecha inicial no puede ser posterior a la final.');
  for(const [filter,column] of [['assetId','activo_id'],['itemId','elemento_id'],['id','id']]){
    if(filters[filter]!==undefined&&filters[filter]!==''){clauses.push(column+'=?');values.push(filterString(filters[filter],filter));}
  }
  if(filters.series!==undefined&&filters.series!==''){
    const series=typeof filters.series==='string'?[filters.series]:filters.series;
    if(!Array.isArray(series)||series.length<1||series.length>100)throw new Error('Selecciona una colección de histórico válida.');
    clauses.push('serie IN ('+series.map(()=>'?').join(',')+')');
    for(const value of series)values.push(filterString(value,'colección',100));
  }
  if(filters.search!==undefined&&filters.search!==''){
    clauses.push('instr('+state.search+',?)>0');values.push(searchText(filterString(filters.search,'búsqueda',200)));
  }
  const where=clauses.length?' WHERE '+clauses.join(' AND '):'';
  const total=Number(state.db.prepare('SELECT COUNT(*) AS count FROM registros'+where).get(...values).count);
  const select=columns.join(',')+','+state.order+' AS fecha_orden';
  const rows=state.db.prepare('SELECT '+select+' FROM registros'+where+' ORDER BY '+state.order+' DESC,serie,id LIMIT ? OFFSET ?')
    .all(...values,pageSize,offset).map(row=>{
      const value={...row};
      if(typeof value.datos==='string')try{value.datos=JSON.parse(value.datos);}catch{}
      return value;
    });
  return {rows,total,page,pageSize,warehouse:handle.warehouse,fileName:handle.fileName,hasMore:offset+rows.length<total};
}
function closeHistory(handle){
  const state=handles.get(handle);if(!state)return false;
  state.db.close();handles.delete(handle);return true;
}

module.exports={openHistory,queryHistory,closeHistory};
