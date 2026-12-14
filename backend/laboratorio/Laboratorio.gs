// Este archivo pertenece exclusivamente al proyecto de PRUEBAS.
// El empaquetador sustituye DriveApp en el backend por skLabDrive_().
const SK_LAB_ONLY_ = true;
const SK_LAB_CONFIG_KEY_ = 'SK_LAB_CONFIG';
const SK_LAB_MANIFEST_ID_KEY_ = 'SK_LAB_MANIFEST_FILE_ID';
const SK_LAB_MANIFEST_HASH_KEY_ = 'SK_LAB_MANIFEST_SHA256';
const SK_LAB_ZERO_INITIALIZATION_KEY_ = 'SK_LAB_ZERO_INITIALIZATION';
const SK_LAB_ZERO_SOURCE_KEYS_ = ['desmin','obras','selectivos'];
const SK_LAB_FILES_ = {
  central:'sk-web-central.json', production:'sk-web-production.json',
  desmin:'sk-web-desmin.json', obras:'sk-web-obras.json', selectivos:'sk-web-selectivos.json'
};
const SK_LAB_BRIDGES_ = {
  production:'SK_PRODUCTION_BRIDGE',desmin:'SK_DESMIN_BRIDGE',obras:'SK_OBRAS_BRIDGE',selectivos:'SK_SELECTIVOS_BRIDGE'
};

function skLabBuild_() {
  const build=typeof SK_LAB_BUILD_==='undefined'?null:SK_LAB_BUILD_;
  if(!build||!/^([a-f0-9]{40})$/i.test(build.sourceCommit||'')||typeof build.sourceDirty!=='boolean'||
      !/^([a-f0-9]{64})$/i.test(build.sourceSha256||''))
    throw new Error('Instala el paquete de laboratorio completo con su procedencia de código.');
  return {sourceCommit:build.sourceCommit,sourceDirty:build.sourceDirty,sourceSha256:build.sourceSha256};
}

function skLabHash_(blob) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,blob.getBytes()));
}
function skLabIterator_(rows) {
  let index=0;
  return {hasNext:()=>index<rows.length,next:()=>{if(index>=rows.length)throw new Error('No hay más archivos.');return rows[index++];}};
}
function skLabConfig_(unactivatedSourceKeys=[]) {
  const props=PropertiesService.getScriptProperties(),raw=props.getProperty(SK_LAB_CONFIG_KEY_);
  if(!raw)throw new Error('El laboratorio no está preparado. Se bloqueó el acceso a los datos.');
  const config=JSON.parse(raw),ids=[];
  if(config.version!==1||config.mode!=='test'||!config.id||!config.ready||!config.sourceScriptId||
      config.scriptId!==ScriptApp.getScriptId()||config.sourceScriptId===config.scriptId||
      !config.rootFolderId||!config.workingFolderId||!config.baselineFolderId||!config.archiveFolderId)
    throw new Error('La configuración no corresponde a este proyecto de pruebas.');
  if(!/^[a-f0-9]{40}$/i.test(config.sourceCommit||'')||typeof config.sourceDirty!=='boolean'||!/^([a-f0-9]{64})$/i.test(config.sourceSha256||''))
    throw new Error('El manifiesto no identifica el código usado para preparar el laboratorio.');
  if(!config.sources||Object.keys(config.sources).length!==Object.keys(SK_LAB_FILES_).length)
    throw new Error('La configuración debe conservar las cinco fuentes del laboratorio.');
  for(const key of Object.keys(SK_LAB_FILES_)){
    const source=config.sources?.[key];
    if(source?.available===false){
      const absence=source.absence,before=absence?.before,after=absence?.after;
      if(key==='central'||source.status!=='missing'||source.expectedName!==SK_LAB_FILES_[key]||
          ['sourceId','workingId','baselineId','sha256'].some(field=>Object.prototype.hasOwnProperty.call(source,field))||
          absence?.method!=='exact-drive-name'||before?.count!==0||after?.count!==0||
          !Number.isFinite(Date.parse(before?.checkedAt))||!Number.isFinite(Date.parse(after?.checkedAt))||
          Date.parse(before.checkedAt)>Date.parse(after.checkedAt)||config.histories?.[key])
        throw new Error('Falta la constancia de ausencia de '+key+'. Se bloqueó el laboratorio.');
      continue;
    }
    if(!source?.sourceId||!source.workingId||!source.baselineId||!source.sha256)
      throw new Error('Falta la copia de '+key+'. Se bloqueó el laboratorio.');
    ids.push(source.sourceId,source.workingId,source.baselineId);
  }
  if(new Set(ids).size!==ids.length)throw new Error('Los archivos de prueba y los originales deben ser distintos.');
  const manifestId=props.getProperty(SK_LAB_MANIFEST_ID_KEY_),manifestHash=props.getProperty(SK_LAB_MANIFEST_HASH_KEY_);
  if(!manifestId||!manifestHash||ids.includes(manifestId))throw new Error('Falta el manifiesto verificado del laboratorio.');
  const manifest=DriveApp.getFileById(manifestId);
  if(manifest.isTrashed()||manifest.getName()!=='manifiesto.json'||!skLabInFolder_(manifest,config.baselineFolderId))
    throw new Error('El manifiesto del laboratorio no está en su carpeta de referencia.');
  const blob=manifest.getBlob();
  if(skLabHash_(blob)!==manifestHash)throw new Error('El manifiesto del laboratorio cambió. Se bloqueó el acceso a los datos.');
  if(JSON.stringify(JSON.parse(blob.getDataAsString('UTF-8')))!==JSON.stringify(config))
    throw new Error('La configuración no coincide con el manifiesto del laboratorio.');
  const initialization=skLabZeroInitialization_(config,{fileId:manifestId,sha256:manifestHash},unactivatedSourceKeys);
  if(initialization)config.initializations=initialization;
  return config;
}

function skLabEmptyWarehouseData_(createdAt) {
  return {schema:3,updatedAt:createdAt,consumptions:[],incomes:[],warehouseMovements:[],inventoryCounts:[],warehouseInventories:[],warehouseRevision:0};
}
function skLabCheckMissingWorkingFiles_(config,ignoredKeys=[]) {
  const missing=Object.keys(config.sources).filter(key=>config.sources[key].available===false&&!ignoredKeys.includes(key));
  if(!missing.length)return;
  const folder=DriveApp.getFolderById(config.workingFolderId);
  if(folder.isTrashed()||!skLabInFolder_(folder,config.rootFolderId))throw new Error('La carpeta de datos de prueba salió del laboratorio.');
  for(const key of missing){
    const files=folder.getFilesByName(SK_LAB_FILES_[key]);
    while(files.hasNext())if(!files.next().isTrashed())
      throw new Error('Hay una copia de '+key+' sin constancia de inicialización. Se bloqueó la ejecución parcial o la referencia perdida.');
  }
}
function skLabZeroInitialization_(config,baselineIdentity,unactivatedSourceKeys=[]) {
  const raw=PropertiesService.getScriptProperties().getProperty(SK_LAB_ZERO_INITIALIZATION_KEY_);
  if(!raw){
    skLabCheckMissingWorkingFiles_(config,unactivatedSourceKeys);
    return null;
  }
  const pointer=JSON.parse(raw),reserved=[baselineIdentity.fileId,...Object.values(config.sources).flatMap(row=>[row.sourceId,row.baselineId,row.workingId]),
    ...Object.values(config.histories||{}).flatMap(row=>[row.sourceId,row.baselineId,row.workingId])].filter(Boolean);
  if(!pointer||typeof pointer.fileId!=='string'||!pointer.fileId||typeof pointer.sha256!=='string'||!pointer.sha256||reserved.includes(pointer.fileId))
    throw new Error('Falta una referencia válida de la inicialización de bodegas.');
  if(!config.reportsFolderId||[config.rootFolderId,config.workingFolderId,config.baselineFolderId,config.archiveFolderId].includes(config.reportsFolderId))
    throw new Error('La inicialización necesita su carpeta de comparaciones.');
  const folder=DriveApp.getFolderById(config.reportsFolderId),file=DriveApp.getFileById(pointer.fileId);
  if(folder.isTrashed()||!skLabInFolder_(folder,config.rootFolderId)||file.isTrashed()||!skLabInFolder_(file,config.reportsFolderId))
    throw new Error('La constancia de inicialización salió del laboratorio.');
  const blob=file.getBlob();
  if(skLabHash_(blob)!==pointer.sha256)throw new Error('La constancia de inicialización cambió. Se bloqueó el laboratorio.');
  const value=JSON.parse(blob.getDataAsString('UTF-8')),keys=Object.keys(value.sources||{}),confirmation=value.confirmation;
  if(value.schema!=='laboratory-zero-initialization-v1'||value.environment!=='test'||value.labId!==config.id||
      value.scriptId!==config.scriptId||!value.id||file.getName()!=='inicializacion-bodegas-'+value.id+'.json'||
      value.baselineManifest?.fileId!==baselineIdentity.fileId||value.baselineManifest?.sha256!==baselineIdentity.sha256||
      !Number.isFinite(Date.parse(value.createdAt))||!/^([a-f0-9]{40})$/i.test(value.sourceCommit||'')||
      !/^([a-f0-9]{64})$/i.test(value.sourceSha256||'')||typeof value.sourceDirty!=='boolean'||
      confirmation?.kind!=='user-declared-unstarted-inventory'||confirmation.registeredOpeningQuantity!==0||confirmation.physicalCountPending!==true||
      !Array.isArray(value.confirmedSources)||!keys.length||keys.some(key=>!SK_LAB_ZERO_SOURCE_KEYS_.includes(key))||
      new Set(value.confirmedSources).size!==keys.length||value.confirmedSources.length!==keys.length||
      keys.some(key=>!value.confirmedSources.includes(key))||JSON.stringify(value.initialData)!==JSON.stringify(skLabEmptyWarehouseData_(value.createdAt)))
    throw new Error('La constancia no acredita una inicialización explícita de inventarios pendientes.');
  const initialHash=skLabHash_(Utilities.newBlob(JSON.stringify(value.initialData),MimeType.PLAIN_TEXT,'inicial.json'));
  reserved.push(pointer.fileId);
  for(const key of keys){
    const source=config.sources[key],entry=value.sources[key];
    if(source?.available!==false||source.status!=='missing'||config.histories?.[key]||!entry||
        entry.expectedName!==SK_LAB_FILES_[key]||entry.initialSha256!==initialHash||typeof entry.workingId!=='string'||!entry.workingId||
        reserved.includes(entry.workingId)||Object.keys(entry).some(field=>!['expectedName','workingId','initialSha256'].includes(field)))
      throw new Error('La inicialización de '+key+' no corresponde a una fuente ausente y separada.');
    reserved.push(entry.workingId);
  }
  skLabCheckMissingWorkingFiles_(config,keys);
  return {...value,fileId:pointer.fileId,sha256:pointer.sha256};
}
function skLabWorkingSources_(config) {
  const sources={...config.sources};
  for(const [key,entry] of Object.entries(config.initializations?.sources||{}))
    sources[key]={available:true,status:'initialized-zero',expectedName:entry.expectedName,workingId:entry.workingId,sha256:entry.initialSha256};
  return sources;
}
function skLabResponse_(value) {
  let id='';
  try{id=skLabConfig_().id;}catch(error){}
  return Object.assign({},value,{environment:'test',labId:id});
}
function skLabInFolder_(file,folderId) {
  const parents=file.getParents();
  while(parents.hasNext())if(parents.next().getId()===folderId)return true;
  return false;
}
function skLabFile_(id) {
  const config=skLabConfig_(),sources=Object.values(skLabWorkingSources_(config));
  if(typeof id!=='string'||!id)throw new Error('No se indicó un archivo de trabajo autorizado.');
  if(Object.values(config.sources).some(source=>source.sourceId===id||source.baselineId===id)||
      Object.values(config.histories||{}).some(source=>source.sourceId===id||source.baselineId===id))
    throw new Error('El backend de pruebas no puede abrir un original ni una copia de referencia.');
  const working=sources.some(source=>source.workingId===id);
  const file=DriveApp.getFileById(id);
  if(file.isTrashed()||!skLabInFolder_(file,working?config.workingFolderId:config.archiveFolderId))
    throw new Error('El archivo no pertenece a los datos de trabajo del laboratorio.');
  const workingEntry=sources.find(source=>source.workingId===id);
  if(workingEntry?.status==='initialized-zero'&&file.getName()!==workingEntry.expectedName)
    throw new Error('La copia inicializada no conserva su nombre de bodega.');
  if(!working){
    const archive=file.getName().match(/^sk-history-(central|production|desmin|obras|selectivos)-.+\.sqlite$/);
    if(!archive)throw new Error('El archivo no es un histórico del laboratorio.');
    if(skLabWorkingSources_(config)[archive[1]].available===false)throw new Error('La fuente '+archive[1]+' está declarada ausente en este laboratorio.');
  }
  const result={
    getId:()=>file.getId(),getName:()=>file.getName(),getBlob:()=>file.getBlob(),
    getLastUpdated:()=>file.getLastUpdated(),isTrashed:()=>file.isTrashed(),
    setContent:body=>{
      if(!working)throw new Error('El histórico es inmutable.');
      const current=skLabConfig_();
      const entry=Object.values(skLabWorkingSources_(current)).find(source=>source.workingId===id);
      if(!entry||file.isTrashed()||!skLabInFolder_(file,current.workingFolderId)||entry.status==='initialized-zero'&&file.getName()!==entry.expectedName)
        throw new Error('La copia de trabajo dejó de pertenecer al laboratorio.');
      file.setContent(body);return result;
    },
    setTrashed:()=>{throw new Error('El laboratorio conserva sus versiones anteriores.');}
  };
  return Object.freeze(result);
}
function skLabArchiveFolder_() {
  const config=skLabConfig_(),folder=DriveApp.getFolderById(config.archiveFolderId);
  if(folder.isTrashed()||!skLabInFolder_(folder,config.rootFolderId))throw new Error('La carpeta del histórico salió del laboratorio.');
  return Object.freeze({
    getId:()=>folder.getId(),isTrashed:()=>folder.isTrashed(),getSharingAccess:()=>folder.getSharingAccess(),
    getEditors:()=>folder.getEditors(),getViewers:()=>folder.getViewers(),
    createFile:blob=>{
      const current=skLabConfig_(),archive=blob&&typeof blob.getName==='function'&&blob.getName().match(/^sk-history-(central|production|desmin|obras|selectivos)-.+\.sqlite$/);
      if(!archive)
        throw new Error('Solo se admiten copias SQLite del laboratorio.');
      if(skLabWorkingSources_(current)[archive[1]].available===false)throw new Error('La fuente '+archive[1]+' está declarada ausente en este laboratorio.');
      if(folder.isTrashed()||!skLabInFolder_(folder,current.rootFolderId))throw new Error('La carpeta del histórico salió del laboratorio.');
      return skLabFile_(folder.createFile(blob).getId());
    }
  });
}
function skLabDrive_() {
  const config=skLabConfig_(),sources=skLabWorkingSources_(config);
  return Object.freeze({
    Access:DriveApp.Access,
    getFileById:id=>skLabFile_(id),
    getFilesByName:name=>{
      const key=Object.keys(SK_LAB_FILES_).find(key=>SK_LAB_FILES_[key]===name);
      if(!key)throw new Error('Nombre de archivo no autorizado en el laboratorio.');
      if(sources[key].available===false)throw new Error('La fuente '+key+' está declarada ausente en este laboratorio. No se permite consultar ni modificar una base vacía.');
      return skLabIterator_([skLabFile_(sources[key].workingId)]);
    },
    createFile:()=>{throw new Error('No se permite crear una base de reemplazo. Revisa la copia configurada.');},
    getFoldersByName:name=>{
      if(name!=='SK - Histórico de inventario SQLite')throw new Error('Búsqueda de carpeta no autorizada.');
      return skLabIterator_([]);
    },
    getFolderById:id=>{if(id!==config.archiveFolderId)throw new Error('La carpeta no pertenece al laboratorio.');return skLabArchiveFolder_();},
    createFolder:name=>{if(name!=='SK - Histórico operativo')throw new Error('Carpeta no autorizada.');return skLabArchiveFolder_();}
  });
}

function skLabReadInputs_() {
  const props=PropertiesService.getScriptProperties(),values=props.getProperties();
  if(values[SK_LAB_CONFIG_KEY_])throw new Error('Este laboratorio ya está preparado. Conserva sus copias para comparar.');
  if(Object.keys(values).some(key=>key.startsWith('SK_')&&!key.startsWith('SK_LAB_')))
    throw new Error('Usa un proyecto nuevo: se encontraron propiedades de una instalación existente.');
  const sourceScriptId=values.SK_LAB_SOURCE_SCRIPT_ID;
  if(!sourceScriptId||sourceScriptId===ScriptApp.getScriptId())throw new Error('Indica el proyecto original; el laboratorio debe ser otro proyecto.');
  const sources=JSON.parse(values.SK_LAB_SOURCE_IDS||'null'),missing=JSON.parse(values.SK_LAB_MISSING_SOURCES||'[]'),keys=Object.keys(SK_LAB_FILES_);
  if(!Array.isArray(missing)||new Set(missing).size!==missing.length||missing.some(key=>key==='central'||!keys.includes(key)))
    throw new Error('Declara solo bodegas opcionales distintas en SK_LAB_MISSING_SOURCES; central es obligatoria.');
  if(!sources||typeof sources!=='object'||Array.isArray(sources)||Object.keys(sources).some(key=>!keys.includes(key)||missing.includes(key))||
      Object.keys(sources).length+missing.length!==keys.length||
      keys.some(key=>!missing.includes(key)&&(typeof sources[key]!=='string'||!/^[-\w]{10,200}$/.test(sources[key])))||
      new Set(Object.values(sources)).size!==Object.keys(sources).length)
    throw new Error('Indica IDs originales distintos en SK_LAB_SOURCE_IDS y declara explícitamente cada fuente ausente en SK_LAB_MISSING_SOURCES.');
  const settings=JSON.parse(values.SK_LAB_PRODUCTION_SETTINGS||'null');
  if(!settings||typeof settings.enabled!=='boolean'||typeof settings.allowSpareDelivery!=='boolean'||typeof settings.transferStartAt!=='string')
    throw new Error('Copia la configuración de bodega de Producción en SK_LAB_PRODUCTION_SETTINGS.');
  const histories=JSON.parse(values.SK_LAB_HISTORY_IDS||'{}');
  if(!histories||typeof histories!=='object'||Array.isArray(histories)||Object.keys(histories).some(key=>!keys.includes(key)||missing.includes(key)))
    throw new Error('Solo se admiten históricos de fuentes existentes declaradas.');
  return {sourceScriptId,sources,missing,settings,histories,build:skLabBuild_()};
}

function skLabVerifyAbsentSource_(key) {
  if(key==='central'||!Object.prototype.hasOwnProperty.call(SK_LAB_FILES_,key))throw new Error('La fuente ausente no es una bodega opcional.');
  const name=SK_LAB_FILES_[key],files=DriveApp.getFilesByName(name);
  while(files.hasNext()){
    const file=files.next();
    if(!file.isTrashed()&&file.getName()===name)
      throw new Error('La fuente '+key+' fue declarada ausente, pero existe '+name+'. Repite la inspección antes de preparar el laboratorio.');
  }
  return {checkedAt:new Date().toISOString(),count:0};
}

function skLabHistoryRequirements_(key,data) {
  const tables=data.historyReceipts;
  if(tables===undefined&&!data.historyState)return [];
  if(!tables||typeof tables!=='object'||Array.isArray(tables))throw new Error('Faltan los recibos del histórico de '+key+'.');
  const requirements=[];
  for(const [series,receipts] of Object.entries(tables)){
    if(!receipts||typeof receipts!=='object'||Array.isArray(receipts)||data[series]!==undefined&&!Array.isArray(data[series]))
      throw new Error('Los recibos del histórico de '+key+' no son válidos.');
    const present=new Set((data[series]||[]).filter(row=>row&&typeof row.id==='string').map(row=>row.id));
    for(const [index,receipt] of Object.entries(receipts)){
      if(!receipt||typeof receipt!=='object'||Array.isArray(receipt))throw new Error('Los recibos del histórico de '+key+' no son válidos.');
      if(!Object.prototype.hasOwnProperty.call(receipt,'v'))continue;
      if(!index.startsWith('$')||index.length<2||typeof receipt.v!=='string'||!receipt.v)
        throw new Error('Un recibo del histórico de '+key+' no identifica su versión.');
      const id=index.slice(1);
      if(!present.has(id))requirements.push({series,id,version:receipt.v});
    }
  }
  return requirements;
}
function skLabVerifyHistoryRows_(key,requirements,db) {
  if(!requirements.length)return 0;
  let statement;
  try{statement=db.prepare('SELECT version,datos FROM registros WHERE serie=? AND id=?');}
  catch(error){throw new Error('El histórico de '+key+' no permite comprobar los registros retirados del JSON.');}
  try{
    for(const requirement of requirements){
      statement.bind([requirement.series,requirement.id]);
      if(!statement.step())throw new Error('El histórico de '+key+' no contiene el registro archivado '+requirement.id+'.');
      const [version,datos]=statement.get();statement.reset();
      let row;try{row=JSON.parse(datos);}catch(error){throw new Error('El histórico de '+key+' contiene un registro ilegible.');}
      if(version!==requirement.version||!row||row.id!==requirement.id||historyRowVersion_(row)!==requirement.version)
        throw new Error('El histórico de '+key+' no contiene la versión archivada de '+requirement.id+'.');
    }
  }finally{statement.free();}
  return requirements.length;
}

function prepararLaboratorioInventario() {
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try{
    const input=skLabReadInputs_(),captured={},historyCopies={},absenceBefore={};
    for(const key of input.missing)absenceBefore[key]=skLabVerifyAbsentSource_(key);
    for(const key of Object.keys(SK_LAB_FILES_)){
      if(input.missing.includes(key))continue;
      const file=DriveApp.getFileById(input.sources[key]);
      if(file.isTrashed())throw new Error('El original de '+key+' está en la papelera.');
      if(file.getName()!==SK_LAB_FILES_[key])throw new Error('El original de '+key+' no tiene el nombre esperado.');
      const before=file.getLastUpdated().getTime(),blob=file.getBlob(),updatedAt=file.getLastUpdated().getTime();
      if(!Number.isFinite(before)||before!==updatedAt)throw new Error('La fuente '+key+' cambió durante la captura. Vuelve a preparar el laboratorio.');
      const data=JSON.parse(blob.getDataAsString('UTF-8'));
      if(!data||Array.isArray(data)||typeof data!=='object')throw new Error('La fuente '+key+' no contiene una base válida.');
      if(key==='central'&&(!Array.isArray(data.inventoryCriteria)||!Array.isArray(data.assets)))
        throw new Error('La fuente central no contiene catálogo y activos.');
      const history=input.histories[key];
      if(data.historyState&&!history?.id)throw new Error('Copia también el histórico SQLite vigente de '+key+'.');
      const historyRequirements=skLabHistoryRequirements_(key,data);
      if(historyRequirements.length&&!history?.id)throw new Error('Copia también el histórico SQLite vigente de '+key+'.');
      if(history?.id){
        if(!history.sha256)throw new Error('Falta la huella del histórico de '+key+'.');
        const source=DriveApp.getFileById(history.id);
        if(source.isTrashed())throw new Error('El histórico original de '+key+' está en la papelera.');
        const historyBefore=source.getLastUpdated().getTime(),archive=source.getBlob(),historyUpdatedAt=source.getLastUpdated().getTime();
        if(!Number.isFinite(historyBefore)||historyBefore!==historyUpdatedAt)throw new Error('El histórico original de '+key+' cambió durante la captura.');
        if(skLabHash_(archive)!==history.sha256)throw new Error('El histórico original de '+key+' no coincide con su huella.');
        historyCopies[key]={source,blob:archive,sha256:history.sha256,updatedAt:historyUpdatedAt};
      }
      captured[key]={file,blob,sha256:skLabHash_(blob),updatedAt:new Date(updatedAt).toISOString(),historyRequirements};
    }
    // Si una fuente cambió durante la lectura, no se registra una captura utilizable.
    for(const key of Object.keys(captured)){
      const entry=captured[key],before=entry.file.getLastUpdated().toISOString(),sha256=skLabHash_(entry.file.getBlob());
      if(entry.file.isTrashed()||before!==entry.updatedAt||entry.file.getLastUpdated().toISOString()!==entry.updatedAt||sha256!==entry.sha256)
        throw new Error('La fuente '+key+' cambió durante la captura. Vuelve a preparar el laboratorio.');
      const history=historyCopies[key];
      if(history){
        const before=history.source.getLastUpdated().getTime(),sha256=skLabHash_(history.source.getBlob());
        if(history.source.isTrashed()||before!==history.updatedAt||history.source.getLastUpdated().getTime()!==history.updatedAt||sha256!==history.sha256)
          throw new Error('El histórico original de '+key+' cambió durante la captura.');
      }
    }
    const id=Utilities.getUuid(),root=DriveApp.createFolder('SK - Laboratorio '+Utilities.formatDate(new Date(),'America/Bogota','yyyy-MM-dd_HHmmss'));
    const baseline=root.createFolder('01 - Referencia original'),working=root.createFolder('02 - Datos de prueba'),archive=root.createFolder('03 - Histórico de prueba'),reports=root.createFolder('04 - Comparaciones');
    const config={version:1,mode:'test',id,ready:false,scriptId:ScriptApp.getScriptId(),sourceScriptId:input.sourceScriptId,...input.build,
      rootFolderId:root.getId(),baselineFolderId:baseline.getId(),workingFolderId:working.getId(),archiveFolderId:archive.getId(),reportsFolderId:reports.getId(),
      createdAt:new Date().toISOString(),sources:{},histories:{},bridgeRecovery:{}};
    const historyProperties={},bridgeProperties={};
    for(const key of Object.keys(captured)){
      const entry=captured[key],name=SK_LAB_FILES_[key];
      const original=baseline.createFile(entry.blob.copyBlob().setName(name)),copy=working.createFile(entry.blob.copyBlob().setName(name));
      if(skLabHash_(original.getBlob())!==entry.sha256||skLabHash_(copy.getBlob())!==entry.sha256)
        throw new Error('La copia de '+key+' no coincide con el original. Se conserva la carpeta para revisión.');
      config.sources[key]={available:true,sourceId:input.sources[key],baselineId:original.getId(),workingId:copy.getId(),sha256:entry.sha256,sourceUpdatedAt:entry.updatedAt};
      if(SK_LAB_BRIDGES_[key]){
        const copiedData=JSON.parse(copy.getBlob().getDataAsString('UTF-8'));
        if(copiedData.warehouseMovements!==undefined&&!Array.isArray(copiedData.warehouseMovements))
          throw new Error('Los movimientos de la copia de '+key+' no son válidos.');
        const count=(copiedData.warehouseMovements||[]).filter(row=>row&&row.bridgePending).length;
        if(count){bridgeProperties[SK_LAB_BRIDGES_[key]]='pending';config.bridgeRecovery[key]=count;}
      }
      if(historyCopies[key]){
        const prior=historyCopies[key],reference=baseline.createFile(prior.blob.copyBlob().setName('historial-'+key+'.sqlite'));
        const SQL=historySqlEngine_(),db=new SQL.Database(new Uint8Array(prior.blob.getBytes().map(n=>n&255)));
        let bytes,verifiedReceipts=0;
        try{
          historyIntegrity_(db);
          const rows=db.exec('SELECT id,bodega FROM fuente')[0]?.values;
          if(rows?.length!==1||rows[0][0]!==input.sources[key]||![key,key==='production'?'produccion':key].includes(rows[0][1]))
            throw new Error('El histórico de '+key+' pertenece a otra fuente.');
          verifiedReceipts=skLabVerifyHistoryRows_(key,entry.historyRequirements,db);
          db.run('UPDATE fuente SET id=? WHERE id=?',[copy.getId(),input.sources[key]]);
          historyIntegrity_(db);bytes=db.export();
        }finally{db.close();}
        const blob=Utilities.newBlob(Array.from(new Int8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength)),'application/vnd.sqlite3','sk-history-'+key+'-baseline.sqlite');
        const active=archive.createFile(blob),sha256=skLabHash_(blob);
        if(skLabHash_(active.getBlob())!==sha256||skLabHash_(reference.getBlob())!==prior.sha256)throw new Error('La copia SQLite no pudo verificarse.');
        config.histories[key]={sourceId:prior.source.getId(),baselineId:reference.getId(),workingId:active.getId(),sha256,sourceSha256:prior.sha256,verifiedReceipts};
        historyProperties['SK_HISTORY_SQL_'+key]=JSON.stringify({id:active.getId(),sha256,sourceKey:key,sourceFileId:copy.getId(),previous:null,at:config.createdAt});
      }
    }
    for(const key of input.missing){
      const after=skLabVerifyAbsentSource_(key);
      config.sources[key]={available:false,status:'missing',expectedName:SK_LAB_FILES_[key],
        absence:{method:'exact-drive-name',before:absenceBefore[key],after}};
    }
    config.sources=Object.fromEntries(Object.keys(SK_LAB_FILES_).map(key=>[key,config.sources[key]]));
    config.ready=true;
    const manifestPayload=JSON.stringify(config,null,2),manifest=baseline.createFile('manifiesto.json',manifestPayload,MimeType.PLAIN_TEXT);
    const manifestHash=skLabHash_(Utilities.newBlob(manifestPayload,MimeType.PLAIN_TEXT,'manifiesto.json'));
    if(skLabHash_(manifest.getBlob())!==manifestHash)throw new Error('No se pudo verificar el manifiesto del laboratorio.');
    PropertiesService.getScriptProperties().setProperties(Object.assign({},historyProperties,bridgeProperties,{
      [SK_LAB_CONFIG_KEY_]:JSON.stringify(config),[SK_LAB_MANIFEST_ID_KEY_]:manifest.getId(),[SK_LAB_MANIFEST_HASH_KEY_]:manifestHash,SK_HISTORY_SQL_FOLDER:archive.getId(),
      SK_PRODUCTION_WAREHOUSE:JSON.stringify(input.settings),
      SK_AUTH_SECRET:Utilities.getUuid()+Utilities.getUuid(),SK_AUTH_SALT:Utilities.getUuid()+Utilities.getUuid(),SK_SYNC_KEY:Utilities.getUuid()+Utilities.getUuid()
    }));
    const result={ok:true,environment:'test',labId:id,folderUrl:root.getUrl(),sources:Object.keys(captured),missingSources:input.missing,histories:Object.keys(config.histories)};
    console.log(JSON.stringify(result));
    return result;
  }finally{lock.releaseLock();}
}

// La declaración explícita solo inicializa saldos registrados; no acredita un conteo físico.
// Se conserva el manifiesto original. La activación ocurre al guardar un único puntero final.
function inicializarBodegasLaboratorio() {
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try{
    const config=skLabConfig_(),props=PropertiesService.getScriptProperties();
    const requested=JSON.parse(props.getProperty('SK_LAB_INITIAL_ZERO_SOURCES')||'null');
    if(!Array.isArray(requested)||!requested.length||new Set(requested).size!==requested.length||
        requested.some(key=>!SK_LAB_ZERO_SOURCE_KEYS_.includes(key)||config.sources[key]?.available!==false||config.sources[key]?.status!=='missing'))
      throw new Error('Indica en SK_LAB_INITIAL_ZERO_SOURCES solo las bodegas ausentes confirmadas con saldo registrado cero y primer inventario pendiente.');
    const keys=SK_LAB_ZERO_SOURCE_KEYS_.filter(key=>requested.includes(key));
    if(config.initializations){
      if(JSON.stringify(keys)!==JSON.stringify(config.initializations.confirmedSources))
        throw new Error('Ya existe una inicialización distinta. Conserva sus copias y su constancia para revisión.');
      for(const key of keys)skLabFile_(config.initializations.sources[key].workingId);
      const result={ok:true,environment:'test',labId:config.id,alreadyInitialized:true,initializedSources:keys,
        registeredOpeningQuantity:0,physicalCountPending:true,
        manifest:{fileId:config.initializations.fileId,sha256:config.initializations.sha256,url:DriveApp.getFileById(config.initializations.fileId).getUrl()}};
      console.log(JSON.stringify(result));return result;
    }
    const ids=[config.rootFolderId,config.workingFolderId,config.baselineFolderId,config.archiveFolderId,config.reportsFolderId];
    if(ids.some(id=>!id)||new Set(ids).size!==ids.length)throw new Error('Las carpetas de inicialización deben estar separadas de las referencias originales.');
    const root=DriveApp.getFolderById(config.rootFolderId),working=DriveApp.getFolderById(config.workingFolderId),reports=DriveApp.getFolderById(config.reportsFolderId);
    if(root.isTrashed()||working.isTrashed()||reports.isTrashed()||!skLabInFolder_(working,config.rootFolderId)||!skLabInFolder_(reports,config.rootFolderId))
      throw new Error('Las carpetas de inicialización salieron del laboratorio.');
    for(const key of keys){
      const files=working.getFilesByName(SK_LAB_FILES_[key]);
      while(files.hasNext())if(!files.next().isTrashed())
        throw new Error('Ya hay un archivo de '+key+' en la carpeta de trabajo. No se reemplazó; revisa la ejecución parcial.');
    }
    const createdAt=new Date().toISOString(),id=Utilities.getUuid(),initialData=skLabEmptyWarehouseData_(createdAt),payload=JSON.stringify(initialData),sources={};
    const baselineManifest={fileId:props.getProperty(SK_LAB_MANIFEST_ID_KEY_),sha256:props.getProperty(SK_LAB_MANIFEST_HASH_KEY_)};
    for(const key of keys){
      const blob=Utilities.newBlob(payload,MimeType.PLAIN_TEXT,SK_LAB_FILES_[key]),file=working.createFile(blob),initialSha256=skLabHash_(blob);
      if(file.isTrashed()||!skLabInFolder_(file,config.workingFolderId)||file.getName()!==SK_LAB_FILES_[key]||skLabHash_(file.getBlob())!==initialSha256)
        throw new Error('No se pudo verificar la inicialización de '+key+'. Se conserva la ejecución parcial.');
      sources[key]={expectedName:SK_LAB_FILES_[key],workingId:file.getId(),initialSha256};
    }
    const document={schema:'laboratory-zero-initialization-v1',environment:'test',id,labId:config.id,scriptId:config.scriptId,
      createdAt,...skLabBuild_(),baselineManifest,confirmedSources:keys,
      confirmation:{kind:'user-declared-unstarted-inventory',registeredOpeningQuantity:0,physicalCountPending:true,
        statement:'Saldo registrado en cero; primer inventario físico pendiente.'},initialData,sources};
    const name='inicializacion-bodegas-'+id+'.json',blob=Utilities.newBlob(JSON.stringify(document,null,2),MimeType.PLAIN_TEXT,name),file=reports.createFile(blob),sha256=skLabHash_(blob);
    if(file.isTrashed()||file.getName()!==name||!skLabInFolder_(file,config.reportsFolderId)||skLabHash_(file.getBlob())!==sha256)
      throw new Error('No se pudo verificar la constancia de inicialización. Se conserva la ejecución parcial.');
    for(const entry of Object.values(sources)){
      const workingFile=DriveApp.getFileById(entry.workingId),before=workingFile.getLastUpdated().toISOString(),content=workingFile.getBlob();
      if(workingFile.isTrashed()||!skLabInFolder_(workingFile,config.workingFolderId)||workingFile.getName()!==entry.expectedName||
          before!==workingFile.getLastUpdated().toISOString()||skLabHash_(content)!==entry.initialSha256)
        throw new Error('Una copia inicializada cambió antes de activarse. Se conserva la ejecución parcial.');
      const named=working.getFilesByName(entry.expectedName),matches=[];
      while(named.hasNext()){const candidate=named.next();if(!candidate.isTrashed())matches.push(candidate.getId());}
      if(matches.length!==1||matches[0]!==entry.workingId)
        throw new Error('Apareció otro archivo de bodega durante la inicialización. Se conserva la ejecución parcial.');
    }
    if(JSON.stringify(skLabConfig_(keys))!==JSON.stringify(config)||props.getProperty(SK_LAB_MANIFEST_ID_KEY_)!==baselineManifest.fileId||
        props.getProperty(SK_LAB_MANIFEST_HASH_KEY_)!==baselineManifest.sha256||props.getProperty(SK_LAB_ZERO_INITIALIZATION_KEY_))
      throw new Error('La configuración cambió antes de activar la inicialización.');
    props.setProperty(SK_LAB_ZERO_INITIALIZATION_KEY_,JSON.stringify({fileId:file.getId(),sha256}));
    skLabConfig_();
    const result={ok:true,environment:'test',labId:config.id,alreadyInitialized:false,initializedSources:keys,
      registeredOpeningQuantity:0,physicalCountPending:true,manifest:{fileId:file.getId(),sha256,url:file.getUrl()}};
    console.log(JSON.stringify(result));return result;
  }finally{lock.releaseLock();}
}

function crearAdministradorLaboratorio() {
  skLabConfig_();
  const props=PropertiesService.getScriptProperties(),password=props.getProperty('SK_LAB_ADMIN_PASSWORD')||'';
  if(password.length<12)throw new Error('Define SK_LAB_ADMIN_PASSWORD con al menos 12 caracteres y vuelve a ejecutar.');
  if(adminUsers_().length)throw new Error('El administrador del laboratorio ya está creado.');
  const now=new Date().toISOString();
  saveAdminUsers_([{id:'ADMIN-LAB-'+Utilities.getUuid(),username:'laboratorio',name:'Administrador de pruebas',role:'owner',enabled:true,
    passwordHash:hashPin_('laboratorio',password),createdAt:now,updatedAt:now}]);
  props.deleteProperty('SK_LAB_ADMIN_PASSWORD');
  return {ok:true,username:'laboratorio',environment:'test'};
}

function comprobarReferenciasLaboratorio() {
  const config=skLabConfig_(),sources=[];
  for(const [key,source] of Object.entries(config.sources)){
    if(source.available===false){
      const initialized=config.initializations?.sources[key];
      if(initialized){
        sources.push({key,available:true,status:'initialized-zero',originalStatus:'missing',expectedName:source.expectedName,absence:source.absence,
          referenceMatches:null,initializationReferenceMatches:true,workingMatches:skLabHash_(skLabFile_(initialized.workingId).getBlob())===initialized.initialSha256,
          registeredOpeningQuantity:0,physicalCountPending:true,initializationManifestId:config.initializations.fileId});
        continue;
      }
      sources.push({key,available:false,status:'missing',expectedName:source.expectedName,absence:source.absence,referenceMatches:null,workingMatches:null});
      continue;
    }
    const reference=DriveApp.getFileById(source.baselineId);
    sources.push({key,available:true,referenceMatches:skLabInFolder_(reference,config.baselineFolderId)&&skLabHash_(reference.getBlob())===source.sha256,
      workingMatches:skLabHash_(skLabFile_(source.workingId).getBlob())===source.sha256});
  }
  const result={ok:sources.every(row=>row.available===false||row.referenceMatches===true||row.status==='initialized-zero'&&row.initializationReferenceMatches===true),labId:config.id,sources};
  console.log(JSON.stringify(result));
  return result;
}
