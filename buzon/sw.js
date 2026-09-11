/* ══════════════════════════════════════════════════════════════════════════
   Service worker del buzón.

   Hace dos cosas:

   1. Recibir lo compartido. El manifiesto declara un `share_target` con
      method POST, así que cuando eliges "Buzón" en el menú de compartir de
      Android, el sistema hace un POST a esta dirección. Ese POST no llega a
      ningún servidor: lo intercepta este worker, guarda el contenido en
      IndexedDB y responde con una redirección a la propia app. Sin worker no
      hay forma de recibir ficheros compartidos.

   2. Guardar la app para poder abrirla sin conexión, que además es lo que
      la hace instalable.

   Solo manda dentro de su propia carpeta (/buzon/): el resto de páginas del
   sandbox ni las toca.
   ══════════════════════════════════════════════════════════════════════════ */
"use strict";
importScripts("./db.js");

const VERSION  = "buzon-v1";
const RECURSOS = [
  "./", "./index.html", "./db.js", "./manifest.json",
  "./icono-192.png", "./icono-512.png", "./icono-maskable.png"
];

self.addEventListener("install", evento => {
  evento.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    /* de uno en uno: que un recurso que falle no tumbe la instalación entera */
    await Promise.all(RECURSOS.map(r => cache.add(r).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", evento => {
  evento.waitUntil((async () => {
    for(const clave of await caches.keys())
      if(clave !== VERSION) await caches.delete(clave);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", evento => {
  const peticion = evento.request;
  let url;
  try{ url = new URL(peticion.url); }catch(e){ return; }
  const base = new URL(self.registration.scope);

  const dentro = url.origin === base.origin && url.pathname.startsWith(base.pathname);
  if(!dentro) return;                                   // fuera de la carpeta: ni me entero

  /* el POST del menú de compartir */
  if(peticion.method === "POST" && url.pathname === base.pathname){
    evento.respondWith(recibirCompartido(peticion, base));
    return;
  }
  if(peticion.method !== "GET") return;

  /* red primero y cache de reserva: así una versión nueva se ve enseguida
     y sin cobertura la app sigue abriendo */
  evento.respondWith((async () => {
    try{
      const respuesta = await fetch(peticion);
      if(respuesta && respuesta.ok && respuesta.type === "basic"){
        const cache = await caches.open(VERSION);
        cache.put(peticion, respuesta.clone());
      }
      return respuesta;
    }catch(e){
      const guardada = await caches.match(peticion, { ignoreSearch:true });
      if(guardada) return guardada;
      if(peticion.mode === "navigate"){
        const portada = await caches.match("./", { ignoreSearch:true });
        if(portada) return portada;
      }
      throw e;
    }
  })());
});

async function recibirCompartido(peticion, base){
  let guardadas = 0, fallo = "";
  try{
    const datos    = await peticion.formData();
    const titulo   = datos.get("title");
    const texto    = datos.get("text");
    const enlace   = datos.get("url");
    const ficheros = datos.getAll("imagenes").filter(f => f && typeof f === "object" && f.size);

    const hayTexto = [titulo, texto, enlace].some(v => v && String(v).trim());
    if(hayTexto || ficheros.length){
      const entrada = await self.BuzonDB.construir({
        titulo: titulo ? String(titulo) : "",
        texto:  texto  ? String(texto)  : "",
        enlace: enlace ? String(enlace) : "",
        ficheros
      });
      await self.BuzonDB.anadir(entrada);
      guardadas = 1;
      await avisarAlasPestanas(entrada.id);
    }
  }catch(e){
    fallo = (e && e.message) || "error al recibir";
  }

  /* 303 para que el navegador pase de POST a GET al abrir la app */
  const destino = new URL("./", base);
  destino.searchParams.set("recibido", String(guardadas));
  if(fallo) destino.searchParams.set("fallo", fallo.slice(0, 120));
  return Response.redirect(destino.href, 303);
}

/* si la app ya estaba abierta, que refresque la lista sola */
async function avisarAlasPestanas(id){
  const pestanas = await self.clients.matchAll({ type:"window", includeUncontrolled:true });
  for(const p of pestanas) p.postMessage({ tipo:"nueva-entrada", id });
}
