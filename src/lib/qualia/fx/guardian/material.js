// Guardian — the looks: what the figure is made of, and what moves it. Pure
// (no GL, no DOM) and allocation-free per step, so it can be checked in node.
//
// A look is a row of strengths, one per material term of the paint (./kit.js)
// and its light (./light.js; uM[] in the shaders, L_* by name), and two wishes
// for the post chain. The director deals one to each world beside its palette
// and eases it, so the world in a portal's window can wear another look than
// the one we are in and a change of look arrives by the dive. The drivers (uMx[], X_* in the kit)
// are one set for the whole picture: slow phases, and the music with enough
// mass that light can follow it.

import { ease, rng } from './util.js';

const TAU = Math.PI * 2;

/** The strengths, in the order the shaders read them (uM[0..10]; uM[11] is spare). */
export const STRENGTHS = ['flow', 'chase', 'iri', 'pearl', 'wave', 'spark', 'depth', 'rim', 'sss', 'emis', 'neon'];
/** How many of a look's numbers are the shaders' (the length of uM). */
export const NM = 12;
/** A look as the director carries it: uM's twelve, then what it asks of the post chain. */
export const ECHO = 12, BLOOM = 13, LOOK_SIZE = 14;
/** Where a world's chase strength sits in that row (the director winds it into the world's palette phase). */
export const CHASE = STRENGTHS.indexOf('chase');
/** Drivers (the length of uMx). */
export const NX = 8;

/**
 * The looks. Every strength is 0..1 and 0 means "as painted": with all of them
 * at 0 there is paint, relief and light, and nothing besides.
 *
 *   flow   colour runs along crowns, coils and tongues        chase  the palette steps on with every kick
 *   iri    a thin film turns the paint's hue at every edge    pearl  glossy paint turns to mother-of-pearl
 *   wave   a kick sends a ring across the figure              spark  beads flare on the highs
 *   depth  deeper contact shadows, forms shade themselves     rim    two coloured lights circle behind the figure
 *   sss    light through lips, tongue and ears                emis   lamps, burning tips, glowing hubs
 *   neon   the body dark, every pillow outlined in its paint
 *
 * …and of the post chain a look may ask two things:
 *   echo   echoes of the silhouette fanning out behind the figure (0..1): the
 *          quale takes the larger of this and the performer's own
 *   bloom  a factor on the bloom (1: leave it): neon is nothing without its
 *          glow, and nacre is so bright that much of one would wash it out
 *
 * Where a strength stops looking right: iri above about 0.5 changes what
 * colours the palette has (unless pearl carries the look), rim above 0.6
 * floods whatever is white with its own colour, depth above 0.6 is murky,
 * flow at 1 is restless.
 */
export const LOOKS = {
  // the picture as painted: what the other looks are measured against, and a look in its own right
  plain: { flow: 0, chase: 0, iri: 0, pearl: 0, wave: 0, spark: 0, depth: 0, rim: 0, sss: 0, emis: 0, neon: 0, echo: 0, bloom: 1 },
  // the canon: glossy rainbow beads with more body to them, colour running gently
  // along them, a ring from every kick, a few beads that are lamps
  candy: { flow: 0.2, chase: 0, iri: 0.15, pearl: 0, wave: 0.6, spark: 0.7, depth: 0.5, rim: 0.25, sss: 0.6, emis: 0.5, neon: 0, echo: 0, bloom: 1 },
  // the rave: the body dark, every pillow a line of light in its own paint, the
  // palette stepping on the kick, lamps and rim lights at their strongest. Made
  // for the void: against a bright sky the shader takes the lines back and what
  // is left is a livelier candy.
  neon: { flow: 0.6, chase: 1, iri: 0.3, pearl: 0, wave: 1, spark: 0.6, depth: 0.3, rim: 0.6, sss: 0, emis: 1, neon: 0.9, echo: 0.3, bloom: 1.5 },
  // molten nacre: the ornaments pastel mother-of-pearl under a drifting film of
  // overtones and a wet highlight, the skin still dark; warm light through lips
  // and tongue; the most sparkle
  pearl: { flow: 0.25, chase: 0, iri: 0.8, pearl: 0.85, wave: 0.7, spark: 1, depth: 0.6, rim: 0.45, sss: 0.5, emis: 0.6, neon: 0, echo: 0, bloom: 0.75 },
};
/** The looks a performer can ask for by name, in the order they are offered. */
export const LOOK_IDS = ['candy', 'neon', 'pearl', 'plain'];

// each look as the row the director eases toward (built once; never written again)
const ROWS = {};
for (const id in LOOKS) {
  const row = ROWS[id] = new Float32Array(LOOK_SIZE);
  STRENGTHS.forEach((name, i) => { row[i] = LOOKS[id][name]; });
  row[ECHO] = LOOKS[id].echo;
  row[BLOOM] = LOOKS[id].bloom;
}
/** A look's row: LOOK_SIZE numbers, shared and read-only. */
export const lookRow = (id) => ROWS[id] || ROWS.plain;

// The looks a journey deals come in rounds of seven: candy three times, neon and
// pearl twice each, never the same one twice running. A round opens with candy and
// closes with something else, so that rounds may follow each other in any order.
const ROUNDS = [];
(function lay(round, left) {
  if (round.length === 7) { if (round[6] !== 'candy') ROUNDS.push(round); return; }
  for (const id in left) if (left[id] && id !== round[round.length - 1]) lay([...round, id], { ...left, [id]: left[id] - 1 });
})(['candy'], { candy: 2, neon: 2, pearl: 2 });
/**
 * The look the index-th world of a journey wears when it is left to the journey:
 * always other stuff than the world before it, so whatever stands in a portal's
 * window is never made of what stands round it. The first is always candy.
 */
export function dealLook(seed, index) {
  const pos = index % 7;
  return ROUNDS[Math.floor(rng(seed * 37 + ((index - pos) / 7) * 11 + 5)() * ROUNDS.length)][pos];
}

/**
 * Move a world's row toward the look it has been dealt, by two followers in a
 * row (`mid` is the first): a change sets off from rest and lands softly, an S
 * about a second long, and never a step however the frames fall. It comes to
 * rest exactly: a strength that is to be 0 gets there.
 */
const LOOK_RATE = 6;
export function easeLook(row, mid, target, dt) {
  const x = LOOK_RATE * (dt > 0 ? dt : 0), e = Math.exp(-x);
  for (let i = 0; i < LOOK_SIZE; i++) {
    const d1 = target[i] - mid[i], d2 = target[i] - row[i];
    if (Math.abs(d1) < 1e-4 && Math.abs(d2) < 1e-4) { mid[i] = row[i] = target[i]; continue; }
    mid[i] = target[i] - d1 * e;
    row[i] = target[i] - (d2 + x * d1) * e;
  }
}

/** Whatever arrives, a number from 0 to 1 (a bad number is silence). */
const heard = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
const slew = (cur, to, dt, up, down) => cur + (to - cur) * ease(dt, to > cur ? up : down);

/** The drivers' state. `mx` is what the shaders get (uMx). */
export function makeMaterial() {
  return {
    mx: new Float32Array(NX),
    // How far the kick's step went on this frame, in steps: over one kick it adds
    // up to exactly 1. A world whose palette chases the kick moves on by this much.
    stepped: 0,
    rim: 0.9, film: 0,
    to: 0, mid: 0, at: 0,          // the kicks counted: where the count is going, and two followers behind it
    creep: 0,                      // …and the lamps' own slow creep between kicks
    bass: 0, highs: 0, beat: 0,
  };
}

// A kick's step takes about a sixth of a second (two followers of 40 ms each).
const STEP_RATE = 25;

/**
 * One frame. dt: seconds. bass, mids, highs, kick: the music as the director
 * hands it to the worlds (already smoothed); hit: a kick landed on this frame.
 * Nothing here ever steps: phases turn at a bounded rate and wrap, a kick is
 * an S-curve, and what follows the music has a slower attack than the music.
 */
export function stepMaterial(M, dt, bass, mids, highs, kick, hit) {
  dt = dt > 0 ? Math.min(dt, 2) : 0;
  mids = heard(mids);
  // the rim lights circle and the film drifts, both a little faster with the mids
  M.rim = (M.rim + dt * (0.22 + 0.30 * mids)) % TAU;
  M.film = (M.film + dt * (0.04 + 0.10 * mids)) % 1;
  // A kick is one step for whatever walks by the kicks. The count is followed
  // twice over (solved exactly, so the step is the same S at any frame rate):
  // it sets off from rest and lands softly.
  if (hit) M.to += 1;
  const x = STEP_RATE * dt, e = Math.exp(-x);
  const d1 = M.to - M.mid, d2 = M.to - M.at, was = M.at;
  M.mid = M.to - d1 * e;
  M.at = M.to - (d2 + x * d1) * e;
  if (M.to - M.at < 1e-4) M.mid = M.at = M.to;
  M.stepped = M.at - was;
  if (M.at >= 3) { M.to -= 3; M.mid -= 3; M.at -= 3; }       // (three steps are once round the lamps)
  M.creep = (M.creep + dt * 0.17) % 1;
  // the music, with mass: quick up, slow down
  M.bass = slew(M.bass, heard(bass), dt, 9, 2.6);
  M.highs = slew(M.highs, heard(highs), dt, 33, 5);
  M.beat = slew(M.beat, heard(kick), dt, 22, 6.2);
  const mx = M.mx;
  mx[0] = M.rim;                           // X_RIM: radians, wraps at TAU
  mx[1] = M.film;                          // X_FILM: turns, wraps at 1
  mx[2] = (M.at / 3 + M.creep) % 1;        // X_LAMP: lamps, wraps at 1 (a third of the way with every kick)
  mx[3] = M.bass;                          // X_BASS
  mx[4] = M.highs;                         // X_HIGH
  mx[5] = M.beat;                          // X_BEAT
  return M;
}
