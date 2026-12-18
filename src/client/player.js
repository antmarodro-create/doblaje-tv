import { connect } from './conn.js';
import { qs, esc, toast, fmtTime, param, getJSON } from './ui.js';
import { FinalPlayer, loadTracks } from './mixer.js';
import { burnFirstVideoLayer } from './warmup.js';

// Vista del jugador: el micrófono del móvil + su guión.
export function mountPlayer(root) {
  burnFirstVideoLayer(); // Fire OS: quemar la capa de vídeo rota (si el móvil usa la app)
  let code = (param('c') || '').toUpperCase().trim();
  let conn = null;
  let state = null;
  let name = '';
  let stream = null;
  let recorder = null;
  let chunks = [];
  let mime = '';
  let recStartClipTime = 0;
  let pendingBlob = null;
  let uploadState = null; // null | 'uploading' | 'done' | 'error'
  let uploadPct = 0;
  let clockOffset = 0; // reloj de la TV - reloj local
  let micReady = false;
  let scheduleTimer = null;
  let loopTimer = null;
  let wakeLock = null;
  let lastPhase = null;
  let finalPlayer = null;
  let finalInited = false;

  root.innerHTML = `<div class="p-root"><div class="p-shell" id="p-shell"></div><div class="toast-wrap"></div></div>`;
  const shell = qs('#p-shell');

  renderJoin();

  function renderJoin() {
    shell.innerHTML = `
      <div class="join-card card">
        <div class="brand">🎬 <b>DOBLAJE TV</b></div>
        <h1>Entra en la partida</h1>
        <label class="field">
          <span>Código de la pantalla TV</span>
          <input id="in-code" data-focus inputmode="text" autocomplete="off" maxlength="4"
            placeholder="ABCD" value="${esc(code)}" />
        </label>
        <label class="field">
          <span>Tu nombre</span>
          <input id="in-name" data-focus autocomplete="nickname" maxlength="24" placeholder="p. ej. Marta" />
        </label>
        <button data-focus class="btn primary big" id="btn-join">🎙 Entrar con mi micrófono</button>
        <p class="hint" id="join-hint">Se te pedirá permiso para usar el micrófono: tu voz es la que se dobla.</p>
      </div>`;

    const nameInput = qs('#in-name');
    try {
      const saved = localStorage.getItem('dubtv.name');
      if (saved) nameInput.value = saved;
    } catch {}

    qs('#btn-join').onclick = async () => {
      code = qs('#in-code').value.toUpperCase().trim();
      name = qs('#in-name').value.trim() || 'Jugador';
      if (code.length < 4) return toast('Introduce el código de 4 letras que ves en la TV', 'err');
      const btn = qs('#btn-join');
      btn.disabled = true;
      btn.textContent = 'Preparando…';
      try {
        await getJSON(`/api/sessions/${code}`);
      } catch {
        btn.disabled = false;
        btn.textContent = '🎙 Entrar con mi micrófono';
        return toast('Código no encontrado. Míralo en la TV.', 'err');
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
        micReady = true;
      } catch (e) {
        btn.disabled = false;
        btn.textContent = '🎙 Entrar con mi micrófono';
        qs('#join-hint').innerHTML =
          '❌ <b>Micrófono bloqueado.</b> Permítelo en los ajustes del navegador y vuelve a pulsar.';
        return;
      }
      try {
        localStorage.setItem('dubtv.name', name);
        localStorage.setItem('dubtv.joinCode', code);
      } catch {}
      join();
    };
  }

  function join() {
    let playerId = null;
    try {
      playerId = localStorage.getItem('dubtv.player.' + code);
    } catch {}
    conn = connect({ code, role: 'player', name, playerId });

    conn.on('hello-ok', (m) => {
      state = m.state;
      renderPhase(true);
    });
    conn.on('state', (m) => {
      state = m.state;
      renderPhase(false);
    });
    conn.on('time', (m) => {
      if (m.tvNow) clockOffset = m.tvNow - Date.now();
    });
    conn.on('error', (m) => {
      if (m.code === 'late') {
        shell.innerHTML = `<div class="join-card card"><h1>La partida ya empezó 😅</h1>
          <p class="muted">Pide al anfitrión que vuelva al lobby para poder unirte.</p>
          <button data-focus class="btn primary" onclick="location.reload()">Reintentar</button></div>`;
      }
    });

    shell.innerHTML = `<div class="wait-card card"><div class="spinner"></div><h2>Conectando con la TV…</h2></div>`;
  }

  const nowTv = () => Date.now() + clockOffset;
  // Segundos de pausa acumulados (la TV congela el vídeo; el reloj del móvil
  // sigue corriendo) para que progreso y líneas coincidan con la imagen.
  function pausedSec() {
    if (!state?.clipStart || !state.pauses?.length) return 0;
    const now = (nowTv() - state.clipStart) / 1000;
    let acc = 0;
    for (const p of state.pauses) {
      if (p.e != null) acc += Math.max(0, p.e - p.s);
      else acc += Math.max(0, now - p.s);
    }
    return acc;
  }
  const clipTime = () =>
    state?.clipStart ? Math.max(-60, (nowTv() - state.clipStart) / 1000 - pausedSec()) : 0;
  const isPaused = () => !!state?.paused || (state?.pauses || []).some((p) => p.e == null);

  function myPlayer() {
    if (!conn || !state) return null;
    return state.players.find((p) => p.id === conn.playerId) || null;
  }

  function myRole() {
    const me = myPlayer();
    if (!me || me.roleIndex == null || !state.clip) return null;
    return state.clip.roles[me.roleIndex] || null;
  }

  function lineAt(ct, lines) {
    for (const l of lines || []) if (ct >= l.t && ct < l.t + l.d) return l;
    return null;
  }

  // ---------------- RENDER POR FASE ----------------
  function renderPhase(force) {
    if (!state) return;
    const phase = state.phase;
    if (phase !== lastPhase) {
      onPhaseEnter(phase, lastPhase);
      lastPhase = phase;
      force = true;
    }
    const sig = `${phase}:${state.clip?.id || '-'}:${state.players.map((p) => p.id + p.roleIndex).join(',')}:${uploadState}:${Math.round(uploadPct)}`;
    if (!force && sig === renderPhase._sig) return;
    renderPhase._sig = sig;

    if (phase === 'lobby' || phase === 'preview') return renderWaiting();
    if (phase === 'scripts') return renderScript();
    if (phase === 'playing') return renderPlaying();
    if (phase === 'collecting') return renderCollecting();
    if (phase === 'final') return renderFinal();
  }

  function onPhaseEnter(phase, prev) {
    if (phase === 'playing') {
      startRecording();
      requestWakeLock();
      startUiLoop();
    }
    if (phase === 'collecting') {
      stopRecording();
      releaseWakeLock();
    }
    if (phase !== 'final') {
      stopUiLoop();
      if (finalPlayer) {
        finalPlayer.stop();
        finalPlayer = null;
        finalInited = false;
      }
    }
    if (prev === 'playing' && phase !== 'playing' && phase !== 'collecting') {
      stopRecording();
    }
  }

  function renderWaiting() {
    const clip = state.clip;
    shell.innerHTML = `
      <div class="wait-card card">
        <div class="p-code">Estás en <b class="code-chip">${esc(code)}</b></div>
        <h1>${clip ? '🎬 ' + esc(clip.title) : 'Esperando en el vestíbulo…'}</h1>
        <p class="muted">${
          clip
            ? '🔊 Escucha la preview con la <b>voz original en español de España</b> en la TV. El reparto llegará cuando el anfitrión lo diga.'
            : 'El anfitrión está preparando la escena. Cuando todos estéis listos, recibirás tu personaje y tu guión aquí.'
        }</p>
        <ul class="chips center">
          ${state.players.map((p) => `<li class="chip ${p.connected ? 'on' : ''}">${esc(p.name)}</li>`).join('')}
        </ul>
        <div class="mic-badge ${micReady ? 'ok' : ''}">${micReady ? '🎙 Micrófono listo' : '🎙 Pediremos el micrófono al empezar'}</div>
        <p class="hint">📱 Mantén la pantalla de tu móvil encendida durante la actuación.</p>
      </div>`;
  }

  function renderScript() {
    const clip = state.clip;
    if (clip && (clip.free || clip.source === 'youtube')) return renderFreeScript();
    const role = myRole();
    if (!role || !clip) {
      shell.innerHTML = `<div class="wait-card card"><div class="spinner"></div><h2>Repartiendo personajes…</h2></div>`;
      return;
    }
    const me = myPlayer();
    shell.innerHTML = `
      <div class="script-card card" style="--c:${esc(role.color)}">
        <div class="char-head">
          <span class="char-avatar">${esc(role.name[0] || '?')}</span>
          <div>
            <span class="muted">Tu personaje</span>
            <h1>${esc(role.name)}${me?.shared ? ' <span class="badge">compartido</span>' : ''}</h1>
            <p class="muted">${esc(clip.title)}</p>
          </div>
        </div>
        <h2 class="script-title">📜 Tu guión</h2>
        <ol class="script-lines">
          ${role.lines
            .map(
              (l, i) => `<li id="line-${i}">
                <span class="t">${fmtTime(l.t)}</span>
                <span class="txt">${esc(l.text)}</span>
              </li>`
            )
            .join('')}
        </ol>
        <div class="mic-badge ok">🎙 Micrófono listo</div>
        <p class="hint">🔔 Cuando llegue tu momento verás un cartel en esta pantalla y se activará la grabación. Practica tu voz mientras se repite la preview en la TV.</p>
      </div>`;
  }

  function renderFreeScript() {
    const caps = state.clip?.caption;
    const hasScript = Array.isArray(caps) && caps.length > 0;
    shell.innerHTML = `
      <div class="script-card card free" style="--c:#4cc9f0">
        <div class="char-head">
          <span class="char-avatar">🎙</span>
          <div>
            <span class="muted">Modo</span>
            <h1>Doblaje libre</h1>
            <p class="muted">${esc(state.clip.title)}</p>
          </div>
        </div>
        <div class="mic-badge ok">🎙 Micrófono listo</div>
        ${hasScript
          ? `<h2 class="script-title">📜 Guión del tráiler</h2>
        <ol class="script-lines">
          ${caps.map((l) => `<li><span class="t">${fmtTime(l.t)}</span><span class="txt">${esc(l.text)}</span></li>`).join('')}
        </ol>
        <p class="hint">Lee la línea que aparezca <b>resaltada</b> en la TV (también la verás aquí en directo). Puedes doblar cuando quieras, en solapamiento con los demás.</p>`
          : `<p class="hint">No hay guión disponible para este tráiler: durante el clip dobla <b>cuando quieras</b>, en solapamiento con los demás. En la TV sonará la música de fondo y la voz guía a bajo volumen.</p>`}
        <ul class="chips center">
          ${state.players.map((p) => `<li class="chip on">${esc(p.name)}</li>`).join('')}
        </ul>
        <p class="hint">📱 Mantén la pantalla encendida. Cuando empiece verás el cartel de grabación.</p>
      </div>`;
  }

  function renderPlaying() {
    if (!renderPlaying._built) {
      renderPlaying._built = true;
      const free = !!(state.clip && (state.clip.free || state.clip.source === 'youtube'));
      shell.innerHTML = `
        <div class="play-card${free ? ' free' : ''}">
          <div class="p-top"><span class="rec-badge"><span class="rec-dot"></span> GRABANDO</span><span class="pause-chip hidden" id="p-paused">⏸ PAUSADO</span><span id="p-time" class="np-time">0:00</span></div>
          <div class="countdown hidden" id="p-count">3</div>
          <div class="turn-banner ${free ? '' : 'hidden'}" id="p-banner">${free ? '¡DOBLA CUANDO QUIERAS!' : '¡TE TOCA DOBLAR!'}</div>
          <div class="current-line" id="p-line">${free ? 'Dobla encima de la música…' : 'Prepárate…'}</div>
          <div class="who" id="p-who"></div>
          <div class="np-progress"><div class="np-bar" id="p-bar" style="width:0%"></div></div>
          <div class="mic-badge rec" id="p-recstatus">🎙 Grabando tu voz</div>
        </div>`;
      renderPhase._sig = null;
    }
    // el loop de UI se encarga del resto
  }

  // Estado REAL del micrófono/grabación en pantalla (nunca en silencio).
  let _recTxt = '';
  function updateRecStatus() {
    const el = qs('#p-recstatus');
    if (!el) return;
    const st = window.__rec?.state;
    const track = stream?.getAudioTracks?.()[0];
    let cls = 'mic-badge';
    let txt = '🎙 Micrófono listo';
    if (!stream) {
      cls = 'mic-badge err';
      txt = '❌ Sin micrófono: sal y vuelve a entrar permitiendo el acceso';
    } else if (track && track.readyState !== 'live') {
      cls = 'mic-badge err';
      txt = '❌ Micrófono cortado (¿pantalla bloqueada?) — mantén la pantalla encendida';
    } else if (st === 'error') {
      cls = 'mic-badge err';
      txt = '⚠️ No se pudo grabar: ' + (window.__rec?.msg || 'error desconocido');
    } else if (st === 'recording') {
      cls = 'mic-badge rec';
      txt = '🎙 Grabando tu voz';
    } else if (st === 'scheduled') {
      cls = 'mic-badge idle';
      txt = '⏳ Grabación preparada — empieza en unos segundos';
    } else if (st === 'stopped') {
      cls = 'mic-badge ok';
      txt = '✅ Grabación detenida';
    }
    const key = cls + '|' + txt;
    if (key !== _recTxt) {
      _recTxt = key;
      el.className = cls;
      el.textContent = txt;
    }
  }

  function renderCollecting() {
    renderPlaying._built = false;
    let body = '';
    if (uploadState === 'done') {
      body = `<div class="big-status ok">✅<h2>¡Tu grabación está en la TV!</h2><p class="muted">Esperando a los demás jugadores…</p></div>`;
    } else if (uploadState === 'error') {
      body = `<div class="big-status err">⚠️<h2>No se pudo subir</h2>
        <button data-focus class="btn primary" id="btn-retry">Reintentar subida</button></div>`;
    } else if (uploadState === 'uploading') {
      body = `<div class="big-status"><div class="spinner"></div><h2>Subiendo tu voz…</h2>
        <div class="np-progress wide"><div class="np-bar" style="width:${uploadPct}%"></div></div>
        <span class="muted">${Math.round(uploadPct)}%</span></div>`;
    } else {
      body = `<div class="big-status"><div class="spinner"></div><h2>Preparando tu grabación…</h2></div>`;
    }
    shell.innerHTML = `<div class="collect-card card">${body}</div>`;
    const retry = qs('#btn-retry');
    if (retry) retry.onclick = () => uploadBlob(pendingBlob);
  }

  function renderFinal() {
    renderPlaying._built = false;
    shell.innerHTML = `
      <div class="final-card card">
        <div class="big-status ok">🏆<h2>¡Escena completada!</h2>
        <p class="muted">Mira el resultado en la TV, o reproduclo aquí:</p></div>
        <button data-focus class="btn primary big" id="btn-watch">▶ Ver el doblaje</button>
        <div id="final-slot"></div>
        <p class="hint">Puedes volver a verlo cuando quieras en <b>/watch?c=${esc(code)}</b></p>
      </div>`;
    qs('#btn-watch').onclick = async () => {
      const slot = qs('#final-slot');
      if (finalInited) return;
      finalInited = true;
      slot.innerHTML = `<div class="spinner"></div>`;
      try {
        const { clip, tracks } = await loadTracks(code);
        slot.innerHTML = `<video id="p-final-video" playsinline controls preload="metadata"></video>
          <div class="cap-slot" id="p-cap"></div>`;
        const v = qs('#p-final-video');
        finalPlayer = new FinalPlayer({
          video: v,
          clip,
          tracks,
          onCaption: (cap) => {
            const c = qs('#p-cap');
            if (!c) return;
            c.innerHTML = cap
              ? `<span class="cap-name" style="color:${esc(cap.color)}">${esc(cap.name)}</span> ${esc(cap.text)}`
              : '';
          }
        });
        await finalPlayer.play();
      } catch (e) {
        slot.innerHTML = `<p class="err-text">No se pudo cargar: ${esc(e.message)}</p>`;
        finalInited = false;
      }
    };
  }

  // ---------------- GRABACIÓN Y SUBIDA ----------------
  function pickMime() {
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4;codecs=mp4a.40.2',
      'audio/mp4'
    ];
    for (const m of candidates) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
    }
    return '';
  }

  function startRecording() {
    if (recorder) return;
    if (!state?.clipStart) return;
    if (!stream) {
      window.__rec = { state: 'no-mic' };
      updateRecStatus();
      toast('🎙 No hay micrófono: permite el acceso en el navegador', 'err');
      return;
    }
    window.__rec = { state: 'scheduled' };
    updateRecStatus();
    const delay = Math.max(0, state.clipStart - nowTv());
    clearTimeout(scheduleTimer);
    scheduleTimer = setTimeout(() => {
      try {
        mime = pickMime();
        chunks = [];
        recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        recorder.ondataavailable = (e) => e.data && chunks.push(e.data);
        recorder.onstart = () => {
          recStartClipTime = clipTime();
          window.__rec = { state: 'recording' };
          updateRecStatus();
        };
        recorder.onerror = (e) => {
          window.__rec = { state: 'error', msg: (e.error && e.error.name) || 'MediaRecorder' };
          updateRecStatus();
        };
        recorder.onstop = () => {
          const type = (recorder.mimeType || mime || 'audio/webm').split(';')[0];
          pendingBlob = new Blob(chunks, { type });
          window.__rec = { state: 'stopped' };
          recorder = null;
          updateRecStatus();
          // Subida automática al terminar el clip
          if (state?.phase === 'collecting' || state?.phase === 'final') uploadBlob(pendingBlob);
        };
        recorder.start(1000);
      } catch (e) {
        console.error('recorder', e);
        window.__rec = { state: 'error', msg: String(e && e.message || e) };
        updateRecStatus();
        toast('No se pudo iniciar la grabación', 'err');
      }
    }, delay);
  }

  function stopRecording() {
    clearTimeout(scheduleTimer);
    scheduleTimer = null;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {}
    }
  }

  function uploadBlob(blob) {
    if (!blob || uploadState === 'uploading' || uploadState === 'done') return;
    uploadState = 'uploading';
    uploadPct = 0;
    renderPhase(true);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/sessions/${code}/upload`);
    xhr.setRequestHeader('content-type', blob.type || 'audio/webm');
    xhr.setRequestHeader('x-player-id', conn.playerId || '');
    xhr.setRequestHeader('x-start-clip-time', String(recStartClipTime || 0));
    xhr.setRequestHeader('x-duration-sec', String((state?.clip?.durationSec) || 0));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        uploadPct = (e.loaded / e.total) * 100;
        const sig = `${Math.round(uploadPct)}`;
        if (uploadPhaseTick !== sig) {
          uploadPhaseTick = sig;
          renderPhase(false);
        }
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        uploadState = 'done';
        toast('✅ Voz subida');
      } else {
        uploadState = 'error';
      }
      renderPhase(true);
    };
    xhr.onerror = () => {
      uploadState = 'error';
      renderPhase(true);
    };
    xhr.send(blob);
  }
  let uploadPhaseTick = '';

  // ---------------- UI EN DIRECTO (fase playing) ----------------
  function startUiLoop() {
    stopUiLoop();
    loopTimer = setInterval(() => {
      if (!state || state.phase !== 'playing') return;
      const ct = clipTime();
      const dur = state.clip?.durationSec || 0;
      const free = !!(state.clip && (state.clip.free || state.clip.source === 'youtube'));

      // Pausa en la TV → cartel en el móvil (la grabación sigue viva).
      const pc = qs('#p-paused');
      if (pc) pc.classList.toggle('hidden', !isPaused());
      updateRecStatus();

      const count = qs('#p-count');
      if (count) {
        if (ct < 0) {
          count.classList.remove('hidden');
          count.textContent = String(Math.max(1, Math.ceil(-ct)));
        } else {
          count.classList.add('hidden');
        }
      }

      const time = qs('#p-time');
      if (time) time.textContent = fmtTime(Math.max(0, ct));
      const bar = qs('#p-bar');
      if (bar && dur) bar.style.width = `${Math.min(100, Math.max(0, (ct / dur) * 100)) * 100 / 100}%`;

      if (free) {
        const banner = qs('#p-banner');
        if (banner) banner.classList.remove('hidden');
        // Guión del tráiler (subtítulos): la línea que toca leer ahora.
        const caps = state.clip?.caption;
        const lineEl = qs('#p-line');
        if (lineEl && caps?.length) {
          const l = caps.find((c) => ct >= c.t && ct < c.t + c.d);
          lineEl.textContent = l ? l.text : '…';
        }
        return;
      }

      const role = myRole();
      const lines = role?.lines || [];
      const mine = lineAt(ct, lines);
      const banner = qs('#p-banner');
      const lineEl = qs('#p-line');
      const whoEl = qs('#p-who');

      if (mine && banner) {
        banner.classList.remove('hidden');
        if (lineEl) lineEl.textContent = mine.text;
        if (whoEl) whoEl.textContent = '';
      } else if (banner) {
        banner.classList.add('hidden');
        // ¿de quién es el turno ahora?
        let speaker = null;
        for (const r of state.clip?.roles || []) {
          const l = lineAt(ct, r.lines || []);
          if (l) {
            speaker = r;
            break;
          }
        }
        if (lineEl) lineEl.textContent = speaker ? speaker.lines.find((l) => lineAt(ct, [l]))?.text || '' : '…';
        if (whoEl) {
          if (speaker && speaker.id !== role?.id) {
            const names = state.players
              .filter((p) => state.clip.roles[p.roleIndex ?? -1]?.id === speaker.id)
              .map((p) => p.name);
            whoEl.textContent = `Ahora dobla: ${names.join(' + ') || speaker.name}`;
          } else {
            whoEl.textContent = '';
          }
        }
      }
    }, 100);
  }

  function stopUiLoop() {
    if (loopTimer) clearInterval(loopTimer);
    loopTimer = null;
    renderPlaying._built = false;
  }

  async function requestWakeLock() {
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch {}
  }
  function releaseWakeLock() {
    try {
      wakeLock && wakeLock.release();
    } catch {}
    wakeLock = null;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state?.phase === 'playing' && !wakeLock) {
      requestWakeLock();
    }
  });
}
