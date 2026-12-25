// Corre homr (Python) dentro del navegador con Pyodide. No ejecuta los modelos: los pide.
import { loadPyodide } from '../vendor/pyodide/pyodide.mjs';
let py, lector, lectura;
const base = new URL('.', import.meta.url).href;

async function iniciar() {
  py = await loadPyodide({ indexURL: new URL('../vendor/pyodide/', import.meta.url).href, stdout: () => {}, stderr: () => {} });
  await py.loadPackage(['numpy', 'opencv-python', 'pillow', 'typing-extensions'], { messageCallback: () => {}, checkIntegrity: false });
  await py.loadPackage(base + 'homr-1.0.0-py3-none-any.whl', { messageCallback: () => {} });
  py.FS.writeFile('/home/pyodide/lector.py', await (await fetch(base + 'lector.py')).text());
  lector = py.pyimport('lector');
}
const aJs = p => { const b = p.getBuffer(); const r = { data: b.data.slice(), dims: [...b.shape] }; b.release(); return r; };

function avanzar(que = 'avanzar') {
  const r = lectura[que](), o = r.toJs({ dict_converter: Object.fromEntries }); r.destroy();
  if (o.xml || o.error || o.nombres) return o;
  o.pedidos = [];
  for (const { clave, modelo } of JSON.parse(lector.lista_pedidos())) {
    const par = lector.pedidos.get(clave), ent = par.get(1), e = {};
    for (const n of ent.keys()) { const a = ascont(ent.get(n)); e[n] = aJs(a); a.destroy(); }
    o.pedidos.push({ clave, modelo, entradas: e }); ent.destroy(); par.destroy();
  }
  return o;
}
let ascont, aNp;
onmessage = async ({ data: m }) => {
  try {
    let r;
    if (m.tipo === 'iniciar') {
      await iniciar();
      ascont = py.runPython('import numpy as np\nnp.ascontiguousarray');
      aNp = py.runPython('def _f(d, s):\n    return np.asarray(d.to_py()).reshape([int(x) for x in s.to_py()]).copy()\n_f');
      lector.fijar_formas(py.toPy(m.formas)); lector.fijar_alfabeto(py.toPy(m.alfabeto));
    } else if (m.tipo === 'foto') {
      if (lectura) lectura.destroy();
      const F = '/home/pyodide/foto.jpg'; py.FS.writeFile(F, new Uint8Array(m.foto));
      const giro = lector.enderezar(F);
      lector.listos.clear(); const c = py.toPy(m.compases || null); lectura = lector.Lectura(F, c); c?.destroy?.();
      r = avanzar(); if (giro) r.foto = py.FS.readFile(F).buffer;
    } else if (m.tipo === 'listos') {
      for (const { clave, r: arr } of m.listos) {
        const l = py.runPython('[]'); for (const a of arr) { const n = aNp(a.data, a.dims); l.append(n); n.destroy(); }
        lector.listos.set(clave, l); l.destroy();
      }
      r = avanzar(m.que);
    } else if (m.tipo === 'textos') r = avanzar('avanzar_textos');
    postMessage({ id: m.id, ok: 1, r });
  } catch (e) { postMessage({ id: m.id, error: String(e && e.message || e) }); }
};
