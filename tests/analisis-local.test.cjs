'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {IDBFactory}=require('fake-indexeddb');
const {webcrypto}=require('node:crypto');
const leer=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const hora=3600000,cuenta={username:'001',password:'clave-de-prueba'},token='ska1.'+'a'.repeat(96);
const desde=Date.parse('2026-12-29T15:00:00Z');
const datos={protocol:'sk-analisis-v1',asOf:new Date(desde).toISOString(),ok:true,stockError:'',historyError:'',consumptionError:'',
 items:[{itemId:'i',itemName:'Casco',epp:true,fixed:false,unit:'UND',group:'',partCode:'',partNumber:'',balances:{central:15},stock:15}],
 deliveries:[],consumptions:[],equipment:[],assets:[],personal:[{id:'p',nombre:'Persona',documento:'001',pin:'secreto-omitido'}],
 movimientosAnalisis:[1,2].map(day=>({warehouse:'central',series:'blendingIncomes',confirmed:true,row:{
  id:'r'+day,createdAt:'2026-12-0'+day+'T16:00:00Z',itemId:'i',quantity:day,itemName:'Casco',password:'secreto-omitido'}}))};
function entorno({duracion=24,compacto=true}={}){
 let ahora=desde,red='activa',proyectado;
 const indexedDB=new IDBFactory(),calls=[];
 const r={ok:true,user:{role:'reader',id:'p',name:'Ejemplo',username:cuenta.username},scope:'analisis',expiresAt:desde+duracion*hora};
 const app={URL,indexedDB,crypto:webcrypto,TextEncoder,TextDecoder,AbortController,Response,atob,
  Date:class extends Date{static now(){return ahora}},
  SK_SYNC_CONFIG:{apiUrl:'https://script.google.com/macros/s/ficticio/exec'},
  navigator:{onLine:true},document:{addEventListener(){}},addEventListener(){},
  localStorage:{removeItem(){}},sessionStorage:{getItem(){return null},removeItem(){}},
  setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),clearTimeout,
  async fetch(url,opts){
   const body=JSON.parse(opts.body);calls.push(body.action);
   if(red==='sin internet')throw Error('sin red');
   let reply;
   if(body.action==='analisisLogin')reply=red==='rechazo'||body.password!==cuenta.password?
    {ok:false,error:'Documento o contraseña incorrectos'}:{...r,token};
   if(body.action==='analisisWhoAmI')reply=r;
   if(body.action==='analisisLogout')reply={ok:true};
   if(body.action==='skAnalisisV1')reply=red==='revocado'?{ok:false,error:'La sesión de Análisis de datos venció o fue cerrada. Vuelve a ingresar.'}:
    {...datos,warehouse:body.warehouse,movimientosAnalisis:compacto?datos.movimientosAnalisis:undefined};
   return Response.json(reply);
  }};
 app.window=app;
 const ctx=vm.createContext(app);
 vm.runInContext(leer('app-entry.js'),ctx);
 const original=ctx.SKEntry.createDeviceAccess;
 ctx.SKEntry.createDeviceAccess=scope=>{
  assert.equal(scope,'sk-analisis');
  const acceso=original(scope);
  return {...acceso,refresh(id,s){proyectado=JSON.stringify(s);return acceso.refresh(id,s)}};
 };
 for(const f of ['datos','sesion'])vm.runInContext(leer('analisis/'+f+'.js'),ctx);
 return {api:ctx.analisis,red:modo=>{red=modo;app.navigator.onLine=modo!=='offline'},avanzar:ms=>ahora+=ms,calls,copia:()=>proyectado};
}
test('Sin resumen descargado no hay acceso. El corte permite filtrar solo las bodegas recibidas sin comunicarse con la central',async()=>{
 const f=entorno(),{api}=f;
 f.red('offline');await assert.rejects(api.acceder(cuenta),/resumen/);
 f.red('activa');await api.acceder(cuenta);await api.salir();
 f.red('offline');await assert.rejects(api.acceder(cuenta),/resumen/);
 f.red('activa');await api.acceder(cuenta);await api.resumen('all');await api.resumen('central');await api.salir();
 assert.doesNotMatch(f.copia(),/ska1\.|clave-de-prueba|secreto-omitido|movimientosAnalisis|password|pin"/);
 const consultas=f.calls.length;
 f.red('offline');
 await assert.rejects(api.acceder({...cuenta,username:'002'}),/resumen/);
 const perfil=await api.acceder(cuenta);
 assert.equal(perfil.local,true);assert.deepEqual([...perfil.disponibles],['all','central']);
 const actual=await api.resumen('all');
 assert.equal(actual.asOf,datos.asOf);
 assert.equal((await api.periodo({warehouse:'all',from:'2026-12-02'})).incomes.length,1);
 assert.equal((await api.detalle({warehouse:'all',itemId:'i',to:'2026-12-01'})).incomes[0].quantity,1);
 assert.equal((await api.resumen('central')).warehouse,'central');
 await assert.rejects(api.resumen('desmin'),/guardado/);
 for(const op of ['comparar','nueva','mover','exportar'])await assert.rejects(api[op]({}),/internet/);
 assert.throws(()=>api.prepararActualizacion(),/internet/);
 await api.salir();await assert.rejects(api.resumen('all'),/sesión/);
 assert.equal(f.calls.length,consultas);
});
test('Wi-Fi sin internet, límite de 24 horas y vencimiento anterior de la central. Un corte sin movimientos conserva el aviso',async()=>{
 for(const duracion of [12,30]){
  const f=entorno({duracion,compacto:false}),{api}=f;
  await api.acceder(cuenta);await api.resumen('all');await api.salir();
  f.red('sin internet');f.avanzar(Math.min(duracion,24)*hora-1);
  const p=await api.acceder(cuenta);
  assert.equal(p.local,true);await api.resumen('all');
  const periodo=await api.periodo({warehouse:'all'});
  assert.equal(periodo.incomes,null);assert.match(periodo.incomeNotice,/no incluye/);
  f.avanzar(1);await assert.rejects(api.resumen('all'),/sesión/);
  await assert.rejects(api.acceder(cuenta),/venció/);
 }
});
test('Una revocación o el rechazo de la clave conocida retira el acceso local. Una errata en línea no lo impide',async()=>{
 const f=entorno(),{api}=f;
 await api.acceder(cuenta);await api.resumen('all');await api.salir();
 await assert.rejects(api.acceder({...cuenta,password:'errata'}),/permiso/);
 f.red('offline');await api.acceder(cuenta);await api.salir();
 f.red('rechazo');await assert.rejects(api.acceder(cuenta),/permiso/);
 f.red('offline');await assert.rejects(api.acceder(cuenta),/resumen/);
 f.red('activa');await api.acceder(cuenta);await api.resumen('all');
 f.red('revocado');await assert.rejects(api.resumen('all'),/sesión/);
 f.red('offline');await assert.rejects(api.acceder(cuenta),/resumen/);
});
test('Cinco errores bloquean la copia hasta volver a validar en línea y descargar el corte',async()=>{
 const f=entorno(),{api}=f;
 await api.acceder(cuenta);await api.resumen('all');await api.salir();
 f.red('offline');
 for(let i=1;i<=5;i++)await assert.rejects(api.acceder({...cuenta,password:'errata'}),i===5?/5 intentos/:/local|intento/);
 await assert.rejects(api.acceder(cuenta),/5 intentos/);
 f.red('activa');await api.acceder(cuenta);await api.resumen('all');await api.salir();
 f.red('offline');assert.equal((await api.acceder(cuenta)).local,true);await api.salir();
});
test('El worker de Análisis contiene solo el inicio y los recursos estáticos de la interfaz',async()=>{
 const events={},scope='https://example.test/SK-Web/analisis/',files=[];
 const self={registration:{scope},skipWaiting(){},addEventListener:(k,fn)=>events[k]=fn};
 const caches={open:async()=>({addAll:async requests=>files.push(...requests.map(r=>r.url)),match:async url=>url})};
 vm.runInNewContext(leer('analisis/sw.js'),{self,caches,Request,Response,URL,fetch:()=>Promise.reject(Error('sin red'))});
 let p;events.install({waitUntil:task=>p=task});await p;
 const urls=new Set([scope+'index.html',...[...leer('analisis/index.html').matchAll(/(?:href|src)="([^"]+)"/g)].map(m=>new URL(m[1],scope).href)]);
 assert.deepEqual(new Set(files),urls);
 const entrar=(url,method='GET',mode='navigate')=>{let result;events.fetch({request:{url,method,mode},respondWith:x=>result=x});return result};
 assert.equal(await entrar(scope+'?pwa=1'),scope+'index.html');
 assert.equal(entrar('https://script.google.com/exec','POST'),undefined);
 assert.equal(entrar(scope+'sesion.json'),undefined);
 assert.equal(entrar(scope+'index.html?appUpdate=1','GET','cors'),undefined);
});
