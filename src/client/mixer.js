// Reproductor del "doblaje final": vídeo mudo + una pista de audio por jugador,
// sincronizadas por el instante en el que cada móvil empezó a grabar.
// Además puede exportar una única mezcla (vídeo + todas las voces) en .webm.

export async function loadTracks(code) {
  const r = await fetch(`/api/sessions/${code}/tracks`);
  if (!r.ok) throw new Error('tracks');
  return r.json();
}

async function ctxResume(ctx) {
  try {
    await ctx.resume();
  } catch {}
}

export class FinalPlayer {
  /**
   * @param {{video: HTMLVideoElement, clip: any, tracks: any[], onCaption?: Function, onTick?: Function, vocal?: any, bedLevel?: number}} opts
   */
  constructor({ video, clip, tracks, onCaption, onTick, vocal, bedLevel }) {
    this.video = video;
    this.clip = clip;
    this.tracks = tracks;
    this.onCaption = onCaption || (() => {});
    this.onTick = onTick || (() => {});
    this.vocal = vocal || null;
    this.bedLevel = bedLevel == null ? 1 : bedLevel;
    this.ctx = null;
    this.dest = null;
    this.buffers = [];
    this.sources = [];
    this._prepared = false;
    this._tick = null;
    this._pauseTimers = [];
    this.playersByRole = new Map();
    for (const t of tracks) {
      if (t.roleIndex == null) continue;
      const arr = this.playersByRole.get(t.roleIndex) || [];
      arr.push(t.name);
      this.playersByRole.set(t.roleIndex, arr);
    }
    this.lines = (clip?.roles || []).flatMap((role, ri) =>
      (role.lines || []).map((l) => ({ ...l, ri, role }))
    );
  }

  async prepare() {
    if (this._prepared) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    this.dest = this.ctx.createMediaStreamDestination();
    this.buffers = await Promise.all(
      this.tracks.map(async (t) => {
        const ab = await fetch(t.url).then((r) => r.arrayBuffer());
        return await this.ctx.decodeAudioData(ab);
      })
    );
    // El bed (música sin diálogo) también entra en la mezcla de exportación.
    if (this.vocal && this.vocal.ready) this.vocal.connectDest(this.dest);
    this._prepared = true;
  }

  _buildSources() {
    // Los buffer sources solo sirven una vez: se recrean en cada reproducción.
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {}
    }
    this.sources = [];
    const t0 = this.ctx.currentTime + 0.02;
    this.tracks.forEach((t, i) => {
      const buf = this.buffers[i];
      if (!buf) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const gain = this.ctx.createGain();
      gain.gain.value = 1;
      src.connect(gain);
      gain.connect(this.ctx.destination);
      gain.connect(this.dest);
      const offset = Number(t.recStartClipTime) || 0;
      // offset>0: el móvil empezó a grabar cuando el clip ya llevaba offset segundos.
      try {
        if (offset >= 0) {
          src.start(t0, Math.min(offset, Math.max(0, buf.duration - 0.05)));
        } else {
          src.start(t0 - offset, 0);
        }
      } catch (e) {
        console.warn('source start', e);
      }
      this.sources.push(src);
    });
  }

  _startClock() {
    if (this._tick) clearInterval(this._tick);
    this._tick = setInterval(() => {
      const ct = this.video.currentTime;
      this.onTick(ct, this.video.duration || this.clip?.durationSec || 0);
      let active = null;
      for (const l of this.lines) {
        if (ct >= l.t && ct < l.t + l.d) {
          active = l;
          break;
        }
      }
      if (active) {
        const names = this.playersByRole.get(active.ri) || [active.role.name];
        this.onCaption({ text: active.text, name: names.join(' + '), color: active.role.color });
      } else {
        this.onCaption(null);
      }
    }, 120);
  }

  async play() {
    await this.prepare();
    if (this.ctx.state === 'suspended') await ctxResume(this.ctx);
    // Bed: música/ambiente sin diálogo (cancelación de centro) a nivel elegido.
    if (this.vocal && this.vocal.ready) {
      this.vocal.setMode('karaoke', { resume: true });
      this.vocal.setLevel(this.bedLevel);
      this.video.muted = false;
    } else {
      this.video.muted = true;
    }
    this.video.currentTime = 0;
    // PRIMERO el vídeo y DESPUÉS las pistas: si arrancan en relojes distintos
    // (AudioContext vs elemento de vídeo), las voces se despegan de los
    // subtítulos quemados y de la imagen.
    await this.video.play().catch(() => {});
    if (!this.video.paused && this.video.currentTime <= 0) {
      await new Promise((res) => {
        const on = () => {
          clearTimeout(t);
          this.video.removeEventListener('playing', on);
          res();
        };
        const t = setTimeout(() => {
          this.video.removeEventListener('playing', on);
          res();
        }, 800);
        this.video.addEventListener('playing', on);
      });
    }
    this._buildSources();
    this._startClock();
    this._schedulePauses();
  }

  // Pausas grabadas en directo: el vídeo se congela en su instante (s→e) y
  // las pistas de audio siguen corriendo (contienen el tono de sala de esa
  // pausa), que es exactamente lo que ocurrió en directo.
  _schedulePauses() {
    for (const t of this._pauseTimers) clearTimeout(t);
    this._pauseTimers = [];
    for (const p of this.clip?.pauses || []) {
      if (p.e == null || p.e <= p.s) continue;
      this._pauseTimers.push(
        setTimeout(() => {
          try {
            this.video.pause();
          } catch {}
        }, Math.max(0, p.s) * 1000)
      );
      this._pauseTimers.push(
        setTimeout(() => {
          this.video.play().catch(() => {});
        }, p.e * 1000)
      );
    }
  }

  pause() {
    try {
      this.ctx && this.ctx.suspend();
    } catch {}
    this.video.pause();
  }

  async resume() {
    if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
    await this.video.play();
  }

  stop() {
    if (this._tick) clearInterval(this._tick);
    this._tick = null;
    for (const t of this._pauseTimers) clearTimeout(t);
    this._pauseTimers = [];
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {}
    }
    this.sources = [];
    try {
      this.video.pause();
    } catch {}
  }

  // Reproduce una vez entera grabando la mezcla → Blob (vídeo+audio).
  async exportOnce(onProgress) {
    await this.play();
    const capture = this.video.captureStream || this.video.mozCaptureStream;
    if (!capture) throw new Error('no-capture');
    const vs = capture.call(this.video);
    const stream = new MediaStream([
      ...vs.getVideoTracks(),
      ...this.dest.stream.getAudioTracks()
    ]);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
      ? 'video/webm;codecs=vp9,opus'
      : 'video/webm';
    const mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
    const chunks = [];
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((resolve) => {
      mr.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    });
    mr.start(1000);
    const onTime = () => onProgress && onProgress(this.video.currentTime, this.video.duration || 0);
    this.video.addEventListener('timeupdate', onTime);
    await new Promise((resolve) => {
      this.video.onended = resolve;
    });
    this.video.removeEventListener('timeupdate', onTime);
    mr.stop();
    this.video.onended = null;
    return done;
  }
}

export function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 5000);
}
