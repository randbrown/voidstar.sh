// Smoke tests for the metal-horns 🤘 gesture math (src/lib/qualia/horns.js):
//   node scripts/check-qualia-horns.mjs
//
// Only horns.js is imported — it's the pure half (classifier + debounce);
// the worker/reaction wiring is exercised in the browser. Synthetic hands
// are built in MediaPipe HandLandmarker geometry: 21 normalized landmarks,
// wrist 0, fingers MCP→PIP→DIP→TIP.

import { isHornsHand, createHornsDetector, hornsAnchor, findHornsHand, hornsThresholds } from '../src/lib/qualia/horns.js';

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(title) { console.log(`\n${title}`); }

// Build a synthetic hand: wrist at (0.5, 0.9), middle MCP 0.25 up (the hand
// size the classifier normalizes by), each finger's PIP 0.35 from the wrist,
// tips at 0.50 (extended) or 0.28 (curled — folded back toward the palm).
// The classifier only measures wrist-relative distances, so putting every
// joint on one vertical line is geometrically honest.
function mkHand({ index = 'curl', middle = 'curl', ring = 'curl', pinky = 'curl' } = {}) {
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.9, z: 0 }));
  const up = (d) => ({ x: 0.5, y: 0.9 - d, z: 0 });
  lm[9] = up(0.25);                       // middle MCP — hand size anchor
  const finger = (pip, tip, state) => {
    lm[pip] = up(0.35);
    lm[tip] = up(state === 'ext' ? 0.50 : 0.28);
  };
  finger(6, 8, index);
  finger(10, 12, middle);
  finger(14, 16, ring);
  finger(18, 20, pinky);
  return lm;
}

section('isHornsHand — geometric classification');
check('horns 🤘 (index + pinky out, middle + ring curled)',
  isHornsHand(mkHand({ index: 'ext', pinky: 'ext' })));
check('fist is not horns', !isHornsHand(mkHand()));
check('open palm is not horns',
  !isHornsHand(mkHand({ index: 'ext', middle: 'ext', ring: 'ext', pinky: 'ext' })));
check('victory ✌ is not horns',
  !isHornsHand(mkHand({ index: 'ext', middle: 'ext' })));
check('pointing ☝ is not horns', !isHornsHand(mkHand({ index: 'ext' })));
check('pinky alone is not horns', !isHornsHand(mkHand({ pinky: 'ext' })));
check('junk shapes are not horns',
  !isHornsHand(null) && !isHornsHand([]) && !isHornsHand(mkHand().slice(0, 10)));
check('degenerate hand (all points coincident) is not horns', (() => {
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  return !isHornsHand(lm);
})());

section('createHornsDetector — hold, debounce, re-arm');
{
  const horns = [mkHand({ index: 'ext', pinky: 'ext' })];
  const none = [];
  // ~7.5 fps hand cadence (worker runs hands every 2nd pose tick at 15 fps).
  const d = createHornsDetector({ holdMs: 250, rearmMs: 600, refractoryMs: 1000, missGraceMs: 300 });
  check('no fire on first sighting', d.update(horns, 0).fired === false);
  check('no fire before holdMs', d.update(horns, 133).fired === false);
  const held = d.update(horns, 266);
  check('fires once the hold lands', held.fired === true && held.count === 1);
  check('active while held', d.active() === true);
  check('no refire while still held',
    d.update(horns, 400).fired === false && d.update(horns, 533).fired === false);
  check('release clears active', (d.update(none, 933), d.active() === false));
  const back = createHornsDetector({ holdMs: 250, rearmMs: 600, refractoryMs: 1000, missGraceMs: 300 });
  check('single-frame flicker never fires',
    back.update(horns, 0).fired === false && back.update(none, 400).fired === false
    && back.count() === 0);
  // Miss grace: one dropped detection inside the window doesn't reset the hold.
  const g = createHornsDetector({ holdMs: 250, rearmMs: 600, refractoryMs: 1000, missGraceMs: 300 });
  g.update(horns, 0); g.update(none, 133); // dropped frame
  check('a dropped frame inside missGraceMs keeps the hold',
    g.update(horns, 266).fired === true);
  // Full cycle: fire → release past rearmMs → fresh hold → second fire.
  const c = createHornsDetector({ holdMs: 250, rearmMs: 600, refractoryMs: 1000, missGraceMs: 300 });
  c.update(horns, 0); c.update(horns, 133); c.update(horns, 266);
  check('first fire lands', c.count() === 1);
  c.update(none, 400); c.update(none, 1100); // released ≥ rearmMs
  c.update(horns, 1200); c.update(horns, 1333);
  const again = c.update(horns, 1466);
  check('re-arms after release and fires again', again.fired === true && again.count === 2);
}

section('hornsAnchor / findHornsHand — where the logo pops out');
{
  const h = mkHand({ index: 'ext', pinky: 'ext' });
  const a = hornsAnchor(h);
  check('origin = midpoint of index + pinky tips', a && Math.abs(a.x - 0.5) < 1e-9 && Math.abs(a.y - 0.4) < 1e-9, JSON.stringify(a));
  check('wrist rides along for the heading (fingertips above it)', a && a.wx === 0.5 && a.wy === 0.9 && a.y < a.wy);
  check('malformed hand → null', hornsAnchor(null) === null && hornsAnchor([]) === null && hornsAnchor(h.slice(0, 10)) === null);
  const fist = mkHand();
  check('findHornsHand picks the horns hand', findHornsHand([fist, h]) === h);
  check('findHornsHand: none / junk → null', findHornsHand([fist]) === null && findHornsHand(null) === null);
}

section('sensitivity — strict vs loose gates (anti-phantom)');
{
  const strict = hornsThresholds(0), loose = hornsThresholds(1), mid = hornsThresholds(0.5);
  check('strict bars are higher than loose', strict.index > loose.index && strict.pinky > loose.pinky && strict.curl < loose.curl && strict.minScore > loose.minScore);
  check('out-of-range / junk sensitivity clamps', hornsThresholds(-3).index === strict.index && hornsThresholds(9).index === loose.index && hornsThresholds('x').index === mid.index);
  const clean = mkHand({ index: 'ext', pinky: 'ext' });
  check('a clean horn passes even the strictest gate', isHornsHand(clean, strict));
  // A sloppy horn: index/pinky only just past the PIP, middle not fully tucked.
  const sloppy = mkHand({ index: 'ext', pinky: 'ext' });
  sloppy[8]  = { x: 0.5, y: 0.9 - 0.43, z: 0 };   // index reach 0.32
  sloppy[20] = { x: 0.5, y: 0.9 - 0.40, z: 0 };   // pinky reach 0.20
  sloppy[12] = { x: 0.5, y: 0.9 - 0.365, z: 0 };  // middle reach 0.06
  check('sloppy horn passes loose', isHornsHand(sloppy, loose));
  check('sloppy horn fails strict', !isHornsHand(sloppy, strict));
  const lowConf = [[{ score: 0.35 }]], hiConf = [[{ score: 0.95 }]];
  check('low-confidence hand is skipped at mid sensitivity', findHornsHand([clean], mid, lowConf) === null);
  check('confident hand passes at mid sensitivity', findHornsHand([clean], mid, hiConf) === clean);
  check('no handedness = ungated (back-compat)', findHornsHand([clean], mid) === clean);
  const d = createHornsDetector({ sensitivity: 0.5, holdMs: 250, rearmMs: 600, refractoryMs: 1000, missGraceMs: 300 });
  d.update([clean], 0, lowConf); d.update([clean], 133, lowConf);
  check('detector never fires on low-confidence phantoms', d.update([clean], 300, lowConf).fired === false && d.count() === 0);
  d.update([clean], 400, hiConf); d.update([clean], 533, hiConf);
  check('…but fires on a confident held horn', d.update([clean], 700, hiConf).fired === true);
}

section('configure / reset — live retune + pause');
{
  const horns = [mkHand({ index: 'ext', pinky: 'ext' })];
  const d = createHornsDetector({ holdMs: 250, rearmMs: 600, refractoryMs: 1000, missGraceMs: 300 });
  d.configure({ holdMs: 1000 });
  d.update(horns, 0); d.update(horns, 500);
  check('longer holdMs delays the fire', d.update(horns, 800).fired === false);
  check('…until the new hold lands', d.update(horns, 1000).fired === true);
  const p = createHornsDetector({ holdMs: 250, rearmMs: 600, refractoryMs: 1000, missGraceMs: 300 });
  p.update(horns, 0); p.update(horns, 200);
  p.reset();   // paused mid-hold
  check('reset drops the hold in progress', p.active() === false && p.update(horns, 300).fired === false);
  check('a fresh full hold is needed after reset', p.update(horns, 450).fired === false && p.update(horns, 560).fired === true);
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
