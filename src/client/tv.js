import QRCode from 'qrcode';
import { connect } from './conn.js';
import { qs, esc, toast, fmtTime, pushBack, getJSON } from './ui.js';
import { FinalPlayer, loadTracks, downloadBlob } from './mixer.js';
import { YTPlayer } from './youtube.js';
import { VocalChain } from './audio.js';
import { burnFirstVideoLayer } from './warmup.js';

// Pantalla principal (Fire TV / navegador de la TV). Es el reloj maestro.
export function mountTV(root) {
  burnFirstVideoLayer(); // Fire OS: quemar la capa de vídeo rota antes que la escena
  let code = null;
  let conn = null;
  let state = null;
  let catalog = null;
  let trailers = null;
  let tmdbResults = null;
  let tmdbQuery = '';
  let searchSeq = 0;
  let searchTimer = null;
  let overlayOpen = false;
  let finalPlayer = null;
  let scheduledStart = null;
  let endedSent = false;
  let autoAdvanced = false;
  let lastSig = '';
  let lastFocusId = null;
  let exporting = false;

  // Reproductor YouTube (tráilers) y cadena de audio para clips locales
  let yt = null;
  let ytClipId = null;
  let ytFailed = false;
  let ytLastPhase = null;
  let ytScheduled = null;
  let ytLoop = true;
  let vocal = null;
  let bedVol = 100; // % de música de fondo durante la grabación

  root.innerHTML = `
    <div class="tv-root" data-phase="lobby">
      <header class="tv-top">
        <div class="brand">🎬 <b>DOBLAJE&nbsp;TV</b><span class="brand-sub">el móvil es el micrófono</span></div>
        <div class="tv-session" id="tv-session"></div>
      </header>
      <main class="tv-main">
        <section class="tv-screen" id="tv-screen">
          <video id="tv-video" playsinline preload="auto"></video>
          <span class="vid-debug" id="vid-debug" hidden></span>
          <div class="tv-hud" id="tv-hud"></div>
          <div class="tv-play-guard hidden" id="tv-play-guard">
            <button data-focus class="btn primary big" id="btn-guard-play">▶ DAR AL PLAY</button>
          </div>
        </section>
        <section class="tv-panel" id="tv-panel"></section>
      </main>
      <div class="tv-overlay hidden" id="tv-overlay"></div>
      <span class="vp-debug" id="vp-debug"></span>
    </div>`;

  const video = qs('#tv-video');
  const hud = qs('#tv-hud');
  const panel = qs('#tv-panel');
  const overlay = qs('#tv-overlay');
  const playGuard = qs('#tv-play-guard');

  const isYT = () => state?.clip?.source === 'youtube';

  // Cadena de audio: conserva música/ambiente y cancela el diálogo (kanal central)
  try {
    vocal = new VocalChain(video);
  } catch {
    vocal = null;
  }
  // Reanudar el AudioContext en el primer gesto del usuario
  const resumeAudio = () => vocal && vocal.resume();
  document.addEventListener('click', resumeAudio, { passive: true });
  document.addEventListener('keydown', resumeAudio, { passive: true });

  // Fin del clip (vídeo local) → subida automática de pistas en los móviles.
  video.addEventListener('ended', () => {
    if (state && state.phase === 'playing' && !endedSent && conn) {
      endedSent = true;
      conn.send({ t: 'record-end' });
    }
  });

  // ── Diagnóstico en pantalla (Fire TV) ──
  // Muestra el estado real del <video>: tiempo, readyState, tamaño en px,
  // pausa y código de error. Si el WebView pausa al arrancar (bug conocido
  // en algunos Fire TV), se reintenta hasta3 veces mientras deba reproducir.
  const vidDebug = qs('#vid-debug');
  let playRetries = 0;
  const updateVidDebug = () => {
    if (!vidDebug) return;
    const r = video.getBoundingClientRect();
    const holder = qs('.yt-holder');
    const hr = holder ? holder.getBoundingClientRect() : null;
    vidDebug.hidden = false;
    vidDebug.textContent =
      (isYT() && hr
        ? `YT ${Math.round(hr.width)}×${Math.round(hr.height)} st${yt && yt._state != null ? yt._state : '-'} t${yt ? Math.round(yt.getCurrentTime() || 0) : 0}`
        : `▶${video.currentTime.toFixed(1)} rs${video.readyState} ${Math.round(r.width)}×${Math.round(r.height)}` +
          `${video.paused ? ' ⏸' : ''}${video.error ? ' e' + video.error.code : ''}`) +
      ` v:${vocal ? (vocal.ready ? 'ok' : '…') + '/' + (vocal.ctx ? vocal.ctx.state : '?') : 'sin'}` +
      ` apk:${window.__apk || 'web'}` +
      (window.__warmupBurnt ? ' burn✓' : '');
  };
  // Ticker: el badge se actualiza aunque el clip sea de YouTube (sin eventos
  // de <video>) para que siempre se pueda leer en una foto de la TV.
  setInterval(updateVidDebug, 1000);
  video.addEventListener('timeupdate', updateVidDebug);
  video.addEventListener('loadeddata', updateVidDebug);
  video.addEventListener('error', updateVidDebug);
  video.addEventListener('play', updateVidDebug);
  video.addEventListener('playing', () => {
    playRetries = 0;
    updateVidDebug();
  });
  video.addEventListener('pause', () => {
    updateVidDebug();
    const phase = state?.phase;
    if (
      ['preview', 'scripts', 'playing'].includes(phase) &&
      video.currentTime > 0 &&
      !video.ended &&
      video.style.display !== 'none' &&
      playRetries < 3
    ) {
      playRetries++;
      setTimeout(() => {
        if (video.paused && ['preview', 'scripts', 'playing'].includes(state?.phase)) {
          video.play().catch(() => {});
        }
      }, 400);
    }
  });

  boot();

  // Strip de diagnóstico: viewport CSS, densidad, fase y layout (1col/2col).
  function updateVpDebug() {
    const el = qs('#vp-debug');
    if (!el) return;
    const dpr = Math.round((window.devicePixelRatio || 1) * 100) / 100;
    const cols = getComputedStyle(qs('.tv-main')).gridTemplateColumns.split(' ').length;
    el.textContent = `vw:${window.innerWidth}×${window.innerHeight} dpr:${dpr} · ${state?.phase || '—'} · ${cols}col`;
  }
  window.addEventListener('resize', updateVpDebug);
  setInterval(updateVpDebug, 2000);
  updateVpDebug();

  // ── Pantalla completa en la tele ──
  // Se intenta al cargar (algunos TV browsers lo permiten sin gesto) y se
  // reintenta con el primer toque/mando por si el navegador exige gesto.
  function tryFullscreen() {
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        const p = el.requestFullscreen({ navigationUI: 'hide' });
        if (p && p.catch) p.catch(() => {});
      }
    } catch {}
  }
  tryFullscreen();
  const unlockFs = () => {
    tryFullscreen();
    window.removeEventListener('pointerdown', unlockFs);
    window.removeEventListener('keydown', unlockFs);
    window.removeEventListener('touchstart', unlockFs);
  };
  window.addEventListener('pointerdown', unlockFs);
  window.addEventListener('keydown', unlockFs);
  window.addEventListener('touchstart', unlockFs);

  async function boot() {
    try {
      if (code) {
        const r = await fetch(`/api/sessions/${code}`);
        if (!r.ok) code = null;
      }
      if (!code) {
        const r = await fetch('/api/sessions', { method: 'POST' });
        const j = await r.json();
        code = j.code;
        try {
          localStorage.setItem('dubtv.tvCode', code);
        } catch {}
      }
    } catch (e) {
      panel.innerHTML = `<div class="card"><h2>⚠️ Sin conexión con el servidor</h2><p>${esc(e.message)}</p><button data-focus class="btn primary" onclick="location.reload()">Reintentar</button></div>`;
      return;
    }

    qs('#tv-session').innerHTML = `
      <span class="muted">Sesión</span> <b class="code-chip">${code}</b>
      <span class="online" id="tv-online"></span>
      <button data-focus class="btn ghost small" id="btn-new">↻ Nueva</button>`;
    qs('#btn-new').onclick = () => {
      try {
        localStorage.removeItem('dubtv.tvCode');
      } catch {}
      location.reload();
    };

    conn = connect({ code, role: 'tv' });
    conn.on('hello-ok', (m) => {
      state = m.state;
      render(true);
    });
    conn.on('state', (m) => {
      state = m.state;
      render(false);
    });
    conn.on('error', (m) => {
      if (m.code === 'no-players') toast('Espera a que al menos un jugador se una', 'err');
      if (m.code === 'no-clip') toast('No hay escena disponible para ese número de jugadores', 'err');
    });

    // Reloj maestro: la TV emite su tiempo a los móviles.
    setInterval(() => {
      if (!conn || !state) return;
      if (!['preview', 'scripts', 'playing'].includes(state.phase)) return;
      conn.send({
        t: 'time',
        clipTime: currentClipTime(),
        tvNow: Date.now()
      });
    }, 250);

    // HUD en directo durante la grabación.
    setInterval(() => {
      if (state && state.phase === 'playing') tickPlayingHud();
    }, 120);

    render(true);
  }

  function currentClipTime() {
    if (isYT()) return yt ? yt.getCurrentTime() : null;
    return video.src ? video.currentTime : null;
  }

  function playersByRole() {
    const map = new Map();
    for (const p of state?.players || []) {
      if (p.roleIndex == null) continue;
      const arr = map.get(p.roleIndex) || [];
      arr.push(p.name);
      map.set(p.roleIndex, arr);
    }
    return map;
  }

  function currentLine(ct) {
    const clip = state?.clip;
    if (!clip || !clip.roles?.length) return null;
    for (const role of clip.roles) {
      for (const l of role.lines || []) {
        if (ct >= l.t && ct < l.t + l.d) return { ...l, role };
      }
    }
    return null;
  }

  // ---------------- VÍDEO / YOUTUBE ----------------
  function destroyYT() {
    if (yt) {
      try {
        yt.destroy();
      } catch {}
      yt = null;
    }
    ytClipId = null;
    ytLastPhase = null;
    ytScheduled = null;
    const h = qs('#yt-holder');
    if (h) h.remove();
  }

  async function mountYT(clip) {
    const screen = qs('#tv-screen');
    let holder = qs('#yt-holder');
    if (!holder) {
      holder = document.createElement('div');
      holder.id = 'yt-holder';
      holder.className = 'yt-holder';
      screen.insertBefore(holder, hud);
    }
    holder.innerHTML = `<div id="yt-node"></div>`;
    yt = new YTPlayer('yt-node', clip.youtubeId);
    try {
      await yt.load();
      ytFailed = false;
      yt.onEnded = () => {
        if (!state) return;
        if (['preview', 'scripts'].includes(state.phase) && ytLoop) {
          yt.seekTo(0);
          yt.play();
        } else if (state.phase === 'playing' && !endedSent && conn) {
          endedSent = true;
          conn.send({ t: 'record-end' });
        }
      };
      yt.onError = () => {
        toast('YouTube rechazó este vídeo (puede estar bloqueado para embeber)', 'err');
      };
    } catch (e) {
      console.warn('YouTube no disponible', e);
      ytFailed = true;
      holder.innerHTML = `<div class="hud-placeholder">
        <span class="ph-icon">📺</span>
        <b>YouTube no está disponible aquí</b>
        <span class="muted">La vista previa de Arena bloquea iframes externos.<br/>En tu dominio desplegado (Cloudflare) los trailers se reproducen con normalidad.</span>
      </div>`;
    }
  }

  function ensureMedia() {
    const clip = state?.clip;
    if (!clip) {
      video.removeAttribute('src');
      video.load();
      video.style.display = '';
      destroyYT();
      return;
    }
    if (clip.source === 'youtube') {
      video.pause();
      video.removeAttribute('src');
      video.style.display = 'none';
      if (ytClipId !== clip.youtubeId) {
        destroyYT();
        ytClipId = clip.youtubeId;
        mountYT(clip);
      }
      return;
    }
    // Clip local (mp4 con voz original)
    video.style.display = '';
    destroyYT();
    if (video.dataset.clipId !== clip.id) {
      video.dataset.clipId = clip.id;
      video.src = clip.video;
      video.loop = ['preview', 'scripts'].includes(state.phase);
      endedSent = false;
      scheduledStart = null;
      if (vocal && vocal.ready) video.muted = false;
      else video.muted = ['playing', 'final'].includes(state.phase);
      video.load();
    }
  }

  function applyAudioMode() {
    const phase = state?.phase;
    if (!vocal || !vocal.ready || isYT()) return;
    if (['preview', 'scripts'].includes(phase)) {
      vocal.setMode('bypass', { resume: true });
      vocal.setLevel(1);
      video.muted = false;
      if (video.paused && scheduledStart == null) video.play().catch(() => {});
    } else if (phase === 'playing') {
      vocal.setMode('karaoke', { resume: true });
      vocal.setLevel(bedVol / 100);
      video.muted = false;
    } else if (phase === 'final') {
      vocal.setMode('karaoke', { resume: true });
      vocal.setLevel(bedVol / 100);
      video.muted = false;
    } else if (vocal) {
      // lobby / collecting
      if (!video.paused) video.pause();
    }
  }

  // ---------------- RENDER ----------------
  function render(force) {
    if (!state) return;
    const sig = [
      state.phase,
      state.clip?.id || '-',
      state.players.map((p) => `${p.id}:${p.connected ? 1 : 0}:${p.uploaded ? 1 : 0}:${p.roleIndex ?? 'x'}`).join(','),
      overlayOpen ? 'ov' : ''
    ].join('|');
    const changed = force || sig !== lastSig;
    lastSig = sig;

    const online = state.players.filter((p) => p.connected).length;
    const el = qs('#tv-online');
    if (el) el.textContent = `· ${online} jugador${online === 1 ? '' : 'es'} en línea`;

    ensureMedia();

    // Layout por fase: el lobby va a ancho completo (sin columna de vídeo).
    const tvRoot = qs('.tv-root');
    if (tvRoot) tvRoot.dataset.phase = state.phase || 'lobby';
    updateVpDebug();

    if (changed) {
      lastFocusId = document.activeElement?.id || null;
      renderPanel();
      renderHud();
      if (lastFocusId) {
        const back = document.getElementById(lastFocusId);
        if (back) back.focus({ preventScroll: true });
      }
    }

    onPhaseLogic();
  }

  function onPhaseLogic() {
    const phase = state.phase;

    if (isYT()) {
      // ---- control por fases del reproductor de YouTube ----
      if (yt && !ytFailed && ytLastPhase !== phase) {
        ytLastPhase = phase;
        if (phase === 'preview' || phase === 'scripts') {
          yt.setVolume(100);
          yt.seekTo(0);
          yt.play();
        } else if (phase === 'collecting' || phase === 'lobby') {
          yt.pause();
        }
      }
      if (phase === 'playing' && state.clipStart && ytScheduled !== state.clipStart && yt && !ytFailed) {
        ytScheduled = state.clipStart;
        endedSent = false;
        yt.pause();
        yt.seekTo(0);
        const delay = Math.max(0, state.clipStart - Date.now());
        setTimeout(() => {
          if (state?.phase === 'playing' && yt) {
            yt.setVolume(bedVol);
            yt.play();
          }
        }, delay);
      }
      if (phase !== 'playing') ytScheduled = null;
    } else {
      // ---- clips locales ----
      if (phase === 'playing' && state.clipStart) {
        if (scheduledStart !== state.clipStart) {
          scheduledStart = state.clipStart;
          endedSent = false;
          video.loop = false;
          video.pause();
          video.currentTime = 0;
          const delay = Math.max(0, state.clipStart - Date.now());
          if (delay > 0) {
            setTimeout(() => {
              if (state?.phase === 'playing') video.play().catch(() => showPlayGuard());
            }, delay);
          } else {
            video.play().catch(() => showPlayGuard());
          }
        }
        if (video.ended && !endedSent) {
          endedSent = true;
          conn.send({ t: 'record-end' });
        }
      }
      if (phase === 'preview' || phase === 'scripts') {
        video.loop = true;
        if (video.paused && scheduledStart == null) video.play().catch(() => {});
      }
      if (phase === 'lobby' || phase === 'collecting') {
        if (!video.paused) video.pause();
      }
    }

    applyAudioMode();

    // Auto-avanza a resultado cuando todos han subido su pista
    if (phase === 'collecting') {
      const all = state.players.length > 0 && state.players.every((p) => p.uploaded);
      if (all && !autoAdvanced) {
        autoAdvanced = true;
        setTimeout(() => {
          if (state?.phase === 'collecting') conn.send({ t: 'phase', phase: 'final' });
        }, 900);
      }
    } else {
      autoAdvanced = false;
    }

    if (phase !== 'final' && finalPlayer) {
      finalPlayer.stop();
      finalPlayer = null;
      playGuard.classList.add('hidden');
      if (vocal && !isYT()) vocal.setMode('bypass', { resume: true });
    }

    if (phase === 'final' && !finalPlayer && state.clip) {
      initFinal();
    }
  }

  function showPlayGuard() {
    playGuard.classList.remove('hidden');
    const b = qs('#btn-guard-play');
    b.onclick = async () => {
      playGuard.classList.add('hidden');
      if (finalPlayer) await finalPlayer.play().catch(() => {});
      else if (isYT()) yt && yt.play();
      else video.play().catch(() => {});
      vocal && vocal.resume();
    };
    b.focus();
  }

  async function initFinal() {
    try {
      const { clip, tracks } = await loadTracks(code);
      if (!tracks.length) throw new Error('sin pistas');
      if (isYT()) return await initFinalYT(clip || state.clip, tracks);
      finalPlayer = new FinalPlayer({
        video,
        clip: clip || state.clip,
        tracks,
        vocal,
        bedLevel: bedVol / 100,
        onCaption: setCaption,
        onTick: setFinalTick
      });
      await finalPlayer.play().catch(() => showPlayGuard());
    } catch (e) {
      console.error(e);
      panel.innerHTML = `<div class="card"><h2>⚠️ No se pudieron cargar las grabaciones</h2><p>${esc(e.message)}</p></div>`;
    }
  }

  // Resultado con tráiler de YouTube: vídeos de los jugadores sobre el bed del trailer.
  async function initFinalYT(clip, tracks) {
    if (ytFailed || !yt) {
      // intenta montarlo ya
      await mountYT(clip);
    }
    if (ytFailed) throw new Error('YouTube no disponible');
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    const dest = ctx.createMediaStreamDestination();
    const buffers = await Promise.all(
      tracks.map(async (t) => {
        const ab = await fetch(t.url).then((r) => r.arrayBuffer());
        return await ctx.decodeAudioData(ab);
      })
    );
    const playersByRole = new Map();
    for (const t of tracks) {
      if (t.roleIndex == null) continue;
      const arr = playersByRole.get(t.roleIndex) || [];
      arr.push(t.name);
      playersByRole.set(t.roleIndex, arr);
    }
    let sources = [];
    let pauseTimers = [];
    const startAll = () => {
      sources.forEach((s) => {
        try {
          s.stop();
        } catch {}
      });
      sources = [];
      const t0 = ctx.currentTime + 0.1;
      tracks.forEach((t, i) => {
        const buf = buffers[i];
        if (!buf) return;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const g = ctx.createGain();
        src.connect(g);
        g.connect(ctx.destination);
        g.connect(dest);
        const off = Number(t.recStartClipTime) || 0;
        try {
          if (off >= 0) src.start(t0, Math.min(off, Math.max(0, buf.duration - 0.05)));
          else src.start(t0 - off, 0);
        } catch {}
        sources.push(src);
      });
    };
    finalPlayer = {
      isYTBed: true,
      async play() {
        if (ctx.state === 'suspended') await ctx.resume();
        yt.setVolume(Math.max(1, Math.round(bedVol * 0.6)));
        yt.seekTo(0);
        yt.play();
        // Esperar a que YouTube arranque de verdad antes de las pistas de
        // audio: si no, el buffering del iframe despega las voces de los
        // subtítulos (reloj del AudioContext ≠ reloj de YouTube).
        await new Promise((res) => {
          const t0 = Date.now();
          const poll = setInterval(() => {
            let t = 0;
            try {
              t = yt.getCurrentTime() || 0;
            } catch {}
            if (t > 0.05 || Date.now() - t0 > 2500) {
              clearInterval(poll);
              res();
            }
          }, 100);
        });
        startAll();
        startClock();
        // Pausas grabadas en directo: congelar el bed de YT en sus instantes
        // (las pistas de los móviles siguen sonando, como en directo).
        for (const t of pauseTimers) clearTimeout(t);
        pauseTimers = [];
        for (const p of clip?.pauses || []) {
          if (p.e == null || p.e <= p.s) continue;
          pauseTimers.push(setTimeout(() => { try { yt.pause(); } catch {} }, Math.max(0, p.s) * 1000));
          pauseTimers.push(setTimeout(() => { try { yt.play(); } catch {} }, p.e * 1000));
        }
      },
      pause() {
        yt.pause();
        try {
          ctx.suspend();
        } catch {}
      },
      async resume() {
        if (ctx.state === 'suspended') await ctx.resume();
        yt.play();
      },
      stop() {
        stopClock();
        for (const t of pauseTimers) clearTimeout(t);
        pauseTimers = [];
        sources.forEach((s) => {
          try {
            s.stop();
          } catch {}
        });
        try {
          yt.pause();
        } catch {}
        try {
          ctx.close();
        } catch {}
      },
      async exportOnce() {
        throw new Error('export-yt');
      }
    };
    let clock = null;
    const startClock = () => {
      stopClock();
      clock = setInterval(() => {
        const ct = yt.getCurrentTime();
        const dur = yt.getDuration() || clip.durationSec || 0;
        setFinalTick(ct, dur);
        let active = null;
        for (const r of clip.roles || []) {
          for (const l of r.lines || []) {
            if (ct >= l.t && ct < l.t + l.d) active = { ...l, r };
          }
        }
        setCaption(
          active
            ? {
                text: active.text,
                name: (playersByRole.get(clip.roles.indexOf(active.r)) || [active.r.name]).join(' + '),
                color: active.r.color
              }
            : null
        );
      }, 120);
    };
    const stopClock = () => clock && clearInterval(clock);
    await finalPlayer.play().catch(() => showPlayGuard());
  }

  function setCaption(cap) {
    const c = qs('#hud-caption');
    if (!c) return;
    if (cap) {
      c.innerHTML = `<span class="cap-name" style="color:${esc(cap.color)}">${esc(cap.name)}</span><span class="cap-text">${esc(cap.text)}</span>`;
      c.classList.remove('hidden');
    } else {
      c.classList.add('hidden');
    }
  }

  function setFinalTick(ct, dur) {
    const bar = qs('#hud-bar');
    const time = qs('#hud-time');
    if (bar && dur) bar.style.width = `${Math.min(100, (ct / dur) * 100)}%`;
    if (time) time.textContent = `${fmtTime(ct)} / ${fmtTime(dur || 0)}`;
  }

  // ---------------- PANEL POR FASE ----------------
  function renderPanel() {
    const phase = state.phase;
    if (phase === 'lobby') return renderLobby();
    if (phase === 'preview' || phase === 'scripts') return renderPreview();
    if (phase === 'playing') return renderPlaying();
    if (phase === 'collecting') return renderCollecting();
    if (phase === 'final') return renderFinal();
  }

  function renderLobby() {
    const n = state.players.length;
    panel.innerHTML = `
      <div class="lobby">
        <div class="qr-card card">
          <img id="qr-img" alt="QR para unirse" width="230" height="230" />
          <div class="big-code" aria-label="código de sesión">${code.split('').map((c) => `<span>${c}</span>`).join('')}</div>
          <p class="muted">Escanea el QR con el móvil<br/>o entra en <b>${esc(location.host)}/join</b></p>
        </div>
        <div class="lobby-side">
          <h2>Esperando jugadores <span class="count-pill">${n}</span></h2>
          <ul class="chips">
            ${state.players.map((p) => `<li class="chip ${p.connected ? 'on' : ''}">${esc(p.name)} ${p.connected ? '🟢' : '⚪️'}</li>`).join('') || '<li class="muted">Aún nadie se ha unido…</li>'}
          </ul>
          <div class="btn-row">
            <button data-focus class="btn primary" id="btn-catalog">📚 Elegir escena</button>
            <button data-focus class="btn gold" id="btn-auto" ${n ? '' : 'disabled'}>✨ Automática por nº de jugadores</button>
          </div>
          <p class="hint">Escenas con guión (doblaje por turnos) o <b>tráilers de YouTube</b> (doblaje libre). La app elige el fragmento adecuado al número de jugadores.</p>
        </div>
      </div>`;

    const joinUrl = `${location.origin}/join?c=${code}`;
    QRCode.toDataURL(joinUrl, { margin: 1, width: 460, color: { dark: '#111318', light: '#ffffff' } })
      .then((url) => {
        const img = qs('#qr-img');
        if (img) img.src = url;
      })
      .catch((e) => console.error('QR', e));

    qs('#btn-catalog').onclick = openCatalog;
    qs('#btn-auto').onclick = autoPickAndPreview;
  }

  async function autoPickAndPreview() {
    try {
      const n = state.players.filter((p) => p.connected).length || state.players.length;
      const j = await getJSON(`/api/catalog/pick?n=${n}`);
      if (!j.clipId) return toast('Sin escenas para ese número de jugadores', 'err');
      conn.send({ t: 'phase', phase: 'preview', clipId: j.clipId });
    } catch (e) {
      toast('No se pudo elegir la escena', 'err');
    }
  }

  function renderPreview() {
    const clip = state.clip;
    if (!clip) {
      panel.innerHTML = `<div class="card center"><h2>Elige una escena para empezar</h2>
        <div class="btn-row"><button data-focus class="btn primary" id="btn-catalog">📚 Catálogo</button>
        <button data-focus class="btn gold" id="btn-auto" ${state.players.length ? '' : 'disabled'}>✨ Automática</button></div></div>`;
      qs('#btn-catalog').onclick = openCatalog;
      qs('#btn-auto').onclick = autoPickAndPreview;
      return;
    }
    const free = clip.source === 'youtube';
    const movieTitle = clip.movieTitle || '';
    const reparto =
      state.phase === 'scripts'
        ? `<div class="reparto">
          ${free
            ? `<span class="role-pill" style="--c:#4cc9f0">🎙 <b>Doblaje libre</b> — sin guión, cada uno dobla cuando quiera</span>`
            : state.players.map((p) => {
                const role = clip.roles[p.roleIndex ?? 0];
                if (!role) return '';
                return `<span class="role-pill" style="--c:${esc(role.color)}">${esc(p.name)} → <b>${esc(role.name)}</b>${p.shared ? ' *' : ''}</span>`;
              }).join('')}
        </div>`
        : '';

    panel.innerHTML = `
      <div class="preview-bar">
        <div class="scene-info">
          <span class="badge live">🔊 Voz original · español de España</span>
          ${free ? '<span class="badge">📺 YouTube · doblaje libre</span>' : ''}
          <h2>${esc(clip.title)}</h2>
          <p class="muted">${esc(movieTitle)}${clip.durationSec ? ' · ' + fmtTime(clip.durationSec) : ''} · ${state.players.length} jugadores${state.phase === 'scripts' ? ' · guiones enviados a los móviles' : ''}</p>
        </div>
        <div class="controls">
          <button data-focus class="btn ghost" id="c-restart" title="Reiniciar">⏮ Reiniciar</button>
          <button data-focus class="btn ghost" id="c-play">⏯ Pausa</button>
          <button data-focus class="btn ghost ${(free ? ytLoop : video.loop) ? 'on' : ''}" id="c-loop">🔁 Bucle</button>
        </div>
        <div class="btn-row">
          <button data-focus class="btn ghost" id="btn-change">🔄 Cambiar escena</button>
          ${state.phase === 'preview'
            ? `<button data-focus class="btn primary" id="btn-assign" ${state.players.length ? '' : 'disabled'}>👥 Repartir personajes</button>`
            : `<button data-focus class="btn rec big" id="btn-start" ${state.players.length ? '' : 'disabled'}>🎙 ¡Empezar grabación!</button>`}
        </div>
        ${reparto}
        ${state.phase === 'scripts' ? '<p class="hint">Repite la preview las veces que queráis antes de empezar. 🎵 En los clips locales la música y el ambiente se conservan: solo se cancela el diálogo original.</p>' : ''}
      </div>`;

    qs('#c-restart').onclick = () => {
      if (free) {
        yt && yt.seekTo(0);
        yt && yt.play();
      } else {
        video.currentTime = 0;
        video.play().catch(() => {});
      }
      vocal && vocal.resume();
    };
    qs('#c-play').onclick = () => {
      if (free) {
        if (!yt) return;
        // alterna pausa/play según el estado actual
        if (yt._state === 1) yt.pause();
        else yt.play();
      } else if (video.paused) video.play().catch(() => {});
      else video.pause();
      vocal && vocal.resume();
    };
    qs('#c-loop').onclick = (e) => {
      if (free) {
        ytLoop = !ytLoop;
        e.currentTarget.classList.toggle('on', ytLoop);
      } else {
        video.loop = !video.loop;
        e.currentTarget.classList.toggle('on', video.loop);
      }
    };
    qs('#btn-change').onclick = openCatalog;
    const assign = qs('#btn-assign');
    if (assign) assign.onclick = () => conn.send({ t: 'assign', clipId: clip.source === 'youtube' ? undefined : clip.id });
    const start = qs('#btn-start');
    if (start) {
      start.onclick = () => {
        endedSent = false;
        scheduledStart = null;
        ytScheduled = null;
        // volumen guía por defecto: locales al 100 (karaoke ya quita la voz), YT al 25
        conn.send({ t: 'record-start', clipStart: Date.now() + 3800 });
      };
    }
  }

  function renderPlaying() {
    const free = isYT();
    panel.innerHTML = `
      <div class="now-playing">
        <div class="np-left">
          <span class="rec-badge"><span class="rec-dot"></span> GRABANDO</span>
          <h2>${esc(state.clip?.title || '')}</h2>
        </div>
        <div class="np-progress"><div class="np-bar" id="np-bar" style="width:0%"></div></div>
        <span class="np-time" id="np-time">0:00</span>
        <p class="hint">${free
          ? '📺 Trailer de YouTube con voz guía al ' + bedVol + '%: se escucha música y ambiente a bajo volumen. Los móviles doblan en libre con su guion.'
          : '🎵 Música y ambiente conservados; el diálogo original cancelado en tiempo real. Las voces se graban en cada móvil.'}</p>
      </div>`;
  }

  // Controles SOBRE el vídeo durante la grabación (pausa / parar / volumen).
  function bindTransport() {
    const pauseBtn = qs('#t-pause');
    const stopBtn = qs('#t-stop');
    const vol = qs('#np-vol');
    if (vol) {
      vol.oninput = () => {
        bedVol = Number(vol.value);
        const val = qs('#np-vol-val');
        if (val) val.textContent = bedVol + '%';
        if (isYT()) {
          if (yt && state.phase === 'playing') yt.setVolume(bedVol);
        } else if (vocal && vocal.ready) {
          vocal.setLevel(bedVol / 100);
        }
      };
    }
    if (!pauseBtn || !stopBtn) return;
    const pausedNow = () => !!state?.paused || (state?.pauses || []).some((p) => p.e == null);
    pauseBtn.textContent = pausedNow() ? '▶ Reanudar' : '⏸ Pausa';
    pauseBtn.onclick = () => {
      const ct = isYT() ? yt?.getCurrentTime?.() || 0 : video.currentTime;
      if (pausedNow()) {
        conn.send({ t: 'resume', ct });
        if (isYT()) yt && yt.play();
        else video.play().catch(() => {});
        vocal && vocal.resume();
      } else {
        conn.send({ t: 'pause', ct });
        if (isYT()) yt && yt.pause();
        else video.pause();
      }
      setTimeout(() => {
        const p = qs('#t-pause');
        if (p) p.textContent = pausedNow() ? '▶ Reanudar' : '⏸ Pausa';
      }, 250);
    };
    stopBtn.onclick = () => {
      endedSent = true;
      conn.send({ t: 'record-end' });
      toast('⏹ Grabación detenida — subiendo las voces…');
    };
  }

  function tickPlayingHud() {
    const ct = currentClipTime();
    const dur = isYT() ? yt?.getDuration() || 0 : video.duration;
    if (!dur || ct == null) return;
    const bar = qs('#np-bar');
    const time = qs('#np-time');
    if (bar) bar.style.width = `${(ct / dur) * 100}%`;
    if (time) time.textContent = `${fmtTime(ct)} / ${fmtTime(dur)}`;
  }

  function renderCollecting() {
    const any = state.players.some((p) => p.uploaded);
    if (yt) yt.pause();
    panel.innerHTML = `
      <div class="collecting card">
        <h2>🎬 Fin del clip — subiendo voces…</h2>
        <div class="upload-grid">
          ${state.players.map((p) => {
            const role = state.clip?.roles?.[p.roleIndex ?? 0];
            return `<div class="up-card ${p.uploaded ? 'done' : ''}">
              <span class="up-av" style="--c:${esc(role?.color || '#888')}">${esc(p.name[0] || '?')}</span>
              <div><b>${esc(p.name)}</b><br/><span class="muted">${esc(role?.name || 'doblaje libre')}</span></div>
              <span class="up-status">${p.uploaded ? '✅' : p.connected ? '⟳' : '…'}</span>
            </div>`;
          }).join('')}
        </div>
        <div class="btn-row">
          <button data-focus class="btn primary big" id="btn-final" ${any ? '' : 'disabled'}>▶ Ver resultado</button>
          <button data-focus class="btn ghost" id="btn-wait">Esperar a todos</button>
        </div>
        <p class="hint">${any ? 'Ya hay voces listas. Puedes ver el resultado cuando quieras.' : 'Esperando a que los móviles suban su grabación…'}</p>
      </div>`;
    qs('#btn-final').onclick = () => conn.send({ t: 'phase', phase: 'final' });
    qs('#btn-wait').onclick = () => toast('Volverás al resultado cuando todos suban su pista');
  }

  function renderFinal() {
    panel.innerHTML = `
      <div class="final-bar">
        <div class="scene-info">
          <span class="badge gold">🏆 ¡Doblaje completado!</span>
          <h2>${esc(state.clip?.title || '')}</h2>
        </div>
        <div class="btn-row">
          <button data-focus class="btn ghost" id="f-replay">🔁 Repetir</button>
          ${isYT() ? '' : '<button data-focus class="btn gold" id="f-export">⬇ Exportar vídeo</button>'}
          <button data-focus class="btn ghost" id="btn-change">🔄 Nueva escena</button>
          <button data-focus class="btn ghost" id="btn-lobby">🏠 Lobby</button>
        </div>
        <p class="hint">${isYT()
          ? 'Las voces se mezclan sobre el trailer (bed al ' + Math.round(bedVol * 0.6) + '%). La exportación de archivo está disponible con clips locales.'
          : 'La mezcla con todas las voces queda guardada en la sesión: se puede volver a ver con «Repetir» o desde <b>/watch?c=' + code + '</b>.'}</p>
      </div>`;

    qs('#f-replay').onclick = async () => {
      if (finalPlayer) await finalPlayer.play().catch(() => showPlayGuard());
    };
    const exp = qs('#f-export');
    if (exp) exp.onclick = doExport;
    qs('#btn-change').onclick = openCatalog;
    qs('#btn-lobby').onclick = () => {
      if (finalPlayer) finalPlayer.stop();
      finalPlayer = null;
      destroyYT();
      conn.send({ t: 'phase', phase: 'lobby' });
    };
  }

  async function doExport() {
    if (exporting || !finalPlayer) return;
    exporting = true;
    const btn = qs('#f-export');
    if (btn) btn.disabled = true;
    toast('Exportando: el clip se reproducirá una vez completo…');
    try {
      const blob = await finalPlayer.exportOnce((ct, dur) => {
        if (btn) btn.textContent = `⬇ ${Math.round((ct / (dur || 1)) * 100)}%`;
      });
      downloadBlob(blob, `doblaje-${code}-${state.clip?.id || 'clip'}.webm`);
      fetch(`/api/sessions/${code}/final`, {
        method: 'POST',
        headers: { 'content-type': 'video/webm' },
        body: blob
      }).catch(() => {});
      toast('✅ Vídeo exportado y guardado en la sesión');
    } catch (e) {
      console.error(e);
      toast('No se pudo exportar: ' + e.message, 'err');
    } finally {
      exporting = false;
      const b = qs('#f-export');
      if (b) {
        b.disabled = false;
        b.textContent = '⬇ Exportar vídeo';
      }
    }
  }

  // ---------------- HUD (sobre el vídeo) ----------------
  function renderHud() {
    const phase = state.phase;
    if (phase === 'playing') {
      hud.innerHTML = `
        <div class="hud-top"><span class="rec-badge"><span class="rec-dot"></span> GRABANDO</span>${isYT() ? '<span class="badge">📺 YouTube · guía ' + bedVol + '%</span>' : '<span class="badge live">🎵 sin diálogo original</span>'}</div>
        <div class="hud-paused hidden" id="hud-paused">⏸ PAUSADO</div>
        <div class="countdown hidden" id="hud-count"></div>
        <div class="hud-caption hidden" id="hud-caption"></div>
        <div class="tv-transport" id="tv-transport">
          <button data-focus class="btn tp" id="t-pause">⏸ Pausa</button>
          <button data-focus class="btn tp danger" id="t-stop">⏹ Parar</button>
          <label class="vol-row tp-vol" data-focus-wrap>
            <span>🎵</span>
            <input type="range" id="np-vol" min="0" max="100" value="${bedVol}" />
            <b id="np-vol-val">${bedVol}%</b>
          </label>
        </div>`;
      bindTransport();
    } else if (phase === 'final') {
      hud.innerHTML = `<div class="hud-caption hidden" id="hud-caption"></div>
        <div class="hud-bottom"><div class="np-progress"><div class="np-bar" id="hud-bar" style="width:0%"></div></div><span class="np-time" id="hud-time"></span></div>`;
    } else if (phase === 'preview' || phase === 'scripts') {
      hud.innerHTML = `<div class="hud-top right"><span class="badge live">🔊 Voz original · español de España</span></div>`;
    } else if (phase === 'lobby') {
      hud.innerHTML = `<div class="hud-placeholder">
        <span class="ph-icon">🎞️</span>
        <b>Elige una escena para empezar</b>
        <span class="muted">Escenas con guión o trailers de YouTube</span>
      </div>`;
    } else {
      hud.innerHTML = '';
    }
  }

  // Cuenta atrás + cartel de turno durante la grabación.
  setInterval(() => {
    if (!state || state.phase !== 'playing') return;
    // Pausa activa → cartel grande + etiqueta del botón al día.
    const paused = !!state.paused || (state.pauses || []).some((p) => p.e == null);
    const hp = qs('#hud-paused');
    if (hp) hp.classList.toggle('hidden', !paused);
    const tp = qs('#t-pause');
    if (tp && tp.textContent !== (paused ? '▶ Reanudar' : '⏸ Pausa')) {
      tp.textContent = paused ? '▶ Reanudar' : '⏸ Pausa';
    }
    if (!state.clipStart) return;
    const count = qs('#hud-count');
    if (!count) return;
    const left = state.clipStart - Date.now();
    if (left > 0) {
      count.classList.remove('hidden');
      count.textContent = String(Math.max(1, Math.ceil(left / 1000)));
    } else {
      count.classList.add('hidden');
      const cap = qs('#hud-caption');
      if (!cap) return;
      if (state.clip?.free || !state.clip?.roles?.length) {
        // doblaje libre: líneas del guion (subtítulos) si las hay
        const caps = state.clip?.caption;
        let text = '¡Los móviles están grabando!';
        let label = 'DOBLAJE LIBRE';
        if (caps?.length) {
          label = 'GUIÓN';
          const ct = currentClipTime();
          const l = ct != null && caps.find((c) => ct >= c.t && ct < c.t + c.d);
          if (l) text = l.text;
        }
        cap.innerHTML = `<span class="cap-name" style="color:#f5c542">${label}</span><span class="cap-text">${esc(text)}</span>`;
        cap.classList.remove('hidden');
        return;
      }
      const ct = currentClipTime();
      if (ct == null) return;
      const l = currentLine(ct);
      const byRole = playersByRole();
      if (l) {
        const names = byRole.get(state.clip.roles.indexOf(l.role)) || [l.role.name];
        cap.innerHTML = `<span class="cap-name" style="color:${esc(l.role.color)}">${esc(names.join(' + '))}</span><span class="cap-text">${esc(l.text)}</span>`;
        cap.classList.remove('hidden');
      } else {
        cap.classList.add('hidden');
      }
    }
  }, 120);

  // ---------------- CATÁLOGO ----------------
  async function openCatalog() {
    if (overlayOpen) return;
    overlayOpen = true;
    overlay.classList.remove('hidden');
    pushBack(closeCatalog);
    overlay.innerHTML = `<div class="overlay-card"><h2>Cargando catálogo…</h2></div>`;
    try {
      const [cat, tr] = await Promise.all([
        catalog ? null : getJSON('/api/catalog'),
        trailers ? null : getJSON('/api/trailers')
      ]);
      if (cat) catalog = cat;
      if (tr) trailers = tr;
    } catch (e) {
      overlay.innerHTML = `<div class="overlay-card"><h2>⚠️ Error de catálogo</h2></div>`;
      return;
    }
    renderCatalog('');
  }

  function closeCatalog() {
    overlayOpen = false;
    overlay.classList.add('hidden');
    overlay.innerHTML = '';
  }

  // Botón «atrás» del mando de la TV (lo llama el APK por JS bridge).
  // 'handled' = dio un paso atrás dentro de la app · 'root' = menú principal
  // (el APK entonces pregunta si quiere salir de la aplicación).
  window.__tvBack = () => {
    try {
      if (overlayOpen) {
        closeCatalog();
        return 'handled';
      }
      const ph = state?.phase || 'lobby';
      if (ph === 'lobby') return 'root';
      if (!conn) return 'root';
      if (ph === 'preview') {
        conn.send({ t: 'phase', phase: 'lobby' });
        return 'handled';
      }
      if (ph === 'scripts') {
        if (state.clip?.source === 'youtube') conn.send({ t: 'phase', phase: 'preview', clip: state.clip });
        else if (state.clip) conn.send({ t: 'phase', phase: 'preview', clipId: state.clip.id });
        return 'handled';
      }
      if (ph === 'final') {
        conn.send({ t: 'phase', phase: 'lobby' });
        return 'handled';
      }
      // playing / collecting: no se abandona a medias
      toast(ph === 'playing' ? 'Grabación en marcha: usa ⏸ Pausa o ⏹ Parar' : 'Esperando a que suban las voces…');
      return 'handled';
    } catch {
      return 'root';
    }
  };

  function renderCatalog(query) {
    const n = state.players.filter((p) => p.connected).length || state.players.length;
    const q = (query || '').toLowerCase().trim();
    const match = (s) => !q || String(s || '').toLowerCase().includes(q);
    const movies = (catalog.movies || []).filter((m) => match(m.title) || m.clips.some((c) => match(c.title)));
    const trs = (trailers?.trailers || []).filter((t) => match(t.title) || match(t.movieTitle));
    const tmdb = (catalog.tmdb || []).filter((x) => match(x.title));

    overlay.innerHTML = `
      <div class="overlay-card">
        <header class="ov-head">
          <h2>📚 Catálogo</h2>
          <div class="btn-row">
            <input data-focus class="ov-search" id="cat-search" placeholder="🔍 Buscar película…" value="${esc(query || '')}" />
            <button data-focus class="btn gold" id="cat-auto">✨ Automática para ${n || '—'} jugador${n === 1 ? '' : 'es'}</button>
            <button data-focus class="btn ghost" id="cat-refresh">⟳ Actualizar</button>
            <button data-focus class="btn ghost" id="cat-close">✖ Cerrar</button>
          </div>
        </header>

        ${tmdbResults !== null
          ? tmdbResults.length
            ? `<h3 class="ov-sub">🔎 Encontrados por título — «${esc(tmdbQuery)}»</h3>
        <div class="sr-grid">
          ${tmdbResults
            .map(
              (r, i) => `
            <article class="sr-card">
              ${r.poster
                ? `<img class="sr-poster" src="${esc(r.poster)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'" />`
                : `<div class="sr-poster sr-empty">🎬</div>`}
              <div class="sr-body">
                <b>${esc(r.movieTitle)}</b>
                <span class="muted">${esc(r.year || '')}${r.youtubeId ? '' : ' · sin tráiler en español'}</span>
                ${r.youtubeId
                  ? `<div class="tmdb-actions">
                  <button data-focus class="btn small gold" data-sr-ver="${i}">▶ Ver</button>
                  <button data-focus class="btn small" data-sr-add="${i}">➕ Añadir</button>
                </div>`
                  : ''}
              </div>
            </article>`
            )
            .join('')}
        </div>`
            : `<p class="hint">Sin resultados para «${esc(tmdbQuery)}» (prueba con otro título).</p>`
          : ''}

        ${movies.length
          ? `<h3 class="ov-sub">🎬 Escenas con guión — doblaje por turnos</h3>
        <div class="movie-grid">
          ${movies
            .map(
              (m) => `
            <article class="movie-card">
              <div class="movie-backdrop" style="background-image:url('${esc(m.backdrop)}')">
                <span class="badge">${esc(m.genre)}</span>
              </div>
              <div class="movie-body">
                <h3>${esc(m.title)} <span class="muted">${m.year}</span></h3>
                <p class="syn">${esc(m.synopsis)}</p>
                <ul class="clip-list">
                  ${m.clips
                    .map(
                      (c) => `<li><button data-focus data-clip="${esc(c.id)}" class="clip-btn">
                        ${esc(c.title)}
                        <span class="badge">${c.minPlayers}–${c.maxPlayers} jug.</span>
                        <span class="muted">${fmtTime(c.durationSec)}</span>
                      </button></li>`
                    )
                    .join('')}
                </ul>
              </div>
            </article>`
            )
            .join('')}
        </div>`
          : ''}

        ${trs.length
          ? `<h3 class="ov-sub">📺 Trailers de YouTube — doblaje libre (embed oficial, sin descargas)</h3>
        <div class="yt-grid">
          ${trs
            .map(
              (t) => `<button data-focus class="yt-card"
                data-ytid="${esc(t.youtubeId)}"
                data-yttitle="${esc(t.title)}"
                data-ytmovie="${esc(t.movieTitle || '')}"
                data-ytcast="${t.castellano ? '1' : '0'}">
                <img class="yt-thumb" src="https://i.ytimg.com/vi/${esc(t.youtubeId)}/hqdefault.jpg" alt="" loading="lazy" onerror="this.style.visibility='hidden'" />
                <span class="yt-badge">${t.castellano ? '🇪🇸 castellano' : '🌍 español'}</span>
                <span class="yt-info"><b>${esc(t.title)}</b><span class="muted">${esc(t.year || '')}</span></span>
              </button>`
            )
            .join('')}
        </div>
        ${trailers?.curatedOnly ? '<p class="hint">💡 Con una <b>TMDB_API_KEY</b> gratis el catálogo de trailers se amplía automáticamente con los estrenos en español de España.</p>' : ''}`
          : ''}

        ${tmdb.length
          ? `<h3 class="ov-sub">🎬 Catálogo general (TMDB) — para explorar</h3>
             <div class="poster-grid">
              ${tmdb
                .map(
                  (x) => `<div class="poster" ${x.poster ? `style="background-image:url('${esc(x.poster)}')"` : ''}>
                    <div class="poster-info"><b>${esc(x.title)}</b><span class="muted">${esc(x.year || '')}</span></div>
                  </div>`
                )
                .join('')}
             </div>`
          : ''}
      </div>`;

    qs('#cat-close').onclick = closeCatalog;
    qs('#cat-auto').onclick = async () => {
      closeCatalog();
      await autoPickAndPreview();
    };
    const search = qs('#cat-search');
    search.oninput = () => {
      const v = search.value;
      renderCatalog(v);
      const s = qs('#cat-search');
      s.focus();
      s.setSelectionRange(v.length, v.length);
      // Búsqueda por título en TMDB (además del filtro local), con debounce.
      clearTimeout(searchTimer);
      searchTimer = setTimeout(doTmdbSearch, 600);
    };
    search.onkeydown = (e) => {
      if (e.key === 'Enter') {
        clearTimeout(searchTimer);
        doTmdbSearch();
      }
    };

    async function doTmdbSearch() {
      const el = qs('#cat-search');
      if (!el || !overlayOpen) return;
      const q = el.value.trim();
      if (q.length < 3) {
        if (tmdbResults !== null) {
          tmdbResults = null;
          tmdbQuery = '';
          renderCatalog(el.value);
        }
        return;
      }
      const seq = ++searchSeq;
      try {
        const res = await getJSON('/api/trailers/search?q=' + encodeURIComponent(q));
        if (seq !== searchSeq || !overlayOpen) return;
        tmdbQuery = q;
        tmdbResults = res.results || [];
        const cur = qs('#cat-search');
        const v = cur ? cur.value : q;
        renderCatalog(v);
        const s = qs('#cat-search');
        if (s) {
          s.focus();
          s.setSelectionRange(v.length, v.length);
        }
      } catch {}
    }

    qs('#cat-refresh').onclick = async () => {
      const btn = qs('#cat-refresh');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '⟳ Actualizando…';
      }
      try {
        const res = await getJSON('/api/trailers?refresh=1');
        trailers = res;
        toast(`✅ Catálogo actualizado: ${res.trailers.length} tráilers`);
      } catch (e) {
        toast('No se pudo actualizar (' + e.message + ')', 'err');
      }
      if (overlayOpen) {
        const v = qs('#cat-search') ? qs('#cat-search').value : '';
        renderCatalog(v);
      }
    };
    overlay.querySelectorAll('[data-clip]').forEach((b) => {
      b.onclick = () => {
        const clipId = b.getAttribute('data-clip');
        closeCatalog();
        conn.send({ t: 'phase', phase: 'preview', clipId });
      };
    });
    overlay.querySelectorAll('[data-ytid]').forEach((b) => {
      b.onclick = async () => {
        const ytId = b.getAttribute('data-ytid');
        closeCatalog();
        // Guión del tráiler (subtítulos en español) para los móviles.
        let caption = null;
        try {
          const r = await fetch('/api/captions/' + encodeURIComponent(ytId));
          const j = await r.json();
          if (Array.isArray(j.lines) && j.lines.length) caption = j.lines;
        } catch {}
        conn.send({
          t: 'phase',
          phase: 'preview',
          clip: {
            id: 'yt-' + ytId,
            source: 'youtube',
            youtubeId: ytId,
            title: b.getAttribute('data-yttitle'),
            movieTitle: b.getAttribute('data-ytmovie'),
            castellano: b.getAttribute('data-ytcast') === '1',
            caption
          }
        });
      };
    });

    // Resultados del buscador por título: ▶ Ver (lo reproduce ya)
    // y ➕ Añadir (lo verifica con oEmbed y lo guarda para todos).
    overlay.querySelectorAll('[data-sr-ver]').forEach((b) => {
      b.onclick = () => {
        const r = tmdbResults && tmdbResults[+b.getAttribute('data-sr-ver')];
        if (!r || !r.youtubeId) return;
        closeCatalog();
        conn.send({
          t: 'phase',
          phase: 'preview',
          clip: {
            id: 'yt-' + r.youtubeId,
            source: 'youtube',
            youtubeId: r.youtubeId,
            title: r.title,
            movieTitle: r.movieTitle,
            castellano: !!r.castellano
          }
        });
      };
    });
    overlay.querySelectorAll('[data-sr-add]').forEach((b) => {
      b.onclick = async () => {
        const idx = +b.getAttribute('data-sr-add');
        const r = tmdbResults && tmdbResults[idx];
        if (!r || !r.youtubeId) return;
        b.disabled = true;
        b.textContent = '⏳ Añadiendo…';
        try {
          const resp = await fetch('/api/trailers/add', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(r)
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) throw new Error(data.error || String(resp.status));
          if (trailers && !trailers.trailers.some((x) => x.youtubeId === r.youtubeId)) {
            trailers.trailers.unshift(data.item || r);
          }
          tmdbResults = tmdbResults.filter((x) => x.youtubeId !== r.youtubeId);
          if (!tmdbResults.length) tmdbResults = null;
          toast(`➕ Añadido: ${r.movieTitle} — ya sale en la lista`);
          if (overlayOpen) {
            const v = qs('#cat-search') ? qs('#cat-search').value : '';
            renderCatalog(v);
          }
        } catch (e) {
          toast('No se pudo añadir: ' + e.message, 'err');
          b.disabled = false;
          b.textContent = '➕ Añadir';
        }
      };
    });
  }
}
