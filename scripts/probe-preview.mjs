import { chromium } from "playwright";
const BASE = process.env.BASE || "http://127.0.0.1:8787";
const chrome = process.env.CHROME_PATH || "/opt/playwright/browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell";
const SIZES = [[1000, 640], [900, 600], [850, 640]];
const browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
const ctx = await browser.newContext({ viewport: { width: 1000, height: 640 } });
const page = await ctx.newPage();
await page.goto(BASE + "/tv", { waitUntil: "networkidle" });

// sesión + subida + selección + grabación (ciclo rápido)
const sid = await page.evaluate(async (base) => {
  const r = await fetch(base + "/api/sessions", { method: "POST" }); const j = await r.json(); return j.id;
}, BASE);
await page.evaluate(async ({ sid, base }) => {
  const mp3 = "/media/blocks/bosque-1.mp3";
  const f = await (await fetch(base + mp3)).blob();
  const fd = new FormData(); fd.append("file", f, "bloque.mp3");
  const r = await fetch(base + "/api/sessions/" + sid + "/upload", { method: "POST", body: fd });
  const j = await r.json();
  const body = { video: null, lines: [{ t: 0, d: 3, durl: base + mp3, text: "Hola", source: "audio", clip: null, id: j.trackId, block: true }], scene: "bosque", backdrop: base + "/media/backdrops/bosque.jpg" };
  await fetch(base + "/api/sessions/" + sid + "/tracks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}, { sid, base: BASE });
await page.evaluate((sid) => { localStorage.setItem("doblaje-session", sid); }, sid);
await page.reload({ waitUntil: "networkidle" });
// abrir catálogo → elegir clip local → preview
await page.click("#btn-catalog");
await page.waitForTimeout(1200);
const picked = await page.evaluate(() => {
  const b = document.querySelector("[data-clip]") || document.querySelector("[data-ytid]");
  if (b) { b.click(); return b.getAttribute("data-clip") || b.getAttribute("data-ytid"); }
  return null;
});
console.log("clip elegido:", picked);
await page.waitForTimeout(1500);
const res = {};
for (const [w, h] of SIZES) {
  await page.evaluate(() => (document.fullscreenElement ? document.exitFullscreen() : null)).catch(() => {});
  await page.setViewportSize({ width: w, height: h }).catch(async () => {
    await page.evaluate(() => (document.fullscreenElement ? document.exitFullscreen() : null));
    await page.setViewportSize({ width: w, height: h });
  });
  await page.waitForTimeout(500);
  res[w + "x" + h] = await page.evaluate(() => {
    const main = document.querySelector(".tv-main");
    const cols = getComputedStyle(main).gridTemplateColumns.split(" ").length;
    const dbg = document.querySelector("#vp-debug");
    return {
      phase: document.body.dataset.phase || document.documentElement.dataset.phase || (document.querySelector(".tv-root")?.dataset.phase),
      cols, scroll: document.documentElement.scrollHeight, ih: window.innerHeight,
      docFits: document.documentElement.scrollHeight <= window.innerHeight + 1,
      vpdbg: dbg ? dbg.textContent : "AUSENTE",
      screenH: document.querySelector(".tv-screen")?.getBoundingClientRect().height | 0,
    };
  });
}
console.log(JSON.stringify(res, null, 1));
await browser.close();
