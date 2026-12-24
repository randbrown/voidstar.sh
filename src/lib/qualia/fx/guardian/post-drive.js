// Guardian — what the post chain is driven by: the kaleidoscope opening round
// the figure and closing again, the rings a kick sends out, the lens that
// breathes. This is the part of the chain that remembers and eases; the
// shaders (./post.js) only draw what they are handed. Pure (no GL, no DOM) and
// allocation-free per step, so it can be checked in node.

import { clamp, smooth } from './util.js';

const TAU = Math.PI * 2;

/** The mirror counts a kaleidoscope can be asked for. */
export const MIRRORS = [2, 3, 4, 6, 8];

const OPEN_SEC = 3.0;          // the kaleidoscope opens over this long…
const CLOSE_SEC = 2.0;         // …and closes over this

/** Rings in flight at once: the last four kicks, and the tide. */
export const RINGS = 5;
const RING_PUSH = 0.045;       // how far a ring moves the picture where it is strongest (screen units, at trip 1)
const RING_SPEED = 1.5;        // screen units a second
const RING_WIDTH = 0.22;
const RING_LIFE = 1.4;         // seconds a ring lasts
const HANDOVER = 0.14;         // the oldest of the four bows out within this long of a new kick, so it has gone
                               // before a fifth can take its place (kicks come no closer than 0.16 s)
const TIDE_SEC = 4.6;          // with no music the picture keeps a tide of its own: one slow soft ring this often
const TIDE_SPEED = 0.5;
const TIDE_WIDTH = 0.34;
const TIDE_PUSH = 0.5;         // against a kick's ring

const LENS = 0.10;             // the lens at trip 1: how much it swells and pinches the figure's middle as it breathes…
const LENS_BASS = 0.12;        // …and how much the bass leans on it
const FRINGE = 0.015;          // colour fringing at trip 1: how far apart red and blue are pulled at the frame's corners (uv)…
const FRINGE_KICK = 0.5;       // …and how much further on a kick (a fraction of that)

// How hard a ring pushes, by where it is: nothing while it is still inside the
// face, everything as it crosses the figure's edge, fading on its way out. So
// a ring is born at nothing (no pop on the kick) and the face stays readable.
function ringEnv(rho, reach) {
  const fr = Math.min(reach, 1);
  return smooth(0.10 * fr, 0.75 * fr, rho) * Math.exp(-Math.max(0, rho - 0.75 * fr) / 1.1);
}

/**
 * Where the mirrors meet, for a kaleidoscope of n mirrors that is `open` (0
 * closed .. 1 open) round a figure anchored at (ax, ay). The wedge they leave
 * untouched points up from that point (half-angle PI / 2n), and they come in
 * from below: over the first half of `open` the point climbs from far under
 * the frame, where that wedge still holds every corner of the picture, to the
 * frame's bottom edge, so the two nearest seams sweep in along the edge at a
 * steady pace and meet under the figure; over the second half it rises to the
 * anchor.
 * out: [x, y, half the wedge]
 */
export function foldApex(open, n, ax, ay, aspect, out) {
  const half = Math.PI / (2 * n);
  const m = clamp(open, 0, 1);
  const below = 1.08 * (aspect + Math.abs(ax)) / Math.tan(half) + 0.03;
  out[0] = ax;
  out[1] = m < 0.5 ? -1 - below * (1 - 2 * m) : -1 + (ay + 1) * (2 * m - 1);
  out[2] = half;
  return out;
}

export function makePostDrive() {
  const o = {
    mirrors: 0,                              // 0..1 how far the kaleidoscope is open (0: closed, nothing is folded)
    mirrorN: MIRRORS[1],                     // how many mirrors it has; that only ever changes while it is closed
    rings: new Float32Array(3 * RINGS),      // each ring: radius, push (screen units), 1 / width
    lens: 0,                                 // + swells the figure's middle, - pinches it (a fraction)
    fringe: 0,                               // colour fringing: how far apart red and blue are pulled at the corners (uv)
  };
  let phase = 0;                             // the kaleidoscope, 0 closed .. 1 open, at a steady pace
  let tide = 0;                              // the tide's clock, 0..1 of TIDE_SEC
  let breathA = 0, breathB = 0;              // the lens's two breaths, as phases

  /**
   * Advance one frame.
   * inp: { mirrors (the count asked for; 0 or anything else: none), trip 0..1,
   *        kicks (seconds since each of the last four), on 0..1 (music is playing),
   *        bass 0..1, kick 0..1 (the last kick's envelope), reach (the figure's radius on screen) }
   */
  function step(dt, inp) {
    // ── the kaleidoscope ──
    // The count can only change while it is closed: asked for another while
    // open, it closes, changes, and opens again.
    const want = MIRRORS.includes(inp.mirrors) ? inp.mirrors : 0;
    if (phase === 0 && want) o.mirrorN = want;
    phase = clamp(phase + (want === o.mirrorN ? dt / OPEN_SEC : -dt / CLOSE_SEC), 0, 1);
    o.mirrors = phase * phase * (3 - 2 * phase);

    // ── rings ──
    // A band of displacement leaves the anchor on each kick: a function of the
    // kicks' ages alone, so nothing here remembers a ring.
    // (below a whisper trip is none: a slider that eases toward 0 never quite
    // arrives, and none has to mean that nothing is left to draw)
    const trip = inp.trip > 0.004 ? Math.min(inp.trip, 1) : 0;
    const on = clamp(inp.on, 0, 1);
    const r = o.rings;
    for (let i = 0; i < 4; i++) {
      const age = inp.kicks[i];
      const rho = RING_SPEED * age - RING_WIDTH;
      let push = age < RING_LIFE ? RING_PUSH * trip * on * ringEnv(rho, inp.reach) * (1 - smooth(0.9, RING_LIFE, age)) : 0;
      if (i === 3) push *= 1 - smooth(0, HANDOVER, inp.kicks[0]);
      r[i * 3] = rho; r[i * 3 + 1] = push; r[i * 3 + 2] = 1 / RING_WIDTH;
    }
    tide = (tide + dt / TIDE_SEC) % 1;
    {
      const rho = TIDE_SPEED * tide * TIDE_SEC - TIDE_WIDTH;
      const idle = 1 - on;
      const push = RING_PUSH * TIDE_PUSH * trip * idle * idle * ringEnv(rho, inp.reach) * (1 - smooth(0.7, 1, tide));
      r[12] = rho; r[13] = push; r[14] = 1 / TIDE_WIDTH;
    }

    // ── the lens, the fringing ──
    breathA = (breathA + dt / 7.3) % 1;
    breathB = (breathB + dt / 11.9) % 1;
    const breath = 0.6 * Math.sin(TAU * breathA) + 0.4 * Math.sin(TAU * breathB + 1.3);
    o.lens = trip * (LENS * breath + LENS_BASS * (clamp(inp.bass, 0, 1) - 0.3));
    o.fringe = FRINGE * trip * (1 + FRINGE_KICK * clamp(inp.kick, 0, 1));
    return o;
  }

  return { o, step };
}
