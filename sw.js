"use strict";
const CACHE = "efwork-shell-v74";
const SDK = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.8/dist/umd/supabase.js";
const shell = ["./","./index.html","./style.css?v=59","./polls.css?v=3","./calendar-ranges.css?v=1","./app.js?v=71","./rich-text.js?v=1","./notice-fonts.css?v=1","./artwork.svg?v=17","./manifest.webmanifest","./icon-192.png","./icon-512.png","./icon-maskable.png","./apple-touch-icon.png","./campus-map.svg?v=2","./campus-buildings.json?v=2"];
const urls = new Set(shell.map(p=>new URL(p,self.location.href).href));
self.addEventListener("install",event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.addAll(shell);
  try{await cache.add(new Request(SDK,{mode:"cors"}));}catch{}
  await self.skipWaiting();
 })());
});
self.addEventListener("activate",event=>{
 event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith("efwork-shell-")&&key!==CACHE)await caches.delete(key);
  await self.clients.claim();
 })());
});
self.addEventListener("fetch",event=>{
 const req=event.request;
 if(req.method!=="GET"||req.headers.has("authorization"))return;
 const url=new URL(req.url);
 const navigation=req.mode==="navigate"&&url.origin===self.location.origin&&url.pathname.startsWith(new URL("./",self.location.href).pathname);
 if(!navigation&&!urls.has(req.url)&&req.url!==SDK)return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  const key=navigation?new URL("./",self.location.href).href:req;
  try{
   const response=await fetch(req);
   if(response.ok)await cache.put(key,response.clone());
   return response;
  }catch{
   return (await cache.match(key))||new Response("인터넷 연결을 확인해 주세요.",{status:503,headers:{"Content-Type":"text/plain; charset=utf-8"}});
  }
 })());
});

self.addEventListener("push",event=>{
 let data={};try{data=event.data?.json()||{};}catch{}
 event.waitUntil(self.registration.showNotification(data.title&&!data.title.endsWith("undefined")?data.title:"EFWork 새 알림",{
  body:"EFWork에서 업무 내용을 확인하세요.",icon:new URL("./icon-192.png",self.location.href).href,
  badge:new URL("./icon-192.png",self.location.href).href,
  data:{record_id:data.record_id||null},tag:data.notification_id||undefined
 }));
});
self.addEventListener("notificationclick",event=>{
 event.notification.close();
 const url=new URL("./",self.location.href);
 if(event.notification.data?.record_id)url.searchParams.set("record",event.notification.data.record_id);
 event.waitUntil((async()=>{
  const clientsList=await self.clients.matchAll({type:"window",includeUncontrolled:true});
  for(const client of clientsList)if(new URL(client.url).origin===url.origin&&new URL(client.url).pathname.startsWith(url.pathname)){
   await client.navigate(url.href);return client.focus();
  }
  return self.clients.openWindow(url.href);
 })());
});
