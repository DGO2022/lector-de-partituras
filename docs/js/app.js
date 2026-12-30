import { Lector } from '../lector/lector.js';
import { Partitura } from './partitura.js';
import { Tocador } from './tocador.js';
import { INSTRUMENTOS, FAMILIAS, porId, golpe } from './instrumentos.js';
import { limpiar, reconocer, percusiones, tempoDe, tituloDe, encabezado } from './nombres.js';
import { abrirPdf, contarPentagramas } from './pdf.js';
import { leerSimbolos } from './simbolos.js';

const $ = id => document.getElementById(id);
const raiz = new URL('..', import.meta.url);
const E = { part: null, comp: null, filas: [], fotos: [], bpm: 90, titulo: '', elegida: null, vista: 'notas', origen: '' };
const toca = new Tocador();
let lector = null, turno = 0, previas = [];

// ---------- pantallas ----------
function pantalla(n) {
  for (const p of ['inicio', 'previa', 'leyendo', 'tocar']) $('p-' + p).hidden = p !== n;
  $('barra-alta').hidden = n === 'inicio'; $('transporte').hidden = $('acciones').hidden = n !== 'tocar'; if (n !== 'tocar') { $('editor').hidden = true; toca.pausar(); boton(); }
  document.body.dataset.pantalla = n; scrollTo(0, 0);
  // El botón Atrás del celular regresa al inicio en vez de cerrar la aplicación
  if (volviendo || dentro === (n !== 'inicio')) return; if (dentro) { dentro = false; volviendo = true; history.back(); } else entrar();
}
let dentro = false, volviendo = false; const entrar = () => { dentro = true; history.pushState({ dentro }, ''); }; history.scrollRestoration = 'manual';
addEventListener('popstate', () => {
  if (volviendo) { volviendo = false; if ($('p-inicio').hidden) entrar(); return; }
  if (!dentro) return; dentro = false;
  if (!$('editor').hidden) { cerrarEditor(); entrar(); } else if (!$('p-leyendo').hidden) $('parar').click(); else $('inicio').click();
});
const NS = 'http://www.w3.org/2000/svg';
const crear = (tag, props = {}, ...dentro) => { const e = Object.assign(document.createElement(tag), props); e.append(...dentro); return e; };
const trazo = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICONO = { antes: trazo('M14.5 5.5 8 12l6.5 6.5'), luego: trazo('M9.5 5.5 16 12l-6.5 6.5'), girar: trazo('M19 12a7 7 0 1 1-2.3-5.200M17.5 3v4.300h-4.3'), quitar: trazo('M6.5 6.500l11 11M17.5 6.500l-11 11') };
// Las figuras, dibujadas: 0 redonda, 1 blanca, 2 negra, 3 corchea, 4 semicorchea
const figura = (n, puntillo) => `<svg viewBox="0 0 ${puntillo ? 24 : 18} 26" aria-hidden="true"><ellipse cx="6.5" cy="21" rx="5" ry="3.6" transform="rotate(-18 6.5 21)" ${n < 2 ? 'fill="none" stroke-width="1.8"' : 'stroke="none"'}/>${n ? '<path d="M11.2 20V3" stroke-width="1.5" fill="none"/>' : ''}${n > 2 ? '<path d="M11.2 3c.4 4 5 4.5 4.5 10" fill="none" stroke-width="1.9"/>' : ''}${n > 3 ? '<path d="M11.2 8c.4 4 5 4.5 4.5 10" fill="none" stroke-width="1.9"/>' : ''}${puntillo ? '<circle cx="18" cy="20" r="2.2" stroke="none"/>' : ''}</svg>`;

// ---------- elegir las páginas ----------
function aLienzo(img, w, h, giro) {
  const c = document.createElement('canvas'), g = c.getContext('2d'), v = giro % 180 !== 0; w = Math.round(w); h = Math.round(h);
  c.width = v ? h : w; c.height = v ? w : h; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high'; g.translate(c.width / 2, c.height / 2); g.rotate(giro * Math.PI / 180); g.drawImage(img, -w / 2, -h / 2, w, h); return c;
}
const aBlob = c => new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
const enChico = c => { const k = Math.min(1, 480 / c.width); return aLienzo(c, c.width * k, c.height * k, 0); };
// De cada imagen se guarda una copia comprimida y una miniatura: así caben muchas páginas en la memoria de un celular
async function abrirImagen(archivo) {
  let bmp; try { bmp = await createImageBitmap(archivo, { imageOrientation: 'from-image' }); } catch { return null; }
  const k = Math.min(1, 4000 / Math.max(bmp.width, bmp.height), Math.sqrt(12e6 / (bmp.width * bmp.height)));
  const c = aLienzo(bmp, bmp.width * k, bmp.height * k, 0); bmp.close(); const r = { blob: await aBlob(c), mini: enChico(c) }; c.width = c.height = 0; return r;
}
async function girada(blob, giro) { if (!giro) return blob; const bmp = await createImageBitmap(blob), c = aLienzo(bmp, bmp.width, bmp.height, giro); bmp.close(); const b = await aBlob(c); c.width = c.height = 0; return b; }
const FALLAS_PDF = { pdf_clave: 'Este PDF tiene clave. Guárdalo sin clave y vuelve a cargarlo.', pdf_danado: 'Este PDF está dañado o no es un PDF. Prueba descargándolo otra vez.', pdf_error: 'No pude abrir este PDF. Revisa tu conexión y vuelve a intentar.' };
const esPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name), esImagen = f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|bmp|gif|avif)$/i.test(f.name);
// El celular y Windows entregan los archivos en cualquier orden: van por nombre («hoja 2» antes que «hoja 10») y, si se llaman igual, por fecha
const alfabeto = new Intl.Collator('es', { numeric: true, sensitivity: 'base' }), sinFinal = f => f.name.replace(/\.[^.]+$/, '');
const ordenar = fs => fs.map((f, i) => [f, i]).sort(([a, i], [b, j]) => alfabeto.compare(sinFinal(a), sinFinal(b)) || a.lastModified - b.lastModified || i - j).map(x => x[0]);
let pdfs = [], tandaPrevia = 0, cola = Promise.resolve();
// previas: { blob, mini, giro } para una imagen; { pdf, n, mini, giro, sim, pents, letras } para una página de PDF, que se dibuja en grande recién al leerla; `sim` son sus notas, si el PDF las trae. `si`: se va a leer
const soltarPrevias = () => { tandaPrevia++; pdfs.forEach(p => p.cerrar()); pdfs = []; previas = []; };
function elegir(archivos) {
  const fs = ordenar([...archivos].filter(f => esPdf(f) || esImagen(f))); if (!fs.length) return error('Eso no es una imagen ni un PDF. Elige fotos JPG o PNG, o un PDF.');
  if ($('p-previa').hidden) soltarPrevias(); // desde la lista de páginas, lo nuevo se suma a lo que ya estaba
  const nuevas = []; let repes = 0; callarError();
  for (const f of fs) { const huella = [f.name, f.size, f.lastModified].join('/'); if (previas.some(p => p.huella === huella)) { repes++; continue; } const p = { archivo: f, huella, giro: 0, si: null }; nuevas.push(p); previas.push(p); }
  pintarPrevias(); if ($('p-previa').hidden) pantalla('previa'); if (repes) error(repes === 1 ? 'Una de esas páginas ya estaba en la lista; no la repetí.' : 'Esas páginas ya estaban en la lista; no las repetí.');
  const mia = tandaPrevia; cola = cola.then(() => abrirNuevas(nuevas, mia)).catch(console.error);
}
async function abrirNuevas(nuevas, mia) {
  let falla = '';
  for (const p of nuevas) {
    if (mia !== tandaPrevia) return; if (!previas.includes(p)) continue;
    const cambiar = (...otras) => { const i = previas.indexOf(p); if (i >= 0) previas.splice(i, 1, ...otras); };
    if (!esPdf(p.archivo)) {
      const r = await abrirImagen(p.archivo); if (mia !== tandaPrevia) return;
      if (r) { Object.assign(p, r, { si: true }); precargar(); } else { cambiar(); falla ||= `No pude abrir “${p.archivo.name}”. Guárdala como JPG y vuelve a agregarla.`; }
    } else {
      try { const pdf = await abrirPdf(p.archivo); if (mia !== tandaPrevia) return pdf.cerrar(); pdfs.push(pdf); cambiar(...Array.from({ length: pdf.paginas }, (_, i) => ({ pdf, n: i + 1, huella: p.huella, giro: 0, si: null }))); } catch (e) { console.error(e); if (mia !== tandaPrevia) return; cambiar(); falla ||= FALLAS_PDF[e.codigo] || FALLAS_PDF.pdf_error; }
    }
    pintarPrevias();
  }
  if (falla) error(falla); await mirarPaginas(mia);
}
const precargar = () => { (lector ??= new Lector({ aviso: avance })).preparar().catch(() => {}); }; // el lector de imágenes va bajando mientras miras la foto; un PDF con notas no lo necesita
// Dibuja las páginas del PDF en chico, una por una, y deja marcadas las que tienen pentagramas
const MUCHAS = 6, MUCHISIMAS = 60;
async function mirarPaginas(mia) {
  for (const p of previas.filter(p => p.pdf && !p.mini && !p.rota)) {
    try {
      p.sim = await p.pdf.simbolos(p.n); const c = await p.pdf.dibujar(p.n, p.sim ? 700 : 1000, 2e6); if (mia !== tandaPrevia) return; p.pents = p.sim ? p.sim.pent.length : contarPentagramas(c); p.letras = p.pents ? 0 : await p.pdf.letras(p.n).catch(() => 0); p.mini = enChico(c); c.width = c.height = 0; if (p.pents && !p.sim) precargar();
    } catch (e) { console.error(e); p.rota = true; }
    if (mia !== tandaPrevia) return; p.texto = !p.pents && p.letras > 60; p.si ??= !p.rota && !p.texto && previas.filter(x => x.pdf && x.si).length < (p.sim ? MUCHISIMAS : MUCHAS); pintarPrevias();
  }
}
const elegidas = () => previas.filter(p => p.si), mirando = () => previas.some(p => p.si === null), masPaginas = $('mas-paginas');
function mover(p, k) { const i = previas.indexOf(p); previas.splice(i, 1); previas.splice(k, 0, p); pintarPrevias(); }
function pintarPrevias() {
  if (!previas.length) { if (!$('p-previa').hidden) pantalla('inicio'); return; }
  const varias = previas.length > 1, hayPdf = previas.some(p => p.pdf);
  const boton = (icono, que, i, hacer, apagado = false) => { const b = crear('button', { type: 'button', innerHTML: ICONO[icono], title: que, id: `${icono}-${i}`, disabled: apagado, onclick: hacer }); b.setAttribute('aria-label', `${que} la página ${i + 1}`); return b; };
  $('miniaturas').replaceChildren(...previas.map((p, i) => {
    const li = crear('li', { className: 'mini' + (varias && p.si === false ? ' no' : '') }), hoja = crear(p.pdf && varias ? 'label' : 'div', { className: 'mini-hoja' }), pie = crear('div', { className: 'mini-pie' });
    if (p.mini) { p.url ??= p.mini.toDataURL('image/jpeg', 0.7); hoja.append(crear('img', { alt: 'Página ' + (i + 1), src: p.url, draggable: false })); } else hoja.append(crear('p', { className: 'espera-mini', textContent: p.rota ? 'No pude abrir esta página' : 'Abriendo…' }));
    if (p.texto) hoja.append(crear('span', { className: 'nota-mini', textContent: 'Sin pentagramas' }));
    const girar = boton('girar', 'Girar', i, () => { p.url = null; p.mini = aLienzo(p.mini, p.mini.width, p.mini.height, 90); p.giro = (p.giro + 90) % 360; pintarPrevias(); $('girar-' + i)?.focus(); }, !p.mini);
    if (varias && p.pdf) {
      hoja.htmlFor = 'pag-' + i; const x = crear('input', { type: 'checkbox', id: 'pag-' + i, checked: !!p.si, disabled: !!p.rota, onchange: () => { p.si = x.checked; pintarPrevias(); $('pag-' + i)?.focus(); } });
      pie.append(crear('label', { className: 'leer-pag' }, x, `Página ${i + 1}`), girar);
    } else if (varias) {
      const lleva = d => { mover(p, i + d); const b = $((d < 0 ? 'antes-' : 'luego-') + (i + d)); (b?.disabled ? $((d < 0 ? 'luego-' : 'antes-') + (i + d)) : b)?.focus(); };
      pie.append(crear('span', { className: 'folio', textContent: i + 1 }), boton('antes', 'Adelantar', i, () => lleva(-1), !i), boton('luego', 'Atrasar', i, () => lleva(1), i === previas.length - 1), girar, boton('quitar', 'Quitar', i, () => { previas.splice(i, 1); pintarPrevias(); }));
      li.draggable = matchMedia('(hover: hover)').matches; li.ondragstart = e => { e.dataTransfer.setData('text/x-pagina', i); e.dataTransfer.effectAllowed = 'move'; li.classList.add('va'); }; li.ondragend = () => li.classList.remove('va');
      const lado = e => { const r = li.getBoundingClientRect(); return e.clientX > r.left + r.width / 2; };
      li.ondragover = e => { if (!e.dataTransfer.types.includes('text/x-pagina')) return; e.preventDefault(); li.dataset.lado = lado(e) ? 'luego' : 'antes'; }; li.ondragleave = () => { delete li.dataset.lado; };
      li.ondrop = e => { const de = e.dataTransfer.getData('text/x-pagina'); delete li.dataset.lado; if (de === '') return; e.preventDefault(); const k = i + (lado(e) ? 1 : 0); mover(previas[+de], k > +de ? k - 1 : k); };
    } else pie.append(crear('button', { type: 'button', className: 'enlace', textContent: 'Girar', disabled: !p.mini, onclick: girar.onclick }));
    li.append(hoja, pie); return li;
  }), masPaginas);
  const n = elegidas().length, soloPdf = previas.filter(p => p.pdf).length; $('leer').textContent = !varias ? 'Leer partitura' : n === 1 ? 'Leer 1 página' : `Leer ${n} páginas`; $('leer').disabled = !n || mirando();
  $('previa-titulo').textContent = varias && hayPdf ? '¿Qué páginas leo?' : varias ? `${previas.length} páginas` : '¿Se ve derecha y completa?';
  $('previa-nota').textContent = varias && hayPdf ? 'Marca las páginas de una misma partitura. Se tocan una tras otra; si son las hojas de cada músico, suenan juntas.' : varias ? 'Suenan en este orden, como una sola obra. Si alguna está fuera de lugar, muévela con las flechas.' : hayPdf ? '' : 'Si la partitura sigue en otra imagen, agrégala aquí.';
  $('todas').hidden = soloPdf < 3; $('todas').textContent = n === previas.length ? 'No marcar ninguna' : 'Marcar todas';
}
// El aviso sale donde está la persona; si ya había páginas elegidas, no se pierden
function error(t) { const a = $('error'); a.textContent = t; a.hidden = false; const p = previas.length ? 'previa' : 'inicio'; $('p-' + p).prepend(a); if ($('p-' + p).hidden) pantalla(p); }
function callarError() { $('error').hidden = true; }

// ---------- leer ----------
let pag = 0, pags = 1, bloqueo = null;
const soltarPantalla = () => { bloqueo?.release?.().catch(() => {}); bloqueo = null; };
function avance(a) {
  const t = { bajar: ['Bajando el lector', a.total && `${Math.round(a.van / 1e6)} de ${Math.round(a.total / 1e6)} MB. Solo pasa la primera vez.`, a.van / a.total], armar: ['Preparando el lector', 'Unos segundos más.', null], pagina: ['Buscando los pentagramas', 'Separo las líneas, las notas y las claves.', a.parte * 0.4], detalles: ['Ordenando la página', 'Veo qué pentagramas suenan juntos.', 0.45], notas: ['Leyendo las notas', a.b ? `Pentagrama ${Math.min(a.a + 1, a.b)} de ${a.b}. Suele tardar cerca de un minuto por página; en el celular, más.` : '', 0.45 + 0.5 * a.parte], textos: ['Leyendo los instrumentos', 'Busco nombres como “Violín” o “Piano”.', 0.97] }[a.fase];
  if (!t) return; $('fase').textContent = t[0] + (pags > 1 && a.fase !== 'bajar' && a.fase !== 'armar' ? ` (página ${pag + 1} de ${pags})` : ''); $('detalle').textContent = t[1] || '';
  if (t[2] === null) $('barra').removeAttribute('value'); else $('barra').value = a.fase === 'bajar' ? t[2] : (pag + t[2]) / pags;
}
let urlHoja = ''; const mostrarHoja = blob => { URL.revokeObjectURL(urlHoja); $('foto-leyendo').src = urlHoja = URL.createObjectURL(blob); };
function pintarTira(lista) { $('tira').hidden = lista.length < 2; $('tira').replaceChildren(...lista.map((p, i) => crear('li', {}, p.url ? crear('img', { src: p.url, alt: '' }) : '', crear('span', { textContent: i + 1 })))); }
function marcarTira() { [...$('tira').children].forEach((li, i) => { li.className = i < pag ? 'leida' : i === pag ? 'ahora' : ''; if (i === pag) $('tira').scrollLeft = li.offsetLeft - 80; }); }
async function leer() {
  const mio = ++turno, tanda = tandaPrevia, lista = elegidas(); pags = lista.length; if (!pags) return; pag = 0; callarError(); pintarTira(lista); $('foto-leyendo').src = ''; pantalla('leyendo'); try { bloqueo = await navigator.wakeLock?.request('screen'); } catch { /* no hace falta */ }
  const res = [], fotos = [], saltadas = [], numeros = []; let tiempos = null;
  try {
    if (lista.some(p => p.sim) && lista.every(p => p.pdf && !p.giro && (p.sim || !p.pents))) return await leerDirecto(lista, mio);
    lector ??= new Lector({ aviso: avance });
    for (pag = 0; pag < pags; pag++) {
      const p = lista[pag]; let blob = p.blob; marcarTira(); if (p.pdf) { const c = await p.pdf.dibujar(p.n, 1920); blob = await aBlob(c); c.width = c.height = 0; } blob = await girada(blob, p.giro);
      if (mio !== turno) return; mostrarHoja(blob);
      const clave = p.giro + JSON.stringify(tiempos); let r = p.leida?.clave === clave && p.leida.r; // si falló una página, las que ya se leyeron no se repiten
      if (!r) try { r = await lector.leer(blob, tiempos); p.leida = { clave, r }; } catch (e) { if (e.codigo !== 'sin_pentagramas' || pags === 1) throw e; if (mio !== turno) return; saltadas.push(previas.indexOf(p) + 1); continue; }
      if (mio !== turno) return; res.push(r); numeros.push(previas.indexOf(p) + 1); tiempos = r.tiempos; fotos.push(r.foto || blob);
    }
    if (!res.length) throw Object.assign(new Error('nada'), { codigo: 'sin_pentagramas' });
    await abrir({ xml: null, res, fotos, pdf: lista.some(p => p.pdf), saltadas, numeros }); if (tanda === tandaPrevia) soltarPrevias();
  } catch (e) {
    if (mio !== turno) return; console.error(e); if (!e.codigo) { lector?.cerrar(); lector = null; }
    error(e.codigo === 'sin_pentagramas' ? (lista.some(p => p.pdf) ? 'No encontré pentagramas en esas páginas. Marca las que tienen notas.' : pags > 1 ? 'No encontré pentagramas en esas imágenes. Prueba con fotos más de cerca, de frente y con buena luz.' : 'No encontré pentagramas en la imagen. Prueba con una foto más de cerca, de frente y con buena luz.') : /memory|alloc|OOM/i.test(e.message) ? 'A tu dispositivo le faltó memoria. Cierra otras pestañas o prueba en una computadora.' : 'Algo falló al leer. Revisa tu conexión y vuelve a intentar.');
  } finally { if (mio === turno) soltarPantalla(); }
}

// PDF hecho con un programa de partituras: las notas vienen escritas en el archivo y no hay que adivinarlas en la imagen
async function leerDirecto(lista, mio) {
  const tanda = tandaPrevia, fotos = [], hojas = [], saltadas = [];
  for (pag = 0; pag < pags; pag++) {
    const p = lista[pag]; if (!p.sim) { saltadas.push(previas.indexOf(p) + 1); continue; }
    marcarTira(); $('fase').textContent = 'Leyendo las notas del PDF' + (pags > 1 ? ` (página ${pag + 1} de ${pags})` : ''); $('detalle').textContent = 'Este PDF trae las notas escritas, así que es rápido.'; $('barra').value = (pag + 0.5) / pags;
    const c = await p.pdf.dibujar(p.n, pags > 8 ? 1300 : 1920), blob = await aBlob(c); if (mio !== turno) return;
    hojas.push({ ...p.sim, escala: c.width / p.sim.ancho, ip: fotos.length }); fotos.push(blob); c.width = c.height = 0; mostrarHoja(blob);
  }
  const r = leerSimbolos(hojas, { reconocer, encabezado });
  await abrir({ xml: r.xml, nombres: r.partes, arriba: r.arriba, bpm: r.bpm, marcos: r.marcos, juntas: r.sueltas, fotos, pdf: true, saltadas });
  if (tanda === tandaPrevia) soltarPrevias(); // ya no hacen falta y ocupan memoria; si mientras dibujaba se eligieron otras, esas se quedan
}

// ---------- instrumentos ----------
function armarFilas(nombres, arriba) {
  const rs = E.part.renglones(), filas = []; let vistos = 0;
  for (const r of rs) { let f = filas.find(x => x.parte === r.parte); if (!f) filas.push(f = { parte: r.parte, pents: [], clave: r.clave, octava: r.octava, doble: r.doble }); f.pents.push(r.pent); }
  const simples = filas.filter(f => !f.doble).length, hayPiano = filas.some(f => f.doble), claves = filas.map(f => f.clave).join('');
  // En la hoja de un solo músico el nombre va arriba, como título, y no al lado del pentagrama
  if (filas.length === 1 && !(nombres?.[0] && reconocer(nombres[0]))) nombres = [encabezado(arriba || [])];
  filas.forEach((f, i) => {
    const r = nombres?.[i] && reconocer(nombres[i]); f.volumen = 0.8; f.callada = f.solo = false;
    if (r) { vistos++; f.inst = r.id; f.tr = r.id === 'tenor' && f.clave !== 'G' || f.octava && Math.abs(r.tr) === 12 ? 0 : r.tr; f.num = /\d.*\d/.test(nombres[i]) ? '' : r.num; f.leido = nombres[i]; const js = percusiones(nombres[i]); if (js.length) { f.inst = js[0]; f.juntos = js; } return; }
    f.tr = 0; f.num = ''; if (nombres?.[i]) f.leido = nombres[i];
    f.inst = f.clave === 'percussion' ? 'bateria' : f.doble ? 'piano' : hayPiano && simples === 1 ? 'voz' : /^GGCF$/.test(claves) ? ['violin', 'violin', 'viola', 'violonchelo'][i] : simples === 1 ? 'piano' : { G: 'violin', C: 'viola', F: 'violonchelo' }[f.clave] || 'piano';
  });
  E.filas = filas; E.origen = vistos === filas.length ? 'Los leí en la partitura. Puedes cambiarlos.' : vistos ? 'Leí algunos nombres en la partitura; los demás son mi sugerencia.' : 'No vi nombres de instrumentos. Elige con qué suena cada parte.';
}
const nombreFila = f => porId[f.inst].nombre + (f.num ? ' ' + f.num : '') + (f.pents.length === 1 && f.doble ? (f.pents[0] === 1 ? ' (mano derecha)' : ' (mano izquierda)') : '');
const AFINA = [[0, 'Afinación normal'], [-2, 'En si♭ (−2)'], [-3, 'En la (−3)'], [3, 'En mi♭ agudo (+3)'], [-9, 'En mi♭ (−9)'], [-7, 'En fa (−7)'], [2, 'En re (+2)'], [-14, 'En si♭ grave (−14)'], [-21, 'En mi♭ grave (−21)'], [-12, 'Una octava abajo'], [12, 'Una octava arriba'], [24, 'Dos octavas arriba'], [-24, 'Dos octavas abajo']];
function pintarFilas() {
  $('origen').textContent = E.origen; const varias = E.filas.length > 1; $('todos').hidden = !varias; $('todos').disabled = !E.filas.some(f => f.solo || f.callada);
  $('filas').replaceChildren(...E.filas.map((f, i) => {
    const d = document.createElement('div'); d.className = 'fila' + (f.callada ? ' callada' : '');
    if (varias && f.leido && limpiar(f.leido) !== limpiar(nombreFila(f))) { const p = document.createElement('p'); p.className = 'leido'; p.textContent = f.leido; d.append(p); }
    const s = document.createElement('select'); s.id = 'inst-' + i; s.setAttribute('aria-label', 'Instrumento de la parte ' + (i + 1));
    FAMILIAS.forEach((fa, k) => { const g = document.createElement('optgroup'); g.label = fa; for (const x of INSTRUMENTOS) if (x.f === k) g.append(new Option(x.nombre + (x.id === f.inst && f.num ? ' ' + f.num : '') + (x.id === f.inst && f.doble && f.pents.length === 1 ? (f.pents[0] === 1 ? ' (derecha)' : ' (izquierda)') : ''), x.id, false, x.id === f.inst)); s.append(g); });
    s.onchange = () => { f.inst = s.value; f.num = ''; f.tr = 0; f.juntos = null; f.otro = true; cambioFilas(); };
    const bot = (t, l, k) => { const b = crear('button', { type: 'button', className: 'opcion', textContent: t, title: l }); b.setAttribute('aria-label', l + ': ' + nombreFila(f)); b.setAttribute('aria-pressed', f[k]); b.onclick = () => { f[k] = !f[k]; if (k === 'solo' && f.solo) f.callada = false; pistas(); toca.volumenes(); pintarFilas(); guardarLocal(); }; return b; };
    const v = document.createElement('div'); v.className = 'vol'; const r = document.createElement('input'); r.type = 'range'; r.min = 0; r.max = 1; r.step = 0.02; r.value = f.volumen; r.id = 'vol-' + i; r.title = 'Volumen'; r.setAttribute('aria-label', 'Volumen de ' + nombreFila(f)); r.oninput = () => { f.volumen = +r.value; pistas(); toca.volumenes(); }; r.onchange = guardarLocal;
    const a = document.createElement('select'); a.id = 'afina-' + i; a.setAttribute('aria-label', 'Afinación de ' + nombreFila(f)); for (const [n, t] of AFINA) a.append(new Option(t, n, false, n === f.tr)); a.onchange = () => { f.tr = +a.value; cambioFilas(false); };
    v.append(r, a); d.append(s, varias ? crear('div', { className: 'opciones' }, bot('Solo', 'Oír solo esta parte', 'solo'), bot('Callar', 'Callar', 'callada')) : '', v);
    if (f.doble) { const m = document.createElement('button'); m.type = 'button'; m.className = 'manos enlace'; const junta = f.pents.length === 2; if (junta || f.pents[0] === 1) { m.textContent = junta ? 'Separar las dos manos' : 'Juntar las dos manos'; m.onclick = () => { if (junta) E.filas.splice(i, 1, { ...f, pents: [1] }, { ...f, pents: [2] }); else E.filas.splice(i, 2, { ...f, pents: [1, 2] }); cambioFilas(); }; d.append(m); } }
    return d;
  }));
}
function pistas() { const p = E.filas.map(f => ({ gm: porId[f.inst].gm, volumen: f.volumen, callada: f.callada, solo: f.solo, tr: f.tr })); toca.pistas = p; return p; }
async function cambioFilas(dibujar = true) {
  pintarFilas(); const sonaba = toca.sonando; if (sonaba) toca.pausar(); compilar(); if (dibujar) pintarNotas(); guardarLocal();
  if (sonaba) await play(); else if (toca.syn) toca.ponerPistas(pistas()).catch(() => {});
}

// ---------- abrir una partitura leída ----------
async function abrir({ xml, res, fotos, filas, bpm, titulo, origen, pdf, saltadas, nombres, arriba, marcos, juntas, numeros }) {
  E.part = xml ? new Partitura(xml) : Partitura.unir(res.map(r => r.xml), res.map(r => r.textos?.nombres)); E.fotos = fotos; E.elegida = null; toca.pausar(); toca.pos = 0;
  E.sueltos = !!res?.some(r => r.sueltos); E.pdf = !!pdf; E.saltadas = saltadas || []; E.numeros = numeros; E.marcos = marcos || null; E.juntas = juntas || 0;
  E.sinLeer = [...new Set((res || []).flatMap(r => r.textos?.sin_leer || []).filter(t => reconocer(t) || percusiones(t).length))];
  if (filas) { E.filas = filas; E.origen = origen || ''; } else armarFilas(nombres ?? E.part.nombres, arriba ?? res?.[0].textos?.arriba);
  arriba ??= res?.[0].textos?.arriba || []; const c = E.part.compilar(), te = tempoDe(arriba);
  E.titulo = titulo ?? tituloDe(arriba); E.bpm = bpm || (te?.bpm || 90) * (te?.de === 'número' && !(c.pulso === 2 && te.bpm >= 120) ? c.pulso : 1);
  $('titulo').value = E.titulo; $('titulo').placeholder = 'Ponle un título'; toca.velocidad(E.bpm, 1);
  pantalla('tocar'); pintarFilas(); compilar(); pintarFotos(); E.pendiente = true;
  // con muchos instrumentos se sigue mejor sobre su propio PDF, con la sombra encima
  vista(E.marcos && E.filas.length > 4 ? 'foto' : 'notas'); if (E.vista === 'notas') await pintarNotas(); guardarLocal();
}
// La velocidad se muestra en golpes del metrónomo: negras en 4/4, negras con puntillo en 6/8, blancas en 2/2
const GOLPE = { 0.5: [3, 0, 'corcheas'], 1: [2, 0, 'negras'], 1.5: [2, 1, 'negras con puntillo'], 2: [1, 0, 'blancas'] };
function verBpm() { const u = E.comp?.pulso || 1, [f, p, n] = GOLPE[u] || GOLPE[1]; $('bpm').value = Math.round(E.bpm / u); $('bpm-nota').innerHTML = figura(f, p); $('bpm').setAttribute('aria-label', `Velocidad en ${n} por minuto`); }
function compilar() {
  E.comp = E.part.compilar({ repetir: $('repetir').checked }); verBpm();
  for (const e of E.comp.eventos) e.pista = E.filas.findIndex(f => f.parte === e.parte && f.pents.includes(e.pent));
  E.comp.eventos = E.comp.eventos.filter(e => e.pista >= 0); ponerGolpes(); E.porInicio = E.comp.eventos; E.lugares = E.part.lugares();
  pistas(); toca.cargar(E.comp); toca.pos = Math.min(toca.pos, E.comp.total);
  const d = new Set(E.comp.dudosos.map(x => x.compas)).size, a = $('aviso'), dis = (E.part.distintas || []).map(i => E.numeros?.[i] ?? i + 1); pintarPauta();
  a.hidden = !d && !dis.length && !E.sueltos && !E.juntas; if (!a.hidden) a.textContent = E.sueltos ? 'No pude juntar los pentagramas que suenan a la vez, así que suenan uno tras otro. Prueba con fotos más nítidas y de frente.' : dis.length ? `${dis.length === 1 ? `La página ${dis[0]} tiene` : `Las páginas ${dis.join(', ')} tienen`} otra cantidad de partes. Las junté por su clave: revisa que cada una siga con su instrumento.` : !d ? `Junté las hojas de ${E.juntas} partes: suenan todas a la vez.` : d === 1 ? 'Hay un compás en rojo que no cuadra. Toca una nota para corregirla.' : `Hay ${d} compases en rojo que no cuadran. Ahí puede haber errores: toca una nota para corregirla.`;
  if (E.saltadas?.length) { a.textContent = (a.hidden ? '' : a.textContent + ' ') + (E.saltadas.length === 1 ? `Salté la página ${E.saltadas[0]}: no tiene pentagramas.` : `Salté las páginas ${E.saltadas.join(', ')}: no tienen pentagramas.`); a.hidden = false; }
  if (E.sinLeer?.length) { a.textContent = (a.hidden ? '' : a.textContent + ' ') + `En la imagen no pude leer: ${E.sinLeer.join(', ')}. Con el PDF original del programa de partituras sí los leo.`; a.hidden = false; }
  a.classList.toggle('dato', !d && !dis.length && !E.sueltos && !E.sinLeer?.length); // en rojo solo si hay algo que revisar
  // Si la música tarda en entrar, se dice: parece que no suena
  const p = E.comp.eventos[0]?.t ?? 0, seg = Math.round(p / toca.porSeg), k = E.comp.compases.findIndex(c => c.t + c.largo > p + 1e-6), z = $('silencio');
  z.hidden = seg < 4; if (!z.hidden) { $('silencio-texto').textContent = `Empieza con ${k === 1 ? 'un compás' : k + ' compases'} de silencio (${seg} segundos).`; z.dataset.t = E.comp.compases[k].t; $('saltar').textContent = `Ir al compás ${E.comp.compases[k].i + 1}`; }
  reloj();
}

// En la percusión cada nota es un golpe: qué suena depende del instrumento, de la altura y de la forma de la cabeza
function ponerGolpes() {
  const alturas = new Map(), sigue = new Map(), redoble = E.comp.eventos.filter(e => e.trem > 1 && porId[E.filas[e.pista].inst].per);
  for (const e of redoble) { const n = Math.round((e.lleno ?? e.dur) * 8); for (let k = 1; k < n; k++) E.comp.eventos.push({ ...e, t: e.t + k / 8, lleno: 1 / 8, vel: Math.round(e.vel * 0.75), ids: [e.tramos?.findLast(([t]) => t <= e.t + k / 8 + 1e-4)?.[1] ?? e.ids[0]], tramos: undefined, trem: 0 }); } // un trémolo en percusión es un redoble
  if (redoble.length) E.comp.eventos.sort((a, b) => a.t - b.t);
  for (const e of E.comp.eventos) {
    const f = E.filas[e.pista], ids = f.juntos?.length > 1 ? f.juntos : [f.inst], cruz = /x|cross/.test(e.golpe?.forma || ''); e.tambor = porId[(ids.find(id => !!porId[id].x === cruz)) || ids[0]]; e.golpeado = !!e.tambor.per; if (!e.golpeado) continue;
    e.golpe ??= { pos: 0, forma: '' }; const k = e.pista + e.tambor.id; e.grupo = k; (alturas.get(k) || alturas.set(k, new Set()).get(k)).add(e.golpe.pos);
  }
  for (const [k, s] of alturas) alturas.set(k, [...s].sort((a, b) => a - b));
  for (let i = E.comp.eventos.length - 1; i >= 0; i--) { const e = E.comp.eventos[i]; if (!e.golpeado) continue; e.midi = golpe(e.tambor, e.golpe, alturas.get(e.grupo)); const k = e.pista + '/' + e.midi, z = sigue.get(k); e.lleno ??= e.dur; e.dur = Math.min(8, z === undefined ? 8 : Math.max(0.05, z - e.t - 0.02)); sigue.set(k, e.t); } // el golpe se apaga solo; no se corta
}

// ---------- dibujo ----------
let vrv = null, cargaVrv = null, marcas = [];
const verovio = () => cargaVrv ??= (async () => { const [{ default: crear }, { VerovioToolkit }] = await Promise.all([import('../vendor/verovio/verovio-module.mjs'), import('../vendor/verovio/verovio.mjs')]); vrv = new VerovioToolkit(await crear()); })();
const tapada = () => $('p-tocar').classList.contains('ver-panel') && angosta.matches, angosta = matchMedia('(max-width: 899px)'); // en el celular, los instrumentos tapan la partitura
async function pintarNotas() {
  if (E.vista !== 'notas' || tapada()) { E.pendiente = true; return; } E.pendiente = false;
  await verovio(); const caja = $('partitura'), ancho = Math.max(300, (caja.clientWidth || $('fotos').clientWidth) - 24), esc = ancho < 520 ? 34 : ancho < 900 ? 40 : 44;
  const nombres = E.part.partes.map((_, i) => { const f = E.filas.filter(x => x.parte === i); return !f.length ? '' : f[0].leido && !f[0].otro && E.marcos ? f[0].leido : porId[f[0].inst].nombre + (f[0].num ? ' ' + f[0].num : ''); }); E.part.ponerNombres(nombres);
  vrv.setOptions({ pageWidth: Math.round(ancho * 100 / esc), pageHeight: 60000, adjustPageHeight: true, scale: esc, header: 'none', footer: 'none', breaks: 'auto', pageMarginLeft: 20, pageMarginRight: 20, pageMarginTop: 40, pageMarginBottom: 40, svgViewBox: true, spacingSystem: 14, mnumInterval: 0, inputFrom: 'musicxml' });
  vrv.loadData(E.part.xml()); caja.innerHTML = Array.from({ length: vrv.getPageCount() }, (_, i) => vrv.renderToSVG(i + 1)).join(''); // con muchos instrumentos no cabe en una sola hoja E.dom = new Map();
  marcas = []; const ms = [...caja.querySelectorAll('g.measure')], duda = new Map(); const rs = E.part.renglones();
  for (const x of E.comp.dudosos) duda.set(x.compas, [...(duda.get(x.compas) || []), x.parte]);
  E.medidas = ms; ms.forEach((m, i) => {
    const pents = [...m.children].filter(g => g.classList.contains('staff')); if (!pents.length) return;
    const lin = g => { const p = [...g.children].filter(h => h.tagName === 'path'); if (p.length < 2) return g.getBBox(); const a = p[0].getBBox(), b = p[p.length - 1].getBBox(); return { x: a.x, y: a.y, width: a.width, height: b.y - a.y }; };
    const cajas = pents.map(lin), y0 = cajas[0].y - 400, ult = cajas[cajas.length - 1], y1 = ult.y + ult.height + 400;
    const rect = (cl, x, y, w, h) => { const r = document.createElementNS(NS, 'rect'); r.setAttribute('class', cl); r.setAttribute('x', x); r.setAttribute('y', y); r.setAttribute('width', w); r.setAttribute('height', h); m.prepend(r); return r; };
    for (const p of duda.get(i) || []) rs.forEach((r, k) => { if (r.parte === p && cajas[k]) rect('duda', cajas[k].x, cajas[k].y - 160, cajas[k].width, cajas[k].height + 320); });
    const t = rect('toque', cajas[0].x, y0, cajas[0].width, y1 - y0); t.dataset.c = i;
  });
  if (E.elegida) marcarElegida(); ultimos = new Set(); dibujado = -1; cuadro(true);
}
function pintarFotos() {
  $('fotos').replaceChildren(...E.fotos.map((b, i) => { const d = document.createElement('div'); d.className = 'pagina'; const im = new Image(); im.alt = 'Página ' + (i + 1); im.src = typeof b === 'string' ? b : URL.createObjectURL(b); const s = document.createElementNS(NS, 'svg'); im.onload = () => s.setAttribute('viewBox', `0 0 ${im.naturalWidth} ${im.naturalHeight}`); d.append(im, s); return d; }));
}
function vista(v) {
  const panel = v === 'panel'; $('p-tocar').classList.toggle('ver-panel', panel); if (panel) scrollTo(0, 0); else E.vista = v;
  for (const [id, n] of [['v-notas', 'notas'], ['v-foto', 'foto'], ['v-panel', 'panel']]) $(id).setAttribute('aria-selected', n === v);
  $('partitura').hidden = E.vista !== 'notas'; $('fotos').hidden = E.vista !== 'foto'; if (v !== 'notas') cerrarEditor(); else if (E.pendiente) pintarNotas();
  document.querySelectorAll('g.suena').forEach(g => g.classList.remove('suena')); dibujado = compasAqui = -1; cuadro(true);
}

// ---------- seguir la música ----------
let ultimos = new Set(), dibujado = -1, compasAqui = -1, arrastra = false;
const min = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
// ¿No suena nada ahora ni en lo que queda del compás?
function callado(p) { if (!toca.sonando) return false; const c = E.comp.compases.findLast(c => c.t <= p + 1e-4); return !!c && !E.comp.eventos.some(e => e.t < c.t + c.largo - 1e-4 && e.t + (e.lleno ?? e.dur) > p); }
// La línea de tiempo es un pentagrama con las barras de compás en su sitio; si son muchísimos compases, una de cada dos, cuatro…
function pintarPauta() {
  const c = E.comp.compases, T = E.comp.total || 1; let salto = 1; while (c.length / salto > 60) salto *= 2;
  $('pauta').innerHTML = [2, 6, 10, 14, 18].map(y => `<path d="M0 ${y}H1000"/>`).join('') + c.filter((_, i) => i && i % salto === 0).map(x => `<path d="M${(x.t / T * 1000).toFixed(1)} 2V18"/>`).join('') + '<path d="M.5 2V18M999.5 2V18"/>';
}
function reloj() {
  const p = toca.ahora(), c = E.comp?.compases || []; if (!E.comp) return; let k = 0; while (k + 1 < c.length && c[k + 1].t <= p + 1e-4) k++;
  $('t-compas').textContent = `Compás ${(c[k]?.i ?? 0) + 1} de ${E.comp.medidas}` + (callado(p) ? ', en silencio' : ''); $('t-resto').textContent = `${min(p / toca.porSeg)} / ${min(E.comp.total / toca.porSeg)}`;
  if (!arrastra) $('tiempo').value = E.comp.total ? p / E.comp.total * 1000 : 0; return c[k]?.i ?? 0;
}
function cuadro(forzar) {
  if (!E.comp) return; const p = toca.ahora(); if (!forzar && p === dibujado) return; dibujado = p; const comp = reloj(), ahora = new Set();
  if (toca.sonando || p > 0) for (const e of E.comp.eventos) { if (e.t > p + 0.01) break; const fin = e.t + (e.lleno ?? e.dur); if (fin > p + 0.02) { let id = e.ids[0]; if (e.tramos) for (const [t, i] of e.tramos) if (t <= p + 0.01) id = i; ahora.add(id); } }
  if (E.vista === 'notas') {
    for (const id of ultimos) if (!ahora.has(id)) document.getElementById(id)?.classList.remove('suena'); for (const id of ahora) document.getElementById(id)?.classList.add('suena');
    if (comp !== compasAqui || forzar) { document.querySelector('rect.aqui')?.classList.remove('aqui'); const m = E.medidas?.[comp]; m?.querySelector('rect.toque')?.classList.add('aqui'); if (toca.sonando && m) seguir(m); }
  } else {
    const ss = [...document.querySelectorAll('.pagina svg')]; const porPag = ss.map(() => ''); let pr = null; const mc = E.marcos?.[comp] || []; for (const [g, x, y, w, h] of mc) if (ss[g]) porPag[g] += `<rect class="aqui" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
    for (const id of ahora) { const l = E.lugares.get(id); if (!l || !ss[l[0]]) continue; const w = ss[l[0]].viewBox.baseVal.width || 2000; porPag[l[0]] += `<circle cx="${l[1]}" cy="${l[2]}" r="${w * 0.011}" stroke-width="${w * 0.003}"/>`; pr ??= l; }
    ss.forEach((s, i) => { if (s.dataset.h !== porPag[i]) { s.innerHTML = porPag[i]; s.dataset.h = porPag[i]; } }); if (toca.sonando && comp !== compasAqui) { const c = mc.length ? ss[mc[0][0]]?.querySelector('rect') : pr && ss[pr[0]].querySelector('circle'); if (c) seguir(c); }
  }
  ultimos = ahora; compasAqui = comp;
}
// Si la persona mueve la página o está eligiendo instrumentos, no se la lleva de vuelta a las notas
let movio = 0; for (const t of ['wheel', 'touchmove']) addEventListener(t, () => { movio = Date.now(); }, { passive: true });
function seguir(el) { if (Date.now() - movio < 4000 || tapada()) return; const r = el.getBoundingClientRect(), alto = innerHeight - 130; if (r.top < 60 || r.bottom > alto) scrollBy({ top: r.top - Math.max(70, alto * 0.22), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
(function bucle() { if (toca.sonando) cuadro(); requestAnimationFrame(bucle); })();
const boton = () => { $('tocar').classList.toggle('suena', toca.sonando); $('tocar').setAttribute('aria-label', toca.sonando ? 'Pausar' : 'Tocar'); };
async function play() {
  if (toca.sonando) { toca.pausar(); boton(); cuadro(true); return; }
  $('tocar').classList.add('espera'); try { pistas(); await toca.tocar(); } catch (e) { console.error(e); $('aviso').hidden = false; $('aviso').classList.remove('dato'); $('aviso').textContent = 'No pude cargar los sonidos. Revisa tu conexión y toca otra vez.'; } $('tocar').classList.remove('espera'); boton();
}
toca.alAcabar = () => { boton(); cuadro(true); };

// ---------- corregir ----------
const FIG = { whole: 'Redonda', half: 'Blanca', quarter: 'Negra', eighth: 'Corchea', '16th': 'Semicorchea' };
$('figuras').innerHTML = Object.entries(FIG).map(([k, n], i) => `<button type="button" data-f="${k}" aria-label="${n}" title="${n}">${figura(i)}</button>`).join('') + '<button type="button" data-f="puntillo" aria-label="Puntillo" title="Puntillo"><svg viewBox="0 0 18 26" aria-hidden="true"><circle cx="9" cy="20" r="2.6" stroke="none"/></svg></button>';
function marcarElegida() { document.querySelectorAll('g.elegida').forEach(g => g.classList.remove('elegida')); document.getElementById(E.elegida)?.classList.add('elegida'); }
function elegirNota(id) {
  if (!E.part.nota(id)) return; if (toca.sonando) { toca.pausar(); boton(); } E.elegida = id; marcarElegida(); $('editor').hidden = false;
  const e = E.part.nota(id), t = e.querySelector('type')?.textContent, pt = !!e.querySelector('dot'); $('e-que').textContent = `${E.part.describir(id)}, compás ${E.part.compasDe(id) + 1}`;
  $('figuras').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === 'puntillo' ? pt : b.dataset.f === t)); const v = E.comp.eventos.find(x => x.ids.includes(id)); if (v) toca.probar(v.pista, v.midi, v.golpeado).catch(() => {});
}
function cerrarEditor() { E.elegida = null; $('editor').hidden = true; marcarElegida(); }
async function corregir(que) {
  const id = E.elegida, P = E.part; let nuevo = id;
  if (que === 'deshacer') { if (!P.deshacer()) return; } else if (!id) return;
  else if (que === 'sube') P.mover(id, 1); else if (que === 'baja') P.mover(id, -1); else if (que === 'borrar') nuevo = P.borrar(id); else if (que === 'mas') nuevo = P.agregar(id) || id;
  else if (FIG[que] || que === 'puntillo') { const e = P.nota(id), t = e.querySelector('type')?.textContent || 'quarter', pt = !!e.querySelector('dot'); que === 'puntillo' ? P.duracion(id, t, !pt) : P.duracion(id, que, false); }
  else P.alterar(id, +que);
  compilar(); const y = scrollY; await pintarNotas(); scrollTo(0, y); if (nuevo && P.nota(nuevo)) elegirNota(nuevo); else cerrarEditor(); guardarLocal();
}

// ---------- guardar ----------
const bd = () => new Promise((a, b) => { const r = indexedDB.open('lector-de-partituras', 1); r.onupgradeneeded = () => r.result.createObjectStore('d'); r.onsuccess = () => a(r.result); r.onerror = () => b(r.error); });
let espera; function guardarLocal() { clearTimeout(espera); espera = setTimeout(async () => { try { const d = await bd(), t = d.transaction('d', 'readwrite'); t.objectStore('d').put({ xml: E.part.xml(), fotos: E.fotos, filas: E.filas, bpm: E.bpm, titulo: E.titulo, origen: E.origen, pdf: E.pdf, marcos: E.marcos, juntas: E.juntas }, 'ultima'); } catch { /* sin memoria local */ } }, 400); }
const ultima = async () => { try { const d = await bd(); return await new Promise(a => { const r = d.transaction('d').objectStore('d').get('ultima'); r.onsuccess = () => a(r.result); r.onerror = () => a(null); }); } catch { return null; } };
async function descargar() {
  const w = E.part.doc.querySelector('work-title'); if (w) w.textContent = E.titulo; const nombre = (E.titulo || 'partitura').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) + '.musicxml', datos = E.part.xml();
  try { const des = window.claude?.use && await window.claude.use('downloads'); if (des) { await des.save({ filename: nombre, data: datos }); return; } } catch { return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([datos], { type: 'application/vnd.recordare.musicxml+xml' })); a.download = nombre; a.click();
}

// ---------- botones ----------
for (const id of ['archivo', 'camara', 'agregar', 'otra-foto']) $(id).onchange = e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) elegir(fs); };
$('leer').onclick = leer; $('todas').onclick = () => { const t = previas.some(p => !p.si && !p.rota); previas.forEach(p => { if (p.pdf) p.si = t && !p.rota; }); pintarPrevias(); };
$('saltar').onclick = () => { toca.ir(+$('silencio').dataset.t); $('silencio').hidden = true; if (!toca.sonando) play(); else cuadro(true); };
$('cancelar').onclick = () => { soltarPrevias(); callarError(); pantalla('inicio'); }; $('parar').onclick = () => { turno++; soltarPantalla(); pantalla(previas.length ? 'previa' : 'inicio'); lector?.cerrar(); lector = null; };
$('inicio').onclick = $('otra').onclick = () => { if (!$('p-leyendo').hidden) $('parar').click(); soltarPrevias(); callarError(); pantalla('inicio'); $('seguir').hidden = !E.part; };
$('guardar').title = 'Guarda un archivo MusicXML, que se abre en MuseScore y otros programas'; $('guardar').onclick = descargar;
$('seguir').onclick = async () => { if (E.part) { pantalla('tocar'); cuadro(true); return; } const u = await ultima(); if (u) abrir(u); };
$('ejemplo').onclick = async () => { const r = await (await fetch(new URL('ejemplo/ejemplo.json', raiz))).json(); await abrir({ res: [r], fotos: [new URL('ejemplo/ejemplo.jpg', raiz).href] }); };
$('v-notas').onclick = () => vista('notas'); $('v-foto').onclick = () => vista('foto'); $('v-panel').onclick = () => vista('panel'); $('tocar').onclick = play;
$('todos').onclick = () => { for (const f of E.filas) f.solo = f.callada = false; pistas(); toca.volumenes(); pintarFilas(); guardarLocal(); };
$('fotos').onclick = e => { // tocar un compás sobre el PDF lleva la música ahí
  const s = e.target.closest('.pagina')?.querySelector('svg'); if (!s || !E.marcos) return; const r = s.getBoundingClientRect(), k = s.viewBox.baseVal.width / r.width, x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k, g = [...document.querySelectorAll('.pagina svg')].indexOf(s);
  const i = E.marcos.findIndex(m => m.some(([p, a, b, w, h]) => p === g && x >= a && x <= a + w && y >= b && y <= b + h)), c = E.comp.compases.find(c => c.i === i); if (c) { toca.ir(c.t); cuadro(true); }
};
$('titulo').oninput = e => { E.titulo = e.target.value; guardarLocal(); };
$('tiempo').onpointerdown = () => { arrastra = true; }; $('tiempo').oninput = e => { if (!E.comp) return; const q = e.target.value / 1000 * E.comp.total; toca.ir(q); cuadro(true); }; $('tiempo').onchange = $('tiempo').onpointerup = () => { arrastra = false; };
const ponerBpm = v => { const u = E.comp?.pulso || 1; E.bpm = Math.max(20, Math.min(300, Math.round(v) || 90)) * u; verBpm(); toca.velocidad(E.bpm, 1); reloj(); guardarLocal(); };
$('bpm').onchange = e => ponerBpm(+e.target.value); $('t-menos').onclick = () => ponerBpm(+$('bpm').value - 5); $('t-mas').onclick = () => ponerBpm(+$('bpm').value + 5);
$('repetir').onchange = () => { const s = toca.sonando; if (s) toca.pausar(); toca.pos = 0; compilar(); cuadro(true); if (s) play(); }; $('metronomo').onchange = e => { toca.click = e.target.checked; };
$('partitura').onclick = e => { const n = e.target.closest('g.note, g.rest, g.mRest'); if (n && E.part.nota(n.id)) return elegirNota(n.id); const r = e.target.closest('g.measure')?.querySelector('rect.toque'); if (r) { cerrarEditor(); const c = E.comp.compases.find(x => x.i === +r.dataset.c); if (c) { toca.ir(c.t); cuadro(true); } } };
$('editor').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.id === 'e-cerrar') return cerrarEditor(); corregir(b.dataset.e || b.dataset.f); };
addEventListener('keydown', e => {
  if ($('p-tocar').hidden || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range') return;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); play(); } else if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); corregir('deshacer'); }
  else if (E.elegida && e.key === 'ArrowUp') { e.preventDefault(); corregir('sube'); } else if (E.elegida && e.key === 'ArrowDown') { e.preventDefault(); corregir('baja'); } else if (E.elegida && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); corregir('borrar'); } else if (e.key === 'Escape') cerrarEditor();
});
for (const t of ['dragover', 'drop']) addEventListener(t, e => { if (!e.dataTransfer?.types.includes('Files')) return; e.preventDefault(); if (t === 'drop' && $('p-leyendo').hidden) elegir(e.dataTransfer.files); });
addEventListener('paste', e => { const fs = [...e.clipboardData?.files || []]; if (fs.length && $('p-leyendo').hidden) { e.preventDefault(); elegir(fs); } });
let anchoAntes = innerWidth, mt; addEventListener('resize', () => { if (Math.abs(innerWidth - anchoAntes) < 40 || $('p-tocar').hidden) return; anchoAntes = innerWidth; clearTimeout(mt); mt = setTimeout(pintarNotas, 250); });

// ---------- como aplicación ----------
const instalada = matchMedia('(display-mode: standalone)').matches || !!navigator.standalone, desde = Date.now(); let invitar = null;
$('entrada').onclick = () => document.documentElement.classList.remove('entra'); $('entrada').onanimationend = e => { if (e.animationName === 'sale') $('entrada').onclick(); };
addEventListener('beforeinstallprompt', e => { e.preventDefault(); invitar = e; $('instalar').hidden = false; }); addEventListener('appinstalled', () => { invitar = null; $('instalar').hidden = true; });
$('instalar').onclick = async () => { const i = invitar; invitar = null; $('instalar').hidden = true; await i?.prompt(); };
if (instalada) navigator.storage?.persist?.().catch(() => {}); // que el celular no borre el lector ya bajado
if (navigator.serviceWorker && document.querySelector('link[rel=manifest]')) addEventListener('load', () => { navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(console.warn); });
// Ya instalada, va guardando de a poco lo que falta para abrir, leer PDF y tocar sin internet: unos 16 MB. Los 140 MB de leer fotos bajan recién al leer la primera
async function guardarParaSinRed() {
  if (navigator.connection?.saveData || !navigator.onLine) return; await navigator.serviceWorker.ready;
  const rutas = ['verovio/verovio.mjs', 'verovio/verovio-module.mjs', 'spessasynth/spessasynth.js', 'spessasynth/spessasynth_processor.min.js', 'pdfjs/pdf.min.mjs', 'pdfjs/pdf.worker.min.mjs', 'pdfjs/wasm/qcms_bg.wasm'].map(r => 'vendor/' + r).concat([...new Set(INSTRUMENTOS.map(i => i.gm))].map(g => `sonidos/${g}.sf3`));
  for (const r of rutas) { const u = new URL(r, raiz).href; if (!await caches.match(u)) await (await fetch(u)).arrayBuffer(); }
}
if (instalada && navigator.serviceWorker) setTimeout(() => guardarParaSinRed().catch(() => {}), 6000);
// Una aplicación puede quedar abierta días: si vuelve al inicio después de un rato, se carga de nuevo para traer lo último
document.addEventListener('visibilitychange', () => { if (instalada && !document.hidden && !$('p-inicio').hidden && navigator.onLine && Date.now() - desde > 3 * 3600e3) location.reload(); });
document.body.dataset.pantalla = 'inicio'; ultima().then(u => { $('seguir').hidden = !u; });
Object.assign(window, { lectorDePartituras: { E, toca, abrir } });
