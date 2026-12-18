// Build del frontend: bundle JS con esbuild + copia estáticos a dist/.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

// No borramos dist/ entero: wrangler dev lo sirve en vivo y un borrado
// while-running deja su manifiesto de assets en un estado inconsistente.
mkdirSync(path.join(dist, 'assets'), { recursive: true });

await build({
  entryPoints: [path.join(root, 'src/client/app.js')],
  bundle: true,
  outfile: path.join(dist, 'assets/app.js'),
  format: 'esm',
  target: ['es2020'],
  minify: true,
  logLevel: 'info'
});

cpSync(path.join(root, 'src/client/index.html'), path.join(dist, 'index.html'));
cpSync(path.join(root, 'src/client/styles.css'), path.join(dist, 'styles.css'));
for (const f of ['manifest.webmanifest', 'sw.js', 'icon-512.png']) {
  cpSync(path.join(root, 'src/client', f), path.join(dist, f));
}

// Medios que interesan en producción (no los bloques de TTS sueltos)
for (const dir of ['clips', 'backdrops']) {
  const src = path.join(root, 'media', dir);
  if (existsSync(src)) cpSync(src, path.join(dist, 'media', dir), { recursive: true });
}

// APK Fire TV publicado para Downloader:
// https://dubtv.antmarodro.workers.dev/DoblajeTV-firetv.apk
const apk = path.join(root, 'DoblajeTV-firetv.apk');
if (existsSync(apk)) cpSync(apk, path.join(dist, 'DoblajeTV-firetv.apk'));

console.log('✔ build OK → dist/');
