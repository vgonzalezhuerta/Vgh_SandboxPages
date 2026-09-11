/* ══════════════════════════════════════════════════════════════════════════
   Almacén de lo que llega al buzón.

   Este fichero lo cargan DOS sitios: la página (con <script src>) y el
   service worker (con importScripts), porque cuando otra app comparte algo
   quien lo recibe y lo guarda es el worker, no la página. Por eso aquí no
   puede aparecer ni `window` ni el DOM: solo `self`, que existe en ambos.

   Las imágenes se guardan como Blob dentro de IndexedDB (no como ruta ni
   como data URL): es lo único que sobrevive a que la app que compartió
   cierre y libere el fichero original.
   ══════════════════════════════════════════════════════════════════════════ */
(() => {
"use strict";

const NOMBRE = "vgh-buzon", VERSION = 1, TIENDA = "entradas";

function abrir(){
  return new Promise((ok, fallo) => {
    const pet = indexedDB.open(NOMBRE, VERSION);
    pet.onupgradeneeded = () => {
      const db = pet.result;
      if(!db.objectStoreNames.contains(TIENDA)){
        const t = db.createObjectStore(TIENDA, { keyPath:"id" });
        t.createIndex("fecha", "fecha");
      }
    };
    pet.onsuccess = () => ok(pet.result);
    pet.onerror   = () => fallo(pet.error);
    pet.onblocked = () => fallo(new Error("Hay otra pestaña del buzón bloqueando la base de datos"));
  });
}

async function conTienda(modo, fn){
  const db = await abrir();
  return new Promise((ok, fallo) => {
    let pet;
    try{ pet = fn(db.transaction(TIENDA, modo).objectStore(TIENDA)); }
    catch(e){ db.close(); return fallo(e); }
    const tx = pet.transaction;
    tx.oncomplete = () => { db.close(); ok(pet.result); };
    tx.onerror    = () => { db.close(); fallo(tx.error); };
    tx.onabort    = () => { db.close(); fallo(tx.error || new Error("Transacción cancelada")); };
  });
}

const nuevaId = () => Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);

/* Una acción de compartir = una entrada, aunque traiga texto y varias imágenes.
   { id, fecha, tipo, titulo, texto, enlace, imagenes:[{nombre,tipo,tam,blob}] } */
async function construir({ titulo, texto, enlace, ficheros }){
  titulo = (titulo || "").trim();
  texto  = (texto  || "").trim();
  enlace = (enlace || "").trim();

  /* muchas apps de Android meten el enlace dentro del texto, no en `url` */
  if(!enlace){
    const m = texto.match(/https?:\/\/[^\s]+/);
    if(m) enlace = m[0];
  }
  /* si el texto era solo el enlace, no lo repetimos debajo */
  if(enlace && texto === enlace) texto = "";

  const imagenes = [];
  for(const f of (ficheros || [])){
    if(!f || !f.size) continue;
    imagenes.push({
      nombre: f.name || "imagen",
      tipo:   f.type || "application/octet-stream",
      tam:    f.size,
      /* copia propia: el File original puede apuntar a algo que desaparece */
      blob:   new Blob([await f.arrayBuffer()], { type: f.type || "application/octet-stream" })
    });
  }

  return {
    id: nuevaId(),
    fecha: Date.now(),
    tipo: imagenes.length ? "imagen" : enlace ? "enlace" : "texto",
    titulo, texto, enlace, imagenes
  };
}

self.BuzonDB = {
  nuevaId,
  construir,
  anadir:  entrada => conTienda("readwrite", t => t.put(entrada)),
  obtener: id      => conTienda("readonly",  t => t.get(id)),
  borrar:  id      => conTienda("readwrite", t => t.delete(id)),
  vaciar:  ()      => conTienda("readwrite", t => t.clear()),
  contar:  ()      => conTienda("readonly",  t => t.count()),
  listar:  ()      => conTienda("readonly",  t => t.getAll())
                        .then(l => (l || []).sort((a, b) => b.fecha - a.fecha))
};

})();
