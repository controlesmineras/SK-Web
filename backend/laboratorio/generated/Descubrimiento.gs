// Inspector privado del editor; no selecciona fuentes ni configura el proyecto.
function inspeccionarFuentesLaboratorio() {
  if(typeof SK_LAB_ONLY_==='undefined'||SK_LAB_ONLY_!==true)throw new Error('Usa únicamente el paquete de laboratorio.');
  const props=PropertiesService.getScriptProperties().getProperties(),scriptId=ScriptApp.getScriptId();
  const sourceScriptId=props.SK_LAB_SOURCE_SCRIPT_ID;
  if(!sourceScriptId||sourceScriptId===scriptId)throw new Error('Indica SK_LAB_SOURCE_SCRIPT_ID en un proyecto nuevo distinto del original.');
  if(props.SK_LAB_CONFIG||Object.keys(props).some(key=>key.startsWith('SK_')&&!key.startsWith('SK_LAB_')))
    throw new Error('El inspector solo funciona en un proyecto nuevo sin datos ni credenciales operativas.');
  const sources=[];
  for(const [key,name] of Object.entries(SK_LAB_FILES_)){
    const found=DriveApp.getFilesByName(name),candidates=[];
    while(found.hasNext()){
      const file=found.next();
      if(file.isTrashed()||file.getName()!==name)continue;
      const candidate={fileId:file.getId(),name,modifiedAt:file.getLastUpdated().toISOString(),schema:{readable:false}};
      try{
        const value=JSON.parse(file.getBlob().getDataAsString('UTF-8')),object=value&&typeof value==='object'&&!Array.isArray(value);
        const schema=typeof value?.schema==='number'&&Number.isFinite(value.schema)?value.schema:
          typeof value?.schema==='string'&&/^[a-z0-9._-]{1,64}$/i.test(value.schema)?value.schema:null;
        candidate.schema={readable:true,object:!!object,version:schema,
          hasCatalog:!!object&&Array.isArray(value.inventoryCriteria),hasAssets:!!object&&Array.isArray(value.assets),
          hasWarehouseMovements:!!object&&Array.isArray(value.warehouseMovements),hasOperationalHistory:!!object&&!!value.historyState};
      }catch(error){candidate.schema={readable:false};}
      candidates.push(candidate);
    }
    candidates.sort((a,b)=>a.fileId.localeCompare(b.fileId));
    sources.push({key,expectedName:name,status:candidates.length===0?'missing':candidates.length===1?'found':'ambiguous',candidates});
  }
  const result={ok:true,environment:'test-discovery',scriptId,sourceScriptId,inspectedAt:new Date().toISOString(),selectionRequired:true,sources};
  console.log(JSON.stringify(result));
  return result;
}
