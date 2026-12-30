// La sesión en línea y la copia local cifrada son independientes. El corte no contiene la credencial de la central.
(()=>{
 'use strict';
 const entrada='Inicia sesión de nuevo para consultar.';
 const conexion='No se pudo conectar con SK Web. Comprueba la conexión e inténtalo de nuevo.';
 const denegado='Revisa tu documento o usuario, la contraseña y el permiso de consulta.';
 const anterior=/^(?:Error:\s*)?(?:Acci[oó]n (?:desconocida|no v[aá]lida)|Solicitud no v[aá]lida)\.?$/i;
 const rechazo=/sesi[oó]n|permiso|acceso|autoriz|credencial|token|cuenta desactivada|inicia sesi[oó]n/i;
 const texto=v=>typeof v==='string'?v.trim():'';
 const error=mensaje=>{throw Error(mensaje);};
 const eventos={fin:new Set(),avance:new Set(),reintentar:new Set()};
 const escuchar=(tipo,fn)=>{if(typeof fn==='function')eventos[tipo].add(fn);};
 const avisar=(tipo,...args)=>{for(const fn of eventos[tipo])fn(...args);};
 let actual=null,verificando=null,reloj,revision,actualizando=false;
 const claveActualizacion='skAnalisisUpdateSession';
 const dispositivo=window.SKEntry?.createDeviceAccess?.('sk-analisis');
 const plazo=24*3600000;
 const sinCopia='En este dispositivo no hay un resumen disponible. Ingresa con internet y abre el resumen.';
 const soloEnLinea='Inicia sesión con internet para acceder a esta consulta.';
 const revocado=/revocad|desactivad|inhabilitad|sin permiso|no (?:tiene|cuenta con) (?:acceso|permiso)|no autorizad|inactiv[oa]|sesi[oó]n.*(?:cerrada|no v[aá]lida)/i;
 async function retirar(s){
  if(!dispositivo||!s?.alias)return;
  s.copia=null;
  try{await dispositivo.remove(s.alias);}catch{}
 }
 async function prepararCopia(s,password){
  if(!dispositivo)return;
  try{
   const desde=Date.now();
   // Identificador aleatorio exclusivo del dispositivo, sin relación con la credencial en línea.
   const copia={version:1,token:crypto.randomUUID(),nombre:s.nombre,desde,vence:Math.min(desde+plazo,s.vence),cortes:{}};
   await dispositivo.remember(s.alias,password,copia,()=>s===verificando);
   if(s===verificando)s.copia=copia;
  }catch{s.sinEspacio=true;}
 }
 async function guardarCorte(s,bodega,datos){
  vigente(s);
  if(!s.copia||s.local||s.copia.vence<=Date.now())return;
  try{
   // Los componentes de la pantalla pueden modificar el objeto durante el filtrado.
   const corte=JSON.parse(JSON.stringify(datos));
   const copia={...s.copia,cortes:{...s.copia.cortes,[bodega]:corte}};
   const guardado=await dispositivo.refresh(copia.token,copia);
   if(guardado===false)throw Error(sinCopia);
   if(actual===s&&s.copia){s.copia=copia;s.sinEspacio=false;}
  }catch{s.sinEspacio=true;}
 }
 async function abrirCopia(s,password){
  if(!dispositivo)error(sinCopia);
  const copia=await dispositivo.verify(s.alias,password);
  if(s!==verificando)error(entrada);
  if(!copia||copia.version!==1||!copia.cortes||!Object.keys(copia.cortes).length)error(sinCopia);
  const ahora=Date.now();
  if(!Number.isFinite(copia.desde)||!Number.isFinite(copia.vence)||copia.desde>ahora||
     copia.vence>copia.desde+plazo||ahora>=copia.vence)error('El permiso sin conexión venció. Vuelve a ingresar con internet.');
  const consultas=crearConsultasSK({copias:copia.cortes,vigente:()=>vigente(s)});
  const opciones=consultas.opciones();
  const disponibles=Object.keys(opciones.bodegas).filter(id=>{
   const r=copia.cortes[id]?.resumen;
   return r?.protocol==='sk-analisis-v1'&&r.warehouse===id&&Number.isFinite(Date.parse(r.asOf));
  });
  if(!disponibles.length)error(sinCopia);
  s.local=true;s.desde=copia.desde;s.vence=copia.vence;s.consultas=consultas;
  actual=s;verificando=null;programar(s);vigente(s);
  return {nombre:copia.nombre,rol:'Solo consulta',local:true,disponibles,vence:s.vence,...opciones};
 }
 function falloDeRed(){throw Object.assign(Error(conexion),{sinRed:true});}
 function direccion(){
  let url;
  try{url=new URL(window.SK_SYNC_CONFIG?.apiUrl);}catch{}
  if(!url||url.origin!=='https://script.google.com'||url.username||url.password)error('El servicio central de SK Web no está configurado.');
  return url.href;
 }
 async function enviar(s,datos,{cierre=false,reintentar=false}={}){
  const url=direccion();
  for(let intento=0;;intento++){
   if(!cierre&&actual!==s&&verificando!==s)error(entrada);
   const control=new AbortController();
   if(!cierre)s.pendientes.add(control);
   const limite=setTimeout(()=>control.abort(),cierre?8000:s===verificando?12000:60000);
   let respuesta,contenido;
   try{
    respuesta=await fetch(url,{method:'POST',mode:'cors',redirect:'follow',cache:'no-store',
     credentials:'omit',referrerPolicy:'no-referrer',headers:{'Content-Type':'text/plain;charset=utf-8'},
     body:JSON.stringify(datos),signal:control.signal,keepalive:cierre});
    if(respuesta.ok)contenido=await respuesta.text();
   }catch{respuesta=null;}
   finally{clearTimeout(limite);s.pendientes.delete(control);}
   if(!cierre&&actual!==s&&verificando!==s)error(entrada);
   if(respuesta?.ok){
    let valor;
    try{valor=JSON.parse(contenido);}catch{}
    if(!valor||typeof valor.ok!=='boolean')error('SK Web devolvió una respuesta incompleta. Vuelve a intentarlo.');
    if(reintentar&&s.token&&contenido.includes(s.token))error('No se pudo verificar la respuesta de la central.');
    return valor;
   }
   if([401,403].includes(respuesta?.status)){
    if(respuesta.status===403&&s.token)await retirar(s);
    if(s===actual)void cerrar(true);
    error(entrada);
   }
   if(reintentar&&intento===0&&(!respuesta||[502,503,504].includes(respuesta.status))){
    avisar('reintentar');
    await new Promise(resolve=>setTimeout(resolve,1000));
    continue;
   }
   if(!respuesta||[502,503,504].includes(respuesta.status))falloDeRed();
   error(respuesta?.status===413?'Reduce el rango de la consulta.':conexion);
  }
 }
 function revocar(s){
  if(!s?.token)return Promise.resolve();
  const datos=s.scope==='analisis'?{action:'analisisLogout',token:s.token}:{action:'sessionLogout',scope:'admin',token:s.token};
  s.token='';
  return enviar(s,datos,{cierre:true}).then(()=>{},()=>{});
 }
 function cerrar(anunciar=false){
  const s=actual||verificando;
  actual=null;verificando=null;
  clearTimeout(reloj);clearTimeout(revision);
  if(!s)return Promise.resolve();
  for(const control of s.pendientes)control.abort();
  s.consultas=null;s.copia=null;
  dispositivo?.forget();
  const cierre=revocar(s);
  if(anunciar)avisar('fin');
  return cierre;
 }
 function vigente(s){
  if(!s||s!==actual)error(entrada);
  if(s.vence<=Date.now()||s.local&&Date.now()<s.desde){void cerrar(true);error(entrada);}
 }
 function programar(s){
  if(s!==actual)return;
  const ms=s.vence-Date.now();
  if(ms<=0){void cerrar(true);return;}
  reloj=setTimeout(()=>programar(s),Math.min(ms,2147483647));
 }
 function identidad(s,r){
  const u=r?.user;
  if(!r?.ok||!u||!texto(u.username))return false;
  if(s.scope==='analisis')return r.scope==='analisis'&&u.role==='reader'&&!!texto(u.id);
  return ['admin','owner'].includes(u.role);
 }
 async function validar(s){
  const action=s.scope==='analisis'?'analisisWhoAmI':'adminWhoAmI';
  const r=await enviar(s,{action,token:s.token});
  if(!identidad(s,r)||r.user.username!==s.username||r.user.role!==s.rol||
     s.scope==='analisis'&&r.user.id!==s.id||s.vence<=Date.now()){
   if(revocado.test(texto(r.error))||r.ok)await retirar(s);
   if(s===actual)void cerrar(true);
   error(entrada);
  }
 }
 function prepararActualizacion(){
  vigente(actual);
  if(actual.local)error('Ingresa con internet antes de actualizar la app.');
  sessionStorage.setItem(claveActualizacion,JSON.stringify({token:actual.token,scope:actual.scope,alias:actual.alias}));
  actualizando=true;
 }
 function cancelarActualizacion(){
  sessionStorage.removeItem(claveActualizacion);
  actualizando=false;
 }
 function hayActualizacionPendiente(){return sessionStorage.getItem(claveActualizacion)!==null;}
 function vencimientoAdmin(token){
  try{
   const parte=token.split('.')[0],texto=atob(parte.replace(/-/g,'+').replace(/_/g,'/'));
   const campos=texto.split('|'),vence=Number(campos[2]);
   return campos.length===3&&Number.isFinite(vence)?vence:0;
  }catch{return 0;}
 }
 async function reanudarActualizacion(){
  const guardado=sessionStorage.getItem(claveActualizacion);
  sessionStorage.removeItem(claveActualizacion);
  actualizando=false;
  if(!guardado)return null;
  let credencial;
  try{credencial=JSON.parse(guardado)}catch{error('No se pudo conservar la sesión. Inicia sesión de nuevo.');}
  const {token,scope}=credencial||{};
  if(typeof token!=='string'||token.length>16384||!['analisis','admin'].includes(scope)||
     (scope==='analisis')!==token.startsWith('ska1.'))error('No se pudo conservar la sesión. Inicia sesión de nuevo.');
  const s=verificando={scope,token,alias:texto(credencial.alias),pendientes:new Set()};
  try{
   const r=await enviar(s,{action:scope==='analisis'?'analisisWhoAmI':'adminWhoAmI',token});
   s.vence=scope==='analisis'?Number(r.expiresAt):vencimientoAdmin(token);
   if(revocado.test(texto(r.error)))await retirar(s);
   if(!identidad(s,r)||!Number.isFinite(s.vence)||s.vence<=Date.now())error(entrada);
   s.username=r.user.username;s.rol=r.user.role;s.id=r.user.id;
   await validar(s);
   if(s!==verificando)error(entrada);
   s.consultas=crearConsultasSK({
    token,lectura:(action,campos)=>lectura(s,action,campos),vigente:()=>vigente(s),
    validar:()=>validar(s),avance:(n,total)=>avisar('avance',n,total)
   });
   actual=s;verificando=null;programar(s);programarRevision(s);
   return {nombre:texto(r.user.name)||s.username,rol:'Solo consulta',...s.consultas.opciones()};
  }finally{
   if(s===verificando)verificando=null;
   if(s!==actual)void revocar(s);
  }
 }
 // El resumen ya descargado puede seguir en pantalla aunque no haya más consultas.
 function programarRevision(s){
  if(s!==actual||document.hidden)return;
  clearTimeout(revision);
  revision=setTimeout(()=>revisar(s),5*60*1000);
 }
 async function revisar(s){
  if(!s||s!==actual||s.revisando||document.hidden)return;
  s.revisando=true;
  try{
   vigente(s);
   if(!s.local)await validar(s);
  }catch{
   // Una revocación cierra la sesión en validar. Un error de red admite reintento.
  }finally{
   s.revisando=false;
   if(!s.local)programarRevision(s);
  }
 }
 async function lectura(s,action,campos){
  vigente(s);
  if(!['skAnalisisV1','historyQueryV1'].includes(action))error('Consulta no disponible.');
  const datos={...campos,action,token:s.token,sessionScope:s.scope};
  // El resumen anterior autentica al administrador sin admitir campos opcionales nuevos.
  if(s.scope==='admin'&&action==='skAnalisisV1'){delete datos.personal;delete datos.sessionScope;}
  const r=await enviar(s,datos,{reintentar:true});
  vigente(s);
  if(!r.ok&&(rechazo.test(texto(r.error))||revocado.test(texto(r.error)))){
   if(revocado.test(texto(r.error)))await retirar(s);
   if(s===actual)void cerrar(true);
   error(entrada);
  }
  return r;
 }
 async function acceder(datos){
  if(actual||verificando)error('Ya hay una sesión abierta o en verificación.');
  const username=texto(datos?.username);
  let password=datos?.password;
  if(!username||username.length>100||typeof password!=='string'||!password||password.length>1024)error('Escribe tu documento o usuario y tu contraseña.');
  const s=verificando={scope:'analisis',alias:username,pendientes:new Set()};
  try{
   if(window.navigator?.onLine===false)return await abrirCopia(s,password);
   let r=await enviar(s,{action:'analisisLogin',document:username,password});
   // Solo una central anterior que no reconoce la acción permite la compatibilidad de administrador.
   if(!r.ok&&anterior.test(texto(r.error))){
    s.scope='admin';
    r=await enviar(s,{action:'adminLogin',username,password});
   }
   if(!r.ok){
    if(revocado.test(texto(r.error)))await retirar(s);
    else await dispositivo?.denied?.(username,password,Error(texto(r.error)));
    error(denegado);
   }
   const token=texto(r.token);
   if(!token||token.length>16384||(s.scope==='analisis')!==token.startsWith('ska1.'))error(denegado);
   s.token=token;
   s.vence=typeof r.expiresAt==='number'?r.expiresAt:Date.parse(r.expiresAt);
   if(!identidad(s,r)||!Number.isFinite(s.vence)||s.vence<=Date.now())error(denegado);
   s.username=r.user.username;s.rol=r.user.role;s.id=r.user.id;
   await validar(s);
   if(s!==verificando)error(entrada);
   s.nombre=texto(r.user.name)||s.username;
   await prepararCopia(s,password);
   password='';
   if(s!==verificando)error(entrada);
   s.consultas=crearConsultasSK({
    token,lectura:(action,campos)=>lectura(s,action,campos),vigente:()=>vigente(s),
    guardar:s.copia?(id,datos)=>guardarCorte(s,id,datos):null,
    validar:()=>validar(s),avance:(n,total)=>avisar('avance',n,total)
   });
   actual=s;verificando=null;programar(s);vigente(s);programarRevision(s);
   return {nombre:s.nombre,rol:'Solo consulta',...s.consultas.opciones()};
  }catch(e){
   // La central que responde con un rechazo tiene prioridad sobre cualquier copia.
   if(!e.sinRed||s!==verificando||!password)throw e;
   if(s.token)void revocar(s);
   return await abrirCopia(s,password);
  }finally{
   password='';
   if(s===verificando){verificando=null;dispositivo?.forget();}
   if(s!==actual)void revocar(s);
  }
 }
 async function usar(nombre,dato){
  const s=actual;
  vigente(s);
  if(s.local&&!['resumen','periodo','detalle'].includes(nombre))error(soloEnLinea);
  const resultado=await s.consultas[nombre](dato);
  vigente(s);
  return resultado;
 }
 window.analisis=Object.freeze({
  comparar:q=>usar('comparar',q),sinCopia:()=>Boolean(actual?.sinEspacio),
  acceder,reanudarActualizacion,prepararActualizacion,cancelarActualizacion,hayActualizacionPendiente,
  resumen:warehouse=>usar('resumen',warehouse),periodo:q=>usar('periodo',q),
  detalle:q=>usar('detalle',q),nueva:q=>usar('nueva',q),mover:paso=>usar('mover',paso),
  exportar:()=>usar('exportar'),salir:()=>cerrar(),
  alTerminar:fn=>escuchar('fin',fn),alExportar:fn=>escuchar('avance',fn),alReintentar:fn=>escuchar('reintentar',fn)
 });
 window.addEventListener('pagehide',()=>{if(!actualizando)void cerrar(true);});
 window.addEventListener('pageshow',()=>{if(actual&&actual.vence<=Date.now())void cerrar(true);});
 document.addEventListener('visibilitychange',()=>{
  clearTimeout(revision);
  if(!document.hidden)void revisar(actual);
 });
})();
