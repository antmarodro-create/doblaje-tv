// Motor de audio para la TV: conserva música/ambiente y atenúa los diálogos.
//
// Los diálogos de cine van casi siempre PANNEADOS AL CENTRO de la imagen estéreo,
// mientras que la música y el ambiente están extendidos en los canales L/R.
// Truco clásico "karaoke": cancelar el centro (L-R / R-L) y reinyectar el grave
// por debajo de ~140 Hz (que también va centrado en mucha música).
// Resultado: la voz original cae mucho, la música y el ambiente se mantienen.

export class VocalChain {
  constructor(el) {
    this.el = el;
    this.ctx = null;
    this.ready = false;
    this.karaoke = false;
    this.dry = 0; // 0 = diálogo fully cancelado … 1 = sin procesar
    this._init();
  }

  async _init() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      const ctx = this.ctx;

      this.source = ctx.createMediaElementSource(this.el);

      // --- rama "karaoke" (cancelación de centro) ---
      const splitter = ctx.createChannelSplitter(2);
      const merger = ctx.createChannelMerger(2);
      const gLL = ctx.createGain(); // L → izquierdo (+)
      const gLR = ctx.createGain(); // L → derecho   (−)
      const gRL = ctx.createGain(); // R → izquierdo  (−)
      const gRR = ctx.createGain(); // R → derecho    (+)
      gLL.gain.value = 1;
      gLR.gain.value = -1;
      gRL.gain.value = -1;
      gRR.gain.value = 1;
      this.source.connect(splitter);
      splitter.connect(gLL, 0);
      splitter.connect(gLR, 0);
      splitter.connect(gRL, 1);
      splitter.connect(gRR, 1);
      gLL.connect(merger, 0, 0);
      gRL.connect(merger, 0, 0);
      gLR.connect(merger, 0, 1);
      gRR.connect(merger, 0, 1);

      // --- rama de graves (recupera el bombo/bajo centrado que la cancelación mata) ---
      const mid = ctx.createGain();
      mid.gain.value = 0.5; // (L+R)/2 aproximado con ambas entradas
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 140;
      lp.Q.value = 0.7;
      const bassGain = ctx.createGain();
      bassGain.gain.value = 0.9;
      this.source.connect(mid);
      mid.connect(lp);
      lp.connect(bassGain);

      // --- mezcla final: dry (original) vs karaoke vs graves ---
      this.kGain = ctx.createGain(); // salida de la rama karaoke
      this.kGain.gain.value = 1;
      this.bGain = ctx.createGain(); // graves
      this.bGain.gain.value = 1;
      this.dGain = ctx.createGain(); // dry / bypass
      this.dGain.gain.value = 0;

      merger.connect(this.kGain);
      bassGain.connect(this.bGain);
      this.source.connect(this.dGain);

      // Volumen maestro del "bed" (música de fondo durante la grabación).
      this.master = ctx.createGain();
      this.master.gain.value = 1;
      this.kGain.connect(this.master);
      this.bGain.connect(this.master);
      this.dGain.connect(this.master);
      this.master.connect(ctx.destination);

      this.ready = true;
      this._apply();
    } catch (e) {
      console.warn('VocalChain no disponible:', e);
      this.ready = false;
    }
  }

  // mode: 'bypass' (voz original completa) | 'karaoke' (sin diálogos)
  setMode(mode, { resume = false } = {}) {
    this.karaoke = mode === 'karaoke';
    if (resume) this.resume();
    this._apply();
  }

  setDry(v) {
    this.dry = Math.min(1, Math.max(0, v));
    this._apply();
  }

  // Volumen del bed0..1 (regulador "música de fondo" de la TV)
  setLevel(v) {
    if (!this.ready) return;
    this.master.gain.setTargetAtTime(Math.min(1, Math.max(0, v)), this.ctx.currentTime, 0.05);
  }

  _apply() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const dry = this.karaoke ? this.dry : 1;
    const kar = this.karaoke ? 1 - this.dry : 0;
    this.dGain.gain.setTargetAtTime(dry, t, 0.05);
    this.kGain.gain.setTargetAtTime(kar, t, 0.05);
    this.bGain.gain.setTargetAtTime(this.karaoke ? kar : 0, t, 0.05);
  }

  async resume() {
    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {}
    }
  }

  suspend() {
    // no suspendemos: el resto de la app puede necesitar el mismo contexto
  }

  // Enviar también el bed (música sin diálogo) a un destino de mezcla/exportación.
  connectDest(node) {
    if (!this.ready || this._extraDest === node) return;
    this._extraDest = node;
    this.master.connect(node);
  }
}
