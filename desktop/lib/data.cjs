'use strict';

const WAREHOUSE_IDS=Object.freeze(['plaza','production','desmin','obras','selectivos']);
const warehouseSet=new Set(WAREHOUSE_IDS);
const fail=message=>{throw new Error(message)};
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function text(value,label,optional=false){
  if(typeof value!=='string'||(!optional&&!value.trim())||value.includes('\u0000'))fail('Dato no válido: '+label+'.');
  return value;
}
function number(value,label,nonnegative=false){
  if(typeof value!=='number'||!Number.isFinite(value)||(nonnegative&&value<0))fail('Cantidad no válida: '+label+'.');
  return value;
}
function bool(value,label){if(typeof value!=='boolean')fail('Dato no válido: '+label+'.');return value;}
function warehouse(value,label){if(!warehouseSet.has(value))fail('Bodega no válida: '+label+'.');return value;}
function array(value,label){if(!Array.isArray(value))fail('Falta la lista de '+label+'.');return value;}
function unique(rows,key,label){
  const seen=new Set();for(const row of rows){const id=key(row);if(seen.has(id))fail('Hay '+label+' repetidos.');seen.add(id);}return rows;
}
function revision(value){
  if(value===undefined||value===null||value==='')return null;
  if(typeof value==='string'&&!value.includes('\u0000'))return value.trim()?value:null;
  if(Number.isSafeInteger(value)&&value>=0)return null;
  fail('La revisión del saldo no es válida.');
}
function validateOverview(snapshot){
  if(!object(snapshot)||snapshot.ok!==true||snapshot.protocol!=='inventory-overview-v1')fail('No hay una copia válida del inventario. Descarga una consulta primero.');
  const sampledAt=text(snapshot.sampledAt,'fecha de consulta');
  if(!Number.isFinite(Date.parse(sampledAt)))fail('La fecha de la consulta no es válida.');
  const warehouses=unique(array(snapshot.warehouses,'bodegas').map(row=>{
    if(!object(row))fail('La lista de bodegas no es válida.');
    const source={id:warehouse(row.id,'identificador'),label:text(row.label,'nombre de bodega'),enabled:bool(row.enabled,'bodega habilitada')};
    if(row.available!==undefined)source.available=bool(row.available,'bodega disponible');
    return source;
  }),row=>row.id,'identificadores de bodega');
  const sources=new Set(warehouses.map(row=>row.id));
  const catalog=unique(array(snapshot.catalog,'catálogo').map(row=>{
    if(!object(row))fail('El catálogo no es válido.');
    const result={id:text(row.id,'identificador de elemento'),name:text(row.name,'nombre de elemento'),unit:text(row.unit,'unidad',true),
      isFixedAsset:bool(row.isFixedAsset,'activo fijo'),isYtSpare:bool(row.isYtSpare,'repuesto'),fractionable:bool(row.fractionable,'fraccionable'),
      spareEquipment:row.spareEquipment==null?'':text(row.spareEquipment,'equipo del repuesto',true)};
    if(row.active!==undefined)result.active=bool(row.active,'elemento activo');
    if(row.deleted!==undefined)result.deleted=bool(row.deleted,'elemento eliminado');
    if(row.aliases!==undefined)result.aliases=[...new Set(array(row.aliases,'identificadores alternos').map(value=>text(value,'identificador alterno')))];
    return result;
  }),row=>row.id,'identificadores de elemento');
  const items=new Set(catalog.map(row=>row.id));
  const balances=unique(array(snapshot.balances,'saldos').map(row=>{
    if(!object(row))fail('La lista de saldos no es válida.');
    const itemId=text(row.itemId,'elemento del saldo'),warehouseId=warehouse(row.warehouseId,'saldo');
    if(!items.has(itemId)||!sources.has(warehouseId))fail('Un saldo no corresponde al catálogo o a las bodegas de la consulta.');
    return {itemId,warehouseId,quantity:row.quantity===null?null:number(row.quantity,'saldo'),stockRevision:revision(row.stockRevision),integerOnly:bool(row.integerOnly,'unidad del saldo')};
  }),row=>JSON.stringify([row.itemId,row.warehouseId]),'saldos de un elemento y bodega');
  const loans=unique(array(snapshot.loans,'préstamos').map(row=>{
    if(!object(row))fail('La lista de préstamos no es válida.');
    return {id:text(row.id,'identificador de préstamo'),itemId:text(row.itemId,'elemento prestado'),warehouseId:warehouse(row.warehouseId,'préstamo'),
      assetId:row.assetId==null?'':text(row.assetId,'activo prestado',true),personId:row.personId==null?'':text(row.personId,'responsable',true),
      personName:row.personName==null?'':text(row.personName,'nombre del responsable',true),quantity:number(row.quantity,'préstamo',true),
      loanedAt:row.loanedAt==null?'':text(row.loanedAt,'fecha del préstamo',true)};
  }),row=>JSON.stringify([row.warehouseId,row.id]),'préstamos');
  const transfers=unique(array(snapshot.transfers,'traslados').map(row=>{
    if(!object(row))fail('La lista de traslados no es válida.');
    return {id:text(row.id,'identificador del traslado'),itemId:text(row.itemId,'elemento del traslado'),
      sourceWarehouseId:warehouse(row.sourceWarehouseId,'origen del traslado'),destinationWarehouseId:warehouse(row.destinationWarehouseId,'destino del traslado'),
      assetId:row.assetId==null?'':text(row.assetId,'activo del traslado',true),quantity:number(row.quantity,'traslado',true),status:text(row.status,'estado del traslado'),
      occurredAt:row.occurredAt==null?'':text(row.occurredAt,'fecha del traslado',true)};
  }),row=>JSON.stringify([row.sourceWarehouseId,row.id]),'traslados');
  const warnings=array(snapshot.warnings,'avisos').map(value=>text(value,'aviso',true));
  const result={ok:true,protocol:'inventory-overview-v1',sampledAt,warehouses,catalog,balances,loans,transfers,warnings};
  if(snapshot.environment!==undefined||snapshot.labId!==undefined){
    if(snapshot.environment!=='test'||typeof snapshot.labId!=='string'||!/^[-a-zA-Z0-9_]{1,200}$/.test(snapshot.labId))
      fail('La procedencia de la consulta de pruebas no es válida.');
    result.environment='test';result.labId=snapshot.labId;
  }
  return result;
}

function inventoryRows(snapshot,{search='',kind='all'}={}){
  const current=validateOverview(snapshot);
  if(typeof search!=='string'||!['all','fixed','common','spares'].includes(kind))fail('El filtro del inventario no es válido.');
  const normalize=value=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('es');
  const query=normalize(search.trim()),balances=new Map(),loans=new Map();
  const unavailable=new Set(current.warehouses.filter(row=>row.enabled===false||row.available===false).map(row=>row.id));
  for(const row of current.balances){
    if(!balances.has(row.itemId))balances.set(row.itemId,new Map());
    balances.get(row.itemId).set(row.warehouseId,unavailable.has(row.warehouseId)?null:row.quantity);
  }
  for(const row of current.loans)loans.set(row.itemId,(loans.get(row.itemId)||0)+row.quantity);
  return current.catalog.filter(item=>!item.deleted&&item.active!==false).flatMap(item=>{
    const type=item.isFixedAsset?'fixed':item.isYtSpare?'spares':'common';
    if(kind!=='all'&&kind!==type||query&&!normalize([item.id,item.name,item.spareEquipment].join(' ')).includes(query))return [];
    const quantities=Object.fromEntries(WAREHOUSE_IDS.map(id=>[id,balances.get(item.id)?.get(id)??null]));
    const values=Object.values(quantities),totalAvailable=values.some(value=>value===null)?null:values.reduce((sum,value)=>sum+value,0);
    return [{itemId:item.id,name:item.name,unit:item.unit,type,quantities,totalAvailable,loanedQuantity:loans.get(item.id)||0}];
  });
}

function csvRecords(source,delimiter){
  const records=[];let fields=[],value='',quoted=false,closed=false,line=1,startLine=1;
  const finishField=()=>{fields.push(value);value='';closed=false;};
  const finishRecord=()=>{finishField();records.push({line:startLine,fields});fields=[];startLine=line+1;};
  for(let at=0;at<source.length;at++){
    const char=source[at];
    if(quoted){
      if(char==='"'){
        if(source[at+1]==='"'){value+='"';at++;}
        else {quoted=false;closed=true;}
      }else if(char==='\r'||char==='\n'){
        if(char==='\r'&&source[at+1]==='\n')at++;
        value+='\n';line++;
      }else value+=char;
      continue;
    }
    if(char===delimiter){finishField();continue;}
    if(char==='\r'||char==='\n'){
      if(char==='\r'&&source[at+1]==='\n')at++;
      finishRecord();line++;continue;
    }
    if(char==='"'){
      if(value.trim()||closed)throw {line,message:'Hay comillas fuera de lugar en el CSV.'};
      value='';quoted=true;continue;
    }
    if(closed){if(!/^[ \t]$/.test(char))throw {line,message:'Después de las comillas debe haber un separador o fin de fila.'};}
    else value+=char;
  }
  if(quoted)throw {line:startLine,message:'Hay un campo con comillas sin cerrar.'};
  if(fields.length||value.length||closed){finishField();records.push({line:startLine,fields});}
  return records.filter(row=>row.fields.some(field=>field.trim()!==''));
}
function csvPlan(csv){
  if(typeof csv!=='string'||csv.length>20*1024*1024)throw {line:1,message:'Selecciona un CSV de texto de hasta 20 MB.'};
  const source=csv.replace(/^\uFEFF/,''),attempts=[];
  for(const delimiter of [';',',']){
    try{
      const records=csvRecords(source,delimiter),header=records[0];
      if(!header)throw {line:1,message:'El CSV está vacío.'};
      const names=header.fields.map(value=>value.trim().toLowerCase());
      const required=['itemid','bodega','cantidadfisica'];
      if(!required.every(name=>names.includes(name)))throw {line:header.line,message:'El encabezado debe incluir itemId, bodega y cantidadFisica, separados por ; o ,.'};
      if(names.some(name=>!required.includes(name)&&name!=='nombre')||new Set(names).size!==names.length)
        throw {line:header.line,message:'Usa una sola columna itemId, bodega y cantidadFisica; nombre es opcional.'};
      return {records:records.slice(1),header:names,delimiter};
    }catch(error){attempts.push(error);}
  }
  throw attempts.find(error=>/comillas/.test(error.message))||attempts[0];
}
function csvQuantity(value){
  const raw=value.trim();
  if(!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(raw))return null;
  const quantity=Number(raw.replace(',','.'));
  return Number.isFinite(quantity)&&quantity<=1000000000?quantity:null;
}
function prepareImport(csv,snapshot){
  const result={valid:false,rows:[],errors:[],sampledAt:null,protocol:'inventory-import-v1'};
  let current,plan;
  try{current=validateOverview(snapshot);result.sampledAt=current.sampledAt;if(current.environment){result.environment=current.environment;result.labId=current.labId;}plan=csvPlan(csv);}
  catch(error){result.errors.push({line:Number.isSafeInteger(error.line)?error.line:1,message:error.message||'No se pudo leer el archivo.'});return result;}
  if(!plan.records.length){result.errors.push({line:2,message:'El CSV no contiene filas de inventario.'});return result;}
  const catalog=new Map(current.catalog.map(item=>[item.id,item])),names=new Map(),aliases=new Map(),warehouses=new Map(current.warehouses.map(row=>[row.id,row])),warehouseNames=new Map();
  const balances=new Map(current.balances.map(row=>[JSON.stringify([row.itemId,row.warehouseId]),row]));
  for(const item of current.catalog){
    if(!names.has(item.name))names.set(item.name,[]);names.get(item.name).push(item);
    for(const alias of item.aliases||[]){if(!aliases.has(alias))aliases.set(alias,[]);aliases.get(alias).push(item);}
  }
  for(const source of current.warehouses){if(!warehouseNames.has(source.label))warehouseNames.set(source.label,[]);warehouseNames.get(source.label).push(source);}
  const candidates=[],groups=new Map();
  for(const record of plan.records){
    const errors=[],issue=message=>errors.push({line:record.line,message});
    if(record.fields.length!==plan.header.length){result.errors.push({line:record.line,message:'La cantidad de columnas no coincide con el encabezado. Revisa separadores y comillas.'});continue;}
    const values=Object.fromEntries(plan.header.map((name,index)=>[name,record.fields[index].trim()]));
    const matches=[...new Map([...(names.get(values.itemid)||[]),...(aliases.get(values.itemid)||[])].map(item=>[item.id,item])).values()];
    const item=catalog.get(values.itemid)||(matches.length===1?matches[0]:null);
    if(!item)issue(matches.length>1?'El nombre del elemento es ambiguo. Usa su itemId.':'No se encontró el itemId o nombre exacto del elemento.');
    else if(item.deleted||item.active===false)issue('El elemento está inactivo o eliminado.');
    else if(item.isFixedAsset)issue('Los activos fijos se registran individualmente en SK Web; no se importan cantidades físicas.');
    const sources=warehouseNames.get(values.bodega)||[],source=warehouses.get(values.bodega)||(sources.length===1?sources[0]:null);
    if(!source)issue(sources.length>1?'El nombre de la bodega es ambiguo. Usa su identificador.':'No se encontró la bodega. Usa su identificador o nombre exacto.');
    else if(!source.enabled)issue('La bodega no está habilitada.');
    else if(source.available===false)issue('La copia de esta bodega no está disponible. Actualiza la consulta.');
    const quantity=csvQuantity(values.cantidadfisica);
    if(quantity===null)issue('Escribe una cantidad física entre 0 y 1.000.000.000, sin separadores de miles.');
    const key=item&&source?JSON.stringify([item.id,source.id]):null,balance=key?balances.get(key):null;
    if(item&&source){
      if(!balance||balance.quantity===null)issue('No se conoce el saldo de este elemento en la bodega. Actualiza la consulta antes de preparar el conteo.');
      else {
        if(balance.stockRevision===null)issue('El saldo no tiene una revisión verificable. Actualiza la consulta.');
        if(quantity!==null&&(balance.integerOnly||item.isYtSpare||!item.fractionable)&&!Number.isSafeInteger(quantity))issue('Este elemento requiere una cantidad física entera.');
      }
    }
    const candidate={line:record.line,errors,key,row:item&&source&&balance?{itemId:item.id,warehouseId:source.id,name:item.name,quantity,observedQuantity:balance.quantity,stockRevision:balance.stockRevision}:null};
    candidates.push(candidate);
    if(key){if(!groups.has(key))groups.set(key,[]);groups.get(key).push(candidate);}
  }
  for(const group of groups.values())if(group.length>1)for(const candidate of group)
    candidate.errors.push({line:candidate.line,message:'El elemento y la bodega están repetidos en las líneas '+group.map(row=>row.line).join(', ')+'. Deja un solo conteo.'});
  for(const candidate of candidates){result.errors.push(...candidate.errors);if(!candidate.errors.length&&candidate.row)result.rows.push(candidate.row);}
  result.errors.sort((left,right)=>left.line-right.line);
  result.valid=result.errors.length===0&&result.rows.length>0;
  return result;
}

module.exports={WAREHOUSE_IDS,validateOverview,inventoryRows,prepareImport};
