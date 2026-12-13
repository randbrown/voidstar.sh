// Looper auto-level trim math (src/lib/qualia/looper-level.js).
// Run: node scripts/check-qualia-looper-level.mjs
import assert from 'node:assert/strict';
import { loopAutoTrim, LOOP_TRIM_MIN, LOOP_LIMITER_CEILING_DB } from '../src/lib/qualia/looper-level.js';

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
const db = (g) => 20 * Math.log10(g);

ok(loopAutoTrim(0) === 1 && loopAutoTrim(1) === 1, 'no trim for zero or one voice');
ok(loopAutoTrim(undefined) === 1 && loopAutoTrim(NaN) === 1, 'bad input is untrimmed');
for (let k = 2; k <= 64; k++) ok(loopAutoTrim(k) < loopAutoTrim(k - 1) || loopAutoTrim(k) === LOOP_TRIM_MIN, `trim falls with depth (${k})`);
ok(loopAutoTrim(1000) === LOOP_TRIM_MIN, 'floored however deep the stack');

// Incoherent layers sum ~√N in RMS: with the trim the stack still rises, but
// gently, and much less than untrimmed.
for (const k of [2, 4, 8]) {
  const net = db(Math.sqrt(k) * loopAutoTrim(k));
  ok(net > 0, `stack of ${k} still lifts the mix (${net.toFixed(2)} dB)`);
  ok(net < db(Math.sqrt(k)) / 2, `stack of ${k} rises < half as much as untrimmed`);
}
ok(Math.abs(db(Math.sqrt(4) * loopAutoTrim(4)) - 1.8) < 0.15, '4 layers ≈ +1.8 dB');

// limiter.js can't load under plain node (worklet ?url import); its ceiling is −1 dBFS.
ok(LOOP_LIMITER_CEILING_DB <= -3,  'loop limiter sits under the rig ceiling');

console.log(`check-qualia-looper-level: ${n} assertions ok`);
