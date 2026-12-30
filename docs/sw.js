// Deja instalar el lector como aplicación y abrirlo sin internet.
// - El código propio se pide siempre a la red, así que un cambio publicado se ve al volver a abrir; la copia guardada es solo para cuando no hay red.
// - Lo pesado (vendor y sonidos) se guarda la primera vez que se usa, no al instalar. Si cambias algo ahí, sube el número de PESADO.
// - Los modelos (modelos/*.bin) los guarda lector.js por su cuenta.
const CASCO = 'lector-casco', PESADO = 'lector-pesado-1', LETRAS = 'lector-letras', base = new URL('./', self.location).href;
const LISTA = ['./', 'estilo.css', 'manifest.webmanifest', 'icono.svg', 'iconos/icono-192.png', 'modelos/manifiesto.json',
  ...['app', 'partitura', 'tocador', 'instrumentos', 'nombres', 'pdf', 'simbolos', 'reloj-audio'].map(n => `js/${n}.js`),
  ...['lector.js', 'obrero-python.js', 'obrero-modelo.js', 'lector.py'].map(n => 'lector/' + n), 'ejemplo/portada.svg', 'ejemplo/ejemplo.json', 'ejemplo/ejemplo.jpg'].map(u => new URL(u, base).href);
const DESPUES = LISTA.filter(u => /\/(lector|ejemplo|modelos|iconos)\/|webmanifest$/.test(u)); // lo que la página no pide al abrir
const guardar = (cual, pedido, r) => { if (r.ok) { const copia = r.clone(); return caches.open(cual).then(c => c.put(pedido, copia)).catch(() => {}); } };

const traer = us => Promise.all(us.map(u => fetch(u, { cache: 'no-cache' }).then(r => guardar(CASCO, u, r)).catch(() => {})));

self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(traer(LISTA)); });
// Otras páginas del mismo dominio también tienen cachés: solo se borran las viejas de esta
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('lector-pesado-') && k !== PESADO) await caches.delete(k); await self.clients.claim(); })()));

let deCopia = false; // la página abrió con la copia: lo demás también sale de ahí, para no mezclar una versión con otra
async function propio(url, pagina, evento) {
  const copia = () => caches.open(CASCO).then(c => c.match(url));
  if (!pagina && deCopia) { const r = await copia(); if (r) return r; }
  let tarde = false; const red = fetch(url, { cache: 'no-cache' }).then(r => { if (!tarde) guardar(CASCO, url, r); return r; });
  if (!pagina) return red.catch(async e => { const r = await copia(); if (r) return r; throw e; });
  try { // con mala señal no se queda esperando: a los 5 segundos abre la copia
    const r = await Promise.race([red, new Promise((_, no) => setTimeout(no, 5000, new Error('lento')))]); deCopia = false; evento.waitUntil(traer(DESPUES)); return r;
  } catch { const r = await copia(); if (r) { deCopia = tarde = true; red.catch(() => {}); return r; } return red; }
}
async function unaVez(cual, pedido, evento) {
  const c = await caches.open(cual), ya = await c.match(pedido.url); if (ya) return ya;
  const r = await fetch(pedido); const g = guardar(cual, pedido.url, r); if (g) evento.waitUntil(g); return r;
}
self.addEventListener('fetch', e => {
  const p = e.request, u = new URL(p.url); if (p.method !== 'GET') return;
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.host)) { if (p.mode === 'cors') e.respondWith(unaVez(LETRAS, p, e)); return; }
  if (!p.url.startsWith(base) || /\/modelos\/.*\.bin$/.test(u.pathname)) return;
  if (p.mode === 'navigate') return void e.respondWith(propio(u.pathname === new URL(base).pathname || u.pathname.endsWith('/index.html') ? base : u.origin + u.pathname, true, e));
  if (/\/(vendor|sonidos)\/|\.whl$/.test(u.pathname)) return void e.respondWith(unaVez(PESADO, p, e));
  e.respondWith(propio(u.origin + u.pathname, false));
});
