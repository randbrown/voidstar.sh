// Smoke tests for the entangle phone inputs' pure math:
//   node scripts/check-qualia-entangle-inputs.mjs
//
// face + hands (pose-features.js faceHandFeatures / palmCenter / reachBones)
// and tilt + shake (entangle-motion.js motionFeatures). Both must fill the
// same 8-float vector the host reduces, with neutral (0) values when a signal
// is missing so a phone without a hand in view doesn't drag crowd.* around.

import { faceHandFeatures, palmCenter, reachBones, packFeatures, packSkeleton, unpackSkeleton, FEATURE_ORDER } from '../src/lib/qualia/pose-features.js';
import { motionFeatures } from '../src/lib/qualia/entangle-motion.js';
import { createEnergyMeter, unpackFeatures, orientSkeleton } from '../src/lib/qualia/pose-features.js';
import { packFigure, unpackFigure, figureBounds } from '../src/lib/qualia/entangle-figure.js';

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) console.log(`  ok   ${name}`);
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(t) { console.log(`\n${t}`); }
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

// A centred, level face: eyes at y .40, nose .45, mouth .52 (nose ≈ 0.42 of
// the eye→mouth span), 0.30 wide.
const face = (o = {}) => ({
  x: 0.35, y: 0.30, w: 0.30, h: 0.30, score: 0.9,
  kp: [[0.44, 0.40], [0.56, 0.40], [0.50, 0.45], [0.50, 0.52], [0.36, 0.42], [0.64, 0.42]],
  ...o,
});
const person = (x = 0.5, y = 0.45, vis = 0.9) => ({ head: { x, y, visibility: vis } });

section('face only');
{
  const f = faceHandFeatures({ person: person(), face: face(), hands: [] });
  check('8 features, wire order', packFeatures(f).length === FEATURE_ORDER.length);
  check('centred head → headX 0', near(f.headX, 0));
  check('no hand → spread neutral', f.wristSpread === 0);
  check('no hand → rise neutral', f.wristMidY === 0);
  check('level eyes → roll 0', near(f.shoulderRoll, 0));
  check('face width 0.30 → span 0', near(f.shoulderSpan, 0));
  check('confidence passes the host 0.15 gate', f.confidence >= 0.15, String(f.confidence));
  const tilted = faceHandFeatures({ person: person(), face: face({ kp: [[0.44, 0.36], [0.56, 0.44], [0.5, 0.45], [0.5, 0.52]] }) });
  check('tilted eye line → nonzero roll', Math.abs(tilted.shoulderRoll) > 0.5, String(tilted.shoulderRoll));
  const close = faceHandFeatures({ person: person(), face: face({ w: 0.5 }) });
  check('leaning in → span > 0', close.shoulderSpan > 0.9);
}

section('hands');
{
  const up = faceHandFeatures({ person: person(), face: face(), hands: [{ x: 0.2, y: 0.1 }] });
  check('one raised hand → rise (wristMidY < 0)', up.wristMidY < -0.9, String(up.wristMidY));
  const low = faceHandFeatures({ person: person(), face: face(), hands: [{ x: 0.5, y: 0.9 }] });
  check('low hand → no rise', low.wristMidY > 0);
  const near1 = faceHandFeatures({ person: person(), face: face(), hands: [{ x: 0.55, y: 0.5 }] });
  const far1  = faceHandFeatures({ person: person(), face: face(), hands: [{ x: 0.95, y: 0.2 }] });
  check('reaching out widens spread', far1.wristSpread > near1.wristSpread);
  const two = faceHandFeatures({ person: person(), face: face(), hands: [{ x: 0.05, y: 0.4 }, { x: 0.95, y: 0.4 }] });
  check('two hands wide → full spread', two.wristSpread > 0.9);
  const handOnly = faceHandFeatures({ person: null, face: null, hands: [{ x: 0.3, y: 0.3 }] });
  check('hand without face still counts', handOnly.confidence >= 0.5 && handOnly.headX === 0);
  const none = faceHandFeatures({});
  check('nothing → confidence 0', none.confidence === 0);
}

section('palm centre + skeleton');
{
  const lms = Array.from({ length: 21 }, () => ({ x: 0, y: 0 }));
  lms[0] = { x: 0.4, y: 0.8 }; lms[5] = { x: 0.3, y: 0.6 }; lms[9] = { x: 0.4, y: 0.55 }; lms[17] = { x: 0.5, y: 0.65 };
  const c = palmCenter(lms);
  check('palm centre = mean of wrist + MCPs', near(c.x, 0.4) && near(c.y, 0.65));
  check('short array → null', palmCenter([{ x: 0, y: 0 }]) === null);
  const skel = unpackSkeleton(packSkeleton({ head: { x: 0.5, y: 0.4, visibility: 0.9 }, wrists: { l: { x: 0.8, y: 0.3, visibility: 1 }, r: null } }));
  check('head + one palm packed, rest dropped', skel[0] && skel[5] && !skel[1] && !skel[6] && !skel[7]);
  const rb = reachBones(skel);
  check('reach strand head → palm', rb.length === 1 && rb[0][0] === 0 && rb[0][1] === 5);
  const full = unpackSkeleton(packSkeleton({
    head: { x: .5, y: .3, visibility: 1 }, shoulders: { l: { x: .6, y: .5, visibility: 1 }, r: { x: .4, y: .5, visibility: 1 } },
    wrists: { l: { x: .7, y: .7, visibility: 1 }, r: { x: .3, y: .7, visibility: 1 } },
  }));
  check('a body with shoulders gets no reach strands', reachBones(full).length === 0);
}

section('tilt + shake');
{
  const rest = motionFeatures({ tiltX: 0, tiltY: 0, shake: 0, live: true });
  check('still phone → neutral x/y/spread/rise', rest.headX === 0 && rest.headY === 0 && rest.wristSpread === 0 && rest.wristMidY === 0);
  check('live phone passes the gate', rest.confidence >= 0.15);
  const right = motionFeatures({ tiltX: 80, tiltY: -80, shake: 0, live: true });
  check('tilt saturates at ±1', right.headX === 1 && right.headY === -1);
  const shook = motionFeatures({ tiltX: 0, tiltY: 0, shake: 1, live: true });
  check('shake → spread + rise', shook.wristSpread === 1 && shook.wristMidY === -1);
  const dead = motionFeatures({ tiltX: 30, tiltY: 0, shake: 1, live: false });
  check('no sensor events → all zero', FEATURE_ORDER.every(k => dead[k] === 0));
}

section('energy (9th float)');
{
  const legacy = unpackFeatures([0, 0, 0, 0, 0, 0, 0, 0.5]);
  check('8-float payload → energy null (host falls back)', legacy.energy === null);
  const withE = unpackFeatures(packFeatures({ headX: 0.2, confidence: 0.8, energy: 0.7 }));
  check('energy round-trips', near(withE.energy, 0.7) && withE.length === undefined);
  check('hostile energy clamped', unpackFeatures([0, 0, 0, 0, 0, 0, 0, 0, 99]).energy === 1);
  check('hostile NaN dropped', unpackFeatures([NaN, 0, 0, 0, 0, 0, 0, 0, 'x']).headX === 0);
  const m = createEnergyMeter();
  let t = 0, e = 0;
  for (let i = 0; i < 20; i++) { t += 66; e = m.update([{ x: 0.5, y: 0.5 }, { x: 0.3, y: 0.5 }], t); }
  check('still points → ~0 energy', e < 0.01, String(e));
  for (let i = 0; i < 10; i++) { t += 66; e = m.update([{ x: 0.5, y: 0.5 }, { x: 0.3 + (i % 2) * 0.15, y: 0.5 }], t); }
  check('a waving hand → high energy', e > 0.7, String(e));
  for (let i = 0; i < 30; i++) { t += 66; e = m.update([{ x: 0.5, y: 0.5 }, { x: 0.3, y: 0.5 }], t); }
  check('energy releases when still', e < 0.1, String(e));
}

section('figure (face ring + finger skeletons)');
{
  const handL = Array.from({ length: 21 }, (_, i) => ({ x: 0.7 + i * 0.005, y: 0.6 - i * 0.01 }));
  const arr = packFigure({ head: { x: 0.5, y: 0.45, visibility: 0.9 }, wrists: { l: { x: 0.72, y: 0.55, visibility: 1 } } },
    { face: face(), hands: [handL, null] });
  check('packed length 114', arr.length === 114, String(arr.length));
  const fig = unpackFigure(arr);
  check('face keypoints survive', fig.face && fig.face.length === 6 && near(fig.face[2].x, 0.5));
  check('left hand survives, right absent', fig.hands[0]?.length === 21 && fig.hands[1] === null);
  const bb = figureBounds(fig);
  check('bounds cover the head ring', bb.minY < 0.30 && bb.maxX >= 0.8);
  const plain = unpackFigure(packFigure({ head: { x: 0.5, y: 0.4, visibility: 1 } }));
  check('plain skeleton still valid', plain.joints[0] && plain.face === null);
  check('hostile short/garbage array tolerated', unpackFigure(['a', {}, 5]).face === null);
  const o = unpackFigure(orientSkeleton(arr, { flipH: true }));
  check('orientation mirrors the extension too', near(o.face[2].x, 0.5) && near(o.hands[0][0].x, 0.3));
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
