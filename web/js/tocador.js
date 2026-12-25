// Toca la partitura: programa las notas un poco antes de que suenen, en el reloj del audio.
import { WorkletSynthesizer } from '../vendor/spessasynth/spessasynth.js';
const base = new URL('..', import.meta.url);

export class Tocador {
  constructor() { this.bancos = new Map(); this.pistas = []; this.eventos = []; this.total = 0; this.bpm = 90; this.vel = 1; this.pos = 0; this.sonando = false; this.click = false; this.alAcabar = () => {}; }

  // Hay que llamarlo desde un toque o clic: los navegadores no dejan sonar antes
  async encender() {
    this.ctx ??= new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    return this._listo ??= (async () => {
      const proc = new URL('vendor/spessasynth/spessasynth_processor.min.js', base).href;
      try { await this.ctx.audioWorklet.addModule(proc); } catch { // algunos visores solo aceptan el código como blob
        await this.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([await (await fetch(proc)).text()], { type: 'text/javascript' })));
      }
      this.syn = new WorkletSynthesizer(this.ctx);
      const tope = this.ctx.createDynamicsCompressor(); tope.threshold.value = -12; tope.ratio.value = 5;
      this.fuera = this.ctx.createGain(); const sube = this.ctx.createGain(); sube.gain.value = 5; this.syn.connect(this.fuera); this.fuera.connect(sube).connect(tope); tope.connect(this.ctx.destination);
      await this.syn.isReady;
    })().catch(e => { this._listo = null; throw e; });
  }
  _banco(gm) {
    if (!this.bancos.has(gm)) this.bancos.set(gm, (async () => {
      const r = await fetch(new URL(`sonidos/${gm}.sf3`, base)); if (!r.ok) throw new Error('sonido');
      await this.syn.soundBankManager.addSoundBank(await r.arrayBuffer(), 'gm' + gm);
    })().catch(e => { this.bancos.delete(gm); throw e; }));
    return this.bancos.get(gm);
  }
  static canal(i) { return i < 9 ? i : i + 1; } // el 10 es de batería

  // pistas: [{ gm, volumen 0-1, callada, solo, tr }]
  async ponerPistas(pistas) {
    this.pistas = pistas; if (!this.syn) return;
    while (this.syn.midiChannels.length <= Tocador.canal(pistas.length)) this.syn.addNewChannel();
    await Promise.all([...new Set(pistas.map(p => p.gm))].map(g => this._banco(g)));
    pistas.forEach((p, i) => { const c = Tocador.canal(i); this.syn.programChange(c, p.gm); this.syn.controllerChange(c, 91, 45); });
    this.volumenes();
  }
  volumenes() {
    if (!this.syn) return; const haySolo = this.pistas.some(p => p.solo), n = Math.max(1, this.pistas.length);
    this.pistas.forEach((p, i) => this.syn.midiChannels[Tocador.canal(i)].setSystemParameter('gain', p.callada || haySolo && !p.solo ? 0 : p.volumen * p.volumen * 1.6 / Math.sqrt(Math.max(1, n / 2))));
  }
  cargar({ eventos, total, compases, compuesto }) { this.eventos = eventos; this.total = total; this.compases = compases; this.compuesto = compuesto; if (this.sonando) { this._callar(); this._desde(this.ahora()); } }

  get porSeg() { return this.bpm * this.vel / 60; }                 // negras por segundo
  ahora() { return this.sonando ? Math.min(this.total, Math.max(this.pos, this.pos + (this.ctx.currentTime - this.t0) * this.porSeg)) : this.pos; }
  _desde(pos) {
    // tras callar se espera un instante: lo ya programado se apaga antes de volver a sonar
    const ya = this.ctx.currentTime; this.pos = pos; this.t0 = Math.max(ya + 0.12, (this.mudoHasta || 0) + 0.03); this.sig = 0;
    this.fuera.gain.cancelScheduledValues(ya); this.fuera.gain.setTargetAtTime(1, Math.max(ya, this.t0 - 0.03), 0.004);
    while (this.sig < this.eventos.length && this.eventos[this.sig].t < pos - 1e-6) this.sig++;
    this.golpe = Math.ceil(pos - 1e-6);
  }
  async tocar() {
    await this.encender(); await this.ponerPistas(this.pistas);
    if (this.pos >= this.total - 0.01) this.pos = 0;
    this._desde(this.pos); this.sonando = true; clearInterval(this.reloj); this.reloj = setInterval(() => this._programar(), 60); this._programar();
  }
  _programar() {
    if (!this.sonando) return;
    const hasta = this.pos + (this.ctx.currentTime + (document.hidden ? 1.6 : 0.2) - this.t0) * this.porSeg, s = q => this.t0 + (q - this.pos) / this.porSeg;
    for (; this.sig < this.eventos.length && this.eventos[this.sig].t < hasta; this.sig++) {
      const e = this.eventos[this.sig], i = e.pista, p = this.pistas[i]; if (!p) continue;
      const c = Tocador.canal(i), m = e.midi + (p.tr || 0); if (m < 0 || m > 127) continue;
      const a = Math.max(this.ctx.currentTime, s(e.t)), b = Math.max(a + 0.05, s(e.t + e.dur) - 0.012);
      this.syn.noteOn(c, m, e.vel, { time: a }); this.syn.noteOff(c, m, { time: b });
    }
    if (this.click) for (; this.golpe < hasta && this.golpe < this.total; this.golpe++) this._tic(s(this.golpe), this.compases.some(c => Math.abs(c.t - this.golpe) < 0.01));
    if (this.ahora() >= this.total && this.ctx.currentTime > s(this.total) + 0.4) { this.sonando = false; clearInterval(this.reloj); this.pos = 0; this.alAcabar(); }
  }
  _tic(t, fuerte) { const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.frequency.value = fuerte ? 1568 : 1046; g.gain.setValueAtTime(fuerte ? 0.25 : 0.14, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05); o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + 0.06); }
  _callar() {
    if (!this.syn) return; const ya = this.ctx.currentTime;
    this.fuera.gain.cancelScheduledValues(ya); this.fuera.gain.setTargetAtTime(0, ya, 0.012); this.mudoHasta = ya + 0.24;
    clearTimeout(this.corte); this.corte = setTimeout(() => this.syn.stopAll(true), 215);
  }
  // Una nota suelta, para oír lo que se corrige
  async probar(pista, midi, vel = 90) {
    if (this.sonando) return; await this.encender(); await this.ponerPistas(this.pistas); const c = Tocador.canal(pista), p = this.pistas[pista], t = Math.max(this.ctx.currentTime + 0.03, (this.mudoHasta || 0) + 0.03), m = midi + (p?.tr || 0);
    this.fuera.gain.cancelScheduledValues(0); this.fuera.gain.setTargetAtTime(1, t - 0.02, 0.004); this.syn.noteOn(c, m, vel, { time: t }); this.syn.noteOff(c, m, { time: t + 0.55 });
  }
  pausar() { if (!this.sonando) return; this.pos = this.ahora(); this.sonando = false; clearInterval(this.reloj); this._callar(); }
  ir(pos) { const s = this.sonando; if (s) this._callar(); this.pos = Math.max(0, Math.min(pos, this.total)); if (s) { this._desde(this.pos); this._programar(); } }
  velocidad(bpm, vel) { const p = this.ahora(); this.bpm = bpm; this.vel = vel; if (this.sonando) { this._callar(); this._desde(p); this._programar(); } }
}
