const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {archivosCentrales}=require('../archivo-inventario/empaquetar-central.cjs');

function archivosLaboratorio(){
  const source=archivosCentrales(),files=new Map();
  for(const [name,body] of source){
    if(name==='Instrucciones.txt')continue;
    let result=body;
    if(name.endsWith('.gs')){
      result=result.replace(/\bDriveApp\b/g,'skLabDrive_()');
      if(/\bDriveApp\b/.test(result))throw new Error('Quedó un acceso directo a Drive en '+name);
      if(name==='Code.gs'){
        if(!result.includes('function json_(x){'))throw new Error('Revisa el formato de json_ antes de empaquetar.');
        result=result.replace('function json_(x){','function json_(x){x=skLabResponse_(x);');
        result=result.replace('function doPost(e){try{','function doPost(e){try{skLabConfig_();');
      }
      new vm.Script(result,{filename:name});
    }
    files.set(name,result);
  }
  for(const name of ['Laboratorio.gs','MigracionLaboratorio.gs','Descubrimiento.gs']){
    const body=fs.readFileSync(path.join(__dirname,name),'utf8');
    new vm.Script(body,{filename:name});files.set(name,body);
  }
  const migration=fs.readFileSync(path.join(__dirname,'migracion.cjs'),'utf8');
  new vm.Script(migration,{filename:'Migracion.gs'});files.set('Migracion.gs',migration);
  const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
  const codeFiles=[...files].sort(([a],[b])=>a.localeCompare(b));
  const root=path.resolve(__dirname,'../..');
  const sourceCommit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
  const changes=execFileSync('git',['status','--porcelain=v1','--untracked-files=all','--','backend/apps-script','backend/archivo-inventario','backend/laboratorio',':(exclude)backend/laboratorio/generated'],{cwd:root,encoding:'utf8'}).trim();
  const build={schema:'laboratory-code-build-v1',sourceCommit,sourceDirty:!!changes,
    sourceSha256:digest(codeFiles.map(([name,body])=>name+'\0'+body).join('\0')),
    files:codeFiles.map(([name,body])=>({name,sha256:digest(body)}))};
  files.set('PaqueteLaboratorio.gs','// Procedencia del código; no contiene identificadores privados.\nconst SK_LAB_BUILD_ = Object.freeze('+JSON.stringify(build,null,2)+');\n');
  files.set('Instrucciones.txt',fs.readFileSync(path.join(__dirname,'README.md'),'utf8'));
  return files;
}
function empaquetarLaboratorio(){
  const files=archivosLaboratorio(),directory=path.join(__dirname,'generated');
  fs.mkdirSync(directory,{recursive:true});
  for(const [name,body] of files)fs.writeFileSync(path.join(directory,name),body);
  execFileSync('python3',['-c',`import pathlib,sys,zipfile
root=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(root/'SK-Web-Laboratorio-Apps-Script.zip','w') as archive:
 for name in sys.argv[2:]:
  item=zipfile.ZipInfo(name);item.compress_type=zipfile.ZIP_DEFLATED
  archive.writestr(item,(root/name).read_bytes())
`,directory,...files.keys()]);
  return directory;
}
module.exports={archivosLaboratorio,empaquetarLaboratorio};
if(require.main===module)console.log(empaquetarLaboratorio());
