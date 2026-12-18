// Comprueba /tv en producción con navegador LIMPIO (sin service worker).
import { chromium } from 'playwright';
const b = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    '/opt/playwright/browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell'
});
const p = await b.newPage({ viewport: { width: 1500, height: 940 } });
await p.goto('https://dubtv.antmarodro.workers.dev/tv', { waitUntil: 'domcontentloaded' });
await p.waitForSelector('.tv-root');
await p.click('#btn-catalog');
await p.waitForSelector('#cat-search');
await p.fill('#cat-search', 'shrek');
await p.waitForTimeout(2500);
const n = await p.locator('.sr-card').count();
const adds = await p.locator('[data-sr-add]').count();
const vers = await p.locator('[data-sr-ver]').count();
const refresh = await p.locator('#cat-refresh').count();
console.log(`Navegador limpio → resultados: ${n} | ➕Añadir: ${adds} | ▶Ver: ${vers} | ⟳Actualizar: ${refresh}`);
await b.close();
