// Lee una foto de partitura sin salir del navegador: reparte el trabajo entre Python (homr)
// y varios obreros que corren los modelos.
const base = new URL('.', import.meta.url);

class Obrero {
  constructor(archivo) {
    this.w = new Worker(new URL(archivo, base), { type: 'module' }); this.n = 0; this.esp = new Map();
    this.w.onmessage = ({ data }) => { const e = this.esp.get(data.id); this.esp.delete(data.id); data.error ? e[1](new Error(data.error)) : e[0](data.r); };
    this.w.onerror = ev => { for (const [, e] of this.esp) e[1](new Error(ev.message || 'El lector se detuvo')); this.esp.clear(); };
  }
  cerrar() { this.w.terminate(); }
  pedir(m, pasar = []) { const id = ++this.n; return new Promise((a, b) => { this.esp.set(id, [a, b]); this.w.postMessage({ ...m, id }, pasar); }); }
}

export class Lector {
  constructor({ aviso = () => {} } = {}) { this.aviso = aviso; this.bytes = {}; this.manifiesto = null; }

  // Cuántos obreros aguanta el aparato: cada uno ocupa unos 350 MB
  static obreros() {
    const n = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || (/iPhone|iPad|Android/i.test(navigator.userAgent) ? 4 : 8);
    return Math.max(1, Math.min(n - 1, mem >= 8 ? 4 : mem >= 4 ? 2 : 1));
  }

  async bajar(ruta, sumar) {
    let cache; try { cache = await caches.open('lector-1'); } catch { /* sin caché */ }
    const url = new URL(ruta, base).href;
    let r = cache && await cache.match(url).catch(() => null);
    if (!r) { r = await fetch(url); if (!r.ok) throw new Error('No se pudo bajar el lector'); if (cache) cache.put(url, r.clone()).catch(() => {}); }
    const lee = r.body.getReader(), partes = []; let n = 0;
    for (;;) { const { done, value } = await lee.read(); if (done) break; partes.push(value); n += value.length; sumar(value.length); }
    const b = new Uint8Array(n); let p = 0; for (const x of partes) { b.set(x, p); p += x.length; }
    return b;
  }

  preparar() { return this.listo ??= this._preparar().catch(e => { this.listo = null; throw e; }); }
  async _preparar() {
    const man = this.manifiesto = await (await fetch(new URL('../modelos/manifiesto.json', base))).json();
    const total = Object.values(man.archivos).flat().reduce((s, a) => s + a.tam, 0); let van = 0;
    const sumar = n => { van += n; this.aviso({ fase: 'bajar', van, total }); };
    this.py = new Obrero('obrero-python.js');
    const pyListo = this.py.pedir({ tipo: 'iniciar', formas: man.formasNumeros, alfabeto: man.alfabeto });
    await Promise.all(Object.entries(man.archivos).map(async ([n, partes]) => {
      const bs = await Promise.all(partes.map(p => this.bajar('../modelos/' + p.nombre, sumar)));
      this.bytes[n] = new Blob(bs);
    }));
    this.aviso({ fase: 'armar' });
    await pyListo;
    this.grupo = Array.from({ length: Lector.obreros() }, () => { const o = new Obrero('obrero-modelo.js'); o.tiene = new Set(); return o; });
  }

  async _asegurar(o, modelos) {
    for (const n of modelos) if (!o.tiene.has(n)) { const buf = await this.bytes[n].arrayBuffer(); await o.pedir({ tipo: 'cargar', nombre: n, buf, letras: n === 'texto' ? this.manifiesto.alfabeto.map(a => a[0]) : null }, [buf]); o.tiene.add(n); }
  }
  async ejecutar(pedidos, avance) {
    const cola = [...pedidos], res = []; let hechos = 0;
    await Promise.all(this.grupo.slice(0, cola.length).map(async o => {
      for (let p; (p = cola.shift());) {
        const usa = p.modelo === 'pentagrama' ? ['encoder', 'decoder'] : [p.modelo];
        if (p.modelo === 'pentagrama' && o.tiene.has('segnet')) { await o.pedir({ tipo: 'soltar', nombres: ['segnet'] }); o.tiene.delete('segnet'); }
        await this._asegurar(o, usa);
        res.push({ clave: p.clave, r: await o.pedir({ tipo: 'correr', modelo: p.modelo, entradas: p.entradas }) });
        avance(++hechos, pedidos.length);
      }
    }));
    return res;
  }

  // foto: Blob JPEG o PNG. Devuelve { xml, sistemas, textos, tiempos, foto (si hubo que enderezarla) }
  async leer(foto, compases) {
    await this.preparar();
    this.aviso({ fase: 'pagina', parte: 0 });
    let r = await this.py.pedir({ tipo: 'foto', foto: await foto.arrayBuffer(), compases }), derecha = r.foto;
    while (!r.xml && !r.error) {
      const que = r.pedidos.some(p => p.modelo === 'segnet') ? 'pagina' : r.pedidos.some(p => p.modelo === 'pentagrama') ? 'notas' : 'detalles';
      const listos = await this.ejecutar(r.pedidos, (a, b) => this.aviso({ fase: que === 'detalles' && this.yaNotas ? 'notas' : que, parte: a / b, ...(que === 'notas' ? { a, b } : {}) }));
      this.yaNotas = que === 'notas' || this.yaNotas;
      r = await this.py.pedir({ tipo: 'listos', que: 'avanzar', listos });
    }
    this.yaNotas = false;
    if (r.error) throw Object.assign(new Error(r.error), { codigo: r.error });
    this.aviso({ fase: 'textos' }); let t = null;
    try {
      t = await this.py.pedir({ tipo: 'textos' });
      while (!t.nombres) t = await this.py.pedir({ tipo: 'listos', que: 'avanzar_textos', listos: await this.ejecutar(t.pedidos, () => {}) });
    } catch (e) { console.warn('textos', e); t = null; } // sin nombres también se puede tocar
    return { xml: r.xml, sueltos: r.sueltos, sistemas: r.sistemas, textos: t, tiempos: JSON.parse(r.compases), foto: derecha ? new Blob([derecha], { type: 'image/jpeg' }) : null };
  }
  cerrar() { this.py?.cerrar(); this.grupo?.forEach(o => o.cerrar()); this.listo = null; }
}
