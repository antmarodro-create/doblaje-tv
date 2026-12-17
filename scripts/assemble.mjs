// Ensambla cada escena: bloques de voz (TTS es-ES) + fondo → mp4 con voz original,
// subtítulos quemados y líneas con tiempos exactos. Genera src/worker/catalog-data.js.
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const media = path.join(root, 'media');
const scenes = JSON.parse(readFileSync(path.join(media, 'scenes.json'), 'utf8'));
const TMP = path.join(media, '.tmp');
mkdirSync(TMP, { recursive: true });
mkdirSync(path.join(media, 'clips'), { recursive: true });

const FONT = existsSync('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')
  ? '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
  : '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf';

function probeDuration(file) {
  try {
    execFileSync(ffmpegPath, ['-i', file], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) {
    const s = String(e.stderr || '');
    const m = s.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  throw new Error('No pude medir: ' + file);
}

const moviesById = Object.fromEntries(scenes.movies.map((m) => [m.id, m]));
const resultMovies = [];

for (const clip of scenes.clips) {
  const movie = moviesById[clip.movieId];
  if (!movie) throw new Error('Película no encontrada: ' + clip.movieId);

  const inputs = [];
  const filter = [];
  const blockInfo = [];

  clip.blocks.forEach((b, i) => {
    const file = path.join(media, b.file);
    if (!existsSync(file)) throw new Error('Falta el bloque de voz: ' + b.file);
    inputs.push('-i', file);
    const dur = probeDuration(file);
    const ms = Math.round(b.start * 1000);
    filter.push(
      `[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=delays=${ms}:all=1[a${i}]`
    );
    blockInfo.push({ ...b, dur, index: i });
  });

  // Duración total = último bloque + su voz + cola
  const last = blockInfo[blockInfo.length - 1];
  const DUR = Math.ceil(last.start + last.dur + 2.2);

  // Voz original mezclada
  filter.push(
    blockInfo.map((b) => `[a${b.index}]`).join('') +
      `amix=inputs=${blockInfo.length}:normalize=0:duration=longest,atrim=0:${DUR},asetpts=PTS-STARTPTS[aout]`
  );

  // Fondo: Ken Burns suave + subtítulos + títulos + fundidos
  const imgIndex = clip.blocks.length;
  inputs.push('-framerate', '25', '-loop', '1', '-t', String(DUR), '-i', path.join(media, clip.backdrop || movie.backdrop.replace('/media/', '')));
  const vfilters = [
    'scale=5120:-2',
    "crop=1280:720:x='(iw-ow)/2 + 220*sin(2*PI*t/20)':y='(ih-oh)/2 + 110*cos(2*PI*t/26)'"
  ];
  // Títulos + subtítulos quemados vía ASS (libass)
  const assEvents = [
    `Dialogue: 0,${ts(0.4)},${ts(4.2)},Tit,,0,0,0,,{\\fad(400,400)}${movie.title}`,
    `Dialogue: 0,${ts(0.6)},${ts(4.0)},Esc,,0,0,0,,{\\fad(400,400)}${clip.title}`
  ];

  // Subtítulo por bloque (el "original" que se dobla)
  let nextStart = Infinity;
  const lines = [];
  for (let i = 0; i < blockInfo.length; i++) {
    const b = blockInfo[i];
    const nb = blockInfo[i + 1];
    const limit = nb ? nb.start - b.start : b.dur + 1.5;
    const d = Math.min(b.dur + 0.35, Math.max(1.5, limit - 0.1));
    lines.push({ role: b.role, t: b.start, d, text: b.text });

    const e = b.start + Math.min(b.dur + 0.3, limit - 0.05);
    assEvents.push(`Dialogue: 0,${ts(b.start)},${ts(e)},Sub,,0,0,0,,{\\fad(150,150)}${b.text}`);
  }
  vfilters.push(`fade=t=in:st=0:d=0.5`, `fade=t=out:st=${(DUR - 0.9).toFixed(2)}:d=0.9`);
  const assFile = path.join(TMP, `${clip.id}.ass`);
  writeFileSync(assFile, assHeader() + assEvents.join('\n') + '\n');
  vfilters.push(`ass=${assFile}`);
  filter.push(`[${imgIndex}:v]${vfilters.join(',')}[vout]`);

  const outFile = path.join(media, 'clips', `${clip.id}.mp4`);
  const args = [
    ...inputs,
    '-filter_complex', filter.join(';'),
    '-map', '[vout]', '-map', '[aout]',
    '-t', String(DUR),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k',
    '-movflags', '+faststart',
    '-y', outFile
  ];
  console.log(`🎬 ${clip.id} → ${DUR}s`);
  execFileSync(ffmpegPath, args, { stdio: ['ignore', 'inherit', 'inherit'] });

  // Agrupar por rol con líneas exactas
  const roles = clip.roles.map((r) => ({
    ...r,
    lines: lines.filter((l) => l.role === r.id).map(({ t, d, text }) => ({ t, d, text }))
  }));

  resultMovies.push({
    id: movie.id,
    title: movie.title,
    year: movie.year,
    genre: movie.genre,
    synopsis: movie.synopsis,
    backdrop: movie.backdrop,
    demo: true,
    clips: [
      {
        id: clip.id,
        title: clip.title,
        minPlayers: clip.minPlayers,
        maxPlayers: clip.maxPlayers,
        durationSec: DUR,
        video: `/media/clips/${clip.id}.mp4`,
        roles
      }
    ]
  });
}

// Fusiona escenas que compartan película (por si hay más de una por peli)
const merged = [];
for (const m of resultMovies) {
  const found = merged.find((x) => x.id === m.id);
  if (found) found.clips.push(...m.clips);
  else merged.push(m);
}

const outJs = `// GENERADO por scripts/assemble.mjs desde media/scenes.json — no editar a mano.
export const MOVIES = ${JSON.stringify(merged, null, 2)};
`;
writeFileSync(path.join(root, 'src/worker/catalog-data.js'), outJs);
rmSync(TMP, { recursive: true, force: true });
console.log('✔ catalog-data.js regenerado con duraciones exactas.');

// Tiempo ASS: H:MM:SS.CC
function ts(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = (s % 60).toFixed(2).padStart(5, '0');
  return `${h}:${String(m).padStart(2, '0')}:${ss}`;
}

function assHeader() {
  return `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Tit,DejaVu Sans,50,&H0042C5F5,&H0042C5F5,&H00141414,&H00000000,-1,0,0,0,100,100,0,0,1,2,1,7,70,40,56,1
Style: Esc,DejaVu Sans,30,&H00FFFFFF,&H00FFFFFF,&H00141414,&H00000000,0,0,0,0,100,100,0,0,4,2,0,7,72,40,118,1
Style: Sub,DejaVu Sans,34,&H00FFFFFF,&H00FFFFFF,&H00141414,&H70000000,-1,0,0,0,100,100,0,0,4,2,1,2,60,60,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
}
