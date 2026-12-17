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
export async function getTrailers(env) {
  const curated = TRAILERS.map((t) => ({ ...t, source: 'youtube', lang: t.castellano ? 'es-ES' : 'es' }));
  let live = [];
  let liveError = null;
  if (env.TMDB_API_KEY) {
    try {
      const cache = (globalThis.__trailerCache ||= { at: 0, data: null });
      if (!cache.data || Date.now() - cache.at > 5 * 60 * 1000) {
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
              const t = (vj.results || []).find(
                (x) =>
                  x.site === 'YouTube' &&
                  (x.type === 'Trailer' || x.type === 'Teaser') &&
                  (x.iso_639_1 === 'es' || x.iso_639_1 === 'es-ES') &&
                  x.key
              );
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
    }
  }
  const seen = new Set();
  const all = [...curated, ...live].filter((t) => {
    if (seen.has(t.youtubeId)) return false;
    seen.add(t.youtubeId);
    return true;
  });
  return { trailers: all, curatedOnly: !env.TMDB_API_KEY, liveError };
}
