// Abre un PDF y convierte en imagen solo las páginas que se van a leer.
import { analizar } from './simbolos.js';
const base = new URL('../vendor/pdfjs/', import.meta.url);
let carga = null;
const libreria = () => carga ??= import(new URL('pdf.min.mjs', base).href).then(m => { m.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', base).href; return m; }).catch(e => { carga = null; throw e; });
const falla = (codigo, e) => Object.assign(new Error(e?.message || codigo), { codigo });

export async function abrirPdf(archivo) {
  const lib = await libreria(), data = new Uint8Array(await archivo.arrayBuffer()); let doc;
  try {
    doc = await lib.getDocument({ data, wasmUrl: new URL('wasm/', base).href, standardFontDataUrl: new URL('standard_fonts/', base).href, verbosity: 0 }).promise;
  } catch (e) { throw falla(e.name === 'PasswordException' ? 'pdf_clave' : /InvalidPDF|MissingPDF|UnexpectedResponse|Format/.test(e.name) ? 'pdf_danado' : 'pdf_error', e); }
  if (!doc.numPages) throw falla('pdf_danado');
  return new Pdf(doc, lib.OPS);
}

class Pdf {
  constructor(doc, OPS) { this.doc = doc; this.paginas = doc.numPages; this.OPS = OPS; }
  // Las notas tal como las trae el PDF; null si la página es una foto, un escaneo o puro texto
  async simbolos(n) { const pg = await this.doc.getPage(n); try { return await analizar(pg, this.OPS); } catch (e) { console.error(e); return null; } }
  // La página n (desde 1) dibujada con el ancho pedido, en puntos de imagen
  async dibujar(n, ancho, tope = 12e6) {
    const pg = await this.doc.getPage(n), uno = pg.getViewport({ scale: 1 }), k = Math.min(ancho / uno.width, Math.sqrt(tope / (uno.width * uno.height)));
    const v = pg.getViewport({ scale: k }), c = document.createElement('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height);
    const g = c.getContext('2d', { willReadFrequently: ancho < 1200 }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvas: c, canvasContext: g, viewport: v, background: '#fff' }).promise; pg.cleanup(); return c;
  }
  async letras(n) { const pg = await this.doc.getPage(n), t = await pg.getTextContent(); return t.items.reduce((s, x) => s + (x.str || '').replace(/[^\p{L}]/gu, '').length, 0); }
  cerrar() { this.doc.destroy?.().catch?.(() => {}); }
}

// Cuántos pentagramas se ven: grupos de cinco rayas largas a la misma distancia. Sirve para separar las páginas de puro texto
export function contarPentagramas(lienzo) {
  const w = lienzo.width, h = lienzo.height, d = lienzo.getContext('2d').getImageData(0, 0, w, h).data, rayas = [];
  for (let y = 0; y < h; y++) {
    let mejor = 0, va = 0, hueco = 0; // el tramo oscuro más largo de la fila, perdonando cortes cortos
    for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (d[i] + d[i + 1] + d[i + 2] < 600) { va += 1 + hueco; hueco = 0; if (va > mejor) mejor = va; } else if (++hueco > 3) { va = 0; hueco = 0; } }
    if (mejor > w * 0.3) { const u = rayas[rayas.length - 1]; if (u && y - u.fin <= 1) { u.fin = y; } else rayas.push({ ini: y, fin: y }); }
  }
  const ys = rayas.map(r => (r.ini + r.fin) / 2); let n = 0;
  for (let i = 0; i + 4 < ys.length;) { const p = (ys[i + 4] - ys[i]) / 4; if (p >= 2 && p < h / 20 && [1, 2, 3].every(k => Math.abs(ys[i + k] - ys[i] - k * p) < Math.max(1.2, p * 0.25))) { n++; i += 5; } else i++; }
  return n;
}
