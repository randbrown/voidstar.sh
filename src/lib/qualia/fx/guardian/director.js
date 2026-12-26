// Guardian — the director: which world we are in, how far through its life,
// where the camera is, and the dive from one world into the next. Pure (no GL,
// no DOM) and allocation-free per step, so it can be checked in node.
//
// Continuity is the whole point. Inside a world only envelopes move. Anything
// discrete — another face, another palette, another kind of world — arrives
// through the dive: the next world sits at 1/ZOOM scale in this one's portal,
// the camera falls into it exponentially, and at the bottom the nested world
// simply is the world (same pixels, new index).

import { NP, ZOOM } from './kit.js';
import { BUILD_ON } from './brain.js';
import { clamp, smooth, ease, rng, turn } from './util.js';
import { LOOKS, LOOK_SIZE, ECHO, BLOOM, CHASE, lookRow, dealLook, easeLook, makeMaterial, stepMaterial } from './material.js';

/** Eight colours each: 0 warm lead · 1 hot · 2 deep · 3 body · 4 cool · 5 fresh · 6 bright · 7 pearl. */
export const PALETTES = {
  candy:    [1.00, 0.50, 0.07,  1.00, 0.24, 0.50,  0.58, 0.27, 0.90,  0.18, 0.44, 0.98,  0.04, 0.76, 0.72,  0.50, 0.85, 0.16,  1.00, 0.82, 0.14,  1.00, 0.92, 0.76],
  ember:    [1.00, 0.44, 0.05,  0.96, 0.17, 0.12,  1.00, 0.68, 0.10,  1.00, 0.30, 0.42,  0.10, 0.60, 0.82,  0.82, 0.24, 0.05,  1.00, 0.85, 0.30,  1.00, 0.93, 0.78],
  dusk:     [1.00, 0.30, 0.62,  0.70, 0.22, 0.86,  1.00, 0.55, 0.20,  0.36, 0.26, 0.92,  0.10, 0.80, 0.86,  1.00, 0.78, 0.25,  0.95, 0.20, 0.40,  1.00, 0.90, 0.85],
  voidstar: [1.00, 0.45, 0.10,  1.00, 0.20, 0.75,  0.36, 0.22, 0.95,  0.05, 0.12, 0.42,  0.00, 0.83, 1.00,  0.40, 0.94, 1.00,  1.00, 0.82, 0.40,  1.00, 1.00, 1.00],
  mahakala: [1.00, 0.70, 0.18,  0.86, 0.14, 0.12,  0.10, 0.16, 0.50,  0.07, 0.23, 0.60,  0.12, 0.45, 0.85,  0.95, 0.45, 0.10,  1.00, 0.84, 0.40,  1.00, 0.93, 0.80],
  acid:     [0.75, 1.00, 0.10,  1.00, 0.15, 0.65,  0.55, 0.20, 1.00,  0.10, 0.95, 0.55,  0.10, 0.85, 1.00,  1.00, 0.95, 0.15,  1.00, 0.40, 0.10,  0.95, 1.00, 0.85],
};
export const PALETTE_IDS = Object.keys(PALETTES);

// t0: where the world's own clock began (see deal); mu: how far it has morphed from the face it woke with;
// mem: the world's own scratch for that; lookId, look: what it is made of, and that look's row as eased
// (lookMid: the ease's own scratch; see ./material.js); chase: how far the kicks have stepped its palette on;
// ownPal, ownLook: the colours and the look the journey dealt it, for when the performer asks for none
const makeWorld = () => ({
  type: '', desc: null, seed: 0, kind: 0, t0: 0, mu: 0, mem: {}, palId: 'candy', G: new Float32Array(NP), pal: new Float32Array(24),
  lookId: 'plain', look: new Float32Array(LOOK_SIZE), lookMid: new Float32Array(LOOK_SIZE), chase: 0,
  ownPal: 'candy', ownLook: 'candy',
});

const own = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);
/** A level, envelope or phase from the ears: whatever arrives, a number from 0 up to `hi`. */
const heard = (v, hi = 1) => (v > 0 ? (v < hi ? v : hi) : 0);
/** Seconds from now to the bar line nearest to `sec` seconds from now (never one that is much too soon). */
function toBarLine(sec, o) {
  const bar = 4 * o.period, phase = heard(o.barPhase);
  const land = (Math.round(phase + sec / bar) - phase) * bar;
  return land < 0.75 * sec ? land + bar : land;
}

export const LIFE = 39;    // seconds from waking to the dive, and…
export const FALL = 24;    // …seconds the dive takes, at pace 1, for a world that does not say
const RUSH = 0.9;          // the fastest a hurried life is run through, in lives a second
const WIND = 0.6;          // …and how much of that haste a build makes: it has bars to go, a drop has none
const STIR = 0.12;         // a build that has only begun to stir already keeps a world from leaving
export const HOLD = 60;    // the longest a build may hold a world at the brink for its drop (seconds)
const AGAIN = 1.7;         // how much faster the opening goes by once it has been seen (a look recalled, the quale come back to)
const LEAN = 0.15;         // how far into its dive a world leans over the brink as the tension peaks (a fraction of the fall)

/**
 * @param {Record<string, object>} types  world descriptors by id (must include `sigil`)
 * @param {{ seed: number, index: number, visits?: Record<string, number>, opened?: boolean }} memory  where the journey
 *        stands (kept by the caller across activations): its seed, how many worlds in, how many of each kind so far, and
 *        whether an opening has been seen to its end
 */
export function makeDirector(types, memory) {
  const journeyTypes = Object.keys(types).filter((id) => id !== 'sigil');
  const visits = memory.visits || (memory.visits = {});
  for (const id in types) if (!(visits[id] >= 0)) visits[id] = 0;
  let cur = makeWorld(), nxt = makeWorld(), nx2 = makeWorld();

  const S = {
    t: 0,                      // the animation clock (each world reads it from its own t0)
    u: 0,                      // phase of the current world's life
    dir: 1,                    // which way u runs while the journey is held
    vel: 1,                    // …eased, so a turn is never a bounce
    w: 0,                      // dive progress 0..1
    hurry: false,              // a dive has been asked for (by the performer, or by a drop)
    grip: 1,                   // the world's hold on its set-piece: let go when it is hurried, taken up again after
    letGo: 1.8,                // …and how fast it lets go, per second (set when it is hurried, by how much there is to let go of)
    pull: 0.8,                 // …and how fast it is going just now, per second: + taking up, - letting go
    piece: 1,                  // …as the worlds get it: how much of the set-piece may show
    diving: false,             // past the brink: the dive is under way and will complete
    left: Infinity,            // seconds until the next one begins, as things stand (0: under way, or about to; held: never)
    hold: 0,                   // seconds spent waiting at the brink for the next world's shader
    wait: 0,                   // …and for the music: the bar line
    held: 0,                   // …or the drop that a build is holding the world open for
    lean: 0, leaning: 0,       // …while it leans over the brink: how far, in u (and the first of the two followers that give it mass)
    diveRate: 0, aim: 0,       // how fast u runs through this dive, and how fast it should, to land where it is to
    build: 0, drop: 0,         // the music's tension and its release, for whoever wants to answer them
    kick: 0,                   // the kick's envelope with a few milliseconds of attack: a hit lands as a push, not a one-frame step
    bass: 0, mids: 0, highs: 0, // the bands, likewise given mass: what they move has weight
    swell: 0,                  // the bass again, slower: a push that rolls through a thing instead of shaking it
    mx: null,                  // the looks' drivers, as the shaders get them (uMx: see ./material.js)
    echo: 0, bloom: 1,         // what the looks ask of the post chain: echoes behind the figure, a factor on the bloom
    E: new Float32Array(NP),   // current world's events
    R: new Float32Array(NP),   // next world's events, at rest
    R2: new Float32Array(NP),
    camOut: new Float32Array(3),
    camIn: new Float32Array(3),
    win: new Float32Array(4),  // window on screen: centre xy, radius, how resolved
    ring: 0,                   // how present the window is
    drawInner: false,
    discOut: 1e-3,             // the window's radius in the current world's units
    discIn: 1e-3,              // …and the next window's, in the next world's
    switched: false,           // true on the step a dive completed
    // Where this frame's pixels were on the last frame, as p_prev = A + B * p
    // (screen units), for the world we are in and for the one in the window:
    // [Ax, Ay, B]. Lets a feedback pass keep its history glued to the picture
    // through a zoom instead of smearing rings across it.
    reOut: new Float32Array([0, 0, 1]),
    reIn: new Float32Array([0, 0, 1]),
    // Where the figure is on screen: its visual centre and its radius (screen
    // units). What is centred on the figure (a kaleidoscope's mirrors, echoes
    // of its silhouette, the rings a kick sends out) is centred here; both are
    // continuous through a dive and through the switch at its end.
    anchor: new Float32Array(2),
    reach: 1,
    cur, nxt,                  // the world we are in, and the one in its portal (plain fields, kept in step below)
  };
  const camA = new Float32Array(3), camN = new Float32Array(3), camN2 = new Float32Array(3);
  const bareE = new Float32Array(NP), bareCam = new Float32Array(3), fullCam = new Float32Array(3);
  const prevOut = new Float32Array(3), prevIn = new Float32Array(3);
  let havePrev = false;
  const ctx = { t: 0, u: 0, kind: 0, piece: 1, bass: 0, mids: 0, highs: 0, kick: 0, swell: 0, gazeX: 0, gazeY: 0, wrath: 1, build: 0, drop: 0 };
  const material = makeMaterial();
  S.mx = material.mx;

  // Which kind of world comes at `index`. The journey goes round: every kind
  // of world once a round, in an order drawn from the seed, and never the same
  // one twice running. The very first round begins with the world that keeps
  // the door (`opens`), if there is one.
  const pool = [], order = new Int8Array(32);
  function arrange(round, n) {
    const r = rng(memory.seed * 13 + round * 101 + 7);
    for (let i = 0; i < n; i++) order[i] = i;
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
    if (round > 0) return;
    for (let i = 1; i < n; i++) if (types[pool[order[i]]].opens) { const t = order[0]; order[0] = order[i]; order[i] = t; break; }
  }
  function typeFor(index, inp, prevType) {
    if (inp.mode !== 'journey' && inp.mode !== 'sigil' && own(types, inp.mode) && inp.usable(inp.mode)) return inp.mode;
    pool.length = 0;
    for (const id of journeyTypes) if (inp.usable(id)) pool.push(id);
    const n = Math.min(pool.length, order.length);
    if (n < 2) return n ? pool[0] : 'sigil';
    const pos = index % n;
    arrange((index - pos) / n, n);
    // A world whose turn it is straight after its own (a round that begins as
    // the last one ended; a world that went in another's place) lets the one
    // behind it go first, and so does each one after it: the round comes out
    // turned by one, every world still in it once.
    return pool[order[pool[order[pos]] === prevType ? (pos + 1) % n : pos]];
  }
  // Which set-piece a world plays, from how many worlds of its own type came before it on this journey.
  function kindFor(nth, kinds) {
    const n = Math.max(1, Math.min(16, kinds | 0));
    if (n === 1 || nth < 0) return 0;
    return n === 2 ? (nth + memory.seed) % 2 : turn(memory.seed * 53, nth, n);
  }
  // Which palette the index-th world wears. (The sigil takes the one furthest from the first world's turn.)
  function coloursFor(index) {
    const n = PALETTE_IDS.length;
    return PALETTE_IDS[turn(memory.seed * 97 + 40009, index < 0 ? n - 1 : index, n)];
  }
  function deal(world, index, inp, prevType, forced) {
    const type = index < 0 ? 'sigil' : forced || typeFor(index, inp, prevType);
    world.type = type;
    world.desc = types[type];
    world.seed = memory.seed * 1000 + index;
    // (the world after next comes one later in its type's turn when the next one is of the same type)
    world.kind = kindFor(index < 0 ? -1 : visits[type] + (world === nx2 && nxt.type === type ? 1 : 0), world.desc.kinds || 3);
    world.mu = 0;
    // Each world keeps time from its own beginning (plus a seeded head start), so the
    // number its shader gets stays small and exact however long the night runs.
    // (The sigil has none: its lotus unfolds, and its eye opens, as it wakes.)
    world.t0 = S.t - (index < 0 ? 0 : rng(world.seed * 17 + 3)() * 64);
    if (world.desc.morph) world.desc.morph(world.seed, world.kind, 0, world.G, world.mem);
    else world.desc.genome(world.seed, world.G, world.kind);
    world.ownPal = coloursFor(index);
    repaint(world, inp);
    world.pal.set(PALETTES[world.palId]);
    world.ownLook = index < 0 || world.desc.bare ? 'plain' : dealLook(memory.seed, index);
    relook(world, inp);
    world.look.set(lookRow(world.lookId));
    world.lookMid.set(world.look);
    world.chase = 0;
    return world;
  }
  function easePal(world, k) {
    const target = PALETTES[world.palId];
    for (let i = 0; i < 24; i++) world.pal[i] += (target[i] - world.pal[i]) * k;
  }
  // A world's colours: the palette the performer chose, or (on "drift") the one the journey dealt it.
  function repaint(world, inp) { world.palId = own(PALETTES, inp.palette) ? inp.palette : world.ownPal; }
  // What a world is made of: the look the performer chose, or (on "drift") the one the journey dealt it.
  // A world drawn without the kit has nothing to wear a look with.
  function relook(world, inp) { world.lookId = !world.desc.bare && own(LOOKS, inp.look) ? inp.look : world.ownLook; }
  // …eased toward it, and its palette stepped on by as much of each kick as its look chases
  function wear(world, dt) {
    easeLook(world.look, world.lookMid, lookRow(world.lookId), dt);
    world.chase = (world.chase + world.look[CHASE] * material.stepped) % 8;
  }
  // A ready world that may come after the one we are in: another kind of world
  // if there is one, the same again only if it has more than one face.
  function readyType(inp) {
    for (const id of journeyTypes) if (id !== cur.type && inp.ready(id)) return id;
    return cur.type !== 'sigil' && !types[cur.type].single && inp.ready(cur.type) ? cur.type : '';
  }

  let started = false, redeal = false, rewind = false, hurried = false, again = false, lastMode = '', lastPalette = '', lastLook = '';
  let lastBeat = -1, lastBar = -1, swift = 1;
  // A journey chosen afresh starts at its beginning.
  function toTheStart() {
    rewind = false;
    memory.index = 0;
    for (const id in types) visits[id] = 0;
  }
  function start(inp) {
    if (rewind) toTheStart();
    deal(cur, -1, inp, '');
    deal(nxt, memory.index, inp, '');
    deal(nx2, memory.index + 1, inp, nxt.type);
    S.u = 0; S.w = 0; S.hurry = false; S.grip = 1; S.piece = 1; S.hold = 0; S.wait = 0; S.held = 0; S.lean = S.leaning = 0; S.dir = 1; S.vel = 1; S.diving = false;
    lastMode = inp.mode; lastPalette = inp.palette; lastLook = inp.look;
    swift = memory.opened ? AGAIN : 1;
    started = true;
  }

  function fill(world, u, inp) {
    ctx.t = S.t - world.t0; ctx.u = u; ctx.kind = world.kind;
    ctx.piece = world === cur ? S.piece : 1;
    ctx.bass = S.bass; ctx.mids = S.mids; ctx.highs = S.highs; ctx.kick = S.kick; ctx.swell = S.swell;
    ctx.gazeX = inp.gazeX; ctx.gazeY = inp.gazeY;
    ctx.wrath = inp.wrath + 0.45 * S.build + 0.5 * S.drop;       // tension shows in the face; the drop is its roar
    ctx.build = S.build; ctx.drop = S.drop;
    return ctx;
  }

  /**
   * Advance one frame.
   * inp: { aspect, height (px of the render target), pace, auto, mode, palette, look,
   *        o (brain output), gazeX, gazeY, wrath, ready(type), usable(type) }
   */
  function step(dt, inp) {
    if (!started) start(inp);
    S.switched = false;
    // Nothing that arrives here may poison what is eased from it: a bad number is no time, no sound, an even pace.
    dt = dt > 0 ? Math.min(dt, 2) : 0;
    const o = inp.o;
    const pace = inp.pace > 0 ? clamp(inp.pace, 0.05, 8) : 1;
    const energy = heard(o.energy), kickEnv = heard(o.kickEnv), bass = heard(o.bass), mids = heard(o.mids), highs = heard(o.highs);
    const dS = dt * (0.357 + 0.585 * energy) * Math.sqrt(pace);
    S.t += dS;
    S.kick += (kickEnv - S.kick) * ease(dt, kickEnv > S.kick ? 34 : 70);
    S.bass += (bass - S.bass) * ease(dt, bass > S.bass ? 22 : 40);
    S.mids += (mids - S.mids) * ease(dt, mids > S.mids ? 30 : 40);
    S.highs += (highs - S.highs) * ease(dt, 45);
    S.swell += (bass - S.swell) * ease(dt, bass > S.swell ? 12 : 3.5);

    // The performer changed what kind of world they want, its colours, or what
    // it is made of: colours and looks ease; the kind of world arrives by diving into it.
    if (inp.mode !== lastMode) { lastMode = inp.mode; redeal = true; }
    if (redeal && !S.diving && S.lean < 0.2 * LEAN * (1 - cur.desc.diveAt)) {
      // (a dive under way finishes first: what is in the window stays what it is; and a camera leaning
      // over the brink straightens up first, all but: where it stands depends on the world it leans to)
      redeal = false;
      if (rewind) toTheStart();
      deal(nxt, memory.index, inp, cur.type);
      deal(nx2, memory.index + 1, inp, nxt.type);
      if (inp.mode !== 'journey' && cur.type !== nxt.type && cur.type !== 'sigil') S.hurry = true;
    }
    if (inp.palette !== lastPalette) {
      lastPalette = inp.palette;
      repaint(cur, inp); repaint(nxt, inp); repaint(nx2, inp);
    }
    const kp = ease(dt, 1.2);
    easePal(cur, kp); easePal(nxt, kp); easePal(nx2, kp);
    if (inp.look !== lastLook) {
      lastLook = inp.look;
      relook(cur, inp); relook(nxt, inp); relook(nx2, inp);
    }
    stepMaterial(material, dt, S.bass, S.mids, S.highs, S.kick, !!o.kick);
    wear(cur, dt); wear(nxt, dt); wear(nx2, dt);

    // ── the world's life ──
    const d = cur.desc;
    const diveAt = d.diveAt;
    const door = cur.type === 'sigil' ? swift : 1;
    const fall = (1 - diveAt) / (d.diveSec || FALL) * Math.pow(pace, 0.75) * door;    // how fast u runs through a dive at this pace
    // What the ears make of the music (all optional: without them the journey runs on its own clock).
    // The grid is trusted only at a tempo music can have.
    const locked = o.beatConf >= 0.5 && o.period > 0.2 && o.period < 2.5;
    const newBeat = locked && o.beatCount !== lastBeat;
    const newBar = locked && o.bar !== lastBar;
    lastBeat = o.beatCount; lastBar = o.bar;
    const build = heard(o.build);
    S.build += (build - S.build) * ease(dt, 3);
    const dropEnv = heard(o.dropEnv);
    S.drop += (dropEnv - S.drop) * ease(dt, dropEnv > S.drop ? 16 : 5);    // even a drop arrives as a push, never a step
    // A drop is answered with the plunge, wherever the world is in its life
    // (unless the performer is holding it).
    const free = locked && inp.auto && !S.diving && cur.type !== 'sigil';
    if (o.drop && free) S.hurry = true;
    // A build winds the world up for the drop it leads to: hurried too, but with
    // bars to go, so that it stands at the brink, its portal open, while the
    // tension climbs, and the drop finds it there.
    const winding = free && build > BUILD_ON;
    const called = S.hurry || winding, haste = S.hurry ? 1 : WIND;
    // A world hurried to its dive lets go of its set-piece first, as a smooth
    // step (no jolt at either end). The dive is then the one large motion, not a
    // set-piece played through in a blink before it. How long the letting go
    // takes is settled when the hurry begins, by how far the set-piece has
    // drawn the camera back (half a second when there is little to let go of,
    // longer from far out, a little less of it with a drop on its way), so that
    // the camera comes home hardly faster than it dives. A hurry called off, as
    // when a build comes to nothing, is measured in the same way: what the world
    // takes up again is the set-piece as it stands by then.
    if (called !== hurried) {
      const c = fill(cur, S.u, inp);
      c.piece = 1;
      cur.desc.frame(inp.aspect, cur.desc.events(c, bareE), fullCam);
      c.piece = 0;
      cur.desc.frame(inp.aspect, cur.desc.events(c, bareE), bareCam);
      const far = Math.abs(Math.log(fullCam[2] / bareCam[2]));
      S.letGo = 1 / Math.min(0.55 / (called ? haste : 1) + 3.6 * (far > 0 ? far : 0), winding && !S.hurry ? 3.2 : 4.2);
    }
    hurried = called;
    // (called off half-way it turns gently: the camera never bounces)
    const pull = called ? -S.letGo : Math.min(0.8, S.letGo);
    S.pull = S.grip > 0 && S.grip < 1 ? S.pull + (pull - S.pull) * ease(dt, 8) : pull;
    S.grip = clamp(S.grip + dt * S.pull, 0, 1);
    S.piece = S.grip * S.grip * (3 - 2 * S.grip);
    if (!S.diving) {
      let rate = pace * diveAt / (d.lifeSec || LIFE) * door;
      const journeying = inp.auto || S.hurry || cur.type === 'sigil';
      if (journeying && cur.type !== 'sigil') {
        rate *= 1 - 0.25 * heard(o.calm) * heard(o.on);    // a quiet passage lingers
        rate *= 1 + 2.5 * build;                           // a build moves things along from its first stirring
      }
      // asked to dive: the life's own clock comes to rest as the set-piece is let go of (within a sixth of a
      // second, or what was on its way in would go on growing after the press); once it has been let go of, the
      // rest of the life is run through in a second at most (quickly, but it is still run through, and no faster
      // than its smaller motions can be followed; and not before, or the rush would carry the world into a
      // set-piece on the way)
      if (called) rate = Math.max(rate * smooth(1 - 0.15 * S.letGo, 1, S.grip), haste * Math.min(RUSH, (diveAt - S.u) / 0.5 + 0.12) * smooth(0.04, 0, S.piece));
      S.left = journeying ? Math.max(0, diveAt - S.u) / Math.max(rate, 1e-6) : Infinity;
      if (journeying) S.dir = 1;
      // held: the life plays forward and back between waking and the brink
      else if (S.u >= diveAt - 0.12) S.dir = -1;
      else if (S.u <= 0.10) S.dir = 1;
      // the turn is eased, never a bounce (and a hold that begins near the brink walks back from it)
      S.vel += (S.dir - S.vel) * ease(dt, journeying ? 4 : Math.max(0.9, rate / 0.04));
      S.u = Math.max(0, S.u + rate * dt * S.vel);
      // (what a world stands beyond the brink as it is held is a lean like any other: it straightens up from there)
      if (!journeying && S.u > diveAt - 0.002) { S.lean += S.u - (diveAt - 0.002); S.u = diveAt - 0.002; }
      if (S.u < diveAt) { S.wait = 0; S.held = 0; }          // (away from the brink no wait is running)
      else {
        // at the brink: go only if the next world can be drawn…
        S.u = diveAt;
        if (inp.ready(nxt.type)) {
          S.hold = 0;
          // …and, when the music has a grid, on it: a dive begins on a bar line
          // (the opening and a dive asked for by hand: on a beat; a drop: at
          // once), and a build holds the world open until its drop lets go. The
          // two waits keep their own time: a build that fades without a drop
          // still leaves on a bar line.
          let go;
          if (!locked) go = true;
          else if (S.hurry || cur.type === 'sigil') go = newBeat || !!o.drop || S.wait > 1.2;
          else if (build > STIR && S.held < HOLD) { go = false; S.held += dt; S.wait = 0; }
          else go = newBar || S.wait > 4.5;
          if (go) {
            S.diving = true;
            S.wait = 0; S.held = 0;
            S.u += S.lean; S.lean = S.leaning = 0;           // (it falls from where it leant)
            // how long the fall takes: as asked, but landing on a bar line
            S.diveRate = S.aim = locked ? (1 - S.u) / toBarLine((1 - S.u) / fall, o) : fall;
          } else S.wait += dt;
        } else {
          // …or it is waited for, but not for long once another could go in its place
          let alt = readyType(inp);
          if (alt) S.hold += dt;
          if (!inp.usable(nxt.type) || S.hold > 5) {
            // it failed, or is taking too long: take a world that is ready
            // (and deal the one behind it again, so the two keep their turns)
            if (!alt && !inp.usable(nxt.type) && cur.type !== 'sigil' && inp.ready(cur.type)) alt = cur.type;    // nothing else is left
            if (alt && alt !== nxt.type) {
              deal(nxt, memory.index, inp, cur.type, alt);
              deal(nx2, memory.index + 1, inp, nxt.type);
            }
          }
        }
      }
      // held open by a build, it leans over the brink: the camera is drawn toward the portal as the tension climbs
      const kl = ease(dt, 4);
      S.leaning += ((S.held > 0 && winding && !redeal ? LEAN * (1 - diveAt) * smooth(BUILD_ON, 1, S.build) : 0) - S.leaning) * kl;
      S.lean += (S.leaning - S.lean) * kl;
    } else {
      // The music may shift under a dive (a stall; the bars falling into place on the first drop): it lands on
      // the bar line nearest to where it was going to all the same. And it follows the pace it is given until it
      // is three quarters down: with a grid, to another bar line once it would be most of a bar out.
      const left = 1 - S.u, rest = left / (1 - diveAt);
      if (!locked) { if (rest > 0.25) S.aim = fall; }
      else if (rest > 0.1) {
        let to = left / S.aim;
        if (rest > 0.25 && (Math.abs(left / fall - to) > Math.max(3 * o.period, 0.12 * to) || to < 0.75 * left / fall)) to = left / fall;
        S.aim = left / toBarLine(to, o);
      }
      S.left = 0;
      S.diveRate += (clamp(S.aim, 0.6 * S.diveRate, 1.6 * S.diveRate) - S.diveRate) * ease(dt, 3);
      S.u += dt * S.diveRate;
    }
    if (S.u >= 1) {
      // the bottom of the dive: the nested world is the world
      const spent = cur;
      if (spent.type === 'sigil') memory.opened = true;
      cur = nxt; nxt = nx2; nx2 = spent;
      S.cur = cur; S.nxt = nxt;
      memory.index += 1;
      visits[cur.type] += 1;
      deal(nx2, memory.index + 1, inp, nxt.type);
      S.u = 0; S.hurry = again; again = false; S.hold = 0; S.wait = 0; S.held = 0; S.lean = S.leaning = 0; S.dir = 1; S.diving = false;
      S.left = (cur.desc.lifeSec || LIFE) / pace;
      S.switched = true;
    }

    // ── the face keeps changing ──
    // A world that can morph drifts from genome to genome for as long as it is
    // the world we are in (held or not); the worlds ahead wait as they were dealt.
    if (cur.desc.morph) {
      cur.mu += dS * (cur.desc.morphRate || 0.1);
      cur.desc.morph(cur.seed, cur.kind, cur.mu, cur.G, cur.mem);
    }

    // ── events ──
    cur.desc.events(fill(cur, S.u + S.lean, inp), S.E);
    nxt.desc.events(fill(nxt, 0, inp), S.R);
    nx2.desc.events(fill(nx2, 0, inp), S.R2);

    // ── camera ──
    const aspect = inp.aspect;
    cur.desc.frame(aspect, S.E, camA);
    nxt.desc.frame(aspect, S.R, camN);
    nx2.desc.frame(aspect, S.R2, camN2);
    const diag = Math.sqrt(aspect * aspect + 1);
    const rin = 1.30 * diag / camN[2];                 // the window's radius, in the next world's units: its rim ends off-screen
    const w = smooth(cur.desc.diveAt, 1, S.u + S.lean);
    S.w = w;
    const ws = w * w * (3 - 2 * w);
    const Px = S.E[14], Py = S.E[15];                  // the portal, in this world
    const camS = camA[2] * Math.exp(w * Math.log(ZOOM * camN[2] / camA[2]));
    // where the portal sits on screen: from its place in this world's framing to the next world's centre
    const pTx = (camA[0] + Px * camA[2]) * (1 - ws) + camN[0] * ws;
    const pTy = (camA[1] + Py * camA[2]) * (1 - ws) + camN[1] * ws;
    S.camOut[0] = pTx - Px * camS; S.camOut[1] = pTy - Py * camS; S.camOut[2] = camS;
    S.camIn[0] = pTx; S.camIn[1] = pTy; S.camIn[2] = camS / ZOOM;
    const radius = rin * camS / ZOOM;
    const discPx = radius * inp.height * 0.5;
    S.win[0] = pTx; S.win[1] = pTy; S.win[2] = radius;
    S.win[3] = smooth(18, 70, discPx);
    S.ring = smooth(0.6, 5, discPx);
    S.drawInner = discPx > 18 && inp.ready(nxt.type);
    S.discOut = rin / ZOOM;
    S.discIn = 1.30 * diag / camN2[2] / ZOOM;

    // ── what the looks ask of the post chain ──
    // One echo and one bloom for the whole frame: those of the world we are in,
    // gliding to the next world's as the dive carries us into it.
    S.echo = cur.look[ECHO] + (nxt.look[ECHO] - cur.look[ECHO]) * ws;
    S.bloom = cur.look[BLOOM] + (nxt.look[BLOOM] - cur.look[BLOOM]) * ws;

    // ── where the figure is ──
    // At rest: the world's own anchor and reach, through its camera. Through a
    // dive the anchor glides off the figure we are leaving and onto the one in
    // the window, to ride there for the rest of the fall — so at the bottom it
    // is exactly where the next world's own anchor is as it wakes. The reach
    // does not follow the zoom: it goes from one figure's size at rest to the
    // other's, and stays the size of a figure all the way down.
    const an0 = cur.desc.anchor, an1 = nxt.desc.anchor;
    const onto = smooth(0, 0.7, w);
    const ax = camA[0] + (an0 ? an0[0] : 0) * camA[2], ay = camA[1] + (an0 ? an0[1] : 0) * camA[2];
    S.anchor[0] = ax + (S.camIn[0] + (an1 ? an1[0] : 0) * S.camIn[2] - ax) * onto;
    S.anchor[1] = ay + (S.camIn[1] + (an1 ? an1[1] : 0) * S.camIn[2] - ay) * onto;
    const r0 = (cur.desc.reach || 1) * camA[2], r1 = (nxt.desc.reach || 1) * camN[2];
    S.reach = r0 * Math.pow(r1 / r0, ws);

    // ── reprojection ──
    // At the bottom of a dive the world we are now in is the one that was in
    // the window a frame ago, so its history is the window's.
    if (!havePrev) { S.reOut[0] = S.reOut[1] = 0; S.reOut[2] = 1; S.reIn.set(S.reOut); }
    else {
      const po = S.switched ? prevIn : prevOut;
      const bo = po[2] / S.camOut[2];
      S.reOut[0] = po[0] - S.camOut[0] * bo; S.reOut[1] = po[1] - S.camOut[1] * bo; S.reOut[2] = bo;
      if (S.switched) S.reIn.set(S.reOut);           // (the new window is a point: it has no history yet)
      else {
        const bi = prevIn[2] / S.camIn[2];
        S.reIn[0] = prevIn[0] - S.camIn[0] * bi; S.reIn[1] = prevIn[1] - S.camIn[1] * bi; S.reIn[2] = bi;
      }
    }
    prevOut.set(S.camOut); prevIn.set(S.camIn); havePrev = true;
    return S;
  }

  return {
    S, step,
    /** The performer's "dive now". (Pressed when the next world already fills the frame, it is that one they mean.) */
    dive() { S.hurry = true; again = S.diving && S.w > 0.9; },
    /**
     * A new seed: the journey starts at its beginning, and the worlds ahead are
     * dealt again (never the one on screen; a dive under way lands first).
     */
    redeal() { rewind = true; redeal = started; },
  };
}
