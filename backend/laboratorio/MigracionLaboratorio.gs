// Funciones de editor. No están expuestas por doGet ni doPost.
// Solo crean artefactos nuevos en la carpeta de comparaciones del laboratorio.
function skLabMigrationBuild_() {
  if(typeof SK_LAB_BUILD_!=='object'||!SK_LAB_BUILD_||!/^[0-9a-f]{40}$/.test(SK_LAB_BUILD_.sourceCommit||'')||
      !/^[0-9a-f]{64}$/.test(SK_LAB_BUILD_.sourceSha256||'')||typeof SK_LAB_BUILD_.sourceDirty!=='boolean')
    throw new Error('Falta la procedencia verificable del paquete de laboratorio. Vuelve a generarlo.');
  return JSON.parse(JSON.stringify(SK_LAB_BUILD_));
}

function skLabMigrationFolder_(config) {
  const reserved=[config.rootFolderId,config.workingFolderId,config.baselineFolderId,config.archiveFolderId];
  if(!config.reportsFolderId||reserved.includes(config.reportsFolderId))throw new Error('La carpeta de comparaciones debe ser exclusiva del laboratorio.');
  const root=DriveApp.getFolderById(config.rootFolderId),folder=DriveApp.getFolderById(config.reportsFolderId);
  if(root.isTrashed()||folder.isTrashed()||!skLabInFolder_(folder,config.rootFolderId))
    throw new Error('La carpeta de comparaciones salió del laboratorio.');
  return folder;
}

function skLabMigrationFingerprints_(config) {
  const result=[];
  for(const [kind,entries] of [['json',config.sources],['sqlite',config.histories||{}]])for(const key of Object.keys(entries).sort()){
    const source=entries[key];
    if(kind==='json'&&source.available===false&&source.status==='missing'){
      result.push({key,kind,fileId:null,sha256:null,updatedAt:null,stable:true,available:false,declaredMissing:true,
        expectedName:source.expectedName,absence:JSON.parse(JSON.stringify(source.absence))});
      continue;
    }
    const id=entries[key].workingId;
    try{
      const file=skLabFile_(id),before=file.getLastUpdated().toISOString(),blob=file.getBlob(),after=file.getLastUpdated().toISOString();
      result.push({key,kind,fileId:id,sha256:skLabHash_(blob),updatedAt:after,stable:before===after,available:true});
    }catch(error){result.push({key,kind,fileId:id,sha256:null,updatedAt:null,stable:false,available:false});}
  }
  return result;
}

function skLabMigrationChanged_(before,after) {
  const byKey=new Map(after.map(row=>[row.kind+':'+row.key,row])),changes=[];
  for(const old of before){
    const current=byKey.get(old.kind+':'+old.key);
    if(old.declaredMissing===true&&current?.declaredMissing===true&&old.expectedName===current.expectedName&&
        JSON.stringify(old.absence)===JSON.stringify(current.absence)){
      byKey.delete(old.kind+':'+old.key);continue;
    }
    if(!old.available||!old.stable||!current?.available||!current.stable||old.fileId!==current.fileId||old.sha256!==current.sha256||old.updatedAt!==current.updatedAt)
      changes.push({key:old.key,kind:old.kind,before:old,after:current||null});
    byKey.delete(old.kind+':'+old.key);
  }
  for(const current of byKey.values())changes.push({key:current.key,kind:current.kind,before:null,after:current});
  return changes;
}

function skLabMigrationManifest_(config,identity) {
  const current=skLabConfig_(),props=PropertiesService.getScriptProperties();
  if(JSON.stringify(current)!==JSON.stringify(config)||props.getProperty(SK_LAB_MANIFEST_ID_KEY_)!==identity.fileId||
      props.getProperty(SK_LAB_MANIFEST_HASH_KEY_)!==identity.sha256)
    throw new Error('El manifiesto de laboratorio cambió durante la ejecución. No se completó la comparación.');
  return current;
}

function skLabMigrationCreate_(folder,name,value) {
  const payload=JSON.stringify(value,null,2),blob=Utilities.newBlob(payload,'application/json',name),sha256=skLabHash_(blob);
  const file=folder.createFile(blob);
  if(file.isTrashed()||!skLabInFolder_(file,folder.getId())||skLabHash_(file.getBlob())!==sha256)
    throw new Error('No se pudo verificar el artefacto '+name+'. Se conserva la ejecución parcial para revisión.');
  return {fileId:file.getId(),name,sha256,url:file.getUrl()};
}

function ejecutarMigracionLaboratorio() {
  if(typeof SK_LAB_ONLY_==='undefined'||SK_LAB_ONLY_!==true)throw new Error('Esta función solo pertenece al proyecto de pruebas.');
  const config=skLabConfig_(),build=skLabMigrationBuild_(),props=PropertiesService.getScriptProperties();
  const manifestIdentity={fileId:props.getProperty(SK_LAB_MANIFEST_ID_KEY_),sha256:props.getProperty(SK_LAB_MANIFEST_HASH_KEY_)};
  skLabMigrationFolder_(config);
  const runId=Utilities.getUuid(),startedAt=new Date().toISOString(),before=skLabMigrationFingerprints_(config);
  let central;
  const overview=inventoryOverviewSnapshot_(book=>{central=book;});
  const result=prepararMigracionInventarioPrueba_({overview,central,sourceManifest:{...config,manifestId:manifestIdentity.fileId}});
  const candidate=result.candidate,report=result.report;
  const provenance={sourceCommit:build.sourceCommit,sourceSha256:build.sourceSha256,sourceDirty:build.sourceDirty};
  Object.assign(candidate,{runId,...provenance,applied:false,requiresApproval:true});
  Object.assign(report,{runId,...provenance,startedAt});
  if(build.sourceDirty||config.sourceDirty)report.issues.push({severity:'review',code:'uncommitted-source',message:'La preparación o esta ejecución usó código con cambios pendientes de registrar en Git.'});
  const afterSnapshot=skLabMigrationFingerprints_(config);
  skLabMigrationManifest_(config,manifestIdentity);
  let folder=skLabMigrationFolder_(config);
  const snapshot={schema:'inventory-migration-snapshot-v1',environment:'test',labId:config.id,runId,...provenance,
    sourceManifest:manifestIdentity,capturedAt:overview.sampledAt,overview,central};
  const artifacts={
    snapshot:skLabMigrationCreate_(folder,'snapshot-'+runId+'.json',snapshot),
    overview:skLabMigrationCreate_(folder,'consulta-escritorio-'+runId+'.json',{...overview,environment:'test',labId:config.id}),
    candidate:skLabMigrationCreate_(folder,'candidato-'+runId+'.json',candidate)
  };
  // La comparación también detecta cambios ocurridos mientras se guardaban los primeros artefactos.
  // No escribe un saldo de destino ni convierte esta ventana de lectura en un corte productivo.
  const beforeReport=skLabMigrationFingerprints_(config),changes=[...skLabMigrationChanged_(before,afterSnapshot),...skLabMigrationChanged_(before,beforeReport)];
  const uniqueChanges=[...new Map(changes.map(row=>[row.kind+':'+row.key,row])).values()];
  for(const change of uniqueChanges)report.issues.push({severity:'blocked',code:'working-source-changed',
    message:'La copia de trabajo de '+change.key+' cambió o no pudo verificarse durante la ejecución.',details:change});
  report.checks.workingSourcesStable=uniqueChanges.length===0;
  report.checks.manifestVerified=true;
  report.consistency={mode:'verified-read-window',startedAt,checkedBeforeReportAt:new Date().toISOString(),productionCutover:false};
  report.status=report.issues.some(row=>row.severity==='blocked')?'blocked':report.issues.length?'review':'ready';
  report.applied=false;report.requiresApproval=true;
  skLabMigrationManifest_(config,manifestIdentity);
  folder=skLabMigrationFolder_(config);
  artifacts.report=skLabMigrationCreate_(folder,'reporte-'+runId+'.json',report);
  const runManifest={schema:'inventory-migration-run-v1',environment:'test',labId:config.id,runId,startedAt,finishedAt:new Date().toISOString(),
    ...provenance,build,preparation:{sourceCommit:config.sourceCommit,sourceSha256:config.sourceSha256,sourceDirty:config.sourceDirty},
    laboratoryManifest:manifestIdentity,sourceManifest:config,workingSources:{before,afterSnapshot,beforeReport},artifacts,
    status:report.status,applied:false,requiresApproval:true};
  // El manifiesto se crea al final. Su ausencia identifica una ejecución incompleta.
  skLabMigrationManifest_(config,manifestIdentity);
  const manifest=skLabMigrationCreate_(skLabMigrationFolder_(config),'ejecucion-'+runId+'.json',runManifest);
  const response={ok:true,environment:'test',labId:config.id,runId,status:report.status,applied:false,requiresApproval:true,
    sourceCommit:build.sourceCommit,sourceSha256:build.sourceSha256,
    summary:{counts:report.counts,checks:report.checks,issues:report.issues.reduce((rows,issue)=>{
      const key=issue.severity+':'+issue.code;rows[key]=(rows[key]||0)+1;return rows;
    },{})},artifacts,manifest};
  console.log(JSON.stringify(response));
  return response;
}
