"use strict";
const CACHE = "efwork-shell-v12";
const SDK = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.8/dist/umd/supabase.js";
const shell = ["./","./index.html","./style.css?v=12","./app.js?v=12","./artwork.svg?v=12","./manifest.webmanifest","./icon-192.png","./icon-512.png","./icon-maskable.png","./apple-touch-icon.png"];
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
