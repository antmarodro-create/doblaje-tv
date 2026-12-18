// Test de humo end-to-end contra el servidor de desarrollo.
// Uso: npm run smoke  (o BASE=http://localhost:8787 npm run smoke)
import WebSocket from 'ws';

const BASE = process.env.BASE || 'http://localhost:8787';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function wsOpen(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (waiters.length) waiters.shift()(m);
      else inbox.push(m);
    });
    ws.on('open', () =>
      resolve({
        ws,
        send: (o) => ws.send(JSON.stringify(o)),
        next: (type, timeout = 5000) =>
          new Promise((res, rej) => {
            const found = inbox.find((m) => m.t === type);
            if (found) {
              inbox.splice(inbox.indexOf(found), 1);
              return res(found);
            }
            const t = setTimeout(() => rej(new Error('timeout: ' + type)), timeout);
            waiters.push((m) => {
              clearTimeout(t);
              if (m.t === type) res(m);
              else {
                inbox.push(m);
                // reintenta con lo que haya
                setImmediate(() => {
                  const f = inbox.find((x) => x.t === type);
                  if (f) {
                    inbox.splice(inbox.indexOf(f), 1);
                    res(f);
                  } else {
                    // deja el resto para el siguiente wait
                    waiters.length = 0;
                  }
                });
              }
            });
          }),
        close: () => ws.close()
      })
    );
    ws.on('error', reject);
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error('FALLO: ' + msg);
  console.log('  ✔ ' + msg);
}

// Espera el siguiente mensaje 'state' que cumpla el predicado (descarta los encolados).
async function waitState(conn, pred, label, timeout = 5000) {
  const t0 = Date.now();
  for (;;) {
    const m = await conn.next('state', Math.max(500, timeout - (Date.now() - t0)));
    if (pred(m.state)) return m.state;
    if (Date.now() - t0 > timeout) throw new Error('timeout esperando estado: ' + label);
  }
}

async function main() {
  console.log('1. Crear sesión');
  const r = await fetch(`${BASE}/api/sessions`, { method: 'POST' });
  assert(r.ok, 'POST /api/sessions');
  const { code } = await r.json();
  assert(code && code.length === 4, `código ${code}`);

  console.log('2. Catálogo');
  const cat = await (await fetch(`${BASE}/api/catalog`)).json();
  assert(cat.movies?.length >= 1, `películas: ${cat.movies.length}`);
  const pick = await (await fetch(`${BASE}/api/catalog/pick?n=3`)).json();
  assert(pick.clipId, `pick(3) → ${pick.clipId}`);

  console.log('2b. Tráilers: lista, refresh y buscador');
  const tr0 = await (await fetch(`${BASE}/api/trailers`)).json();
  assert(tr0.trailers?.length >= 50, `tráilers base: ${tr0.trailers.length}`);
  const trR = await (await fetch(`${BASE}/api/trailers?refresh=1`)).json();
  assert(trR.trailers?.length >= 50, `refresh TMDB: ${trR.trailers.length}`);
  const sr = await (await fetch(`${BASE}/api/trailers/search?q=shrek`)).json();
  assert(sr.results?.length >= 1, `búsqueda «shrek»: ${(sr.results || []).length} resultados`);
  const found = (sr.results || []).find((x) => x.youtubeId);
  assert(found, 'algún resultado con tráiler es-ES');
  const add = await fetch(`${BASE}/api/trailers/add`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(found)
  });
  const addJ = await add.json();
  assert(add.ok && addJ.ok, `añadir tráiler (${addJ.error || (addJ.already ? 'ya estaba' : 'ok')})`);
  const tr1 = await (await fetch(`${BASE}/api/trailers`)).json();
  assert(
    tr1.trailers.some((x) => x.youtubeId === found.youtubeId),
    'añadido visible en la lista'
  );

  console.log('3. WebSocket TV + jugador');
  const wsUrl = `${BASE.replace('http', 'ws')}/api/sessions/${code}/ws`;
  const tv = await wsOpen(wsUrl);
  tv.send({ t: 'hello', role: 'tv' });
  const tvOk = await tv.next('hello-ok');
  assert(tvOk.role === 'tv', 'hello TV');

  const pl = await wsOpen(wsUrl);
  pl.send({ t: 'hello', role: 'player', name: 'Smoke' });
  const plOk = await pl.next('hello-ok');
  assert(plOk.playerId, `hello jugador ${plOk.playerId}`);
  const pid = plOk.playerId;

  console.log('4. Preview → reparto → grabación');
  tv.send({ t: 'phase', phase: 'preview', clipId: pick.clipId });
  let st = await waitState(pl, (s) => s.phase === 'preview', 'preview');
  assert(st.phase === 'preview', 'fase preview');

  tv.send({ t: 'assign', clipId: pick.clipId });
  st = await waitState(pl, (s) => s.phase === 'scripts', 'scripts');
  assert(st.players[0].roleIndex != null, 'reparto con personaje');

  tv.send({ t: 'record-start', clipStart: Date.now() + 50 });
  st = await waitState(pl, (s) => s.phase === 'playing', 'playing');
  assert(st.phase === 'playing', 'fase playing');

  console.log('5. Subida automática de pista');
  await wait(150);
  const up = await fetch(`${BASE}/api/sessions/${code}/upload`, {
    method: 'POST',
    headers: {
      'content-type': 'audio/webm',
      'x-player-id': pid,
      'x-start-clip-time': '0.12',
      'x-duration-sec': '1'
    },
    body: new Uint8Array([1, 2, 3, 4, 5])
  });
  assert(up.ok, 'POST upload');
  st = await waitState(pl, (s) => s.players[0]?.uploaded, 'uploaded');
  assert(st.players[0].uploaded, 'estado uploaded');

  console.log('6. Final + tracks + status');
  tv.send({ t: 'record-end' });
  await waitState(pl, (s) => s.phase === 'collecting', 'collecting');
  tv.send({ t: 'phase', phase: 'final' });
  st = await waitState(pl, (s) => s.phase === 'final', 'final');
  assert(st.phase === 'final', 'fase final');

  const tracks = await (await fetch(`${BASE}/api/sessions/${code}/tracks`)).json();
  assert(tracks.tracks.length === 1, `tracks: ${tracks.tracks.length}`);
  const t0 = await fetch(`${BASE}${tracks.tracks[0].url}`);
  assert(t0.ok, 'descarga de pista');

  const status = await (await fetch(`${BASE}/api/sessions/${code}/status`)).json();
  assert(status.clip?.id === pick.clipId, 'status con clip');

  console.log('7. Assets');
  const home = await fetch(`${BASE}/`);
  const html = await home.text();
  assert(home.ok && html.includes('Doblaje TV'), 'index.html servido');
  const spa = await fetch(`${BASE}/join?c=${code}`);
  assert(spa.ok && (await spa.text()).includes('Doblaje TV'), 'SPA fallback en /join');

  tv.close();
  pl.close();
  console.log('\n✅ TODO OK');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
