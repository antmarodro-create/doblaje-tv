import { qs, esc, toast, param, getJSON, fmtTime } from './ui.js';
import { FinalPlayer } from './mixer.js';
import { burnFirstVideoLayer } from './warmup.js';

// Reproductor del resultado de una partida terminada: /watch?c=ABCD
export async function mountWatch(root) {
  burnFirstVideoLayer(); // Fire OS: quemar la capa de vídeo rota antes del resultado
  const code = (param('c') || '').toUpperCase();
  root.innerHTML = `<div class="watch-root"><div class="card center" id="w-body"><div class="spinner"></div><h2>Cargando…</h2></div></div>`;
  const body = qs('#w-body');

  if (!code) {
    body.innerHTML = `<h2>Falta el código</h2><p class="muted">Usa <b>/watch?c=ABCD</b></p>`;
    return;
  }

  let status;
  try {
    status = await getJSON(`/api/sessions/${code}/status`);
  } catch {
    body.innerHTML = `<h2>⚠️ Sesión no encontrada</h2><p class="muted">Código: ${esc(code)}</p>`;
    return;
  }

  const clip = status.clip;
  const tracks = status.tracks || [];
  body.innerHTML = `
    <div class="watch-head">
      <span class="badge gold">🏁 Resultado del doblaje</span>
      <h1>${esc(clip?.title || 'Escena')}</h1>
      <p class="muted">Sesión <b class="code-chip">${esc(code)}</b> · ${tracks.length} voz${tracks.length === 1 ? '' : 'es'} · ${fmtTime(clip?.durationSec || 0)}</p>
      <div class="chips center">${tracks.map((t) => `<li class="chip on">${esc(t.name)}</li>`).join('')}</div>
    </div>
    <div class="btn-row center" id="w-actions">
      <button data-focus class="btn primary big" id="w-play">▶ Reproducir doblaje</button>
      <button data-focus class="btn ghost" id="w-share">🔗 Copiar enlace</button>
    </div>
    <div id="w-slot"></div>`;

  qs('#w-share').onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      toast('Enlace copiado');
    } catch {
      toast(location.href);
    }
  };

  qs('#w-play').onclick = async () => {
    const slot = qs('#w-slot');
    qs('#w-actions').classList.add('hidden');
    if (status.hasFinal) {
      slot.innerHTML = `<video id="w-video" controls playsinline preload="metadata" src="/api/sessions/${esc(code)}/final"></video>`;
      return;
    }
    if (!tracks.length) {
      slot.innerHTML = `<p class="err-text">Esta sesión todavía no tiene grabaciones.</p>`;
      return;
    }
    slot.innerHTML = `<video id="w-video" playsinline muted preload="auto"></video><div class="cap-slot" id="w-cap"></div><div class="np-progress wide"><div class="np-bar" id="w-bar"></div></div>`;
    const v = qs('#w-video');
    try {
      const data = await getJSON(`/api/sessions/${code}/tracks`);
      const fp = new FinalPlayer({
        video: v,
        clip: data.clip || clip,
        tracks: data.tracks,
        onCaption: (cap) => {
          const c = qs('#w-cap');
          if (c) c.innerHTML = cap ? `<span class="cap-name" style="color:${esc(cap.color)}">${esc(cap.name)}</span> ${esc(cap.text)}` : '';
        },
        onTick: (ct, dur) => {
          const bar = qs('#w-bar');
          if (bar && dur) bar.style.width = `${(ct / dur) * 100}%`;
        }
      });
      await fp.play();
    } catch (e) {
      slot.innerHTML = `<p class="err-text">No se pudo reproducir: ${esc(e.message)}</p>`;
      qs('#w-actions')?.classList.remove('hidden');
    }
  };
}
