// La partitura leída. El documento MusicXML es la única verdad: corregir una nota cambia
// el documento, y de él salen el dibujo y el sonido.
import { reconocer } from './nombres.js';
const PASO = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }, LETRAS = 'CDEFGAB';
const TIPOS = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25, '32nd': 0.125, '64th': 0.0625 };
const FUERZA = { pppp: 28, ppp: 34, pp: 44, p: 56, mp: 68, mf: 80, f: 96, ff: 110, fff: 120, ffff: 126, sf: 104, sfz: 106, fz: 104, rfz: 100, fp: 84, sfp: 84 };
const hijo = (e, t) => { for (const h of e.children) if (h.tagName === t) return h; return null; };
const txt = (e, t) => hijo(e, t)?.textContent ?? null;
const tono = e => hijo(e, 'pitch') || hijo(e, 'unpitched'); // las de percusión no tienen tono, pero sí altura escrita
const paso = p => txt(p, 'step') || txt(p, 'display-step') || 'B', octava = p => num(p, p.tagName === 'pitch' ? 'octave' : 'display-octave', 4);
const num = (e, t, d = 0) => { const v = parseFloat(txt(e, t)); return Number.isFinite(v) ? v : d; };

// ¿Son la misma parte en dos páginas? 3: mismo nombre; 1: misma clave; negativo: no
function parecidas(a, b) {
  if (a.doble !== b.doble) return -2; const x = a.nombre && reconocer(a.nombre), y = b.nombre && reconocer(b.nombre);
  if (x && y) return x.id !== y.id ? -2 : x.num === y.num ? 3 : x.num && y.num ? -1 : 2; return a.clave === b.clave ? 1 : -0.5;
}
// A qué parte de la obra corresponde cada parte de una página, sin cambiar el orden; -1 si es nueva
function casarPartes(obra, un) {
  const n = obra.length, m = un.length, igual = un.map((_, i) => i); if (n === m && un.every((u, i) => parecidas(obra[i], u) > -1)) return igual;
  const D = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0)), Q = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0)); for (let j = 1; j <= m; j++) { D[0][j] = -j; Q[0][j] = 2; }
  for (let i = 1; i <= n; i++) for (let j = 0; j <= m; j++) { D[i][j] = D[i - 1][j]; if (!j) continue; const d = D[i - 1][j - 1] + parecidas(obra[i - 1], un[j - 1]); if (d >= D[i][j]) { D[i][j] = d; Q[i][j] = 1; } if (D[i][j - 1] - 1 > D[i][j]) { D[i][j] = D[i][j - 1] - 1; Q[i][j] = 2; } }
  const r = Array(m).fill(-1); for (let i = n, j = m; j > 0;) { if (Q[i][j] === 2) j--; else { if (Q[i][j] === 1) r[--j] = i - 1; i--; } } return r;
}

export class Partitura {
  constructor(xml) { this.pila = []; this._abrir(xml); }
  _abrir(xml) {
    this.doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (this.doc.querySelector('parsererror')) throw new Error('No se pudo abrir la partitura');
    // Los silencios de varios compases se dibujan compás por compás; juntos, la sombra que marca el compás se adelantaba
    for (const e of [...this.doc.querySelectorAll('measure-style > multiple-rest')]) e.parentNode.remove();
    this.partes = [...this.doc.querySelectorAll('score-partwise > part')];
    let n = 0; for (const e of this.doc.querySelectorAll('note')) { const id = e.getAttribute('id'); if (id) n = Math.max(n, +id.slice(1) || 0); }
    for (const e of this.doc.querySelectorAll('note')) if (!e.getAttribute('id')) e.setAttribute('id', 'n' + (++n));
    this.ultimo = n; this._mapa = null;
  }
  nota(id) { this._mapa ??= new Map([...this.doc.querySelectorAll('note')].map(e => [e.getAttribute('id'), e])); return this._mapa.get(id); }
  xml() { return new XMLSerializer().serializeToString(this.doc); }

  // Une varias páginas: los compases de cada una siguen a los de la anterior, parte por parte. `nombres[i]`: los que se leyeron en la página i.
  // Si una página trae menos partes (se esconden los instrumentos que callan), cada una se busca por su nombre o por su clave
  static unir(xmls, nombres = []) {
    const ps = xmls.map(x => new DOMParser().parseFromString(x, 'application/xml')), hijas = (d, q) => [...d.querySelectorAll(q)];
    ps.forEach((d, pag) => { for (const w = d.createTreeWalker(d, NodeFilter.SHOW_COMMENT); w.nextNode();) { const c = w.currentNode; if (/imgpos/.test(c.data)) c.data = c.data.trim() + `, ${pag} `; } });
    const pags = ps.map((d, i) => { const sp = hijas(d, 'part-list > score-part'); return hijas(d, 'score-partwise > part').map((e, k) => ({ e, sp: sp[k], nombre: nombres[i]?.[k] || '', clave: txt(e.querySelector('clef') || e, 'sign') || 'G', doble: hijas(e, 'staves').some(x => +x.textContent === 2) })); });
    const ib = pags.reduce((m, p, i) => p.length > pags[m].length ? i : m, 0), base = ps[ib], obra = pags[ib].map(p => ({ ...p })), casas = [], distintas = [];
    pags.forEach((un, i) => {
      if (i === ib) { casas[i] = un.map((_, k) => k); return; }
      const casa = casas[i] = casarPartes(obra, un), seguras = un.every((u, j) => casa[j] >= 0 && parecidas(obra[casa[j]], u) >= 2);
      un.forEach((u, j) => {
        if (casa[j] < 0) { const sig = casa.find((v, q) => q > j && v >= 0), k = j ? casa[j - 1] + 1 : sig ?? obra.length; obra.splice(k, 0, { ...u, nueva: true }); for (const c of casas) c?.forEach((v, q) => { if (v >= k && !(c === casa && q === j)) c[q]++; }); casa[j] = k; } else if (u.nombre.length > obra[casa[j]].nombre.length && reconocer(u.nombre)) obra[casa[j]].nombre = u.nombre;
      });
      if (!seguras && un.length !== pags[ib].length) distintas.push(i);
    });
    const lista = base.querySelector('part-list'), raiz = base.querySelector('score-partwise');
    const medidas = pags.map(un => un.map(u => [...u.e.children].filter(m => m.tagName === 'measure'))), cuantos = medidas.map(m => Math.max(0, ...m.map(x => x.length)));
    const que = e => e.tagName + (e.getAttribute('number') || 1), valor = e => [...e.children].map(h => h.tagName + h.textContent.trim()).join();
    const tiempos = medidas.map((ms, i) => Array.from({ length: cuantos[i] }, (_, n) => { for (const p of ms) for (const e of p[n]?.children || []) if (e.tagName === 'attributes' && hijo(e, 'time')) return hijo(e, 'time').cloneNode(true); return null; }));
    obra.forEach((o, q) => {
      const parte = o.nueva ? base.importNode(o.e, false) : o.e, sp = o.nueva ? base.importNode(o.sp, true) : o.sp; if (o.nueva) { sp.setAttribute('id', 'PX' + q); parte.setAttribute('id', 'PX' + q); }
      lista.appendChild(sp); raiz.appendChild(parte); const todas = [], vigente = new Map(), nuevo = (t, ...h) => { const e = base.createElement(t); e.append(...h); return e; };
      const datos = q => q.flatMap(m => [...m.children].filter(e => e.tagName === 'attributes')), primera = ps.map((_, i) => datos(medidas[i][casas[i].indexOf(q)] || [])[0]).find(Boolean); let div = 1, dura = 4;
      const anotar = e => { for (const h of e.children) { if (h.tagName === 'divisions') div = +h.textContent || 1; else if (h.tagName === 'time') dura = num(h, 'beats', 4) * 4 / num(h, 'beat-type', 4); if (/^(key|time|clef)$/.test(h.tagName)) vigente.set(que(h), valor(h)); } };
      ps.forEach((_, i) => { for (let n = 0, j = casas[i].indexOf(q); n < cuantos[i]; n++) {
        const m = medidas[i][j]?.[n]; let e;
        if (m) {
          e = m.ownerDocument === base ? m : base.importNode(m, true);
          for (const x of [...e.children]) { if (x.tagName === 'note') break; if (x.tagName === 'attributes' && !n && i) for (const h of [...x.children]) if (vigente.get(que(h)) === valor(h)) h.remove(); } // cada página repite clave, armadura y compás; si no cambian, sobran
          datos([e]).forEach(anotar);
        } else { // en esta página la parte calla
          e = base.createElement('measure'); const ti = tiempos[i][n]; let x = null;
          if (!vigente.size && primera) { x = base.importNode(primera, true); if (ti) { const v = hijo(x, 'time'), z = base.importNode(ti, true); v ? v.replaceWith(z) : x.insertBefore(z, hijo(x, 'staves') || hijo(x, 'clef')); } } else if (ti && vigente.get('time1') !== valor(ti)) x = nuevo('attributes', nuevo('divisions', String(div)), base.importNode(ti, true));
          if (x) { e.append(x); anotar(x); }
          const calla = (voz, pent) => { const r = nuevo('rest'); r.setAttribute('measure', 'yes'); return nuevo('note', r, nuevo('duration', String(div * dura)), nuevo('voice', voz), nuevo('staff', pent)); };
          e.append(calla('1', '1')); if (o.doble) e.append(nuevo('backup', nuevo('duration', String(div * dura))), calla('5', '2'));
        }
        e.setAttribute('number', todas.length + 1); todas.push(e);
      } });
      parte.replaceChildren(...todas);
    });
    const p = new Partitura(new XMLSerializer().serializeToString(base)); p.distintas = distintas; p.nombres = obra.map(o => o.nombre); return p;
  }

  // Un renglón por pentagrama: [{ parte, pent, doble, clave }]
  renglones() {
    return this.partes.flatMap((p, i) => {
      const dos = [...p.querySelectorAll('staves')].some(s => +s.textContent === 2) || !!p.querySelector('note > staff') && [...p.querySelectorAll('note > staff')].some(s => s.textContent === '2');
      return (dos ? [1, 2] : [1]).map(s => ({ parte: i, pent: s, doble: dos, clave: (p.querySelector(`clef[number="${s}"] > sign`) || p.querySelector('clef > sign'))?.textContent || 'G', octava: +(p.querySelector(`clef[number="${s}"] > clef-octave-change`) || p.querySelector('clef:not([number]) > clef-octave-change'))?.textContent || 0 }));
    });
  }
  ponerNombres(nombres) {
    this.doc.querySelectorAll('part-list > score-part').forEach((sp, i) => {
      const n = hijo(sp, 'part-name'); if (n && nombres[i]) n.textContent = nombres[i];
    });
  }

  // Convierte el documento en compases y notas con su momento (en negras)
  compilar({ repetir = true } = {}) {
    const n = Math.max(0, ...this.partes.map(p => p.children.length));
    const comp = Array.from({ length: n }, () => ({ largo: 0, notas: [], fines: [], nominal: 4, pulso: 1, tiempo: 0 }));
    let tiempos = 0;
    this.partes.forEach((p, ip) => {
      let div = 1, nominal = 4, pulso = 1, tiempo = 0; const fuerza = { 1: 80, 2: 80 };
      [...p.children].forEach((m, im) => {
        const c = comp[im]; if (m.getAttribute('implicit') === 'yes') c.suelto = true; let t = 0, prev = 0, max = 0; const graces = [];
        for (const e of m.children) {
          switch (e.tagName) {
            case 'attributes': {
              if (hijo(e, 'divisions')) div = num(e, 'divisions', 1);
              const ti = hijo(e, 'time'); if (ti) { const b = num(ti, 'beats', 4), bt = num(ti, 'beat-type', 4), nn = b * 4 / bt, np = bt >= 8 && b % 3 === 0 && b > 3 ? 12 / bt : 4 / bt; if (ip === 0 && (nn !== nominal || np !== pulso || !tiempo)) tiempo = ++tiempos; nominal = nn; pulso = np; }
              break;
            }
            case 'backup': t -= num(e, 'duration') / div; break;
            case 'forward': t += num(e, 'duration') / div; max = Math.max(max, t); break;
            case 'direction': {
              const d = e.querySelector('dynamics'); if (d?.firstElementChild) { const f = FUERZA[d.firstElementChild.tagName]; if (f) { fuerza[1] = fuerza[2] = f; } }
              break;
            }
            case 'barline': {
              const r = hijo(e, 'repeat')?.getAttribute('direction'), f = hijo(e, 'ending');
              if (r === 'forward') c.repIni = true; if (r === 'backward') c.repFin = true;
              if (f) { const ns = (f.getAttribute('number') || '1').match(/\d+/g)?.map(Number) || [1]; if (f.getAttribute('type') === 'start') c.finIni = ns; else c.finPara = true; }
              break;
            }
            case 'note': {
              const id = e.getAttribute('id'), pi = tono(e), pent = num(e, 'staff', 1), gr = !!hijo(e, 'grace');
              const d = gr ? 0 : num(e, 'duration') / div, ac = !!hijo(e, 'chord'), on = ac ? prev : t;
              if (!ac && !gr) { prev = t; t += d; max = Math.max(max, t); }
              if (!pi) break;
              const lig = [...e.children].filter(h => h.tagName === 'tie').map(h => h.getAttribute('type'));
              const not = hijo(e, 'notations'), art = not && hijo(not, 'articulations');
              const nota = { id, parte: ip, pent, on, dur: d, midi: 12 * (octava(pi) + 1) + PASO[paso(pi)] + num(pi, 'alter'), vel: fuerza[pent] || 80, ini: lig.includes('start'), fin: lig.includes('stop') };
              const tr = +not?.querySelector('ornaments > tremolo')?.textContent || 0; if (tr) nota.trem = tr;
              if (pi.tagName === 'unpitched') nota.golpe = { pos: octava(pi) * 7 + LETRAS.indexOf(paso(pi)), forma: txt(e, 'notehead') || '' };
              if (art) { if (hijo(art, 'staccato')) nota.corta = 0.5; if (hijo(art, 'staccatissimo')) nota.corta = 0.3; if (hijo(art, 'accent') || hijo(art, 'strong-accent')) nota.vel = Math.min(127, nota.vel + 16); if (hijo(art, 'tenuto')) nota.larga = true; }
              if (gr) { nota.on = t; graces.push(nota); } else { for (const g of graces.splice(0)) c.notas.push({ ...g, adorno: true }); c.notas.push(nota); }
            }
          }
        }
        if (ip === 0 || !comp[im].visto) { c.nominal = nominal; c.pulso = pulso; c.tiempo = tiempo; c.visto = true; } c.fines.push({ parte: ip, max, vacio: [...m.children].every(e => e.tagName !== 'note' || hijo(e, 'rest')?.getAttribute('measure') === 'yes'), nominal });
      });
      for (let i = p.children.length; i < n; i++) comp[i].fines.push({ parte: ip, max: 0, vacio: true, nominal });
    });
    // Largo de cada compás, y cuáles no cuadran (ahí suele estar el error de lectura)
    // Si casi ningún compás mide lo que dice el compás leído (4/4) y la mayoría mide otra cosa, se leyó mal el 4/4: vale lo que miden
    const mide = c => Math.max(0, ...c.fines.filter(x => !x.vacio).map(x => x.max));
    for (const k of new Set(comp.map(c => c.tiempo))) {
      const g = comp.filter(c => c.tiempo === k && mide(c)), veces = new Map(); for (const c of g) { const l = Math.round(mide(c) * 8) / 8; veces.set(l, (veces.get(l) || 0) + 1); }
      const [l, v] = [...veces].sort((a, b) => b[1] - a[1])[0] || [0, 0]; if (g.length < 4 || v < g.length * 0.6 || (veces.get(g[0].nominal) || 0) > g.length * 0.2) continue;
      for (const c of comp) if (c.tiempo === k) { c.nominal = l; for (const x of c.fines) x.nominal = l; if (Math.abs(l / c.pulso - Math.round(l / c.pulso)) > 0.01) c.pulso = l % 1 ? 0.5 : 1; }
    }
    // Un compás partido en dos (3 + 1 tiempos): termina una sección, o una página, y la siguiente entra con anacrusa. No es un error
    const corta = (c, solas) => { const x = c.fines.filter(x => !x.vacio && (!solas || c.notas.some(y => y.parte === x.parte))).map(x => x.max); return x.length && x.every(v => Math.abs(v - x[0]) < 0.02) && x[0] < c.nominal - 0.02 ? x[0] : 0; };
    for (let i = 0; i + 1 < n; i++) { const a = corta(comp[i], true), b = corta(comp[i + 1]); if (a && b && b <= comp[i].nominal / 2 + 0.02 && Math.abs(a + b - comp[i].nominal) < 0.02 && !comp[i].partido) { comp[i].partido = a; comp[i + 1].partido = b; comp[i + 1].alzar = true; } }
    const dudosos = [];
    comp.forEach((c, i) => {
      if (c.partido) { c.largo = c.partido; return; }
      const f = c.fines.filter(x => !x.vacio), max = Math.max(0, ...f.map(x => x.max)), nom = c.nominal, E = 0.02;
      const corto = f.length && f.every(x => x.max < nom - E) && f.every(x => Math.abs(x.max - max) < E);
      const borde = i === 0 || i === n - 1 || c.repFin || c.repIni || comp[i - 1]?.repFin || comp[i + 1]?.finIni;
      const deAcuerdo = f.length > 1 && f.every(x => Math.abs(x.max - max) < E);
      const todo = Math.max(0, ...c.fines.map(x => x.max)); if (c.suelto && todo) { c.largo = todo; c.alzar = i === 0 && todo < nom - E; return; } // compás partido o de otra medida, dicho por la propia partitura
      c.largo = corto && borde || deAcuerdo ? max : nom; c.alzar = corto && borde && (i === 0 || !!comp[i - 1].repFin);
      // Una parte leída con tiempo de más se ajusta al compás: si no, retrasaría a las demás y al metrónomo
      for (const x of f) if (x.max > c.largo + E) for (const y of c.notas) if (y.parte === x.parte) { y.on *= c.largo / x.max; y.dur *= c.largo / x.max; }
      for (const x of f) if (Math.abs(x.max - nom) > E && !(corto && borde)) dudosos.push({ compas: i, parte: x.parte, sobra: x.max - nom });
    });
    // Orden de los compases con repeticiones y casillas 1 y 2
    let abierta = null; for (const c of comp) { if (c.finIni) abierta = c.finIni; c.fin = abierta; if (c.finPara) abierta = null; }
    const orden = []; let i = 0, ini = 0, vuelta = 1;
    while (i < n && orden.length < 6000) {
      const c = comp[i];
      if (c.repIni && i !== ini) { ini = i; vuelta = 1; }
      if (repetir && c.fin && !c.fin.includes(vuelta) && (vuelta > 1 || c.fin.every(x => x > 1) && comp.slice(ini, i).some(x => x.fin?.includes(1)))) { i++; continue; }
      orden.push(i);
      if (repetir && c.repFin) {
        const veces = c.fin ? Math.max(...c.fin) + 1 : 2, sigue = !c.fin || c.fin.includes(1) || comp.slice(i + 1).some(x => x.fin?.includes(veces));
        if (vuelta < veces && sigue) { vuelta++; i = ini; continue; }
        ini = i + 1; vuelta = 1;
      } else if (vuelta > 1 && c.fin && !comp[i + 1]?.fin) { ini = i + 1; vuelta = 1; }
      i++;
    }
    // Notas en el orden en que suenan; las ligadas de prolongación se juntan en una sola
    const eventos = [], compases = [], pulsos = [], abiertas = new Map(); let T = 0;
    for (const k of orden) {
      const c = comp[k]; compases.push({ i: k, t: T, largo: c.largo });
      // Golpes del metrónomo: arrancan de nuevo en cada compás; en la anacrusa se cuentan desde el final
      for (let q = c.alzar ? Math.round(c.largo % c.pulso * 48) / 48 % c.pulso : 0; q < c.largo - 0.05; q += c.pulso) pulsos.push({ t: T + q, fuerte: !c.alzar && q === 0 });
      const ad = c.notas.filter(x => x.adorno);
      for (const x of c.notas) {
        const clave = `${x.parte}/${x.pent}/${x.midi}`;
        if (x.adorno) { const her = ad.filter(y => y.on === x.on && y.pent === x.pent && y.parte === x.parte), q = her.indexOf(x), g = 0.11; const t0 = T + x.on - g * (her.length - q); eventos.push({ t: Math.max(0, t0), dur: g, midi: x.midi, vel: x.vel - 8, parte: x.parte, pent: x.pent, ids: [x.id], golpe: x.golpe }); continue; }
        const t = T + x.on, ant = abiertas.get(clave);
        if (x.fin && ant && Math.abs(ant.t + ant.lleno - t) < 0.05) { ant.lleno += x.dur; ant.ids.push(x.id); (ant.tramos ??= []).push([t, x.id]); if (!x.ini) abiertas.delete(clave); continue; }
        const ev = { t, lleno: x.dur, midi: x.midi, vel: x.vel, parte: x.parte, pent: x.pent, ids: [x.id], corta: x.corta, larga: x.larga, golpe: x.golpe, trem: x.trem };
        eventos.push(ev); if (x.ini) abiertas.set(clave, ev);
      }
      T += c.largo;
    }
    for (const e of eventos) if (e.dur === undefined) e.dur = Math.max(0.05, e.corta ? e.lleno * e.corta : e.larga ? e.lleno : e.lleno * 0.96);
    eventos.sort((a, b) => a.t - b.t);
    return { eventos, compases, total: T, dudosos, pulsos, pulso: comp[0]?.pulso || 1, medidas: n };
  }

  // Dónde está cada nota en la foto: Map id → [página, x, y]
  lugares() {
    const m = new Map();
    for (const w = this.doc.createTreeWalker(this.doc, NodeFilter.SHOW_COMMENT); w.nextNode();) {
      const r = w.currentNode.data.match(/imgpos:\s*([-\d.]+),\s*([-\d.]+)(?:,\s*(\d+))?/);
      if (r && w.currentNode.parentNode.tagName === 'note') m.set(w.currentNode.parentNode.getAttribute('id'), [+(r[3] || 0), +r[1], +r[2]]);
    }
    return m;
  }
  compasDe(id) { const m = this.nota(id)?.closest('measure'); return m ? [...m.parentNode.children].indexOf(m) : -1; }
  esSilencio(id) { return !tono(this.nota(id)); }
  describir(id) {
    const e = this.nota(id), p = e && tono(e); if (!e) return '';
    const fig = { whole: 'redonda', half: 'blanca', quarter: 'negra', eighth: 'corchea', '16th': 'semicorchea', '32nd': 'fusa', '64th': 'semifusa' }[txt(e, 'type')] || '', pt = [...e.children].filter(h => h.tagName === 'dot').length;
    const f = fig + (pt ? ' con puntillo' : '');
    if (!p) return 'Silencio' + (f ? ' de ' + f : '');
    if (p.tagName === 'unpitched') return ('Golpe' + (f ? ' de ' + f : '')).trim();
    const N = { C: 'Do', D: 'Re', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si' }, al = num(p, 'alter');
    return `${N[txt(p, 'step')]}${{ '-2': '♭♭', '-1': '♭', 1: '♯', 2: '𝄪' }[al] || ''} ${f}`.trim();
  }

  // ---------- correcciones ----------
  guardar() { this.pila.push(this.xml()); if (this.pila.length > 40) this.pila.shift(); }
  deshacer() { const x = this.pila.pop(); if (x) this._abrir(x); return !!x; }
  _el(t, v) { const e = this.doc.createElement(t); if (v !== undefined) e.textContent = v; return e; }
  _poner(nota, tag, v, despues) { let e = hijo(nota, tag); if (v === null) { e?.remove(); return; } if (!e) { e = this._el(tag); let ref = null; for (const d of despues) { ref = [...nota.children].filter(h => h.tagName === d).pop() || null; if (ref) break; } ref ? ref.after(e) : nota.prepend(e); } e.textContent = v; }
  _armadura(nota) {
    // alteraciones de la armadura vigente en ese compás
    let q = 0; const m = nota.closest('measure'), pent = txt(nota, 'staff') || '1';
    for (const c of m.parentNode.children) { for (const k of c.querySelectorAll('key')) if (!k.getAttribute('number') || k.getAttribute('number') === pent) q = num(k, 'fifths'); if (c === m) break; }
    const r = {}; 'FCGDAEB'.split('').forEach((l, i) => { if (q > i) r[l] = 1; }); 'BEADGCF'.split('').forEach((l, i) => { if (-q > i) r[l] = -1; }); return r;
  }
  _soltarLigaduras(e) { for (const h of [...e.children]) if (h.tagName === 'tie') h.remove(); e.querySelectorAll('notations > tied').forEach(x => x.remove()); }
  _despues = ['pitch', 'chord', 'rest'];
  _altura(e, letra, oct, alter) {
    const g = hijo(e, 'unpitched'); if (g) { g.replaceChildren(this._el('display-step', letra), this._el('display-octave', oct)); return; }
    let p = hijo(e, 'pitch');
    if (!p) { const r = hijo(e, 'rest'); p = this._el('pitch'); r ? r.replaceWith(p) : e.prepend(p); }
    p.replaceChildren(this._el('step', letra), ...(alter ? [this._el('alter', alter)] : []), this._el('octave', oct));
  }
  mover(id, pasos) {
    const e = this.nota(id); if (!e) return; this.guardar();
    const p = tono(e);
    if (!p) { // un silencio que en verdad era una nota: aparece en medio del pentagrama
      const cl = this._clave(e); this._altura(e, ...(cl === 'F' ? ['D', 3] : cl === 'C' ? ['C', 4] : ['B', 4]), 0);
      if (!txt(e, 'type')) { const d = num(e, 'duration') / this._div(e); const par = Object.entries(TIPOS).find(([, v]) => Math.abs(v - d) < 0.01); if (par) this._poner(e, 'type', par[0], ['voice', 'duration']); }
      return;
    }
    const k = LETRAS.indexOf(paso(p)) + 7 * octava(p) + pasos, l = LETRAS[((k % 7) + 7) % 7];
    this._soltarLigaduras(e); this._poner(e, 'accidental', null); this._altura(e, l, Math.floor(k / 7), this._armadura(e)[l] || 0);
  }
  alterar(id, a) {
    const e = this.nota(id), p = e && hijo(e, 'pitch'); if (!p) return; this.guardar(); this._soltarLigaduras(e);
    this._altura(e, txt(p, 'step'), txt(p, 'octave'), a);
    this._poner(e, 'accidental', { '-1': 'flat', 0: 'natural', 1: 'sharp' }[a], ['dot', 'type', 'voice', 'duration']);
  }
  _clave(e) { let s = 'G'; const pent = txt(e, 'staff') || '1', m = e.closest('measure'); for (const c of m.parentNode.children) { for (const k of c.querySelectorAll('clef')) if ((k.getAttribute('number') || '1') === pent) s = txt(k, 'sign'); if (c === m) break; } return s; }
  _div(e) { let d = 1; const m = e.closest('measure'); for (const c of m.parentNode.children) { for (const k of c.querySelectorAll('divisions')) d = +k.textContent; if (c === m) break; } return d; }
  _acorde(e) { // la nota principal y las que suenan con ella
    let a = e; while (hijo(a, 'chord') && a.previousElementSibling?.tagName === 'note') a = a.previousElementSibling;
    const g = [a]; for (let s = a.nextElementSibling; s?.tagName === 'note' && hijo(s, 'chord'); s = s.nextElementSibling) g.push(s); return g;
  }
  duracion(id, tipo, puntillo) {
    const e = this.nota(id); if (!e || hijo(e, 'grace')) return; this.guardar();
    const div = this._div(e), nueva = TIPOS[tipo] * (puntillo ? 1.5 : 1) * div, g = this._acorde(e), dif = nueva - num(g[0], 'duration');
    if (!Number.isInteger(nueva)) { // hace falta una rejilla más fina en toda la parte
      const parte = e.closest('part'), f = 8; parte.querySelectorAll('divisions, duration').forEach(x => { x.textContent = Math.round(+x.textContent * f); });
      this.pila.pop(); const r = this.duracion(id, tipo, puntillo); return r;
    }
    for (const x of g) {
      this._soltarLigaduras(x); this._poner(x, 'duration', nueva); this._poner(x, 'type', tipo, ['voice', 'duration']);
      for (const h of [...x.children]) if (h.tagName === 'dot' || h.tagName === 'time-modification') h.remove();
      if (puntillo) hijo(x, 'type').after(this._el('dot'));
      const r = hijo(x, 'rest'); r?.removeAttribute('measure');
    }
    e.closest('measure').querySelectorAll('beam').forEach(b => b.remove());
    for (let s = g[g.length - 1].nextElementSibling; s; s = s.nextElementSibling) if (s.tagName === 'backup') { hijo(s, 'duration').textContent = Math.max(0, num(s, 'duration') + dif); break; }
  }
  borrar(id) {
    const e = this.nota(id); if (!e) return; this.guardar(); const g = this._acorde(e);
    if (g.length > 1) { if (e === g[0]) hijo(g[1], 'chord').remove(); const queda = g.find(x => x !== e).getAttribute('id'); e.remove(); this._mapa = null; return queda; }
    if (hijo(e, 'grace')) { let v = e.nextElementSibling; while (v && v.tagName !== 'note') v = v.nextElementSibling; e.remove(); this._mapa = null; return v?.getAttribute('id'); }
    const p = tono(e); if (!p) { this.pila.pop(); return id; }
    p.replaceWith(this._el('rest')); this._soltarLigaduras(e);
    for (const t of ['accidental', 'stem', 'notehead', 'notations']) hijo(e, t)?.remove();
    e.closest('measure').querySelectorAll('beam').forEach(b => b.remove()); return id;
  }
  agregar(id) { // otra nota en el mismo acorde, una tercera arriba
    const e = this.nota(id), p = e && tono(e); if (!p) return null; this.guardar(); const g = this._acorde(e), c = e.cloneNode(true);
    const nuevo = 'n' + (++this.ultimo); c.setAttribute('id', nuevo); this._soltarLigaduras(c); for (const t of ['accidental', 'notations', 'stem']) hijo(c, t)?.remove(); c.querySelectorAll('beam').forEach(b => b.remove());
    if (!hijo(c, 'chord')) tono(c).before(this._el('chord'));
    const k = LETRAS.indexOf(paso(p)) + 7 * octava(p) + 2, l = LETRAS[k % 7]; this._altura(c, l, Math.floor(k / 7), this._armadura(e)[l] || 0);
    g[g.length - 1].after(c); this._mapa = null; return nuevo;
  }
}
