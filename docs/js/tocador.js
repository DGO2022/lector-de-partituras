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
      for (const f of ['js/reloj-audio.js', 'vendor/spessasynth/spessasynth_processor.min.js']) {
        const u = new URL(f, base).href;
        try { await this.ctx.audioWorklet.addModule(u); } catch { // algunos visores solo aceptan el código como blob
          await this.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([await (await fetch(u)).text()], { type: 'text/javascript' })));
        }
      }
      this.syn = new WorkletSynthesizer(this.ctx);
      const tope = this.ctx.createDynamicsCompressor(); tope.threshold.value = -12; tope.ratio.value = 5;
      this.fuera = this.ctx.createGain(); const sube = this.ctx.createGain(); sube.gain.value = 5; this.syn.connect(this.fuera); this.golpes = this.ctx.createGain(); this.golpes.connect(this.fuera); this.fuera.connect(sube).connect(tope); tope.connect(this.ctx.destination);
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
  static canal(i) { const g = Math.floor(i / 15), r = i % 15; return g * 16 + (r < 9 ? r : r + 1); } // de cada 16, el 10 es de batería

  // pistas: [{ gm, volumen 0-1, callada, solo, tr }]
  async ponerPistas(pistas) {
    this.pistas = pistas; if (!this.syn) return;
    // con muchos instrumentos hacen falta más canales; se piden una vez y se espera a que el sintetizador los cree
    const hacen = Tocador.canal(Math.max(0, pistas.length - 1)) + 1; this.canales ??= 16; while (this.canales < hacen) { this.syn.addNewChannel(); this.canales++; }
    for (let i = 0; this.syn.midiChannels.length < hacen && i < 200; i++) await new Promise(r => setTimeout(r, 10));
    await Promise.all([...new Set(pistas.map(p => p.gm))].map(g => this._banco(g)));
    pistas.forEach((p, i) => { const c = Tocador.canal(i); this.syn.programChange(c, p.gm); this.syn.controllerChange(c, 91, 45); });
    this.volumenes();
  }
  volumenes() {
    if (!this.syn) return; const haySolo = this.pistas.some(p => p.solo), n = Math.max(1, this.pistas.length);
    this.pistas.forEach((p, i) => this.syn.midiChannels[Tocador.canal(i)]?.setSystemParameter('gain', p.callada || haySolo && !p.solo ? 0 : p.volumen * p.volumen * 1.6 / Math.sqrt(Math.max(1, n / 2))));
  }
  cargar({ eventos, total, pulsos }) { this.eventos = eventos; this.total = total; this.pulsos = pulsos; if (this.sonando) { this._callar(); this._desde(this.ahora()); } }

  get porSeg() { return this.bpm * this.vel / 60; }                 // negras por segundo
  // Mientras suena, cada tramo dice en qué momento (t0) va la música por una posición (pos) y a qué velocidad (v) sigue
  get _tramo() { return this.tramos[this.tramos.length - 1]; }
  _s(q) { const a = this._tramo; return a.t0 + (q - a.pos) / a.v; }  // a qué hora suena la posición q
  // Lo que se oye en este momento, contando lo que tarda el aparato en sacar el sonido
  ahora() {
    if (!this.sonando) return this.pos;
    const t = this.ctx.currentTime - Math.min(0.6, this.ctx.outputLatency || this.ctx.baseLatency || 0), a = this.tramos.findLast(x => x.t0 <= t);
    return a ? Math.min(this.total, a.pos + (t - a.t0) * a.v) : this.tramos[0].pos;
  }
  _desde(pos) {
    const ya = this.ctx.currentTime, t0 = Math.max(ya + 0.1, (this.mudoHasta || 0) + 0.03); this.pos = this.hecho = pos; this.tramos = [{ pos, t0, v: this.porSeg }]; this.sig = this.golpe = 0;
    this.fuera.gain.cancelScheduledValues(ya); this.fuera.gain.setTargetAtTime(1, Math.max(ya, t0 - 0.03), 0.004);
    while (this.sig < this.eventos.length && this.eventos[this.sig].t < pos - 1e-6) this.sig++;
    while (this.golpe < this.pulsos.length && this.pulsos[this.golpe].t < pos - 1e-6) this.golpe++;
  }
  async tocar() {
    await this.encender(); await this.ponerPistas(this.pistas);
    if (this.pos >= this.total - 0.01) this.pos = 0;
    this._desde(this.pos); this.sonando = true; clearInterval(this.reloj); this.reloj = setInterval(() => this._programar(), 60); this._programar();
  }
  _programar() {
    if (!this.sonando) return;
    const ya = this.ctx.currentTime, s = q => this._s(q);
    // Si el aparato se trabó y ya pasó la hora de lo que sigue, todo se corre junto: así no se amontonan las notas ni se despega el metrónomo
    if (ya > s(this.hecho)) this.tramos.push({ pos: this.hecho, t0: ya + 0.05, v: this.porSeg });
    const a = this._tramo, hasta = Math.max(this.hecho, a.pos + (ya + (document.hidden ? 1.6 : 0.4) - a.t0) * a.v); this.hecho = hasta;
    for (; this.sig < this.eventos.length && this.eventos[this.sig].t < hasta; this.sig++) {
      const e = this.eventos[this.sig], i = e.pista, p = this.pistas[i]; if (!p) continue;
      const c = Tocador.canal(i), m = e.midi + (e.golpeado ? 0 : p.tr || 0); if (m < 0 || m > 127) continue;
      const ini = Math.max(ya, s(e.t)), fin = Math.max(ini + 0.05, s(e.t + e.dur) - 0.012);
      this.syn.noteOn(c, m, e.vel, { time: ini }); this.syn.noteOff(c, m, { time: fin });
    }
    for (; this.golpe < this.pulsos.length && this.pulsos[this.golpe].t < hasta; this.golpe++) { const g = this.pulsos[this.golpe], t = s(g.t); if (this.click && t >= ya) this._tic(t, g.fuerte); }
    if (this.ahora() >= this.total && this.ctx.currentTime > s(this.total) + 0.4) { this.sonando = false; clearInterval(this.reloj); this.pos = 0; this.alAcabar(); }
  }
  _tic(t, fuerte) { const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.frequency.value = fuerte ? 1568 : 1046; g.gain.setValueAtTime(fuerte ? 0.05 : 0.03, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05); o.connect(g).connect(this.golpes); o.start(t); o.stop(t + 0.06); }
  _callar() {
    if (!this.syn) return; const ya = this.ctx.currentTime;
    this.fuera.gain.cancelScheduledValues(ya); this.fuera.gain.setTargetAtTime(0, ya, 0.012); this.mudoHasta = ya + 0.12;
    this.syn.stopAll(false); this.golpes.disconnect(); this.golpes = this.ctx.createGain(); this.golpes.connect(this.fuera); // ver reloj-audio.js
  }
  // Una nota suelta, para oír lo que se corrige
  async probar(pista, midi, golpeado = false, vel = 90) {
    if (this.sonando) return; await this.encender(); await this.ponerPistas(this.pistas); const c = Tocador.canal(pista), p = this.pistas[pista], t = Math.max(this.ctx.currentTime + 0.03, (this.mudoHasta || 0) + 0.03), m = midi + (golpeado ? 0 : p?.tr || 0);
    this.fuera.gain.cancelScheduledValues(0); this.fuera.gain.setTargetAtTime(1, t - 0.02, 0.004); this.syn.noteOn(c, m, vel, { time: t }); this.syn.noteOff(c, m, { time: t + 0.55 });
  }
  pausar() { if (!this.sonando) return; this.pos = this.ahora(); this.sonando = false; clearInterval(this.reloj); this._callar(); }
  ir(pos) { const s = this.sonando; if (s) this._callar(); this.pos = Math.max(0, Math.min(pos, this.total)); if (s) { this._desde(this.pos); this._programar(); } }
  velocidad(bpm, vel) {
    if (!this.sonando) { this.bpm = bpm; this.vel = vel; return; }
    const cambio = bpm * vel / 60 / this._tramo.v;
    if (cambio > 1.3 || cambio < 0.75) { const p = this.ahora(); this.bpm = bpm; this.vel = vel; this._callar(); this._desde(p); this._programar(); return; }
    // Cambio pequeño: lo ya programado sigue igual y la nueva velocidad entra justo después, sin cortar la música
    const h = this.hecho, t0 = this._s(h); this.bpm = bpm; this.vel = vel; if (h > this._tramo.pos) this.tramos.push({ pos: h, t0, v: this.porSeg }); else this._tramo.v = this.porSeg;
  }
}
