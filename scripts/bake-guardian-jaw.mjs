// Bake the jaw strip for the Guardian quale's Mahākāla world.
//
//   node scripts/bake-guardian-jaw.mjs
//
// The mask's cutout (home-color.webp) has its mouth cut out: between the tooth
// rows it is transparent. The world opens the jaw by sliding the art below
// that gap down, so for every column across the mouth it has to know where the
// gap ends at the bottom (the top edge of the lower teeth). That is measured
// here, once, from the cutout's own alpha, and written as a strip:
//
//   src/assets/qualia/mahakala/home-jaw.png    512x1, RGBA
//     R  the cut's row, 0..1 over the rows the strip spans
//     G  how rigidly the column's jaw moves: 1 across the gap (the art below
//        the cut drops as a block), easing to 0 just beyond the gap's two ends
//        (lips and cheeks, which stretch instead)
//     B  1 where the column has a gap (what opens there is the mouth's cavity)
//     A  255
//
// It also prints the numbers that go with the strip. They are constants in
// src/lib/qualia/fx/guardian/world-mahakala.js (the JAW block): paste them
// there after a re-bake. `npm run check` fails while the two disagree.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src/assets/qualia/mahakala');
const ART = JSON.parse(readFileSync(join(dir, 'home.json'), 'utf8'));

const STRIP_W = 512;
const CORNER = 0.06;         // figure units beyond the gap's ends over which rigid eases to stretch

const { data, info } = await sharp(join(dir, 'home-color.webp')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height, A = ART.aspect;
if (Math.abs(W / H - A) > 0.002) throw new Error(`home-color.webp is ${W}x${H}, but home.json says aspect ${A}`);

// the part of the art the strip covers: the mouth, with room to either side and above
const { at, r } = ART.mouth;
const sx = Math.max(0, Math.floor((at[0] - r[0] * 1.35) * W)), sy = Math.max(0, Math.floor((at[1] - r[1] * 1.9) * H));
const sw = Math.min(W - sx, Math.ceil(r[0] * 2.7 * W)), sh = Math.min(H - sy, Math.ceil(r[1] * 3.0 * H));
const open = (x, y) => data[((sy + y) * W + sx + x) * 4 + 3] < 128;

// Per column: the lowest transparent run. It counts as gap only if it is tall
// enough for the cut to sit in clear hole, a few texels above the lower teeth.
const EPS = Math.max(2, Math.round(H * 0.0022));
const cutRow = new Float32Array(sw).fill(-1), topRow = new Float32Array(sw).fill(-1);
for (let x = 0; x < sw; x++) {
  let bot = -1, top = -1;
  for (let y = sh - 1; y >= 0; y--) {
    if (bot < 0) { if (open(x, y)) bot = top = y; } else if (open(x, y)) top = y; else break;
  }
  if (bot < 0 || bot - top + 1 < 2 * EPS + 2) continue;
  cutRow[x] = bot + 1 - EPS;
  topRow[x] = top;
}
let first = -1, last = -1;
for (let x = 0; x < sw; x++) if (cutRow[x] >= 0) { if (first < 0) first = x; last = x; }
if (first < 0) throw new Error('no gap between the tooth rows: is the mouth cut out of home-color.webp?');

// columns without a gap between two that have one are bridged; beyond the ends the end value holds
const filled = new Float32Array(sw);
for (let x = 0, prev = first; x < sw; x++) {
  if (cutRow[x] >= 0) { filled[x] = cutRow[x]; prev = x; continue; }
  if (x < first || x > last) { filled[x] = cutRow[x < first ? first : last]; continue; }
  let next = x;
  while (cutRow[next] < 0) next++;
  filled[x] = cutRow[prev] + (cutRow[next] - cutRow[prev]) * (x - prev) / (next - prev);
}
// rigid across the gap, easing to stretch beyond its two ends
const ramp = Math.max(4, W * CORNER / (2 * A));
const rigid = new Float32Array(sw);
for (let x = 0; x < sw; x++) {
  const k = Math.min(1, Math.max(0, 1 - Math.max(first - x, x - last, 0) / ramp));
  rigid[x] = k * k * (3 - 2 * k);
}

const px = Buffer.alloc(STRIP_W * 4);
for (let i = 0; i < STRIP_W; i++) {
  const fx = (i + 0.5) / STRIP_W * sw - 0.5;
  const x0 = Math.min(sw - 1, Math.max(0, Math.floor(fx))), x1 = Math.min(sw - 1, x0 + 1), f = Math.min(1, Math.max(0, fx - x0));
  px[i * 4] = Math.round(255 * Math.min(1, Math.max(0, (filled[x0] * (1 - f) + filled[x1] * f) / sh)));
  px[i * 4 + 1] = Math.round(255 * (rigid[x0] * (1 - f) + rigid[x1] * f));
  px[i * 4 + 2] = Math.round(255 * ((cutRow[x0] >= 0 ? 1 - f : 0) + (cutRow[x1] >= 0 ? f : 0)));
  px[i * 4 + 3] = 255;
}
const out = join(dir, 'home-jaw.png');
await sharp(px, { raw: { width: STRIP_W, height: 1, channels: 4 } }).png({ compressionLevel: 9 }).toFile(out);
const back = await sharp(out).raw().toBuffer({ resolveWithObject: true });
if (back.info.channels !== 4 || back.info.width !== STRIP_W || back.info.height !== 1 || !back.data.equals(px)) {
  throw new Error('home-jaw.png does not read back as it was written');
}

// ── the numbers that go with it ──
// Figure units: the mask spans x ±aspect, y ±1, y up.
const toX = (col) => ((sx + col) / W - 0.5) * 2 * A, toY = (row) => (0.5 - (sy + row) / H) * 2;
// the hole's box: everything transparent in the crop
let bx0 = sw, bx1 = -1, by0 = sh, by1 = -1;
for (let y = 0; y < sh; y++) {
  for (let x = 0; x < sw; x++) {
    if (!open(x, y)) continue;
    if (x < bx0) bx0 = x;
    if (x > bx1) bx1 = x;
    if (y < by0) by0 = y;
    if (y > by1) by1 = y;
  }
}
// the gap at the mouth's centre column (the mean over a few columns either side)
const cx = Math.round(at[0] * W) - sx;
let top = 0, cut = 0, n = 0;
for (let x = cx - 6; x <= cx + 6; x++) if (x >= 0 && x < sw && cutRow[x] >= 0) { top += topRow[x]; cut += cutRow[x]; n++; }
if (!n) throw new Error('no gap at the mouth\'s centre: check mouth.at in home.json');

const f6 = (v) => +v.toFixed(6), f4 = (v) => +v.toFixed(4);
const list = (a) => '[' + a.join(', ') + ']';
console.log(`wrote ${out}  (${STRIP_W}x1; the gap spans columns ${first}..${last} of ${sw})`);
console.log('\nThe JAW block for src/lib/qualia/fx/guardian/world-mahakala.js:\n');
console.log(`export const JAW = {
  strip: ${list([sx / W, (sx + sw) / W, sy / H, (sy + sh) / H].map(f6))},
  hole: ${list([0.5 * (toX(bx0) + toX(bx1 + 1)), 0.5 * (toY(by0) + toY(by1 + 1)), 0.5 * (toX(bx1 + 1) - toX(bx0)), 0.5 * (toY(by0) - toY(by1 + 1))].map(f4))},
  gap: ${list([toY(top / n), toY(cut / n)].map(f4))},
};`);
