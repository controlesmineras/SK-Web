// Transformación pura para el laboratorio. No lee ni escribe archivos.
function prepararMigracionInventarioPrueba_(input) {
  const copy=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
  const overview=copy(input?.overview||{}),central=copy(input?.central||{}),manifest=copy(input?.sourceManifest||{});
  const norm=value=>String(value??'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ');
  const flag=value=>value===true||['true','si','1','yes'].includes(norm(value));
  const fixed=row=>flag(row?.isFixedAsset??row?.esActivoFijo??row?.fixedAsset??row?.CI_ES_A_FIJO);
  const stable=value=>{
    if(value===null||typeof value!=='object')return JSON.stringify(value);
    if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
    return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')+'}';
  };
  const issues=[],differences=[],duplicateAssets=[],duplicateCatalog=[],unknownBalances=[];
  const issue=(severity,code,message,details)=>issues.push({severity,code,message,...(details?{details}: {})});
  for(const field of ['warehouses','catalog','balances','loans','transfers','warnings'])if(!Array.isArray(overview[field])){issue('blocked','invalid-overview-collection','Falta una colección válida en la consulta: '+field+'.');overview[field]=[];}
  for(const field of ['inventoryCriteria','assets'])if(!Array.isArray(central[field])){issue('blocked','invalid-central-collection','Falta una colección válida en la copia central: '+field+'.');central[field]=[];}
  const sourceKeys=['central','production','desmin','obras','selectivos'],warehouseKeys=['plaza','production','desmin','obras','selectivos'];
  const reference={labId:manifest.id||'',sampledAt:overview.sampledAt||'',protocol:overview.protocol||'',sourceManifestId:manifest.manifestId||manifest.id||''};
  if(manifest.version!==1||manifest.mode!=='test'||manifest.ready!==true||!manifest.id||!manifest.scriptId||!manifest.sourceScriptId||manifest.scriptId===manifest.sourceScriptId)
    issue('blocked','invalid-laboratory','El manifiesto no acredita un laboratorio separado del proyecto original.');
  if(overview.ok!==true||overview.protocol!=='inventory-overview-v1'||!Number.isFinite(Date.parse(overview.sampledAt||''))||overview.environment&&overview.environment!=='test')
    issue('blocked','invalid-overview','La consulta de inventario no tiene un protocolo o una fecha verificable.');
  if((overview.environment!==undefined||overview.labId!==undefined)&&(overview.environment!=='test'||overview.labId!==manifest.id))
    issue('blocked','wrong-laboratory-overview','La consulta marcada como laboratorio no corresponde al manifiesto de origen.');
  const fileIds=[],historyReferences=[],missingSources=new Set(),originallyMissingSources=new Set(),initializedSources=new Set();
  const initialization=manifest.initializations,initializationKeys=Object.keys(initialization?.sources||{});
  const zeroKeys=['desmin','obras','selectivos'],digest=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}=?$/.test(value);
  const emptyData=at=>({schema:3,updatedAt:at,consumptions:[],incomes:[],warehouseMovements:[],inventoryCounts:[],warehouseInventories:[],warehouseRevision:0});
  const validInitialization=!!initialization&&initialization.schema==='laboratory-zero-initialization-v1'&&initialization.environment==='test'&&
    initialization.labId===manifest.id&&initialization.scriptId===manifest.scriptId&&initialization.id&&
    typeof initialization.fileId==='string'&&initialization.fileId&&digest(initialization.sha256)&&
    initialization.baselineManifest?.fileId===manifest.manifestId&&digest(manifest.manifestSha256)&&
    initialization.baselineManifest?.sha256===manifest.manifestSha256&&Number.isFinite(Date.parse(initialization.createdAt))&&
    /^[a-f0-9]{40}$/i.test(initialization.sourceCommit||'')&&/^[a-f0-9]{64}$/i.test(initialization.sourceSha256||'')&&typeof initialization.sourceDirty==='boolean'&&
    initialization.confirmation?.kind==='user-declared-unstarted-inventory'&&initialization.confirmation.registeredOpeningQuantity===0&&
    initialization.confirmation.physicalCountPending===true&&Array.isArray(initialization.confirmedSources)&&initializationKeys.length>0&&
    initialization.confirmedSources.length===initializationKeys.length&&new Set(initialization.confirmedSources).size===initializationKeys.length&&
    stable(initialization.initialData)===stable(emptyData(initialization.createdAt))&&initializationKeys.every(key=>{
      const entry=initialization.sources[key],source=manifest.sources?.[key];
      return zeroKeys.includes(key)&&initialization.confirmedSources.includes(key)&&source?.available===false&&source.status==='missing'&&
        entry?.expectedName==='sk-web-'+key+'.json'&&typeof entry.workingId==='string'&&entry.workingId&&digest(entry.initialSha256)&&
        Object.keys(entry).every(field=>['expectedName','workingId','initialSha256'].includes(field));
    });
  if(initialization&&!validInitialization)issue('blocked','invalid-initialization','La constancia de saldo inicial cero no acredita estas bodegas y este laboratorio.');
  if(validInitialization){fileIds.push(initialization.fileId,manifest.manifestId);reference.initializationManifestId=initialization.fileId;reference.initializationSha256=initialization.sha256;}
  for(const key of sourceKeys){
    const source=manifest.sources?.[key];
    if(source?.available===false&&source.status==='missing'){
      originallyMissingSources.add(key);
      const evidence=source.absence,valid=key!=='central'&&source.expectedName==='sk-web-'+key+'.json'&&
        !['sourceId','baselineId','workingId','sha256'].some(field=>Object.prototype.hasOwnProperty.call(source,field))&&!manifest.histories?.[key]&&
        evidence?.method==='exact-drive-name'&&[evidence.before,evidence.after].every(check=>
          check&&check.count===0&&typeof check.checkedAt==='string'&&Number.isFinite(Date.parse(check.checkedAt)))&&
        Date.parse(evidence.before.checkedAt)<=Date.parse(evidence.after.checkedAt);
      if(!valid){missingSources.add(key);issue('blocked','invalid-absence-evidence','La constancia de ausencia de '+key+' no es válida.',{sourceKey:key});}
      else if(validInitialization&&initialization.sources[key]){
        const entry=initialization.sources[key];initializedSources.add(key);fileIds.push(entry.workingId);
        historyReferences.push({sourceKey:key,status:'initialized-zero',available:true,originalStatus:'missing',expectedName:source.expectedName,
          absence:copy(evidence),workingFileId:entry.workingId,initialSha256:entry.initialSha256,
          initializationManifest:{fileId:initialization.fileId,sha256:initialization.sha256},registeredOpeningQuantity:0,physicalCountPending:true});
        issue('review','pending-first-inventory','La bodega '+key+' se inicializó con saldo registrado cero por confirmación explícita; el primer inventario físico sigue pendiente.',{sourceKey:key});
      }else{
        missingSources.add(key);
        historyReferences.push({sourceKey:key,status:'missing',available:false,expectedName:source.expectedName,absence:copy(evidence)});
        issue('blocked','declared-missing-source','No existía un archivo de '+key+' al preparar la copia; sus saldos siguen sin confirmar.',{sourceKey:key});
      }
      continue;
    }
    if(!source?.sourceId||!source.baselineId||!source.workingId||!source.sha256){issue('blocked','missing-source','Falta una referencia completa de '+key+'.',{sourceKey:key});continue;}
    fileIds.push(source.sourceId,source.baselineId,source.workingId);
    const history=manifest.histories?.[key];
    if(history){
      if(!history.sourceId||!history.baselineId||!history.workingId||!history.sha256||!history.sourceSha256)
        issue('blocked','invalid-history-reference','La referencia SQLite de '+key+' está incompleta.',{sourceKey:key});
      else fileIds.push(history.sourceId,history.baselineId,history.workingId);
    }
    historyReferences.push({sourceKey:key,originalFileId:source.sourceId,baselineFileId:source.baselineId,workingFileId:source.workingId,
      baselineSha256:source.sha256,sourceUpdatedAt:source.sourceUpdatedAt||'',...(history?{archive:copy(history)}:{})});
  }
  if(new Set(fileIds).size!==fileIds.length)issue('blocked','source-collision','Los originales, las referencias y los archivos de trabajo no son todos distintos.');
  if(central.historyState&&!manifest.histories?.central)issue('blocked','missing-central-history','La copia central utiliza un historial SQLite que no figura en el manifiesto.');
  const warehouses=[],warehouseIds=new Set();
  for(const row of overview.warehouses||[]){
    if(!row||!warehouseKeys.includes(row.id)||warehouseIds.has(row.id)){issue('blocked','invalid-warehouse','Hay bodegas ausentes, desconocidas o repetidas.');continue;}
    warehouseIds.add(row.id);warehouses.push({...copy(row),...(missingSources.has(row.id)?{available:false}:{}),
      ...(initializedSources.has(row.id)?{inventoryStatus:'not-yet-counted',registeredOpeningQuantity:0,physicalCountPending:true,initializationManifestId:initialization.fileId}:{})});
    if(missingSources.has(row.id)&&row.available===true)issue('blocked','unproven-warehouse','La consulta presenta como disponible una fuente que el manifiesto declara ausente.',{warehouseId:row.id});
    if(row.available!==true)issue('blocked','unavailable-warehouse','No se pudo comprobar la fuente de '+(row.label||row.id)+'.',{warehouseId:row.id});
  }
  for(const id of warehouseKeys)if(!warehouseIds.has(id))issue('blocked','missing-warehouse','Falta la bodega '+id+'.',{warehouseId:id});
  const unavailableWarehouses=new Set(warehouseKeys.filter(id=>!warehouses.some(row=>row.id===id&&row.available===true)));
  const rawCriteria=new Map();
  for(const row of central.inventoryCriteria||[]){
    if(!row?.id)continue;
    if(rawCriteria.has(row.id)){
      const conflict=stable(rawCriteria.get(row.id))!==stable(row);
      duplicateCatalog.push({id:row.id,conflict});
      issue(conflict?'blocked':'review','duplicate-source-criterion','El catálogo original repite el identificador '+row.id+'.',{itemId:row.id,conflict});
    }else rawCriteria.set(row.id,copy(row));
  }
  const catalog=[],catalogById=new Map(),aliasOwners=new Map();
  for(const row of overview.catalog||[]){
    if(!row?.id||typeof row.isFixedAsset!=='boolean') {issue('blocked','invalid-catalog-row','Hay un criterio sin identidad o tipo verificable.');continue;}
    if(catalogById.has(row.id)){duplicateCatalog.push({id:row.id,conflict:true});issue('blocked','duplicate-canonical-criterion','La consulta repite el criterio '+row.id+'.');continue;}
    const original=rawCriteria.get(row.id);
    if(!original)issue('blocked','unknown-source-criterion','El criterio '+row.id+' no figura en la copia central.');
    const aliases=[...new Set([row.id,...(Array.isArray(row.aliases)?row.aliases:[])])];
    const candidate={...copy(original||{}),...copy(row),aliases};
    for(const id of aliases){
      if(typeof id!=='string'||!id){issue('blocked','invalid-alias','Hay un alias de catálogo inválido.',{itemId:row.id});continue;}
      if(aliasOwners.has(id)&&aliasOwners.get(id)!==row.id)issue('blocked','ambiguous-alias','El alias '+id+' corresponde a varios criterios.',{alias:id,itemIds:[aliasOwners.get(id),row.id]});
      else aliasOwners.set(id,row.id);
      const old=rawCriteria.get(id);
      if(old){
        const oldUnit=norm(old.unit||old.CI_UNIDAD_MEDIDA||'Unidad'),unit=norm(candidate.unit||'Unidad');
        if(fixed(old)!==candidate.isFixedAsset||flag(old.isYtSpare)!==!!candidate.isYtSpare||oldUnit!==unit||
            flag(old.fractionable)!==!!candidate.fractionable||candidate.isYtSpare&&norm(old.spareEquipment).replace(/\s/g,'')!==norm(candidate.spareEquipment).replace(/\s/g,''))
          issue('blocked','incompatible-alias','El alias '+id+' tiene reglas incompatibles con el criterio '+row.id+'.',{alias:id,itemId:row.id});
      }
    }
    catalog.push(candidate);catalogById.set(candidate.id,candidate);
  }
  for(const row of rawCriteria.values())if(!row.deleted&&row.recordType!=='formOptions'&&row.id!=='SYSTEM-FORM-OPTIONS-V1'&&!aliasOwners.has(row.id))
    issue('blocked','omitted-criterion','El criterio '+row.id+' de la copia central quedó fuera del catálogo común.');
  const assets=[],assetsById=new Map();
  for(const [index,row] of (central.assets||[]).entries()){
    if(!row?.id){issue('blocked','asset-without-id','Un activo no tiene identificador; no se inventó uno.',{index});continue;}
    if(assetsById.has(row.id)){
      const conflict=stable(assetsById.get(row.id))!==stable(row);
      duplicateAssets.push({id:row.id,conflict,index});
      issue(conflict?'blocked':'review','duplicate-asset','El original repite el activo '+row.id+'.',{assetId:row.id,conflict});
      continue;
    }
    const asset=copy(row);assets.push(asset);assetsById.set(asset.id,asset);
  }
  const loans=[],loanIds=new Set(),transfers=[],transferIds=new Set();
  for(const row of overview.loans||[]){
    if(!row?.id||loanIds.has(row.id)||!catalogById.has(row.itemId)||!warehouseIds.has(row.warehouseId)||typeof row.quantity!=='number'||!Number.isFinite(row.quantity)||row.quantity<=0){issue('blocked','invalid-loan','Un préstamo no tiene identidad, origen o cantidad pendiente verificables.');continue;}
    loanIds.add(row.id);loans.push(copy(row));
    if(!row.personId&&!row.personName)issue('review','unidentified-borrower','El préstamo '+row.id+' no identifica al responsable.');
    if(catalogById.get(row.itemId).isFixedAsset&&(!row.assetId||row.quantity!==1)||row.assetId&&!assetsById.has(row.assetId))issue('blocked','invalid-asset-loan','El préstamo '+row.id+' no coincide con una ficha individual.');
  }
  for(const row of overview.transfers||[]){
    if(!row?.id||transferIds.has(row.id)||!catalogById.has(row.itemId)||!warehouseIds.has(row.sourceWarehouseId)||!warehouseIds.has(row.destinationWarehouseId)||row.sourceWarehouseId===row.destinationWarehouseId||typeof row.quantity!=='number'||!Number.isFinite(row.quantity)||row.quantity<=0){issue('blocked','invalid-transfer','Un traslado no tiene identidad, bodegas o cantidad verificables.');continue;}
    transferIds.add(row.id);transfers.push(copy(row));
    if(catalogById.get(row.itemId).isFixedAsset&&(!row.assetId||row.quantity!==1)||row.assetId&&!assetsById.has(row.assetId))issue('blocked','invalid-asset-transfer','El traslado '+row.id+' no coincide con una ficha individual.');
    if(row.status==='in_transit')issue('review','transfer-in-transit','El traslado '+row.id+' está en tránsito; no se acreditó una recepción ficticia.');
    else if(row.status!=='received')issue('blocked','unknown-transfer-state','No se pudo comprobar el estado del traslado '+row.id+'.');
  }
  const balances=[],beforeByKey=new Map(),afterByKey=new Map(),key=(warehouse,item)=>JSON.stringify([warehouse,item]);
  for(const row of overview.balances||[]){
    const item=catalogById.get(row?.itemId),identity=key(row?.warehouseId,row?.itemId);
    if(!item||!warehouseIds.has(row?.warehouseId)){issue('blocked','orphan-balance','Un saldo no corresponde al catálogo común o a una bodega.');continue;}
    if(beforeByKey.has(identity)){issue('blocked','duplicate-balance','Hay dos saldos para el mismo elemento y bodega.',{itemId:row.itemId,warehouseId:row.warehouseId});continue;}
    beforeByKey.set(identity,copy(row));
    if(unavailableWarehouses.has(row.warehouseId)){
      unknownBalances.push({itemId:row.itemId,warehouseId:row.warehouseId,quantity:null});
      if(row.quantity!==null)issue('blocked','unproven-balance','No se crea una apertura para una fuente no disponible.',{itemId:row.itemId,warehouseId:row.warehouseId});
      continue;
    }
    if(typeof row.quantity!=='number'||!Number.isFinite(row.quantity)||row.quantity<0){unknownBalances.push({itemId:row.itemId,warehouseId:row.warehouseId,quantity:row.quantity??null});issue('blocked','unknown-balance','No se puede crear una apertura para un saldo desconocido o inválido.',{itemId:row.itemId,warehouseId:row.warehouseId});continue;}
    if(row.integerOnly===true&&!Number.isSafeInteger(row.quantity))issue('blocked','fractional-integer-balance','El saldo de un elemento de unidades enteras no es un entero seguro.',{itemId:row.itemId,warehouseId:row.warehouseId,quantity:row.quantity});
    if(item.isFixedAsset)continue;
    const opening={id:'opening:'+identity,kind:'opening',itemId:row.itemId,warehouseId:row.warehouseId,quantity:row.quantity,
      integerOnly:row.integerOnly===true,stockRevision:String(row.stockRevision||''),openedAt:overview.sampledAt||'',sourceSnapshot:copy(reference),
      ...(initializedSources.has(row.warehouseId)?{initialization:{manifestFileId:initialization.fileId,registeredOpeningQuantity:0,physicalCountPending:true}}:{})};
    balances.push(opening);afterByKey.set(identity,opening.quantity);
  }
  for(const warehouse of warehouses)for(const item of catalog)if(!beforeByKey.has(key(warehouse.id,item.id)))
    issue('blocked','missing-balance','Falta el saldo de un criterio en una bodega.',{itemId:item.id,warehouseId:warehouse.id});
  const fixedByClass=new Map(),fixedCounts=new Map(),assetAssignments=[];
  for(const row of catalog.filter(row=>row.isFixedAsset)){const label=norm(row.name),list=fixedByClass.get(label)||[];list.push(row.id);fixedByClass.set(label,list);}
  const loanAssets=new Set(loans.map(row=>row.assetId).filter(Boolean)),transitAssets=new Set(transfers.filter(row=>row.status!=='received').map(row=>row.assetId).filter(Boolean));
  const warehouseOf=location=>{
    const label=norm(location);
    if(label==='bodega de superficie')return 'plaza';
    if(['produccion','inventario de produccion','bodega de produccion'].includes(label)||/^bodega de produccion\s*[-–—]?\s*(?:n\.?|nivel)\s*4$/.test(label))return 'production';
    return ({'bodega desmin':'desmin','bodega obras civiles':'obras','bodega selectivos':'selectivos'})[label]||'';
  };
  for(const asset of assets){
    let itemId=aliasOwners.get(asset.criteriaId);
    if(!catalogById.get(itemId)?.isFixedAsset){
      const matches=fixedByClass.get(norm(asset.clase))||[];
      if(matches.length!==1){if(!asset.deleted)issue('blocked','ambiguous-asset-class','El activo '+asset.id+' no tiene un criterio de clase único.',{assetId:asset.id,itemIds:matches});continue;}
      itemId=matches[0];
    }
    const warehouseId=warehouseOf(asset.ubicacion),state=norm(asset.estado),notice=norm(asset.descripcionNovedad),location=norm(asset.ubicacion);
    const operational=!state||/^operativ[oa](?:\/[oa])?$/.test(state)||state==='apto segun inspeccion';
    const unavailable=asset.deleted||loanAssets.has(asset.id)||transitAssets.has(asset.id)||!operational||
      ['no','false','0'].includes(norm(asset.disponibleEntrega))||/extravi|perdida|perdido|dado.*baja|dada.*baja|desechad|retirad/.test(notice+' '+location);
    const available=!!warehouseId&&!unavailable?(unavailableWarehouses.has(warehouseId)?null:true):false;
    assetAssignments.push({assetId:asset.id,itemId,warehouseId:warehouseId||null,available,sourceLocation:asset.ubicacion||''});
    if(available)fixedCounts.set(key(warehouseId,itemId),(fixedCounts.get(key(warehouseId,itemId))||0)+1);
  }
  for(const row of beforeByKey.values())if(catalogById.get(row.itemId)?.isFixedAsset&&!unavailableWarehouses.has(row.warehouseId)&&
      typeof row.quantity==='number'&&Number.isFinite(row.quantity))
    afterByKey.set(key(row.warehouseId,row.itemId),fixedCounts.get(key(row.warehouseId,row.itemId))||0);
  for(const [identity,before] of beforeByKey){
    const after=afterByKey.has(identity)?afterByKey.get(identity):null,comparable=typeof before.quantity==='number'&&Number.isFinite(before.quantity)&&typeof after==='number'&&Number.isFinite(after);
    const difference=comparable?after-before.quantity:null;
    differences.push({itemId:before.itemId,warehouseId:before.warehouseId,before:before.quantity??null,after,difference,comparable,isFixedAsset:catalogById.get(before.itemId)?.isFixedAsset===true});
    if(comparable&&difference!==0)issue('blocked','balance-difference','La transformación no conserva una cantidad disponible.',{itemId:before.itemId,warehouseId:before.warehouseId,before:before.quantity,after,difference});
  }
  for(const message of overview.warnings||[])issue('review',/custodia|pr[eé]stamo.*incorporado/i.test(String(message))?'legacy-custody':'source-warning',String(message));
  const loanDifferences=(overview.loans||[]).map(before=>{
    const after=loans.find(row=>row.id===before?.id),comparable=typeof before?.quantity==='number'&&Number.isFinite(before.quantity)&&!!after;
    return {id:before?.id||'',before:before?.quantity??null,after:after?.quantity??null,difference:comparable?after.quantity-before.quantity:null,
      comparable,responsiblePreserved:!!after&&after.personId===before.personId&&after.personName===before.personName};
  });
  const status=issues.some(row=>row.severity==='blocked')?'blocked':issues.length?'review':'ready';
  const candidate={schema:'unified-inventory-v1',environment:'test',labId:manifest.id||'',sourceSnapshot:reference,
    inventoryPolicy:{fixedAssetQuantities:'derived-from-assets',loanQuantitiesIncludedInAvailable:false,originalHistory:'referenced-without-reconstruction'},
    warehouses,catalog,balances,assets,assetAssignments,loans,transfers,transactions:[],historyReferences,
    configurationRecords:(central.inventoryCriteria||[]).filter(row=>row?.recordType==='formOptions'||row?.id==='SYSTEM-FORM-OPTIONS-V1').map(copy)};
  const report={schema:'unified-inventory-migration-report-v1',environment:'test',status,applied:false,requiresApproval:true,sourceSnapshot:copy(reference),
    checks:{sourceIsolation:!issues.some(row=>['invalid-laboratory','missing-source','invalid-absence-evidence','source-collision','invalid-history-reference','invalid-initialization'].includes(row.code)),
      allSourcesAvailable:missingSources.size===0&&!issues.some(row=>['missing-source','invalid-absence-evidence','unavailable-warehouse','missing-warehouse','invalid-initialization'].includes(row.code)),
      originalSourcesComplete:originallyMissingSources.size===0,initializationsVerified:!issues.some(row=>row.code==='invalid-initialization'),
      comparableBalances:differences.every(row=>row.comparable),balancesPreserved:differences.every(row=>row.comparable&&row.difference===0),
      loansPreserved:loanDifferences.every(row=>row.comparable&&row.difference===0&&row.responsiblePreserved),
      fixedAssetsUnchanged:assets.every(row=>stable(row)===stable((central.assets||[]).find(source=>source.id===row.id))),
      historicalMovementsRebuilt:false},
    counts:{catalog:catalog.length,openingBalances:balances.length,assets:assets.length,loans:loans.length,transfers:transfers.length,initializedWarehouses:initializedSources.size},
    differences,loanDifferences,unknownBalances,duplicateAssets,duplicateCatalog,issues};
  return {candidate,report};
}

if(typeof module!=='undefined'&&module.exports)module.exports={prepararMigracionInventarioPrueba_};
