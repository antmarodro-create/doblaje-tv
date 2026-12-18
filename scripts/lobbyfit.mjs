// Comprueba que el lobby cabe ENTERO (QR + botones visibles) en varios tamaños.
import { chromium } from 'playwright';
const b = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    '/opt/playwright/browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell'
});
for (const vp of [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
  { width: 1000, height: 640 }
]) {
  const p = await b.newPage({ viewport: vp });
  await p.goto('http://127.0.0.1:8787/tv', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.qr-card');
  await new Promise((r) => setTimeout(r, 700));
  const m = await p.evaluate(() => {
    const qr = document.querySelector('.qr-card').getBoundingClientRect();
    const auto = document.querySelector('#btn-auto').getBoundingClientRect();
    const screen = document.querySelector('.tv-screen');
    return {
      qrBottom: Math.round(qr.bottom),
      autoBottom: Math.round(auto.bottom),
      vh: innerHeight,
      screenHidden: getComputedStyle(screen).display === 'none',
      doc: document.documentElement.scrollHeight
    };
  });
  const ok = m.qrBottom <= m.vh && m.autoBottom <= m.vh && m.screenHidden && m.doc <= m.vh + 1;
  console.log(
    `${vp.width}×${vp.height}: QR↓${m.qrBottom} botón↓${m.autoBottom} vh=${m.vh} pantallaOculta=${m.screenHidden} doc=${m.doc} → ${ok ? 'TODO CABE ✓' : 'CORTE ✗'}`
  );
  if (!ok) process.exitCode = 1;
  await p.close();
}
await b.close();
