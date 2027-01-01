// Smoke tests for the hat tracker (src/lib/qualia/hat.js): colour pick, mask,
// blobs, tracking continuity and the tip-of-the-hat detector, on synthetic
// frames. Run: node scripts/check-qualia-hat.mjs
import {
  HAT_W, HAT_H, sampleHatColor, hatMask, hatThresholds, hatBlobs, pickHatBlob,
  createHatTracker, handOnHat, createHatTipDetector,
} from '../src/lib/qualia/hat.js';

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) console.log(`  ok   ${name}`);
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(title) { console.log(`\n${title}`); }
const near = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;

// A dim room with a cream hat brim (a tilted ellipse) and a white "beard" blob.
const CREAM = [200, 180, 140], BEARD = [215, 215, 215], ROOM = [40, 36, 44];
function frame({ hx = 0.5, hy = 0.3, a = 30, b = 7, tilt = 0, beard = true, wall = false } = {}) {
  const px = new Uint8ClampedArray(HAT_W * HAT_H * 4);
  const cx = hx * (HAT_W - 1), cy = hy * (HAT_H - 1);
  const c = Math.cos(tilt), s = Math.sin(tilt);
  for (let y = 0; y < HAT_H; y++) for (let x = 0; x < HAT_W; x++) {
    let col = ROOM;
    if (wall && x > HAT_W * 0.85) col = [225, 218, 205];
    if (beard && (x - cx) ** 2 / 64 + (y - cy - 18) ** 2 / 100 <= 1) col = BEARD;
    const dx = x - cx, dy = y - cy, u = dx * c + dy * s, v = -dx * s + dy * c;
    if ((u / a) ** 2 + (v / b) ** 2 <= 1) col = CREAM;
    const i = (y * HAT_W + x) * 4;
    px[i] = col[0]; px[i + 1] = col[1]; px[i + 2] = col[2]; px[i + 3] = 255;
  }
  return px;
}

section('colour pick + mask');
{
  const f = frame();
  const ref = sampleHatColor(f, HAT_W, HAT_H, 0.5, 0.3);
  check('tapping the brim reads a cream colour', ref && ref.cr > ref.cg && ref.lum > 150, JSON.stringify(ref));
  check('tapping a black corner reads nothing', sampleHatColor(new Uint8ClampedArray(HAT_W * HAT_H * 4), HAT_W, HAT_H, 0.1, 0.1) === null);
  const m = hatMask(f, HAT_W, HAT_H, ref, hatThresholds(0.5));
  const beardIdx = Math.round(0.3 * (HAT_H - 1) + 18) * HAT_W + Math.round(0.5 * (HAT_W - 1));
  check('the white beard does not match the cream hat', m[beardIdx] === 0);
  check('the brim does', m[Math.round(0.3 * (HAT_H - 1)) * HAT_W + Math.round(0.5 * (HAT_W - 1))] === 1);
}

section('blobs + tilt');
{
  const f = frame({ tilt: 0.35 });
  const ref = sampleHatColor(f, HAT_W, HAT_H, 0.5, 0.3);
  const blobs = hatBlobs(hatMask(f, HAT_W, HAT_H, ref, hatThresholds(0.5)), HAT_W, HAT_H);
  check('one hat blob', blobs.length === 1, String(blobs.length));
  check('its long axis follows the brim tilt', near(blobs[0].angle, 0.35, 0.05), String(blobs[0].angle));
  check('long axis ≫ short axis', blobs[0].major > blobs[0].minor * 2.5);
}

section('tracking');
{
  const tr = createHatTracker();
  const f0 = frame();
  tr.setColor(sampleHatColor(f0, HAT_W, HAT_H, 0.5, 0.3), { x: 0.5, y: 0.3 });
  let s = tr.update(f0, HAT_W, HAT_H, 0);
  check('locks on the first frame', s.seen && near(s.x, 0.5) && near(s.y, 0.3), JSON.stringify(s));
  for (let i = 1; i <= 10; i++) s = tr.update(frame({ hx: 0.5 + i * 0.01 }), HAT_W, HAT_H, i * 66);
  check('follows the hat as it moves', near(s.x, 0.6, 0.03), String(s.x));
  // A same-coloured wall appears at the far right: the tracker stays on the hat.
  for (let i = 11; i <= 16; i++) s = tr.update(frame({ hx: 0.6, wall: true }), HAT_W, HAT_H, i * 66);
  check('a pale wall elsewhere does not steal the lock', s.seen && near(s.x, 0.6, 0.03), String(s.x));
  // Hat leaves the frame: lost after a grace period, not instantly.
  const empty = frame({ hx: -2, beard: false });
  s = tr.update(empty, HAT_W, HAT_H, 17 * 66);
  check('one missed frame keeps the hat', s.seen);
  s = tr.update(empty, HAT_W, HAT_H, 17 * 66 + 1000);
  check('gone for a second → lost', !s.seen);
  check('no colour picked → nothing tracked', !createHatTracker().update(f0, HAT_W, HAT_H, 0).seen);
  check('pickHatBlob with nothing → null', pickHatBlob([], null) === null);
}

section('tip of the hat');
{
  const hat = { seen: true, x: 0.5, y: 0.3, major: 0.23, minor: 0.05, angle: 0 };
  const hand = (x, y) => Array.from({ length: 21 }, () => ({ x, y, z: 0 }));
  check('a fingertip on the brim counts', handOnHat([hand(0.62, 0.31)], hat));
  check('a hand at the keyboard does not', !handOnHat([hand(0.5, 0.85)], hat));
  check('a lost hat never counts', !handOnHat([hand(0.5, 0.3)], { ...hat, seen: false }));
  const d = createHatTipDetector({ holdMs: 200, rearmMs: 500 });
  const on = [hand(0.55, 0.3)], off = [hand(0.5, 0.9)];
  let fires = 0;
  for (let t = 0; t <= 600; t += 66) if (d.update(on, hat, t).fired) fires++;
  check('held on the brim → fires once', fires === 1, String(fires));
  for (let t = 700; t <= 900; t += 66) d.update(off, hat, t);
  for (let t = 950; t <= 1300; t += 66) if (d.update(on, hat, t).fired) fires++;
  check('back too soon → no second fire', fires === 1, String(fires));
  for (let t = 1400; t <= 2000; t += 66) d.update(off, hat, t);
  for (let t = 2100; t <= 2500; t += 66) if (d.update(on, hat, t).fired) fires++;
  check('after a proper break → fires again', fires === 2, String(fires));
  check('a brush past (shorter than the hold) does not fire', (() => { const e = createHatTipDetector({ holdMs: 300 }); return !e.update(on, hat, 0).fired && !e.update(on, hat, 100).fired && !e.update(off, hat, 166).fired; })());
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall hat checks passed');
process.exit(failed ? 1 : 0);
