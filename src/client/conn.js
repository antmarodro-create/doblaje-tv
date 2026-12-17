// Cliente de sesión con doble transporte:
//  1) WebSocket (principal, tiempo real)
//  2) HTTP long-poll (automático si el WS no está disponible, p. ej. proxies sin upgrade)
// Fuerza el respaldo con ?transport=http en la URL.

const params = new URLSearchParams(location.search);
const FORCE_HTTP = params.get('transport') === 'http';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randId = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

export function connect({ code, role, name = '', playerId = null }) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const wsUrl = `${proto}://${location.host}/api/sessions/${code}/ws`;
  const handlers = Object.create(null);
  const clientId = randId();

  let mode = null; // 'ws' | 'http'
  let ws = null;
  let pid = playerId;
  let gotHello = false;
  let closedByUser = false;
  let wsFails = 0;
  let httpStarted = false;
  let since = 0;
  let httpAliveUntil = 0;
  let wsHelloTimer = null;

  const helloMsg = () => ({
    t: 'hello',
    role,
    name,
    playerId: pid || undefined
  });

  function dispatch(m) {
    if (m.t === 'hello-ok') {
      gotHello = true;
      if (m.playerId) {
        pid = m.playerId;
        try {
          localStorage.setItem('dubtv.player.' + code, pid);
        } catch {}
      }
    }
    (handlers[m.t] || []).forEach((fn) => {
      try {
        fn(m);
      } catch (e) {
        console.error(e);
      }
    });
  }

  // ---------------- WebSocket ----------------
  function startWs() {
    if (closedByUser || httpStarted) return;
    mode = 'ws';
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      maybeFallback();
      return;
    }
    ws.onopen = () => {
      wsFails = 0;
      try {
        ws.send(JSON.stringify(helloMsg()));
      } catch {}
      clearTimeout(wsHelloTimer);
      // si en 4 s no llega hello-ok, probamos con HTTP
      wsHelloTimer = setTimeout(() => {
        if (!gotHello) maybeFallback();
      }, 4000);
    };
    ws.onmessage = (ev) => {
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      dispatch(m);
      if (m.t === 'hello-ok') clearTimeout(wsHelloTimer);
    };
    ws.onclose = () => {
      clearTimeout(wsHelloTimer);
      if (closedByUser) return;
      wsFails++;
      if (!gotHello || wsFails >= 3) maybeFallback();
      else setTimeout(startWs, Math.min(500 * wsFails, 3000));
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch {}
    };
  }

  function maybeFallback() {
    if (closedByUser || httpStarted || FORCE_HTTP) {
      if (FORCE_HTTP && !httpStarted) startHttp();
      return;
    }
    startHttp();
  }

  // ---------------- HTTP (respaldo) ----------------
  async function httpPost(m) {
    const r = await fetch(`/api/sessions/${code}/msg`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clientId, role, playerId: pid || undefined, m })
    });
    if (!r.ok) throw new Error('http ' + r.status);
    const j = await r.json();
    httpAliveUntil = Date.now() + 7000;
    if (j.reply) dispatch(j.reply);
    return j;
  }

  async function startHttp() {
    if (httpStarted || closedByUser) return;
    httpStarted = true;
    mode = 'http';
    try {
      ws && ws.close();
    } catch {}

    // saludo (hasta recibir hello-ok)
    while (!closedByUser && !gotHello) {
      try {
        await httpPost(helloMsg());
        if (!gotHello) throw new Error('sin hello-ok');
      } catch {
        await sleep(900);
      }
    }
    // bucle de recepción
    while (!closedByUser && mode === 'http') {
      try {
        const r = await fetch(
          `/api/sessions/${code}/feed?since=${since}&role=${role}&playerId=${encodeURIComponent(pid || '')}`
        );
        if (!r.ok) throw new Error('feed ' + r.status);
        const j = await r.json();
        if (typeof j.seq === 'number') since = j.seq;
        (j.msgs || []).forEach(dispatch);
        httpAliveUntil = Date.now() + 7000;
        await sleep(300);
      } catch {
        await sleep(1200);
      }
    }
  }

  if (FORCE_HTTP) startHttp();
  else startWs();

  return {
    send(obj) {
      if (mode === 'http') {
        httpPost(obj).catch(() => {});
        return true;
      }
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify(obj));
        return true;
      }
      return false;
    },
    on(type, fn) {
      (handlers[type] = handlers[type] || []).push(fn);
    },
    get playerId() {
      return pid;
    },
    get transport() {
      return mode;
    },
    get connected() {
      if (mode === 'http') return Date.now() < httpAliveUntil;
      return !!ws && ws.readyState === 1;
    },
    close() {
      closedByUser = true;
      clearTimeout(wsHelloTimer);
      try {
        ws && ws.close();
      } catch {}
    }
  };
}
