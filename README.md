# 🎬 Doblaje TV — karaoke de doblaje para la tele

La TV pone la escena; **tus móviles ponen las voces**. Un juego de fiesta para la tele:
se ve un fragmento de película con el **audio original en español de España**, los jugadores
se unen con un QR desde sus móviles, reciben un personaje y su guion, **graban su voz**
y el resultado se mezcla y se proyecta en la tele.

**En vivo**: [dubtv.antmarodro.workers.dev/tv](https://dubtv.antmarodro.workers.dev/tv)

**Gratis de punta a punta**: Cloudflare Workers (hobby) + YouTube (embeds oficiales) +
Workers KV para grabaciones (tier gratis, **sin tarjeta**, borrado automático a los 30 días).

---

## 🕹️ Cómo se juega

1. **La TV** abre `/tv` (navegador Silk del Fire TV o cualquier navegador) y muestra un QR.
2. **Los móviles** escanean el QR → escriben su nombre → entran a la sala.
3. La TV **elige la escena según el nº de jugadores** (o el anfitrión la elige del catálogo).
4. **Preview**: la escena se ve con el audio original (es-ES) — se puede repetir las veces que quiera.
5. **Reparto**: cada móvil recibe un personaje y sus líneas, con el turno resaltado.
6. **¡Grabando!**: la TV pone la escena **a pantalla completa** y cada móvil graba su voz.
   Encima del vídeo hay controles: **⏸ Pausa / ▶ Reanudar / ⏹ Parar** y el regulador
   de música de fondo. (La pausa congela la imagen; los móviles siguen grabando el
   tono de sala para que la mezcla final quede sincronizada.)
   Al terminar el clip, **cada móvil sube su pista automáticamente**.
7. **Resultado**: la TV mezcla todas las voces sobre la escena y la proyecta.
8. La sesión queda guardada: se puede volver a ver en `/watch?c=XXXX`.

**Botón «atrás» del mando**: retrocede paso a paso (cierra el catálogo, vuelve de
fase…) y solo en el menú principal pregunta **«¿Salir de la aplicación?»**.

### 🎬 Modo tráiler (doblaje libre)

Además de las escenas con guion, el catálogo incluye **tráilers de YouTube** (embeds
oficiales, sin descargas): cada jugador elige tráiler en la TV y **dobla cuando quiera**,
todos a la vez, como un karaoke de verdad. Si el tráiler tiene **subtítulos en español**,
los móviles reciben el **guión del tráiler** (línea a línea, con la actual resaltada
en directo) — `scripts/fetch-captions.py` los descarga al catálogo (25/51 curados
tienen guion en es; el resto no ofrece pistas en español).

### 🎵 Regla de audio (importante)

- **Escenas locales**: solo se cancela el **diálogo** original (cancelación de canal central
  en tiempo real con WebAudio). **La música y el ambiente se conservan**.
- **Tráilers de YouTube**: el iframe no permite separar pistas (CORS), así que la voz guía
  suena al **25 % por defecto** — se oye música y ambiente mientras se dobla — con un
  **regulador «Música de fondo»** en la TV para subirlo/bajarlo en directo (0–100 %).

---

## 📦 Catálogo

- **Escenas con guion** (propias): fragmentos cortos con TTS en castellano de España,
  reparto aleatorio y guiones sincronizados. Se regeneran con `npm run assemble`.
- **Tráilers de YouTube**: curados en `src/worker/trailer-data.js` (verificados con oEmbed)
  + catálogo dinámico vía **TMDB** (`TMDB_API_KEY`, `language=es-ES`) con los tráilers
  oficiales de los estrenos. Cache de 5 min. Sin clave, funciona con los curados.
  En el catálogo hay **buscador por título** (▶ Ver al momento / ➕ Añadir y guarda en KV)
  y botón **⟳ Actualizar** que fuerza el refresco de TMDB al instante.
- **Nada de scraping** de plataformas de streaming: solo embeds oficiales y contenido propio.

---

## 📱 Instalable (PWA) y app para Fire TV

- **PWA**: manifiesto + service worker + icono → en el navegador de la tele y en los
  móviles se puede «Añadir a pantalla de inicio» y arranca sin pantalla de direcciones.
- **APK para Fire TV / Android TV** (`android/`): contenedor nativo con **leanback**
  (aparece en «Apps» del Fire TV), WebView a pantalla completa, reproducción sin gesto,
  pantalla siempre encendida y **icono de parrilla 16:9 a sangre** (llena la casilla
  rectangular de Fire TV; `android:banner` se ignora en apps sideloaded).

```bash
# Compilar el APK (JDK 17/21 + Android SDK)
gradle -p android assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
# Instalar en el Fire TV (ADB en la misma red):
adb connect FIRETV_IP:5555
adb install -r DoblajeTV-firetv.apk
```

### Instalar en Fire TV con Downloader

Descarga directa (sin GitHub ni cuenta):

**<https://dubtv.antmarodro.workers.dev/DoblajeTV-firetv.apk>**

En la Fire TV: abrir **Downloader** → pegar la URL → **Instalar**. Si ya tenías
una versión anterior, **desinstala antes la app** (Ajustes → Aplicaciones →
Doblaje TV → Desinstalar): Fire OS guarda en caché la imagen de la parrilla y
solo se refresca al desinstalar.

La URL inicial es un recurso editable: `android/app/src/main/res/values/strings.xml`
(`home_url`). También arranca con cualquier URL:

```bash
adb shell am start -a android.intent.action.VIEW -d "https://TU-DOMINIO/tv"
```

En GitHub Actions, el workflow **Deploy** además compila el APK en cada push
(job `build-apk`) y lo publica como artefacto (Actions → Artifacts).

---

## 🛠️ Desarrollo

```bash
npm ci
npm run build     # esbuild → dist/
npm run dev       # wrangler dev en :8787 (SOLO local: es para pruebas en local)
BASE=http://127.0.0.1:8787 node scripts/smoke.mjs   # API + WS
BASE=http://127.0.0.1:8787 node scripts/qa.mjs      # QA visual E2E (Playwright)
QA_TRANSPORT=http BASE=http://127.0.0.1:8787 node scripts/qa.mjs   # sin WebSocket
```

Capturas del flujo completo en `qa/` (lobby, catálogo, tráilers, guion, grabación, mezcla).

### Variables

| Variable | Uso |
|---|---|
| `TMDB_API_KEY` | Catálogo dinámico de tráilers es-ES (opcional) |
| Grabaciones | Workers KV (binding `RECORDINGS` en wrangler.jsonc) — 1 GB gratis, sin tarjeta; TTL automático de 30 días |

### Estructura

```
src/worker/     DO + endpoints (sessions, catalog, trailers, upload, mix, watch)
src/client/     tv (anfitrión), player (móvil), landing, watch, mixer,
                audio (VocalChain), youtube (embed IFrame API)
media/          clips mp4 + guiones + voces TTS (es-ES)
android/        proyecto APK (leanback) para Fire TV
scripts/        build, assemble (media), smoke, qa
```

---

## ☁️ Hosting gratuito (recomendado)

**Cloudflare Workers + Workers KV** (tier hobby, gratis y **sin tarjeta**): Workers
ejecuta el juego (WebSocket + Durable Objects + KV para grabaciones —1 GB gratis con
borrado automático a los 30 días), Pages no hace falta: todo va por el mismo Worker.
Despliegue en dos comandos:

```bash
npx wrangler secret put TMDB_API_KEY   # opcional
npm run deploy
```

El workflow `.github/workflows/deploy.yml` despliega en cada push a `main`
(necesita los secretos `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`) y compila
el APK de Fire TV.

**Alternativas**: un VPS con Node, o
Fly.io/Railway (con WebSockets nativas). GitHub Pages y Netlify **no** sirven para
la parte en vivo (sin WebSockets/Durable Objects); Netlify sí para la landing estática.

---

## ⚖️ Aviso legal

Los tráilers de YouTube se reproducen mediante **embeds oficiales** (sin descargas ni
reuploads). Las escenas con guion son contenido propio generado con TTS. No se hace
scraping ni enlaza contenido de plataformas de pago.
