'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL,fileURLToPath}=require('node:url');
const {randomUUID}=require('node:crypto');
const api=require('./lib/api.cjs');
const data=require('./lib/data.cjs');

const JSON_LIMIT=25*1024*1024,CSV_LIMIT=5*1024*1024;
const WAREHOUSE_LABELS=['Plaza B.','Producción','DESMIN','Obras Civiles','Selectivos'];
const HISTORY_COLUMNS=['serie','id','tipo','elemento_id','activo_id','fecha_movimiento','hora_registro','sincronizado_en','cantidad','saldo_anterior','saldo_nuevo','registrado_por','perfil','solicitado_por','bodeguero','referencia_id','datos'];
const HISTORY_LABELS=['Serie','Identificador','Tipo','Elemento','Activo','Fecha del movimiento','Fecha de registro','Sincronizado','Cantidad','Saldo anterior','Saldo nuevo','Registró','Perfil','Solicitó','Bodeguero','Referencia','Detalle'];

function readBounded(filePath,limit){
  const descriptor=fs.openSync(filePath,'r');
  try{
    const info=fs.fstatSync(descriptor);
    if(!info.isFile())throw new Error('Selecciona un archivo, no una carpeta.');
    if(info.size>limit)throw new Error('El archivo supera el límite de '+limit/(1024*1024)+' MiB.');
    const chunks=[];let size=0;
    while(true){
      const chunk=Buffer.allocUnsafe(Math.min(65536,limit-size+1));
      const count=fs.readSync(descriptor,chunk,0,chunk.length,null);if(!count)break;
      size+=count;if(size>limit)throw new Error('El archivo supera el tamaño permitido.');
      chunks.push(chunk.subarray(0,count));
    }
    return Buffer.concat(chunks,size).toString('utf8').replace(/^\uFEFF/,'');
  }finally{fs.closeSync(descriptor);}
}
function readJson(filePath,limit=JSON_LIMIT){
  const source=readBounded(filePath,limit);
  try{return JSON.parse(source);}catch{throw new Error('El archivo no contiene JSON válido.');}
}
function atomicWrite(filePath,source){
  const temporary=path.join(path.dirname(filePath),'.sk-'+randomUUID()+'.tmp');
  try{fs.writeFileSync(temporary,source,{encoding:'utf8',mode:0o600,flag:'wx'});fs.renameSync(temporary,filePath);}
  finally{try{fs.unlinkSync(temporary);}catch(error){if(error.code!=='ENOENT')throw error;}}
}
function cleanConfig(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||!value.apiUrl)return {apiUrl:''};
  try{return {apiUrl:api.endpoint(value.apiUrl)};}catch{return {apiUrl:''};}
}
function snapshotForDisk(value){return data.validateOverview(value);}
function csvCell(value){
  let text=value===null||value===undefined?'':typeof value==='object'?JSON.stringify(value):String(value);
  if(typeof value!=='number'&&(/^[\s\uFEFF]*[=+\-@]/.test(text)||/^[\t\r\n]/.test(text)))text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
function csvLine(values){return values.map(csvCell).join(';')+'\r\n';}
function inventoryCsv(snapshot){
  const kinds={fixed:'Activo fijo',common:'Elemento común',spares:'Repuesto'};
  return '\uFEFF'+csvLine(['itemId','Elemento','Tipo','Unidad',...WAREHOUSE_LABELS,'Total disponible'])+
    data.inventoryRows(snapshot).map(row=>csvLine([row.itemId,row.name,kinds[row.type],row.unit,...data.WAREHOUSE_IDS.map(id=>row.quantities[id]),row.totalAvailable])).join('');
}
function importTemplateCsv(snapshot){
  const current=snapshotForDisk(snapshot),catalog=new Map(current.catalog.map(item=>[item.id,item]));
  const sources=new Map(current.warehouses.map(source=>[source.id,source]));
  const rows=current.balances.filter(balance=>{
    const item=catalog.get(balance.itemId),source=sources.get(balance.warehouseId);
    return item&&!item.isFixedAsset&&!item.deleted&&item.active!==false&&source?.enabled&&source.available!==false&&balance.quantity!==null&&balance.stockRevision!==null;
  }).map(balance=>[balance.itemId,balance.warehouseId,'',catalog.get(balance.itemId).name]);
  return '\uFEFF'+csvLine(['itemId','bodega','cantidadFisica','nombre'])+rows.map(csvLine).join('');
}
function historyFilters(value={}){
  const allowed=new Set(['search','dateFrom','dateTo','page','pageSize']);
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.has(key)))throw new Error('Los filtros del histórico no son válidos.');
  const result={};
  for(const [input,output] of [['search','search'],['dateFrom','from'],['dateTo','to'],['page','page'],['pageSize','pageSize']])
    if(value[input]!==undefined)result[output]=value[input];
  return result;
}
function approvedAdminConfig(value){
  if(!value||typeof value!=='object'||value.environment!=='test'||typeof value.labId!=='string'||!/^[-a-zA-Z0-9_]{1,200}$/.test(value.labId))return null;
  let url;try{url=new URL(value.adminUrl);}catch{return null;}
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||!url.hostname.endsWith('.github.io')||
    !/(?:^|[\/_-])(?:test|tests|prueba|pruebas|laboratorio|lab)(?:[\/_-]|$)/i.test(url.pathname))return null;
  return {environment:'test',labId:value.labId,adminUrl:url.href};
}
function isTrustedCaller(event,window,rendererUrl){
  if(!window||window.isDestroyed()||event.sender!==window.webContents||!event.senderFrame||event.senderFrame!==window.webContents.mainFrame)return false;
  try{const url=new URL(event.senderFrame.url);url.hash='';return url.href===rendererUrl;}catch{return false;}
}

function createRemoteSession({transport=api,validateSnapshot=data.validateOverview,now=Date.now}={}){
  let current=null,generation=0;
  const fresh=attempt=>{if(attempt!==generation)throw new Error('La conexión se cerró. Vuelve a conectar cuando lo necesites.');};
  const disconnect=()=>{current=null;generation++;};
  const connected=()=>{if(current&&current.expiresAt<=now())disconnect();return Boolean(current);};
  function cleanRemote(result,labId){
    api.assertTestEnvironment(result,labId);
    const clean=validateSnapshot(result);
    return {...clean,environment:'test',labId};
  }
  async function connect(credentials){
    const attempt=++generation;current=null;
    let password='',token='';
    try{
      if(!credentials||typeof credentials!=='object'||Array.isArray(credentials)||Object.keys(credentials).some(key=>!['apiUrl','username','password'].includes(key)))throw new Error('Revisa los datos de conexión.');
      const apiUrl=api.endpoint(credentials.apiUrl),username=typeof credentials.username==='string'?credentials.username.trim():'';
      password=typeof credentials.password==='string'?credentials.password:'';
      if(!username||username.length>100||!password||password.length>1024)throw new Error('Escribe tu usuario y contraseña de pruebas.');
      const probe=await transport.probeTestEndpoint(apiUrl);fresh(attempt);
      const labId=api.assertTestEnvironment(probe);
      const login=await transport.request(apiUrl,'adminLogin',{username,password});password='';fresh(attempt);
      api.assertTestEnvironment(login,labId);
      if(!['owner','admin'].includes(login.user?.role))throw new Error('Esta consulta requiere una cuenta administradora de pruebas.');
      token=typeof login.token==='string'?login.token:'';
      const expiresAt=typeof login.expiresAt==='number'?login.expiresAt:Date.parse(login.expiresAt);
      if(!token||token.length>16384||!Number.isFinite(expiresAt)||expiresAt<=now())throw new Error('El servicio no devolvió una sesión válida.');
      const result=await transport.request(apiUrl,'adminInventoryOverviewV1',{token});fresh(attempt);
      const snapshot=cleanRemote(result,labId);
      current={apiUrl,token,labId,expiresAt};token='';return snapshot;
    }catch(error){if(attempt===generation)current=null;throw error;}
    finally{password='';token='';if(credentials&&typeof credentials==='object')try{credentials.password='';}catch{}}
  }
  async function refresh(){
    if(!connected())throw new Error('Conecta de nuevo para actualizar la consulta.');
    const selected=current,attempt=++generation;
    try{
      const probe=await transport.probeTestEndpoint(selected.apiUrl);fresh(attempt);
      api.assertTestEnvironment(probe,selected.labId);
      if(selected.expiresAt<=now())throw new Error('La sesión venció. Vuelve a conectar.');
      const result=await transport.request(selected.apiUrl,'adminInventoryOverviewV1',{token:selected.token});fresh(attempt);
      return cleanRemote(result,selected.labId);
    }catch(error){if(attempt===generation)current=null;throw error;}
  }
  return Object.freeze({connect,refresh,disconnect,connected,labId:()=>connected()?current.labId:null});
}

async function launch(){
  const {app,BrowserWindow,ipcMain,dialog,shell,session}=require('electron');
  const history=require('./lib/history.cjs');
  app.setName('SK Escritorio Pruebas');
  app.setPath('userData',path.join(app.getPath('appData'),'SK-Escritorio-Pruebas'));
  if(!app.requestSingleInstanceLock()){app.quit();return;}
  await app.whenReady();
  const profile=app.getPath('userData');fs.mkdirSync(profile,{recursive:true,mode:0o700});
  const configPath=path.join(profile,'config.json'),snapshotPath=path.join(profile,'snapshot.json');
  let config={apiUrl:''},snapshot=null,prepared=null,historyHandle=null,historyPath='',window=null,busy=false;
  try{config=cleanConfig(readJson(configPath,65536));}catch{}
  try{snapshot=snapshotForDisk(readJson(snapshotPath));}catch{}
  let adminConfig=null;try{adminConfig=approvedAdminConfig(readJson(path.join(__dirname,'lab-config.json'),65536));}catch{}
  const remote=createRemoteSession(),rendererRoot=path.join(__dirname,'renderer'),rendererPath=path.join(rendererRoot,'index.html'),rendererUrl=pathToFileURL(rendererPath).href;
  const dateTag=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const requireSnapshot=()=>{if(!snapshot)throw new Error('Abre una copia de inventario o conecta el servicio de pruebas.');return snapshot;};
  const acceptSnapshot=value=>{
    const clean=snapshotForDisk(value);atomicWrite(snapshotPath,JSON.stringify(clean));snapshot=clean;prepared=null;return snapshot;
  };
  const saveDialog=async(title,name,extension)=>{
    const result=await dialog.showSaveDialog(window,{title,defaultPath:path.join(app.getPath('documents'),name),filters:[{name:extension.toUpperCase(),extensions:[extension]}],properties:['showOverwriteConfirmation','createDirectory']});
    return result.canceled?null:result.filePath;
  };
  const openDialog=async(title,extensions)=>{
    const result=await dialog.showOpenDialog(window,{title,properties:['openFile'],filters:[{name:extensions.join(' / ').toUpperCase(),extensions}]});
    return result.canceled?null:result.filePaths[0];
  };
  const saveText=async(title,name,extension,source)=>{
    const filePath=await saveDialog(title,name,extension);if(!filePath)return null;
    if(historyPath&&path.resolve(filePath)===path.resolve(historyPath))throw new Error('Elige otro nombre para conservar el archivo histórico abierto.');
    atomicWrite(filePath,source);return {saved:true,fileName:path.basename(filePath)};
  };
  function handle(channel,operation,{parallel=false}={}){
    ipcMain.handle(channel,async(event,...args)=>{
      if(!isTrustedCaller(event,window,rendererUrl))throw new Error('Esta función solo está disponible en la ventana de SK Escritorio.');
      if(parallel)return operation(...args);
      if(busy)throw new Error('Espera a que termine la operación actual.');
      busy=true;try{return await operation(...args);}finally{busy=false;}
    });
  }
  handle('sk:bootstrap',()=>({version:app.getVersion(),apiUrl:config.apiUrl,snapshot,connected:remote.connected()}),{parallel:true});
  handle('sk:connect',async credentials=>{
    try{
      const value=await remote.connect(credentials);
      const next={apiUrl:api.endpoint(credentials.apiUrl)};
      acceptSnapshot(value);atomicWrite(configPath,JSON.stringify(next));config=next;return snapshot;
    }catch(error){remote.disconnect();throw error;}
  });
  handle('sk:disconnect',()=>{remote.disconnect();},{parallel:true});
  handle('sk:refresh',async()=>acceptSnapshot(await remote.refresh()));
  handle('sk:open-snapshot',async()=>{
    const filePath=await openDialog('Abrir copia de inventario',['json']);if(!filePath)return null;
    const value=snapshotForDisk(readJson(filePath));acceptSnapshot(value);remote.disconnect();return snapshot;
  });
  handle('sk:save-snapshot',()=>saveText('Guardar copia de inventario','SK-inventario-'+dateTag()+'.json','json',JSON.stringify(requireSnapshot(),null,2)));
  handle('sk:export-inventory',()=>saveText('Exportar inventario para Excel','SK-inventario-'+dateTag()+'.csv','csv',inventoryCsv(requireSnapshot())));
  handle('sk:save-import-template',()=>saveText('Guardar plantilla de conteo','SK-plantilla-conteo-'+dateTag()+'.csv','csv',importTemplateCsv(requireSnapshot())));
  handle('sk:prepare-import',async()=>{
    requireSnapshot();const filePath=await openDialog('Abrir conteo físico',['csv']);if(!filePath)return null;
    prepared=null;prepared=data.prepareImport(readBounded(filePath,CSV_LIMIT),snapshot);return prepared;
  });
  handle('sk:save-import',()=>{
    if(!prepared?.valid||prepared.errors.length||!prepared.rows.length)throw new Error('Revisa un CSV sin errores antes de exportar.');
    return saveText('Exportar revisión para SK Web','SK-revision-conteo-'+dateTag()+'.json','json',JSON.stringify(prepared,null,2));
  });
  handle('sk:open-history',async()=>{
    const filePath=await openDialog('Abrir histórico local',['sqlite','sqlite3','db']);if(!filePath)return null;
    const next=history.openHistory(filePath);if(historyHandle)history.closeHistory(historyHandle);
    historyHandle=next;historyPath=filePath;return {...next};
  });
  handle('sk:query-history',filters=>history.queryHistory(historyHandle,historyFilters(filters)));
  handle('sk:export-history',async filters=>{
    const query=historyFilters(filters);delete query.page;delete query.pageSize;
    let result=history.queryHistory(historyHandle,{...query,page:1,pageSize:200});
    const filePath=await saveDialog('Exportar consulta del histórico','SK-historico-'+dateTag()+'.csv','csv');if(!filePath)return null;
    if(path.resolve(filePath)===path.resolve(historyPath))throw new Error('Elige otro nombre para conservar el archivo histórico abierto.');
    const temporary=path.join(path.dirname(filePath),'.sk-'+randomUUID()+'.tmp');let descriptor;
    try{
      descriptor=fs.openSync(temporary,'wx',0o600);fs.writeFileSync(descriptor,'\uFEFF'+csvLine(HISTORY_LABELS),'utf8');
      while(true){
        for(const row of result.rows)fs.writeFileSync(descriptor,csvLine(HISTORY_COLUMNS.map(column=>row[column])),'utf8');
        if(!result.hasMore)break;
        await new Promise(resolve=>setImmediate(resolve));
        result=history.queryHistory(historyHandle,{...query,page:result.page+1,pageSize:200});
      }
      fs.closeSync(descriptor);descriptor=undefined;fs.renameSync(temporary,filePath);return {saved:true,fileName:path.basename(filePath)};
    }finally{
      if(descriptor!==undefined)fs.closeSync(descriptor);
      try{fs.unlinkSync(temporary);}catch(error){if(error.code!=='ENOENT')throw error;}
    }
  });
  handle('sk:open-admin',async()=>{
    if(!adminConfig)throw new Error('El enlace de SK Web de pruebas todavía no está configurado.');
    if(remote.connected()&&remote.labId()!==adminConfig.labId)throw new Error('El enlace de SK Web pertenece a otro laboratorio.');
    await shell.openExternal(adminConfig.adminUrl);
  });
  function createWindow(){
    const isolated=session.fromPartition('sk-escritorio-pruebas');
    isolated.setPermissionCheckHandler(()=>false);isolated.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
    isolated.on('will-download',event=>event.preventDefault());
    isolated.webRequest.onBeforeRequest((details,callback)=>{
      let allowed=false;
      try{
        const url=new URL(details.url),local=url.protocol==='file:'?fileURLToPath(url):'';
        const relative=local?path.relative(rendererRoot,local):'..';
        allowed=local!==''&&relative!==''&&!relative.startsWith('..')&&!path.isAbsolute(relative);
      }catch{}
      callback({cancel:!allowed});
    });
    window=new BrowserWindow({width:1440,height:940,minWidth:1020,minHeight:720,title:'SK Escritorio · Pruebas',backgroundColor:'#f3f6fa',
      icon:path.join(rendererRoot,'assets',process.platform==='win32'?'sk-web.ico':'sk-web.png'),show:false,
      webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInWorker:false,
        webSecurity:true,allowRunningInsecureContent:false,spellcheck:false,devTools:!app.isPackaged,session:isolated}});
    window.setMenu(null);window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    window.webContents.on('will-navigate',event=>event.preventDefault());
    window.webContents.on('will-frame-navigate',event=>event.preventDefault());
    window.webContents.on('will-attach-webview',event=>event.preventDefault());
    window.once('ready-to-show',()=>window?.show());
    window.on('closed',()=>{remote.disconnect();if(historyHandle)history.closeHistory(historyHandle);historyHandle=null;historyPath='';window=null;});
    void window.loadFile(rendererPath);
  }
  app.on('second-instance',()=>{if(window){if(window.isMinimized())window.restore();window.focus();}});
  app.on('window-all-closed',()=>app.quit());
  app.on('before-quit',()=>remote.disconnect());
  createWindow();
}

module.exports={readBounded,readJson,atomicWrite,cleanConfig,snapshotForDisk,csvCell,csvLine,inventoryCsv,importTemplateCsv,historyFilters,approvedAdminConfig,isTrustedCaller,createRemoteSession};
if(require.main===module&&process.versions.electron)launch().catch(()=>{require('electron').dialog.showErrorBox('SK Escritorio · Pruebas','No se pudo iniciar la aplicación. Revisa el acceso a tu carpeta de usuario.');require('electron').app.quit();});
