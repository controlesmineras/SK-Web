'use strict';
// Únicamente recursos de presentación. Las consultas y las credenciales nunca pasan por Cache Storage.
const prefix='sk-analisis-interfaz-';
const cacheName=prefix+'20261230-24h';
const base=self.registration.scope;
const index=new URL('index.html',base).href;
const files=[
 "index.html",
 "manifest.webmanifest?v=20261222-session-tools",
 "icono-analisis.svg",
 "icono-analisis-180.png",
 "styles.css?v=20261230-24h",
 "maquinas.css?v=d4155a7679",
 "consulta.css?v=8973dfdab6",
 "metricas.css?v=faf121d1f7",
 "movil.css?v=20261222-session-tools",
 "../huy-sano-signature.css?v=20261222-global-menu-language",
 "columnas.css?v=885083ea11",
 "comparacion.js?v=bb49f36ad7",
 "movimientos-periodo.js?v=af87191d6c",
 "columnas.js?v=49d9d1cdb5",
 "../sync-config.js?v=9056f91c3b",
 "../asset-record-rules.js?v=20261229-105108",
 "../app-entry.js?v=20261230-24h",
 "datos.js?v=20261230-24h",
 "sesion.js?v=20261230-24h",
 "consulta.js?v=5513d3ad5e",
 "reposicion.js?v=040140894a",
 "metricas.js?v=dfbf1e2680",
 "maquinas.js?v=20261229-094926",
 "resumen.js?v=20261230-24h",
 "install-ui.js?v=20261222-session-tools",
 "app.js?v=20261230-24h",
 "../huy-sano-signature.js?v=20261222-global-menu-language"
];
const recursos=new Set(files.map(path=>new URL(path,base).href));
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(cacheName);
 await cache.addAll([...recursos].map(url=>new Request(url,{cache:'reload',credentials:'omit'})));
 // Análisis solo consulta datos y no mantiene una cola de escritura.
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==cacheName)await caches.delete(key);
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const r=event.request;
 if(r.method!=='GET')return;
 const url=new URL(r.url);
 const pagina=r.mode==='navigate'&&[base,index].includes(url.origin+url.pathname);
 if(!pagina&&!recursos.has(url.href))return;
 event.respondWith((async()=>{
  const cache=await caches.open(cacheName);
  if(pagina){
   try{
    const response=await fetch(r);
    if(response.ok||response.status<500)return response;
   }catch{}
   return await cache.match(index)||Response.error();
  }
  return await cache.match(url.href)||fetch(r);
 })());
});
