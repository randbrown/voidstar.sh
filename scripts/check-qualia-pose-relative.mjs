// Smoke tests for the relative-pose tracker (src/lib/qualia/pose-relative.js):
//   node scripts/check-qualia-pose-relative.mjs
//
// The tracker is the pure half of the pose.rel.* / pose.motion modulation
// channels: it turns a performer's absolute landmarks into movement measured
// against their own resting pose, so someone locked in place on stage (seated
// at a steel, off to one side of the frame) still drives the visuals. These
// run it headlessly on synthetic people at a realistic cadence: 60 fps render
// with ~15 fps pose detections.

import { createPoseRelative } from '../src/lib/qualia/pose-relative.js';
import { primaryPerson, secondPerson } from '../src/lib/qualia/pose-features.js';
import { computeChannels, makeChannelSnapshot } from '../src/lib/qualia/modulation.js';
import { makeField } from '../src/lib/qualia/field.js';

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(title) { console.log(`\n${title}`); }

// A synthetic person in pose.js's shape (normalized camera coords, y down).
// cx/cy place the head; span is the shoulder width; roll tilts the shoulder
// line; hands sit below the shoulders, `spread` apart and `lift` above rest.
function mkPerson({ cx = 0.5, cy = 0.35, span = 0.25, roll = 0, spread = 0.30, lift = 0, conf = 0.9, wrists = true } = {}) {
  const sy = cy + 0.18;
  const j = (x, y) => ({ x, y, visibility: 0.95 });
  const p = {
    confidence: conf,
    head: j(cx, cy),
    shoulders: { l: j(cx - span / 2, sy - roll / 2), r: j(cx + span / 2, sy + roll / 2) },
  };
  if (wrists) p.wrists = { l: j(cx - spread / 2, sy + 0.25 - lift), r: j(cx + spread / 2, sy + 0.25 - lift) };
  return p;
}

// Drive a tracker for `seconds`: render at 60 fps, hand it a fresh detection
// (new timestamp) every 4th frame. `personAt(t)` returns the person or null.
function run(tracker, clock, seconds, personAt, onFrame) {
  const dt = 1 / 60;
  const frames = Math.round(seconds * 60);
  for (let f = 0; f < frames; f++) {
    clock.t += dt;
    if (clock.frame++ % 4 === 0) { clock.ts = Math.round(clock.t * 1000); clock.person = personAt(clock.t); }
    const v = tracker.update(clock.person, clock.person ? clock.ts : null, dt);
    if (onFrame) onFrame(v, clock.t);
  }
  return tracker.values;
}
const mkClock = () => ({ t: 0, frame: 0, ts: 0, person: null });
const REL = ['headX', 'headY', 'shoulderRoll', 'shoulderSpan', 'wristSpread', 'wristMidY'];
const maxAbs = (v) => Math.max(...REL.map((k) => Math.abs(v[k])));

section('a performer locked in place reads as neutral, wherever they sit');
for (const [label, spot] of [
  ['centre', {}],
  ['far screen-left, low', { cx: 0.14, cy: 0.62 }],
  ['close to the camera, tilted', { cx: 0.7, span: 0.42, roll: 0.06 }],
  ['far from the camera, hands wide', { cx: 0.35, span: 0.11, spread: 0.5 }],
]) {
  const tr = createPoseRelative();
  let peak = 0, peakMotion = 0;
  const v = run(tr, mkClock(), 8, () => mkPerson(spot), (x) => { peak = Math.max(peak, maxAbs(x)); peakMotion = Math.max(peakMotion, x.motion); });
  check(`${label}: every relative channel stays at 0`, peak < 1e-6, `peak ${peak}`);
  check(`${label}: motion stays at 0`, peakMotion < 1e-6, `peak ${peakMotion}`);
  check(`${label}: presence rises to 1`, v.presence > 0.99, `${v.presence}`);
}

section('a move registers, then is forgotten as it becomes the new neutral');
{
  const tr = createPoseRelative();
  const c = mkClock();
  run(tr, c, 3, () => mkPerson({ cx: 0.2 }));
  // Camera frames are mirrored: the head's x DEcreasing is screen-right (+).
  let peak = 0;
  run(tr, c, 0.6, () => mkPerson({ cx: 0.2 - 0.10 }), (v) => { peak = Math.max(peak, v.headX); });
  check('head moving screen-right → headX positive', peak > 0.35, `peak ${peak}`);
  check('…and bounded', peak <= 1);
  const held = run(tr, c, 30, () => mkPerson({ cx: 0.10 }));
  check('holding the new position eases headX back to 0', Math.abs(held.headX) < 0.02, `${held.headX}`);
  let back = 0;
  run(tr, c, 0.6, () => mkPerson({ cx: 0.2 }), (v) => { back = Math.min(back, v.headX); });
  check('returning reads as a move the other way', back < -0.35, `min ${back}`);
}

section('direction conventions match the absolute channels');
{
  const settle = (spot) => { const tr = createPoseRelative(); const c = mkClock(); run(tr, c, 3, () => mkPerson(spot)); return [tr, c]; };
  let [tr, c] = settle({});
  let v = run(tr, c, 0.5, () => mkPerson({ cy: 0.35 + 0.08 }));
  check('head moving down → headY positive', v.headY > 0.25, `${v.headY}`);
  check('…without leaking into headX', Math.abs(v.headX) < 0.02, `${v.headX}`);

  [tr, c] = settle({});
  v = run(tr, c, 0.5, () => mkPerson({ roll: 0.07 }));
  check('right shoulder dropping → shoulderRoll positive', v.shoulderRoll > 0.3, `${v.shoulderRoll}`);

  [tr, c] = settle({});
  v = run(tr, c, 0.5, () => mkPerson({ span: 0.25 * 1.2, spread: 0.30 * 1.2 }));
  check('leaning toward the camera → shoulderSpan positive', v.shoulderSpan > 0.4, `${v.shoulderSpan}`);

  [tr, c] = settle({});
  v = run(tr, c, 0.5, () => mkPerson({ spread: 0.55 }));
  check('hands moving apart → wristSpread positive', v.wristSpread > 0.4, `${v.wristSpread}`);

  [tr, c] = settle({});
  v = run(tr, c, 0.5, () => mkPerson({ lift: 0.15 }));
  check('hands rising → wristMidY negative', v.wristMidY < -0.3, `${v.wristMidY}`);
}

section('scale invariance — the same gesture reads the same near and far');
{
  const gesture = (span) => {
    const tr = createPoseRelative(); const c = mkClock();
    run(tr, c, 3, () => mkPerson({ span, spread: span * 1.2 }));
    return run(tr, c, 0.5, () => mkPerson({ span, spread: span * 1.2, cx: 0.5 - span * 0.3 })).headX;
  };
  const near = gesture(0.40), far = gesture(0.10);
  check('a third-of-a-shoulder sway is the same size at 0.40 and 0.10 span',
    Math.abs(near - far) < 0.03 && near > 0.2, `near ${near} far ${far}`);
}

section('motion — an energy envelope, 0 when still');
{
  const tr = createPoseRelative();
  const c = mkClock();
  run(tr, c, 2, () => mkPerson({}));
  let peak = 0;
  // sway ±0.08 at 1.2 Hz with the hands following
  run(tr, c, 3, (t) => { const s = 0.08 * Math.sin(t * 2 * Math.PI * 1.2); return mkPerson({ cx: 0.5 + s, lift: s * 0.6 }); },
    (v) => { peak = Math.max(peak, v.motion); });
  check('swaying raises motion', peak > 0.4, `peak ${peak}`);
  check('motion stays within [0, 1]', peak <= 1);
  const still = run(tr, c, 4, () => mkPerson({}));
  check('going still releases motion to 0', still.motion < 0.01, `${still.motion}`);

  // sub-pixel jitter (what a detector does on a still body) must not read as motion
  const tj = createPoseRelative(); const cj = mkClock();
  let jit = 0, n = 0;
  run(tj, cj, 6, () => mkPerson({ cx: 0.5 + (((n++ * 7919) % 13) - 6) * 0.0003 }), (v) => { jit = Math.max(jit, v.motion); });
  check('detector jitter on a still body stays under the deadzone', jit < 0.02, `peak ${jit}`);

  // a held detection (no new timestamp) must not be mistaken for a stop-start
  const th = createPoseRelative();
  const p = mkPerson({});
  let held = 0;
  for (let i = 0; i < 240; i++) held = Math.max(held, th.update(p, 1000, 1 / 60).motion);
  check('re-reading one detection for 4 s is not motion', held < 1e-6, `${held}`);
}

section('dropouts and re-entry never snap');
{
  const tr = createPoseRelative();
  const c = mkClock();
  run(tr, c, 3, () => mkPerson({ cx: 0.3 }));
  run(tr, c, 0.4, () => mkPerson({ cx: 0.2 }));
  const before = tr.values.headX;
  check('(setup) mid-gesture when tracking drops', before > 0.3, `${before}`);
  let worst = 0, prev = before;
  run(tr, c, 3.5, () => null, (v) => { worst = Math.max(worst, Math.abs(v.headX - prev)); prev = v.headX; });
  check('losing the performer eases headX down (no per-frame jump)', worst < 0.03, `max step ${worst}`);
  check('…all the way to 0', Math.abs(tr.values.headX) < 0.01 && tr.values.presence < 0.01,
    `headX ${tr.values.headX} presence ${tr.values.presence}`);

  // someone walks back in on the other side of the frame, a different size:
  // nothing may rise above the residue the release had already decayed to
  const residue = maxAbs(tr.values);
  let peak = 0;
  run(tr, c, 4, () => mkPerson({ cx: 0.82, cy: 0.5, span: 0.16, spread: 0.2 }), (v) => { peak = Math.max(peak, maxAbs(v)); });
  check('re-entry somewhere else starts from neutral', peak <= residue + 1e-9 && peak < 0.01, `peak ${peak} residue ${residue}`);
  check('…and settles to exactly neutral', maxAbs(tr.values) < 1e-6, `${maxAbs(tr.values)}`);

  // a brief blip (shorter than the re-seed gap) keeps the resting pose
  const tb = createPoseRelative(); const cb = mkClock();
  run(tb, cb, 3, () => mkPerson({ cx: 0.5 }));
  run(tb, cb, 0.5, () => null);
  let blip = 0;
  run(tb, cb, 1, () => mkPerson({ cx: 0.5 }), (v) => { blip = Math.max(blip, maxAbs(v)); });
  check('a half-second dropout resumes at neutral', blip < 0.01, `peak ${blip}`);

  const low = createPoseRelative();
  const vlow = run(low, mkClock(), 2, () => mkPerson({ conf: 0.1 }));
  check('a low-confidence ghost is not a performer', vlow.presence < 0.01 && maxAbs(vlow) === 0);
}

section('partial bodies');
{
  // head + shoulders only (hands out of frame): head channels work, hand channels rest at 0
  const tr = createPoseRelative(); const c = mkClock();
  run(tr, c, 3, () => mkPerson({ wrists: false }));
  const v = run(tr, c, 0.5, () => mkPerson({ wrists: false, cx: 0.42 }));
  check('no hands in frame: head still drives', v.headX > 0.25, `${v.headX}`);
  check('no hands in frame: hand channels are 0', v.wristSpread === 0 && v.wristMidY === 0);
  // hands arrive mid-set, already raised — that is their resting pose, not a gesture
  let peak = 0;
  run(tr, c, 2, () => mkPerson({ cx: 0.42, lift: 0.2, spread: 0.6 }), (x) => { peak = Math.max(peak, Math.abs(x.wristSpread), Math.abs(x.wristMidY)); });
  check('hands entering the frame start from neutral', peak < 1e-6, `peak ${peak}`);

  // a head-only person (face-anchored fallback): no shoulders at all
  const th = createPoseRelative(); const ch = mkClock();
  const headOnly = (cx) => ({ confidence: 0.8, head: { x: cx, y: 0.4, visibility: 0.9 } });
  run(th, ch, 3, () => headOnly(0.5));
  const vh = run(th, ch, 0.5, () => headOnly(0.44));
  check('head-only tracking still reads head movement', vh.headX > 0.15 && vh.shoulderRoll === 0, `${vh.headX}`);

  const tn = createPoseRelative();
  let bad = false;
  for (const junk of [null, undefined, {}, { confidence: 1 }, { confidence: 1, head: null, shoulders: {}, wrists: { l: null } }]) {
    const v2 = tn.update(junk, 5, 1 / 60);
    for (const k in v2) if (!Number.isFinite(v2[k])) bad = true;
  }
  for (const dt of [0, -1, NaN, 5]) { const v2 = tn.update(mkPerson({}), 9, dt); for (const k in v2) if (!Number.isFinite(v2[k])) bad = true; }
  check('junk people and junk dt never produce NaN', !bad);
}

section('duo sets — the main channels follow camera 1\'s performer, never camera 2\'s');
{
  // pose.frame.people is camera 1's people then camera 2's (tagged cam = 1).
  const A = mkPerson({ cx: 0.25 });
  const B = { ...mkPerson({ cx: 0.75 }), cam: 1 };
  const B2 = { ...mkPerson({ cx: 0.9 }), cam: 1 };
  check('solo: the primary person is people[0]', primaryPerson([A]) === A && secondPerson([A]) === null);
  check('solo, two people on one camera: still people[0]', primaryPerson([A, mkPerson({ cx: 0.6 })]) === A);
  check('duo: camera 1\'s is primary, camera 2\'s is second', primaryPerson([A, B]) === A && secondPerson([A, B]) === B);
  check('duo, camera 1 empty: no primary (camera 2\'s is not promoted)', primaryPerson([B, B2]) === null && secondPerson([B, B2]) === B);
  check('nobody / no list', primaryPerson([]) === null && primaryPerson(null) === null && secondPerson(undefined) === null);

  // The real wiring: computeChannels on a duo field. A sits still on camera 1,
  // B sways on camera 2 the whole time; A walks off at 6 s and back in
  // (somewhere else) at 12 s. 60 fps render, ~15 fps detections.
  const field = makeField();
  const ch = makeChannelSnapshot();
  const REL_IDS = ['pose.rel.head.x', 'pose.rel.head.y', 'pose.rel.shoulderRoll', 'pose.rel.shoulderSpan', 'pose.rel.wristSpread', 'pose.rel.wristMidY', 'pose.motion'];
  const relPeak = () => Math.max(...REL_IDS.map((id) => Math.abs(ch[id])));
  field.dt = 1 / 60;
  let gonePeak = 0, goneAbs = 0, backPeak = 0, bSeen = 0, bMotionLeak = 0;
  for (let f = 0; f < 18 * 60; f++) {
    const t = f / 60;
    if (f % 4 === 0) {
      const a = t < 6 ? mkPerson({ cx: 0.25 }) : t < 12 ? null : mkPerson({ cx: 0.4, cy: 0.5, span: 0.18, spread: 0.22 });
      const b = { ...mkPerson({ cx: 0.75 + 0.06 * Math.sin(t * 2 * Math.PI) }), cam: 1 };
      field.pose.people = a ? [a, b] : [b];
      field.pose.timestamp = Math.round(t * 1000) + 1;
    }
    field.time = t;
    computeChannels(field, ch);
    if (t < 6) bMotionLeak = Math.max(bMotionLeak, relPeak());
    if (t >= 6 && t < 12) {
      gonePeak = Math.max(gonePeak, relPeak());
      goneAbs = Math.max(goneAbs, Math.abs(ch['pose.head.x']), ch['pose.confidence']);
      bSeen = Math.max(bSeen, Math.abs(ch['pose.b.head.x']));
    }
    if (t >= 12) backPeak = Math.max(backPeak, relPeak());
  }
  check('(setup) camera 2\'s performer is moving and drives pose.b.*', bSeen > 0.3, `${bSeen}`);
  check('both in frame: B\'s movement does not reach the main relative channels', bMotionLeak < 1e-6, `peak ${bMotionLeak}`);
  check('A leaves: pose.rel.* / pose.motion stay at rest (B does not take them over)', gonePeak < 1e-6, `peak ${gonePeak}`);
  check('A leaves: the absolute pose.* channels rest at 0 too', goneAbs === 0, `${goneAbs}`);
  check('A walks back in somewhere else: starts from neutral', backPeak < 1e-6, `peak ${backPeak}`);
}

section('reset');
{
  const tr = createPoseRelative(); const c = mkClock();
  run(tr, c, 3, () => mkPerson({}));
  run(tr, c, 0.4, () => mkPerson({ cx: 0.4, lift: 0.1 }));
  tr.reset();
  check('reset() zeroes every output', maxAbs(tr.values) === 0 && tr.values.motion === 0 && tr.values.presence === 0);
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall pose-relative checks passed');
process.exit(failed ? 1 : 0);
