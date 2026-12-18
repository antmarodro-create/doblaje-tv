// QA visual end-to-end con Playwright: recorre el flujo real y guarda capturas en qa/.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const HTTP = process.env.QA_TRANSPORT === 'http';
const TQ = HTTP ? 'transport=http&' : '';
const TS = HTTP ? '-http' : '';
const QA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa');
mkdirSync(QA, { recursive: true });

let failures = 0;
const log = (ok, label, extra = '') => {
  if (!ok) failures++;
  console.log(`  ${ok ? '✅' : '❌'} ${label}${extra ? ' — ' + extra : ''}`);
};
const shot = async (page, name) => {
  const n = name.replace('.png', TS + '.png');
  await page.screenshot({ path: path.join(QA, n) });
  console.log('  📸', n);
};
const check = (cond, msg) => { if (!cond) throw new Error(msg); };

// La TV no debe scrollear la página: todo el scroll es interno.
const noDocScroll = async (page, label) => {
  const s = await page.evaluate(() => ({
    sh: document.documentElement.scrollHeight,
    ch: document.documentElement.clientHeight
  }));
  log(s.sh <= s.ch + 1, `Sin scroll de página: ${label}`, `${s.sh}/${s.ch}`);
};

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    '/opt/playwright/browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell',
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
    '--mute-audio'
  ]
});

// Un contexto por "dispositivo": localStorage y WebSockets independientes.
const browserCtx = (viewport) =>
  browser.newContext({ viewport, permissions: ['microphone'], locale: 'es-ES' });

const tvCode = async (tv) => (await tv.textContent('.tv-session .code-chip')).trim();

/** Unirse desde el móvil con el formulario real (/join?c=…). */
async function phoneJoin(page, code, name) {
  await page.goto(`${BASE}/join?${TQ}c=${code}`);
  await page.waitForSelector('#btn-join');
  await page.fill('#in-name', name);
  await page.click('#btn-join');
  await page.waitForSelector('.wait-card', { timeout: 15000 });
}

try {
  // ── 1. Crear sesión (TV) ──
  const tv = await (await browserCtx({ width: 1500, height: 940 })).newPage();
  await tv.goto(BASE + '/tv' + (HTTP ? '?transport=http' : ''));
  await tv.waitForSelector('#qr-img', { timeout: 20000 });
  const code1 = await tvCode(tv);
  const qrOk = (await tv.getAttribute('#qr-img', 'src') || '').startsWith('data:image');
  log(code1.length > 0 && qrOk, 'Creada sesión con QR', code1);
  const pOk = code1.length > 0 && qrOk;

  // ── 2. Dos jugadores se unen (móviles independientes) ──
  const p1 = await (await browserCtx({ width: 420, height: 900 })).newPage();
  await phoneJoin(p1, code1, 'QA1');
  const p2 = await (await browserCtx({ width: 420, height: 900 })).newPage();
  await phoneJoin(p2, code1, 'QA2');

  await tv.waitForFunction(
    () =>
      document.querySelectorAll('.chip').length >= 2 &&
      !document.querySelector('#btn-auto').disabled,
    null,
    { timeout: 10000 }
  );
  log(true, '2 jugadores en lobby', await tv.textContent('.count-pill'));
  await noDocScroll(tv, 'lobby');
  await shot(tv, 'tv-lobby.png');

  // Botón atrás del mando: en el menú principal pide confirmación para salir.
  const backRoot = await tv.evaluate(() => (window.__tvBack ? window.__tvBack() : 'none'));
  log(backRoot === 'root', 'Atrás en el menú principal → pediría salir', String(backRoot));

  // Warm-up de Fire OS: el vídeo mudo de2px debe estar reproduciéndose
  // (quema la primera capa del compositor antes que cualquier escena).
  const warm = await tv.evaluate(() => {
    const vids = [...document.querySelectorAll('video')];
    const w = vids.find((v) => (v.src || '').startsWith('data:video/mp4'));
    return { exists: !!w, playing: !!w && !w.paused && w.readyState >= 2 };
  });
  log(warm.exists && warm.playing, 'Vídeo warm-up reproduciéndose (capa quemada)', JSON.stringify(warm));

  // ── 3. Catálogo: escenas con guion + tráilers YouTube + buscador ──
  await tv.click('#btn-catalog');
  await tv.waitForSelector('.movie-grid .movie-card', { timeout: 10000 });
  const nCards = await tv.evaluate(() => document.querySelectorAll('.movie-card').length);
  log(nCards >= 3, 'Catálogo con escenas con guion', `${nCards} escenas`);
  await tv.waitForSelector('.yt-grid .yt-card', { timeout: 20000 });
  const nTrailers = await tv.evaluate(() => document.querySelectorAll('.yt-card').length);
  log(nTrailers >= 4, 'Catálogo con tráilers de YouTube', `${nTrailers} tráilers`);
  await noDocScroll(tv, 'catálogo abierto');
  await shot(tv, 'tv-catalog.png');

  // Atrás con el catálogo abierto → lo cierra (paso a paso, sin salir).
  const backOv = await tv.evaluate(() => window.__tvBack());
  const ovClosed = await tv.evaluate(() =>
    document.querySelector('#tv-overlay').classList.contains('hidden')
  );
  log(backOv === 'handled' && ovClosed, 'Atrás cierra el catálogo (paso a paso)', `${backOv}/${ovClosed}`);
  await tv.click('#btn-catalog');
  await tv.waitForSelector('.movie-grid .movie-card', { timeout: 10000 });

  await tv.fill('#cat-search', 'shrek');
  await tv.waitForTimeout(400);
  const filt = await tv.evaluate(() => ({
    tr: document.querySelectorAll('.yt-card').length,
    mv: document.querySelectorAll('.movie-card').length
  }));
  log(filt.tr >= 1 && filt.tr < nTrailers, 'Buscador filtra los tráilers', JSON.stringify(filt));
  await tv.fill('#cat-search', '');
  await tv.waitForTimeout(300);

  // Búsqueda por título en TMDB (debounce 600 ms + ida/vuelta al Worker)
  await tv.fill('#cat-search', 'shrek');
  await tv.waitForTimeout(2500);
  const nRes = await tv.locator('.sr-card').count();
  log(nRes >= 1, 'Buscador por título en TMDB', `${nRes} resultados`);
  await shot(tv, 'tv-search.png');
  await tv.fill('#cat-search', '');
  await tv.waitForTimeout(900); // limpia resultados (query < 3 chars)

  // ── 4. Tráiler → preview de doblaje libre → reparto en el móvil ──
  await tv.locator('.yt-card').first().click();
  await tv.waitForSelector('.preview-bar', { timeout: 10000 });
  const prevTxt = await tv.textContent('.scene-info');
  log(prevTxt.includes('YouTube') && prevTxt.includes('doblaje libre'),
    'TV en preview del tráiler (badge YouTube + doblaje libre)');
  await shot(tv, 'tv-trailer-preview.png');

  await tv.click('#btn-assign');
  await tv.waitForSelector('.reparto .role-pill', { timeout: 10000 });
  const pillTxt = await tv.textContent('.reparto');
  log(pillTxt.includes('Doblaje libre'), 'Reparto en modo libre en la TV');
  await p1.waitForSelector('.script-card.free', { timeout: 10000 });
  const freeTxt = await p1.textContent('.script-card.free');
  log(freeTxt.includes('cuando quieras'), 'Móvil: tarjeta de doblaje libre');
  await shot(p1, 'phone-free.png');
  await shot(tv, 'tv-trailer-scripts.png');

  // ── 5. Nueva sesión (botón ↻) para el ciclo local completo ──
  await tv.click('#btn-new');
  await tv.waitForSelector('#qr-img', { timeout: 20000 });
  const code2 = await tvCode(tv);
  check(code2 && code2 !== code1, 'nueva sesión creada');
  await phoneJoin(p1, code2, 'QA1');
  await phoneJoin(p2, code2, 'QA2');
  await tv.waitForFunction(
    () =>
      document.querySelectorAll('.chip').length >= 2 &&
      !document.querySelector('#btn-auto').disabled,
    null,
    { timeout: 10000 }
  );
  log(true, 'Sesión reiniciada con 2 jugadores', code2);

  // ── 6. Auto-elegir escena → preview con vídeo real ──
  await tv.click('#btn-auto');
  await tv.waitForSelector('.preview-bar', { timeout: 10000 });
  await tv.waitForFunction(
    () => {
      const v = document.querySelector('#tv-video');
      return v && isFinite(v.duration) && v.duration > 1 && !v.error;
    },
    null,
    { timeout: 15000 }
  );
  log(true, 'Preview de escena con vídeo cargado', (await tv.textContent('.scene-info h2')).trim());
  await noDocScroll(tv, 'preview');
  await shot(tv, 'tv-preview.png');

  // ── 7. Vista de reparto ──
  await tv.click('#btn-assign');
  await tv.waitForSelector('.reparto .role-pill', { timeout: 10000 });
  const pills = await tv.evaluate(() => document.querySelectorAll('.role-pill').length);
  log(pills >= 2, 'Vista de reparto con personajes', `${pills} píldoras`);
  await shot(tv, 'tv-scripts.png');
  await p1.waitForSelector('.script-card .script-lines li', { timeout: 10000 });
  log(true, 'Móvil con guion de personaje', (await p1.textContent('.char-head h1')).trim());
  await shot(p1, 'phone-script.png');
  await p2.waitForSelector('.script-card .script-lines li', { timeout: 10000 });

  // ── 8. Grabación: controles sobre el vídeo + micrófono REAL ──
  await tv.click('#btn-start');
  await tv.waitForSelector('#tv-transport', { timeout: 10000 });
  await tv.waitForSelector('#np-vol', { timeout: 5000 });
  await p1.waitForSelector('.play-card', { timeout: 10000 });
  // esperar a que termine la cuenta atrás (la pausa solo vale con clip arrancado)
  await tv.waitForFunction(
    () => {
      const c = document.querySelector('#hud-count');
      return !c || c.classList.contains('hidden');
    },
    null,
    { timeout: 25000 }
  );
  await tv.waitForTimeout(800);
  const volVal = await tv.inputValue('#np-vol');
  log(volVal === '100', 'Controles sobre el vídeo (pausa/parar/volumen)', `valor ${volVal}`);
  const recSt = await p1.evaluate(() => window.__rec && window.__rec.state);
  log(recSt === 'recording', 'El móvil graba de verdad (micrófono simulado)', String(recSt));

  // Pausa desde la TV → cartel + el móvil sigue grabando; reanudar → normal.
  await tv.click('#t-pause');
  await tv.waitForFunction(
    () => !document.querySelector('#hud-paused')?.classList.contains('hidden'),
    null,
    { timeout: 5000 }
  );
  const recPaused = await p1.evaluate(() => window.__rec && window.__rec.state);
  log(recPaused === 'recording', 'Pausa en la TV: cartel visible y grabación viva', String(recPaused));
  await shot(tv, 'tv-paused.png');
  await tv.click('#t-pause');
  await tv.waitForFunction(
    () => document.querySelector('#hud-paused')?.classList.contains('hidden'),
    null,
    { timeout: 5000 }
  );
  log(true, 'Reanudar vuelve a la grabación normal');
  await noDocScroll(tv, 'grabación');
  await shot(tv, 'tv-playing.png');
  await shot(p1, 'phone-playing.png');

  // ── 9. Vista final (mezcla) ──
  await tv.waitForSelector('.final-bar', { timeout: 120000 });
  const guard = tv.locator('#tv-play-guard:not(.hidden)');
  if (await guard.count()) await tv.click('#btn-guard-play');
  await tv.waitForFunction(
    () => {
      const v = document.querySelector('#tv-video');
      return v && v.currentTime > 0.5;
    },
    null,
    { timeout: 25000 }
  );
  await tv.waitForSelector('.hud-caption:not(.hidden)', { timeout: 30000 }).catch(() => {});
  log(true, 'Vista final reproduciendo la mezcla');
  await noDocScroll(tv, 'final');
  await shot(tv, 'tv-final.png');
  await p1.waitForSelector('.final-card', { timeout: 60000 });
  await shot(p1, 'phone-final.png');

  const finalTxt = await tv.evaluate(() => document.querySelector('.final-bar')?.textContent || '');
  const shareOk = finalTxt.includes('/watch?c=');
  log(shareOk, 'Enlace a sesión final guardada (/watch)');

  const success = pOk && shareOk && failures === 0;
  console.log(success ? '\n✅ QA visual OK (ciclo completo + tráilers)' : `\n⚠️ QA con ${failures} fallos`);
  if (!success) process.exitCode = 1;
} catch (e) {
  console.error('❌ QA:', e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
