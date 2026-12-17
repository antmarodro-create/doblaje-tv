# 🎬 Doblaje TV

**Karaoke de doblaje para Fire TV**: la TV muestra la escena *sin audio*, cada jugador dobla desde su móvil (el móvil es el micrófono), y al terminar la app mezcla todas las voces y muestra el doblaje final en la pantalla.

- 📺 **TV**: web app en el navegador de la Fire TV (Silk) → sin instalar nada, 0 €.
- 📱 **Móvil**: se une escaneando un QR, recibe personaje + guión, ve un cartel **"¡TE TOCA DOBLAR!"** y graba su voz.
- ☁️ **Grabación automática**: al acabar el clip cada móvil sube su pista sola; la TV las mezcla y las guarda.
- 🇪🇸 **Español de España obligatorio**: el catálogo demo solo contiene voces en castellano de España; tú añades tus clips legales con doblaje de España.

---

## Arquitectura

```
┌─────────────┐   WebSocket (reloj maestro)   ┌──────────────────────────┐
│  TV (Silk)  │ ────────────────────────────▶ │ Cloudflare Worker (Hono) │
│  vídeo+QR   │ ◀──── estado, tiempo, fases ─ │  /api/*  +  assets (SPA) │
└─────────────┘                               └────────────┬─────────────┘
      ▲                                                    │
      │  vídeo mudo + mezcla final                         ├─ Durable Object «SessionRoom»
      │                                                    │   (sala, jugadores, fases, reloj)
┌─────┴───────┐  WebSocket + subida de pista (R2)          │
│  Móvil N    │ ─────────────────────────────────────────▶ └─ R2 «dubtv-recordings»
│  guión+micro│                                            pistas de voz + vídeo exportado
└─────────────┘
```

**Flujo**: `lobby (QR)` → `preview` (voz original es-ES, bucle libre) → `scripts` (reparto de personajes a los móviles) → `playing` (vídeo mudo + grabación en cada móvil) → `collecting` (subida automática) → `final` (mezcla en la TV + exportación).

La sincronización usa la TV como reloj: emite `clipTime` cada 250 ms y cada móvil calcula su desfase. Cada pista guarda en qué segundo del clip empezó a grabar, de modo que la mezcla final es muestra-precisa sin necesidad de FFmpeg en el servidor.

---

## Arranque local

```bash
npm install
npm run build      # esbuild + copia de estáticos
npm run preview    # wrangler dev en http://localhost:8787
```

- TV: `http://localhost:8787/tv`
- Móvil: `http://localhost:8787/join?c=CODE` (o escanea el QR)
- Resultado: `http://localhost:8787/watch?c=CODE`

Tests (con el servidor levantado):

```bash
npm run smoke   # API + WebSocket + subidas, end-to-end
npm run qa      # recorrido visual real con Playwright (capturas en qa/)
QA_TRANSPORT=http npm run qa   # idéntico pero forzando el respaldo HTTP
```

> **Doble transporte**: la app usa WebSocket como vía principal y, si el
> entorno no admite upgrades (proxies corporativos, etc.), conmuta sola a un
> long-poll HTTP. Fuerza el respaldo con `?transport=http` en la URL.

---

## Despliegue gratis (recomendado: Cloudflare)

1. Cuenta gratis en [Cloudflare Workers](https://workers.cloudflare.com).
2. `npx wrangler login`
3. Crea el bucket de grabaciones: `npx wrangler r2 bucket create dubtv-recordings`
4. Publica: `npm run deploy`
5. (Opcional) TMDB para catálogo general: `npx wrangler secret put TMDB_API_KEY`

### Despliegue automático desde GitHub

El repo incluye `.github/workflows/deploy.yml`. Configura dos secretos en el repo:
`CLOUDFLARE_API_TOKEN` (permisos: Account Workers Scripts Edit + R2 Edit) y `CLOUDFLARE_ACCOUNT_ID`. Cada push a `main` despliega solo.

### ¿Por qué no Netlify para esto?

Netlify va muy bien para la web estática, pero la parte en tiempo real (WebSockets + estado de sala) y las grabaciones necesitan un backend con persistencia. En Cloudflare todo vive en el mismo sitio y el plan gratis da:

| Recurso | Gratis incluido |
|---|---|
| Workers (API + realtime) | 100.000 peticiones/día |
| Durable Objects (salas) | 5 millones de mensajes/mes |
| R2 (grabaciones) | 10 GB almacenamiento, sin egress |
| Pages/Assets (la web) | ilimitado |

Si aun así prefieres GitHub + Netlify: el frontend en Netlify y el worker en Cloudflare apuntando a tu dominio, o Supabase (Postgres + Realtime) como alternativa.

---

## Añadir escenas (contenido legal ⚖️)

**Regla de oro**: solo sube contenido que tengas derecho a usar (tuyos, licenciados, Creative Commons, dominio público, clips promocionales oficiales…). La app no extrae vídeo de plataformas de streaming.

1. Coloca el clip con **doblaje en español de España** en `media/clips/tu-escena.mp4` (p. ej. transcrito de tu propia colección con `ffmpeg`).
2. Declara la escena en el catálogo: copia una entrada en `src/worker/catalog-data.js` con sus `roles` y `lines` (`t` = segundo de inicio, `d` = duración, `text` = texto que dobla cada personaje).
3. Opcional: regenera el catálogo desde `media/scenes.json` con `npm run assemble` (así se miden solos los tiempos de las líneas).

El picker automático elige la escena cuyo reparto (`minPlayers..maxPlayers`) encaja con el número de jugadores conectados.

---

## Estructura

```
src/worker/        API + Durable Object de sala (Hono)
  index.js         rutas /api/*, subidas a R2, assets
  session-do.js    estado de partida, fases, reloj, WebSockets
  catalog.js       catálogo + TMDB opcional + pickClip
  catalog-data.js  (generado) escenas y guiones
src/client/        SPA (vanilla JS, sin framework)
  tv.js            vista de TV (catálogo, preview, karaoke, resultado)
  player.js        vista móvil (guión, cartel de turno, grabación)
  mixer.js         mezcla final + exportación del vídeo
  watch.js         visionado posterior /watch?c=CODE
media/             clips, fondos y bloques de voz del demo
scripts/           build, ensamblaje de escenas, smoke test
```

## Ideas de futuro

- Puntuación por sincronía (la TV ya conoce los tiempos de línea).
- Voz de personaje con efectos (pitch/robot) al reproducir el resultado.
- Modo torneo: varias escenas seguidas y marcador.
- Visionado público de los mejores doblajes (enlace `/watch`).
