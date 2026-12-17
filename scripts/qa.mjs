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

const shot = async (page, name) => {
  await page.screenshot({ path: path.join(QA, name.replace('.png', TS + '.png')) });
  console.log('  📸', name.replace('.png', TS + '.png'));
};

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    '/opt/playwright/browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell',
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--autoplay-policy=no-user-gesture-required'
  ]
});
// Un contexto por "dispositivo" (como móviles reales: localStorage independiente)
const newDevice = (viewport) =>
  browser.newContext({ viewport, permissions: ['microphone'], locale: 'es-ES' });
const ctx = await newDevice({ width: 1600, height: 950 }); // TV
const ctx1 = await newDevice({ width: 430, height: 900 }); // móvil Marta
const ctx2 = await newDevice({ width: 430, height: 900 }); // móvil Luis

try {
  // 1. TV arranca y crea sesión
  const tv = await ctx.newPage();
  await tv.goto(BASE + '/tv' + (HTTP ? '?transport=http' : ''));
  await tv.waitForSelector('.lobby #qr-img', { timeout: 20000 });
  const code = (await tv.textContent('.tv-session .code-chip')).trim();
  console.log('código:', code);
  const qrSrc = await tv.getAttribute('#qr-img', 'src');
  if (!qrSrc || !qrSrc.startsWith('data:image')) throw new Error('QR no generado');
  await shot(tv, 'tv-lobby.png');

  // 2. Catálogo
  await tv.click('#btn-catalog');
  await tv.waitForSelector('.movie-grid .movie-card', { timeout: 10000 });
  await shot(tv, 'tv-catalog.png');
  await tv.click('#cat-close');
  await tv.waitForSelector('.lobby', { timeout: 5000 });

  // 3. Jugador 1 se une
  const p1 = await ctx1.newPage();
  await p1.goto(`${BASE}/join?${TQ}c=${code}`);
  await p1.waitForSelector('#btn-join');
  await p1.fill('#in-name', 'Marta');
  await p1.click('#btn-join');
  await p1.waitForSelector('.wait-card', { timeout: 15000 });
  await shot(p1, 'phone-wait.png');

  // 4. Jugador 2
  const p2 = await ctx2.newPage();
  await p2.goto(`${BASE}/join?${TQ}c=${code}`);
  await p2.waitForSelector('#btn-join');
  await p2.fill('#in-name', 'Luis');
  await p2.click('#btn-join');
  await p2.waitForSelector('.wait-card', { timeout: 15000 });

  // 5. TV: escena automática por nº de jugadores → preview (con vídeo real)
  await tv.waitForFunction(() => document.querySelectorAll('.chip').length >= 2, null, { timeout: 10000 });
  await tv.click('#btn-auto');
  await tv.waitForSelector('.preview-bar', { timeout: 10000 });
  const sceneTitle = await tv.textContent('.scene-info h2');
  console.log('escena elegida:', sceneTitle.trim());
  await tv.waitForFunction(() => {
    const v = document.querySelector('#tv-video');
    return v && isFinite(v.duration) && v.duration > 1;
  }, null, { timeout: 15000 });
  console.log('  vídeo de preview cargado ✓');
  await shot(tv, 'tv-preview.png');

  // 6. Reparto de personajes
  await tv.click('#btn-assign');
  await tv.waitForSelector('.reparto .role-pill', { timeout: 10000 });
  await shot(tv, 'tv-scripts.png');
  await p1.waitForSelector('.script-card .script-lines li', { timeout: 10000 });
  const charName = await p1.textContent('.char-head h1');
  console.log('personaje móvil 1:', charName.trim());
  await shot(p1, 'phone-script.png');
  await p2.waitForSelector('.script-card .script-lines li', { timeout: 10000 });

  // 7. Empezar grabación (cuenta atrás)
  await tv.click('#btn-start');
  await tv.waitForSelector('.now-playing', { timeout: 10000 });
  await p1.waitForSelector('.play-card', { timeout: 10000 });
  await tv.waitForTimeout(1200);
  await shot(tv, 'tv-playing.png');
  await shot(p1, 'phone-playing.png');

  // 8. Esperar a que termine el clip → subida automática → resultado mezclado
  console.log('esperando fin del clip (puede tardar ~1 min)…');
  await tv.waitForSelector('.collecting', { timeout: 120000 });
  console.log('  fase subiendo ✓');
  await tv.waitForSelector('.final-bar', { timeout: 60000 });
  console.log('  fase final ✓');
  // Si el navegador exige gesto para el audio, pulsamos el guard
  const guard = tv.locator('#tv-play-guard:not(.hidden)');
  if (await guard.count()) await tv.click('#btn-guard-play');
  await tv.waitForFunction(() => {
    const v = document.querySelector('#tv-video');
    return v && v.currentTime > 0.5;
  }, null, { timeout: 20000 });
  console.log('  mezcla final reproduciéndose ✓');
  await tv.waitForSelector('.hud-caption:not(.hidden)', { timeout: 40000 }).catch(() => {});
  await shot(tv, 'tv-final.png');
  await p1.waitForSelector('.final-card', { timeout: 60000 });
  await shot(p1, 'phone-final.png');
  console.log('\n✅ QA visual OK (ciclo completo: grabar → subir → mezclar)');
} catch (e) {
  console.error('❌ QA:', e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
