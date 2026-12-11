const CACHE='sk-desmin-shell-desmin-20261211-105823';
const files=[
 "./",
 "./index.html",
 "./icon-512.png?v=20261211-101003",
 "manifest.webmanifest?v=20261211-105823",
 "logo-desmin.webp",
 "icon-192.png?v=20261211-101003",
 "../styles.css?v=desmin-20261211-094057",
 "../app-update-icon.css?v=desmin-20261211-094057",
 "../inventory-reference.css?v=desmin-20261211-094057",
 "../date-calendar.css?v=desmin-20261211-094057",
 "../produccion/warehouse.css?v=desmin-20261211-094057",
 "app.css?v=desmin-20261211-101003",
 "../sync-config.js",
 "../app-entry.js?v=desmin-20261211-094057",
 "../record-text-limits.js?v=desmin-20261211-094057",
 "../movement-time.js?v=desmin-20261211-094057",
 "../inventory-reference.js?v=desmin-20261211-094057",
 "../asset-record-rules.js?v=desmin-20261211-094057",
 "../asset-field-compat.js?v=desmin-20261211-094057",
 "../asset-search.js?v=desmin-20261211-094057",
 "../spare-groups.js?v=desmin-20261211-094057",
 "../plaza/spare-picker.js?v=desmin-20261211-094057",
 "../date-calendar.js?v=desmin-20261211-094057",
 "../consumption-query-v2.js?v=desmin-20261211-094057",
 "app.js?v=desmin-20261211-094057",
 "../produccion/warehouse-store.js?v=desmin-20261211-094057",
 "../produccion/warehouse.js?v=desmin-20261211-094057",
 "../produccion/install-ui.js?v=desmin-20261211-094057"
];
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);
 await cache.addAll(files.map(file=>new Request(file,{cache:'reload'})));
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 const keys=await caches.keys();
 await Promise.all(keys.filter(key=>key.startsWith('sk-desmin-shell-')&&key!==CACHE).map(key=>caches.delete(key)));
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==self.location.origin)return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  const key=request.mode==='navigate'?'./index.html':request;
  try{
   const response=await fetch(request,{cache:'no-cache'});
   if(response.ok)return response;
   return await cache.match(key)||response;
  }catch{
   return await cache.match(key)||Response.error();
  }
 })());
});
