import { Hono } from 'hono';
import { SessionRoom } from './session-do.js';
import { getCatalog, getTrailers, searchTrailers, addTrailer, pickClip, allClips } from './catalog.js';
import { trackExt, trackKey } from './track.js';
import { putBlob, getBlob, exists } from './store.js';
import { CAPTIONS } from './captions-data.js';

// La clase Durable Object debe exportarse desde el módulo principal.
export { SessionRoom };

const app = new Hono();

// Sin caracteres ambiguos (I, O, 0, 1...)
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}

function roomStub(env, code) {
  return env.SESSIONS.get(env.SESSIONS.idFromName(String(code || '').toUpperCase()));
}

async function roomFetch(env, code, path, init) {
  return roomStub(env, code).fetch(new Request('http://room' + path, init));
}

app.post('/api/sessions', async (c) => {
  const code = newCode();
  const res = await roomFetch(c.env, code, `/init?code=${code}`);
  if (!res.ok) return c.json({ error: 'init failed' }, 500);
  return c.json({ code });
});

app.get('/api/catalog', async (c) => c.json(await getCatalog(c.env)));

// Tráilers de YouTube (embed oficial, sin descargas).
// ?refresh=1 fuerza el refresco de TMDB (salta la caché de 5 min).
app.get('/api/trailers', async (c) =>
  c.json(await getTrailers(c.env, { force: c.req.query('refresh') === '1' }))
);

// Buscar película por título en TMDB → resultados con su tráiler es-ES.
// Guión de un tráiler: subtítulos en español de YouTube (si existen).
app.get('/api/captions/:yt', (c) => {
  const yt = String(c.req.param('yt') || '');
  const lines = CAPTIONS[yt] || null;
  return c.json({ youtubeId: yt, lines });
});

app.get('/api/trailers/search', async (c) => {
  const q = String(c.req.query('q') || '').trim();
  if (q.length < 2) return c.json({ results: [] });
  return c.json(await searchTrailers(c.env, q));
});

// Añadir un tráiler buscado: oEmbed + guardado en KV.
app.post('/api/trailers/add', async (c) => {
  let body = null;
  try {
    body = await c.req.json();
  } catch {}
  const r = await addTrailer(c.env, body || {});
  return c.json(r, r.status || 200);
});

// Selección automática de escena según el número de jugadores (misma regla que la DO).
app.get('/api/catalog/pick', (c) => {
  const n = Math.max(1, Number(c.req.query('n') || 1));
  const clip = pickClip(allClips(), n);
  return c.json({ clipId: clip ? clip.id : null });
});

// Estado + grabaciones de la sesión (para /watch).
app.get('/api/sessions/:code/status', async (c) => {
  const code = String(c.req.param('code')).toUpperCase();
  const res = await roomFetch(c.env, code, '/state');
  if (!res.ok) return c.json({ error: 'unknown session' }, 404);
  const state = await res.json();
  const tr = await roomFetch(c.env, code, '/tracks');
  const tracks = tr.ok ? await tr.json() : { players: [] };
  const hasFinal = await exists(c.env.RECORDINGS, `sessions/${code}/final.webm`);
  return c.json({
    state,
    clip: state.clip,
    tracks: tracks.players || [],
    hasFinal
  });
});

app.get('/api/sessions/:code', async (c) => {
  const res = await roomFetch(c.env, c.req.param('code'), '/state');
  if (!res.ok) return c.json({ error: 'unknown session' }, 404);
  return c.json(await res.json());
});

app.get('/api/sessions/:code/ws', async (c) => {
  const res = await roomFetch(c.env, c.req.param('code'), '/ws', {
    headers: c.req.raw.headers
  });
  if (!res.ok && res.status !== 101) {
    return c.json({ error: 'ws failed', status: res.status }, 502);
  }
  // Reenviamos el WebSocket del par que crea la DO.
  return new Response(res.body, { status: res.status, headers: res.headers, webSocket: res.webSocket });
});

// ---- Transporte de respaldo HTTP (cuando el entorno no admite WebSockets) ----
app.post('/api/sessions/:code/msg', async (c) => {
  const res = await roomFetch(c.env, c.req.param('code'), '/http-msg', {
    method: 'POST',
    headers: c.req.raw.headers,
    body: c.req.raw.body
  });
  if (!res.ok) return c.json({ error: 'session' }, 404);
  return c.json(await res.json());
});

app.get('/api/sessions/:code/feed', async (c) => {
  const u = new URL(c.req.url);
  const res = await roomFetch(
    c.env,
    c.req.param('code'),
    '/feed' + u.search,
    { headers: c.req.raw.headers }
  );
  if (!res.ok) return c.json({ error: 'session' }, 404);
  return c.json(await res.json());
});

app.post('/api/sessions/:code/upload', async (c) => {
  const code = String(c.req.param('code')).toUpperCase();
  const playerId = c.req.header('x-player-id');
  const contentType = c.req.header('content-type') || 'audio/webm';
  const recStartClipTime = Number(c.req.header('x-start-clip-time') || 0);
  const durationSec = Number(c.req.header('x-duration-sec') || 0);
  if (!playerId) return c.json({ error: 'missing player' }, 400);

  const buf = await c.req.arrayBuffer();
  if (!buf.byteLength) return c.json({ error: 'empty' }, 400);
  if (buf.byteLength > 60 * 1024 * 1024) return c.json({ error: 'too big' }, 413);

  const key = trackKey(code, playerId, contentType);
  await putBlob(c.env.RECORDINGS, key, buf, contentType);

  const n = await roomFetch(c.env, code, '/notify-upload', {
    method: 'POST',
    body: JSON.stringify({
      playerId,
      recStartClipTime,
      durationSec,
      contentType,
      bytes: buf.byteLength
    })
  });
  if (!n.ok) return c.json({ error: 'unknown session' }, 404);
  return c.json({ ok: true, key });
});

app.get('/api/sessions/:code/tracks', async (c) => {
  const code = String(c.req.param('code')).toUpperCase();
  const res = await roomFetch(c.env, code, '/tracks');
  if (!res.ok) return c.json({ error: 'unknown session' }, 404);
  const data = await res.json();
  return c.json({
    clip: data.clip,
    tracks: data.players.map((p) => ({
      ...p,
      url: `/api/sessions/${code}/tracks/${p.playerId}`
    }))
  });
});

app.get('/api/sessions/:code/tracks/:pid', async (c) => {
  const code = String(c.req.param('code')).toUpperCase();
  const pid = c.req.param('pid');
  const res = await roomFetch(c.env, code, '/tracks');
  if (!res.ok) return c.json({ error: 'unknown session' }, 404);
  const data = await res.json();
  const p = data.players.find((x) => x.playerId === pid);
  if (!p) return c.json({ error: 'no track' }, 404);
  const obj = await getBlob(c.env.RECORDINGS, trackKey(code, pid, p.contentType));
  if (!obj) return c.json({ error: 'not found' }, 404);
  const headers = new Headers();
  headers.set('content-type', obj.contentType || p.contentType || 'audio/webm');
  headers.set('cache-control', 'public, max-age=3600');
  return new Response(obj.body, { headers });
});

// Vídeo final exportado (mezcla única) — opcional, lo sube la TV al exportar.
app.post('/api/sessions/:code/final', async (c) => {
  const code = String(c.req.param('code')).toUpperCase();
  const contentType = c.req.header('content-type') || 'video/webm';
  const buf = await c.req.arrayBuffer();
  if (!buf.byteLength) return c.json({ error: 'empty' }, 400);
  await putBlob(c.env.RECORDINGS, `sessions/${code}/final.webm`, buf, contentType);
  return c.json({ ok: true });
});

app.get('/api/sessions/:code/final', async (c) => {
  const code = String(c.req.param('code')).toUpperCase();
  const obj = await getBlob(c.env.RECORDINGS, `sessions/${code}/final.webm`);
  if (!obj) return c.json({ error: 'no final' }, 404);
  const headers = new Headers();
  headers.set('content-type', obj.contentType || 'video/webm');
  headers.set('cache-control', 'public, max-age=3600');
  return new Response(obj.body, { headers });
});

app.get('/api/health', (c) => c.json({ ok: true, ts: Date.now() }));

// Todo lo demás: assets estáticos (con SPA fallback).
app.all('*', async (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: (request, env, ctx) => app.fetch(request, env, ctx)
};
