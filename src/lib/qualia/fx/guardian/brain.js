// Guardian — its ears: turns the app's audio frame into the few musical
// signals the director choreographs with. Pure and allocation-free per step.
//
// Output object `o` (updated in place by step):
//   on        0..1  sound is present (smoothed); idle = 1 - on
//   bass/mids/highs 0..1, fast attack, slow release (idle: gentle breathing)
//   energy    0..1  overall, fast      level 0..1 overall, slow (~4 s)
//   kick      bool  true for exactly one step per kick, at any frame rate
//   kickEnv   0..1  decays after each kick     snareEnv, hatEnv likewise
//   spec      Float32Array(NSPEC) log-spaced bands, fast attack / slow release
//   kicks     Float32Array(4) seconds since each of the last four kicks

import { NSPEC } from './kit.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function makeBrain() {
  const o = {
    on: 0, idle: 1, bass: 0, mids: 0, highs: 0, energy: 0, level: 0,
    kick: false, kickEnv: 0, snareEnv: 0, hatEnv: 0,
    spec: new Float32Array(NSPEC), kicks: new Float32Array(4).fill(99),
  };
  let prevActive = false, prevPulse = 0, sinceKick = 99, idleBeat = 0;

  function step(audio, dtRaw, t) {
    const dt = dtRaw < 1 / 240 ? 1 / 240 : dtRaw > 0.1 ? 0.1 : dtRaw;
    const spectrum = audio.spectrum;
    const b = audio.bands;
    // present = a source is connected AND it is making sound
    const loud = spectrum ? clamp01((b.total + audio.rms) * 6) : 0;
    o.on += (loud - o.on) * (1 - Math.exp(-dt * (loud > o.on ? 6 : 0.8)));
    o.idle = 1 - o.on;
    const idle = o.idle;

    // bands: fast up, slow down; under them an idle breath so nothing goes dead
    const breath = 0.5 + 0.5 * Math.sin(t * 0.42);
    const tb = Math.max(b.bass * o.on, idle * (0.16 + 0.10 * breath));
    const tm = Math.max(b.mids * o.on, idle * 0.14);
    const th = Math.max(b.highs * o.on, idle * 0.10);
    o.bass += (tb - o.bass) * (1 - Math.exp(-dt * (tb > o.bass ? 30 : 6)));
    o.mids += (tm - o.mids) * (1 - Math.exp(-dt * (tm > o.mids ? 24 : 5)));
    o.highs += (th - o.highs) * (1 - Math.exp(-dt * (th > o.highs ? 30 : 8)));
    const e = clamp01(0.7 * b.total + 0.5 * audio.rms) * o.on + idle * (0.14 + 0.05 * breath);
    o.energy += (e - o.energy) * (1 - Math.exp(-dt * 5));
    o.level += (e - o.level) * (1 - Math.exp(-dt * 0.25));

    // kick: the rising edge of beat.active, or the pulse jumping back up (a
    // render slower than the audio tick can miss the flag but not the pulse)
    const pulse = audio.beat.pulse;
    const hit = (audio.beat.active && !prevActive) || pulse > prevPulse + 0.35;
    prevActive = audio.beat.active;
    prevPulse = pulse;
    sinceKick += dt;
    o.kick = false;
    if (hit && sinceKick > 0.16 && o.on > 0.2) o.kick = true;
    // with nothing playing, a slow soft heartbeat keeps the kick-driven parts moving
    idleBeat += dt * idle;
    if (!o.kick && idle > 0.7 && idleBeat > 1.9) { idleBeat = 0; o.kick = true; }
    const dec = Math.exp(-dt * 5.5);
    o.kickEnv *= dec;
    for (let i = 0; i < 4; i++) o.kicks[i] += dt;
    if (o.kick) {
      sinceKick = 0;
      o.kickEnv = Math.max(o.kickEnv, 0.35 + 0.65 * o.on);
      o.kicks[3] = o.kicks[2]; o.kicks[2] = o.kicks[1]; o.kicks[1] = o.kicks[0]; o.kicks[0] = 0;
    }
    o.snareEnv = Math.max(o.snareEnv * Math.exp(-dt * 7), audio.mids.pulse * o.on);
    o.hatEnv = Math.max(o.hatEnv * Math.exp(-dt * 10), audio.highs.pulse * o.on);

    // spectrum: log bands from whatever bin count arrives; synthetic when idle
    const n = spectrum ? spectrum.length : 0;
    const up = 1 - Math.exp(-dt * 26), down = 1 - Math.exp(-dt * 5);
    for (let i = 0; i < NSPEC; i++) {
      const x = i / (NSPEC - 1);
      let v = idle * (0.30 + 0.16 * Math.sin(t * 0.31 + x * 5.0) + 0.10 * Math.sin(t * 0.83 - x * 11.0));
      if (n) {
        const top = n * 0.7;
        const lo = Math.floor(2 * Math.pow(top / 2, i / NSPEC));
        const hi = Math.max(lo + 1, Math.floor(2 * Math.pow(top / 2, (i + 1) / NSPEC)));
        let m = 0;
        for (let j = lo; j < hi && j < n; j++) if (spectrum[j] > m) m = spectrum[j];
        v = Math.max(v, (m / 255) * o.on);
      }
      v = clamp01(v);
      o.spec[i] += (v - o.spec[i]) * (v > o.spec[i] ? up : down);
    }
    return o;
  }

  return { o, step };
}
