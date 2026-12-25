// Corre en el hilo de audio, antes que el sintetizador.
// Sin esto, el sintetizador cuenta el tiempo desde que arranca y no con el reloj del audio:
// todas las notas salían tarde (120 ms o más) respecto al metrónomo.
const registrar = globalThis.registerProcessor.bind(globalThis);
globalThis.registerProcessor = (nombre, Base) => registrar(nombre, class extends Base {
  constructor(o) {
    super(o); const s = this.core?.synthesizer; if (!s) return; const parar = s.stopAll.bind(s);
    s.stopAll = ya => { parar(ya); if (!ya) { s.eventQueue.length = 0; this.corte = currentTime + 0.06; } }; // olvida lo programado y corta lo que quede sonando
  }
  process(...a) {
    const s = this.core?.synthesizer; if (s) { s.currentTime = currentTime; if (this.corte && currentTime >= this.corte) { this.corte = 0; s.stopAll(true); } }
    return super.process(...a);
  }
});
