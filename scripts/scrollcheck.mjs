// Verifica que en /tv el DOCUMENTO nunca scrollea, en cualquier bancha.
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
  { width: 1000, height: 700 },
  { width: 800, height: 600 }
]) {
  const p = await b.newPage({ viewport: vp });
  await p.goto('http://127.0.0.1:8787/tv', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.tv-root');
  await new Promise((r) => setTimeout(r, 800));
  const m = await p.evaluate(() => ({
    sh: document.documentElement.scrollHeight,
    ch: document.documentElement.clientHeight,
    bodyOv: getComputedStyle(document.body).overflow,
    rootSh: document.querySelector('.tv-root').scrollHeight,
    rootCh: document.querySelector('.tv-root').clientHeight
  }));
  const docOk = m.sh <= m.ch + 1;
  const innerOk = m.rootSh > m.rootCh ? 'shell scrollea por dentro ✓' : 'cabe entero ✓';
  console.log(
    `${vp.width}×${vp.height}: doc ${m.sh}/${m.ch} body=${m.bodyOv} → ${docOk ? 'SIN SCROLL ✓' : 'SCROLL ✗'} (${innerOk})`
  );
  if (!docOk) process.exitCode = 1;
  await p.close();
}
await b.close();
