import { pickClip, findClip, allClips } from './catalog.js';

// Estado de partida por sesión (una Durable Object por código de sesión).
// Transporte: WebSocket (principal) o HTTP long-poll (respaldo) — misma lógica.
function freshRoom(code) {
  return {
    code: String(code).toUpperCase(),
    phase: 'lobby', // lobby | preview | scripts | playing | collecting | final
    clip: null,
    clipStart: null, // reloj de la TV (Date.now de la TV) en el t=0 del clip
    pauses: [], // [{s,e,w}] pausas en tiempo de clip (w = Date.now del DO al pausar)
    players: [],
    createdAt: Date.now()
  };
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

const LOG_CAP = 400;

export class SessionRoom {
  constructor(ctx) {
    this.ctx = ctx;
    this.room = null;
    this.tv = null; // WebSocket de la TV
    this.pl = new Map(); // playerId -> WebSocket
    this.log = []; // mensajes para clientes HTTP ({seq,to,m})
    this.seq = 0;
    this._load = null;
  }

  async load() {
    if (this.room) return;
    if (!this._load) {
      this._load = this.ctx.storage.get('room').then((r) => {
        this.room = r || null;
      });
    }
    await this._load;
  }

  async save() {
    if (this.room) await this.ctx.storage.put('room', this.room);
  }

  publicState() {
    if (!this.room) return null;
    return {
      code: this.room.code,
      phase: this.room.phase,
      clip: this.room.clip,
      clipStart: this.room.clipStart,
      pauses: (this.room.pauses || []).map((p) => ({ s: p.s, e: p.e })),
      paused: (this.room.pauses || []).some((p) => p.e == null),
      players: this.room.players.map((p) => ({
        id: p.id,
        name: p.name,
        roleIndex: p.roleIndex,
        shared: p.shared,
        connected: !!p.connected,
        uploaded: !!p.uploaded,
        recStartClipTime: p.recStartClipTime || 0
      }))
    };
  }

  // ---------- mensajería ----------
  appendLog(to, m) {
    this.log.push({ seq: ++this.seq, to, m });
    if (this.log.length > LOG_CAP) this.log.splice(0, this.log.length - LOG_CAP);
  }

  broadcastState() {
    const msg = { t: 'state', state: this.publicState() };
    const raw = JSON.stringify(msg);
    const send = (ws) => {
      try {
        if (ws.readyState === 1) ws.send(raw);
      } catch {}
    };
    if (this.tv) send(this.tv);
    for (const ws of this.pl.values()) send(ws);
    this.appendLog('all', msg);
  }

  relayTime(m) {
    const msg = { t: 'time', clipTime: m.clipTime, tvNow: m.tvNow };
    const raw = JSON.stringify(msg);
    for (const ws of this.pl.values()) {
      try {
        if (ws.readyState === 1) ws.send(raw);
      } catch {}
    }
    this.appendLog('players', msg);
  }

  // ctx: {kind:'ws'|'http', ws?, role, playerId, replies:[]}
  reply(ctx, obj) {
    if (ctx.kind === 'ws') {
      try {
        if (ctx.ws && ctx.ws.readyState === 1) ctx.ws.send(JSON.stringify(obj));
      } catch {}
    } else {
      if (!ctx.replies.length) ctx.replies.push(obj);
      else ctx.replies[0] = obj; // conserva el último (hello-ok gana)
    }
  }

  async processMessage(ctx, m) {
    if (m.t === 'hello') {
      if (m.role === 'tv') {
        if (ctx.kind === 'ws') {
          if (this.tv && this.tv !== ctx.ws) {
            try {
              this.tv.close(4000, 'replaced');
            } catch {}
          }
          this.tv = ctx.ws;
          ctx.role = 'tv';
        } else {
          ctx.role = 'tv';
        }
        this.reply(ctx, { t: 'hello-ok', role: 'tv', state: this.publicState() });
        return;
      }

      // jugador
      let p = null;
      if (m.playerId) p = this.room.players.find((x) => x.id === m.playerId) || null;
      if (!p) {
        if (this.room.phase !== 'lobby' && this.room.phase !== 'preview') {
          this.reply(ctx, { t: 'error', code: 'late' });
          return;
        }
        p = {
          id: 'p' + Math.random().toString(36).slice(2, 8),
          name: String(m.name || 'Jugador').slice(0, 24),
          roleIndex: null,
          shared: false,
          connected: true,
          uploaded: false,
          recStartClipTime: 0
        };
        this.room.players.push(p);
      }
      p.connected = true;
      p.lastSeen = Date.now();
      p.mode = ctx.kind === 'ws' ? 'ws' : 'http';
      ctx.playerId = p.id;
      if (ctx.kind === 'ws') {
        const old = this.pl.get(p.id);
        if (old && old !== ctx.ws) {
          try {
            old.close(4001, 'replaced');
          } catch {}
        }
        this.pl.set(p.id, ctx.ws);
      }
      await this.save();
      this.reply(ctx, {
        t: 'hello-ok',
        role: 'player',
        playerId: p.id,
        state: this.publicState()
      });
      this.broadcastState();
      return;
    }

    const isTv = ctx.role === 'tv' || (ctx.kind === 'ws' && this.tv === ctx.ws);

    if (m.t === 'time') {
      if (isTv) this.relayTime(m);
      return;
    }

    if (!isTv) return;

    switch (m.t) {
      case 'phase': {
        if (m.phase === 'preview' && m.clipId) {
          const c = findClip(m.clipId);
          if (c) this.room.clip = c;
        }
        // Tráiler de YouTube: el anfitrión manda el objeto clip ya formado.
        if (m.phase === 'preview' && m.clip && m.clip.source === 'youtube' && m.clip.youtubeId) {
          this.room.clip = {
            id: String(m.clip.id || 'yt-' + m.clip.youtubeId).slice(0, 60),
            source: 'youtube',
            youtubeId: String(m.clip.youtubeId).slice(0, 20),
            title: String(m.clip.title || 'Tráiler').slice(0, 120),
            movieTitle: String(m.clip.movieTitle || '').slice(0, 120),
            poster: m.clip.poster ? String(m.clip.poster).slice(0, 300) : null,
            castellano: !!m.clip.castellano,
            durationSec: 0,
            free: true,
            roles: [],
            // Guión del tráiler (subtítulos) para mostrar en los móviles.
            caption: Array.isArray(m.clip.caption)
              ? m.clip.caption
                  .filter((l) => l && typeof l.text === 'string')
                  .slice(0, 300)
                  .map((l) => ({
                    t: Number(l.t) || 0,
                    d: Math.min(30, Math.max(0.3, Number(l.d) || 2)),
                    text: l.text.slice(0, 220)
                  }))
              : null
          };
        }
        if (m.phase === 'lobby') {
          this.room.clip = null;
          this.room.clipStart = null;
          this.room.pauses = [];
          for (const p of this.room.players) {
            p.roleIndex = null;
            p.shared = false;
            p.uploaded = false;
            p.recStartClipTime = 0;
          }
        }
        if (m.phase === 'preview') this.room.pauses = [];
        this.room.phase = m.phase;
        await this.save();
        this.broadcastState();
        break;
      }
      case 'assign': {
        const n = this.room.players.length;
        if (!n) {
          this.reply(ctx, { t: 'error', code: 'no-players' });
          return;
        }
        // Si ya hay un tráiler de YouTube seleccionado, se conserva (doblaje libre).
        this.room.pauses = [];
        const keepFree = this.room.clip && this.room.clip.source === 'youtube';
        const clip = keepFree
          ? this.room.clip
          : m.clipId
            ? findClip(m.clipId)
            : pickClip(allClips(), n);
        if (!clip) {
          this.reply(ctx, { t: 'error', code: 'no-clip' });
          return;
        }
        const order = shuffle(this.room.players.map((_, i) => i));
        const nRoles = (clip.roles || []).length;
        order.forEach((pi, k) => {
          const p = this.room.players[pi];
          // Sin roles (tráilers → doblaje libre): roleIndex null = modo libre.
          p.roleIndex = nRoles ? k % nRoles : null;
          p.shared = nRoles ? k >= nRoles : false;
          p.uploaded = false;
          p.recStartClipTime = 0;
        });
        this.room.clip = clip;
        this.room.clipStart = null;
        this.room.phase = 'scripts';
        await this.save();
        this.broadcastState();
        break;
      }
      case 'record-start': {
        for (const p of this.room.players) {
          p.uploaded = false;
          p.recStartClipTime = 0;
        }
        this.room.pauses = [];
        this.room.clipStart = Number(m.clipStart) || Date.now() + 3000;
        this.room.phase = 'playing';
        await this.save();
        this.broadcastState();
        break;
      }
      case 'pause': {
        // Pausa durante la grabación: la TV congela el vídeo; los móviles siguen
        // grabando (tono de sala) para que la mezcla final quede alineada.
        if (this.room.phase !== 'playing' || !this.room.clipStart) break;
        if (Date.now() < this.room.clipStart) break; // nada antes de arrancar
        if (!this.room.pauses) this.room.pauses = [];
        if (this.room.pauses.some((p) => p.e == null)) break; // ya pausado
        this.room.pauses.push({ s: Number(m.ct) || 0, e: null, w: Date.now() });
        await this.save();
        this.broadcastState();
        break;
      }
      case 'resume': {
        const open = (this.room.pauses || []).find((p) => p.e == null);
        if (!open) break;
        // e en tiempo de clip: lo congelado + lo que ha tardado el anfitrión en reanudar
        open.e = open.s + Math.max(0, (Date.now() - (open.w || Date.now())) / 1000);
        await this.save();
        this.broadcastState();
        break;
      }
      case 'record-end': {
        // Si estaba en pausa, ciérrala para que la mezcla final la respete.
        const open = (this.room.pauses || []).find((p) => p.e == null);
        if (open) open.e = open.s + Math.max(0, (Date.now() - (open.w || Date.now())) / 1000);
        this.room.phase = 'collecting';
        await this.save();
        this.broadcastState();
        break;
      }
      default:
        break;
    }
  }

  // ---------- HTTP (respaldo sin WebSocket) ----------
  async handleHttpPost(request, url) {
    await this.load();
    if (!this.room) return json({ error: 'unknown session' }, 404);
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'bad json' }, 400);
    }
    const m = body && body.m ? body.m : body;
    if (!m || typeof m.t !== 'string') return json({ error: 'bad message' }, 400);
    // role/playerId pueden venir en el cuerpo (cliente) o en la query (tests)
    const clientId = body.clientId || url.searchParams.get('clientId') || 'anon';
    const role = body.role || url.searchParams.get('role') || 'player';
    const playerId = body.playerId || url.searchParams.get('playerId') || null;
    const ctx = { kind: 'http', role, playerId, replies: [] };
    try {
      await this.processMessage(ctx, m);
    } catch (e) {
      console.error('http-msg', e);
    }
    void clientId;
    return json({ ok: true, reply: ctx.replies[0] || null });
  }

  async handleFeed(url) {
    await this.load();
    if (!this.room) return json({ error: 'unknown session' }, 404);
    const since = Number(url.searchParams.get('since') || 0);
    const role = url.searchParams.get('role') || 'player';
    const playerId = url.searchParams.get('playerId') || '';
    const now = Date.now();

    // latido de jugadores HTTP + barrido de desconectados
    if (role === 'player' && playerId) {
      const p = this.room.players.find((x) => x.id === playerId);
      if (p) {
        p.connected = true;
        p.lastSeen = now;
        p.mode = 'http';
      }
    }
    let changed = false;
    for (const p of this.room.players) {
      if (p.mode === 'http' && p.connected && now - (p.lastSeen || 0) > 9000) {
        p.connected = false;
        changed = true;
      }
    }
    if (changed) {
      await this.save();
      this.broadcastState();
    }

    let msgs = this.log.filter(
      (e) => e.seq > since && (e.to === 'all' || e.to === role)
    );
    // recuperación ante pérdidas: reenviar el estado actual
    const oldest = this.log.length ? this.log[0].seq : this.seq + 1;
    if (since === 0 || since < oldest - 1) {
      const st = { t: 'state', state: this.publicState() };
      if (!msgs.some((e) => e.m.t === 'state')) msgs = [{ seq: 0, m: st }, ...msgs];
    }
    return json({ seq: this.seq, msgs: msgs.map((e) => e.m) });
  }

  // ---------- WebSocket ----------
  handleWS(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    const ctx = { kind: 'ws', ws: server, role: null, playerId: null, replies: [] };

    server.addEventListener('message', async (ev) => {
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      try {
        await this.processMessage(ctx, m);
      } catch (e) {
        console.error('DO message error', e);
      }
    });

    server.addEventListener('close', async () => {
      if (this.tv === server) this.tv = null;
      if (ctx.playerId) {
        this.pl.delete(ctx.playerId);
        const p = this.room?.players.find((x) => x.id === ctx.playerId);
        if (p && p.mode !== 'http') {
          p.connected = false;
          await this.save();
          this.broadcastState();
        }
      }
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    await this.load();

    if (path.endsWith('/init')) {
      if (!this.room) {
        this.room = freshRoom(url.searchParams.get('code') || '????');
        await this.save();
      }
      return json({ ok: true, state: this.publicState() });
    }
    if (!this.room) return json({ error: 'unknown session' }, 404);

    if (path.endsWith('/ws')) return this.handleWS(request);
    if (path.endsWith('/http-msg')) return this.handleHttpPost(request, url);
    if (path.endsWith('/feed')) return this.handleFeed(url);

    if (path.endsWith('/state')) return json(this.publicState());

    if (path.endsWith('/notify-upload') && request.method === 'POST') {
      const info = await request.json();
      const p = this.room.players.find((x) => x.id === info.playerId);
      if (!p) return json({ error: 'no player' }, 404);
      p.uploaded = true;
      p.recStartClipTime = Number(info.recStartClipTime) || 0;
      p.durationSec = Number(info.durationSec) || 0;
      p.contentType = info.contentType || 'audio/webm';
      p.bytes = Number(info.bytes) || 0;
      await this.save();
      this.broadcastState();
      return json({ ok: true });
    }

    if (path.endsWith('/tracks')) {
      return json({
        clip: this.room.clip ? { ...this.room.clip, pauses: this.room.pauses || [] } : null,
        players: this.room.players
          .filter((p) => p.uploaded)
          .map((p) => ({
            playerId: p.id,
            name: p.name,
            roleIndex: p.roleIndex,
            shared: p.shared,
            recStartClipTime: p.recStartClipTime || 0,
            contentType: p.contentType || 'audio/webm',
            durationSec: p.durationSec || 0
          }))
      });
    }

    return json({ error: 'not found' }, 404);
  }
}
