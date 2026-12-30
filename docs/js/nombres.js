// De las palabras impresas en la partitura saca instrumentos, tempo y título.
import { INSTRUMENTOS, porId } from './instrumentos.js';

export const limpiar = t => t.replace(/♭/g, 'b').replace(/♯|#/g, ' sostenido ').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// distancia de edición, para perdonar letras mal leídas
function distancia(a, b, tope) {
  if (Math.abs(a.length - b.length) > tope) return 99;
  let f = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let ant = f[0]; f[0] = i;
    for (let j = 1; j <= b.length; j++) { const x = f[j]; f[j] = Math.min(x + 1, f[j - 1] + 1, ant + (a[i - 1] !== b[j - 1])); ant = x; }
  }
  return f[b.length];
}
const ALIAS = INSTRUMENTOS.flatMap(i => i.n.split('|').map(a => ({ a, id: i.id, k: a.split(' ').length }))).sort((x, y) => y.a.length - x.a.length);

// Afinaciones: "in Bb", "en Si b", "in La"... → semitonos respecto a do
const NOTAS = { c: 0, do: 0, d: 2, re: 2, e: 4, mi: 4, f: 5, fa: 5, g: 7, sol: 7, a: 9, la: 9, b: 11, h: 11, si: 11 };
const ALEMAN = { es: 3, as: 8, des: 1, ges: 6 };
function afinacion(t, id) {
  const al = t.match(/\bin (es|as|des|ges)\b/);
  const m = al ? [0, al[1]] : t.match(/\b(?:in|en|em)\s+(sol|do|re|mi|fa|la|si|[a-h])\s?(b|es|flat|bemol|sostenido|sharp)?\b/) || t.match(/^(si|mi|la|[a-h])\s?(b|flat|bemol)\s/) || t.match(/\b([a-h])\s?(b|flat)$/);
  if (!m) return null;
  let s = al ? ALEMAN[al[1]] : NOTAS[m[1]]; if (s === undefined) return null;
  if (m[2]) s += /sost|sharp/.test(m[2]) ? 1 : -1;
  else if (m[1] === 'b' && /klar|horn|trompet/.test(t)) s = 10; // en alemán, B es si bemol
  s = (s + 12) % 12;
  if (id === 'quena') return 0; // «en Sol» dice su tamaño; se escribe como suena
  if (id === 'corno') return s === 0 ? -12 : s - 12;                       // el corno suena por debajo
  if (id === 'clarinete' || id === 'trompeta') return s === 0 ? 0 : s > 5 ? s - 12 : s; // en re y mi♭ suenan arriba
  if (id.startsWith('saxo') || id === 'clarinete-bajo') return porId[id].tr;
  return s === 0 ? 0 : s - 12;
}

export function reconocer(texto) {
  const sin = texto.replace(/\([^)]*\)?/g, ' '); if (sin !== texto && limpiar(sin)) { const r = reconocer(sin); if (r) return r; } // «Quena en Sol (o flauta)» es una quena
  const t = limpiar(texto); if (!t) return null;
  const per = t.match(/^perc(?:usion|ussion|ussioni)?\s+(?:\d+\s+)?(\D.*)$/); if (per) { const r = reconocer(per[1]); if (r) return { ...r, num: '' }; } // «Percusión 3: caja»
  const sinClave = t.replace(/\b(?:in|en|em)\s+(sol|do|re|mi|fa|la|si|[a-h])\s?(b|es|flat|bemol|sostenido|sharp)?\b/, ' ').replace(/^(si|mi|la|[a-h])\s?(b|flat|bemol)\s/, ' ').replace(/\b[a-h]\s?(b|flat)$/, ' ');
  const pal = sinClave.split(' ').filter(p => p && !/^(\d+|i{1,3}|iv|vi{0,3}|solo|soli|div|1st|2nd|3rd|er|do|y|and|et|e|und)$/.test(p) || p === 'e');
  const junto = pal.join(' '); if (!junto) return null;
  let mejor = null;
  for (const { a, id, k } of ALIAS) {
    if (a.length === 1) { if (junto === a) mejor ??= { id, p: 0.6 }; continue; }
    for (let i = 0; i + k <= pal.length; i++) {
      const trozo = pal.slice(i, i + k).join(' '), tope = a.length >= 9 ? 2 : a.length >= 5 ? 1 : 0;
      const d = trozo === a ? 0 : tope ? distancia(trozo, a, tope) : 99;
      if (d <= tope) { const p = 1 - d * 0.15 + a.length * 0.01 + k * 0.05; if (!mejor || p > mejor.p) mejor = { id, p }; }
    }
  }
  if (!mejor) return null;
  const af = afinacion(t, mejor.id), num = (t.match(/\b(\d|i{1,3}|iv)(?:(?<=\d)(?:st|nd|rd|th|er|ro|ra|do|da))?\b/) || [])[1];
  return { id: mejor.id, tr: af ?? porId[mejor.id].tr ?? 0, num: num ? ({ i: '1', ii: '2', iii: '3', iv: '4' }[num] || num) : '' };
}

const TEMPOS = { grave: 44, largo: 50, larghetto: 62, lento: 54, langsam: 58, adagio: 68, adagietto: 72, ruhig: 72, andante: 80, andantino: 88, maestoso: 84, 'mässig': 96, massig: 96, moderato: 104, allegretto: 112, allegro: 128, animato: 126, lebhaft: 130, con: 0, vivo: 144, vivace: 150, schnell: 144, rasch: 140, presto: 176, prestissimo: 196, marcha: 116, march: 116, marcia: 116 };
export function tempoDe(renglones) {
  for (const { t } of renglones) {
    const m = t.match(/[=＝]\s*(?:ca?\.?\s*)?(\d{2,3})\b/); if (m && +m[1] >= 30 && +m[1] <= 260) return { bpm: +m[1], de: 'número' };
  }
  for (const { t, conf } of renglones) { const m = t.match(/^\W*(\d{2,3})\W*$/); if (m && conf > 0.9 && +m[1] >= 40 && +m[1] <= 220) return { bpm: +m[1], de: 'número' }; }
  let r = null;
  for (const { t } of renglones) for (const p of limpiar(t).split(' ')) {
    const k = TEMPOS[p] ? p : Object.keys(TEMPOS).find(q => q.length > 5 && distancia(p, q, 1) <= 1);
    if (k && TEMPOS[k]) r ??= { bpm: TEMPOS[k], de: p };
  }
  return r;
}
export function tituloDe(renglones) {
  const c = renglones.filter(r => (r.t.match(/\p{L}/gu) || []).length >= 4 && r.conf > 0.75 && !/copyright|=|©|public domain|www\./i.test(r.t) && !(limpiar(r.t).split(' ').length < 3 && reconocer(r.t)) && !(limpiar(r.t).split(' ').length < 3 && limpiar(r.t).split(' ').some(p => TEMPOS[p])));
  c.sort((a, b) => (b.alto - Math.abs(b.x - 0.5) * 2) - (a.alto - Math.abs(a.x - 0.5) * 2));
  return c[0] && c[0].alto > 1.3 ? c[0].t : '';
}

// El instrumento escrito como encabezado («Violines I», «Quena en Sol»): empieza el renglón y va a la izquierda
export function encabezado(renglones) {
  const c = renglones.filter(r => r.x < 0.5 && r.conf > 0.7 && limpiar(r.t.replace(/\([^)]*\)?/g, ' ')).split(' ').length <= (/^\s*perc/i.test(r.t) ? 12 : 6) && reconocer(limpiar(r.t).split(' ')[0].length > 2 ? r.t.trim().split(/\s+/)[0] : ''));
  return c.sort((a, b) => b.alto - a.alto)[0]?.t || '';
}
// «Platillo y caja», «Sonajas y tambores»: los instrumentos de percusión que comparten un pentagrama
export const percusiones = t => [...new Set(t.replace(/\([^)]*\)?/g, ' ').replace(/^\s*perc[^:]*:/i, '').split(/\s+[ye]\s+|[\/,:;+&]|\s+and\s+/).map(x => reconocer(x)?.id).filter(id => porId[id]?.per))];
