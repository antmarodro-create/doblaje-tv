import { MOVIES } from './catalog-data.js';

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
  // Catálogo extenso vía TMDB (opcional): metadatos legales de pelis reales.
  // Los clips reproducibles siguen siendo solo los vuestros (o los demo).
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
