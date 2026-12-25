// Ejecuta los modelos (redes neuronales) con ONNX Runtime. La página abre varios de estos
// a la vez para leer varios trozos de la partitura en paralelo.
import * as ort from '../vendor/ort/ort.wasm.min.mjs';
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;

const sesiones = {};

// Los pesos viajan en 8 bits; aquí vuelven a 32 (ver herramientas/comprimir_modelos.py)
function abrir(buf) {
  const v = new DataView(buf), n = v.getUint32(4, true);
  const ind = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n)));
  const sal = new Uint8Array(ind.tam), ent = new Uint8Array(buf);
  let p = 8 + n, q = 0;
  for (const t of ind.trozos) {
    if (t[0] === 'c') { sal.set(ent.subarray(p, p + t[1]), q); p += t[1]; q += t[1]; continue; }
    const [, c, k] = t;
    const esc = new Float32Array(buf.slice(p, p + 4 * c)); p += 4 * c;
    const ints = new Int8Array(buf, p, c * k); p += c * k;
    const f = new Float32Array(c * k);
    for (let i = 0, j = 0; i < c; i++) { const e = esc[i]; for (let l = 0; l < k; l++, j++) f[j] = ints[j] * e; }
    sal.set(new Uint8Array(f.buffer), q); q += f.byteLength;
  }
  return sal;
}
const cargar = async (nombre, buf) => {
  if (sesiones[nombre]) return;
  sesiones[nombre] = await ort.InferenceSession.create(abrir(buf), { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false });
};
const maximo = (d, desde, n) => { let m = desde; for (let i = desde + 1; i < desde + n; i++) if (d[i] > d[m]) m = i; return m - desde; };

async function segnet({ input }) {
  const g = input.data, n = g.length, x = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) x[i] = x[i + n] = x[i + 2 * n] = g[i];
  const r = (await sesiones.segnet.run({ input: new ort.Tensor('float32', x, [1, 3, 320, 320]) })).output;
  const d = r.data, clases = r.dims[1], out = new Uint8Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (let c = 1; c < clases; c++) if (d[c * n + i] > d[m * n + i]) m = c; out[i] = m; }
  return [{ data: out, dims: [320, 320] }];
}

// Un pentagrama se lee en dos pasos: primero se mira la imagen y después se dicta símbolo por símbolo.
// Van separados para no tener las dos redes en memoria a la vez (en el celular importa).
async function mirar({ input }) {
  const g = input.data, x = new Float32Array(g.length);
  for (let i = 0; i < x.length; i++) x[i] = (g[i] / 255 - 0.7931) / 0.1738;
  const r = (await sesiones.encoder.run({ input: new ort.Tensor('float32', x, [1, 1, 256, 1280]) })).output;
  return [{ data: r.data.slice(), dims: [...r.dims] }];
}
async function dictar({ input }) {
  const ctx = new ort.Tensor('float32', input.data, input.dims);
  const corto = new ort.Tensor('float32', ctx.data.slice(0, 512), [1, 1, 512]);
  const uno = v => new ort.Tensor('int64', BigInt64Array.of(BigInt(v)), [1, 1]);
  let f = [1, 0, 0, 0, 0];
  const e = {}; for (let i = 0; i < 32; i++) e['cache_in' + i] = new ort.Tensor('float32', new Float32Array(0), [1, 8, 0, 64]);
  const fichas = [], lugares = [];
  for (let s = 0; s < 608; s++) {
    e.rhythms = uno(f[0]); e.pitchs = uno(f[1]); e.lifts = uno(f[2]); e.articulations = uno(f[3]); e.slurs = uno(f[4]);
    e.context = s ? corto : ctx; e.cache_len = new ort.Tensor('int64', BigInt64Array.of(BigInt(s)), [1]);
    const o = await sesiones.decoder.run(e);
    const mejor = n => { const t = o[n], k = t.dims[2]; return maximo(t.data, t.data.length - k, k); };
    const r = mejor('out_rhythms'), p = mejor('out_pitchs'), l = mejor('out_lifts'), pos = mejor('out_positions'), a = mejor('out_articulations'), sl = mejor('out_slurs');
    for (let i = 0; i < 32; i++) e['cache_in' + i] = o['cache_out' + i];
    if (r === 2) break;
    fichas.push(r, p, l, a, sl, pos); lugares.push(o.attention.data[0], o.attention.data[1]);
    f = [r, p, l, a, sl];
  }
  return [{ data: Int32Array.from(fichas), dims: [fichas.length / 6, 6] }, { data: Float32Array.from(lugares), dims: [lugares.length / 2, 2] }];
}

// Palabras: de miles de letras posibles solo interesan las latinas
let letras;
async function texto(e) {
  const o = (await sesiones.texto.run({ x: new ort.Tensor('float32', e.x.data, e.x.dims) })), t = o[sesiones.texto.outputNames[0]], [, n, k] = t.dims, d = t.data;
  const f = new Int32Array(n), p = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (const l of letras) if (d[i * k + l] > d[i * k + m]) m = l; f[i] = m; p[i] = d[i * k + m]; }
  return [{ data: f, dims: [n] }, { data: p, dims: [n] }];
}
async function otro(modelo, entradas) {
  const e = {}; for (const n in entradas) e[n] = new ort.Tensor('float32', entradas[n].data, entradas[n].dims);
  const s = sesiones[modelo], o = await s.run(e);
  return s.outputNames.map(n => ({ data: o[n].data.slice(), dims: [...o[n].dims] }));
}

onmessage = async ({ data: m }) => {
  try {
    if (m.tipo === 'cargar') { if (m.letras) letras = m.letras; await cargar(m.nombre, m.buf); return postMessage({ id: m.id, ok: 1 }); }
    if (m.tipo === 'soltar') { for (const n of m.nombres) if (sesiones[n]) { await sesiones[n].release(); delete sesiones[n]; } return postMessage({ id: m.id, ok: 1 }); }
    const r = m.modelo === 'segnet' ? await segnet(m.entradas) : m.modelo === 'encoder' ? await mirar(m.entradas) : m.modelo === 'decoder' ? await dictar(m.entradas) : m.modelo === 'texto' ? await texto(m.entradas) : await otro(m.modelo, m.entradas);
    postMessage({ id: m.id, ok: 1, r }, r.map(a => a.data.buffer));
  } catch (e) { postMessage({ id: m.id, error: String(e && e.message || e) }); }
};
