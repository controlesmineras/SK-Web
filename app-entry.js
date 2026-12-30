(()=>{
 'use strict';
 const hour=3600000, offlineLimit=24*hour;
 const loginMessage='Sesión vencida. Conéctate a internet e inicia sesión con tu usuario y contraseña para registrar. Tus pendientes siguen guardados.';
 try{
  for(const key of Object.keys(localStorage)){
   if(key.startsWith('sk:entrada:v1:')||key.startsWith('sk:offline-session:v1:'))localStorage.removeItem(key);
  }
 }catch{}

 // La base de acceso es independiente de los movimientos y borradores.
 // No guarda la contraseña, un verificador legible ni un token reutilizable.
 const receipts=new Map();
 function receipt(token){
  if(!receipts.has(token))receipts.set(token,crypto.randomUUID());
  return receipts.get(token);
 }
 const lockedMessage='Agotaste los 5 intentos. Conéctate a internet e inicia sesión correctamente para volver a ingresar sin conexión.';
 const unavailable='Acceso local no disponible. Inicia sesión con internet en este dispositivo.';
 const wrong=attempt=>attempt>=5?lockedMessage:attempt<3?
  'Acceso local no disponible. Verifica tu usuario y contraseña.':
  'Te '+(attempt===3?'quedan 2 intentos':'queda 1 intento')+'. Si agotas los 5 intentos, tendrás que iniciar sesión con internet.';
 function createDeviceAccess(namespace){
  const normalize=value=>String(value||'').trim().toLowerCase();
  const bytes=value=>new TextEncoder().encode(value);
  const rand=size=>crypto.getRandomValues(new Uint8Array(size));
  const hex=data=>Array.from(new Uint8Array(data),b=>b.toString(16).padStart(2,'0')).join('');
  const id=async user=>namespace+':'+hex(await crypto.subtle.digest('SHA-256',bytes(namespace+'|'+normalize(user))));
  let active=null,opening=null;
  // Solo se retiran credenciales de formatos anteriores. Las colas tienen otras claves.
  try{
   localStorage.removeItem(namespace+':device-access:v1');
   if(namespace==='sk-labor'){
    for(const name of Object.keys(localStorage))if(name.startsWith('sk-frentes:acceso:labor:'))localStorage.removeItem(name);
   }
  }catch{}
  function open(){
   if(!opening)opening=new Promise((resolve,reject)=>{
    const r=indexedDB.open('sk-credentials-v2',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('access');
    r.onerror=()=>reject(r.error);
    r.onblocked=()=>reject(new Error(unavailable));
    r.onsuccess=()=>{
     const db=r.result;
     db.onversionchange=()=>{db.close();opening=null};
     db.onclose=()=>{opening=null};
     resolve(db);
    };
   }).catch(error=>{opening=null;throw error});
   return opening;
  }
  // La comparación y la escritura son atómicas, incluso con varias pestañas.
  async function change(key,edit){
   const db=await open();
   return new Promise((resolve,reject)=>{
    const tx=db.transaction('access',edit?'readwrite':'readonly',{durability:'strict'});
    const store=tx.objectStore('access'),read=store.get(key);
    let result;
    read.onsuccess=()=>{
     const row=read.result;
     result=edit?edit(row):row;
     if(edit&&result!==undefined){
      if(result===null)store.delete(key);else store.put(result,key);
     }
    };
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(tx.error||new Error(unavailable));
   });
  }
  const exclusive=(key,fn)=>typeof navigator!=='undefined'&&navigator.locks?.request?
   navigator.locks.request('sk-credentials-v2:'+key,fn):fn();
  async function derive(password,salt){
   const base=await crypto.subtle.importKey('raw',bytes(password),'PBKDF2',false,['deriveKey']);
   return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},base,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  function params(key,iv,layer){
   return {name:'AES-GCM',iv,additionalData:bytes('sk-v2|'+key+'|'+layer)};
  }
  async function seal(ctx,session){
   const iv=rand(12),outer=rand(12);
   const data=bytes(JSON.stringify({session,receipt:receipt(session.token)}));
   const inner=await crypto.subtle.encrypt(params(ctx.id,iv,'user'),ctx.key,data);
   const encrypted=await crypto.subtle.encrypt(params(ctx.id,outer,'device'),ctx.device,inner);
   return {iv,outer,encrypted};
  }
  async function remember(username,password,session,stillCurrent=()=>true){
   if(!normalize(username)||!password||!session?.token)throw new Error(unavailable);
   const key=await id(username);
   return exclusive(key,async()=>{
    const salt=rand(16),version=crypto.randomUUID();
    const device=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const ctx={id:key,key:await derive(password,salt),device,session,version};
    const box=await seal(ctx,session);
    if(!stillCurrent())return;
    await change(key,()=>stillCurrent()?{salt,version,device,box,failed:0}:undefined);
    if(stillCurrent())active=ctx;
   });
  }
  async function checkCredential(username,password,rejected=false){
   if(!normalize(username)||!password)return null;
   const key=await id(username);
   return exclusive(key,async()=>{
    const row=await change(key);
    if(!row)return null;
    if(row.failed>=5)throw new Error(lockedMessage);
    if(!row.box||!Number.isInteger(row.failed)||row.failed<0)throw new Error(unavailable);
    const {version,device,box}=row;
    let inner;
    try{inner=await crypto.subtle.decrypt(params(key,box.outer,'device'),device,box.encrypted)}
    catch{throw new Error(unavailable)}
    const userKey=await derive(password,row.salt);
    let clear;
    try{clear=await crypto.subtle.decrypt(params(key,box.iv,'user'),userKey,inner)}
    catch(error){
     if(error.name!=='OperationError')throw new Error(unavailable);
     if(rejected)return null;
     const updated=await change(key,current=>{
      if(current?.version!==version)return;
      const failed=Math.min(5,current.failed+1);
      // Al bloquear se desecha solo la autorización offline. Un nuevo ingreso central la crea.
      return failed>=5?{version,failed}:{...current,failed};
     });
     if(updated?.failed===5&&active?.id===key)active=null;
     throw new Error(updated?wrong(updated.failed):unavailable);
    }
    const {session,receipt:tag}=JSON.parse(new TextDecoder().decode(clear));
    if(!session?.token||!tag)throw new Error(unavailable);
    if(rejected){
     receipts.set(session.token,tag);
     await change(key,current=>current?.version===version?null:undefined);
     return session;
    }
    const confirmed=await change(key,current=>current?.version===version&&current.failed<5?
     {...current,failed:0}:undefined);
    if(!confirmed)throw new Error(unavailable);
    receipts.set(session.token,tag);
    active={id:key,key:userKey,device,session,version};
    return session;
   });
  }
  async function refresh(token,session){
   const ctx=active;
   if(!ctx||ctx.session.token!==token||session.token!==token)return false;
   return exclusive(ctx.id,async()=>{
    const box=await seal(ctx,session);
    const result=await change(ctx.id,current=>active===ctx&&current?.version===ctx.version&&current.failed<5?
     {...current,box}:undefined);
    if(result&&active===ctx)ctx.session=session;
    return Boolean(result&&active===ctx);
   });
  }
  function forget(){active=null;receipts.clear()}
  async function remove(username){
   const key=await id(username);
   if(active?.id===key)active=null;
   await change(key,()=>null);
  }
  async function revokeToken(token){
   const ctx=active;
   if(!ctx||ctx.session.token!==token)return;
   active=null;
   await change(ctx.id,current=>current?.version===ctx.version?null:undefined);
  }
  async function denied(username,password,error,policy){
   if(/desactiv|no (?:está habilitad|habilitad|tiene acceso)|no autorizado|colaborador no disponible/i.test(error.message)){
    await remove(username);return;
   }
   if(!/contraseña|credenciales|incorrect/i.test(error.message))return;
   // Si se rechazó la propia clave guardada, esa autorización ya no sirve.
   // Un error al escribir otra clave no elimina la copia de la correcta.
   const saved=await checkCredential(username,password,true).catch(()=>null);
   if(saved)policy?.reject?.(saved.token,true);
  }
  const verify=(username,password)=>checkCredential(username,password);
  return {remember,verify,refresh,forget,remove,revokeToken,denied,
   byToken:token=>active?.session?.token===token?active.session:null};
 }

 function tokenExpiry(token,scope){
  try{
   const bits=token.split('.'),principal=bits.length===3&&bits[0]==='sk2';
   if((!principal&&bits.length!==2)||!bits.at(-1))return 0;
   const payload=atob(bits[principal?1:0].replace(/-/g,'+').replace(/_/g,'/'));
   if(principal){
    const claims=JSON.parse(payload);
    return claims.type==='session'&&claims.kind==='principal'&&claims.scope===scope?Number(claims.expiresAt):0;
   }
   if(scope==='labor'||scope==='production'||scope==='desmin'||scope==='obras'||scope==='selectivos'){
    const parts=JSON.parse(payload);
    return parts.length===4&&parts[0]===scope?Number(parts[3]):0;
   }
   const parts=payload.split('|');
   const roles=scope==='admin'?['owner','admin','assistant']:['plaza_operator','plaza_assistant','plaza_supervisor','plaza_admin'];
   return parts.length===3&&roles.includes(parts[1])?Number(parts[2]):0;
  }catch{return 0;}
 }

 function sessionPolicy(scope,current,onExpired){
  const prefix='sk:offline-session:v2:'+scope+':',notice=prefix+'notice';
  const key=token=>prefix+receipt(token);
  let timer,scheduled=0;
  // Una señal sólo informa presencia. Nunca renueva la sesión, marca como
  // sincronizado ni toca la cola de inventarios. Salir puede recargar la página.
  let announced='',lastSignal=0;
  async function signal(token,closing=false){
   const url=window.SK_SYNC_CONFIG?.apiUrl;
   if(!url||!token||end(token)<=Date.now()||navigator.onLine===false||(!closing&&document.hidden))return;
   if(!closing&&announced===token&&Date.now()-lastSignal<110000)return;
   announced=token;lastSignal=Date.now();
   try{
    await fetch(url,{method:'POST',cache:'no-store',credentials:'omit',keepalive:closing,
     headers:{'Content-Type':'text/plain;charset=utf-8'},
     body:JSON.stringify({action:closing?'sessionLogout':'sessionPulse',scope,token})});
   }catch{} // Sin red, el panel conserva la última señal recibida.
  }
  function signedOut(){
   const token=current();
   if(token&&allows(token))void signal(token,true);
   announced='';lastSignal=0;
  }
  if(typeof window.setInterval==='function'){
   window.setInterval(()=>{if(!document.hidden&&current())check()},120000);
  }
  function end(token){return tokenExpiry(token,scope);}
  function deadline(token){
   if(!token)return 0;
   const until=end(token),now=Date.now();
   if(!Number.isFinite(until)||until<=0)return 0;
   const raw=localStorage.getItem(key(token));
   const last=Number(raw);
   // Solo signedIn y synced escriben una confirmación positiva para esta firma.
   const confirmedAdmin=scope==='admin'&&raw!==null&&last>0&&last<until;
   const localEnd=confirmedAdmin?last+offlineLimit:Math.min(until,last+offlineLimit);
   if(!(last>0)||last>=until||last>now||now>=localEnd){
    if(raw!=='0')localStorage.setItem(key(token),'0');
    return 0;
   }
   return localEnd;
  }
  function allows(token){return Boolean(deadline(token));}
  function onlineSessionValid(token){return allows(token)&&end(token)>Date.now();}
  function check(){
   const token=current();
   const next=deadline(token);
   if(next!==scheduled){
    clearTimeout(timer);scheduled=next;
    if(next)timer=setTimeout(()=>{scheduled=0;check();},Math.max(1,next-Date.now()));
   }
   if(token&&!next){
    sessionStorage.setItem(notice,'1');
    onExpired(loginMessage);
   }
   if(next)void signal(token);
   return Boolean(next);
  }
  function requireActive(token){
   if(!token||token!==current()||!check())throw new Error(loginMessage);
  }
  function signedIn(token){
   const until=end(token);
   if(!Number.isFinite(until)||until<=Date.now()||(scope==='admin'&&localStorage.getItem(key(token))==='0'))throw new Error(loginMessage);
   localStorage.setItem(key(token),String(Date.now()));
   sessionStorage.removeItem(notice);
   announced=token;lastSignal=Date.now();
   // Retirar comprobantes antiguos al recibir credenciales nuevas.
   for(const entry of Object.keys(localStorage)){
    if(entry.startsWith(prefix)&&entry!==key(token)){
     const stamp=Number(localStorage.getItem(entry));
     if(stamp>0&&Date.now()-stamp>7*24*hour)localStorage.removeItem(entry);
    }
   }
  }
  function synced(token){
   if(token&&token===current()&&check()&&end(token)>Date.now()){
    localStorage.setItem(key(token),String(Date.now()));check();
   }
  }
  function reject(token,savedLogin=false){
   if(!token)return;
   const active=token===current();
   if(!active&&!(savedLogin&&end(token)>0))return;
   localStorage.setItem(key(token),'0');
   if(active)check();
  }
  function guardEvent(event){
   if(current()&&!check()){
    event.preventDefault();event.stopImmediatePropagation();
    if(scope==='admin'||scope==='plaza')window.alert('Debes renovar tu sesión para continuar. Inicia sesión nuevamente.');
   }
  }
  for(const name of ['focus','pageshow','online','storage'])window.addEventListener(name,check);
  document.addEventListener('visibilitychange',check);
  for(const name of ['submit','click'])window.addEventListener(name,guardEvent,true);
  return {allows,onlineSessionValid,check,signedIn,signedOut,synced,reject,requireActive,loginMessage,notice:()=>sessionStorage.getItem(notice)?loginMessage:''};
 }
 const rejected=message=>/sesi[oó]n.*(?:venci[oó]|vencida|no v[aá]lida|revocada)|inicia sesi[oó]n|(?:cuenta|equipo).*no tiene acceso/i.test(String(message||''));
 // Activar una versión con la sesión abierta requiere confirmar primero la cola del módulo.
 async function activateUpdate(registration){
  const worker=registration?.waiting||registration?.installing;
  if(!worker)return true;
  if(!await waitForWorker(worker,['installed','activating','activated']))return false;
  if(worker.state==='activated')return true;
  if(!await window.SKPrepareUpdate?.())return false;
  if(worker.state==='installed'){
   const approved=await new Promise(resolve=>{
    const channel=new MessageChannel();
    const finish=value=>{clearTimeout(timer);channel.port1.close();resolve(value)};
    const timer=setTimeout(()=>finish(worker.state==='activated'),4000);
    channel.port1.onmessage=event=>finish(event.data===true);
    try{worker.postMessage({type:'SK_APPLY_SYNCED_UPDATE'},[channel.port2])}
    catch{finish(false)}
   });
   if(!approved)return false;
  }
  return waitForWorker(worker,['activated']);
 }
 function waitForWorker(worker,states){
  return new Promise(resolve=>{
   const finish=value=>{clearTimeout(timer);worker.removeEventListener('statechange',inspect);resolve(value)};
   const inspect=()=>{if(states.includes(worker.state))finish(true);else if(worker.state==='redundant')finish(false)};
   const timer=setTimeout(()=>finish(false),45000);
   worker.addEventListener('statechange',inspect);inspect();
  });
 }
 window.SKEntry={createDeviceAccess,sessionPolicy,rejected,activateUpdate};
 if(typeof navigator!=='undefined'&&navigator.serviceWorker?.ready){
  navigator.serviceWorker.ready.then(registration=>{
   if(registration.scope!==new URL('./',location.href).href)return;
   let applying=false;
   const consider=async()=>{
    if(applying||!navigator.serviceWorker.controller||!registration.waiting||!window.SKPrepareUpdate)return;
    applying=true;
    try{await activateUpdate(registration)}catch(error){console.warn('Actualización aplazada:',error.message)}
    finally{applying=false}
   };
   const observe=()=>registration.installing?.addEventListener('statechange',consider);
   registration.addEventListener('updatefound',observe);
   for(const event of ['online','focus','skweb-synced','skplaza-synced'])window.addEventListener(event,consider);
   observe();void consider();
  }).catch(()=>{});
 }
})();
