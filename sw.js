// SISPLAN web — service worker: abre sin internet y carga rápido.
// AL ACTUALIZAR LA APP, sube el número de VERSION: así los teléfonos
// descartan lo guardado y toman los archivos nuevos.
const VERSION = "sisplan-v2";
const BASE = ["./", "index.html", "app.js", "campo.js", "config.js", "manifest.webmanifest",
              "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Los datos de Supabase NUNCA se guardan aquí: van siempre a la red, y la
  // app guarda su propia copia para cuando no haya señal.
  if (url.pathname.includes("/rest/v1/") || url.pathname.includes("/auth/v1/") ||
      url.pathname.includes("/storage/v1/")) return;
  const propio = url.origin === self.location.origin;
  if (!propio && !url.hostname.includes("jsdelivr.net")) return;
  // Primero la red (para recibir las actualizaciones); si no hay, lo guardado.
  e.respondWith(fetch(req).then((r) => {
    if (r.ok) { const copia = r.clone(); caches.open(VERSION).then((c) => c.put(req, copia)); }
    return r;
  }).catch(() => caches.match(req).then((r) => r || caches.match("index.html"))));
});
