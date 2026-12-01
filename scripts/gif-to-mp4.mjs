// Converts an animated GIF to a looping-friendly H.264 .mp4 for <DitherImage>.
// Works on Windows, macOS and Linux. Needs ffmpeg on your PATH (or FFMPEG_PATH set to it):
//   Windows: winget install Gyan.FFmpeg    macOS: brew install ffmpeg    Linux: apt install ffmpeg
//
//   node scripts/gif-to-mp4.mjs public/photos/clip.gif            -> public/photos/clip.mp4
//   node scripts/gif-to-mp4.mjs in.gif out.mp4 --scale 8          -> force 8x upscale
//   node scripts/gif-to-mp4.mjs in.gif out.mp4 --bg "#0a0907"     -> colour behind transparent pixels
//
// Small pixel-art GIFs are upscaled with nearest-neighbour (crisp pixels) so the shortest
// side is at least 360px (long side capped at 1920px); video encoders blur or reject tiny frames.

import { spawnSync } from 'node:child_process';
import { readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, parse, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const USAGE = 'usage: node scripts/gif-to-mp4.mjs input.gif [output.mp4] [--scale N] [--bg #rrggbb]';

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

// ── arguments ───────────────────────────────────────────────
let values, positionals;
try {
  ({ values, positionals } = parseArgs({
    allowPositionals: true,
    options: { scale: { type: 'string' }, bg: { type: 'string', default: '#000000' } },
  }));
} catch (err) {
  fail(`${err.message}\n${USAGE}`);
}
if (positionals.length < 1 || positionals.length > 2) fail(USAGE);
if (values.scale !== undefined && !/^[1-9]\d*$/.test(values.scale)) {
  fail('--scale needs a whole number, e.g. --scale 4');
}
const bg = /^#?([0-9a-f]{6})$/i.exec(values.bg.trim())?.[1];
if (!bg) fail('--bg must look like #rrggbb');

const inPath = resolve(positionals[0]);
const { dir, name } = parse(inPath);
const outPath = positionals[1] ? resolve(positionals[1]) : join(dir, `${name}.mp4`);
if (!/\.mp4$/i.test(outPath)) fail('the output file must end in .mp4');

// ── read the GIF ────────────────────────────────────────────
// Walks the GIF's blocks to get its size and each frame's delay (in hundredths of a second).
function readGif(buf) {
  if (!/^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) fail(`${inPath} isn't a GIF`);
  const tableSize = (flags) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  const delays = [];
  let pos = 13 + tableSize(buf[10]);
  let delay = 0;
  const skipSubBlocks = () => {
    while (buf[pos]) pos += buf[pos] + 1; // a zero-length block (or the end of the file) stops this
    pos++;
  };
  while (pos < buf.length && buf[pos] !== 0x3b) {
    if (buf[pos] === 0x21) {
      if (buf[pos + 1] === 0xf9) delay = buf.readUInt16LE(pos + 4); // graphic control extension
      pos += 2;
      skipSubBlocks();
    } else if (buf[pos] === 0x2c) {
      delays.push(delay < 2 ? 10 : delay); // browsers treat delays under 20ms as 100ms, so we do too
      delay = 0;
      pos += 10 + tableSize(buf[pos + 9]) + 1; // image descriptor, colour table, LZW code size
      skipSubBlocks();
    } else {
      // Some old GIFs have junk after the last frame. Keep what we have, like browsers and ffmpeg do.
      if (delays.length) break;
      throw new Error(`unexpected data at byte ${pos}`);
    }
  }
  return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), delays };
}

let gif;
try {
  gif = readFileSync(inPath);
} catch (err) {
  fail(`can't open ${inPath}: ${err.message}`);
}
let info;
try {
  info = readGif(gif);
} catch (err) {
  fail(`${inPath} looks corrupt: ${err.message}`);
}
const { width, height, delays } = info;
if (!delays.length || !width || !height) fail(`no frames in ${inPath}`);

// Use the slowest steady frame rate that reproduces every delay exactly.
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const tick = delays.reduce((a, b) => gcd(a, b));
const total = delays.reduce((a, b) => a + b);
const rate = `100/${tick}`;

// aim for a short side of 360px, but keep the long side within 1920px (wide banners/dividers)
const autoScale = Math.min(
  Math.ceil(360 / Math.min(width, height)),
  Math.floor(1920 / Math.max(width, height)),
);
const scale = values.scale ? Number(values.scale) : Math.max(1, autoScale);
// H.264 needs even dimensions
const even = (n) => Math.ceil(n / 2) * 2;
const outW = even(width * scale);
const outH = even(height * scale);

// ── draw each frame onto a solid background, upscaled with crisp pixels ──
const filter = [
  `color=c=0x${bg}:s=${outW}x${outH}:r=${rate},format=gbrp[bg]`,
  `[0:v]format=rgba,fps=${rate},scale=${width * scale}:${height * scale}:flags=neighbor[fg]`,
  '[bg][fg]overlay=0:0:format=gbrp:eof_action=repeat,' +
    'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]',
].join(';');

// Encode to a scratch file first so a failure never clobbers an existing video.
const tmpPath = join(dirname(outPath), `.${parse(outPath).name}.${process.pid}.tmp.mp4`);
const result = spawnSync(
  process.env.FFMPEG_PATH || 'ffmpeg',
  [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-i', inPath,
    '-filter_complex', filter, '-map', '[v]',
    '-frames:v', String(total / tick), // the last frame keeps its full delay
    '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'slow', '-crf', '18',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-movflags', '+faststart', // playable before fully downloaded
    tmpPath,
  ],
  { encoding: 'utf8', windowsHide: true },
);

if (result.error || result.status !== 0) {
  rmSync(tmpPath, { force: true });
  if (result.error?.code === 'ENOENT') {
    fail(
      "can't find ffmpeg. Install it, or set FFMPEG_PATH to it:\n" +
        '  Windows: winget install Gyan.FFmpeg\n  macOS:   brew install ffmpeg\n  Linux:   apt install ffmpeg',
    );
  }
  fail(`ffmpeg failed: ${result.error?.message ?? result.stderr}`);
}
try {
  renameSync(tmpPath, outPath);
} catch (err) {
  rmSync(tmpPath, { force: true });
  fail(`can't write ${outPath}: ${err.message}`);
}

const kb = Math.round(statSync(outPath).size / 1024);
console.log(
  `${basename(inPath)} → ${basename(outPath)}  ` +
    `(${delays.length} frames, ${(total / 100).toFixed(2)}s loop, ${outW}x${outH} at ${scale}x scale, ${kb} KB)`,
);
