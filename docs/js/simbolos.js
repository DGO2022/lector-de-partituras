// Lee un PDF hecho con un programa de partituras (MuseScore, Dorico, Finale nuevo…) sin adivinar nada:
// el PDF trae cada cabeza, silencio, clave y línea como símbolo, y aquí se ordenan en compases y voces.
// Las letras (títulos, ensayos, indicaciones) no son símbolos musicales, así que no estorban.
// Si el PDF es un escaneo o usa una fuente que no se reconoce, `analizar` da null y lee el modelo de imagen.

// ---------- 1. sacar los símbolos y los trazos de la página ----------
const por = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const punto = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const esMusica = u => u >= 0xe000 && u <= 0xf8ff;

async function extraer(pg, OPS) {
  const L = await pg.getOperatorList(), vp = pg.getViewport({ scale: 1 }), pila = [];
  let m = vp.transform, tm = [1, 0, 0, 1, 0, 0], tx = 0, ty = 0, lx = 0, ly = 0, tam = 1, dir = 1, esp = 0, palabra = 0, hs = 1, alza = 0, grosor = 1, fuente = null, lead = 0, modo = 0;
  const fuentes = new Map(), glifos = [], textos = [], h = [], v = [], polis = [], curvas = [], O = OPS; let imagenes = 0;
  const laFuente = id => { if (!fuentes.has(id)) { let f = null; try { const c = id.startsWith('g_') ? pg.commonObjs : pg.objs; f = c.get(id); } catch { /* sin cargar */ } fuentes.set(id, f); } return fuentes.get(id); };
  const seg = (x1, y1, x2, y2, w) => { const dx = Math.abs(x2 - x1), dy = Math.abs(y2 - y1); if (dy < 0.15 || dy < dx * 0.004) h.push({ x1: Math.min(x1, x2), x2: Math.max(x1, x2), y: (y1 + y2) / 2, w }); else if (dx < 0.15 || dx < dy * 0.004) v.push({ x: (x1 + x2) / 2, y1: Math.min(y1, y2), y2: Math.max(y1, y2), w }); };
  for (let k = 0; k < L.fnArray.length; k++) {
    const a = L.argsArray[k];
    switch (L.fnArray[k]) {
      case O.save: pila.push([m, grosor, tam, dir, fuente, esp, palabra, hs, alza, lead, modo]); break;
      case O.restore: if (pila.length) [m, grosor, tam, dir, fuente, esp, palabra, hs, alza, lead, modo] = pila.pop(); break;
      case O.transform: m = por(m, a); break;
      case O.paintFormXObjectBegin: pila.push([m, grosor, tam, dir, fuente, esp, palabra, hs, alza, lead, modo]); if (a[0]) m = por(m, a[0]); break;
      case O.paintFormXObjectEnd: if (pila.length) [m, grosor, tam, dir, fuente, esp, palabra, hs, alza, lead, modo] = pila.pop(); break;
      case O.setLineWidth: grosor = a[0]; break;
      case O.paintImageXObject: case O.paintInlineImageXObject: case O.paintImageMaskXObject: { const [x0, y0] = punto(m, 0, 0), [x1, y1] = punto(m, 1, 1); if (Math.abs((x1 - x0) * (y1 - y0)) > vp.width * vp.height * 0.25) imagenes++; break; }
      case O.beginText: tm = [1, 0, 0, 1, 0, 0]; tx = ty = lx = ly = 0; break;
      case O.setFont: { fuente = laFuente(a[0]); tam = Math.abs(a[1]); dir = a[1] < 0 ? -1 : 1; break; }
      case O.setCharSpacing: esp = a[0]; break;
      case O.setWordSpacing: palabra = a[0]; break;
      case O.setHScale: hs = a[0] / 100; break;
      case O.setTextRise: alza = a[0]; break;
      case O.setLeading: lead = -a[0]; break;
      case O.setTextRenderingMode: modo = a[0]; break;
      case O.setTextMatrix: tm = a.length === 1 ? [...a[0]] : [...a]; tx = ty = lx = ly = 0; break;
      case O.moveText: tx = lx += a[0]; ty = ly += a[1]; break;
      case O.setLeadingMoveText: lead = a[1]; tx = lx += a[0]; ty = ly += a[1]; break;
      case O.nextLine: tx = lx; ty = ly += lead; break;
      case O.showText: {
        const mm = por(m, tm), fm = (fuente?.fontMatrix || [0.001])[0], escala = Math.hypot(mm[2], mm[3]) * tam;
        for (const g of a[0]) {
          if (typeof g === 'number') { tx -= g * tam * hs / 1000 * dir; continue; }
          const ancho = g.width * tam * fm * dir, [x, y] = punto(mm, tx, ty + alza), [x2] = punto(mm, tx + ancho * hs, ty + alza), cs = [...(g.unicode || '')];
          if (modo !== 3 && cs.length) { const u = cs[0].codePointAt(0); if (cs.length === 1 && esMusica(u)) glifos.push({ c: u, x, y, w: x2 - x, t: escala }); else textos.push({ s: g.unicode, x, x2, y, t: escala, f: fuente }); }
          tx += (ancho + (esp + (g.isSpace ? palabra : 0)) * dir) * hs;
        }
        break;
      }
      case O.constructPath: {
        const op = a[0], d = a[1]?.[0]; if (!d || op === O.clip || op === O.endPath) break;
        const trazo = op === O.stroke || op === O.closeStroke || op === O.fillStroke || op === O.eoFillStroke || op === O.closeFillStroke || op === O.closeEOFillStroke, relleno = op !== O.stroke && op !== O.closeStroke;
        const w = grosor * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])); let sub = null; const subs = [];
        for (let i = 0; i < d.length;) {
          const c = d[i++];
          if (c === 0) { subs.push(sub = { p: [punto(m, d[i], d[i + 1])], curva: false, cerrada: false }); i += 2; }
          else if (c === 1) { sub?.p.push(punto(m, d[i], d[i + 1])); i += 2; }
          else if (c === 2) { if (sub) { sub.curva = true; sub.p.push(punto(m, d[i], d[i + 1]), punto(m, d[i + 2], d[i + 3]), punto(m, d[i + 4], d[i + 5])); } i += 6; }
          else if (c === 3) { if (sub) { sub.curva = true; sub.p.push(punto(m, d[i], d[i + 1]), punto(m, d[i + 2], d[i + 3])); } i += 4; }
          else if (c === 4) { if (sub) sub.cerrada = true; } else break;
        }
        for (const s of subs) {
          if (s.curva) { let z = s.p[0], r = s.p[0]; for (const q of s.p) { if (q[0] < z[0]) z = q; if (q[0] > r[0]) r = q; } const ys = s.p.map(q => q[1]); curvas.push({ x1: z[0], y1: z[1], x2: r[0], y2: r[1], arriba: Math.min(...ys), abajo: Math.max(...ys) }); continue; }
          const p = s.p; if (p.length > 3 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.01) { p.pop(); s.cerrada = true; }
          if (relleno && p.length >= 4 && p.length <= 6) {
            const xs = p.map(q => q[0]), ys = p.map(q => q[1]), x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys);
            const recto = p.length === 4 && p.every((q, i) => { const r = p[(i + 1) % 4]; return Math.abs(q[0] - r[0]) < 0.02 || Math.abs(q[1] - r[1]) < 0.02; });
            if (recto && x2 - x1 > 6 * (y2 - y1)) h.push({ x1, x2, y: (y1 + y2) / 2, w: y2 - y1, r: true }); if (recto && y2 - y1 > 2.5 * (x2 - x1)) v.push({ x: (x1 + x2) / 2, y1, y2, w: x2 - x1 });
            polis.push({ p, x1, x2, y1, y2 });
          } else if (trazo) for (let i = 0; i + 1 < p.length + (s.cerrada ? 1 : 0); i++) { const q = p[i], r = p[(i + 1) % p.length]; seg(q[0], q[1], r[0], r[1], w); }
        }
      }
    }
  }
  return { glifos, textos: renglones(textos), h, v, polis, curvas, imagenes, ancho: vp.width, alto: vp.height };
}
// Junta las letras sueltas en renglones de texto
function renglones(ls) {
  const out = []; let r = null;
  for (const l of ls) {
    if (r && Math.abs(l.y - r.y) < r.t * 0.25 && l.x - r.x2 < r.t * 0.9 && l.x - r.x2 > -r.t * 0.6) { if (l.x - r.x2 > r.t * 0.18 && !/\s$/.test(r.s) && l.s !== ' ') r.s += ' '; r.s += l.s; r.x2 = Math.max(r.x2, l.x2); }
    else { r = { s: l.s, x: l.x, x2: l.x2, y: l.y, t: l.t }; out.push(r); }
  }
  for (const o of out) o.s = o.s.normalize('NFKC').replace(/\s+/g, ' ').trim(); return out.filter(o => o.s);
}

// ---------- 2. pentagramas, sistemas y barras ----------
const med = l => { const s = [...l].sort((a, b) => a - b); return s[s.length >> 1]; };
function pentagramas(P) {
  // rayas horizontales seguidas a la misma altura (cada compás puede traer las suyas)
  const filas = []; for (const s of [...P.h].filter(s => s.x2 - s.x1 > 8).sort((a, b) => a.y - b.y || a.x1 - b.x1)) { let f = null; for (let i = filas.length - 1; i >= 0 && s.y - filas[i].y < 0.35; i--) if (Math.abs(filas[i].y - s.y) < 0.35) { f = filas[i]; break; } if (!f) filas.push(f = { y: s.y, t: [] }); f.t.push([s.x1, s.x2, s.w]); }
  const largas = []; for (const f of filas) { f.t.sort((a, b) => a[0] - b[0]); let c = null; for (const [a, b, w] of f.t) { if (c && a - c.x2 < 2) c.x2 = Math.max(c.x2, b); else largas.push(c = { y: f.y, x1: a, x2: b, w }); } }
  const ls = largas.filter(l => l.x2 - l.x1 > 25).sort((a, b) => a.y - b.y), usadas = new Set(), pent = [];
  for (let i = 0; i < ls.length; i++) {
    if (usadas.has(i)) continue; const a = ls[i];
    for (let j = i + 1; j < ls.length && ls[j].y - a.y < 16; j++) {
      const e = ls[j].y - a.y; if (e < 2 || usadas.has(j) || Math.abs(ls[j].x1 - a.x1) > 2 || Math.abs(ls[j].x2 - a.x2) > 2) continue;
      const g = [i, j]; for (let k = 2; k < 5; k++) { const q = ls.findIndex((l, n) => n > j && !usadas.has(n) && Math.abs(l.y - a.y - k * e) < e * 0.08 && Math.abs(l.x1 - a.x1) < 2 && Math.abs(l.x2 - a.x2) < 2); if (q < 0) break; g.push(q); }
      if (g.length === 5) { g.forEach(k => usadas.add(k)); pent.push({ n: 5, x1: a.x1, x2: a.x2, y0: a.y, y1: ls[g[4]].y, e: (ls[g[4]].y - a.y) / 4 }); break; }
    }
  }
  // percusión en una sola línea; en las fuentes musicales el tamaño de letra son 4 espacios
  const perc = P.glifos.filter(g => g.c === 0xe069 || g.c === 0xe06a); if (!pent.length && !perc.length) return []; const e0 = pent.length ? med(pent.map(p => p.e)) : med(perc.map(g => g.t)) / 4;
  ls.forEach((l, i) => { if (!usadas.has(i) && perc.some(g => Math.abs(g.y - l.y) < e0 * 1.2 && g.x > l.x1 - e0 && g.x < l.x1 + 6 * e0) && !pent.some(p => l.y > p.y0 - p.e && l.y < p.y1 + p.e)) pent.push({ n: 1, x1: l.x1, x2: l.x2, y0: l.y, y1: l.y, e: e0 }); });
  return pent.sort((a, b) => a.y0 - b.y0);
}
function sistemas(P, pent) {
  const grupo = pent.map((_, i) => i), raiz = i => grupo[i] === i ? i : grupo[i] = raiz(grupo[i]);
  // la raya que une el sistema puede venir en pedazos que se tocan
  const largas = []; for (const s of [...P.v].sort((a, b) => a.x - b.x || a.y1 - b.y1)) { let u = null; for (let i = largas.length - 1; i >= 0 && s.x - largas[i].x < 0.3; i--) if (s.y1 <= largas[i].y2 + 0.5 && s.y2 >= largas[i].y1 - 0.5) { u = largas[i]; break; } if (u) { u.y1 = Math.min(u.y1, s.y1); u.y2 = Math.max(u.y2, s.y2); } else largas.push({ ...s }); }
  for (const s of largas) { const t = []; pent.forEach((p, i) => { if (s.x > p.x1 - 2 * p.e && s.x < p.x2 + p.e && s.y1 < (p.n === 1 ? p.y0 + p.e : p.y0 + p.e * 0.5) && s.y2 > (p.n === 1 ? p.y0 - p.e : p.y1 - p.e * 0.5)) t.push(i); }); for (const i of t) grupo[raiz(i)] = raiz(t[0]); }
  const m = new Map(); pent.forEach((p, i) => { const r = raiz(i); (m.get(r) || m.set(r, []).get(r)).push(p); });
  return [...m.values()].sort((a, b) => a[0].y0 - b[0].y0);
}
const CABEZAS = new Map([[0xe0a0, 8], [0xe0a1, 8], [0xe0a2, 4], [0xe0a3, 2], [0xe0a4, 1]]);
const cabeza = c => CABEZAS.get(c) ?? (c >= 0xe0a5 && c <= 0xe0b1 ? (c === 0xe0a7 ? 4 : c === 0xe0a8 ? 2 : 1) : c === 0xe0d8 || c === 0xe0dd ? 4 : c === 0xe0d9 || c === 0xe0de ? 2 : c >= 0xe0b2 && c <= 0xe0fa ? 1 : c >= 0xe100 && c <= 0xe10a ? 1 : c === 0xe1d2 ? 4 : c === 0xe1d3 || c === 0xe1d4 ? 2 : c === 0xe1d5 || c === 0xe1d6 ? 1 : null);
const SILENCIOS = { 0xe4e1: 16, 0xe4e2: 8, 0xe4e3: 4, 0xe4e4: 2, 0xe4e5: 1, 0xe4e6: 0.5, 0xe4e7: 0.25, 0xe4e8: 0.125, 0xe4e9: 0.0625, 0xe4ea: 0.03125, 0xe4f1: 1, 0xe4f2: 1, 0xe4f4: 4, 0xe4f5: 2 };
const ALTERA = { 0xe260: -1, 0xe261: 0, 0xe262: 1, 0xe263: 2, 0xe264: -2 };
// clave: [signo, tono de referencia contado en grados desde do0, octava]
const CLAVES = { 0xe050: ['G', 32, 0], 0xe051: ['G', 32, -2], 0xe052: ['G', 32, -1], 0xe053: ['G', 32, 1], 0xe054: ['G', 32, 2], 0xe07a: ['G', 32, 0], 0xe05c: ['C', 28, 0], 0xe05d: ['C', 28, -1], 0xe07b: ['C', 28, 0], 0xe062: ['F', 24, 0], 0xe063: ['F', 24, -2], 0xe064: ['F', 24, -1], 0xe065: ['F', 24, 1], 0xe066: ['F', 24, 2], 0xe07c: ['F', 24, 0], 0xe069: ['percussion', 34, 0], 0xe06a: ['percussion', 34, 0] };
const DINAMICAS = { 0xe520: 'p', 0xe521: 'm', 0xe522: 'f', 0xe523: 'r', 0xe524: 's', 0xe525: 'z', 0xe526: 'n', 0xe527: 'pppppp', 0xe528: 'ppppp', 0xe529: 'pppp', 0xe52a: 'ppp', 0xe52b: 'pp', 0xe52c: 'mp', 0xe52d: 'mf', 0xe52e: 'pf', 0xe52f: 'ff', 0xe530: 'fff', 0xe531: 'ffff', 0xe534: 'fp', 0xe535: 'fz', 0xe536: 'sf', 0xe537: 'sfp', 0xe539: 'sfz', 0xe53b: 'sffz' };

// Barras del sistema: rayas verticales que cruzan casi todos los pentagramas en el mismo sitio
function barras(P, sis, cabezas) {
  const e = sis[0].e, x0 = Math.min(...sis.map(p => p.x1)), cand = [];
  sis.forEach((p, i) => { for (const s of P.v) {
    if (s.x < x0 + 1.2 * e || s.x > p.x2 + e) continue;
    const cubre = p.n === 1 ? s.y1 < p.y0 - p.e * 0.6 && s.y2 > p.y0 + p.e * 0.6 : s.y1 < p.y0 + p.e * 0.2 && s.y2 > p.y1 - p.e * 0.2; if (!cubre) continue;
    if (cabezas.some(c => c.y > s.y1 - p.e * 0.6 && c.y < s.y2 + p.e * 0.6 && (Math.abs(s.x - c.x) < p.e * 0.18 || Math.abs(s.x - c.x - c.w) < p.e * 0.18) && c.pent === p)) continue; // es una plica
    cand.push({ x: s.x, i, w: s.w });
  } });
  cand.sort((a, b) => a.x - b.x); const g = []; for (const c of cand) { const u = g[g.length - 1]; if (u && c.x - u.x2 < e * 1.4) { u.x2 = Math.max(u.x2, c.x); u.de.add(c.i); u.w = Math.max(u.w, c.w); u.xs.push(c.x); } else g.push({ x1: c.x, x2: c.x, de: new Set([c.i]), w: c.w, xs: [c.x] }); }
  return g.filter(b => b.de.size >= Math.max(1, sis.length * 0.6)).map(b => ({ x1: b.x1, x2: b.x2, w: b.w, doble: b.x2 - b.x1 > e * 0.2 }));
}

// ---------- 3. una página: sistemas → pentagramas → compases con sus acordes ----------
function leerPagina(P) {
  const pent = pentagramas(P); if (!pent.length) return null;
  const buenos = P.glifos.filter(g => cabeza(g.c) !== null).length, sis = sistemas(P, pent), salida = [];
  const cabezas = P.glifos.filter(g => cabeza(g.c) !== null).map(g => ({ ...g, val: cabeza(g.c) }));
  // Cada cabeza va al pentagrama que le corresponde: el más cercano, salvo que las líneas adicionales digan otra cosa
  const cortas = P.h.filter(s => s.x2 - s.x1 < 22);
  const adicionales = (g, p) => { if (p.n === 1) return Math.abs(g.y - p.y0) < 4 * p.e ? 1 : 0; const arriba = g.y < p.y0, borde = arriba ? p.y0 : p.y1, n = Math.floor((arriba ? borde - g.y : g.y - borde) / p.e + 0.1); if (n <= 0) return 1; let hay = 0; for (let k = 1; k <= n; k++) { const y = arriba ? borde - k * p.e : borde + k * p.e; if (cortas.some(s => Math.abs(s.y - y) < p.e * 0.15 && s.x1 < g.x + g.w * 0.8 && s.x2 > g.x + g.w * 0.2)) hay++; } return hay / n; };
  const lejos = (y, p) => y < p.y0 ? (p.y0 - y) / p.e : y > p.y1 ? (y - p.y1) / p.e : 0;
  const cercano = (y, x) => { let m = null, d = 1e9; for (const p of pent) { if (x !== undefined && (x < p.x1 - 3 * p.e || x > p.x2 + 3 * p.e)) continue; const q = lejos(y, p); if (q < d) { d = q; m = p; } } return m; };
  for (const g of cabezas) { const c = pent.filter(p => g.x > p.x1 - p.e && g.x < p.x2 + p.e).map(p => ({ p, d: lejos(g.y, p) })).sort((a, b) => a.d - b.d).slice(0, 2); g.pent = c[0]?.p || null; if (c.length > 1 && c[0].d > 0.6 && c[1].d < 9 && adicionales(g, c[0].p) < 0.99 && adicionales(g, c[1].p) > 0.99) g.pent = c[1].p; }
  for (const p of pent) { const q = cabezas.filter(g => g.pent === p); p.t0 = q.length ? med(q.map(g => g.t)) : null; }
  const t0 = med(cabezas.length ? cabezas.map(g => g.t) : [1]), chica = g => g.t < med(cabezas.filter(q => q.pent === g.pent).map(q => q.t)) * 0.8 && g.t < t0 * 0.95;

  for (const S of sis) {
    const bs = barras(P, S, cabezas), x0 = Math.min(...S.map(p => p.x1)), xf = Math.max(...S.map(p => p.x2)), e = med(S.map(p => p.e)), tramos = []; let a = x0;
    for (const b of bs) { tramos.push({ a, b: b.x1, fin: b }); a = b.x2; }
    const cola = cabezas.some(g => S.includes(g.pent) && g.x > a) || P.glifos.some(g => SILENCIOS[g.c] && g.x > a && g.x < xf && S.includes(cercano(g.y, g.x)));
    if (xf - a > 3 * e && cola) tramos.push({ a, b: xf + e, fin: null });
    // repeticiones y casillas
    const arriba = S[0], enSis = y => y > S[0].y0 - 14 * e && y < S[S.length - 1].y1 + 6 * e;
    tramos.forEach((t, i) => {
      const pts = P.glifos.filter(g => (g.c === 0xe043 || g.c === 0xe044) && enSis(g.y)), izq = i ? tramos[i - 1].fin : null;
      if (t.fin && (pts.some(g => g.x < t.fin.x1 + 0.1 * e && g.x > t.fin.x1 - 2 * e) || P.glifos.some(g => g.c === 0xe041 && Math.abs(g.x - t.fin.x1) < 2 * e && enSis(g.y)))) t.repFin = true;
      if (pts.some(g => izq ? g.x > izq.x2 - 0.1 * e && g.x < izq.x2 + 1.6 * e : false)) t.repIni = true;
      // repetición al empezar el renglón: puntos después de la clave, con barra gruesa
      if (!izq && pts.some(g => g.x > t.a && g.x < t.a + (t.b - t.a) * 0.6)) t.repIni = true;
    });
    for (const s of P.h) if (s.y < arriba.y0 - 0.8 * e && s.y > arriba.y0 - 13 * e && s.x2 - s.x1 > 4 * e) {
      const gancho = P.v.some(q => Math.abs(q.x - s.x1) < 0.4 * e && Math.abs(q.y1 - s.y) < 0.5 * e && q.y2 - q.y1 > 0.8 * e && q.y2 - q.y1 < 5 * e); if (!gancho) continue;
      const n = P.textos.find(q => q.x > s.x1 - e && q.x < s.x1 + 4 * e && q.y > s.y && q.y < s.y + 4 * e && /^\s*\d[\d,.\s-]*$/.test(q.s)); if (!n) continue;
      const ns = n.s.match(/\d/g).map(Number); tramos.forEach(t => { const c = (t.a + t.b) / 2; if (c > s.x1 && c < s.x2) { t.casilla = ns; } });
    }
    // clave y armadura antes de una barra de repetición no son un compás: se juntan con el siguiente
    for (let i = 0; i + 1 < tramos.length; i++) {
      const t = tramos[i], hay = cabezas.some(g => S.includes(g.pent) && g.x > t.a && g.x < t.b) || P.glifos.some(g => g.x > t.a && g.x < t.b && (SILENCIOS[g.c] || g.c >= 0xe4ee && g.c <= 0xe4f0 || g.c === 0xe500) && S.includes(cercano(g.y, g.x))) || S.some(p => P.polis.some(b => b.x1 > t.a && b.x2 < t.b + e && b.x2 - b.x1 > 3 * e && b.y1 > p.y0 - e && b.y2 < p.y1 + e) || P.h.some(s => s.w > 0.4 * e && s.x1 > t.a && s.x2 < t.b + e && s.y > p.y0 - e && s.y < p.y1 + e));
      if (hay || !(P.glifos.some(g => g.x > t.a - 0.6 * e && g.x < t.b && (CLAVES[g.c] || ALTERA[g.c] !== undefined || g.c >= 0xe080 && g.c <= 0xe08b) && S.includes(cercano(g.y, g.x))) || t.b - t.a < 3 * e)) continue;
      const u = tramos[i + 1]; u.a = t.a; if (P.glifos.some(g => (g.c === 0xe043 || g.c === 0xe044) && enSis(g.y) && g.x > t.fin.x2 - 0.1 * e && g.x < t.fin.x2 + 1.6 * e)) u.repIni = true; if (t.repIni) u.repIni = true; tramos.splice(i--, 1);
    }
    const pents = S.map(p => { let cl = null; return tramos.map(t => { const c = compas(P, p, t, cabezas.filter(g => g.pent === p && g.x + g.w / 2 > t.a && g.x + g.w / 2 < t.b), cercano, chica, cl); cl = c.claves[c.claves.length - 1] || cl; return c; }); });
    salida.push({ pent: S, e, tramos, pents, x0, y0: S[0].y0, y1: S[S.length - 1].y1 });
  }
  matices(P, salida);
  return { sistemas: salida, cabezas: buenos, pent, ancho: P.ancho, alto: P.alto };
}

// Matices (p, mf, ff…): van debajo de su pentagrama, junto a la nota donde empiezan
function matices(P, sis) {
  const gs = P.glifos.filter(g => DINAMICAS[g.c]).sort((a, b) => a.y - b.y || a.x - b.x), gr = [];
  for (const g of gs) { const u = gr.find(q => Math.abs(q.y - g.y) < 1.5 && g.x - q.x2 < 4 && g.x - q.x2 > -3); if (u) { u.s += DINAMICAS[g.c]; u.x2 = g.x + g.w; } else gr.push({ s: DINAMICAS[g.c], x: g.x, x2: g.x + g.w, y: g.y }); }
  for (const d of gr) {
    let m = null; for (const S of sis) S.pent.forEach((p, i) => { const q = d.y > p.y1 ? (d.y - p.y1) / p.e : d.y < p.y0 ? (p.y0 - d.y) / p.e + 5 : 0; if (d.x > p.x1 - p.e && d.x < p.x2 && (!m || q < m.q)) m = { q, S, i }; }); if (!m) continue;
    const e = m.S.e, l = m.S.pents[m.i].flatMap(c => c.sucesos).filter(a => a.hs && !a.chico), xm = (d.x + d.x2) / 2; let b = null; for (const a of l) { const x = Math.abs((a.x + a.der) / 2 - xm); if ((a.x > d.x - 2.5 * e) && (!b || x < b.x)) b = { x, a }; } if (b && b.x < 12 * e) b.a.matiz = d.s;
  }
}

// Lo que hay en un pentagrama entre dos barras
function compas(P, p, t, cabezas, cercano, chica, claveAnt) {
  const e = p.e, dentro = g => g.x > t.a - 0.6 * e && g.x < t.b, mio = g => dentro(g) && cercano(g.y, g.x) === p;
  const gl = P.glifos.filter(g => dentro(g) && g.y > p.y0 - 12 * e && g.y < p.y1 + 12 * e);
  const r = { claves: [], tiempo: null, armadura: null, sucesos: [], dinamicas: [], multi: 0 };
  // plicas
  const plicas = P.v.filter(s => s.x > t.a + 0.2 * e && s.x < t.b - 0.1 * e && s.y2 - s.y1 > 1.2 * e && s.y2 - s.y1 < 40 * e), porPlica = new Map(), sueltas = [];
  for (const g of cabezas) {
    g.ch = chica(g); const k = g.ch ? 0.7 : 1; let hubo = false;
    // plica hacia arriba a la derecha de la cabeza, hacia abajo a la izquierda; si solo cumple una de varias, es esa
    let toca = plicas.filter(s => (Math.abs(s.x - g.x - g.w) < 0.3 * e * k + s.w || Math.abs(s.x - g.x) < 0.3 * e * k + s.w) && g.y > s.y1 - 0.7 * e && g.y < s.y2 + 0.7 * e && g.val < 4);
    if (toca.length > 1) { const nat = toca.filter(s => (g.y - s.y1 > s.y2 - g.y) === (Math.abs(s.x - g.x - g.w) < Math.abs(s.x - g.x))); if (nat.length) toca = nat; const lado = s => Math.min(Math.abs(s.x - g.x - g.w), Math.abs(s.x - g.x)), m = Math.min(...toca.map(lado)); toca = toca.filter(s => lado(s) < m + 0.15 * e); }
    for (const s of toca) { let u = null; for (const q of porPlica.keys()) if (Math.abs(q.x - s.x) < 0.12 * e && q.y1 <= s.y2 && s.y1 <= q.y2) { u = q; break; } if (!u) porPlica.set(u = s, []); else { u.y1 = Math.min(u.y1, s.y1); u.y2 = Math.max(u.y2, s.y2); } if (!porPlica.get(u).includes(g)) porPlica.get(u).push(g); hubo = true; }
    if (!hubo) sueltas.push(g);
  }
  // Un acorde puede tener cabezas a los dos lados de la plica; una cabeza no puede ser de dos plicas pegadas al mismo lado
  const acordes = [];
  for (const [s, hs] of porPlica) {
    hs.sort((a, b) => a.y - b.y); const arr = hs[0].y - s.y1, aba = s.y2 - hs[hs.length - 1].y, sube = arr >= aba, val = Math.min(...hs.map(g => g.val)), libre = sube ? s.y1 : s.y2;
    let n = 0; if (val <= 1) {
      const ys = []; for (const b of P.polis) { if (b.x2 - b.x1 < 0.7 * e || b.x1 > s.x + 0.25 * e || b.x2 < s.x - 0.25 * e) continue; const q = barraDe(b, s.x, e); if (q === null) continue;
        if (b.x2 - b.x1 < 2.2 * e && Math.abs((b.x1 + b.x2) / 2 - s.x) < 0.3 * e) { if (q > s.y1 - 0.5 * e && q < s.y2 + 0.5 * e) (s.trazos ??= new Set()).add(Math.round(q)); continue; } // rayitas de trémolo, no una barra de corcheas
        if (q > s.y1 - 0.5 * e && q < s.y2 + 0.5 * e && (sube ? q < hs[0].y - 0.6 * e : q > hs[hs.length - 1].y + 0.6 * e) && !ys.some(y => Math.abs(y - q) < 0.3 * e)) { ys.push(q); (s.vigas ??= new Set()).add(b); } }
      n = ys.length; if (!n) for (const g of gl) if (g.c >= 0xe240 && g.c <= 0xe24f && Math.abs(g.x - s.x) < 0.5 * e && Math.abs(g.y - libre) < 1.2 * e) n = Math.max(n, ((g.c - 0xe240) >> 1) + 1);
    }
    acordes.push({ s, hs, sube, val: n ? 1 / 2 ** n : val, x: Math.min(...hs.map(g => g.x)), xc: s.x, vigas: s.vigas, trem: s.trazos?.size || undefined, chico: hs.every(g => g.ch) });
  }
  // una cabeza metida en dos plicas del mismo sentido: se queda con la más corta
  for (const g of cabezas) { const de = acordes.filter(a => a.hs.includes(g)); for (const d of [true, false]) { const q = de.filter(a => a.sube === d); if (q.length > 1) { q.sort((a, b) => Math.abs(a.s.x - g.x - (d ? g.w : 0)) - Math.abs(b.s.x - g.x - (d ? g.w : 0))); for (const a of q.slice(1)) a.hs = a.hs.filter(x => x !== g); } } }
  sueltas.sort((a, b) => a.x - b.x || a.y - b.y); let u = null; for (const g of sueltas) { if (u && Math.abs(g.x - u.x0) < 1.5 * e + (g.val >= 4 ? 0.5 * e : 0) && u.val === g.val && u.chico === g.ch) u.hs.push(g); else { u = { hs: [g], sube: null, val: g.val, x: g.x, x0: g.x, chico: g.ch }; acordes.push(u); } u.x = Math.min(u.x, g.x); }
  for (const a of acordes.filter(a => a.hs.length)) { a.hs.sort((x, y) => y.y - x.y); a.x = Math.min(...a.hs.map(g => g.x)); a.der = Math.max(...a.hs.map(g => g.x + g.w)); a.chico = a.hs.every(g => g.ch); r.sucesos.push(a); }
  // silencios
  for (const g of gl) if (SILENCIOS[g.c] && mio(g)) r.sucesos.push({ silencio: true, val: SILENCIOS[g.c], x: g.x, der: g.x + g.w, y: g.y, xm: g.x + g.w / 2, chico: !!p.t0 && g.t < p.t0 * 0.8 });
  r.sucesos.sort((a, b) => a.x - b.x);
  // puntillos
  const pts = gl.filter(g => g.c === 0xe1e7);
  for (const a of r.sucesos) { const ys = a.silencio ? [a.y - 0.5 * e, a.y] : a.hs.map(g => g.y), sig = Math.min(t.b, ...r.sucesos.filter(b => b.x > a.der + 0.2 * e).map(b => b.x)); const xs = []; for (const g of pts) if (g.x > a.der - 0.2 * e && g.x < Math.min(sig, a.der + 2.8 * e) && ys.some(y => Math.abs(g.y - y) < (a.silencio ? 1.2 : 0.75) * e) && !xs.some(x => Math.abs(x - g.x) < 0.3 * e)) xs.push(g.x); a.puntos = xs.length; }
  // en un sistema con dos voces el puntillo de una puede quedar al lado de la otra: vale el de la misma altura
  for (const a of r.sucesos) a.dur = a.val * (2 - 1 / 2 ** a.puntos);

  // claves, armadura y compás
  const prim = Math.min(t.b, ...r.sucesos.map(a => a.x));
  for (const g of gl) if (CLAVES[g.c] && Math.abs(g.y - (p.y0 + p.y1) / 2) < 3.2 * e && cercano(g.y, g.x) === p) r.claves.push({ x: g.x, linea: Math.round((g.y - p.y0) / e), def: CLAVES[g.c] }); // línea contada desde arriba
  r.claves.sort((a, b) => a.x - b.x);
  let cif = gl.filter(g => (g.c >= 0xe080 && g.c <= 0xe08b) && g.y > p.y0 - (p.n === 1 ? 2.6 : 0.6) * e && g.y < p.y1 + (p.n === 1 ? 2.6 : 1.6) * e && g.x < prim + 0.5 * e && !(p.n === 1 && cercano(g.y, g.x) !== p));
  if (p.n === 1 && cif.length) { const x0 = Math.min(...cif.map(g => g.x)); cif = cif.filter(g => g.x < x0 + 2.5 * e); } // el número de un silencio largo va cerca, y no es el compás
  if (cif.length) {
    const com = cif.find(g => g.c === 0xe08a || g.c === 0xe08b); r.xt = Math.min(...cif.map(g => g.x));
    if (com) r.tiempo = com.c === 0xe08a ? [4, 4, 'common'] : [2, 2, 'cut'];
    else { const m = p.n === 1 ? p.y0 : (p.y0 + p.y1) / 2, num = f => +cif.filter(f).sort((a, b) => a.x - b.x).map(g => g.c - 0xe080).join(''); const a = num(g => g.y < m + 0.3 * e), b = num(g => g.y >= m + 0.3 * e); if (a && b) r.tiempo = [a, b]; }
  }
  const alt = gl.filter(g => ALTERA[g.c] !== undefined && g.y > p.y0 - 9 * e && g.y < p.y1 + 9 * e), usadas = new Set();
  // armadura: alteraciones en el orden de siempre (si, mi, la… o fa, do, sol…), antes de la primera nota
  const pegada = g => cabezas.some(h => Math.abs(h.y - g.y) < 0.3 * e && h.x > g.x && h.x - g.x - g.w < 1.1 * e);
  const buscaArmadura = (cv, x1, x2) => {
    if (!cv || cv.def[0] === 'percussion' || p.n !== 5) return null; const letra = g => (((cv.def[1] + Math.round((p.y0 + cv.linea * e - g.y) / (e / 2))) % 7) + 7) % 7;
    const an = alt.filter(g => g.x > x1 && g.x < x2 && !usadas.has(g) && g.y > p.y0 - 1.3 * e && g.y < p.y1 + 1.3 * e && !pegada(g)).sort((a, b) => a.x - b.x), bec = []; let i = 0, prev = null; while (i < an.length && an[i].c === 0xe261) bec.push(an[i++]);
    const c0 = an[i]?.c, orden = c0 === 0xe262 ? SOST : c0 === 0xe260 ? BEM : null; let k = 0; if (orden) for (; i < an.length && k < 7; i++) { if (an[i].c !== c0 || letra(an[i]) !== orden[k] || prev && an[i].x - prev.x > 1.8 * e) break; usadas.add(prev = an[i]); k++; }
    if (k) { bec.forEach(g => usadas.add(g)); return c0 === 0xe262 ? k : -k; }
    if (bec.length && [SOST, BEM].some(o => { const q = bec.map(g => o.indexOf(letra(g))).sort((a, b) => a - b); return q.every((v, j) => !j || v === q[j - 1] + 1); }) && x2 - bec[bec.length - 1].x > 1.6 * e) { bec.forEach(g => usadas.add(g)); return 0; }
    return null;
  };
  const cv = r.claves[0]?.x < prim ? r.claves[0] : claveAnt; r.armadura = buscaArmadura(cv, cv === claveAnt ? t.a - e : cv.x, Math.min(prim, r.xt ?? 1e9));
  // el cambio de armadura puede ir al final del compás anterior, antes de la barra de repetición
  if (r.sucesos.length) r.armaduraSig = buscaArmadura(r.claves[r.claves.length - 1] || claveAnt, Math.max(...r.sucesos.map(a => a.der)) + 0.3 * e, t.b + 2 * e);
  for (const a of r.sucesos) if (a.hs) for (const g of a.hs) { // la alteración más cercana a la izquierda, a la misma altura
    let m = null; for (const q of alt) if (Math.abs(q.y - g.y) < 0.3 * e && q.x < g.x && g.x - q.x - q.w < 4.2 * e && !usadas.has(q) && (!m || q.x > m.x)) m = q;
    if (m) { const libre = !cabezas.some(h => h !== g && !a.hs.includes(h) && Math.abs(h.y - g.y) < 0.6 * e && h.x > m.x && h.x < g.x); const cerca = g.x - m.x - m.w < 1.1 * e || a.hs.length > 1 || a.hs.some(h => Math.abs(h.x - g.x) > 0.3 * e); if (libre && cerca) { g.alt = ALTERA[m.c]; g.dibujada = true; usadas.add(m); } }
  }
  // silencio de varios compases: barra gruesa o silencios antiguos con un número encima
  if (!r.sucesos.some(a => a.hs) ) {
    const nu = gl.filter(g => g.c >= 0xe080 && g.c <= 0xe089 && !(r.tiempo && cif.includes(g)) && g.y < p.y0 - 0.2 * e && g.y > p.y0 - 7 * e && cercano(g.y, g.x) === p).sort((a, b) => a.x - b.x);
    const gruesa = gl.some(g => g.c >= 0xe4ee && g.c <= 0xe4f0) || P.polis.some(b => b.x1 > t.a && b.x2 < t.b + e && b.x2 - b.x1 > 3 * e && b.y1 > p.y0 && b.y2 < p.y1 && b.y2 - b.y1 > 0.4 * e) || P.h.some(s => s.w > 0.4 * e && s.x1 > t.a && s.x2 < t.b + e && s.y > p.y0 && s.y < p.y1);
    if (nu.length && (gruesa || !r.sucesos.length || r.sucesos.length <= 4)) { r.multi = +nu.map(g => g.c - 0xe080).join('') || 0; if (r.multi) r.sucesos = []; }
  }
  // articulaciones y matices
  for (const g of gl) {
    const c = g.c, k = c >= 0xe4a0 && c <= 0xe4a1 ? 'accent' : c >= 0xe4a2 && c <= 0xe4a3 ? 'staccato' : c >= 0xe4a4 && c <= 0xe4a5 ? 'tenuto' : c >= 0xe4a6 && c <= 0xe4a9 ? 'staccatissimo' : c >= 0xe4ac && c <= 0xe4ad ? 'strong-accent' : c >= 0xe4c0 && c <= 0xe4c7 ? 'fermata' : null;
    if (k) { let m = null, d = 1e9; const xm = g.x + g.w / 2; for (const a of r.sucesos) if (a.hs) { const h = a.hs[0], dx = Math.abs(h.x + h.w / 2 - xm), arr = a.hs[a.hs.length - 1].y, aba = a.hs[0].y, dy = g.y < arr ? arr - g.y : g.y - aba; if (dx < 1.1 * e && dy < 9 * e && dy > 0 && dx * 2 + dy < d) { d = dx * 2 + dy; m = a; } } if (m) (m.art ??= new Set()).add(k); }
    if (c >= 0xe220 && c <= 0xe224) for (const a of r.sucesos) if (a.hs && Math.abs((a.s ? a.s.x : a.hs[0].x + a.hs[0].w / 2) - g.x - (a.s ? 0 : g.w / 2)) < 1.2 * e && g.y > Math.min(...a.hs.map(h => h.y), a.s?.y1 ?? 1e9) - 3 * e && g.y < Math.max(...a.hs.map(h => h.y), a.s?.y2 ?? 0) + 3 * e) a.trem = c - 0xe21f;
  }
  return r;
}
// Altura del centro de una viga en x; null si el polígono no parece una viga
function barraDe(b, x, e) {
  const p = b.p, xs = [...p].sort((a, c) => a[0] - c[0]); if (p.length < 4 || p.length > 5) return null;
  const i = xs.slice(0, 2).map(q => q[1]), d = xs.slice(-2).map(q => q[1]), g1 = Math.abs(i[0] - i[1]), g2 = Math.abs(d[0] - d[1]); if (g1 < 0.2 * e || g1 > 0.95 * e || Math.abs(g1 - g2) > 0.25 * e) return null;
  const y1 = (i[0] + i[1]) / 2, y2 = (d[0] + d[1]) / 2, k = Math.max(0, Math.min(1, (x - b.x1) / (b.x2 - b.x1 || 1))); return y1 + (y2 - y1) * k;
}

// ---------- 4. ritmo: cuándo empieza cada acorde ----------
const casi = (a, b, d = 0.02) => Math.abs(a - b) < d;
const PROPORCION = { 2: 3, 3: 2, 4: 3, 5: 4, 6: 4, 7: 4, 9: 8, 10: 8, 11: 8, 12: 8, 13: 8 };
// Tresillos y parientes: un número junto a una viga o entre dos trazos de corchete
function grupillos(P, sis, i, j, c) {
  const p = sis.pent[i], e = p.e, t = sis.tramos[j], ac = c.sucesos.filter(a => !a.chico); if (ac.length < 2) return;
  const nums = []; const y0 = p.y0 - 9 * e, y1 = p.y1 + 9 * e, sirve = (x, y) => x > t.a && x < t.b && y > y0 && y < y1;
  for (const g of P.glifos) if (g.c >= 0xe880 && g.c <= 0xe889 && sirve(g.x, g.y)) { const u = nums[nums.length - 1]; if (u?.gl && Math.abs(u.y - g.y) < 0.3 * e && g.x - u.x2 < 0.5 * e) { u.n = u.n * 10 + g.c - 0xe880; u.x2 = g.x + g.w; } else nums.push({ n: g.c - 0xe880, x1: g.x, x2: g.x + g.w, y: g.y, gl: true }); }
  for (const q of P.textos) if (/^\d{1,2}(:\d)?$/.test(q.s) && sirve((q.x + q.x2) / 2, q.y)) nums.push({ n: parseInt(q.s, 10), x1: q.x, x2: q.x2, y: q.y - q.t * 0.33, tx: true });
  for (const n of nums) {
    if (!PROPORCION[n.n]) continue; const xm = (n.x1 + n.x2) / 2, centro = a => a.silencio ? a.xm : a.s ? (a.x + a.der) / 2 : (a.x + a.der) / 2;
    const iz = P.h.find(s => Math.abs(s.y - n.y) < 1.3 * e && s.x2 <= n.x1 + 0.3 * e && n.x1 - s.x2 < 1.5 * e && s.x2 - s.x1 > 0.3 * e), de = P.h.find(s => Math.abs(s.y - n.y) < 1.3 * e && s.x1 >= n.x2 - 0.3 * e && s.x1 - n.x2 < 1.5 * e && s.x2 - s.x1 > 0.3 * e);
    let ini = null, mejor = null; const cor = iz && de;
    // corridas seguidas de la misma voz que suman n unidades iguales
    const voces = [ac.filter(a => a.silencio || a.sube !== false), ac.filter(a => a.silencio || a.sube !== true), ac];
    for (const v of voces) for (let a = 0; a < v.length; a++) { let s = 0; for (let b = a; b < v.length; b++) { s += v[b].dur; if (v[b].tup) break; if (b === a) continue; if (v[a].tup) break; const u = s / n.n; if (![2, 1, 0.5, 0.25, 0.125, 0.0625].some(z => casi(z, u, 1e-6))) continue;
      const cx = (centro(v[a]) + centro(v[b])) / 2; let d = Math.abs(cx - xm); if (cor) d = Math.abs(v[a].x - iz.x1) * 0.5 + Math.abs(v[b].der - de.x2) * 0.5; else { const run = v.slice(a, b + 1), vig = run.filter(q => q.vigas), pega = (x, y) => x?.vigas && y?.vigas && (([...x.vigas].some(z => y.vigas.has(z))) || juntas(x, y)), une = run.every((q, k) => !k || pega(run[k - 1], q)); d += !une ? 2 * e : pega(v[a - 1], v[a]) || pega(v[b], v[b + 1]) ? 0.7 * e : 0; const ys = vig.flatMap(q => [q.s.y1, q.s.y2]); if (ys.length && Math.min(...ys.map(y => Math.abs(y - n.y))) > 4 * e) d += 3 * e; }
      const minimo = Math.min(...v.slice(a, b + 1).map(q => q.val)); if (u > minimo * 2.01) d += e; if (d < (cor ? 2 : 1.6) * e && (!mejor || d < mejor.d)) mejor = { d, l: v.slice(a, b + 1) }; } }
    if (mejor) { const k = PROPORCION[n.n]; ini = {}; for (const a of mejor.l) { a.tup = [n.n, k, ini]; a.dur = a.dur * k / n.n; } }
  }
}
// Suma si todo fuera una sola voz: lo que empieza en la misma x va junto
// Dos voces que chocan en la misma nota o en la vecina se dibujan una al lado de la otra: empiezan a la vez
const choca = (a, b, e) => a.hs && b.hs && a.sube !== b.sube && b.x - a.der < 0.4 * e && a.hs.some(g => b.hs.some(h => Math.abs(g.y - h.y) < 0.6 * e));
const parejas = cs => cs.every(k => k.l.every(a => casi(a.dur, k.l[0].dur))), suma = cs => cs.reduce((s, k) => s + k.l[0].dur, 0);
function columnas(l, e, nominal) {
  const cs = []; for (const a of l) { const u = cs[cs.length - 1]; if (u && a.x - u.x < 0.9 * e) u.l.push(a); else cs.push({ x: a.x, l: [a] }); }
  if (parejas(cs) && casi(suma(cs), nominal)) return cs;
  const r = []; for (const k of cs) { const u = r[r.length - 1]; if (u && u.l.some(a => k.l.some(b => choca(a, b, e))) && !u.l.some(a => a.hs && k.l.some(b => b.hs && a.sube !== null && a.sube === b.sube))) u.l.push(...k.l); else r.push(k); } return r;
}
function ritmo(P, sis, j, nominal) {
  const mm = sis.pents.map(l => l[j]), e = sis.e; mm.forEach((c, i) => { c.sucesos.forEach(a => { a.dur = a.val * (2 - 1 / 2 ** a.puntos); a.tup = null; }); const l = c.sucesos.filter(a => !a.chico), cs = columnas(l, e, nominal); if (cs.length && parejas(cs) && casi(suma(cs), nominal)) return; grupillos(P, sis, i, j, c); }); // si ya suma justo, un número al lado es digitación o bajo cifrado
  const real = c => c.sucesos.filter(a => !a.chico); let largo = nominal; const sumas = [];
  // grupos raros (13 en el tiempo de 12, 7 en el de 6…): la proporción es la que hace cuadrar el compás
  mm.forEach(c => { const l = real(c), g = new Set(l.filter(a => a.tup).map(a => a.tup[2])); if (g.size !== 1) return; const cs = columnas(l, e, nominal); if (!parejas(cs)) return; const s = suma(cs); if (casi(s, nominal)) return; const d = l.filter(a => a.tup), [n, k] = d[0].tup, du = d.reduce((t, a) => t + a.dur, 0), q = k * (nominal - s + du) / du; if (n > 4 && casi(q, Math.round(q)) && q > n * 0.5 && q < n * 1.6 && Math.round(q) !== n) for (const a of d) { a.dur = a.dur * Math.round(q) / k; a.tup = [n, Math.round(q), a.tup[2]]; } });
  const solo = c => { const l = real(c); return l.length === 1 && l[0].silencio && l[0].val === 4 && !l[0].puntos; };
  mm.forEach(c => { c.suma = null; if (solo(c) || !real(c).length) return; const cs = columnas(real(c), e, nominal); if (parejas(cs)) { c.suma = suma(cs); sumas.push(c.suma); } });
  // tresillos sin número (se escriben solo la primera vez): si sobra tiempo justo por eso, se entiende
  mm.forEach(c => {
    if (c.suma === null || c.suma < nominal + 0.02) return; const l = columnas(real(c), e, nominal).map(k => k.l), falta0 = c.suma - nominal;
    // de todas las maneras de repartir tresillos que hacen cuadrar el compás, la que mejor respeta las barras y los tiempos
    const pega = (x, y) => x?.vigas && y?.vigas && ([...x.vigas].some(z => y.vigas.has(z)) || juntas(x, y)), Z = 96, memo = new Map(), t0 = [0]; l.forEach((k, i) => t0.push(t0[i] + k[0].dur));
    const mejor = (i, q) => { // q: lo que falta quitar, en 1/96 de negra
      if (q === 0) return [0, null]; if (i >= l.length || q < 0) return null; const cl = i * 1e5 + q; if (memo.has(cl)) return memo.get(cl); memo.set(cl, null);
      let m = null; const s0 = mejor(i + 1, q); if (s0) m = [s0[0], i + 1, q, 0];
      if (!l[i][0].tup) for (const n of [2, 3, 4, 5, 6]) {
        const run = l.slice(i, i + n); if (run.length < n || run.some(k => k[0].tup)) break; const s = run.reduce((v, k) => v + k[0].dur, 0), u = [2, 1, 0.5, 0.25, 0.125].find(u => casi(s, 3 * u)); if (!u || run.some(k => k[0].dur > 2 * u + 0.01)) continue;
        const w = Math.round(s / 3 * Z), sig = mejor(i + n, q - w); if (!sig) continue; const t = t0[i] - (falta0 - q / Z), corta = pega(l[i - 1]?.[0], run[0][0]) || pega(run[n - 1][0], l[i + n]?.[0]);
        let c = corta ? 3 : 0; run.forEach((k, z) => { if (z && !pega(run[z - 1][0], k[0])) c += k[0].silencio || run[z - 1][0].silencio ? 0.4 : 1; }); if (!casi(t / (2 * u), Math.round(t / (2 * u)), 0.03)) c += 1; if (!m || sig[0] + c < m[0]) m = [sig[0] + c, i + n, q - w, n];
      }
      memo.set(cl, m); return m;
    };
    let i = 0, q = Math.round(falta0 * Z), m = mejor(0, q); if (!m) return;
    while (q > 0) { const [, i2, q2, n] = m; if (n) { const ini = {}; for (const k of l.slice(i, i + n)) for (const a of k) { a.tup = [3, 2, ini]; a.dur = a.dur * 2 / 3; } } i = i2; q = q2; if (q > 0) m = mejor(i, q); }
    const z = sumas.indexOf(c.suma); c.suma = nominal; if (z >= 0) sumas[z] = nominal;
  });
  if (sumas.length && !sumas.some(s => casi(s, nominal))) { const n = new Map(); for (const s of sumas) { const k = Math.round(s * 48) / 48; n.set(k, (n.get(k) || 0) + 1); } const [k, v] = [...n].sort((a, b) => b[1] - a[1])[0]; if (v >= sumas.length * 0.5 && (k < nominal || v > 1 && v === sumas.length)) largo = k; }
  // mapa posición → momento, con los pentagramas de una voz que cuadran
  const mapa = []; mm.forEach(c => { if (c.suma === null || !casi(c.suma, largo)) return; let t = 0; for (const k of columnas(real(c), e, nominal)) { mapa.push([k.x, t]); for (const a of k.l) a.t = t; t += k.l[0].dur; } });
  mapa.sort((a, b) => a[0] - b[0]);
  const enMapa = x => { let m = null; for (const [q, t] of mapa) if (Math.abs(q - x) < 0.8 * e && (!m || Math.abs(q - x) < Math.abs(m[0] - x))) m = [q, t]; return m ? m[1] : null; };
  const limites = x => { let a = -1, b = 1e9; for (const [q, t] of mapa) { if (q < x - 0.8 * e) a = Math.max(a, t); else if (q > x + 0.8 * e) b = Math.min(b, t); } return [a, b]; };
  mm.forEach(c => {
    const l = real(c); if (!l.length || solo(c)) { for (const a of l) { a.t = 0; a.dur = largo; a.entero = true; } return; }
    if (c.suma !== null && casi(c.suma, largo)) return;
    // varias voces: cada cosa empieza donde terminó otra de su voz, y todas las de una columna a la vez
    const cs = columnas(l, e, nominal), fines = [{ t: 0, v: 0 }]; let ant = -1; c.voces = true;
    cs.forEach((k, n) => {
      let t = null; const m = enMapa(k.x), [lo, hi] = limites(k.x);
      if (!n) t = m !== null && m > 0 && lo < 0 ? 0 : m ?? 0;
      else if (m !== null && m > ant) t = m;
      else { const dirs = new Set(k.l.map(a => a.sube === true ? 1 : a.sube === false ? 2 : 0)); const cand = fines.map(f => ({ ...f, p: (f.t > ant + 0.01 ? 0 : 100) + (f.t > lo - 0.01 && f.t < hi + 0.01 ? 0 : 20) + (dirs.has(f.v) || !f.v || dirs.has(0) ? 0 : 1.5) + f.t * 0.1 })).filter(f => f.p < 100).sort((a, b) => a.p - b.p); t = cand[0]?.t ?? ant + 0.25; }
      for (const a of k.l) { a.t = t; fines.push({ t: t + a.dur, v: a.sube === true ? 1 : a.sube === false ? 2 : 0 }); }
      ant = t;
    });
  });
  // silencio de redonda junto a otra voz: dura lo que queda del compás
  mm.forEach(c => { for (const a of real(c)) { if (a.silencio && a.val === 4 && a.t + a.dur > largo + 0.02) a.dur = Math.max(0.0625, largo - a.t); if (a.t + a.dur > largo + 0.02) { c.pasa = true; a.dur = Math.max(0.0625, Math.min(a.dur, largo - a.t)); } } });
  return largo;
}

// ---------- 5. nombres y partes ----------
const PASOS = 'CDEFGAB', SOST = [3, 0, 4, 1, 5, 2, 6], BEM = [6, 2, 5, 1, 4, 0, 3]; // orden de los sostenidos y bemoles, como grados
const llano = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function nombresDe(P, S) {
  const izq = Math.min(...S.pent.map(p => p.x1)), ts = P.textos.filter(t => t.x2 < izq + 0.5 * S.e && !/^\d+$/.test(t.s) && t.y > S.y0 - 2 * S.e && t.y < S.y1 + 3 * S.e).map(t => ({ ...t, ym: t.y - t.t * 0.3 }));
  const llaves = []; for (const c of P.curvas) if (c.x2 < izq + 0.6 * S.e && c.x1 > izq - 6 * S.e && c.abajo - c.arriba > 6 * S.e) llaves.push([c.arriba, c.abajo]); for (const g of P.glifos) if (g.c === 0xe000 && g.x < izq + S.e) llaves.push([g.y - g.t, g.y]);
  const n = S.pent.length, nombre = S.pent.map(() => []), unidos = new Set();
  for (const t of ts) { let m = -1, d = 1e9; S.pent.forEach((p, i) => { const c = Math.abs(t.ym - (p.y0 + p.y1) / 2); if (c < d) { d = c; m = i; } }); const p = S.pent[m]; if (d < 3.6 * p.e || d < 6 * p.e && ts.length < n) nombre[m].push(t); else if (m >= 0) (S.entre ??= []).push([t, m]); }
  for (let i = 0; i + 1 < n; i++) if (llaves.some(([a, b]) => Math.abs(a - S.pent[i].y0) < 1.6 * S.e && Math.abs(b - S.pent[i + 1].y1) < 1.6 * S.e)) unidos.add(i);
  const texto = l => l.sort((a, b) => a.y - b.y || a.x - b.x).map(t => t.s).join(' ').trim(), un = [];
  for (let i = 0; i < n; i++) {
    const a = texto(nombre[i]);
    if (unidos.has(i) && !(a && texto(nombre[i + 1]))) { const m = (S.pent[i].y0 + S.pent[i + 1].y1) / 2, c = ts.filter(t => Math.abs(t.ym - m) < 4 * S.e); un.push({ pents: [i, i + 1], nombre: a || texto(nombre[i + 1]) || texto(c) }); i++; } else un.push({ pents: [i], nombre: a });
  }
  return un;
}
// ¿«Vln. I» es «Violines I»? 0 = nada que ver, 1 = igual
function parecido(a, b, reconocer) {
  if (a.pents.length !== b.pents.length) return -2; const x = llano(a.nombre || ''), y = llano(b.nombre || ''); if (!x || !y) return 0.2; if (x === y) return 1;
  const px = x.split(' '), py = y.split(' '), corto = px.join('').length < py.join('').length ? px : py, largo = corto === px ? py : px;
  const numero = l => l.filter(p => /^(\d+|[ivx]+|[ab])$/.test(p)).join(' '), nx = numero(px), ny = numero(py), malNum = nx && ny && nx !== ny ? 0.5 : 0;
  const cabe = (c, l) => { let i = 0; for (const h of l) if (h === c[i]) i++; return i === c.length && c[0] === l[0]; }; let k = 0, ok = 0; for (const c of corto) { while (k < largo.length && !cabe(c, largo[k])) k++; if (k < largo.length) { ok++; k++; } }
  let s = ok / corto.length * 0.8; if (cabe([...corto.join('')], largo.join(''))) s = Math.max(s, 0.6); const rx = reconocer?.(a.nombre), ry = reconocer?.(b.nombre); if (rx && ry) s = rx.id === ry.id ? Math.max(s, 0.75) : s * 0.4; return s - malNum;
}
// Casa los pentagramas de un sistema con las partes ya conocidas, sin cambiar el orden (las partes en silencio pueden estar escondidas)
function casar(partes, un, reconocer) {
  const n = partes.length, m = un.length; if (n === m && !(un.some((u, i) => parecido(partes[i], u, reconocer) < 0.1 && u.nombre))) return un.map((_, i) => i);
  const D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1)), Q = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)); for (let j = 1; j <= m; j++) D[0][j] = -j;
  for (let i = 1; i <= n; i++) for (let j = 0; j <= m; j++) { let v = D[i - 1][j], q = 0; if (j) { const s = parecido(partes[i - 1], un[j - 1], reconocer), d = D[i - 1][j - 1] + (s < 0.1 ? -1.5 : s); if (d >= v) { v = d; q = 1; } if (D[i][j - 1] - 1 > v) { v = D[i][j - 1] - 1; q = 2; } } D[i][j] = v; Q[i][j] = q; }
  const r = Array(m).fill(-1); let i = n, j = m; while (j > 0) { if (i === 0 || Q[i][j] === 2) { j--; continue; } if (Q[i][j] === 1) { r[j - 1] = i - 1; i--; j--; } else i--; } return r;
}

// ---------- 6. de los símbolos a MusicXML ----------
const DIV = 3360, TIPO = [[8, 'breve'], [4, 'whole'], [2, 'half'], [1, 'quarter'], [0.5, 'eighth'], [0.25, '16th'], [0.125, '32nd'], [0.0625, '64th'], [0.03125, '128th']];
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function armar(paginas, reconocer) {
  // compases de toda la obra, uno tras otro
  const partes = [], compases = []; let tiempo = [4, 4], primero = true;
  paginas.forEach((pag, ip) => { for (const S of pag.sistemas) {
    let un = nombresDe(pag.P, S), casa;
    if (!primero) { // la llave no siempre une: manda lo que decía el primer sistema
      const tot = partes.reduce((n, p) => n + p.pents.length, 0), nom = un.flatMap(u => u.pents.map((i, k) => k ? '' : u.nombre));
      if (tot === S.pent.length && un.length !== partes.length) { let k = 0; un = partes.map(p => { const i = k; k += p.pents.length; return { pents: p.pents.map((_, q) => i + q), nombre: nom.slice(i, k).filter(Boolean).join(' ') }; }); }
      else if (!partes.some(p => p.pents.length > 1)) un = nom.map((n, i) => ({ pents: [i], nombre: n }));
    }
    if (primero) { un.forEach(u => partes.push({ nombre: u.nombre, pents: u.pents.map(() => 0) })); casa = un.map((_, i) => i); primero = false; }
    else { casa = casar(partes, un, reconocer); un.forEach((u, j) => { if (casa[j] < 0) { let k = j ? casa[j - 1] + 1 : 0; partes.splice(k, 0, { nombre: u.nombre, pents: u.pents.map(() => 0) }); casa = casa.map((v, q) => q !== j && v >= k ? v + 1 : v); casa[j] = k; for (const c of compases) c.partes.splice(k, 0, null); } else if (u.nombre.length > partes[casa[j]].nombre.length) partes[casa[j]].nombre = u.nombre; }); }
    S.tramos.forEach((t, j) => {
      const mm = S.pents.map(l => l[j]), ti = mm.find(c => c.tiempo)?.tiempo; if (ti) tiempo = ti; const nominal = tiempo[0] * 4 / tiempo[1], largo = ritmo(pag.P, S, j, nominal), multi = Math.max(...mm.map(c => c.multi));
      const m = { ip, S, j, tiempo, nuevoTiempo: !!ti, nominal, largo, repIni: t.repIni, repFin: t.repFin, casilla: t.casilla, inicio: j === 0, fin: j === S.tramos.length - 1, partes: partes.map(() => null) };
      un.forEach((u, k) => { m.partes[casa[k]] = u.pents.map(i => ({ c: mm[i], p: S.pent[i] })); });
      if (multi > 1 && mm.every(c => c.multi || !c.sucesos.some(a => a.hs))) for (let k = 0; k < Math.min(multi, 200); k++) compases.push({ ...m, largo: nominal, inicio: k === 0 && m.inicio, repIni: k === 0 && m.repIni, repFin: k === multi - 1 && m.repFin, vacio: true, eco: k > 0 }); else compases.push(m);
    });
  } });
  // tonos: clave, armadura y alteraciones del compás
  partes.forEach((pa, q) => pa.pents.forEach((_, st) => {
    let clave = null, arm = 0, T = 0, pendiente = null; const previas = []; // cabezas que pueden seguir ligadas al compás siguiente
    for (const m of compases) {
      const u = m.partes[q]?.[st]; m.T = T; T += m.largo; if (!u) { if (m.inicio) previas.length = 0; continue; }
      const { c, p } = u, e = p.e, cl = [...c.claves]; u.claveIni = clave; const viene = clave && pendiente; pendiente = c.armaduraSig ?? null; if (m.inicio && !m.eco) arm = c.armadura ?? 0; else if (c.armadura !== null && !m.eco) arm = c.armadura; else if (typeof viene === 'number') arm = viene; u.arm = arm; u.cambioArm = c.armadura !== null || m.inicio;
      const fija = new Map(), hs = c.sucesos.filter(a => a.hs).sort((a, b) => (a.t ?? 0) - (b.t ?? 0) || a.x - b.x);
      if (m.vacio) { if (cl.length) clave = u.clave = cl[0]; continue; }
      for (const a of hs) {
        while (cl.length && cl[0].x < a.x) { const k = cl.shift(); if (!u.clave && !c.sucesos.some(z => z.x < k.x)) u.clave = k; else (u.cambios ??= []).push(k); clave = k; }
        clave ??= { def: ['G', 32, 0], linea: 3 }; const d = clave.def; u.golpe = d[0] === 'percussion';
        for (const g of a.hs) {
          // en percusión la altura dice qué golpe es: se cuenta como en clave de sol, y una línea sola es la de abajo
          g.grado = u.golpe ? 30 + Math.round((p.y1 - g.y) / (e / 2)) : d[1] + d[2] * 7 + Math.round((p.y0 + clave.linea * e - g.y) / (e / 2)); const paso = ((g.grado % 7) + 7) % 7, s = u.golpe ? 0 : arm > 0 ? SOST.slice(0, arm).includes(paso) ? 1 : 0 : BEM.slice(0, -arm).includes(paso) ? -1 : 0;
          if (g.alt !== undefined) fija.set(g.grado, g.alt); g.tono = g.alt ?? fija.get(g.grado) ?? s; g.abs = T - m.largo + (a.t ?? 0); g.ac = a; g.ip = m.ip; g.p = p; g.sis = m.S;
        }
      }
      while (cl.length) { const k = cl.shift(); if (!u.clave && !c.sucesos.some(z => z.x < k.x)) u.clave = k; else (u.cambios ??= []).push(k); clave = k; }
      // ligaduras de prolongación: una curva une dos cabezas seguidas de la misma altura
      const P = paginas[m.ip].P, nuevas = hs.filter(a => !a.chico).flatMap(a => a.hs); const todas = [...previas, ...nuevas];
      for (const g of nuevas) {
        const ant = todas.filter(h => h !== g && h.grado === g.grado && casi(h.abs + h.ac.dur, g.abs, 0.03)); if (!ant.length) continue; const h = ant[ant.length - 1];
        const llega = k => k.x2 > g.x - 1.9 * e && k.x2 < g.x + g.w + 0.4 * e && Math.abs(k.y2 - g.y) < 1.7 * e, sale = k => k.x1 > h.x - 0.4 * e && k.x1 < h.ac.der + 1.9 * e && Math.abs(k.y1 - h.y) < 1.7 * e;
        const hay = h.sis === g.sis ? P.curvas.some(k => sale(k) && llega(k)) : P.curvas.some(k => llega(k) && k.x1 < g.x && k.x1 > p.x1 - e) && paginas[h.ip].P.curvas.some(k => sale(k) && k.x2 > h.x && k.x2 > h.p.x2 - 4 * h.p.e);
        if (hay) { h.ligaIni = true; g.ligaFin = true; if (g.alt === undefined) g.tono = h.tono; }
      }
      previas.length = 0; for (const g of nuevas) if (casi(g.ac.t + g.ac.dur, m.largo, 0.03)) previas.push(g);
    }
  }));
  octavas(paginas, compases);
  return escribir(paginas, partes, compases);
}
// Líneas de octava (8va, 8vb, 15ma)
function octavas(paginas, compases) {
  for (const pag of paginas) for (const g of pag.P.glifos) {
    if (!(g.c >= 0xe510 && g.c <= 0xe51c)) continue; const n = { 0xe510: 1, 0xe511: 1, 0xe512: 1, 0xe513: 1, 0xe514: 2, 0xe515: 2, 0xe516: 2, 0xe517: 3, 0xe51c: 1 }[g.c] || 1;
    for (const S of pag.sistemas) S.pent.forEach((p, i) => {
      const e = p.e, arriba = g.y < p.y0 && p.y0 - g.y < 9 * e, abajo = g.y > p.y1 && g.y - p.y1 < 9 * e; if (!arriba && !abajo) return; const otro = S.pent[arriba ? i - 1 : i + 1]; if (otro && (arriba ? g.y - otro.y1 < p.y0 - g.y : otro.y0 - g.y < g.y - p.y1)) return;
      const rayas = pag.P.h.filter(s => Math.abs(s.y - (g.y - 0.6 * e)) < 1.6 * e && s.x1 > g.x && !(s.y >= p.y0 - 0.1 && s.y <= p.y1 + 0.1)).sort((a, b) => a.x1 - b.x1); let x2 = g.x + g.w; for (const s of rayas) { if (s.x1 - x2 > 3 * e) break; x2 = Math.max(x2, s.x2); }
      for (const l of S.pents[i]) for (const a of l.sucesos) if (a.hs && a.x > g.x - e && a.x < x2 + 0.5 * e) for (const h of a.hs) h.oct = arriba ? n : -n;
    });
  }
}
function escribir(paginas, partes, compases) {
  // dónde está cada compás en su página, para sombrearlo encima del PDF; los silencios de varios compases se reparten el sitio
  const marco = (m, i) => { const k = paginas[m.ip].escala || 1, t = m.S.tramos[m.j]; let a = i, b = i; while (compases[a - 1]?.S === m.S && compases[a - 1].j === m.j) a--; while (compases[b + 1]?.S === m.S && compases[b + 1].j === m.j) b++; const w = (Math.min(t.b, m.S.pent[0].x2) - t.a) / (b - a + 1), x = t.a + w * (i - a); return [[paginas[m.ip].ip ?? m.ip, x * k, (m.S.y0 - 2 * m.S.e) * k, w * k, (m.S.y1 - m.S.y0 + 4 * m.S.e) * k].map((v, q) => q ? +v.toFixed(1) : v)]; };
  const o = [], dudas = compases.filter(m => m.partes.some(p => p?.some(u => u.c.pasa))).length; let notas = 0;
  o.push('<score-partwise version="4.0"><work><work-title></work-title></work><part-list>'); partes.forEach((p, i) => o.push(`<score-part id="P${i + 1}"><part-name>${xml(p.nombre || '')}</part-name></score-part>`)); o.push('</part-list>');
  partes.forEach((pa, q) => {
    o.push(`<part id="P${q + 1}">`); const dos = pa.pents.length > 1, cabezaClave = pa.pents.map(() => null); let arm = null, ti = null;
    compases.forEach((m, im) => {
      const us = m.partes[q], ini = im === 0; o.push(`<measure number="${im + 1}"${casi(m.largo, m.nominal) ? '' : ' implicit="yes"'}>`); if (m.repIni) o.push('<barline location="left"><repeat direction="forward"/></barline>'); const cas = m.casilla?.join(','), sig = compases[im + 1]?.casilla?.join(','), ant = compases[im - 1]?.casilla?.join(','); if (cas && cas !== ant) o.push(`<barline location="left"><ending number="${cas}" type="start"/></barline>`);
      const at = []; if (ini) at.push(`<divisions>${DIV}</divisions>`); const a0 = us?.[0]?.arm; if (a0 !== undefined && a0 !== arm) { arm = a0; at.push(`<key><fifths>${arm}</fifths></key>`); }
      const tt = m.tiempo.join('/'); if (tt !== ti) { ti = tt; at.push(`<time${m.tiempo[2] ? ` symbol="${m.tiempo[2]}"` : ''}><beats>${m.tiempo[0]}</beats><beat-type>${m.tiempo[1]}</beat-type></time>`); } if (ini && dos) at.push('<staves>2</staves>');
      const dc = (k, st) => { const d = k.def, li = 5 - k.linea; return `<clef number="${st + 1}"><sign>${d[0]}</sign>${d[0] === 'percussion' ? '' : `<line>${li}</line>`}${d[2] ? `<clef-octave-change>${d[2]}</clef-octave-change>` : ''}</clef>`; };
      const mudaClave = []; pa.pents.forEach((_, st) => { const k = us?.[st]?.clave; if (k) { const t = dc(k, st); if (t !== cabezaClave[st]) { cabezaClave[st] = t; mudaClave.push(t); } } }); at.push(...mudaClave); if (ini) pa.pents.forEach((_, st) => { if (compases.some(m => m.partes[q]?.[st]?.p.n === 1)) at.push(`<staff-details number="${st + 1}"><staff-lines>1</staff-lines></staff-details>`); }); if (at.length) o.push(`<attributes>${at.join('')}</attributes>`);
      let donde = 0; const ir = t => { const d = Math.round((t - donde) * DIV); if (d) o.push(d < 0 ? `<backup><duration>${-d}</duration></backup>` : `<forward><duration>${d}</duration></forward>`); donde = t; };
      pa.pents.forEach((_, st) => {
        const u = us?.[st], base = st * 4, sucesos = u && !m.vacio ? u.c.sucesos : [], reales = sucesos.filter(a => !a.chico).sort((a, b) => a.t - b.t || a.x - b.x);
        if (!reales.length || reales.length === 1 && reales[0].entero && reales[0].silencio) { ir(0); o.push(`<note><rest measure="yes"/><duration>${Math.round(m.largo * DIV)}</duration><voice>${base + 1}</voice>${dos ? `<staff>${st + 1}</staff>` : ''}</note>`); donde = m.largo; for (const k of u?.cambios || []) { const t = dc(k, st); if (t !== cabezaClave[st]) { cabezaClave[st] = t; o.push(`<attributes>${t}</attributes>`); } } return; }
        // reparto en voces: plicas arriba la primera, abajo la segunda
        const voces = [[], [], [], []], fin = [0, 0, 0, 0]; const pref = a => !u.c.voces ? 0 : a.silencio ? (a.y > (u.p.y0 + u.p.y1) / 2 + 0.6 * u.p.e ? 1 : 0) : a.sube === false ? 1 : 0;
        for (const a of reales) { let v = pref(a); if (fin[v] > a.t + 0.02) v = [0, 1, 2, 3].find(k => fin[k] <= a.t + 0.02) ?? -1; if (v < 0) continue; voces[v].push(a); fin[v] = a.t + a.dur; }
        const graces = sucesos.filter(a => a.chico && a.hs), cambios = [...(u.cambios || [])]; const usados = new Set();
        voces.forEach((l, v) => { if (!l.length) return; ir(0); let viga = null;
          l.forEach((a, k) => {
            ir(a.t); if (v === 0) while (cambios.length && cambios[0].x < a.x) { const kk = cambios.shift(); const t = dc(kk, st); if (t !== cabezaClave[st]) { cabezaClave[st] = t; o.push(`<attributes>${t}</attributes>`); } }
            for (const g of graces) if (!usados.has(g) && g.x < a.x && !reales.some(b => b !== a && b.x > g.x && b.x < a.x)) { usados.add(g); g.hs.forEach((h, z) => { o.push(nota(h, g, { golpe: u.golpe, gracia: true, acorde: z > 0, voz: base + v + 1, st: dos ? st + 1 : 0, paginas })); }); }
            if (a.matiz) o.push(`<direction placement="below"><direction-type><dynamics>${/^(p{1,6}|f{1,6}|m[pf]|sf|sfp|sfpp|fp|rfz?|sfz|sffz|fz|n|pf|sfzp)$/.test(a.matiz) ? `<${a.matiz}/>` : `<other-dynamics>${a.matiz}</other-dynamics>`}</dynamics></direction-type>${dos ? `<staff>${st + 1}</staff>` : ''}</direction>`);
            const sig2 = l[k + 1], comun = (x, y) => x?.vigas && y?.vigas && [...x.vigas].some(z => y.vigas.has(z)) || (x?.vigas && y?.vigas && x.vigas.size && y.vigas.size && juntas(x, y)); let bm = ''; if (a.hs && a.vigas) { const antes = viga === 1 && comun(l[k - 1], a), luego = sig2?.hs && comun(a, sig2); bm = antes ? luego ? 'continue' : 'end' : luego ? 'begin' : ''; viga = luego ? 1 : null; } else viga = null;
            if (a.silencio) { const ty = TIPO.find(t => t[0] === a.val); o.push(`<note><rest/><duration>${Math.round(a.dur * DIV)}</duration><voice>${base + v + 1}</voice>${ty && !a.entero ? `<type>${ty[1]}</type>${'<dot/>'.repeat(a.puntos)}` : ''}${a.tup ? `<time-modification><actual-notes>${a.tup[0]}</actual-notes><normal-notes>${a.tup[1]}</normal-notes></time-modification>` : ''}${dos ? `<staff>${st + 1}</staff>` : ''}</note>`); }
            else a.hs.forEach((h, z) => { notas++; o.push(nota(h, a, { golpe: u.golpe, acorde: z > 0, voz: base + v + 1, st: dos ? st + 1 : 0, viga: z ? '' : bm, tup: a.tup && !z ? [l[k - 1]?.tup?.[2] !== a.tup[2], sig2?.tup?.[2] !== a.tup[2]] : null, paginas })); });
            donde = a.t + a.dur;
          }); });
        for (const kk of cambios) { const t = dc(kk, st); if (t !== cabezaClave[st]) { cabezaClave[st] = t; o.push(`<attributes>${t}</attributes>`); } }
      });
      ir(m.largo); if (cas && cas !== sig || m.repFin) o.push(`<barline location="right">${cas && cas !== sig ? `<ending number="${cas}" type="stop"/>` : ''}${m.repFin ? '<repeat direction="backward"/>' : ''}</barline>`); o.push('</measure>');
    });
    o.push('</part>');
  });
  o.push('</score-partwise>'); return { xml: o.join(''), notas, dudas, partes: partes.map(p => p.nombre), compases: compases.length, marcos: compases.map(marco) };
}
const juntas = (x, y) => { const a = [...x.vigas], b = [...y.vigas]; return a.some(p => b.some(q => Math.abs(p.x1 - q.x1) < 0.1 && Math.abs(p.x2 - q.x2) < 0.1)); };
const FORMA = c => c >= 0xe0a6 && c <= 0xe0a9 ? 'x' : c >= 0xe0b0 && c <= 0xe0b3 ? 'circle-x' : c >= 0xe0d8 && c <= 0xe0de ? 'diamond' : c >= 0xe0bb && c <= 0xe0c7 ? 'triangle' : null;
function nota(h, a, { gracia, acorde, voz, st, viga, tup, golpe, paginas }) {
  const gr = h.grado ?? 34, g = gr + (h.oct || 0) * 7, paso = ((g % 7) + 7) % 7, ty = TIPO.find(t => t[0] === a.val), alt = h.tono || 0, no = [];
  if (h.ligaFin) no.push('<tied type="stop"/>'); if (h.ligaIni) no.push('<tied type="start"/>'); if (tup?.[0]) no.push('<tuplet type="start"/>'); if (tup?.[1]) no.push('<tuplet type="stop"/>');
  const art = !acorde && a.art ? [...a.art].filter(x => x !== 'fermata').map(x => `<${x}/>`).join('') : ''; if (art) no.push(`<articulations>${art}</articulations>`); if (!acorde && a.art?.has('fermata')) no.push('<fermata/>'); if (!acorde && a.trem) no.push(`<ornaments><tremolo type="single">${a.trem}</tremolo></ornaments>`);
  const k = paginas[h.ip ?? 0]?.escala || 1;
  return `<note><!-- imgpos: ${((h.x + h.w / 2) * k).toFixed(1)}, ${(h.y * k).toFixed(1)}, ${paginas[h.ip ?? 0]?.ip ?? h.ip ?? 0} -->${gracia ? '<grace/>' : ''}${acorde ? '<chord/>' : ''}${golpe ? `<unpitched><display-step>${PASOS[paso]}</display-step><display-octave>${Math.floor(g / 7)}</display-octave></unpitched>` : `<pitch><step>${PASOS[paso]}</step>${alt ? `<alter>${alt}</alter>` : ''}<octave>${Math.floor(g / 7)}</octave></pitch>`}${gracia ? '' : `<duration>${Math.round(a.dur * DIV)}</duration>`}${h.ligaFin ? '<tie type="stop"/>' : ''}${h.ligaIni ? '<tie type="start"/>' : ''}<voice>${voz}</voice>${ty ? `<type>${ty[1]}</type>` : ''}${'<dot/>'.repeat(a.puntos || 0)}${h.dibujada ? `<accidental>${{ '-2': 'flat-flat', '-1': 'flat', 0: 'natural', 1: 'sharp', 2: 'double-sharp' }[h.alt]}</accidental>` : ''}${a.tup ? `<time-modification><actual-notes>${a.tup[0]}</actual-notes><normal-notes>${a.tup[1]}</normal-notes></time-modification>` : ''}${a.sube === null ? '' : `<stem>${a.sube ? 'up' : 'down'}</stem>`}${FORMA(h.c) ? `<notehead>${FORMA(h.c)}</notehead>` : ''}${st ? `<staff>${st}</staff>` : ''}${viga ? `<beam number="1">${viga}</beam>` : ''}${no.length ? `<notations>${no.join('')}</notations>` : ''}</note>`;
}

// ---------- 7. entrada ----------
// Una página de PDF: null si no trae pentagramas dibujados por un programa (foto, escaneo o puro texto)
export async function analizar(pg, OPS) {
  const P = await extraer(pg, OPS), r = leerPagina(P); if (!r) return null;
  // sin claves ni cabezas reconocidas no hay notas de fiar: que la lea el modelo de imagen
  if (!P.glifos.some(g => CLAVES[g.c]) || !r.cabezas && !P.glifos.some(g => SILENCIOS[g.c]) || P.imagenes && r.cabezas < 4) return null;
  r.P = P; return r;
}
function tempo(P, S) { // figura = número, arriba del primer sistema
  const u = S.e, F = { 0xeca2: 4, 0xeca3: 2, 0xeca4: 2, 0xeca5: 1, 0xeca6: 1, 0xeca7: 0.5, 0xeca8: 0.5, 0xeca9: 0.25, 0xecaa: 0.25 };
  for (const g of P.glifos.filter(g => F[g.c] && g.y < S.y0 + 2 * u)) for (const q of P.textos) {
    const n = Math.abs(q.y - g.y) < 2 * u && q.x2 > g.x && q.x - g.x < 8 * u && g.x - q.x < 60 * u && q.s.match(/=\s*(?:c\w*\.?\s*)?(\d{2,3})/);
    if (n) return +n[1] * F[g.c] * (P.glifos.some(z => z.c === 0xecb7 && z.x > g.x && z.x < g.x + 4 * u && Math.abs(z.y - g.y) < 2 * u) ? 1.5 : 1);
  }
  return null;
}
const encima = p => { const P = p.P, S = p.sistemas[0]; return P.textos.filter(t => t.y < S.y0 && t.s.length < 200).map(t => ({ t: t.s, conf: 1, x: (t.x + t.x2) / 2 / P.ancho, y: t.y / S.y0, alto: t.t / S.e * 0.75 })); };

// pags: lo que dio `analizar`, en orden, con `escala` (puntos de la imagen por punto del PDF) y `ip` (qué imagen es)
export function leerSimbolos(pags, { reconocer, encabezado }) {
  // Cada parte suelta (la hoja de un solo músico) empieza en su propia página, con el compás escrito
  const piezas = []; for (const p of pags) { const ini = p.sistemas[0].pents.filter(l => l[0]?.tiempo).length >= p.sistemas[0].pents.length / 2; if (!piezas.length || ini) piezas.push([p]); else piezas[piezas.length - 1].push(p); }
  const arriba = encima(pags[0]), leer = l => { const r = armar(l, reconocer); if (r.partes.length === 1 && !(r.partes[0] && reconocer(r.partes[0]))) r.partes[0] = encabezado(encima(l[0])) || r.partes[0]; return r; };
  let bpm = null; for (const [p] of piezas) if (bpm ??= tempo(p.P, p.sistemas[0])) break;
  if (piezas.length > 1) { // si son hojas de músicos distintos y miden lo mismo, van juntas: suenan a la vez
    const rs = piezas.map(leer), nombres = rs.map(r => llano(r.partes.join(' ')));
    if (rs.every(r => r.compases === rs[0].compases && r.compases > 3 && r.partes.every(n => n && reconocer(n))) && new Set(nombres).size === rs.length) return { ...juntar(rs), bpm, arriba, sueltas: rs.length };
  }
  return { ...leer(pags), bpm, arriba };
}
function juntar(rs) {
  const lista = [], partes = [], cuerpo = []; let n = 0;
  for (const r of rs) for (const [, nom, dentro] of [...r.xml.matchAll(/<part id="P(\d+)">([\s\S]*?)<\/part>/g)]) { const nombre = r.partes[+nom - 1]; n++; partes.push(nombre); lista.push(`<score-part id="P${n}"><part-name>${xml(nombre)}</part-name></score-part>`); cuerpo.push(`<part id="P${n}">${dentro}</part>`); }
  return { xml: `<score-partwise version="4.0"><work><work-title></work-title></work><part-list>${lista.join('')}</part-list>${cuerpo.join('')}</score-partwise>`, partes, notas: rs.reduce((s, r) => s + r.notas, 0), dudas: rs.reduce((s, r) => s + r.dudas, 0), compases: rs[0].compases, marcos: rs[0].marcos.map((_, i) => rs.flatMap(r => r.marcos[i])) };
}
