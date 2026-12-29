// Saca de FluidR3Mono (MIT) un archivo por instrumento, para bajar solo los que se usan.
// Uso: node partir_sonidos.mjs FluidR3Mono_GM.sf3 ../docs
import fs from 'fs'; import path from 'path'; import { SoundBankLoader, BasicSoundBank } from 'spessasynth_core';
const [,, entrada, web] = process.argv;
if (BasicSoundBank.isSF3DecoderReady) await BasicSoundBank.isSF3DecoderReady;
const crudo = fs.readFileSync(entrada), buf = () => crudo.buffer.slice(crudo.byteOffset, crudo.byteOffset + crudo.length);
const { INSTRUMENTOS } = await import(path.resolve(web, 'js/instrumentos.js'));
// Deja una sola capa de fuerza por zona de teclas
function unaCapa(preset) {
  const F = 90, sirve = r => r.min < 0 || r.min <= F && F <= r.max;
  const filtrar = d => {
    for (let i = d.zones.length - 1; i >= 0; i--)
      if (sirve(d.zones[i].velRange)) d.zones[i].velRange = { min: 0, max: 127 }; else d.deleteZone(i, true);
  };
  filtrar(preset);
  for (const z of preset.zones) filtrar(z.instrument);
}
// Tambores, platillos y sonajas: del juego de orquesta (48) y del normal (0) quedan solo los golpes que se usan,
// guardados como un instrumento cualquiera para que suenen por el mismo camino que los demás
const JUEGOS = { 117: 48, 118: 0 }, DE_KIT = [35, 36, 37, 38, 41, 42, 43, 44, 45, 47, 48, 49, 50, 51, 57];
let total = 0;
for (const gm of [...new Set(INSTRUMENTOS.map(i => i.gm))].sort((a, b) => a - b)) {
  const b = SoundBankLoader.fromArrayBuffer(buf());
  const juego = JUEGOS[gm], queda = b.presets.find(p => juego !== undefined ? p.isGMGSDrum && p.program === juego : p.program === gm && p.bankMSB === 0 && p.bankLSB === 0 && !p.isGMGSDrum);
  for (const p of [...b.presets]) if (p !== queda) b.deletePreset(p);
  if (juego !== undefined) {
    unaCapa(queda); const usa = new Set(INSTRUMENTOS.filter(i => i.gm === gm).flatMap(i => i.kit ? DE_KIT : i.per));
    for (const z of queda.zones) for (let i = z.instrument.zones.length - 1; i >= 0; i--) { const r = z.instrument.zones[i].keyRange; if (r.min >= 0 && ![...usa].some(k => k >= r.min && k <= r.max)) z.instrument.deleteZone(i, true); }
    queda.isGMGSDrum = false; queda.bankMSB = queda.bankLSB = 0; queda.program = gm;
  }
  if (gm === 0) unaCapa(queda); // el piano trae varias capas de fuerza y pesa 10 MB: queda la del medio
  b.removeUnusedElements();
  const sal = Buffer.from(b.writeSF3()); fs.writeFileSync(`${web}/sonidos/${gm}.sf3`, sal); total += sal.length;
  console.log(gm, queda.name, b.samples.length, 'muestras', (sal.length / 1e6).toFixed(2), 'MB');
}
console.log('total', (total / 1e6).toFixed(1), 'MB');
