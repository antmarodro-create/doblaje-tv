import QRCode from 'qrcode';
import { connect } from './conn.js';
import { qs, esc, toast, fmtTime, pushBack, getJSON } from './ui.js';
import { FinalPlayer, loadTracks, downloadBlob } from './mixer.js';

// Pantalla principal (Fire TV / navegador de la TV). Es el reloj maestro.
export function mountTV(root) {
  let code = null;
  let conn = null;
  let state = null;
  let catalog = null;
  let overlayOpen = false;
  let finalPlayer = null;
  let scheduledStart = null;
  let endedSent = false;
  let autoAdvanced = false;
  let lastSig = '';
  let lastFocusId = null;
  let exporting = false;

  root.innerHTML = `
    <div class="tv-root">
      <header class="tv-top">
        <div class="brand">🎬 <b>DOBLAJE&nbsp;TV</b><span class="brand-sub">el móvil es el micrófono</span></div>
        <div class="tv-session" id="tv-session"></div>
      </header>
      <main class="tv-main">
        <section class="tv-screen" id="tv-screen">
          <video id="tv-video" playsinline preload="auto"></video>
          <div class="tv-hud" id="tv-hud"></div>
          <div class="tv-play-guard hidden" id="tv-play-guard">
            <button data-focus class="btn primary big" id="btn-guard-play">▶ DAR AL PLAY</button>
          </div>
        </section>
        <section class="tv-panel" id="tv-panel"></section>
      </main>
      <div class="tv-overlay hidden" id="tv-overlay"></div>
    </div>`;

  const video = qs('#tv-video');
  const hud = qs('#tv-hud');
  const panel = qs('#tv-panel');
  const overlay = qs('#tv-overlay');
  const playGuard = qs('#tv-play-guard');

  // Fin del clip → subida automática de pistas en los móviles.
  video.addEventListener('ended', () => {
    if (state && state.phase === 'playing' && !endedSent && conn) {
      endedSent = true;
      conn.send({ t: 'record-end' });
    }
  });
  video.addEventListener('error', () => {
    if (state && state.phase === 'playing' && video.error && video.error.code === 4 && conn && !endedSent) {
      // sin fuente: no bloqueamos la partida
      console.warn('vídeo sin fuente', video.error);
    }
  });

  boot();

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
        clipTime: video.src ? video.currentTime : null,
        tvNow: Date.now()
      });
    }, 250);

    // HUD en directo durante la grabación.
    setInterval(() => {
      if (state && state.phase === 'playing') tickPlayingHud();
    }, 120);

    render(true);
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
    if (!clip) return null;
    for (const role of clip.roles) {
      for (const l of role.lines || []) {
        if (ct >= l.t && ct < l.t + l.d) return { ...l, role };
      }
    }
    return null;
  }

  function ensureVideo() {
    const clip = state?.clip;
    if (!clip) {
      video.removeAttribute('src');
      video.load();
      return;
    }
    if (video.dataset.clipId !== clip.id) {
      video.dataset.clipId = clip.id;
      video.src = clip.video;
      video.loop = ['preview', 'scripts'].includes(state.phase);
      video.muted = state.phase === 'playing' || state.phase === 'final';
      video.load();
      endedSent = false;
      scheduledStart = null;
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

    ensureVideo();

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

    // Reprogramar inicio de grabación
    if (phase === 'playing' && state.clipStart) {
      if (scheduledStart !== state.clipStart) {
        scheduledStart = state.clipStart;
        endedSent = false;
        video.loop = false;
        video.muted = true;
        video.pause();
        video.currentTime = 0;
        const delay = Math.max(0, state.clipStart - Date.now());
        video.play().catch(() => {
          /* se lanzará al llegar el contador a cero */
        });
        if (delay > 0) {
          video.pause();
          setTimeout(() => {
            if (state?.phase === 'playing') video.play().catch(() => showPlayGuard());
          }, delay);
        }
      }
      if (video.ended && !endedSent) {
        endedSent = true;
        conn.send({ t: 'record-end' });
      }
    }

    // Fin del clip detectado por evento
    if (phase === 'playing' && video.ended && !endedSent) {
      endedSent = true;
      conn.send({ t: 'record-end' });
    }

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
    }

    if (phase === 'final' && !finalPlayer && state.clip) {
      initFinal();
    }

    if (phase === 'preview' || phase === 'scripts') {
      video.loop = true;
      if (video.paused && scheduledStart == null) video.play().catch(() => {});
    }
    if (phase === 'lobby' || phase === 'collecting') {
      if (!video.paused) video.pause();
    }
  }

  function showPlayGuard() {
    playGuard.classList.remove('hidden');
    const b = qs('#btn-guard-play');
    b.onclick = async () => {
      playGuard.classList.add('hidden');
      if (finalPlayer) await finalPlayer.play().catch(() => {});
      else video.play().catch(() => {});
    };
    b.focus();
  }

  async function initFinal() {
    try {
      const { clip, tracks } = await loadTracks(code);
      if (!tracks.length) throw new Error('sin pistas');
      finalPlayer = new FinalPlayer({
        video,
        clip: clip || state.clip,
        tracks,
        onCaption: (cap) => {
          const c = qs('#hud-caption');
          if (!c) return;
          if (cap) {
            c.innerHTML = `<span class="cap-name" style="color:${esc(cap.color)}">${esc(cap.name)}</span><span class="cap-text">${esc(cap.text)}</span>`;
            c.classList.remove('hidden');
          } else {
            c.classList.add('hidden');
          }
        },
        onTick: (ct, dur) => {
          const bar = qs('#hud-bar');
          const time = qs('#hud-time');
          if (bar && dur) bar.style.width = `${Math.min(100, (ct / dur) * 100)}%`;
          if (time) time.textContent = `${fmtTime(ct)} / ${fmtTime(dur || 0)}`;
        }
      });
      await finalPlayer.play().catch(() => showPlayGuard());
    } catch (e) {
      console.error(e);
      panel.innerHTML = `<div class="card"><h2>⚠️ No se pudieron cargar las grabaciones</h2><p>${esc(e.message)}</p></div>`;
    }
  }

  // ---------------- PANEL POR FASE ----------------
  function renderPanel() {
    const phase = state.phase;
    const n = state.players.length;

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
          <p class="hint">Los jugadores se unen escaneando el QR. La app elige el fragmento adecuado al número de jugadores, o selecciona tú del catálogo.</p>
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
    const movieTitle = clip.movieTitle || '';
    const reparto = state.phase === 'scripts'
      ? `<div class="reparto">
          ${state.players.map((p) => {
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
          <h2>${esc(clip.title)}</h2>
          <p class="muted">${esc(movieTitle)} · ${fmtTime(clip.durationSec)} · ${state.players.length} jugadores${state.phase === 'scripts' ? ' · guiones enviados a los móviles' : ''}</p>
        </div>
        <div class="controls">
          <button data-focus class="btn ghost" id="c-restart" title="Reiniciar">⏮ Reiniciar</button>
          <button data-focus class="btn ghost" id="c-play">⏯ Pausa</button>
          <button data-focus class="btn ghost ${video.loop ? 'on' : ''}" id="c-loop">🔁 Bucle</button>
        </div>
        <div class="btn-row">
          <button data-focus class="btn ghost" id="btn-change">🔄 Cambiar escena</button>
          ${state.phase === 'preview'
            ? `<button data-focus class="btn primary" id="btn-assign" ${state.players.length ? '' : 'disabled'}>👥 Repartir personajes</button>`
            : `<button data-focus class="btn rec big" id="btn-start" ${state.players.length ? '' : 'disabled'}>🎙 ¡Empezar grabación!</button>`}
        </div>
        ${reparto}
        ${state.phase === 'scripts' ? '<p class="hint">Cada jugador ya ve su guión en el móvil. Repite la preview las veces que queráis antes de empezar.</p>' : ''}
      </div>`;

    qs('#c-restart').onclick = () => {
      video.currentTime = 0;
      video.play().catch(() => {});
    };
    qs('#c-play').onclick = () => {
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    };
    qs('#c-loop').onclick = (e) => {
      video.loop = !video.loop;
      e.currentTarget.classList.toggle('on', video.loop);
    };
    qs('#btn-change').onclick = openCatalog;
    const assign = qs('#btn-assign');
    if (assign) assign.onclick = () => conn.send({ t: 'assign', clipId: clip.id });
    const start = qs('#btn-start');
    if (start) {
      start.onclick = () => {
        endedSent = false;
        scheduledStart = null;
        conn.send({ t: 'record-start', clipStart: Date.now() + 3800 });
      };
    }
  }

  function renderPlaying() {
    panel.innerHTML = `
      <div class="now-playing">
        <div class="np-left">
          <span class="rec-badge"><span class="rec-dot"></span> GRABANDO</span>
          <h2>${esc(state.clip?.title || '')}</h2>
        </div>
        <div class="np-progress"><div class="np-bar" id="np-bar" style="width:0%"></div></div>
        <span class="np-time" id="np-time">0:00</span>
        <p class="hint">Las voces se están grabando en cada móvil. No toques nada hasta que termine el clip.</p>
      </div>`;
  }

  function tickPlayingHud() {
    if (!video.duration) return;
    const ct = video.currentTime;
    const bar = qs('#np-bar');
    const time = qs('#np-time');
    if (bar) bar.style.width = `${(ct / video.duration) * 100}%`;
    if (time) time.textContent = `${fmtTime(ct)} / ${fmtTime(video.duration)}`;
  }

  function renderCollecting() {
    const any = state.players.some((p) => p.uploaded);
    panel.innerHTML = `
      <div class="collecting card">
        <h2>🎬 Fin del clip — subiendo voces…</h2>
        <div class="upload-grid">
          ${state.players.map((p) => {
            const role = state.clip?.roles?.[p.roleIndex ?? 0];
            return `<div class="up-card ${p.uploaded ? 'done' : ''}">
              <span class="up-av" style="--c:${esc(role?.color || '#888')}">${esc(p.name[0] || '?')}</span>
              <div><b>${esc(p.name)}</b><br/><span class="muted">${esc(role?.name || '')}</span></div>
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
          <button data-focus class="btn gold" id="f-export">⬇ Exportar vídeo</button>
          <button data-focus class="btn ghost" id="btn-change">🔄 Nueva escena</button>
          <button data-focus class="btn ghost" id="btn-lobby">🏠 Lobby</button>
        </div>
        <p class="hint">La mezcla con todas las voces queda guardada en la sesión: se puede volver a ver con «Repetir» o desde <b>/watch?c=${code}</b>.</p>
      </div>`;

    qs('#f-replay').onclick = async () => {
      if (finalPlayer) await finalPlayer.play().catch(() => showPlayGuard());
    };
    qs('#f-export').onclick = doExport;
    qs('#btn-change').onclick = openCatalog;
    qs('#btn-lobby').onclick = () => {
      if (finalPlayer) finalPlayer.stop();
      finalPlayer = null;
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
        <div class="hud-top"><span class="rec-badge"><span class="rec-dot"></span> GRABANDO</span></div>
        <div class="countdown hidden" id="hud-count"></div>
        <div class="hud-caption hidden" id="hud-caption"></div>`;
    } else if (phase === 'final') {
      hud.innerHTML = `<div class="hud-caption hidden" id="hud-caption"></div>
        <div class="hud-bottom"><div class="np-progress"><div class="np-bar" id="hud-bar" style="width:0%"></div></div><span class="np-time" id="hud-time"></span></div>`;
    } else if (phase === 'preview' || phase === 'scripts') {
      hud.innerHTML = `<div class="hud-top right"><span class="badge live">🔊 Voz original · español de España</span></div>`;
    } else if (phase === 'lobby') {
      hud.innerHTML = `<div class="hud-placeholder">
        <span class="ph-icon">🎞️</span>
        <b>Elige una escena para empezar</b>
        <span class="muted">Los jugadores se unen escaneando el QR</span>
      </div>`;
    } else {
      hud.innerHTML = '';
    }
  }

  // Cuenta atrás + cartel de turno durante la grabación.
  setInterval(() => {
    if (!state || state.phase !== 'playing' || !state.clipStart) return;
    const count = qs('#hud-count');
    if (!count) return;
    const left = state.clipStart - Date.now();
    if (left > 0) {
      count.classList.remove('hidden');
      count.textContent = String(Math.max(1, Math.ceil(left / 1000)));
    } else {
      count.classList.add('hidden');
      // cartel de turno en la TV (los móviles llevan el suyo propio)
      const cap = qs('#hud-caption');
      if (cap && video.duration) {
        const l = currentLine(video.currentTime);
        const byRole = playersByRole();
        if (l) {
          const names = byRole.get(state.clip.roles.indexOf(l.role)) || [l.role.name];
          cap.innerHTML = `<span class="cap-name" style="color:${esc(l.role.color)}">${esc(names.join(' + '))}</span><span class="cap-text">${esc(l.text)}</span>`;
          cap.classList.remove('hidden');
        } else {
          cap.classList.add('hidden');
        }
      }
    }
  }, 120);

  // ---------------- CATÁLOGO ----------------
  async function openCatalog() {
    if (overlayOpen) return;
    overlayOpen = true;
    overlay.classList.remove('hidden');
    pushBack(closeCatalog);
    if (!catalog) {
      overlay.innerHTML = `<div class="overlay-card"><h2>Cargando catálogo…</h2></div>`;
      try {
        catalog = await getJSON('/api/catalog');
      } catch (e) {
        overlay.innerHTML = `<div class="overlay-card"><h2>⚠️ Error de catálogo</h2></div>`;
        return;
      }
    }
    renderCatalog();
  }

  function closeCatalog() {
    overlayOpen = false;
    overlay.classList.add('hidden');
    overlay.innerHTML = '';
  }

  function renderCatalog() {
    const n = state.players.filter((p) => p.connected).length || state.players.length;
    const tmdb = catalog.tmdb || [];
    overlay.innerHTML = `
      <div class="overlay-card">
        <header class="ov-head">
          <h2>📚 Catálogo de escenas</h2>
          <div class="btn-row">
            <button data-focus class="btn gold" id="cat-auto">✨ Automática para ${n || '—'} jugador${n === 1 ? '' : 'es'}</button>
            <button data-focus class="btn ghost" id="cat-close">✖ Cerrar</button>
          </div>
        </header>
        <div class="movie-grid">
          ${(catalog.movies || []).map(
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
          ).join('')}
        </div>
        ${tmdb.length
          ? `<h3 class="ov-sub">🎬 Catálogo general (TMDB) — para explorar; añade tus clips legales para poder doblarlos</h3>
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
    overlay.querySelectorAll('[data-clip]').forEach((b) => {
      b.onclick = () => {
        const clipId = b.getAttribute('data-clip');
        closeCatalog();
        conn.send({ t: 'phase', phase: 'preview', clipId });
      };
    });
  }
}
