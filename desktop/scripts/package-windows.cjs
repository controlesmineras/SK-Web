'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {approvedAdminConfig}=require('../main.cjs');
const PACKAGE_PATHS=new Set(['','/package.json','/main.cjs','/preload.cjs','/README.md','/lab-config.json',
  '/lib','/lib/api.cjs','/lib/data.cjs','/lib/history.cjs','/renderer','/renderer/index.html','/renderer/app.js','/renderer/styles.css',
  '/renderer/assets','/renderer/assets/sk-web.ico','/renderer/assets/sk-web.png']);
function shouldPackage(relativePath){return PACKAGE_PATHS.has(String(relativePath).replace(/\\/g,'/'));}

async function packageWindows(){
  const root=path.resolve(__dirname,'..'),manifest=require(path.join(root,'package.json'));
  if(manifest.devDependencies?.electron!=='45.7.0'||manifest.devDependencies?.['@electron/packager']!=='20.3.1')
    throw new Error('Revisa las versiones verificadas: Electron 45.7.0 y @electron/packager 20.3.1.');
  for(const relative of ['main.cjs','preload.cjs','renderer/index.html','renderer/app.js','renderer/styles.css','renderer/assets/sk-web.ico','lib/api.cjs','lib/data.cjs','lib/history.cjs'])
    if(!fs.statSync(path.join(root,relative)).isFile())throw new Error('Falta un archivo necesario: '+relative);
  const labPath=path.join(root,'lab-config.json');
  if(fs.existsSync(labPath)){
    const original=JSON.parse(fs.readFileSync(labPath,'utf8'));
    if(!approvedAdminConfig(original)||Object.keys(original).some(key=>!['environment','labId','adminUrl'].includes(key)))
      throw new Error('lab-config.json solo puede contener environment:test, labId y un adminUrl de pruebas aprobado.');
  }
  const {packager}=await import('@electron/packager');
  const output=await packager({
    dir:root,out:path.join(root,'dist'),name:'SK Escritorio Pruebas',executableName:'SK-Escritorio-Pruebas',
    platform:'win32',arch:'x64',electronVersion:'45.7.0',appVersion:manifest.version,buildVersion:manifest.version,
    overwrite:true,asar:true,prune:true,icon:path.join(root,'renderer/assets/sk-web.ico'),
    ignore:relativePath=>!shouldPackage(relativePath),
    win32metadata:{CompanyName:'SK 3.7',FileDescription:'SK Escritorio · Pruebas',ProductName:'SK Escritorio Pruebas',OriginalFilename:'SK-Escritorio-Pruebas.exe'}
  });
  for(const folder of output){
    fs.copyFileSync(path.join(root,'README.md'),path.join(folder,'LEEME.txt'));
    process.stdout.write('Portable de Windows listo: '+folder+'\n');
  }
  return output;
}

module.exports={packageWindows,shouldPackage};
if(require.main===module)packageWindows().catch(error=>{process.stderr.write('No se pudo empaquetar: '+error.message+'\n');process.exitCode=1;});
