import { MOVIES } from './catalog-data.js';
import { TRAILERS } from './trailer-data.js';

export function allClips() {
  return MOVIES.flatMap((m) =>
    m.clips.map((c) => ({ ...c, movieId: m.id, movieTitle: m.title, backdrop: m.backdrop }))
  );
}

export function findClip(id) {
  return allClips().find((c) => c.id === id) || null;
}

// Elige el fragmento adecuado al número de jugadores:
// 1) que quepa el reparto (minPlayers..maxPlayers)
// 2) si no hay, el que más se acerque al número de jugadores
export function pickClip(clips, n) {
  if (!clips || !clips.length) return null;
  const fit = clips.filter((c) => n >= c.minPlayers && n <= c.maxPlayers);
  const pool = fit.length
    ? fit
    : clips.filter((c) => n <= c.maxPlayers).length
      ? clips.filter((c) => n <= c.maxPlayers)
      : clips;
  const sorted = [...pool].sort(
    (a, b) => Math.abs(a.roles.length - n) - Math.abs(b.roles.length - n)
  );
  return sorted[0] || null;
}

export async function getCatalog(env) {
  const out = { movies: MOVIES, tmdb: null, tmdbError: null };
  // Catálogo general vía TMDB (opcional): metadatos legales de pelis reales.
  if (env.TMDB_API_KEY) {
    try {
      const url = `https://api.themoviedb.org/3/movie/popular?api_key=${env.TMDB_API_KEY}&language=es-ES&page=1`;
      const cache = (globalThis.__tmdbCache ||= { at: 0, data: null });
      if (!cache.data || Date.now() - cache.at > 5 * 60 * 1000) {
        const r = await fetch(url);
        const j = await r.json();
        cache.data = (j.results || []).slice(0, 18).map((x) => ({
          id: x.id,
          title: x.title,
          poster: x.poster_path ? `https://image.tmdb.org/t/p/w342${x.poster_path}` : null,
          overview: x.overview,
          year: (x.release_date || '').slice(0, 4),
          playable: false
        }));
        cache.at = Date.now();
      }
      out.tmdb = cache.data;
    } catch (e) {
      out.tmdbError = String(e);
    }
  }
  return out;
}

// Catálogo de tráilers para YouTube: curado + tráilers en español de TMDB.
// Embed oficial de YouTube (Ifame API); jamás se descarga el vídeo.
// Tráilers añadidos desde el buscador por título (persistidos en KV).
const EXTRAS_KEY = 'trailers:extra';

async function loadExtras(env) {
  try {
    const raw = await env.RECORDINGS.get(EXTRAS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

// Regla del proyecto: solo YouTube, Trailer/Teaser y español (es-ES);
// nada de «Latino» ni «Subtitulado».
const isEsTrailer = (x) =>
  x.site === 'YouTube' &&
  (x.type === 'Trailer' || x.type === 'Teaser') &&
  (x.iso_639_1 === 'es' || x.iso_639_1 === 'es-ES') &&
  x.key &&
  !/latino|subtitulad/i.test(x.name || '');

export async function getTrailers(env, opts = {}) {
  const force = !!opts.force;
  const curated = TRAILERS.map((t) => ({ ...t, source: 'youtube', lang: t.castellano ? 'es-ES' : 'es' }));
  let live = [];
  let liveError = null;
  if (env.TMDB_API_KEY) {
    try {
      const cache = (globalThis.__trailerCache ||= { at: 0, data: null });
      if (force || !cache.data || Date.now() - cache.at > 5 * 60 * 1000) {
        const out = [];
        for (const page of [1, 2]) {
          const r = await fetch(
            `https://api.themoviedb.org/3/movie/popular?api_key=${env.TMDB_API_KEY}&language=es-ES&page=${page}`
          );
          const j = await r.json();
          for (const m of (j.results || []).slice(0, 10)) {
            try {
              const vr = await fetch(
                `https://api.themoviedb.org/3/movie/${m.id}/videos?api_key=${env.TMDB_API_KEY}&language=es-ES`
              );
              const vj = await vr.json();
              const t = (vj.results || []).find(isEsTrailer);
              if (t) {
                out.push({
                  id: `tmdb-${m.id}-${t.key}`,
                  youtubeId: t.key,
                  title: `${m.title} — tráiler`,
                  movieTitle: m.title,
                  year: (m.release_date || '').slice(0, 4),
                  genre: '',
                  poster: m.poster_path ? `https://image.tmdb.org/t/p/w342${m.poster_path}` : null,
                  castellano: t.iso_639_1 === 'es-ES' || t.iso_639_1 === 'es',
                  lang: t.iso_639_1 || 'es'
                });
              }
            } catch {}
          }
          if (out.length >= 14) break;
        }
        cache.data = out;
        cache.at = Date.now();
      }
      live = cache.data;
    } catch (e) {
      liveError = String(e);
      live = globalThis.__trailerCache?.data || [];
    }
  }
  const extras = await loadExtras(env);
  const seen = new Set();
  const all = [...curated, ...extras, ...live].filter((t) => {
    if (seen.has(t.youtubeId)) return false;
    seen.add(t.youtubeId);
    return true;
  });
  return { trailers: all, curatedOnly: !env.TMDB_API_KEY, liveError, extraCount: extras.length };
}

// Buscar película por título en TMDB → su tráiler oficial en español si existe.
export async function searchTrailers(env, q) {
  if (!env.TMDB_API_KEY) return { results: [], error: 'Sin TMDB_API_KEY' };
  const out = [];
  try {
    const sr = await fetch(
      `https://api.themoviedb.org/3/search/movie?api_key=${env.TMDB_API_KEY}&language=es-ES&include_adult=false&query=${encodeURIComponent(q)}`
    );
    const sj = await sr.json();
    for (const m of (sj.results || []).slice(0, 6)) {
      const item = {
        id: `search-${m.id}`,
        youtubeId: null,
        title: `${m.title} — tráiler`,
        movieTitle: m.title,
        year: (m.release_date || '').slice(0, 4),
        genre: '',
        poster: m.poster_path ? `https://image.tmdb.org/t/p/w342${m.poster_path}` : null,
        castellano: false,
        lang: 'es'
      };
      try {
        const vr = await fetch(
          `https://api.themoviedb.org/3/movie/${m.id}/videos?api_key=${env.TMDB_API_KEY}&language=es-ES`
        );
        const vj = await vr.json();
        const t = (vj.results || []).find(isEsTrailer);
        if (t) {
          item.id = `search-${m.id}-${t.key}`;
          item.youtubeId = t.key;
          item.castellano = t.iso_639_1 === 'es-ES';
          item.lang = t.iso_639_1 || 'es';
        }
      } catch {}
      out.push(item);
    }
  } catch (e) {
    return { results: out, error: String(e) };
  }
  return { results: out };
}

// Añadir un tráiler buscado: se verifica con oEmbed (regla del proyecto)
// y se persiste en KV para que aparezca en la lista de todos.
export async function addTrailer(env, body) {
  const youtubeId = String(body?.youtubeId || '');
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(youtubeId)) return { error: 'youtubeId inválido', status: 400 };
  const movieTitle = String(body?.movieTitle || body?.title || '').trim().slice(0, 120);
  if (!movieTitle) return { error: 'Falta el título de la película', status: 400 };
  let oembed = null;
  try {
    const r = await fetch(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${youtubeId}`)}`
    );
    if (!r.ok) return { error: `El vídeo no existe en YouTube (oEmbed ${r.status})`, status: 400 };
    oembed = await r.json();
  } catch (e) {
    return { error: `No se pudo verificar con oEmbed: ${e}`, status: 502 };
  }
  if (/latino|subtitulad/i.test(oembed.title || '')) {
    return { error: 'Descartado: no es español de España', status: 400 };
  }
  const extras = await loadExtras(env);
  const existing = extras.find((x) => x.youtubeId === youtubeId);
  if (existing) return { ok: true, item: existing, total: extras.length, already: true };
  const item = {
    id: `extra-${youtubeId}`,
    youtubeId,
    title: String(body.title || `${movieTitle} — tráiler`).slice(0, 140),
    movieTitle,
    year: String(body.year || '').slice(0, 4),
    genre: '',
    poster:
      typeof body.poster === 'string' && body.poster.startsWith('https://image.tmdb.org/')
        ? body.poster
        : null,
    castellano: body.castellano === true,
    lang: 'es-ES',
    addedAt: Date.now()
  };
  extras.unshift(item);
  const trimmed = extras.slice(0, 60);
  await env.RECORDINGS.put(EXTRAS_KEY, JSON.stringify(trimmed));
  return { ok: true, item, total: trimmed.length };
}
