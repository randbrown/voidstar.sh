// Checks for the Guardian quale's pure parts (src/lib/qualia/fx/guardian/):
// the director (the journey, the dive camera), its ears, every world's
// descriptor, and what drives the post chain. The promise being guarded is
// "it never cuts": whatever happens, the picture at the bottom of a dive is
// the picture the next world starts on, and nothing laid over it jumps either.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NP, NSPEC, ZOOM, PETALS, PETAL_RINGS, FLOWS, FLOW_REST, mandala } from '../src/lib/qualia/fx/guardian/kit.js';
import { WORLDS } from '../src/lib/qualia/fx/guardian/worlds.js';
import { G as DEITY, SP as DEITY_SET } from '../src/lib/qualia/fx/guardian/world-deity.js';
import { ART as MASK_ART } from '../src/lib/qualia/fx/guardian/world-mahakala.js';
import { makeDirector, PALETTES, PALETTE_IDS, LIFE, FALL, HOLD } from '../src/lib/qualia/fx/guardian/director.js';
import { LOOK_IDS } from '../src/lib/qualia/fx/guardian/material.js';
import { makeBrain } from '../src/lib/qualia/fx/guardian/brain.js';
import { makeSenses } from '../src/lib/qualia/fx/guardian/senses.js';
import { rng, num } from '../src/lib/qualia/fx/guardian/util.js';
import { makePostDrive, foldApex, MIRRORS, AUTO, RINGS } from '../src/lib/qualia/fx/guardian/post-drive.js';

const finite = (arr, what) => { for (let i = 0; i < arr.length; i++) assert.ok(Number.isFinite(arr[i]), `${what}[${i}] is finite (got ${arr[i]})`); };
const ids = Object.keys(WORLDS);
const journey = ids.filter((id) => id !== 'sigil');
// For the director's checks: the real worlds plus a stand-in, so there are
// always at least two kinds to choose between.
const REG = { ...WORLDS, twin: { ...WORLDS[journey[0]], id: 'twin' } };
const regJourney = Object.keys(REG).filter((id) => id !== 'sigil');
// How long the opening takes, and a world with the fall out of it (seconds, at pace 1), and how fast the worlds' own clock
// runs by how loud it is: what the runs below are as long as.
const DOOR = WORLDS.sigil.lifeSec + WORLDS.sigil.diveSec, LAP = LIFE + FALL;
const clockAt = (energy) => 0.357 + 0.585 * energy;

// A quiet, steady audio frame for the director's inputs: a stand-in for what the
// senses hand on, with nothing in it that they do not have.
const EARS = makeSenses().o;
const brainOut = (over = {}) => {
  for (const k in over) assert.ok(k in EARS, `the stand-in for the ears has a ${k}, and the ears have none`);
  return { ...EARS, bass: 0.3, mids: 0.3, highs: 0.2, energy: 0.4, on: 1, calm: 0, ...over };
};
const inputs = (over = {}) => ({
  aspect: 16 / 9, height: 720, pace: 1, auto: true, mode: 'journey', palette: 'drift',
  o: brainOut(), gazeX: 0, gazeY: 0, wrath: 1, ready: () => true, usable: () => true, ...over,
});

// ── palettes ──
{
  assert.ok(PALETTE_IDS.length >= 3, 'several palettes');
  for (const id of PALETTE_IDS) {
    const p = PALETTES[id];
    assert.equal(p.length, 24, `${id}: eight colours`);
    for (const v of p) assert.ok(v >= 0 && v <= 1, `${id}: components in 0..1`);
  }
}

// ── every world's descriptor ──
{
  assert.ok(WORLDS.sigil, 'the sigil exists (it is the first thing on screen)');
  assert.ok(journey.length >= 1, 'at least one world to travel through');
  const c = { t: 0, u: 0, kind: 0, piece: 1, bass: 0.3, mids: 0.3, highs: 0.2, kick: 0, swell: 0.3, gazeX: 0, gazeY: 0, wrath: 1, build: 0, drop: 0 };
  for (const id of ids) {
    const w = WORLDS[id];
    assert.equal(w.id, id, `${id}: id matches its key`);
    assert.ok(typeof w.chunk === 'string' && /vec3\s+world\s*\(\s*vec2\s+\w+\s*\)/.test(w.chunk), `${id}: chunk defines vec3 world(vec2)`);
    assert.ok(w.diveAt > 0.2 && w.diveAt < 0.98, `${id}: diveAt in range`);
    // its mandala stands round its own anchor, in its own size (both are built into the program)
    {
      const m = mandala(w), f = (v) => v.toFixed(5), an = w.anchor || [0, 0];
      if (w.ground === false) assert.equal(m, '', `${id}: a world on the bare void has no mandala in its program`);
      else {
        assert.ok(m.includes(`q - vec2(${f(an[0])}, ${f(an[1])})`), `${id}: its mandala is centred on its anchor`);
        assert.ok(m.includes(`r * ${f(1 / (w.reach || 1))};`), `${id}: its mandala keeps clear of the figure's reach`);
        assert.ok(!/undefined|NaN|Infinity|null/.test(m) && !/[^\x09\x0a\x0d\x20-\x7e]/.test(m.replace(/\/\/[^\n]*/g, '')), `${id}: its mandala is plain GLSL`);
        assert.ok(!/\bdFd[xy]\b|\bfwidth\b|pow\(\s*0\.5\s*[+-]\s*0\.5\s*\*/.test(m), `${id}: its mandala asks no neighbouring pixel, and sharpens a wave by glint()`);
        // four rings a wheel, and four wheels the whole: PETAL_RINGS rings on it is what it was; and what comes by turns round a ring comes out even
        assert.ok(m.includes('floor(ring * 0.25)') && m.includes('wheel = mod(wheel, 4.0);') && PETAL_RINGS === 4 * 4 && PETALS % 4 === 0, `${id}: its mandala closes, outward and round`);
        for (const name of ['mandala', 'uGround', 'uWave', 'uWaveAt', 'MANDALA', 'lotusPetal', 'C_GOLD', 'C_GEM']) assert.ok(!new RegExp(`\\b${name}\\b`).test(w.chunk.replace(/\/\/[^\n]*/g, '')), `${id}: leaves the name ${name} to the kit`);
      }
    }
    // a sine may pass 1 by a hair on some GPUs, and a power of less than nothing is no number: glint() minds that
    assert.ok(!/pow\(\s*0\.5\s*[+-]\s*0\.5\s*\*/.test(w.chunk), `${id}: a wave is sharpened by glint(), not by a bare pow()`);
    // a shader is ASCII; a stray curly quote or dash in a comment breaks some compilers
    assert.ok(!/[^\x09\x0a\x0d\x20-\x7e]/.test(w.chunk.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')), `${id}: GLSL outside comments is ASCII`);
    for (const x of w.textures || []) assert.ok(x.uniform && x.asset, `${id}: a texture names its uniform and its asset`);
    if (w.anchor !== undefined) assert.ok(Array.isArray(w.anchor) && w.anchor.length === 2 && w.anchor.every(Number.isFinite), `${id}: anchor is [x, y]`);
    if (w.reach !== undefined) assert.ok(w.reach > 0.2 && w.reach < 3, `${id}: a sane reach (${w.reach})`);
    for (let kind = 0; kind < (w.kinds || 3); kind++) {
      for (const seed of [1, 2, 77, 4242]) {
        const g = w.genome(seed, new Float32Array(NP), kind);
        finite(g, `${id}.genome(${seed})`);
        assert.deepEqual([...w.genome(seed, new Float32Array(NP), kind)], [...g], `${id}: a genome is a function of its seed`);
        if (w.morph) {
          // a face that keeps changing: the same answer for the same question, whatever was asked before
          const mus = [0, 0.31, 0.99, 1, 1.4, 2.75, 7.2, 0.31, 0];
          const mem = {};
          const seen = mus.map((mu) => {
            const g2 = new Float32Array(NP);
            w.morph(seed, kind, mu, g2, mem);
            finite(g2, `${id}.morph(${seed}, mu ${mu})`);
            return [...g2];
          });
          mus.forEach((mu, i) => {
            const g2 = new Float32Array(NP);
            w.morph(seed, kind, mu, g2, {});
            assert.deepEqual([...g2], seen[i], `${id}: morph(${mu}) does not depend on what was asked before`);
          });
        }
      }
      if (w.morph) {
        // one memory serves every world that passes through a slot: nothing the last one left may show in the next
        const mem = {};
        for (const seed of [1, 2, 1, 77]) {
          for (const mu of [1.5, 0.2, 1.5]) {
            assert.deepEqual([...w.morph(seed, kind, mu, new Float32Array(NP), mem)], [...w.morph(seed, kind, mu, new Float32Array(NP), {})], `${id}: a memory left by another world changes nothing`);
          }
        }
      }
      const e = new Float32Array(NP), cam = new Float32Array(3);
      for (const aspect of [9 / 16, 1, 16 / 9, 32 / 9]) {
        for (let k = 0; k <= 200; k++) {
          c.u = k / 200; c.t = 3 + k * 0.11; c.kind = kind; c.kick = k % 7 === 0 ? 1 : 0; c.bass = (k % 5) / 4;
          w.events(c, e);
          finite(e, `${id}.events(u=${c.u})`);
          w.frame(aspect, e, cam);
          finite(cam, `${id}.frame`);
          assert.ok(cam[2] > 0.02 && cam[2] < 5, `${id}: a sane camera scale (${cam[2]})`);
          // the portal has to be on screen, or the dive would begin by flying somewhere unseen
          const px = cam[0] + e[14] * cam[2], py = cam[1] + e[15] * cam[2];
          assert.ok(Math.abs(px) < aspect * 1.05 && Math.abs(py) < 1.05, `${id}: portal on screen at u=${c.u}, aspect ${aspect.toFixed(2)} (${px.toFixed(2)}, ${py.toFixed(2)})`);
          // …and so has the figure's anchor: it is what the post chain's mirrors and rings are centred on
          const an = w.anchor || [0, 0];
          const ax = cam[0] + an[0] * cam[2], ay = cam[1] + an[1] * cam[2];
          assert.ok(Math.abs(ax) < aspect && Math.abs(ay) < 1, `${id}: anchor on screen at u=${c.u}, aspect ${aspect.toFixed(2)} (${ax.toFixed(2)}, ${ay.toFixed(2)})`);
        }
      }
    }
  }
}

// ── the deity: a face that glides from genome to genome and never jumps ──
{
  const w = WORLDS.deity, G = DEITY;
  const circle = { [G.PAL]: 8, [G.IRIS]: 1 };             // slots that live on a circle
  const seeds = [G.SEEDA, G.SEEDB, G.SEEDM];              // the cross-fade of each element's own chance
  const gap = (a, b, i) => { const d = Math.abs(a - b); return circle[i] ? Math.min(d % circle[i], circle[i] - (d % circle[i])) : d; };
  const at = (seed, mu, mem) => [...w.morph(seed, 0, mu, new Float32Array(NP), mem)];
  const N = 250, FACES = 9;                               // steps per genome; faces walked
  // how far each trait ranges over many faces: the yardstick for "differs enough"
  const lo = new Array(NP).fill(Infinity), hi = new Array(NP).fill(-Infinity);
  for (let seed = 100; seed < 130; seed++) for (let j = 0; j < 8; j++) at(seed, j, {}).forEach((v, i) => { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v); });
  const shapes = [];
  for (let i = 0; i < NP; i++) if (hi[i] > lo[i] && !circle[i] && !seeds.includes(i) && i !== G.SEED && i !== G.WARM && i !== G.SKY) shapes.push(i);
  assert.ok(shapes.length >= 24, `the deity's face has many traits (${shapes.length})`);

  for (const seed of [1, 2, 77, 4242, 7007]) {
    const mem = {};
    const born = [...w.genome(seed, new Float32Array(NP), 0)], first = at(seed, 0, mem);
    // (the far seed is where the first glide is headed; nothing reads it until the glide begins)
    for (let i = 0; i < NP; i++) if (i !== G.SEEDB) assert.equal(first[i], born[i], `the deity wakes with its first face (slot ${i})`);
    const faces = [];
    for (let j = 0; j <= FACES; j++) faces.push(at(seed, j, {}));

    let prev = first;
    for (let k = 1; k < FACES * N; k++) {
      const mu = k / N, j = Math.floor(mu), g = at(seed, mu, mem);
      assert.equal(g[G.SEED], first[G.SEED], 'the place a world is in never moves, whatever face it wears');
      if (mu - j <= 0.3) assert.deepEqual(g.filter((_, i) => i !== G.SEEDB), faces[j].filter((_, i) => i !== G.SEEDB), 'a face is held before it glides on');
      // no trait moves faster than an even glide between the two faces would take it
      const from = faces[k % N === 0 ? j - 1 : j], to = faces[k % N === 0 ? j : j + 1];
      for (let i = 0; i < NP; i++) {
        if (seeds.includes(i)) continue;
        assert.ok(gap(g[i], prev[i], i) <= gap(to[i], from[i], i) * 3 / N + 1e-5, `the glide never jumps (seed ${seed}, mu ${mu}, slot ${i}: ${prev[i]} to ${g[i]})`);
      }
      // …and at a whole face the cross-fade of the elements' own chances hands over: what was the far seed is the near one
      if (k % N === 0) {
        assert.ok(prev[G.SEEDM] > 0.999 && g[G.SEEDM] === 0, 'the cross-fade completes exactly as the next begins');
        assert.equal(g[G.SEEDA], prev[G.SEEDB], 'the seed a face glided toward is the one it then holds');
      } else assert.ok(g[G.SEEDA] === prev[G.SEEDA] && g[G.SEEDB] === prev[G.SEEDB] && Math.abs(g[G.SEEDM] - prev[G.SEEDM]) <= 3 / N, 'between faces only the mix of the two seeds moves');
      prev = g;
    }
  }

  // What is dealt, over many more worlds than can be walked step by step: a
  // rule that only nearly holds breaks in one pair of faces among thousands.
  for (let world = 0; world < 1500; world++) {
    const seed = world * 1000 + world % 4;                // as a journey numbers its worlds
    const faces = [];
    for (let j = 0; j <= FACES; j++) faces.push(at(seed, j, {}));
    for (let j = 0; j < FACES; j++) {
      const a = faces[j], b = faces[j + 1];
      // what the shader lays out by count needs its counts in range; what it sizes needs a size
      assert.ok(a[G.SPIKEN] >= 8 && a[G.SPIKEN] <= 24 && a[G.TOOTHN] >= 7 && a[G.TOOTHN] <= 16 && a[G.SATN] >= 5 && a[G.SATN] <= 16, 'counts stay in range');
      assert.ok(a[G.PAL] >= 0 && a[G.PAL] < 8 && a[G.IRIS] >= 0 && a[G.IRIS] < 1, 'circular traits stay on their circles');
      for (const i of [G.ROUND, G.EYE3V]) assert.ok(a[i] >= 0 && a[i] <= 1, 'a blend stays within 0..1');
      for (const i of [G.TUSK, G.HORN, G.SKULL, G.BEARD, G.RING, G.BROWF]) assert.ok(a[i] >= 0 && a[i] < 1.5, 'what a face may lack is a size, down to none');
      // the combinations that do not read are never dealt
      assert.ok(a[G.ROUND] <= 0.7, 'eyes never so round that they stare instead of glare');
      if (a[G.BROWF] > 0) assert.ok(a[G.SKULL] === 0 && a[G.TEMPLE] < 0.93 && a[G.DOME] < 1.03 && a[G.FAN] < 1.46, 'brow flames only where they have room');
      assert.ok(!(a[G.BEARD] > 0 && b[G.BEARD] > 0), `a beard never on two faces running (seed ${seed}, face ${j})`);
      // two faces running differ enough to be worth the glide between them
      assert.ok(gap(a[G.PAL], b[G.PAL], G.PAL) >= 2, `the colours move on (seed ${seed}, face ${j})`);
      assert.ok(gap(a[G.IRIS], b[G.IRIS], G.IRIS) >= 0.2, `the iris changes hue (seed ${seed}, face ${j})`);
      assert.ok((a[G.HORN] > 0) !== (b[G.HORN] > 0) || (a[G.SKULL] > 0) !== (b[G.SKULL] > 0), `the headgear changes (seed ${seed}, face ${j})`);
      let moved = 0;
      for (const i of shapes) moved += Math.abs(a[i] - b[i]) / (hi[i] - lo[i]);
      assert.ok(moved / shapes.length > 0.25, `a new face is a different face (seed ${seed}, face ${j}: ${(moved / shapes.length).toFixed(2)} of the range on average)`);
    }
  }
}

// ── the deity's lives: a relay of large things, and a camera that makes room for them ──
{
  const w = WORLDS.deity, SP = DEITY_SET;
  const e = new Float32Array(NP), cam = new Float32Array(3);
  const quiet = { t: 10, piece: 1, bass: 0.3, mids: 0.3, highs: 0.2, kick: 0, swell: 0.3, gazeX: 0, gazeY: 0, wrath: 1, build: 0, drop: 0 };
  const at = (kind, u, over) => w.events({ ...quiet, ...over, kind, u }, e);
  const aspects = [9 / 16, 1, 16 / 9, 32 / 9];
  // What the shader draws is read from the shader, so that the camera is held
  // to the picture and not to its own arithmetic.
  const num = (re) => { const m = w.chunk.match(re); assert.ok(m, `deity: the shader states ${re}`); return m.slice(1).map(Number); };
  const [upAt, upOver] = num(/float upright\(\) \{ return clamp\(\(([\d.]+) - uRes\.x \/ max\(uRes\.y, 1\.0\)\) \/ ([\d.]+),/);
  const [colWide, colTall, colClimb] = num(/float H = mix\(([\d.]+), ([\d.]+), upright\(\)\) \* E_COL \* \(1\.0 \+ ([\d.]+) \* E_WIND\);/);
  const [colFoot] = num(/ribbonColumn\(f - vec2\(0\.0, ([\d.]+)\)\);/);
  const [leanWide, leanTall, leanOpen] = num(/float lean = mix\(([\d.]+), ([\d.]+), upright\(\) \* \(1\.0 - E_FOLD1\) \* \(1\.0 - ([\d.]+) \* E_FOLD2\)\);/);
  const [lift, drive] = num(/float P = sqrt\(max\(E_FNT, 0\.0\)\) \* \(1\.0 - ([\d.]+) \* \(1\.0 - E_ROLL\)\) \* \(1\.0 \+ ([\d.]+) \* E_WIND \+/);
  const [grav, v0, dv, strings] = num(/const float GR = ([\d.]+), V0 = ([\d.]+), DV = ([\d.]+), NS = ([\d.]+);/);
  const [srcY] = num(/gDc = vec2\(0\.0, ([\d.]+)\);/);
  const [lineFar, lineNear] = num(/float yL = mix\((-[\d.]+), (-[\d.]+), E_FOLD2\);/);
  assert.ok(/beadFountain\(fa - Dc\);/.test(w.chunk), 'deity: the fountain rises from the dome');
  const upright = (aspect) => Math.min(1, Math.max(0, (upAt - aspect) / upOver));
  // the highest and the outermost point of what stands over the head, as the shader draws it
  const standing = (aspect) => {
    const colTip = e[SP.COL] > 0 ? colFoot + (colWide + (colTall - colWide) * upright(aspect)) * e[SP.COL] * (1 + colClimb * e[SP.WIND]) : -Infinity;
    const lean = leanWide + (leanTall - leanWide) * upright(aspect) * (1 - e[7]) * (1 - leanOpen * e[8]);
    const v = (v0 + (strings - 1) * dv) * Math.sqrt(e[SP.FNT]) * (1 - lift * (1 - e[SP.ROLL])) * (1 + drive * e[SP.WIND]);
    return {
      top: Math.max(colTip, e[SP.FNT] > 0 ? srcY + (v * Math.cos(lean)) ** 2 / (2 * grav) : -Infinity),
      reach: v * v * Math.sin(2 * lean) / grav,           // where the outermost string is back at the height it left from
    };
  };
  // the large things of a life: the sun, satellites, the split, the reflection, the mandala and the two set-pieces
  const large = [5, 6, 7, 8, 9, SP.COL, SP.FNT];
  const pieces = [SP.COL, SP.FNT];
  const N = 2000;

  assert.ok(w.kinds >= 3 && w.kinds <= 6, `deity: several kinds of life (${w.kinds})`);
  const peaks = [];
  for (let kind = 0; kind < w.kinds; kind++) {
    // Nothing large has begun when a world wakes (that is how it is seen through
    // a portal) and all of it has gone by the dive, whatever the music is doing.
    for (const over of [{}, { build: 1 }, { drop: 1, kick: 1, bass: 1, swell: 1 }]) {
      for (const u of [0, 0.02, w.diveAt, w.diveAt + 0.05, 0.999]) {
        at(kind, u, over);
        for (const i of large) assert.equal(e[i], 0, `deity kind ${kind}: nothing large at u=${u} (slot ${i})`);
        for (const aspect of aspects) {
          w.frame(aspect, e, cam);
          const plain = Math.min(0.78, aspect / 0.72);
          assert.ok(cam[0] === 0 && cam[1] === 0 && Math.abs(cam[2] - plain) < 1e-6, `deity kind ${kind}: the plain framing at u=${u}, aspect ${aspect.toFixed(2)}`);
        }
      }
    }
    // Along a life nothing jumps (a held world plays it forwards and backwards),
    // the portal stays on screen, whatever stands over the head stays inside the
    // frame, and a mirror line is outside the frame when it appears.
    const peak = new Array(NP).fill(0), change = new Float64Array(N + 1);
    for (const aspect of aspects) {
      for (const over of [{}, { build: 1, swell: 1 }]) {
        let prev = null, prevCam = null;
        for (let k = 0; k <= N; k++) {
          const u = k / N;
          at(kind, u, over);
          finite(e, `deity.events(kind ${kind}, u=${u})`);
          w.frame(aspect, e, cam);
          finite(cam, 'deity.frame');
          assert.ok(cam[2] > 0.05 && cam[2] <= 0.78 + 1e-6, `deity kind ${kind}: a sane camera scale (${cam[2]})`);
          const px = cam[0] + e[14] * cam[2], py = cam[1] + e[15] * cam[2];
          assert.ok(Math.abs(px) < aspect * 0.9 && Math.abs(py) < 0.9, `deity kind ${kind}: portal on screen at u=${u}, aspect ${aspect.toFixed(2)} (${px.toFixed(2)}, ${py.toFixed(2)})`);
          const s = standing(aspect);
          const top = (1 - cam[1]) / cam[2], bottom = (-1 - cam[1]) / cam[2];
          assert.ok(s.top <= top, `deity kind ${kind}: what stands over the head is inside the frame at u=${u}, aspect ${aspect.toFixed(2)} (${s.top.toFixed(2)} under ${top.toFixed(2)})`);
          if (e[7] === 0 && e[SP.FNT] > 0) assert.ok(s.reach <= aspect / cam[2], `deity kind ${kind}: the fountain's spread is inside the frame at u=${u}, aspect ${aspect.toFixed(2)} (${s.reach.toFixed(2)} in ${(aspect / cam[2]).toFixed(2)})`);
          if (e[8] > 0 && e[8] < 0.01) {
            const line = lineFar + (lineNear - lineFar) * e[8];
            assert.ok(line < bottom, `deity kind ${kind}: the mirror line appears outside the frame (u=${u}, aspect ${aspect.toFixed(2)}: ${line.toFixed(2)} against ${bottom.toFixed(2)})`);
          }
          if (prev) {
            for (let i = 0; i < NP; i++) assert.ok(Math.abs(e[i] - prev[i]) < 0.02, `deity kind ${kind}: slot ${i} does not jump at u=${u}`);
            for (let i = 0; i < 3; i++) assert.ok(Math.abs(cam[i] - prevCam[i]) < 0.006, `deity kind ${kind}: the camera does not jump at u=${u}, aspect ${aspect.toFixed(2)}`);
            // …and a step so small that nothing can have moved finds nothing moved
            const here = Float32Array.from(e), hereCam = Float32Array.from(cam);
            at(kind, u - 1e-6, over);
            w.frame(aspect, e, cam);
            for (let i = 0; i < NP; i++) assert.ok(Math.abs(e[i] - here[i]) < 1e-4, `deity kind ${kind}: slot ${i} has no step at u=${u}`);
            for (let i = 0; i < 3; i++) assert.ok(Math.abs(cam[i] - hereCam[i]) < 1e-4, `deity kind ${kind}: the camera has no step at u=${u}, aspect ${aspect.toFixed(2)}`);
            e.set(here); cam.set(hereCam);
            if (aspect === aspects[0] && !over.build) {
              let d = 0;
              for (const i of large) d += Math.abs(e[i] - prev[i]);
              change[k] = change[k - 1] + d;
            }
          }
          if (!e[SP.COL] && !e[SP.FNT]) {
            // with no set-piece up, the camera is the plain one: a head, two heads, their reflection
            const e2 = e[8] * e[8] * (3 - 2 * e[8]);
            let plain = Math.min(0.78, aspect / (0.72 + 0.84 * e[7] * 1.12));
            plain += (Math.min(plain, 0.40) - plain) * e2;
            assert.ok(Math.abs(cam[2] - plain) < 1e-6 && Math.abs(cam[1] - 1.04 * plain * e2) < 1e-6, `deity kind ${kind}: the plain framing when no set-piece is up (u=${u})`);
          }
          for (const i of large) peak[i] = Math.max(peak[i], e[i]);
          prev = Float32Array.from(e); prevCam = Float32Array.from(cam);
        }
      }
    }
    peaks.push(peak);
    assert.ok(pieces.some((i) => peak[i] > 0.95), `deity kind ${kind}: a set-piece reaches full swing`);
    // Something large is always on its way in or out: in no fifth of a life
    // (some seven seconds at pace 1) does little of it move.
    const span = Math.round(0.2 * N);
    for (let a = Math.round(0.06 * N); a + span <= Math.round((w.diveAt - 0.02) * N); a++) {
      assert.ok(change[a + span] - change[a] > 0.5, `deity kind ${kind}: something large is changing between u=${a / N} and u=${(a + span) / N} (${(change[a + span] - change[a]).toFixed(2)})`);
    }
    // an envelope is a function of the phase alone: asked out of order, the same answer
    const once = [0.31, 0.47, 0.05, 0.66, 0.47, 0.31].map((u) => [...at(kind, u)]);
    assert.deepEqual(once[4], once[1], `deity kind ${kind}: events keep no state`);
    assert.deepEqual(once[5], once[0], `deity kind ${kind}: events keep no state`);
  }
  // two lives running never look alike: every two kinds differ in what stands or how many heads there are
  const shape = [7, 8, SP.COL, SP.FNT];
  for (let a = 0; a < peaks.length; a++) {
    for (let b = a + 1; b < peaks.length; b++) assert.ok(shape.some((i) => Math.abs(peaks[a][i] - peaks[b][i]) > 0.5), `deity: kinds ${a} and ${b} are different lives`);
  }
  // the fountain over the split heads and their reflection: one life holds all three at once, in full
  let best = false;
  for (let kind = 0; kind < w.kinds && !best; kind++) {
    for (let k = 0; k <= N && !best; k++) { at(kind, k / N); best = e[7] > 0.99 && e[8] > 0.99 && e[SP.FNT] > 0.99; }
  }
  assert.ok(best, 'deity: in one life the fountain plays over the split heads and their reflection');
  // What lacks mirror symmetry (the tongue's sway, a sideways glance, the tunnel's twist) is away for as long as
  // the head is parted, also while a hurried life lets go of its large things; and letting go parts no head.
  let parted = 0;
  for (let kind = 0; kind < w.kinds; kind++) {
    for (let k = 0; k <= 400; k++) {
      for (const piece of [1, 0.9, 0.6, 0.35, 0.2, 0.1, 0.05, 0.02, 0]) {
        const whole = at(kind, k / 400, { gazeX: 1, t: 1.9 })[7];
        at(kind, k / 400, { piece, gazeX: 1, t: 1.9 });
        assert.ok(e[7] <= whole + 1e-6, `deity kind ${kind}: letting go parts no head (u=${k / 400}, piece ${piece})`);
        if (e[7] > 0.03) {
          parted++;
          assert.ok(e[13] === 0 && e[2] === 0 && e[10] === 0, `deity kind ${kind}: nothing lopsided while the head is parted (u=${k / 400}, piece ${piece}: split ${e[7].toFixed(3)}, symmetry ${e[13].toFixed(3)})`);
        }
      }
    }
  }
  assert.ok(parted > 500, 'deity: some lives part the head');
  // the music's build and its drop reach the set-pieces, and move the camera only as far as a build's climb needs
  at(0, 0.3, { build: 0.6, drop: 0.8, swell: 0.7 });
  assert.ok(Math.abs(e[SP.WIND] - 0.6) < 1e-6 && Math.abs(e[SP.BURST] - 0.8) < 1e-6 && Math.abs(e[SP.ROLL] - 0.7) < 1e-6, 'deity: build, drop and the slow bass reach the set-pieces');
  const still = [...w.frame(9 / 16, at(0, 0.3, { drop: 0 }), cam)];
  assert.deepEqual([...w.frame(9 / 16, at(0, 0.3, { drop: 1, kick: 1, bass: 1, swell: 1 }), cam)], still, 'deity: a drop, a kick or the bass never moves the camera');
  assert.ok(w.frame(9 / 16, at(0, 0.3, { build: 1 }), cam)[2] < still[2], 'deity: a build draws the camera back as the column climbs');
}

// ── the kirtimukha: its gullet is its portal, and its face drifts without a jump ──
{
  const w = WORLDS.kirtimukha;
  const c = { t: 0, u: 0, kind: 0, piece: 1, bass: 0.3, mids: 0.3, highs: 0.2, kick: 0, swell: 0.3, gazeX: 0, gazeY: 0, wrath: 1, build: 0, drop: 0 };
  const e = new Float32Array(NP), cam = new Float32Array(3);

  // The shader draws the mouth from four numbers. The portal has to be the middle
  // of that opening at every jaw, whatever else is going on.
  const num = (re) => { const m = w.chunk.match(re); assert.ok(m, `kirtimukha: the shader states ${re}`); return m.slice(1).map(Number); };
  const [faceY] = num(/const float KDY = (-?[\d.]+);/);
  const [lipY] = num(/const float KY0 = (-?[\d.]+);/);
  const [gape, gapeJaw] = num(/float kGape\(\) \{ return ([\d.]+) \+ ([\d.]+) \* KE_JAW; \}/);
  const r = rng(5);
  let shut = 1, wide = 0;
  for (let k = 0; k < 4000; k++) {
    c.t = r() * 600; c.u = r(); c.kind = k % 3; c.bass = r(); c.kick = r() < 0.3 ? r() : 0; c.wrath = 0.5 + r(); c.gazeX = r() * 2 - 1; c.gazeY = r() * 2 - 1;
    w.events(c, e);
    assert.equal(e[14], 0, 'kirtimukha: the portal is on the axis');
    assert.ok(Math.abs(e[15] - (faceY + lipY - 0.5 * (gape + gapeJaw * e[0]))) < 1e-5, `kirtimukha: the portal is the middle of the mouth (jaw ${e[0].toFixed(2)})`);
    shut = Math.min(shut, e[0]); wide = Math.max(wide, e[0]);
  }
  assert.ok(shut > 0.05, `kirtimukha: the jaw never quite shuts, so the gullet always shows (${shut.toFixed(2)})`);
  assert.ok(wide > 0.99, 'kirtimukha: the jaw opens all the way for the dive');

  // Every kind has a set-piece of its own in the middle of the life. It has not
  // begun when the world wakes and it is over before the dive, and nothing in a
  // life jumps: a held world plays it forwards and backwards.
  const piece = [4, 5, 6, 7, 8, 9];
  const mid = [];
  for (let kind = 0; kind < w.kinds; kind++) {
    c.kind = kind; c.t = 10; c.bass = 0.3; c.kick = 0; c.wrath = 1; c.gazeX = 0; c.gazeY = 0;
    let prev = null, prevCam = 0;
    for (let k = 0; k <= 2000; k++) {
      c.u = k / 2000;
      w.events(c, e);
      w.frame(9 / 16, e, cam);
      if (c.u < 0.05 || c.u >= w.diveAt) for (const i of piece) assert.equal(e[i], 0, `kirtimukha kind ${kind}: no set-piece at u=${c.u}`);
      if (prev) {
        for (let i = 0; i < NP; i++) assert.ok(Math.abs(e[i] - prev[i]) < 0.02, `kirtimukha kind ${kind}: slot ${i} does not jump at u=${c.u}`);
        assert.ok(Math.abs(cam[2] - prevCam) < 0.004, `kirtimukha kind ${kind}: the camera does not jump at u=${c.u}`);
      }
      prev = Float32Array.from(e); prevCam = cam[2];
      if (k === 1000) mid.push(piece.map((i) => e[i]));
    }
    assert.ok(Math.max(...mid[kind]) > 0.8, `kirtimukha kind ${kind}: a set-piece is in full swing mid-life`);
  }
  for (let a = 0; a < mid.length; a++) {
    for (let b = a + 1; b < mid.length; b++) assert.ok(mid[a].some((v, i) => Math.abs(v - mid[b][i]) > 0.5), `kirtimukha: kinds ${a} and ${b} are different set-pieces`);
  }

  // The face drifts from one dealt face to the next. It starts as the face the
  // world woke with, and no trait ever jumps: not in the middle of a glide, and
  // not where one glide hands over to the next. The palette shift and the iris
  // hue are circles (they go the short way round); the two seeds per-element
  // chance is drawn from may only be replaced while they carry no weight.
  const PAL = 0, IRIS = 15, SEEDA = 21, SEEDB = 22, SEEDM = 23;
  const round = (d, n) => ((d % n) + 1.5 * n) % n - 0.5 * n;
  for (const seed of [1, 2, 77, 4242]) {
    const g = new Float32Array(NP), mem = {};
    assert.deepEqual([...w.morph(seed, 0, 0, g, mem)], [...w.genome(seed, new Float32Array(NP), 0)], 'kirtimukha: the drift starts from the face the world woke with');
    const prev = Float32Array.from(g), at = Float64Array.from(g), lo = Float64Array.from(g), hi = Float64Array.from(g), step = new Float64Array(NP);
    for (let k = 1; k <= 240 * 6; k++) {
      w.morph(seed, 0, k / 240, g, mem);
      for (let i = 0; i < NP; i++) {
        if (i === SEEDA || i === SEEDB) {
          const dead = i === SEEDA ? 1 : 0;                    // the mix at which this seed has no weight
          if (g[i] !== prev[i]) assert.ok(Math.abs(g[SEEDM] - dead) < 1e-3 && Math.abs(prev[SEEDM] - dead) < 1e-3, `kirtimukha: seed slot ${i} is replaced only while it carries no weight (mu ${(k / 240).toFixed(3)})`);
          continue;
        }
        const d = i === PAL ? round(g[i] - prev[i], 8) : i === IRIS ? round(g[i] - prev[i], 1) : g[i] - prev[i];
        at[i] += d; lo[i] = Math.min(lo[i], at[i]); hi[i] = Math.max(hi[i], at[i]); step[i] = Math.max(step[i], Math.abs(d));
      }
      prev.set(g);
    }
    let drifting = 0;
    for (let i = 0; i < NP; i++) {
      if (i === SEEDA || i === SEEDB || hi[i] === lo[i]) continue;
      drifting++;
      assert.ok(step[i] <= 0.02 * (hi[i] - lo[i]) + 1e-6, `kirtimukha: trait ${i} drifts without a jump (a step of ${step[i].toFixed(4)} in a range of ${(hi[i] - lo[i]).toFixed(4)})`);
    }
    assert.ok(drifting >= 20, `kirtimukha: the face really changes (${drifting} traits drift)`);
  }
}

// ── the mahakala: the mask's anchors, its shape and nothing else of it, and a throat that rides the jaw ──
{
  const w = WORLDS.mahakala;
  const art = new URL('../src/assets/qualia/mahakala/', import.meta.url);
  const c = { t: 0, u: 0, kind: 0, piece: 1, bass: 0.3, mids: 0.3, highs: 0.2, kick: 0, swell: 0.3, gazeX: 0, gazeY: 0, wrath: 1, build: 0, drop: 0 };
  const e = new Float32Array(NP), cam = new Float32Array(3);

  // The world carries a copy of the anchors it is laid out by. It has to be the
  // file's: an eye moved in home.json and not here is an eye beside its socket.
  const home = JSON.parse(readFileSync(new URL('home.json', art), 'utf8'));
  const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
  assert.deepEqual(MASK_ART, {
    aspect: home.aspect,
    eyes: { left: pick(home.eyes.left, ['at', 'r']), third: pick(home.eyes.third, ['at', 'r']), right: pick(home.eyes.right, ['at', 'r']) },
    skulls: home.skulls.map((s) => pick(s, ['at', 'r', 'lean'])),
    mouth: pick(home.mouth, ['at', 'r']),
  }, 'mahakala: the anchors are home.json\'s (after a re-bake, copy them into ART)');

  // …and the shader's constants are those anchors in figure units (y up, the
  // mask 2 high), folded about the middle of the face: a pair is the mean of its two.
  const A = home.aspect, fx = (u) => (u - 0.5) * 2 * A, fy = (v) => (0.5 - v) * 2;
  const code = w.chunk.replace(/\/\/.*$/gm, '');
  const num = (re) => { const m = code.match(re); assert.ok(m, `mahakala: the shader states ${re}`); return m.slice(1).map(Number); };
  const vecs = (name) => {
    const m = code.match(new RegExp(`const \\w+\\s+${name}(?:\\[\\d\\])? = ([^;]+);`));
    assert.ok(m, `mahakala: the shader states ${name}`);
    return [...m[1].matchAll(/vec\d\(([^()]*)\)/g)].map((v) => v[1].split(',').map(Number));
  };
  const near = (got, want, what) => {
    assert.equal(got.length, want.length, `mahakala: ${what}`);
    want.forEach((x, i) => assert.ok(Math.abs(got[i] - x) < 2e-5, `mahakala: ${what} (${got} for ${want})`));
  };
  const mid = 0.5 * (fx(home.eyes.third.at[0]) + fx(home.mouth.at[0])), rad = Math.PI / 180;
  const both = (l, r) => [0.5 * (Math.abs(fx(l.at[0]) - mid) + Math.abs(fx(r.at[0]) - mid)), 0.5 * (fy(l.at[1]) + fy(r.at[1])), (l.r + r.r) * A];
  near(vecs('M_EYE')[0], both(home.eyes.left, home.eyes.right), 'M_EYE is where the art has its two eyes');
  near(vecs('M_EYE3')[0], [0, fy(home.eyes.third.at[1]), home.eyes.third.r * 2 * A], 'M_EYE3 is where the art has the third');
  const skulls = vecs('M_SKULL'), S5 = home.skulls;
  assert.equal(skulls.length, 3, 'mahakala: five skulls, the middle one and two pairs');
  near(skulls[0], [0, fy(S5[2].at[1]), S5[2].r * 2 * A, S5[2].lean * rad], 'the middle skull is where the art has it');
  [[S5[1], S5[3]], [S5[0], S5[4]]].forEach(([l, r], i) => {
    near(skulls[i + 1], [...both(l, r), 0.5 * (Math.abs(l.lean) + Math.abs(r.lean)) * rad], `skull pair ${i} is where the art has it, and leans as it does`);
  });
  const [ox, oy] = vecs('M_ORIGIN')[0], [mx, my, mrx, mry] = vecs('M_MOUTH')[0];
  near([ox, mx], [0, 0], 'the face is folded about the world\'s axis');
  const [amx, amy, arx, ary] = [fx(home.mouth.at[0]) - mid, fy(home.mouth.at[1]), home.mouth.r[0] * 2 * A, home.mouth.r[1] * 2];
  assert.ok(Math.abs(mx - amx) < 0.05 * arx && Math.abs(my - amy) < 0.2 * ary && Math.abs(mrx - arx) < 0.1 * arx && Math.abs(mry - ary) < 0.1 * ary, 'mahakala: the mouth is the art\'s');

  // Its shape is all this world has of the mask: the relief's height, and no
  // photograph. What he is made of is the kit's.
  assert.equal(w.single, true, 'mahakala: it has one face, so it never follows itself');
  const quale = readFileSync(new URL('../src/lib/qualia/fx/guardian.js', import.meta.url), 'utf8');
  assert.deepEqual(w.textures.map((x) => x.asset), ['mahakala-relief'], 'mahakala: the relief is the only image it asks for');
  assert.deepEqual([...code.matchAll(/uniform\s+sampler2D\s+(\w+)/g)].map((m) => m[1]), ['uMaskRelief'], 'mahakala: …and the only one its shader knows');
  assert.equal(w.textures[0].uniform, 'uMaskRelief', 'mahakala: the relief goes where the shader reads it');
  const reads = [...code.matchAll(/textureLod\(uMaskRelief,[^;]*?, 2\.0\)(\.\w+)/g)].map((m) => m[1]);
  assert.ok(reads.length === 4 && reads.every((r) => r === '.r') && !/texture\(/.test(code), 'mahakala: of the relief it reads the height, and nothing else');
  assert.ok(quale.includes("'mahakala-relief':"), 'mahakala: guardian.js has an image called mahakala-relief');
  const images = [...quale.matchAll(/^import\s+\w+\s+from\s+'([^']+\?url)';/gm)].map((m) => m[1].split('/').pop());
  assert.deepEqual(images, ['home-relief.png?url'], 'no world of this quale is given a photograph');
  // (the face's half, folded, lies inside the picture)
  const [umid, uspan] = num(/vec2 uv = vec2\(0\.5 \+ \(([\d.]+) - a\.x\) \/ ([\d.]+), 0\.5 - a\.y \* 0\.5\);/);
  const [fcy, frx, fry] = [vecs('M_FACE')[0][1], ...vecs('M_FACER')[0]];
  assert.ok(Math.abs(umid - mid) < 2e-5 && Math.abs(uspan - 2 * A) < 2e-5, 'mahakala: the relief is laid on by the same measure as the anchors');
  assert.ok(0.5 + (umid - frx) / uspan > 0.01 && 0.5 + umid / uspan < 0.99 && fcy + fry < 0.99 && fcy - fry > -0.99, 'mahakala: the face lies inside the relief');

  // The jaw. The shader slides the skin down by mDown and asks by mUp where the skin at a pixel belongs: each has
  // to undo the other at every jaw, or his beads leave the skin they are sewn to.
  const [lip, slack, taken] = num(/const float M_LIP = (-?[\d.]+), M_SLACK = ([\d.]+), M_TAKEN = ([\d.]+);/);
  const [jawRest, jawDrop] = num(/const float M_JAW_REST = ([\d.]+), M_JAW_DROP = ([\d.]+);/);
  const js = (name) => {
    const m = code.match(new RegExp(`float ${name}\\(float y, float j\\) \\{([\\s\\S]*?)\\}\\n`));
    assert.ok(m, `mahakala: the shader has ${name}`);
    const body = m[1].replace(/\bfloat\b/g, 'let').replace(/\b(max|min|sqrt)\(/g, 'Math.$1(');
    return new Function('y', 'j', 'M_LIP', 'M_SLACK', body);
  };
  const down = js('mDown'), up = js('mUp');
  for (let j = 0; j <= jawRest + jawDrop + 1e-9; j += 0.01) {
    let was = Infinity;
    for (let y = 1; y > -1.2; y -= 0.004) {
      const to = down(y, j, lip, slack), back = up(to, j, lip, slack);
      assert.ok(Math.abs(back - y) < 1e-6, `mahakala: the skin at ${y.toFixed(3)} comes back to where it was (${back}, jaw ${j.toFixed(2)})`);
      assert.ok(to < was && to <= y + 1e-9 && y - to <= j + 1e-9, 'mahakala: the skin never folds over itself, and never drops further than the jaw');
      if (y >= lip) assert.equal(to, y, 'mahakala: above the upper lip nothing moves');
      was = to;
    }
  }
  assert.ok(Math.abs(lip - (my + mry)) < 2e-5 && Math.abs(taken - 2 * mry / (2 * mry + slack)) < 2e-5, 'mahakala: the lower lip takes the share of the drop that the skin beneath it does');
  assert.ok(jawRest > 0 && jawDrop > 3 * jawRest, 'mahakala: a roar opens the mouth wide');

  // The throat is the middle of the opened mouth: whatever the music does.
  assert.ok(/float drop = M_TAKEN \* \(M_JAW_REST \+ M_JAW_DROP \* ME_JAW\);\s*vec2 Mr = vec2\([^;]*M_MOUTH\.w \+ 0\.5 \* drop\), mv = f - vec2\(0\.0, M_MOUTH\.y - 0\.5 \* drop\);/.test(code), 'mahakala: the shader opens the mouth about that middle');
  const moment = { ...c, t: 12.3, u: 0.4, kind: 1, kick: 0.6, build: 0.3 };
  const before = [...w.events(moment, new Float32Array(NP))];
  const r = rng(9);
  for (let k = 0; k < 4000; k++) {
    c.t = r() * 600; c.u = r(); c.kind = k % w.kinds; c.bass = r(); c.swell = r(); c.kick = r() < 0.3 ? r() : 0; c.wrath = 0.5 + r();
    c.build = r() < 0.3 ? r() : 0; c.drop = r() < 0.3 ? r() : 0; c.gazeX = r() * 2 - 1; c.gazeY = r() * 2 - 1; c.piece = r() < 0.3 ? r() : 1;
    w.events(c, e);
    assert.ok(e[0] >= 0 && e[0] <= 1, `mahakala: the jaw stays in its travel (${e[0]})`);
    assert.ok(Math.abs(e[14] - (mx + ox)) < 1e-5, 'mahakala: the portal is on the middle of the mouth');
    assert.ok(Math.abs(e[15] - (my - 0.5 * taken * (jawRest + jawDrop * e[0]) + oy)) < 1e-5, `mahakala: the portal is the middle of the opened mouth (jaw ${e[0].toFixed(2)})`);
    if (c.u >= 0.9) assert.ok(e[0] > 0.999, `mahakala: the jaw is open all the way through the dive (${e[0].toFixed(3)} at u=${c.u.toFixed(2)})`);
    for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 17, 18]) assert.ok(e[i] >= 0 && e[i] <= 1.2, `mahakala: envelope ${i} keeps to its range (${e[i]})`);
  }
  c.piece = 1;
  assert.deepEqual([...w.events(moment, new Float32Array(NP))], before, 'mahakala: events keeps nothing between frames');

  // Four set-pieces, each in the middle of a life: none has begun when the world
  // wakes, all are over before the dive, and nothing in a life jumps (a held
  // world plays it forwards and backwards). He arrives in beads, sheds them for
  // lines of yarn, and is in beads again when he is dived into.
  const MANE = 2, RAD = 5, SUN = 6, PART = 7, REACH = 8, LOTUS = 9, MOSAIC = 17;
  const piece = [MANE, RAD, SUN, PART, REACH, LOTUS];
  const peaks = [];
  assert.equal(w.kinds, 4, 'mahakala: four set-pieces');
  for (let kind = 0; kind < w.kinds; kind++) {
    Object.assign(c, { kind, t: 10, bass: 0.3, swell: 0.3, kick: 0, wrath: 1, build: 0, drop: 0, gazeX: 0, gazeY: 0 });
    let prev = null, prevCam = null;
    for (let k = 0; k <= 2000; k++) {
      c.u = k / 2000;
      w.events(c, e);
      w.frame(9 / 16, e, cam);
      if (c.u < 0.05 || c.u >= w.diveAt) for (const i of piece) assert.equal(e[i], 0, `mahakala kind ${kind}: no set-piece at u=${c.u}`);
      if (c.u === 0 || c.u >= w.diveAt) assert.ok(e[MOSAIC] > 0.999, `mahakala kind ${kind}: all beads at u=${c.u}`);
      if (k === 360) assert.ok(e[MOSAIC] < 0.001, `mahakala kind ${kind}: yarn alone at u=${c.u}`);
      if (prev) {
        for (let i = 0; i < NP; i++) assert.ok(Math.abs(e[i] - prev[i]) < 0.02, `mahakala kind ${kind}: slot ${i} does not jump at u=${c.u}`);
        for (let i = 0; i < 3; i++) assert.ok(Math.abs(cam[i] - prevCam[i]) < 0.004, `mahakala kind ${kind}: the camera does not jump at u=${c.u}`);
      }
      prev = Float32Array.from(e); prevCam = Float32Array.from(cam);
      if (k === 800) peaks.push([e[LOTUS], e[SUN], e[MANE], e[PART]]);
      // (hurried to the dive, a life lets go of its set-piece and goes in beads)
      if (k % 50 === 0) {
        const hurried = w.events({ ...c, piece: 0 }, new Float32Array(NP));
        for (const i of piece) assert.equal(hurried[i], 0, `mahakala kind ${kind}: hurried, no set-piece at u=${c.u}`);
        assert.ok(hurried[MOSAIC] > 0.999, `mahakala kind ${kind}: hurried, all beads at u=${c.u}`);
      }
    }
    assert.ok(peaks[kind][kind] > 0.8 && peaks[kind].every((v, i) => i === kind || v < 0.05), `mahakala kind ${kind}: its own set-piece is in full swing mid-life, and no other (${peaks[kind].map((v) => v.toFixed(2))})`);
  }

  // The frame holds the whole mask, with room above the crown for its flames
  // and beside it for the outermost two, which lean out, whatever the screen's
  // shape. It gives way to a set-piece, which comes slowly, and never to the
  // music: a drop is a push, and a camera that answered it would lurch.
  const crown = Math.max(...skulls.map(([, y, sr]) => y + sr)) + oy, chin = -1 + oy;
  const wide = Math.max(...skulls.map(([x, , sr, lean]) => x + sr * Math.sin(lean)));                // the outermost flame's foot, from the axis
  for (const aspect of [9 / 16, 1, 16 / 9, 32 / 9]) {
    for (let kind = 0; kind < w.kinds; kind++) {
      for (let k = 0; k <= 100; k++) {
        Object.assign(c, { kind, u: k / 100, t: 3 + k * 0.37, kick: k % 7 === 0 ? 1 : 0, build: 0, drop: 0 });
        w.events(c, e);
        const [cx, cy, s] = w.frame(aspect, e, cam);
        if (c.u < w.diveAt) {
          assert.ok(Math.abs(cx) + (Math.abs(ox) + 0.68) * s < aspect, `mahakala: the mask's width is in the frame (aspect ${aspect.toFixed(2)}, u=${c.u})`);
          assert.ok(cy + chin * s > -1 && (1 - cy) / s - crown > 0.6, `mahakala: chin to crown is in the frame, with the flames' room above (aspect ${aspect.toFixed(2)}, u=${c.u})`);
          assert.ok((aspect - Math.abs(cx)) / s - wide > 0.2, `mahakala: the outermost flames stand in the frame, with room to lean (aspect ${aspect.toFixed(2)}, u=${c.u})`);
        }
        Object.assign(c, { build: 1, drop: 1 });
        w.events(c, e);
        assert.deepEqual([...w.frame(aspect, e, new Float32Array(3))], [cx, cy, s], `mahakala: the music does not move the camera (u=${c.u})`);
      }
    }
  }
}

// ── the journey: deterministic, and continuous through every dive ──
function run(seed, steps, dt, inp, onStep) {
  const memory = { seed, index: 0 };
  const d = makeDirector(REG, memory);
  const log = [];
  for (let i = 0; i < steps; i++) {
    const S = d.step(dt, inp);
    if (onStep) onStep(S, d, i, memory);
    if (S.switched) log.push(`${S.cur.type}/${S.cur.seed}/${S.cur.kind}/${S.cur.palId}`);
  }
  return log;
}
{
  const a = run(5, 60 * (DOOR + 3.6 * LAP), 1 / 60, inputs());
  const b = run(5, 60 * (DOOR + 3.6 * LAP), 1 / 60, inputs());
  assert.ok(a.length >= 4, `the journey moves on (${a.length} dives, the opening's and three more)`);
  assert.deepEqual(a, b, 'the same seed gives the same journey');
  const c = run(6, 60 * (DOOR + 3.6 * LAP), 1 / 60, inputs());
  assert.notDeepEqual(a, c, 'another seed gives another journey');
  assert.ok(a[0].split('/')[0] !== 'sigil', 'the sigil is only the first world');
}
{
  // the director's state is read every frame: plain fields only (one accessor in it and the engine keeps the whole object in a slow form)
  const S = makeDirector(REG, { seed: 5, index: 0 }).S;
  for (const key of Object.keys(S)) assert.ok('value' in Object.getOwnPropertyDescriptor(S, key), `S.${key} is a plain field`);
}
for (const aspect of [9 / 16, 16 / 9]) {
  for (const dt of [1 / 144, 1 / 60, 1 / 30, 1 / 15]) {
    const inp = inputs({ aspect });
    const diag = Math.hypot(aspect, 1);
    let prevIn = null, prevR = null, prevW = 0, prevRadius = 0, dives = 0, maxU = 0;
    run(11, Math.round((DOOR + 2.5 * LAP) / dt), dt, inp, (S) => {
      finite(S.E, 'E'); finite(S.R, 'R'); finite(S.camOut, 'camOut'); finite(S.camIn, 'camIn'); finite(S.win, 'win');
      assert.ok(S.u >= 0 && S.u < 1, 'u stays in [0, 1)');
      assert.ok(S.w >= 0 && S.w <= 1, 'w stays in [0, 1]');
      assert.ok(S.discOut > 0 && S.discIn > 0, 'window sizes are positive');
      if (S.switched) {
        dives++;
        // the nested world's camera, one step ago, is this world's camera now
        const rel = Math.abs(S.camOut[2] - prevIn[2]) / prevIn[2];
        assert.ok(rel < 0.03, `camera scale carries through the dive (dt ${dt.toFixed(4)}: off by ${(rel * 100).toFixed(2)}%)`);
        assert.ok(Math.abs(S.camOut[0] - prevIn[0]) < 0.03 && Math.abs(S.camOut[1] - prevIn[1]) < 0.03, 'camera centre carries through the dive');
        // …and it was already covering the whole frame
        assert.ok(prevRadius > diag * 1.05, `the window had outgrown the frame before the switch (${prevRadius.toFixed(2)} vs ${diag.toFixed(2)})`);
        assert.ok(prevW > 0.93, `the dive was complete (${prevW.toFixed(3)})`);
        // the events the nested world was drawn with are the ones it wakes with
        // (slots driven by the running clock may have moved one step on)
        let same = 0;
        for (let i = 0; i < NP; i++) if (Math.abs(S.E[i] - prevR[i]) < 0.02 + 0.5 * dt) same++;
        assert.ok(same >= NP - 1, `the world wakes as it was seen through the window (${NP - same} slots jumped)`);
      } else if (S.w > 0 && prevW > 0 && S.w >= prevW) {
        assert.ok(S.win[2] >= prevRadius * 0.999, 'the window only grows during a dive');
        assert.ok(S.win[2] / S.camOut[2] < FLOW_REST[0], 'the window lies where the world around it is at rest');
      }
      prevIn = Float32Array.from(S.camIn); prevR = Float32Array.from(S.R); prevW = S.w; prevRadius = S.win[2];
      maxU = Math.max(maxU, S.u);
    });
    assert.ok(dives >= 3, `dives happen at dt ${dt.toFixed(4)} (${dives})`);
  }
}

// ── where the figure is: its anchor and reach on screen follow the dive and never jump ──
// (with a stand-in whose figure sits off-centre and is half the size, so that
// every other dive has somewhere to go)
{
  const reg = { ...REG, twin: { ...REG.twin, anchor: [0.30, 0.22], reach: 0.5 } };
  const onScreen = (desc, cam) => { const an = desc.anchor || [0, 0]; return [cam[0] + an[0] * cam[2], cam[1] + an[1] * cam[2]]; };
  for (const aspect of [9 / 16, 16 / 9]) {
    for (const dt of [1 / 144, 1 / 60, 1 / 30, 1 / 15]) {
      const inp = inputs({ aspect });
      const d = makeDirector(reg, { seed: 11, index: 0 });
      let prev = null, prevNext = null, prevW = 0, dives = 0, path = 0;
      for (let i = 0; i < Math.round((DOOR + 2.5 * LAP) / dt); i++) {
        const S = d.step(dt, inp);
        finite(S.anchor, 'anchor');
        assert.ok(Number.isFinite(S.reach) && S.reach > 0, 'reach is positive');
        if (S.w === 0) {
          // at rest: the world's own anchor and reach, through its camera
          const own = onScreen(S.cur.desc, S.camOut);
          assert.ok(Math.hypot(S.anchor[0] - own[0], S.anchor[1] - own[1]) < 1e-6, 'at rest the anchor is the world\'s own');
          assert.ok(Math.abs(S.reach - (S.cur.desc.reach || 1) * S.camOut[2]) < 1e-6, 'at rest the reach is the world\'s own');
        }
        if (prev) {
          // never a jump: not on the way down, not at the switch (where the camera itself may be a few hundredths off at long steps)
          const step = Math.hypot(S.anchor[0] - prev[0], S.anchor[1] - prev[1]);
          const most = 2.5 * dt + (S.switched ? 0.03 : 0.002);
          assert.ok(step < most, `the anchor glides (moved ${step.toFixed(4)} in one step of ${dt.toFixed(4)} s${S.switched ? ', at the switch' : ''}, w ${S.w.toFixed(3)})`);
          const grow = Math.abs(Math.log(S.reach / prev[2]));
          assert.ok(grow < 2.5 * dt + (S.switched ? 0.03 : 0.002), `the reach glides (x${Math.exp(grow).toFixed(4)} in one step of ${dt.toFixed(4)} s, w ${S.w.toFixed(3)})`);
          path += step;
        }
        if (S.switched) {
          dives++;
          // at the bottom of the dive the anchor was already on the next world's own
          assert.ok(Math.hypot(prev[0] - prevNext[0], prev[1] - prevNext[1]) < 1e-6, 'the dive ends with the anchor on the next figure');
          assert.ok(prevW > 0.93, 'the dive was complete');
        }
        prev = [S.anchor[0], S.anchor[1], S.reach];
        prevNext = onScreen(S.nxt.desc, S.camIn);
        prevW = S.w;
      }
      assert.ok(dives >= 3 && path > 0.5, `the anchor had dives to follow at dt ${dt.toFixed(4)} (${dives} dives, ${path.toFixed(2)} travelled)`);
    }
  }
}

// ── the opening: the sigil's lotus unfolds as it wakes, whatever the seed ──
for (let seed = 1; seed <= 40; seed++) {
  const d = makeDirector(WORLDS, { seed, index: 0 }), inp = inputs({ ready: () => false });
  const S = d.step(1 / 60, inp);
  assert.ok(S.cur.type === 'sigil' && S.E[3] < 0.02, `seed ${seed}: the lotus is closed on the first frame (${S.E[3].toFixed(2)})`);
  let prev = S.E[3];
  for (let i = 0; i < 60 * 8; i++) { d.step(1 / 60, inp); assert.ok(S.E[3] >= prev && S.E[3] - prev < 0.05, `seed ${seed}: …and opens without a jump`); prev = S.E[3]; }
  assert.ok(prev > 0.99, `seed ${seed}: …all the way (${prev.toFixed(2)})`);
}

// ── a world's clock is its own: it stays small however long the night runs ──
{
  let worst = 0, least = Infinity;
  const timed = Object.fromEntries(Object.entries(REG).map(([id, w]) => [id, {
    ...w, events(c, e) { if (c.t > worst) worst = c.t; if (c.t < least) least = c.t; return w.events(c, e); },
  }]));
  const d = makeDirector(timed, { seed: 3, index: 0 });
  const inp = inputs();
  for (let i = 0; i < 20 * 60 * 20; i++) d.step(1 / 20, inp);          // twenty minutes
  assert.ok(d.S.t > 600, `the night is long (${d.S.t.toFixed(0)} s on the clock)`);
  assert.ok(least >= 0 && worst < 400, `no world's own clock runs far (${least.toFixed(1)} .. ${worst.toFixed(1)} s)`);
}

// ── the nested world is a whole world at 1/ZOOM ──
{
  const S = makeDirector(WORLDS, { seed: 3, index: 0 }).step(1 / 60, inputs());
  assert.ok(Math.abs(S.camIn[2] * ZOOM - S.camOut[2]) < 1e-3 * S.camOut[2], 'inner camera = outer / ZOOM');
  assert.equal(S.w, 0, 'no dive at the start');
  assert.equal(S.cur.type, 'sigil', 'the sigil comes first');
}

// ── a world whose shader is not ready is waited for at the brink, never dived into ──
{
  let allow = false;
  const inp = inputs({ ready: (t) => t === 'sigil' || allow });
  let maxU = 0, switched = 0;
  const memory = { seed: 9, index: 0 };
  const d = makeDirector(REG, memory);
  for (let i = 0; i < 60 * 20; i++) { const S = d.step(1 / 60, inp); maxU = Math.max(maxU, S.u); if (S.switched) switched++; assert.equal(S.drawInner, false, 'nothing unready is drawn'); }
  assert.equal(switched, 0, 'no dive while the next world is not ready');
  assert.ok(maxU <= WORLDS.sigil.diveAt + 1e-9, 'the wait is at the brink');
  allow = true;
  for (let i = 0; i < 60 * (WORLDS.sigil.diveSec + 1) && !switched; i++) if (d.step(1 / 60, inp).switched) switched++;
  assert.equal(switched, 1, 'the dive goes as soon as it can');
}

// ── a world that can never be drawn is replaced by one that can ──
{
  const dead = regJourney[0];
  const inp = inputs({ mode: dead, ready: (t) => t !== dead, usable: (t) => t !== dead });
  const seen = new Set();
  run(4, 60 * (DOOR + 2 * LAP), 1 / 60, inp, (S) => { seen.add(S.cur.type); });
  assert.ok(!seen.has(dead), 'a failed world is never entered');
  assert.ok(seen.size >= 2, 'the journey carries on without it');
  // the same when its shader just never finishes: after a wait, another is taken
  const slow = inputs({ mode: dead, ready: (t) => t !== dead });
  const seen2 = new Set();
  run(4, 60 * (DOOR + 2 * LAP), 1 / 60, slow, (S) => { seen2.add(S.cur.type); });
  assert.ok(!seen2.has(dead) && seen2.size >= 2, 'a world that never becomes ready is passed over');
}

// ── held (auto dive off): the world lives without leaving; "dive now" still dives ──
{
  const inp = inputs({ auto: false });
  const memory = { seed: 2, index: 0 };
  const d = makeDirector(WORLDS, memory);
  let switched = 0;
  for (let i = 0; i < 60 * (DOOR + 3); i++) if (d.step(1 / 60, inp).switched) switched++;
  assert.equal(switched, 1, 'only the sigil is left without being asked');
  const type = d.S.cur.type;
  let lo = 1, hi = 0;
  for (let i = 0; i < 60 * 180; i++) { const S = d.step(1 / 60, inp); if (S.switched) switched++; lo = Math.min(lo, S.u); hi = Math.max(hi, S.u); }
  assert.equal(switched, 1, 'a held world is not left');
  assert.ok(hi < WORLDS[type].diveAt - 0.05 && hi - lo > 0.2, `a held world still lives (u ${lo.toFixed(2)}..${hi.toFixed(2)})`);
  // nothing about holding or turning may jump: one frame never moves the life far
  {
    const inp2 = inputs({ auto: true, pace: 2.5 });
    const d2 = makeDirector(REG, { seed: 2, index: 0 });
    let prevU = 0, worst = 0;
    for (let i = 0; i < 60 * 300; i++) {
      // the performer flicks auto dive on and off at awkward moments
      inp2.auto = Math.floor(i / 97) % 2 === 0;
      const S = d2.step(1 / 60, inp2);
      if (!S.switched) worst = Math.max(worst, Math.abs(S.u - prevU));
      prevU = S.u;
    }
    assert.ok(worst < 0.02, `the life phase never jumps when auto dive is flicked (${worst.toFixed(4)} in a frame)`);
  }
  d.dive();
  let steps = 0;
  while (switched < 2 && steps < 60 * 2 * FALL) { if (d.step(1 / 60, inp).switched) switched++; steps++; }
  assert.equal(switched, 2, 'dive now dives');
  assert.ok(steps / 60 < FALL + 3.5, `…promptly (${(steps / 60).toFixed(1)} s)`);
}
{
  // pressed as a dive lands, with the next world already filling the frame, it is that world the performer means
  for (let seed = 1; seed <= 6; seed++) {
    for (const w of [0.92, 0.98]) {
      const inp = inputs({ auto: false }), memory = { seed, index: 0 }, d = makeDirector(WORLDS, memory);
      const until = (done, most) => { let i = 0; while (!done() && i++ < 60 * most) d.step(1 / 60, inp); return i / 60; };
      until(() => memory.index === 1, 2 * DOOR); until(() => false, 4);
      d.dive(); until(() => d.S.diving && d.S.w > w, 2 * FALL);
      assert.equal(memory.index, 1, 'the dive has not landed yet');
      d.dive(); until(() => memory.index === 2, FALL);
      const took = until(() => memory.index === 3, 2 * FALL);
      assert.ok(memory.index === 3 && took < FALL + 2, `pressed again as the dive lands, it dives once more (seed ${seed}, at ${w}: ${took.toFixed(1)} s)`);
      until(() => memory.index === 4, 1.5 * LAP);
      assert.equal(memory.index, 3, '…once');
    }
  }
}

// ── "dive now" in the middle of a life: the world lets go of its set-piece, it does not play it through in a blink ──
for (const type of journey) {
  // (the deity's crowns and wheels leave less room on a screen that is nearly square: there it comes home from further out)
  for (const aspect of type === 'deity' ? [9 / 16, 3 / 4, 1, 16 / 9] : [9 / 16, 16 / 9]) {
    const inp = inputs({ mode: type, aspect });
    const d = makeDirector(WORLDS, { seed: 31, index: 0 });
    const S = d.S;
    // a press at each of five moments of every kind of life the world has (its kinds
    // come round in turn): before the large things, among them and after
    const moments = [0.10, 0.30, 0.45, 0.60, 0.70], kinds = WORLDS[type].kinds || 3;
    const presses = moments.length * kinds, met = new Set();
    let pressed = 0, n = 0, quick = 0, slow = 0;
    while (pressed < presses && n++ < 60 * 60 * presses) {
      d.step(1 / 60, inp);
      if (S.cur.type !== type || S.diving || S.hurry || S.u < moments[Math.floor(pressed / kinds)] * S.cur.desc.diveAt / 0.8) continue;
      met.add(`${S.cur.kind}@${Math.floor(pressed / kinds)}`);
      // where the camera stands, and how far the set-piece has it from its plain framing
      const pressScale = S.camOut[2], kind = S.cur.kind, u0 = S.u;
      d.dive();
      let far = 0, zoom = 0, prev = pressScale, steps = 0, restScale = pressScale, flick = 0, flicked = -1, gone = 0;
      const path = [pressScale], was = Float32Array.from(S.E);
      while (!S.diving && steps++ < 60 * 12) {
        d.step(1 / 60, inp);
        if (S.diving) break;
        if (!gone && S.piece < 0.05) gone = steps / 60;
        for (let i = 0; i < NP; i++) { const x = Math.abs(S.E[i] - was[i]); if (x > flick) { flick = x; flicked = i; } }
        was.set(S.E);
        path.push(S.camOut[2]);
        zoom = Math.max(zoom, Math.abs(Math.log(S.camOut[2] / prev)));
        prev = S.camOut[2];
      }
      restScale = path[path.length - 1];
      for (const v of path) far = Math.max(far, Math.abs(v - restScale));
      assert.ok(S.diving && steps / 60 < 5.4, `${type}: "dive now" at u=${u0.toFixed(2)} is answered (${(steps / 60).toFixed(2)} s)`);
      // the camera only ever comes home: it is never taken further out than it was when the key was pressed
      assert.ok(far <= Math.abs(pressScale - restScale) + 0.012 * restScale, `${type} kind ${kind}: hurried at u=${u0.toFixed(2)} the camera goes straight to the dive (strayed ${(far / restScale * 100).toFixed(1)}% against ${(Math.abs(pressScale - restScale) / restScale * 100).toFixed(1)}% at the press, aspect ${aspect.toFixed(2)})`);
      assert.ok(zoom < (aspect > 0.7 && aspect < 1.3 ? 1.1 : 0.7) / 60, `${type} kind ${kind}: …and not much faster than it dives (it grows ×${Math.exp(zoom * 60).toFixed(1)} a second at the most)`);
      assert.ok(S.piece < 0.05, `${type}: the set-piece has been let go of by the time the dive begins (${S.piece.toFixed(3)})`);
      // …and nothing it is told moves in a flick on the way (what was put away for a split comes back as gently as it left)
      assert.ok(flick < 0.18, `${type} kind ${kind}: hurried at u=${u0.toFixed(2)}, no slot is thrown (slot ${flicked} moved ${flick.toFixed(3)} in one frame)`);
      // how long the letting go takes goes by how much there is to let go of
      const out = Math.abs(Math.log(pressScale / restScale));
      assert.ok(gone > 0.4 && gone < 4.2, `${type} kind ${kind}: letting go takes four seconds at most (${gone.toFixed(2)} s)`);
      if (out < 0.02) { quick++; assert.ok(gone < 0.55, `${type} kind ${kind}: with the camera at home there is little to let go of, and it is quick (${gone.toFixed(2)} s at u=${u0.toFixed(2)})`); }
      if (out > 1.0) { slow++; assert.ok(gone > 3, `${type} kind ${kind}: from far out the camera is given time to come home (${gone.toFixed(2)} s at u=${u0.toFixed(2)})`); }
      pressed++;
    }
    assert.equal(pressed, presses, `${type}: every press was made`);
    assert.equal(met.size, presses, `${type}: every kind of life was hurried at every one of the moments`);
    assert.ok(quick > 0, `${type}: some presses found the camera at home`);
    if (type === 'deity') assert.ok(slow > 0, 'deity: some presses found the camera far out');
  }
}
{
  // letting go and taking up again are eased, and a world that is not hurried shows its whole set-piece
  const inp = inputs();
  const d = makeDirector(REG, { seed: 12, index: 0 });
  let step = 0, low = 1;
  for (let i = 0; i < 60 * 60; i++) {
    if (i === 60 * 14) d.dive();
    const before = d.S.piece;
    d.step(1 / 60, inp);
    step = Math.max(step, Math.abs(d.S.piece - before));
    if (i < 60 * 14) assert.equal(d.S.piece, 1, 'unhurried, the set-piece is whole');
    low = Math.min(low, d.S.piece);
  }
  assert.ok(low < 0.01 && d.S.piece > 0.99 && step < 0.06, `the set-piece is let go and taken up again without a step (${step.toFixed(3)} in one frame)`);
}
{
  // only the world that is hurried lets go: the one seen through its window is not in a hurry
  const told = (id) => ({ ...WORLDS.sigil, id, diveAt: 0.5, lifeSec: 20, events(c, e) { e.fill(0); e[5] = c.piece; return e; } });
  const memory = { seed: 5, index: 0 };
  const d = makeDirector({ sigil: WORLDS.sigil, a: told('a'), b: told('b') }, memory);
  const inp = inputs();
  let outer = 1, inner = 1, pressed = false;
  for (let i = 0; i < 60 * (DOOR + 2 * LAP) && memory.index < 3; i++) {
    d.step(1 / 60, inp);
    if (d.S.cur.type === 'sigil') continue;
    if (!pressed && !d.S.diving && d.S.u > 0.1) { pressed = true; d.dive(); }
    outer = Math.min(outer, d.S.E[5]);
    inner = Math.min(inner, d.S.R[5]);
  }
  assert.ok(pressed && outer < 0.01 && inner === 1, `a hurried world lets go of its set-piece (${outer.toFixed(3)}), the world in its window does not (${inner})`);
}

// ── choosing a world arrives by a dive; choosing a colour by an ease ──
for (const when of ['at rest', 'mid-dive']) {
  const inp = inputs({ auto: when === 'mid-dive', mode: regJourney[0] });
  const d = makeDirector(REG, { seed: 21, index: 0 });
  for (let i = 0; i < 60 * (DOOR + 3); i++) d.step(1 / 60, inp);
  if (when === 'mid-dive') { let n = 0; while (!d.S.diving && n++ < 60 * 2 * LAP) d.step(1 / 60, inp); assert.ok(d.S.diving, 'reached a dive'); }
  const want = regJourney[regJourney.length - 1];
  const inWindow = d.S.nxt.type;
  inp.mode = want;
  inp.auto = false;
  let steps = 0, arrived = false, firstSwitch = null;
  while (!arrived && steps < 60 * 3 * LAP) {
    const S = d.step(1 / 60, inp); steps++;
    if (S.switched) { if (firstSwitch === null) firstSwitch = S.cur.type; if (S.cur.type === want) arrived = true; }
  }
  assert.ok(arrived, `asking for "${want}" ${when} dives into it`);
  if (when === 'mid-dive') assert.equal(firstSwitch, inWindow, 'a dive under way lands where it was heading');
  assert.ok(steps / 60 < (when === 'mid-dive' ? 2 : 1) * (FALL + 5.4), `…without waiting out a whole life (${(steps / 60).toFixed(1)} s)`);
}
{
  const inp = inputs({ auto: false, palette: 'drift' });
  const d = makeDirector(WORLDS, { seed: 8, index: 0 });
  for (let i = 0; i < 60 * (DOOR + 3); i++) d.step(1 / 60, inp);
  const other = PALETTE_IDS.find((id) => id !== d.S.cur.palId);
  inp.palette = other;
  const before = Float32Array.from(d.S.cur.pal);
  d.step(1 / 60, inp);
  let jump = 0;
  for (let i = 0; i < 24; i++) jump = Math.max(jump, Math.abs(d.S.cur.pal[i] - before[i]));
  assert.ok(jump < 0.05, `a new palette does not snap (${jump.toFixed(3)} in one frame)`);
  for (let i = 0; i < 60 * 8; i++) d.step(1 / 60, inp);
  let off = 0;
  for (let i = 0; i < 24; i++) off = Math.max(off, Math.abs(d.S.cur.pal[i] - PALETTES[other][i]));
  assert.ok(off < 0.02, 'it eases all the way there');
}

{
  // …and letting the colour go again ("drift") gives every world its own back, as gently
  const inp = inputs({ auto: false, palette: 'drift' });
  const d = makeDirector(WORLDS, { seed: 8, index: 0 });
  for (let i = 0; i < 60 * (DOOR + 3); i++) d.step(1 / 60, inp);
  const own = d.S.cur.palId, ownNext = d.S.nxt.palId;
  const other = PALETTE_IDS.find((id) => id !== own && id !== ownNext);
  inp.palette = other;
  for (let i = 0; i < 60 * 8; i++) d.step(1 / 60, inp);
  assert.ok(d.S.cur.palId === other && d.S.nxt.palId === other, 'a chosen colour is worn by the world ahead as well');
  inp.palette = 'drift';
  let jump = 0;
  const before = new Float32Array(24);
  for (let i = 0; i < 60 * 8; i++) {
    before.set(d.S.cur.pal);
    d.step(1 / 60, inp);
    for (let k = 0; k < 24; k++) jump = Math.max(jump, Math.abs(d.S.cur.pal[k] - before[k]));
  }
  assert.ok(d.S.cur.palId === own && d.S.nxt.palId === ownNext, 'back on "drift" each world wears its own colours again, the one on screen too');
  let off = 0;
  for (let k = 0; k < 24; k++) off = Math.max(off, Math.abs(d.S.cur.pal[k] - PALETTES[own][k]));
  assert.ok(off < 0.02 && jump < 0.05, `…eased, not snapped (${jump.toFixed(3)} in one frame, ${off.toFixed(3)} left)`);
  // a name that is no palette (or one inherited from Object) is "drift"
  for (const odd of ['constructor', 'toString', '', undefined, 7]) { inp.palette = odd; d.step(1 / 60, inp); assert.equal(d.S.cur.palId, own, `"${odd}" is not a colour`); }
}

// ── a bad number from outside costs a frame at most: nothing it touched stays poisoned ──
{
  const o = brainOut({ beatConf: 1, period: 60 / 126, beatCount: 0, bar: 0, barPhase: 0, build: 0, drop: false, dropEnv: 0, calm: 0 });
  const inp = inputs({ o });
  const d = makeDirector(REG, { seed: 4, index: 0 });
  for (let i = 0; i < 60 * 10; i++) d.step(1 / 60, inp);
  for (const bad of [NaN, Infinity, -Infinity, undefined, null, 'x', -3, 1e30]) {
    for (const key of ['energy', 'kickEnv', 'bass', 'mids', 'highs', 'build', 'dropEnv', 'calm', 'on', 'beatConf', 'period', 'barPhase']) {
      const good = o[key];
      o[key] = bad; d.step(1 / 60, inp); o[key] = good;
    }
    inp.pace = bad; d.step(1 / 60, inp); inp.pace = 1;
    d.step(bad, inp);
  }
  const S = d.S;
  for (const key of ['t', 'u', 'vel', 'w', 'diveRate', 'grip', 'piece', 'build', 'drop', 'kick', 'bass', 'mids', 'highs', 'swell', 'ring', 'discOut', 'discIn']) assert.ok(Number.isFinite(S[key]), `S.${key} is still a number (${S[key]})`);
  assert.ok(S.t < 600, `…and no time was invented (${S.t.toFixed(1)} s on the clock)`);
  let moved = 0;
  for (let i = 0; i < 60 * (DOOR + 2.5 * LAP); i++) { if (d.step(1 / 60, inp).switched) moved++; finite(S.E, 'E'); finite(S.camOut, 'camOut'); finite(S.win, 'win'); }
  assert.ok(moved >= 2, `the journey goes on afterwards (${moved} dives)`);
}

// ── a new seed starts its journey at the beginning, whenever it is chosen ──
{
  const fresh = [];
  { const d = makeDirector(REG, { seed: 6, index: 0 }); const inp = inputs(); for (let i = 0; i < 60 * (DOOR + 3 * LAP) && fresh.length < 3; i++) { const S = d.step(1 / 60, inp); if (S.switched) fresh.push(`${S.cur.type}/${S.cur.seed}/${S.cur.kind}`); } }
  assert.ok(fresh.length === 3 && fresh[0].split('/')[1] === '6000', 'a journey begins with its first world');
  for (const when of ['at rest', 'mid-dive', 'on the landing frame', 'before the first frame']) {
    const memory = { seed: 5, index: 0 };
    const d = makeDirector(REG, memory);
    const inp = inputs();
    const entered = [];
    const step = () => { const S = d.step(1 / 60, inp); if (S.switched) entered.push(`${S.cur.type}/${S.cur.seed}/${S.cur.kind}`); return S; };
    let inWindow = '';
    if (when === 'before the first frame') { memory.index = 7; memory.visits[regJourney[0]] = 5; }     // (where an earlier visit, on another seed, had left it)
    else {
      for (let i = 0; i < 60 * (DOOR + 1.3 * LAP); i++) step();       // a few worlds in
      let n = 0;
      if (when === 'at rest') while (d.S.diving && n++ < 60 * 2 * LAP) step();
      else if (when === 'mid-dive') while (!(d.S.diving && d.S.w > 0.3) && n++ < 60 * 2 * LAP) step();
      else while (!(d.S.diving && d.S.u + d.S.diveRate / 60 >= 1) && n++ < 60 * 2 * LAP) step();
      assert.ok(n < 60 * 2 * LAP, `reached "${when}"`);
      if (when !== 'at rest') inWindow = `${d.S.nxt.type}/${d.S.nxt.seed}/${d.S.nxt.kind}`;
    }
    memory.seed = 6;
    d.redeal();
    entered.length = 0;
    for (let i = 0; i < 60 * 5 * LAP && entered.length < 4; i++) step();
    // (a dive under way lands where it was heading; the new journey follows, from its first world)
    if (inWindow) assert.equal(entered.shift(), inWindow, `a new seed ${when} lets the dive under way land`);
    assert.deepEqual(entered.slice(0, 3), fresh, `a new seed chosen ${when} starts its journey at the beginning`);
  }
}

// ── the journey goes round, and set-pieces take turns, per kind of world ──
{
  const light = (id, over = {}) => ({ ...WORLDS.sigil, id, diveAt: 0.5, lifeSec: 1.1, diveSec: 2.6, kinds: 3, ...over });
  const registries = {
    'three kinds of world': { sigil: WORLDS.sigil, a: light('a'), b: light('b'), c: light('c') },
    'one of them with a single face and two set-pieces': { sigil: WORLDS.sigil, a: light('a', { single: true, kinds: 2 }), b: light('b', { kinds: 4 }), c: light('c') },
    'two kinds of world with two set-pieces each': { sigil: WORLDS.sigil, a: light('a', { kinds: 2 }), b: light('b', { kinds: 2 }) },
    'five kinds of world, one of them at the door': { sigil: WORLDS.sigil, a: light('a'), b: light('b'), c: light('c', { opens: true, single: true }), d: light('d'), e: light('e', { kinds: 5 }) },
    'two kinds of world, one of them at the door': { sigil: WORLDS.sigil, a: light('a'), b: light('b', { opens: true }) },
  };
  const orders = new Set();
  for (const [label, reg] of Object.entries(registries)) {
    const kindsOfWorld = Object.keys(reg).filter((id) => id !== 'sigil');
    const door = kindsOfWorld.find((id) => reg[id].opens);
    const doorAt = new Set();
    for (const flaky of [false, true]) {
      for (let seed = 1; seed <= 6; seed++) {
        let n = 0;
        // (flaky: world b's shader is not there for a third of the time, so the journey has to go round it)
        const inp = inputs({ pace: 4, ready: (type) => !(flaky && type === 'b' && n % 1200 < 400) });
        const d = makeDirector(reg, { seed, index: 0 });
        const turns = {}, went = [];
        let prev = null, landings = 0;
        while (landings < 90 && n++ < 2e5) {
          const S = d.step(1 / 30, inp);
          if (!S.switched) continue;
          landings++;
          const { type, kind } = S.cur, kinds = reg[type].kinds;
          went.push(type);
          if (prev) {
            assert.ok(!(prev.type === type && reg[type].single), `${label}: a world with one face never follows itself`);
            assert.ok(!(prev.type === type && prev.kind === kind), `${label}: never the same world and set-piece twice running`);
            // (with only two kinds of world, one may have to go again while the other is not there)
            if (!flaky || kindsOfWorld.length > 2) assert.notEqual(type, prev.type, `${label}: never the same kind of world twice running (seed ${seed}${flaky ? ', flaky' : ''})`);
          }
          const mine = turns[type] || (turns[type] = []);
          if (mine.length) assert.notEqual(kind, mine[mine.length - 1], `${label}: "${type}" never plays the set-piece of its last visit (seed ${seed}${flaky ? ', flaky' : ''})`);
          mine.push(kind);
          if (mine.length % kinds === 0) assert.equal(new Set(mine.slice(-kinds)).size, kinds, `${label}: "${type}" plays every one of its set-pieces once a round`);
          prev = { type, kind };
        }
        assert.equal(landings, 90, `${label}: the journey keeps moving`);
        if (flaky) continue;
        // every kind of world once a round…
        const per = kindsOfWorld.length;
        for (let r = 0; r + per <= went.length; r += per) {
          assert.equal(new Set(went.slice(r, r + per)).size, per, `${label}: every kind of world once a round (seed ${seed}, round ${r / per}: ${went.slice(r, r + per)})`);
        }
        // …the one that keeps the door first of all (and after that it takes its turn like any other)…
        if (door) {
          assert.equal(went[0], door, `${label}: the journey begins with the world that keeps the door (seed ${seed})`);
          for (let r = per; r + per <= went.length; r += per) doorAt.add(went.slice(r, r + per).indexOf(door));
        }
        if (per > 2) {
          orders.add(label + ':' + went.slice(0, per).join('')); orders.add(label + '>' + went.slice(per, 2 * per).join(''));
          // …and no two rounds alike for long: the order is drawn afresh each round
          const later = new Set();
          for (let r = per; r + per <= went.length; r += per) later.add(went.slice(r, r + per).join(''));
          assert.ok(later.size > 3, `${label}: each round has an order of its own (seed ${seed}: ${later.size} different ones)`);
        }
      }
    }
    // …in an order of the seed's own (not the registry's)
    if (kindsOfWorld.length > 2) {
      const mine = [...orders].filter((x) => x.startsWith(label));
      assert.ok(mine.length > 3, `${label}: the order is the seed's own (${mine.length} different rounds seen)`);
      if (door) assert.equal(doorAt.size, kindsOfWorld.length, `${label}: after the first round the door-keeper takes its turn anywhere in a round (${[...doorAt]})`);
    }
  }
  // the worlds as they ship: the mask keeps the door, and every world has had its turn four worlds in
  {
    const kindsOfWorld = Object.keys(WORLDS).filter((id) => id !== 'sigil');
    for (let seed = 1; seed <= 12; seed++) {
      const d = makeDirector(WORLDS, { seed, index: 0 });
      const inp = inputs({ pace: 4 });
      const went = [];
      for (let i = 0; i < 2e5 && went.length < 2 * kindsOfWorld.length; i++) { const S = d.step(1 / 30, inp); if (S.switched) went.push(S.cur.type); }
      assert.equal(went[0], 'mahakala', `the journey begins with the Mahākāla mask (seed ${seed}: ${went})`);
      assert.equal(new Set(went.slice(0, kindsOfWorld.length)).size, kindsOfWorld.length, `every world has had its turn ${kindsOfWorld.length} worlds in (seed ${seed}: ${went})`);
      for (let i = 1; i < went.length; i++) assert.notEqual(went[i], went[i - 1], `never the same kind of world twice running (seed ${seed}: ${went})`);
    }
  }
}

// ── a world that is late is waited for only while another could go in its place ──
{
  const light = (id, over = {}) => ({ ...WORLDS.sigil, id, diveAt: 0.5, lifeSec: 1.1, diveSec: 2.6, kinds: 3, ...over });
  const reg = { sigil: WORLDS.sigil, a: light('a'), b: light('b', { opens: true }), c: light('c') };
  // nothing is ready for the first twenty seconds (the shaders are building); then the door-keeper
  // is, two seconds after the others (its images are the last thing in)
  {
    let t = 0;
    const d = makeDirector(reg, { seed: 3, index: 0 });
    const inp = inputs({ ready: (type) => t > (type === 'b' ? 22 : 20) });
    let first = '', at = 0;
    for (let i = 0; i < 60 * 40 && !first; i++) { t += 1 / 60; const S = d.step(1 / 60, inp); if (S.switched) { first = S.cur.type; at = t; } }
    assert.equal(first, 'b', 'however long the opening waits for the worlds, it is the door-keeper it dives into');
    assert.ok(at > 22 && at < 22 + WORLDS.sigil.diveSec + 0.5, `…as soon as it can be drawn (${at.toFixed(1)} s)`);
  }
  // the door-keeper is the late one: the others can be drawn from the start, it only after eight seconds
  for (const [late, want, label] of [[3, 'b', 'a door-keeper three seconds late is waited for'], [8, 'a', 'one eight seconds late gives its turn away'], [Infinity, 'a', 'one that never comes gives its turn away']]) {
    let t = 0;
    const d = makeDirector(reg, { seed: 3, index: 0 });
    const inp = inputs({ ready: (type) => type !== 'b' || t > late });
    const went = [];
    let first = 0;
    for (let i = 0; i < 60 * (DOOR + 50) && went.length < 7; i++) { t += 1 / 60; const S = d.step(1 / 60, inp); if (S.switched) { went.push(S.cur.type); if (!first) first = t; } }
    assert.equal(went[0], want, `${label} (${went})`);
    assert.ok(first < WORLDS.sigil.lifeSec + 5 + WORLDS.sigil.diveSec + 0.5, `${label}: the opening is held five seconds at the most (${first.toFixed(1)} s)`);
    for (let i = 1; i < went.length; i++) assert.notEqual(went[i], went[i - 1], `${label}: never the same kind of world twice running (${went})`);
    if (late === 8) assert.ok(went.includes('b'), `once it is there it takes its turns (${went})`);
    if (late === Infinity) assert.ok(!went.includes('b') && went.length === 7, `the journey goes on without it (${went})`);
  }
}

// ── with a beat grid, dives keep time: off on a bar line, down on a bar line ──
// A stand-in for the ears: a steady grid at `bpm`, plus whatever `shape(t, o)` adds.
function gridRun(bpm, seconds, dt, shape, onStep, over = {}) {
  const o = brainOut({ beatConf: 1, period: 60 / bpm, beatCount: 0, bar: 0, barPhase: 0, build: 0, drop: false, dropEnv: 0, calm: 0 });
  const inp = inputs({ o, ...over });
  const d = makeDirector(REG, { seed: 9, index: 0 });
  const bar = 4 * 60 / bpm;
  let t = 0;
  for (let i = 0; i < seconds / dt; i++) {
    t += dt;
    const beats = t * bpm / 60;
    o.beatCount = Math.floor(beats);
    o.bar = Math.floor(beats / 4);
    o.barPhase = beats / 4 - o.bar;
    o.drop = false;
    if (shape) shape(t, o, inp, d.S, d);
    const wasDiving = d.S.diving, wasType = d.S.cur.type;
    const S = d.step(dt, inp);
    onStep(S, t, bar, wasDiving, wasType, o);
  }
}
for (const bpm of [92, 126, 150, 174]) {
  for (const dt of [1 / 144, 1 / 60, 1 / 30]) {
    let starts = 0, lands = 0;
    gridRun(bpm, DOOR + 3.4 * LAP, dt, null, (S, t, bar, wasDiving, wasType) => {
      const off = (x) => { const f = (x / bar) % 1; return Math.min(f, 1 - f) * bar; };     // seconds from the nearest bar line
      if (S.diving && !wasDiving && wasType !== 'sigil') {
        starts++;
        assert.ok(off(t) < dt * 1.01 + 1e-6, `at ${bpm} bpm a dive begins on a bar line (off by ${off(t).toFixed(3)} s, dt ${dt.toFixed(4)})`);
      }
      if (S.switched && wasType !== 'sigil') {
        lands++;
        assert.ok(off(t) < dt * 2.01 + 1e-6, `at ${bpm} bpm a dive lands on a bar line (off by ${off(t).toFixed(3)} s, dt ${dt.toFixed(4)})`);
      }
    });
    assert.ok(starts >= 3 && lands >= 3, `at ${bpm} bpm the journey keeps moving (${starts} dives begun, ${lands} landed)`);
  }
}
{
  // How fast a zoom may go. At pace 1 a fall takes FALL seconds, to within half a bar where the music has bars (a drop's
  // begins further down, and takes as much less), and whatever sets it off the picture takes more than a second to grow
  // to twice its size, at its fastest: on the way down, and on the way home from a set-piece before it.
  const press = (t, o, inp, S, d) => { if (t % 31 < 1 / 60 && t > 15) d.dive(); };
  const drops = (t, o) => { const b = Math.floor(t * 126 / 240 + 1e-9), k = b % 12; o.build = k >= 6 ? (k - 5) / 6 : 0; o.drop = b > 0 && !k && o.barPhase < 126 / 240 / 60; };
  let seen = 0;
  for (const [bpm, shape] of [[0], [64], [76], [90], [100], [112], [126], [140], [174], [0, press], [126, press], [126, drops]]) {
    for (const aspect of [9 / 16, 16 / 9]) {
      const bar = bpm ? 240 / bpm : 0, what = `${bpm || 'no'} bpm${shape ? `, ${shape.name}` : ''}, aspect ${aspect.toFixed(2)}`;
      let from = -1, u0 = 0, was = 0;
      gridRun(bpm || 126, DOOR + 3.4 * LAP, 1 / 60, (t, o, inp, S, d) => { if (!bpm) o.beatConf = 0; if (shape) shape(t, o, inp, S, d); }, (S, t, _, wasDiving, wasType) => {
        const zoom = Math.log(S.camOut[2]), v = S.switched || !t ? 0 : (zoom - was) * 60, own = WORLDS[wasType] || WORLDS.deity;
        assert.ok(t < 0.1 || Math.abs(v) < Math.LN2, `at ${what} no zoom is a rush: ×${Math.exp(Math.abs(v)).toFixed(1)} a second at ${t.toFixed(1)} s (${wasType}, ${S.diving ? 'falling' : 'not falling'})`);
        was = zoom;
        if (S.diving && !wasDiving) { from = t; u0 = S.u; }
        if (S.switched) {
          const want = (own.diveSec || FALL) * (1 - u0) / (1 - own.diveAt);
          assert.ok(Math.abs(t - from - want) <= bar / 2 + 0.05, `at ${what} a fall takes as long as it should (${(t - from).toFixed(2)} s for ${want.toFixed(2)}, a bar is ${bar.toFixed(2)})`);
          if (wasType !== 'sigil') seen++;
        }
      }, { aspect });
    }
  }
  assert.ok(seen >= 60, `(${seen} falls)`);
}
for (const pace of [0.5, 1, 2]) {
  // the pace is the speed of a life; a fall goes by it a little less, and the worlds' own clock with its root
  for (const type of journey) {
    const d = makeDirector(WORLDS, { seed: 3, index: 0 }), inp = inputs({ mode: type, pace }), S = d.S;
    let t = 0, woke = 0, clock = 0, brink = 0, landed = 0;
    while (!landed && t < 200) {
      d.step(1 / 60, inp); t += 1 / 60;
      if (S.switched) { if (woke) landed = t; else { woke = t; clock = S.t; } }
      else if (woke && !brink && S.diving) { brink = t; clock = (S.t - clock) / (t - woke); }
    }
    const life = (WORLDS[type].lifeSec || LIFE) / pace, fall = (WORLDS[type].diveSec || FALL) / pace ** 0.75;
    assert.ok(Math.abs(brink - woke - life) < 0.02 * life && Math.abs(landed - brink - fall) < 0.05, `${type} at pace ${pace}: it lives ${life.toFixed(1)} s (${(brink - woke).toFixed(1)}) and falls ${fall.toFixed(1)} s (${(landed - brink).toFixed(1)})`);
    assert.ok(Math.abs(clock / Math.sqrt(pace) - clockAt(0.4)) < 0.01, `…its clock runs at ${clock.toFixed(3)} of a second a second`);
  }
}
for (const bpm of [0, 126]) {
  // the pace is the performer's in the middle of a fall too: it goes on at the new one, gathering or losing speed gently, and still lands on a
  // bar line. The music's own ups and downs (they move the pace as well) are no reason to aim for another bar.
  const fall = (change) => {
    let from = -1, took = 0, was = 0, jolt = 0, off = 0, slow = Infinity, fast = 0;
    gridRun(bpm || 126, DOOR + 2.6 * LAP, 1 / 60, (t, o, inp) => { if (!bpm) o.beatConf = 0; inp.pace = from > 0 && !took ? change(t - from) : 1; }, (S, t, bar, wasDiving, wasType) => {
      if (took || wasType === 'sigil') return;
      if (S.diving && !wasDiving) { from = t; was = S.diveRate; }
      if (S.diving) { jolt = Math.max(jolt, Math.abs(S.diveRate / was - 1)); was = S.diveRate; if (t > from + 1.5) { slow = Math.min(slow, was); fast = Math.max(fast, was); } }
      if (S.switched) { took = t - from; const f = (t / bar) % 1; off = Math.min(f, 1 - f) * bar; }
    });
    assert.ok(took > 0 && jolt < 0.06, `a fall whose pace is moved has no jolt in it (its speed changes by ${(100 * jolt).toFixed(1)}% in one frame at the most)`);
    if (bpm) assert.ok(off < 0.05, `…and lands on a bar line (off by ${off.toFixed(3)} s)`);
    return { took, wobble: fast / slow - 1 };
  };
  const even = fall(() => 1).took, half = bpm ? 120 / bpm : 0.02;
  for (const [to, part] of [[2.5, 0.25], [0.4, 0.25], [2.5, 0.5], [4, 0.08], [0.4, 0.62], [1.6, 0.66]]) {
    const at = part * FALL, { took } = fall((t) => (t < at ? 1 : to)), want = at + (even - at) / to ** 0.75;
    assert.ok(Math.abs(took - want) < half + 0.6, `the pace set to ${to} ${at.toFixed(1)} s into a fall is followed (${bpm || 'no'} bpm: it takes ${took.toFixed(1)} s in all for ${want.toFixed(1)}, and ${even.toFixed(1)} when nobody touches it)`);
  }
  // (…also where the length asked for lies half-way between two bar lines)
  for (const mean of [1.12, (FALL / (12.5 * 240 / 126)) ** (4 / 3)]) {
    const { wobble } = fall((t) => mean + 0.08 * Math.sin(t * 5));
    assert.ok(wobble < (bpm ? 0.02 : 0.10), `the music's swells do not shake a fall (${bpm || 'no'} bpm, round pace ${mean.toFixed(2)}: its speed goes up and down by ${(100 * wobble).toFixed(1)}%)`);
  }
}
{
  // a build winds the world up and holds it open at the brink; the drop lets it go
  let brinkAt = -1, diveAt = -1, dropAt = -1;
  gridRun(126, DOOR + 30, 1 / 60, (t, o) => {
    o.build = t > 6 ? 0.8 : 0;                             // a long build from before the first world's life…
    if (dropAt < 0 && t > DOOR + 12 && o.barPhase < 0.01) { o.drop = true; dropAt = t; }   // …and its drop, on a bar line
    if (dropAt > 0) o.build = 0;
  }, (S, t, bar, wasDiving, wasType) => {
    if (wasType === 'sigil' || S.cur.type === 'sigil') return;
    if (brinkAt < 0 && !S.diving && S.u >= S.cur.desc.diveAt) brinkAt = t;
    if (diveAt < 0 && S.diving && !wasDiving) diveAt = t;
  });
  assert.ok(brinkAt > 0 && brinkAt < DOOR + 7, `a build brings the world to the brink early (at ${brinkAt.toFixed(1)} s)`);
  assert.ok(dropAt > 0 && Math.abs(diveAt - dropAt) < 0.02, `the dive begins on the drop (drop ${dropAt.toFixed(2)} s, dive ${diveAt.toFixed(2)} s)`);
}
{
  // a breakdown of four bars, wherever it finds the world in its life: by its end the world stands at the brink,
  // its set-piece put away, leaning over; and the drop is answered on the very step it comes. Nothing on the way is
  // a jump: not the camera as it leans, not at the moment it is let go.
  let met = 0, asked = 0, leant = 0;
  for (const bpm of [100, 126, 150]) {
    for (let from = DOOR - 0.5; from < DOOR + 1.06 * LIFE; from += LIFE / 14.5) {
      // (the drop comes on the beat or, as often, a frame or two after the grid's)
      const bar = 4 * 60 / bpm, start = Math.ceil(from / bar) * bar, end = start + 4 * bar + (asked % 3) * 0.02;
      let dropped = false, answered = false, prev = 0, rest = 0;
      const was = new Float32Array(NP);
      gridRun(bpm, end + 0.2, 1 / 60, (t, o) => {
        const x = (t - start) / (end - start);
        o.build = x > 0 && t < end ? Math.min(1, 1.15 * x) : 0;
        o.drop = !dropped && t >= end;
        if (o.drop) { dropped = true; asked++; }
      }, (S, t, _, wasDiving, wasType, o) => {
        const zoom = Math.log(S.camOut[2]);
        if (prev && !S.switched && !wasDiving && wasType !== 'sigil') {
          assert.ok(Math.abs(zoom - prev) < 0.05, `the camera glides through a build and its drop (${(Math.abs(zoom - prev) * 100).toFixed(1)}% in one frame at ${t.toFixed(2)} s, ${bpm} bpm)`);
          if (S.diving) for (let i = 0; i < NP; i++) assert.ok(Math.abs(S.E[i] - was[i]) < 0.08, `…and so does what the world is told, as the drop lets it go (slot ${i} moved ${Math.abs(S.E[i] - was[i]).toFixed(3)} in one frame, ${wasType}, ${bpm} bpm)`);
        }
        prev = zoom; was.set(S.E);
        if (t > start && t < end && S.lean === 0 && !S.diving) rest = zoom;
        if (S.lean > 0 && !S.diving) leant = Math.max(leant, zoom - rest);
        if (o.drop && S.diving && !wasDiving) { answered = true; assert.ok(S.piece < 0.05 && S.u > S.cur.desc.diveAt + 0.01 && S.lean === 0, `the plunge begins from where the world leant (u ${S.u.toFixed(3)}, set-piece ${S.piece.toFixed(2)})`); }
      });
      if (answered) met++;
    }
  }
  assert.ok(met / asked > 0.9, `a drop after four bars of build finds the world at the brink (${met} of ${asked})`);
  assert.ok(leant > 0.2 && leant < 0.5, `as the tension climbs the camera is drawn in, by a third or so (${((Math.exp(leant) - 1) * 100).toFixed(0)}%)`);
}
{
  // a short build that comes to nothing (two bars without a kick, and it is back): the world had begun to let go of its
  // set-piece and takes it up again. The camera, half-way home, turns gently: it is never thrown back between two frames,
  // and goes out again hardly faster than it dives, however much of the set-piece has come up meanwhile
  let called = 0, rush = 0;
  for (const mode of journey) {
    for (const dt of [1 / 30, 1 / 60]) {
      for (let from = DOOR + 1.5; from < DOOR + 0.87 * LIFE; from += LIFE / 20) {
        for (const len of [0.5, 0.9, 1.3]) {
          let prev = null, went = 0;
          gridRun(126, from + len + 1.5, dt, (t, o) => { o.build = t > from && t < from + len ? 0.7 : 0; }, (S, t, _, wasDiving) => {
            const zoom = Math.log(S.camOut[2]), v = prev === null ? 0 : (zoom - prev) / dt;
            if (t > from && !S.diving && !wasDiving && v * went < 0) {
              assert.ok(Math.abs(v - went) < 0.42, `${mode}: a build of ${len} s from ${from.toFixed(1)} s comes to nothing, and the camera does not bounce (${went.toFixed(2)}, then ${v.toFixed(2)} e-folds a second from one frame to the next)`);
            }
            if (S.piece < 0.9) called++;
            if (t > from && !S.diving && !wasDiving && S.cur.type === mode && prev !== null) rush = Math.max(rush, Math.abs(v));
            went = v; prev = S.switched ? null : zoom;
          }, { mode });
        }
      }
    }
  }
  assert.ok(called > 1000, 'set-pieces were being let go of');
  assert.ok(rush < 0.8, `…and nothing rushes, in or out (×${Math.exp(rush).toFixed(2)} a second at the most)`);
}
{
  // another kind of world asked for while the camera leans over the brink: it straightens up, the world ahead is
  // dealt again, and that one is dived into; and the camera glides through all of it, on any screen
  let changed = 0;
  for (const aspect of [9 / 16, 16 / 9]) {
    for (const from of journey) {
      for (const to of journey) {
        if (from === to) continue;
        let at = -1, dealt = -1, arrived = false, prev = null, was = 0, lean = 0;
        gridRun(126, 2 * DOOR + LAP, 1 / 60, (t, o, inp, S) => {
          o.build = t > DOOR - 2 && !arrived ? Math.min(1, (t - DOOR + 2) / 6) : 0;
          if (at < 0 && S.cur.type === from && !S.diving && S.held > 5) { at = t; lean = S.lean; inp.mode = to; }
        }, (S, t, _, wasDiving) => {
          const cam = [Math.log(S.camOut[2]), S.camOut[0], S.camOut[1]], went = prev ? cam[0] - prev[0] : 0;
          if (prev && !S.diving && !wasDiving && at > 0) {
            // (no faster than a dive, and never at once: what tells a glide from a hop is how fast its speed may change)
            assert.ok(Math.abs(went) < 0.025 && Math.abs(went - was) < 0.006, `${from} → ${to}, aspect ${aspect.toFixed(2)}: the camera glides (${(100 * was).toFixed(2)}%, then ${(100 * went).toFixed(2)}% of zoom in one frame, ${(t - at).toFixed(2)} s after)`);
            assert.ok(Math.hypot(cam[1] - prev[1], cam[2] - prev[2]) < 0.012, `${from} → ${to}, aspect ${aspect.toFixed(2)}: …and does not hop (${Math.hypot(cam[1] - prev[1], cam[2] - prev[2]).toFixed(4)})`);
          }
          was = went;
          if (at > 0 && dealt < 0 && S.nxt.type === to) dealt = t - at;
          if (at > 0 && S.cur.type === to) arrived = true;
          prev = S.switched ? null : cam;                     // (a new world is seen at its own scale)
        }, { aspect, mode: from });
        assert.ok(at > 0 && lean > 0.02, `${from}: it leant when it was asked (${lean.toFixed(3)})`);
        assert.ok(dealt > 0.2 && dealt < 2, `${from} → ${to}: the other is dealt once the camera has straightened up (after ${dealt.toFixed(2)} s)`);
        assert.ok(arrived, `${from} → ${to}: and dived into`);
        changed++;
      }
    }
  }
  assert.ok(changed >= 24, `every kind of world to every other (${changed})`);
}
{
  // a dive aims for a bar line, and still lands on one when the bars move under it (a stall, a first drop)
  for (const shift of [-0.4, -0.2, 0.2, 0.4]) {
    const bpm = 126, bar = 4 * 60 / bpm;
    let begun = 0, at = Infinity, lands = 0;
    gridRun(bpm, DOOR + 2.4 * LAP, 1 / 60, (t, o) => {
      // (half a second into a dive the music is found to be `shift` seconds further on than was thought, or less far)
      const s = t > at + 0.5 ? shift : 0, b = (t + s) / bar;
      o.bar = Math.floor(b); o.barPhase = b - o.bar; o.beatCount = Math.floor(4 * b);
    }, (S, t, _, wasDiving, wasType, o) => {
      if (S.diving && !wasDiving && wasType !== 'sigil' && ++begun === 1) at = t;
      if (S.switched && wasType !== 'sigil') {
        lands++;
        const off = Math.min(o.barPhase, 1 - o.barPhase) * bar;
        assert.ok(off < 0.05, `a dive lands on a bar line though the bars moved by ${shift} s under it (off by ${off.toFixed(3)} s)`);
      }
    });
    assert.ok(lands >= 2, 'dives landed');
  }
  // …by as much as the ears ever move them (a first drop tells them where the bars are), in slow music and in fast:
  // it still lands on one, a little sooner or later, and never makes a rush of it
  for (const bpm of [80, 126, 174]) {
    for (const beats of [-6, -3, 3.5, 7]) {
      for (const after of [2, 9, 15]) {
        let from = -1, took = 0, slid = 0, off = 0, prev = null, most = 0;
        gridRun(bpm, DOOR + 1.6 * LAP, 1 / 60, (t, o) => {
          if (from > 0 && t > from + after && slid !== beats) slid = beats > 0 ? Math.min(beats, slid + 0.75 * bpm / 3600) : Math.max(beats, slid - 0.6 * bpm / 3600);
          const b = t * bpm / 60 + slid;
          o.bar = Math.floor(b / 4); o.barPhase = b / 4 - o.bar;
        }, (S, t, _, wasDiving, wasType, o) => {
          const zoom = Math.log(S.camOut[2]);
          if (S.diving && !wasDiving && wasType !== 'sigil' && from < 0) from = t;
          if (from > 0 && !took && S.diving && prev !== null) most = Math.max(most, (zoom - prev) * 60);
          if (S.switched && from > 0 && !took) { took = t - from; off = Math.min(o.barPhase, 1 - o.barPhase) * 240 / bpm; }
          prev = S.switched ? null : zoom;
        });
        const why = `the bars slide by ${beats} beats at ${bpm} bpm, ${after} s into a fall`;
        assert.ok(took > 0.8 * FALL && took < 1.3 * FALL && most < 0.6, `${why}: it takes ${took.toFixed(1)} s, and the picture grows ×${Math.exp(most).toFixed(2)} a second at the most`);
        if (after < 12) assert.ok(off < 0.05, `${why}: …and it lands on a bar line (off by ${off.toFixed(3)} s)`);
      }
    }
  }
}
{
  // the performer takes a world in hand that a build has leaning over its brink: it straightens up, it does not hop
  for (const mode of journey) {
    let at = -1, lean = 0, prev = null, was = 0, hop = 0;
    gridRun(126, DOOR + 24, 1 / 60, (t, o, inp, S) => {
      o.build = t > DOOR + 1 ? Math.min(0.95, (t - DOOR - 1) / 4) : 0;
      if (at < 0 && S.held > 4) { at = t; lean = S.lean; inp.auto = false; }
    }, (S, t) => {
      const zoom = Math.log(S.camOut[2]);
      const went = prev === null ? 0 : zoom - prev;
      if (at > 0 && t < at + 4) hop = Math.max(hop, Math.abs(went - was));
      was = went; prev = zoom;
    }, { mode });
    assert.ok(at > 0 && lean > 0.02 && hop < 0.006, `${mode}: auto dive switched off while it leans, the camera glides home (its speed changes by ${(100 * hop).toFixed(2)}% of zoom in one frame at the most)`);
  }
}
{
  // how long it is until the next dive is told as it is, wherever the world is in its life
  const inp = inputs({ pace: 1.3 }), d = makeDirector(WORLDS, { seed: 12, index: 0 }), said = [];
  let t = 0;
  do d.step(1 / 60, inp); while (d.S.cur.type === 'sigil');
  while (!d.S.diving && t < 2 * LAP) { said.push([t, d.S.left]); d.step(1 / 60, inp); t += 1 / 60; }
  assert.ok(said.length > 1000 && said.every(([at, left]) => Math.abs(at + left - t) < 0.1), 'the seconds left before a dive are what they turn out to be');
  d.step(1 / 60, inp);
  assert.equal(d.S.left, 0, '…none, once it is under way');
  while (!d.S.switched) d.step(1 / 60, inp);
  inp.auto = false; for (let i = 0; i < 60; i++) d.step(1 / 60, inp);
  assert.equal(d.S.left, Infinity, '…and it is not on its way in a world that is held');
}
{
  // the opening takes its time once: the quale made again (a look recalled, a turn of the auto-cycle) goes by it faster,
  // also when it is sent on another journey
  const memory = { seed: 3, index: 0 }, inp = inputs(), took = [];
  for (let again = 0; again < 3; again++) {
    const d = makeDirector(WORLDS, memory);
    let t = 0;
    if (again === 2) { memory.seed = 8; d.redeal(); }
    do { d.step(1 / 60, inp); t += 1 / 60; } while (d.S.cur.type === 'sigil' && t < 60);
    took.push(t);
  }
  assert.ok(Math.abs(took[0] - DOOR) < 0.1 && took[1] < 0.62 * DOOR && Math.abs(took[1] - took[2]) < 0.05, `the opening, and the opening again (${took.map((x) => x.toFixed(1))} s)`);
}
{
  // a build that never drops does not hold the journey for ever
  let diveAt = -1, brinkAt = -1;
  gridRun(126, DOOR + 24 + HOLD, 1 / 60, (t, o) => { o.build = 0.8; }, (S, t, bar, wasDiving, wasType) => {
    if (wasType === 'sigil' || S.cur.type === 'sigil') return;
    if (brinkAt < 0 && !S.diving && S.u >= S.cur.desc.diveAt) brinkAt = t;
    if (diveAt < 0 && S.diving && !wasDiving) diveAt = t;
  });
  assert.ok(diveAt > 0 && diveAt - brinkAt > HOLD - 1 && diveAt - brinkAt < HOLD + 4.5 + 2, `a build with no drop is given up on (held ${(diveAt - brinkAt).toFixed(1)} s)`);
  const bar = 4 * 60 / 126, f = (diveAt / bar) % 1;
  assert.ok(Math.min(f, 1 - f) * bar < 1 / 60 * 1.01 + 1e-6, '…and even then the world leaves on a bar line');
}
{
  // a hold starts afresh each time the world comes to the brink: the performer takes the world back from a long
  // build (auto dive off, the life walks back), lets it go again, and the build may hold it as long as before
  const o = brainOut({ beatConf: 1, period: 60 / 126, beatCount: 0, bar: 0, barPhase: 0, build: 0, drop: false, dropEnv: 0, calm: 0 });
  const inp = inputs({ o });
  const d = makeDirector(REG, { seed: 9, index: 0 });
  let t = 0, firstBrink = -1, backAt = -1, secondBrink = -1, diveAt = -1;
  for (let i = 0; i < 60 * (DOOR + 70 + HOLD) && diveAt < 0; i++) {
    t += 1 / 60;
    const beats = t * 126 / 60;
    o.beatCount = Math.floor(beats); o.bar = Math.floor(beats / 4); o.barPhase = beats / 4 - o.bar;
    o.build = t > 6 ? 0.8 : 0;
    if (firstBrink > 0 && backAt < 0 && t > firstBrink + 20) { inp.auto = false; backAt = t; }
    if (backAt > 0 && t > backAt + 3) inp.auto = true;
    const was = d.S.diving, wasType = d.S.cur.type;
    const S = d.step(1 / 60, inp);
    if (wasType === 'sigil' || S.cur.type === 'sigil') continue;
    const atBrink = !S.diving && S.u >= S.cur.desc.diveAt;
    if (firstBrink < 0 && atBrink) firstBrink = t;
    if (backAt > 0 && t > backAt + 3 && secondBrink < 0 && atBrink) secondBrink = t;
    if (S.diving && !was) diveAt = t;
  }
  assert.ok(firstBrink > 0 && backAt > 0 && secondBrink > backAt, 'the world was held, taken back, and let go again');
  assert.ok(diveAt - secondBrink > HOLD - 4, `a hold starts afresh each time the world comes to the brink (the second lasted ${(diveAt - secondBrink).toFixed(1)} s)`);
}
{
  // ears that claim a beat no music has (an endless bar, a vanishing one) are not followed: the journey keeps its own time
  for (const period of [Infinity, 1e6, 60, 1e-8, 0, -1, NaN]) {
    const o = brainOut({ beatConf: 1, period, beatCount: 0, bar: 0, barPhase: 0.5, build: 0, drop: false, dropEnv: 0, calm: 0 });
    const inp = inputs({ o });
    const d = makeDirector(REG, { seed: 9, index: 0 });
    let dives = 0, longest = 0, since = 0;
    for (let i = 0; i < 30 * (DOOR + 3.2 * LAP); i++) {
      const S = d.step(1 / 30, inp);
      since = S.diving ? since + 1 / 30 : 0;
      longest = Math.max(longest, since);
      if (S.switched) dives++;
    }
    assert.ok(dives >= 3 && Math.abs(longest - FALL) < 0.1, `a beat of ${period} s is no beat (${dives} dives, the longest ${longest.toFixed(1)} s)`);
  }
}
for (const bpm of [92, 126, 174]) {
  // a build that fades without its drop, however long it held the world open: the dive still begins on a bar line
  for (const held of [1.3, 3.1, 4.7, 6.2, 9.9, 14.5]) {
    let brinkAt = -1, diveAt = -1, off = 0;
    gridRun(bpm, DOOR + 40, 1 / 60, (t, o) => { o.build = t > 6 && (brinkAt < 0 || t < brinkAt + held) ? 0.8 : 0; }, (S, t, bar, wasDiving, wasType) => {
      if (wasType === 'sigil' || S.cur.type === 'sigil' || diveAt > 0) return;
      if (brinkAt < 0 && !S.diving && S.u >= S.cur.desc.diveAt) brinkAt = t;
      if (S.diving && !wasDiving) { diveAt = t; const f = (t / bar) % 1; off = Math.min(f, 1 - f) * bar; }
    });
    assert.ok(brinkAt > 0 && diveAt >= brinkAt + held - 1 / 60, `the build held the world (${held} s at ${bpm} bpm)`);
    assert.ok(off < 1 / 60 * 1.01 + 1e-6, `a build that fades after ${held} s at ${bpm} bpm still leaves on a bar line (off by ${off.toFixed(3)} s)`);
  }
}
{
  // a drop out of nowhere, in the middle of a world's life: the plunge follows it at once…
  for (const auto of [true, false]) {
    let dropAt = -1, diveAt = -1;
    gridRun(126, DOOR + 24, 1 / 60, (t, o) => {
      if (dropAt < 0 && t > DOOR + 12 && o.barPhase < 0.01) { o.drop = true; dropAt = t; }
    }, (S, t, bar, wasDiving, wasType) => {
      if (diveAt < 0 && dropAt > 0 && S.diving && !wasDiving && wasType !== 'sigil') diveAt = t;
    }, { auto });
    if (auto) assert.ok(diveAt > 0 && diveAt - dropAt < 5.4, `a drop is answered with a dive (${(diveAt - dropAt).toFixed(2)} s later)`);
    else assert.ok(diveAt < 0, '…but not while the performer holds the world');       // …unless it is being held
  }
}
{
  // "dive now" on a grid: on the next beat, not the next bar
  let pressed = -1, diveAt = -1;
  const o = brainOut({ beatConf: 1, period: 60 / 126, beatCount: 0, bar: 0, barPhase: 0 });
  const inp = inputs({ o, auto: false });
  const d = makeDirector(REG, { seed: 9, index: 0 });
  let t = 0;
  for (let i = 0; i < 60 * 40 && diveAt < 0; i++) {
    t += 1 / 60;
    const beats = t * 126 / 60;
    o.beatCount = Math.floor(beats); o.bar = Math.floor(beats / 4); o.barPhase = beats / 4 - o.bar;
    if (pressed < 0 && t > DOOR + 2.1) { d.dive(); pressed = t; }
    const was = d.S.diving, wasType = d.S.cur.type;
    d.step(1 / 60, inp);
    if (pressed > 0 && d.S.diving && !was && wasType !== 'sigil') diveAt = t;
  }
  assert.ok(diveAt > 0 && diveAt - pressed < 2.3, `"dive now" is answered promptly, on a beat (${(diveAt - pressed).toFixed(2)} s)`);
}

// ── the eye: it never blinks into a dive, and its face only ever drifts ──
if (WORLDS.eye) {
  const eye = WORLDS.eye;
  const quiet = { bass: 0, kick: 0, gazeX: 0, gazeY: 0, wrath: 1, build: 0, drop: 0 };
  const c = { t: 0, u: 0, kind: 0, piece: 1, mids: 0.3, highs: 0.2, ...quiet };
  const e = new Float32Array(NP);
  let blinks = 0, wasShut = false;
  for (let i = 0; i < 6000; i++) {                           // 100 s of its clock
    c.t = i / 60;
    Object.assign(c, quiet); c.u = 0.4; c.kind = 0;
    eye.events(c, e);
    const shut = e[0] < 0.05;
    if (shut && !wasShut) blinks++;
    wasShut = shut;
    // whatever the room and the music do to it, at their extremes
    c.gazeX = i % 2 ? 1 : -1; c.gazeY = i % 3 ? -1 : 1; c.wrath = i % 5 ? 2.2 : 0.2;
    c.bass = (i % 4) / 3; c.kick = i % 7 ? 0 : 1; c.build = (i % 9) / 8; c.drop = i % 11 ? 0 : 1; c.kind = i % 3;
    c.u = 0; eye.events(c, e);
    assert.ok(e[0] > 0.3, `the eye wakes open (lids ${e[0].toFixed(2)} at t=${c.t.toFixed(2)})`);
    for (const u of [eye.diveAt - 0.12, eye.diveAt - 0.05, eye.diveAt, 0.9, 1]) {
      c.u = u; eye.events(c, e);
      assert.ok(e[0] > 0.3, `the eye: no lid crosses the pupil near the dive (lids ${e[0].toFixed(2)} at u=${u.toFixed(2)}, t=${c.t.toFixed(2)})`);
      if (u >= eye.diveAt) assert.ok(e[0] === 1 && e[1] === 1 && e[14] === 0 && e[15] === 0, 'the eye: through the dive the lids are drawn right back and the pupil rests, wide, in the middle');
    }
  }
  assert.ok(blinks >= 18 && blinks <= 26, `the eye blinks, on two clocks that never agree (${blinks} in 100 s)`);

  // Its face: sizes, shapes and shades drift; a count changes only while what
  // it counts is folded away; a paint is blended from slot to slot, never
  // switched; and what is counted out in the open stays as it woke.
  const counted = [[1, 4], [2, 5], [6, 7], [8, 9], [10, 11]];   // [count, the size that folds it away]
  const P = PALETTES.candy;
  const paint = (g, i, ch) => { const a = P[g[i] * 3 + ch], b = P[g[i + 1] * 3 + ch]; return a + (b - a) * g[16]; };
  for (const seed of [1, 2, 77, 4242]) {
    const mem = {}, g = new Float32Array(NP), p = new Float32Array(NP);
    eye.morph(seed, 1, 0, g, mem);
    assert.deepEqual([...g], [...eye.genome(seed, new Float32Array(NP), 1)], 'the eye wakes with its genome');
    p.set(g);
    let changes = 0;
    for (let k = 1; k <= 8000; k++) {
      const mu = k / 1000;
      eye.morph(seed, 1, mu, g, mem);
      for (const [n, size] of counted) {
        if (g[n] === p[n]) continue;
        changes++;
        assert.ok(g[size] < 1e-6 && p[size] < 1e-6, `the eye: count ${n} changes only while folded away (seed ${seed}, mu ${mu})`);
      }
      for (const i of [3, 4, 5, 7, 9, 11, 12, 13, 14, 15]) assert.ok(Math.abs(g[i] - p[i]) < 0.02, `the eye: trait ${i} drifts (seed ${seed}, mu ${mu}: ${p[i]} to ${g[i]})`);
      const shift = (((g[0] - p[0]) % 8) + 12) % 8 - 4;          // the palette is a ring of eight
      assert.ok(Math.abs(shift) < 0.02, `the eye: the palette shift drifts (seed ${seed}, mu ${mu})`);
      for (const i of [23, 25, 27, 29]) {
        for (let ch = 0; ch < 3; ch++) assert.ok(Math.abs(paint(g, i, ch) - paint(p, i, ch)) < 0.01, `the eye: paint ${i} is never switched (seed ${seed}, mu ${mu})`);
      }
      for (const i of [18, 19, 20, 21, 22]) assert.equal(g[i], p[i], `the eye: trait ${i} stays as it woke`);
      p.set(g);
    }
    assert.ok(changes >= 4, `the eye's counts do change (${changes} times in eight faces)`);
  }
}

// ── the ears ──
// What the quale hears, checked at its door: senses.take(field) is handed a
// field as the app builds it, and what comes out drives the real director.
// (The brain has a long suite of its own, every tempo and kick pattern through
// the app's beat detector: scripts/check-qualia-guardian-ears.mjs.)

const SELECTS = {
  mode: ['journey', ...regJourney], palette: ['drift', ...PALETTE_IDS], look: ['drift', ...LOOK_IDS], backdrop: ['mandala', 'void', 'sky'],
  mirrors: ['auto', 'off', ...MIRRORS.map(String)], detail: ['auto', 'ultra', 'full', 'balanced', 'light'],
};
// The quale's sliders and toggles as guardian.js declares them. (It cannot be loaded
// here, it brings its pictures with it: they are read off its source, where a param
// has its min, max and default on the line of its id.)
const QUALE = readFileSync(new URL('../src/lib/qualia/fx/guardian.js', import.meta.url), 'utf8');
const SLIDERS = {}, TOGGLES = {}, STARTS = {};
for (const [, id, type, rest] of QUALE.matchAll(/^[ \t]*\{\s*id:\s*'(\w+)'\s*,[^\n]*?\btype:\s*'(\w+)'([^\n]*)/gm)) {
  if (type !== 'range' && type !== 'toggle' && type !== 'select') continue;
  const start = /\bdefault:\s*(?:'([^']*)'|(true|false)\b|(-?[\d.]+))/.exec(rest), range = /\bmin:\s*(-?[\d.]+)\s*,\s*max:\s*(-?[\d.]+)/.exec(rest);
  assert.ok(start && (type !== 'range' || (range && start[3] !== undefined)), `the param ${id} is declared with its default${type === 'range' ? ', min and max' : ''} on the line of its id (this check reads them there)`);
  if (type === 'range') { SLIDERS[id] = [+range[1], +range[2]]; STARTS[id] = +start[3]; }
  else if (type === 'toggle') { TOGGLES[id] = true; STARTS[id] = start[2] === 'true'; }
  else STARTS[id] = start[1];
}
{
  // every param the quale declares is one the senses clean, to the range it is declared with:
  // a param added to guardian.js gets its line in guardian/senses.js, and then all that follows here
  for (const id of ['pace', 'wrath', 'glow', 'trails', 'echo', 'trip', 'seed', 'reactivity', 'poseReactivity']) assert.ok(SLIDERS[id], `guardian.js declares the slider ${id}`);
  assert.ok(TOGGLES.dive && TOGGLES.auto && 'mode' in STARTS, 'guardian.js declares the toggles dive and auto and the select mode');
  const handed = (/makeSenses\(\{([^}]*)\}\)/.exec(QUALE) || ['', ''])[1];
  const first = makeSenses(SELECTS).take({}).params;
  for (const id in STARTS) {
    const senses = makeSenses(SELECTS), given = (v) => senses.take({ params: { [id]: v } }).params[id];
    if (id in SLIDERS) {
      const [lo, hi] = SLIDERS[id];
      assert.ok(first[id] === STARTS[id] && given(lo - 1) === lo && given(hi + 1) === hi && given('x') === hi,
        `the slider ${id} is cleaned by the senses, ${lo}..${hi} from ${STARTS[id]}: in guardian/senses.js it wants "params.${id} = num(raw.${id}, ${lo}, ${hi}, params.${id});" in take() and "${id}: ${STARTS[id]}" in params`);
    } else if (id in TOGGLES) {
      assert.ok(first[id] === STARTS[id] && given(!STARTS[id]) === !STARTS[id] && given('x') === !STARTS[id],
        `the toggle ${id} is cleaned by the senses, from ${STARTS[id]}: in guardian/senses.js it wants "params.${id} = flag(raw.${id}, params.${id});" in take() and "${id}: ${STARTS[id]}" in params`);
    } else {
      assert.ok(new RegExp(`\\b${id}\\s*:`).test(handed) && SELECTS[id], `the select ${id} is handed to makeSenses() with its options, in create() of guardian.js (and to SELECTS here)`);
      assert.ok(first[id] === STARTS[id] && given('x') === STARTS[id], `the select ${id} starts at ${STARTS[id]}, the first of its options, and takes no other word`);
    }
  }
}

// Simulated music, as the app hands it over: its audio engine ticks 60 times a
// second, and a rendered frame sees what the last tick left (an onset's flag
// for that one tick, its pulse fading after it). kind: 'steady', 'pad', 'mute'
// (a source that is silent) or 'song': 16 bars round and round, 8 of groove,
// a 4-bar breakdown (no kick, the highs climbing), then 4 bars louder than
// before, so the drop is on beat 48 of every 64.
function makeMusic(kind, bpm = 126, gain = 1) {
  const onset = () => ({ active: false, pulse: 0 });
  const frame = { bands: { bass: 0, mids: 0, highs: 0, total: 0 }, beat: onset(), mids: onset(), highs: onset(), rms: 0, spectrum: new Uint8Array(64), waveform: null };
  const P = 60 / bpm, fade = Math.pow(0.001, 1 / 60), drums = kind === 'steady' || kind === 'song', kicks = [];
  let n = 0, lastBeat = -1, lastAnd = -1;
  // the frame as it stands at time t
  function to(t) {
    const bd = frame.bands;
    while ((n + 1) / 60 <= t + 1e-9) {
      n++;
      const tt = n / 60, pos = tt / P, b = Math.floor(pos), bar = (b >> 2) % 16;
      let kickOn = drums, level = kind === 'mute' ? 0 : gain, rise = 0;
      if (kind === 'song' && bar >= 8) {
        if (bar < 12) { kickOn = false; rise = ((pos / 4) % 16 - 8) / 4; level *= 0.45 + 0.35 * rise; } else level *= 1.25;
      }
      if (kind === 'pad') level *= 0.55 + 0.3 * Math.sin(tt * 0.21);
      const kick = kickOn ? Math.exp(-(pos - b) * 7) : 0;
      const and = Math.floor(pos + 0.5), hat = drums ? Math.exp(-(pos + 0.5 - and) * 14) * (0.6 + 0.6 * rise) : 0;
      // (the ears tell a kick by how deep it is, so the bass has to be right: it is in decibels, 70 of them from 0 to 1. A kick is
      // as loud every time and dies away by so many a second, and what is turned up or down moves by as many as the loudness does)
      const low = Math.max(0.26 + 0.14 * Math.sin(tt * 0.7), kickOn ? 0.78 - (pos - b) * P : 0);
      bd.bass = level > 0 ? Math.max(0, Math.min(1, low + 20 * Math.log10(level) / 70)) : 0;
      bd.mids = Math.min(1, level * (0.30 + 0.16 * Math.sin(tt * 0.43 + 1)));
      bd.highs = Math.min(1, level * (0.16 + 0.10 * Math.sin(tt * 1.9)) + gain * (0.30 * hat + 0.35 * rise));
      bd.total = (bd.bass + bd.mids + bd.highs) / 3;
      frame.rms = Math.min(1, 0.9 * bd.total + 0.25 * kick * level);
      const onKick = kickOn && b !== lastBeat, onSnare = onKick && (b & 1) === 1, onHat = drums && and !== lastAnd;
      lastBeat = b; lastAnd = and;
      frame.beat.active = onKick; frame.beat.pulse = onKick ? 1 : frame.beat.pulse * fade;
      frame.mids.active = onSnare; frame.mids.pulse = onSnare ? 1 : frame.mids.pulse * fade;
      frame.highs.active = onHat; frame.highs.pulse = onHat ? 1 : frame.highs.pulse * fade;
      if (onKick) kicks.push(tt);
    }
    const s = frame.spectrum;
    for (let i = 0; i < 64; i++) {
      const v = i < 6 ? bd.bass : i < 28 ? bd.mids * (1.2 - i / 40) : bd.highs * (1.4 - i / 60);
      s[i] = v >= 1 ? 255 : (v * 255) | 0;
    }
    return frame;
  }
  return { to, kicks, P };
}

// One frame of the quale's update(), as far as it needs no GL: the senses take
// the field, the director is given what they made of it.
function makeShow(params = {}) {
  const senses = makeSenses(SELECTS);
  const field = { params: { ...params }, audio: null, dt: 0, time: 0, pose: null, channels: null };
  const d = makeDirector(REG, { seed: 9, index: 0 });
  const inp = inputs({ o: senses.o, aspect: 9 / 16 });
  function frame(f = field) {
    const s = senses.take(f);
    inp.pace = s.params.pace; inp.auto = s.params.auto; inp.mode = s.params.mode; inp.palette = s.params.palette; inp.look = s.params.look;
    inp.wrath = s.params.wrath; inp.gazeX = s.headX; inp.gazeY = s.headY;
    d.step(s.dt, inp);
    return s;
  }
  return { senses, hear: senses.hear, o: senses.o, field, S: d.S, frame };
}

// Every number the brain gives (UNIT), and every number the picture is driven by (HEARD), is in its range.
const UNIT = ['on', 'idle', 'bass', 'mids', 'highs', 'energy', 'level', 'kickEnv', 'kickAmp', 'groove', 'beatConf', 'beatPhase', 'barPhase', 'build', 'dropEnv', 'calm'];
const HEARD = ['on', 'energy', 'bass', 'mids', 'highs', 'kickEnv', 'beatConf', 'barPhase', 'build', 'dropEnv', 'calm'];
function outOfRange(o, unit) {
  for (const k of unit) if (!(o[k] >= 0 && o[k] <= 1)) return `${k} = ${o[k]}`;
  if (!(o.period >= 60 / 188 - 1e-9 && o.period <= 60 / 77 + 1e-9)) return `period = ${o.period}`;
  if (!(Number.isInteger(o.beatCount) && o.beatCount >= 0 && Number.isInteger(o.bar) && o.bar >= 0)) return `beat ${o.beatCount}, bar ${o.bar}`;
  if (typeof o.drop !== 'boolean') return `drop is ${typeof o.drop}`;
  for (let i = 0; i < NSPEC; i++) if (!(o.spec[i] >= 0 && o.spec[i] <= 1)) return `spec[${i}] = ${o.spec[i]}`;
  for (let i = 0; i < 4; i++) {
    if (!(o.kicks[i] >= 0 && o.kicks[i] <= 30) || (i && o.kicks[i] < o.kicks[i - 1])) return `kicks = ${Array.from(o.kicks)}`;
    if (!(o.kickAmps[i] >= 0 && o.kickAmps[i] <= 1)) return `kickAmps[${i}] = ${o.kickAmps[i]}`;
  }
  return null;
}
function sane(show, what) {
  const bad = outOfRange(show.hear, UNIT) || outOfRange(show.o, HEARD);
  if (bad) assert.fail(`${what}: ${bad}`);
  const S = show.S;
  if (!(S.t - S.t === 0 && S.u >= 0 && S.u <= 1 && S.kick >= 0 && S.kick <= 1 && S.bass >= 0 && S.bass <= 1)) assert.fail(`${what}: the journey is not a number (t ${S.t}, u ${S.u}, kick ${S.kick}, bass ${S.bass})`);
}
// Play `music` (or, with none, the audio switched off) to a show for `seconds` at `fps`.
function play(show, music, fps, seconds, each, what = 'playing') {
  const n = Math.round(seconds * fps), field = show.field;
  for (let i = 1; i <= n; i++) {
    const t = i / fps;
    field.audio = music ? music.to(t) : null; field.dt = 1 / fps; field.time = t;
    const was = show.S.diving, wasType = show.S.cur.type;
    show.frame();
    sane(show, what);
    if (each) each(show.S, t, was, wasType);
  }
}

{
  // whatever the journey and the quale read of the ears (`o.this`, `o.that`) is there to be read…
  const code = (name) => readFileSync(new URL(`../src/lib/qualia/fx/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  for (const name of ['guardian.js', 'guardian/director.js']) {
    const read = new Set([...code(name).matchAll(/(?<![.\w])o\.(\w+)/g)].map((m) => m[1]));
    assert.ok(read.size >= 4, `${name} listens (${[...read].join()})`);
    for (const k of read) assert.ok(k in EARS, `${name} reads o.${k}, which the senses do not hand on`);
  }
  // …and the kick itself comes through, from the sound in the room to what a world is made of: a palette that
  // chases the kick goes one step on with every one of them, with music and without
  for (const kind of ['steady', null]) {
    const show = makeShow({ look: 'neon', auto: false }), music = kind && makeMusic(kind, 126);
    let told = 0, went = 0, was = null, chase = 0;
    play(show, music, 60, DOOR + 32, (S, t) => {
      if (was === S.cur && t > DOOR + 2) {
        if (show.o.kick) told++;
        assert.equal(show.o.kick, show.o.kicks[0] < 1 / 60, 'the frame a kick lands on is the one its wave sets off on');
        went += ((S.cur.chase - chase) % 8 + 8) % 8;
      }
      was = S.cur; chase = S.cur.chase;
    });
    assert.ok(told > (kind ? 55 : 15), `the picture is told of every kick (${told} in half a minute, ${kind || 'the idle clock'})`);
    assert.ok(Math.abs(went - told) < 1.01, `…and a palette that chases them takes a step with each (${went.toFixed(2)} steps, ${told} kicks)`);
  }
}
for (const fps of [15, 24, 30, 60, 144]) {
  // every kick is heard once, in the frame it arrives in (at 15 frames a second one may fall between two of them; and the
  // first is told a little later: how deep a kick is here has yet to show), and no other; the beat is found within three seconds
  const show = makeShow(), music = makeMusic('steady', 126), h = show.hear, P = music.P;
  const heard = [];
  let lockedAt = -1, phase = 0;
  play(show, music, fps, 14, (S, t) => {
    if (h.kick) heard.push(t);
    if (lockedAt < 0 && h.beatConf >= 0.5) lockedAt = t;
    if (t > 6) { let e = h.beatCount + h.beatPhase - t / P; e -= Math.round(e); phase = Math.max(phase, Math.abs(e) * P); }
  }, `steady at ${fps} fps`);
  const played = music.kicks.filter((t) => t > 1 / fps + 1e-9);      // (what sounds already on the first frame did not arrive in it)
  assert.ok(heard.length <= played.length && heard.length >= played.length - (fps < 20 ? 2 : 0), `one kick heard for each one played at ${fps} fps (${heard.length} for ${played.length})`);
  const its = heard.map((t, i) => played.findIndex((k) => t >= k - 1e-6 && t < k + (i ? 1 / fps : 2 / fps + 0.06) + 1e-6));
  its.forEach((k, i) => assert.ok(k >= 0 && (!i || k > its[i - 1]), `at ${fps} fps what is heard at ${heard[i].toFixed(3)} s is a kick that arrived in that frame, and heard once`));
  assert.ok(lockedAt > 0 && lockedAt < 3, `at ${fps} fps the beat is trusted within three seconds (${lockedAt.toFixed(1)})`);
  assert.ok(Math.abs(h.bpm - 126) < 1.3, `at ${fps} fps the tempo is found (${h.bpm.toFixed(1)} for 126)`);
  assert.ok(phase < 0.75 / fps + 0.02, `at ${fps} fps the grid is on the music's beats (off by up to ${(phase * 1000).toFixed(0)} ms)`);
  assert.ok(h.on > 0.999 && h.build < 0.05 && h.dropCount === 0, `a steady groove at ${fps} fps is neither a build nor a drop`);
}
for (const [bpm, fps] of [[126, 60], [140, 30]]) {
  // ears and journey together on a steady groove: dives begin and land on the brain's own bar lines
  const show = makeShow(), h = show.hear;
  let starts = 0, lands = 0;
  play(show, makeMusic('steady', bpm), fps, DOOR + 2.6 * LAP, (S, t, was, wasType) => {
    const off = Math.min(h.barPhase, 1 - h.barPhase) * 4 * h.period;       // seconds from the brain's nearest bar line
    if (S.diving && !was && wasType !== 'sigil') { starts++; assert.ok(off < 1.01 / fps + 1e-6, `at ${bpm} bpm a dive begins on a bar line the ears heard (off by ${off.toFixed(3)} s at ${t.toFixed(2)} s)`); }
    if (S.switched && wasType !== 'sigil') { lands++; assert.ok(off < 2.01 / fps + 1e-6, `at ${bpm} bpm a dive lands on a bar line the ears heard (off by ${off.toFixed(3)} s at ${t.toFixed(2)} s)`); }
  }, `steady ${bpm}`);
  assert.ok(starts >= 2 && lands >= 2, `with the ears on a groove at ${bpm} bpm the journey keeps moving (${starts} dives begun, ${lands} landed)`);
}
{
  // the song: its drops and no others; the grid is kept through each breakdown, a world the build has hold of is
  // not let go before the drop, and a drop is answered with the plunge (unless a dive is under way already)
  const show = makeShow(), music = makeMusic('song', 126), h = show.hear, o = show.o, P = music.P;
  const drops = [], dives = [];
  let trust = 1, topBuild = 0, strayBuild = 0, early = 0, lands = 0, astray = 0;
  play(show, music, 30, 4 * 64 * P - 1, (S, t, was, wasType) => {
    const b = (t / P) % 64;                                  // beats into the round: the breakdown is 32..48
    if (h.drop) drops.push({ t, falling: (S.diving && was) || S.switched, held: !(S.diving && was) && S.u >= S.cur.desc.diveAt });
    // (the first drop sets where the bars are: the ears slide theirs onto it over the next beats, and the dive it sets off lands on them)
    if (S.switched && drops.length) { lands++; astray = Math.max(astray, Math.min(h.barPhase, 1 - h.barPhase) * 4 * h.period); }
    if (b > 33 && b < 47.9) { trust = Math.min(trust, o.beatConf); topBuild = Math.max(topBuild, h.build); }
    if (t > 8 && (b < 31 || b > 53)) strayBuild = Math.max(strayBuild, h.build);
    if (S.diving && !was && wasType !== 'sigil') { dives.push(t); if (o.build > 0.35 && b > 33 && b < 47.9) early++; }
  }, 'the song');
  const want = [0, 1, 2, 3].map((k) => (48 + 64 * k) * P);
  assert.equal(drops.length, want.length, `the song has ${want.length} drops, and ${drops.length} are heard (at ${drops.map((d) => d.t.toFixed(2))})`);
  drops.forEach((d, i) => assert.ok(d.t >= want[i] - 1e-6 && d.t < want[i] + 0.1, `drop ${i} is heard as it happens (played ${want[i].toFixed(2)}, heard ${d.t.toFixed(2)})`));
  assert.ok(topBuild > 0.6 && strayBuild < 0.08, `the breakdown is a build (${topBuild.toFixed(2)}) and the groove is not (${strayBuild.toFixed(2)})`);
  assert.ok(trust >= 0.5, `the picture keeps the beat grid through a breakdown (its trust fell to ${trust.toFixed(2)})`);
  assert.equal(early, 0, 'a world the build has hold of is not let go before the drop');
  let held = 0, answered = 0;
  drops.forEach((d, i) => {
    if (d.falling) return;
    const after = dives.find((x) => x >= d.t - 1e-6) - d.t;
    answered++;
    assert.ok(after < 2.6, `drop ${i} is answered with a dive (${(after).toFixed(2)} s later)`);
    if (d.held) { held++; assert.ok(after < P + 2 / 30, `a world held at the brink for its drop plunges within a beat of it (drop ${i}: ${after.toFixed(2)} s)`); }
  });
  assert.ok(answered >= 3 && held >= 3, `drops find worlds to plunge (${answered} of ${drops.length}), most of them held at the brink by the build (${held})`);
  assert.equal(o.drops, drops.length, 'the picture\'s count of drops is theirs');
  assert.ok(lands >= 3 && astray < 2.01 / 30, `once the first drop has set the bars, every dive, hurried or not, lands on one (${lands} landings, off by up to ${astray.toFixed(3)} s)`);
}
for (const kind of [null, 'mute', 'pad']) {
  // nothing playing (no source, or a silent one): the idle clock, and the journey goes on. A pad is sound without a beat.
  const show = makeShow({ pace: 2 }), h = show.hear, o = show.o;
  let kicks = 0, waves = 0, newest = 30, lo = 1, hi = 0, top = 0, lands = 0, stands = 0, least = 1, most = 0;
  play(show, kind && makeMusic(kind), 60, 60, (S, t) => {
    if (h.kick) kicks++;
    if (o.kicks[0] < newest) waves++;
    newest = o.kicks[0];
    lo = Math.min(lo, o.bass); hi = Math.max(hi, o.bass); top = Math.max(top, o.kickEnv);
    for (let i = 0; i < NSPEC; i++) { stands += o.spec[i] / (NSPEC * 3600); least = Math.min(least, o.spec[i]); most = Math.max(most, o.spec[i]); }
    if (S.switched) lands++;
  }, kind || 'audio off');
  assert.ok(lands >= 2 && show.S.t > 30, `with ${kind || 'the audio off'} the journey keeps moving (${lands} dives in a minute)`);
  if (kind === 'pad') {
    assert.ok(h.on > 0.999 && kicks === 0 && h.beatConf < 0.05 && h.calm > 0.5 && h.build < 0.05, 'a pad is sound with no beat: calm, no kicks, no grid to trust');
    assert.ok(Math.abs(show.senses.gain - 1) < 1e-9, 'sound without a beat is taken at the level it comes in at');
    continue;
  }
  assert.ok(h.on === 0 && h.idle === 1 && o.on === 0, `${kind || 'audio off'}: silence is idle`);
  assert.ok(lo > 0.05 && hi - lo > 0.05 && hi < 0.3, `idle breathes, quietly (bass ${lo.toFixed(2)}..${hi.toFixed(2)})`);
  assert.ok(Math.abs(kicks - 80) <= 1, `the idle clock beats 80 times a minute (${kicks})`);
  assert.ok(top > 0.2 && top < 0.33, `its kicks are soft (${top.toFixed(2)})`);
  assert.ok(Math.abs(waves - 40) <= 1, `every other one of them sends a wave through the picture (${waves})`);
  assert.ok(o.beatConf === 0, 'idle has no grid to trust');
  // (the worlds take the length of a spike or a mane from the spectrum: this is the level they are drawn for)
  assert.ok(Math.abs(stands - 0.30) < 0.02 && least > 0.02 && most < 0.7, `idle has a spectrum, standing at 0.3 (on average ${stands.toFixed(3)}, between ${least.toFixed(2)} and ${most.toFixed(2)})`);
}
{
  // a quiet source and a hot one give the same picture; a quiet passage still stands below a loud one
  const mean = {};
  for (const gain of [0.4, 1, 2.2]) {
    const show = makeShow(), o = show.o, P = 60 / 126;
    let groove = 0, ng = 0, low = 0, nl = 0, trust = 1;
    play(show, makeMusic('song', 126, gain), 20, 3 * 64 * P - 1, (S, t) => {
      const b = (t / P) % 64;
      if (b > 33 && b < 47.9) trust = Math.min(trust, o.beatConf);
      if (t < 61) return;                                    // (two rounds for the level to be learnt)
      if (b > 2 && b < 30) { groove += o.energy; ng++; } else if (b > 34 && b < 44) { low += o.energy; nl++; }
    }, `the song at gain ${gain}`);
    mean[gain] = [groove / ng, low / nl];
    assert.ok(trust >= 0.5, `at gain ${gain} the beat grid is kept through the breakdowns (its trust fell to ${trust.toFixed(2)})`);
  }
  for (const gain of [0.4, 2.2]) assert.ok(Math.abs(mean[gain][0] / mean[1][0] - 1) < 0.2, `a source ${gain} times as loud drives the picture as hard (energy ${mean[gain][0].toFixed(2)} for ${mean[1][0].toFixed(2)})`);
  for (const gain of [0.4, 1, 2.2]) assert.ok(mean[gain][1] < 0.75 * mean[gain][0], `at gain ${gain} the breakdown still stands below the groove (${mean[gain][1].toFixed(2)} under ${mean[gain][0].toFixed(2)})`);
  // …but only so far: what is barely there is not blown up into a show
  const faint = makeShow(), idle = makeBrain();
  let top = 0, least = 1;
  play(faint, makeMusic('steady', 126, 0.015), 20, 40, (S, t) => { idle.step(null, 1 / 20, t); if (t > 30) { top = Math.max(top, faint.o.energy); least = Math.min(least, faint.o.on); } }, 'a faint source');
  assert.ok(Math.abs(faint.senses.gain - 3) < 1e-9 && top < 0.25, `a source far too faint is brought up three times and no more (gain ${faint.senses.gain.toFixed(2)}, energy up to ${top.toFixed(2)})`);
  // …and faint as it is, its beat is trusted and so the picture is all its own: the waves are its kicks, not the idle clock's
  assert.ok(least === 1 && faint.o.beatConf >= 0.5 && Math.abs(faint.o.kicks[1] - faint.o.kicks[0] - 60 / 126) < 0.03,
    `a beat that is trusted carries the picture however faint it is (${least.toFixed(2)} of the picture is its own, its waves ${(faint.o.kicks[1] - faint.o.kicks[0]).toFixed(3)} s apart)`);
  // …and when it stops, what is left is the idle clock's own breathing, not that brought up as well
  play(faint, null, 20, 6, (S, t) => idle.step(null, 1 / 20, t), 'after a faint source');
  assert.ok(faint.o.on === 0 && ['bass', 'mids', 'highs'].every((k) => Math.abs(faint.o[k] - idle.o[k]) < 1e-9), `after a faint source, silence is the idle clock's own level (bass ${faint.o.bass.toFixed(3)} for ${idle.o.bass.toFixed(3)})`);
}
{
  // sound that is barely there (a line left open with nothing playing on it, a room) is heard, but is no
  // picture by itself: the idle clock makes up the rest, so that the picture is not left with next to nothing
  // in it. (The ears' own gate is a hard one, at an rms of 0.01: nothing may step there.)
  const hiss = (level) => {
    const r = rng(3), onset = () => ({ active: false, pulse: 0 });
    const frame = { bands: { bass: 0, mids: 0, highs: 0, total: 0 }, beat: onset(), mids: onset(), highs: onset(), rms: 0, spectrum: new Uint8Array(64), waveform: null };
    return { to() {
      const L = level * (0.8 + 0.4 * r()), bd = frame.bands;
      bd.bass = L * 1.2; bd.mids = L; bd.highs = L * 0.8; bd.total = L; frame.rms = L * 0.7;
      frame.spectrum.fill(Math.round(L * 255));
      return frame;
    } };
  };
  const run = (level) => {
    const show = makeShow(), o = show.o;
    let energy = 0, on = 0, n = 0, waves = 0, newest = 30, lands = 0;
    play(show, level > 0 ? hiss(level) : null, 30, 90, (S, t) => {
      if (o.kicks[0] < newest) waves++;
      newest = o.kicks[0];
      if (S.switched) lands++;
      if (t > 30) { energy += o.energy; on += o.on; n++; }
    }, `a level of ${level}`);
    return { level, energy: energy / n, waves, lands, on: on / n, heard: show.hear.on };
  };
  const off = run(0), under = run(0.01), runs = [0.02, 0.05, 0.09, 0.16].map(run), over = runs[0];
  assert.ok(under.heard === 0 && over.heard > 0.999, `the ears' gate is between a level of 0.01 and one of 0.02 (on ${under.heard} and ${over.heard})`);
  assert.ok(Math.abs(over.energy - under.energy) < 0.25 * off.energy && Math.abs(over.waves - under.waves) <= 2,
    `nothing steps at the gate (energy ${under.energy.toFixed(3)} under it and ${over.energy.toFixed(3)} over, ${under.waves} and ${over.waves} kick waves)`);
  // (the idle clock's own energy is 0.13 on average: a source takes the picture over as it grows as loud)
  runs.forEach((faint, i) => {
    const want = Math.min(1, faint.level * 1.1 / off.energy);
    assert.ok(faint.heard > 0.999 && Math.abs(faint.on - want) < 0.12 && (i === 0 || faint.on > runs[i - 1].on), `at a level of ${faint.level} the picture is ${Math.round(want * 100)}% what was heard (${faint.on.toFixed(2)})`);
    assert.ok(faint.energy > 0.7 * off.energy && faint.lands >= off.lands - 1,
      `…and has no less than most of what there is with the audio off in it (energy ${faint.energy.toFixed(3)} for ${off.energy.toFixed(3)}, ${faint.lands} dives for ${off.lands})`);
  });
  assert.ok(Math.abs(over.waves - off.waves) <= 2 && runs[3].on > 0.999, `under what is barely there the idle clock still sends its waves (${over.waves} for ${off.waves}); a source as loud as the idle clock has the picture to itself`);
}
{
  // what a beat taught about its source is kept through a breakdown, however long the build holds the grid, and
  // for half a minute after a beat that simply ends; then it is let go, and what plays by then is taken as it comes
  for (const gain of [0.4, 2.2]) {
    const show = makeShow(), groove = makeMusic('steady', 126, gain), pad = makeMusic('pad', 126, 1 / gain);
    let taught = 0, early = 0, kept = 0;
    play(show, { to: (t) => (t < 40 ? groove.to(t) : pad.to(t)) }, 20, 190, (S, t) => {
      if (t > 39.9 && t <= 40) taught = show.senses.gain;
      if (t > 54.9 && t <= 55) early = show.senses.gain;      // (the grid is let go some 5 s after the last kick: until then the ears go on learning)
      if (t > 71.9 && t <= 72) kept = show.senses.gain;
    }, `a beat at gain ${gain}, then none`);
    const far = (g) => (gain < 1 ? g > 1.25 : g < 0.85);
    assert.ok(far(taught), `a beat at gain ${gain} teaches the level of its source (levels are taken ${taught.toFixed(2)} times)`);
    assert.ok(far(kept) && Math.abs(kept / early - 1) < 0.06, `half a minute after the last kick that is still known (levels are taken ${kept.toFixed(2)} times; ${early.toFixed(2)} a quarter of a minute in)`);
    assert.ok(Math.abs(show.senses.gain - 1) < 0.05, `two and a half minutes after it, it is let go (levels are taken ${show.senses.gain.toFixed(2)} times)`);
  }
}
{
  // when the kicks stop, the grid is kept for as long as a breakdown may last; then it is let go (and the journey
  // with it: it no longer waits for bar lines)
  const show = makeShow(), groove = makeMusic('steady', 126), pad = makeMusic('pad', 126);
  let before = 1, kept = 1;
  play(show, { to: (t) => (t < 20 ? groove.to(t) : pad.to(t)) }, 30, 80, (S, t) => {
    if (t > 19 && t < 20) before = Math.min(before, show.o.beatConf);
    if (t > 20 && t < 40) kept = Math.min(kept, show.o.beatConf);
  }, 'a groove that ends');
  assert.ok(before > 0.9 && kept >= 0.5, `a grid is trusted for twenty seconds after its last kick (trust ${kept.toFixed(2)}, from ${before.toFixed(2)})`);
  assert.ok(show.o.beatConf < 0.5, `…and no longer after a minute without one (trust ${show.o.beatConf.toFixed(2)})`);
}

// ── reactivity: how much the picture listens ──
{
  // at 0 it is the audio switched off, whatever plays: the same picture, number for number
  const deaf = makeShow({ reactivity: 0 }), off = makeShow(), music = makeMusic('song', 126);
  const sKeys = Object.keys(deaf.S).filter((k) => typeof deaf.S[k] === 'number');
  const sig = ({ o, S }) => [o.on, o.energy, o.bass, o.mids, o.highs, o.kickEnv, o.beatConf, o.build, o.dropEnv, o.calm, +o.drop, ...o.spec, ...o.kicks, ...o.kickAmps, ...sKeys.map((k) => S[k]), S.cur.seed, S.nxt.seed];
  for (let i = 1; i <= 60 * 45; i++) {
    const t = i / 60;
    deaf.field.audio = music.to(t); off.field.audio = null;
    deaf.field.dt = off.field.dt = 1 / 60; deaf.field.time = off.field.time = t;
    deaf.frame(); off.frame();
    const a = sig(deaf), b = sig(off);
    for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) assert.fail(`reactivity 0 is not the audio off: number ${k} differs at ${t.toFixed(2)} s (${a[k]} for ${b[k]})`);
    assert.equal(deaf.S.cur.type, off.S.cur.type, 'reactivity 0: the same world as with the audio off');
  }
  assert.ok(deaf.hear.on > 0.999 && Math.abs(deaf.hear.bpm - 126) < 1.3, '…while the ears go on listening (the tempo is there when the slider comes back)');
}
{
  // in between it is continuous: at every instant, neighbouring settings of the slider give neighbouring pictures,
  // nothing leaves its range, more listening is more level, and the beat grid does not know the slider exists
  const R = Array.from({ length: 17 }, (_, i) => i / 8);
  const shows = R.map((r) => makeShow({ reactivity: r })), music = makeMusic('song', 126);
  const energy = R.map(() => 0), kick = R.map(() => 0);
  const LEVELS = ['on', 'energy', 'bass', 'mids', 'highs', 'kickEnv', 'build', 'dropEnv', 'calm'];
  for (let i = 1; i <= 20 * 27; i++) {
    const t = i / 20, f = music.to(t);
    shows.forEach((s, k) => {
      s.field.audio = f; s.field.dt = 1 / 20; s.field.time = t;
      s.senses.take(s.field);
      const bad = outOfRange(s.o, HEARD);
      if (bad) assert.fail(`reactivity ${R[k]}: ${bad}`);
      energy[k] += s.o.energy / (20 * 27); kick[k] = Math.max(kick[k], s.o.kickEnv);
    });
    for (let k = 1; k < R.length; k++) {
      const a = shows[k - 1].o, b = shows[k].o;
      for (const key of LEVELS) if (Math.abs(b[key] - a[key]) > 0.125 + 1e-9) assert.fail(`${key} steps by ${Math.abs(b[key] - a[key]).toFixed(3)} between reactivity ${R[k - 1]} and ${R[k]} (at ${t.toFixed(2)} s)`);
      for (let j = 0; j < NSPEC; j++) if (Math.abs(b.spec[j] - a.spec[j]) > 0.125 + 1e-6) assert.fail(`spec[${j}] steps between reactivity ${R[k - 1]} and ${R[k]} (at ${t.toFixed(2)} s)`);
      if (Math.abs(b.beatConf - a.beatConf) > 0.25 + 1e-9) assert.fail(`the grid's trust steps between reactivity ${R[k - 1]} and ${R[k]} (at ${t.toFixed(2)} s)`);
      if (a.period !== b.period || a.beatCount !== b.beatCount || a.bar !== b.bar || a.barPhase !== b.barPhase) assert.fail(`the beat grid moves with the slider (reactivity ${R[k - 1]} and ${R[k]}, at ${t.toFixed(2)} s)`);
    }
  }
  for (let k = 1; k < R.length; k++) assert.ok(energy[k] > energy[k - 1], `more listening is more level (energy ${energy[k].toFixed(3)} at ${R[k]}, ${energy[k - 1].toFixed(3)} at ${R[k - 1]})`);
  assert.ok(energy[16] > 1.3 * energy[8] && energy[8] > 1.3 * energy[0], `from idle through what was heard to twice as keen (energy ${energy[0].toFixed(2)}, ${energy[8].toFixed(2)}, ${energy[16].toFixed(2)})`);
  const at1 = shows[8];
  assert.ok(at1.o.kickEnv === at1.hear.kickEnv && at1.o.build === at1.hear.build && at1.o.calm === at1.hear.calm && at1.o.on === at1.hear.on, 'at 1 the picture hears what was heard');
  // a wave carries its kick's strength, times what that kick counts for in the picture: the music's kicks from
  // half listening up (three quarters of their strength at 0.75), the idle clock's own soft ones below that
  const amps = (k) => Array.from(shows[k].o.kickAmps);
  assert.ok(amps(8).every((v) => v > 0.5) && amps(6).every((v, i) => Math.abs(v - 0.75 * amps(8)[i]) < 1e-6),
    `at 0.75 the music's kicks count three quarters (strengths ${amps(6).map((v) => v.toFixed(2)).join(' ')} for ${amps(8).map((v) => v.toFixed(2)).join(' ')} at 1)`);
  assert.ok(amps(0).every((v) => v >= 0.2 && v <= 0.33) && amps(2).every((v, i) => Math.abs(v - 0.75 * amps(0)[i]) < 1e-6),
    `at 0.25 the idle clock's kicks count three quarters (strengths ${amps(2).map((v) => v.toFixed(2)).join(' ')} for ${amps(0).map((v) => v.toFixed(2)).join(' ')} at 0)`);
  assert.ok(kick[16] <= 1 && kick[16] < kick[8] * 1.1, `at 2 a kick is no harder a blow than at 1 (${kick[16].toFixed(3)} for ${kick[8].toFixed(3)})`);
}
{
  // all the way up, on a source that is far too hot, from its first note (before its level is known): pinned
  // at the top at times, never past it
  const show = makeShow({ reactivity: 2 }), o = show.o;
  let top = 0;
  play(show, makeMusic('song', 126, 2.2), 20, 32, () => { top = Math.max(top, o.energy, o.bass, o.kickEnv, o.spec[2]); }, 'a hot source at reactivity 2');
  assert.ok(top > 0.95 && top <= 1, `a hot source at reactivity 2 fills the range and stays in it (top ${top.toFixed(3)})`);
}
{
  // however the slider is thrown about (a pattern writing it on every frame, end to end), it is followed, not
  // obeyed at once; the journey is jolted about as much as the music alone jolts it (a kick out of a quiet
  // moment is the hardest push there is, with or without the slider); the grid is the one it would have been
  const still = makeShow({ reactivity: 2 }), wild = makeShow({ reactivity: 2 }), music = makeMusic('steady', 126);
  const KEYS = ['kick', 'bass', 'mids', 'highs', 'swell', 'build', 'drop'];
  const jolt = { still: 0, wild: 0 };
  let slew = 0, was = 2, least = 2, most = 0;
  const prev = { still: KEYS.map(() => 0), wild: KEYS.map(() => 0) };
  // how much a level shivers from frame to frame: how far each value lies from the middle of its two neighbours
  const shiver = { still: 0, wild: 0 }, last = { still: [0, 0], wild: [0, 0] };
  for (let i = 1; i <= 60 * 24; i++) {
    const t = i / 60, f = music.to(t);
    wild.field.params.reactivity = i < 60 * 12 ? (i & 1) * 2 : (Math.floor(i / 20) & 1) * 2;      // every frame, then three times a second
    for (const [name, s] of [['still', still], ['wild', wild]]) {
      s.field.audio = f; s.field.dt = 1 / 60; s.field.time = t;
      s.frame();
      sane(s, `slider ${name}`);
      KEYS.forEach((k, j) => { if (t > 2) jolt[name] = Math.max(jolt[name], Math.abs(s.S[k] - prev[name][j])); prev[name][j] = s.S[k]; });
      const [e2, e1] = last[name];
      if (t > 2 && t < 12) shiver[name] += Math.abs(e1 - (e2 + s.o.energy) / 2) / 600;
      last[name][0] = e1; last[name][1] = s.o.energy;
    }
    if (t > 2 && t < 12) { least = Math.min(least, wild.senses.listen); most = Math.max(most, wild.senses.listen); }
    slew = Math.max(slew, Math.abs(wild.senses.listen - was)); was = wild.senses.listen;
    for (const k of ['period', 'beatCount', 'bar', 'barPhase', 'bpm', 'on', 'beatConf']) if (wild.hear[k] !== still.hear[k]) assert.fail(`the ears' ${k} moves with the slider (at ${t.toFixed(2)} s)`);
    for (const k of ['period', 'beatCount', 'bar', 'barPhase']) if (wild.o[k] !== still.o[k]) assert.fail(`the picture's ${k} moves with the slider (at ${t.toFixed(2)} s)`);
  }
  assert.ok(slew > 0.1 && slew < 0.3, `the slider is followed, never obeyed at once (a jump from end to end moved it ${slew.toFixed(3)} in a frame)`);
  // written end to end on every frame it cannot be followed, and no easing takes all of that away: what is left of
  // it is under a twentieth of the swing at 60 frames a second, and the levels shiver by no more than that
  assert.ok(most - least < 0.09 && most > 1 && least < 1, `a slider written end to end on every frame is all but held in the middle (${least.toFixed(3)}..${most.toFixed(3)})`);
  assert.ok(shiver.wild < 0.02 + shiver.still, `…and the picture's level shivers little under it (energy by ${shiver.wild.toFixed(4)} a frame; ${shiver.still.toFixed(4)} with the slider held)`);
  assert.ok(jolt.wild <= jolt.still * 1.25, `a slider thrown about jolts the picture no more than a kick does (${jolt.wild.toFixed(3)} a frame, the music alone ${jolt.still.toFixed(3)})`);
  assert.ok(Math.abs(wild.senses.gain - still.senses.gain) < 1e-12, 'how loud the source usually is does not depend on the slider');
}

// ── the boundary: nothing that comes in from outside can poison the quale ──
{
  // the guard every number passes
  for (const [v, want] of [[1.5, 1.5], ['1.5', 1.5], [' 2 ', 2], ['1e1', 4], ['0x10', 4], [-5, 0], [99, 4], ['-3', 0], [0, 0], [4, 4]]) {
    assert.equal(num(v, 0, 4, 'was'), want, `num(${JSON.stringify(v)}) is ${want}`);
  }
  for (const v of [NaN, Infinity, -Infinity, '', '   ', 'x', '12px', 'Infinity', 'NaN', null, undefined, true, false, [], [3], {}, 10n, () => 1]) {
    assert.equal(num(v, 0, 4, 'was'), 'was', `num(${typeof v} ${String(v)}) keeps the last good value`);
  }
}
// A field as the app builds it, with every input the quale takes (and a param the senses have not been told of).
const cleanParams = () => ({ ...STARTS, someday: 0.25 });
function cleanField(music, t) {
  const m = music.to(t);
  return {
    params: cleanParams(), dt: 1 / 60, time: t,
    audio: { bands: { ...m.bands }, beat: { ...m.beat }, mids: { ...m.mids }, highs: { ...m.highs }, rms: m.rms, spectrum: m.spectrum, waveform: null },
    pose: { people: [{ confidence: 0.9 }] }, channels: { 'pose.rel.head.x': 0.4, 'pose.rel.head.y': -0.2 },
  };
}
// what take() gives besides the ears: clean, whatever came in
function cleanOut(s, what) {
  const p = s.params;
  for (const k in SLIDERS) if (!(typeof p[k] === 'number' && p[k] >= SLIDERS[k][0] && p[k] <= SLIDERS[k][1])) assert.fail(`${what}: ${k} came through as ${typeof p[k]} ${String(p[k])}`);
  for (const k in SELECTS) if (!SELECTS[k].includes(p[k])) assert.fail(`${what}: ${k} came through as ${String(p[k])}`);
  for (const k in TOGGLES) if (typeof p[k] !== 'boolean') assert.fail(`${what}: ${k} came through as ${typeof p[k]}`);
  if (!(s.dt >= 0 && s.dt <= 2)) assert.fail(`${what}: dt came through as ${s.dt}`);
  if (!((s.seen === 0 || s.seen === 1) && s.headX >= -2 && s.headX <= 2 && s.headY >= -2 && s.headY <= 2)) assert.fail(`${what}: the performer came through as ${s.seen}, ${s.headX}, ${s.headY}`);
}
const NONSENSE = [NaN, 'x', undefined, null, Infinity, -Infinity, '', {}, []];      // no value at all
const ODD = [true, -1, '1.5', 1e12];                         // values, of a sort: taken where they mean something, held to range
{
  // one frame in which every input is the same bad value: it costs that frame at most
  const music = makeMusic('song', 126), ref = makeShow();
  const cases = [...NONSENSE, ...ODD].map((v) => ({ v, show: makeShow() }));
  const BAD = 60 * 4;
  for (let i = 1; i <= 60 * 7; i++) {
    const t = i / 60, f = cleanField(music, t);
    const sRef = ref.frame(f);
    for (const { v, show } of cases) {
      const what = `after one frame of ${typeof v} ${String(v)}`;
      let g = f;
      if (i === BAD) {
        g = cleanField(music, t);
        for (const k in g.params) g.params[k] = v;
        g.params.extra = v;
        g.dt = v; g.time = v;
        g.audio = { bands: { bass: v, mids: v, highs: v, total: v }, beat: { active: v, pulse: v }, mids: { active: v, pulse: v }, highs: { active: v, pulse: v }, rms: v, spectrum: v, waveform: v };
        g.pose = { people: [{ confidence: v }] }; g.channels = { 'pose.rel.head.x': v, 'pose.rel.head.y': v };
      }
      const s = show.frame(g);
      sane(show, what); cleanOut(s, what);
      if (i === BAD + 1) {
        for (const k in sRef.params) assert.equal(s.params[k], sRef.params[k], `${what}: ${k} is what the performer set again`);
        assert.equal(s.dt, sRef.dt, `${what}: the step is the app's again`);
      }
      if (i === BAD + 120 && NONSENSE.includes(v)) {
        for (const k of HEARD) assert.ok(Math.abs(show.o[k] - ref.o[k]) < 0.02, `${what}: ${k} is where it would have been (${show.o[k].toFixed(3)} for ${ref.o[k].toFixed(3)})`);
        assert.ok(show.o.beatCount === ref.o.beatCount && Math.abs(show.S.t - ref.S.t) < 0.03 && Math.abs(show.S.u - ref.S.u) < 0.01 && show.S.cur.type === ref.S.cur.type, `${what}: the journey is where it would have been (t ${show.S.t.toFixed(3)} for ${ref.S.t.toFixed(3)})`);
        assert.ok(Math.abs(s.headX - sRef.headX) < 1e-9 && s.seen === sRef.seen, `${what}: the performer is seen where they are`);
      }
    }
  }
  const tEnd = ref.S.t;
  ref.frame(cleanField(music, 7 + 1 / 60));
  for (const { v, show } of cases) {
    const t0 = show.S.t;
    show.frame(cleanField(music, 7 + 1 / 60));
    assert.ok(Math.abs((show.S.t - t0) - (ref.S.t - tEnd)) < 1e-3 && show.S.t > t0, `after one frame of ${typeof v} ${String(v)} the journey goes on at its pace`);
  }
}
{
  // each input on its own, each bad value in turn: the frame's own numbers are clean, the value before it stands
  // (or, for an odd value that means something, is taken and held to its range), and nothing is left behind
  const music = makeMusic('steady', 126), ref = makeShow(), show = makeShow();
  const at = (path) => (f, v) => { const keys = path.split('/'); let o = f; for (const k of keys.slice(0, -1)) o = o[k]; o[keys[keys.length - 1]] = v; };
  const INPUTS = ['params', 'dt', 'time', 'audio', 'audio/bands', 'audio/bands/bass', 'audio/bands/mids', 'audio/bands/highs', 'audio/bands/total', 'audio/rms',
    'audio/beat', 'audio/beat/active', 'audio/beat/pulse', 'audio/mids', 'audio/mids/pulse', 'audio/highs', 'audio/highs/pulse', 'audio/spectrum',
    'pose', 'pose/people', 'pose/people/0', 'pose/people/0/confidence', 'channels', 'channels/pose.rel.head.x', 'channels/pose.rel.head.y',
    ...Object.keys(cleanParams()).map((k) => `params/${k}`)];
  let i = 0;
  const clean = () => { i++; const f = cleanField(music, i / 60); ref.frame(cleanField(music, i / 60)); return f; };
  for (const path of INPUTS) {
    for (const v of [...NONSENSE, 'constructor', '__proto__', ...ODD]) {
      const what = `${path} = ${typeof v} ${String(v)}`;
      const f = clean();
      at(path)(f, v);
      const s = show.frame(f);
      sane(show, what); cleanOut(s, what);
      const key = path.startsWith('params/') ? path.slice(7) : null, good = cleanParams()[key];
      if (key in SLIDERS) assert.equal(s.params[key], num(v, SLIDERS[key][0], SLIDERS[key][1], good), `${what}: a slider takes a number in its range, or stays`);
      else if (key in SELECTS) assert.equal(s.params[key], good, `${what}: a select takes one of its options, or stays`);
      else if (key in TOGGLES) assert.equal(s.params[key], ODD.includes(v) ? true : good, `${what}: a toggle takes on or off (a number that is not 0 is on), or stays`);
      else if (key === 'someday') assert.equal(s.params.someday, num(v, -Infinity, Infinity, 0.25), `${what}: a param the senses were not told of, a number when it first came, takes a number or stays`);
      else if (path === 'dt') { const step = num(v, 0, Infinity, 1 / 60); assert.equal(s.dt, step <= 2 ? step : 1 / 60, `${what}: the step is a time of 0..2 s, or the last one`); }
      cleanOut(show.frame(clean()), `after ${what}`); sane(show, `after ${what}`);
    }
  }
  for (let k = 0; k < 60 * 5; k++) show.frame(clean());
  const s = show.frame(clean()), sRef = ref.frame(cleanField(music, i / 60));
  for (const k in sRef.params) assert.equal(s.params[k], sRef.params[k], `after every bad input in turn, ${k} is what the performer set`);
  for (const k of ['energy', 'bass', 'mids', 'highs', 'on', 'calm', 'build']) assert.ok(Math.abs(show.o[k] - ref.o[k]) < 0.03, `after every bad input in turn, ${k} is where it would have been (${show.o[k].toFixed(3)} for ${ref.o[k].toFixed(3)})`);
  assert.ok(Math.abs(show.hear.bpm - 126) < 1.3 && show.o.beatConf > 0.9, `…and the beat is still held (${show.hear.bpm.toFixed(1)} bpm)`);
  assert.ok(s.headX === sRef.headX && s.headY === sRef.headY && s.seen === 1, '…and the performer is seen where they are');
}
{
  // no field, an empty one, nothing but nonsense for seconds on end: no throw, clean numbers, and the journey goes on
  const show = makeShow();
  for (const f of [undefined, null, 0, 'field', {}, { params: null, audio: 7, pose: 'x', channels: 3 }]) { cleanOut(show.frame(f), `a field that is ${String(f)}`); sane(show, `a field that is ${String(f)}`); }
  const music = makeMusic('steady', 126);
  let i = 0;
  for (; i < 300; i++) show.frame(cleanField(music, (i + 1) / 60));
  const t0 = show.S.t;
  for (; i < 480; i++) {
    const v = NONSENSE[i % NONSENSE.length], f = { params: { pace: v, wrath: v, glow: v, trails: v, seed: v, reactivity: v, poseReactivity: v, mode: v, palette: v, auto: v }, dt: v, time: v, audio: v, pose: v, channels: v };
    cleanOut(show.frame(f), 'three seconds of nonsense'); sane(show, 'three seconds of nonsense');
  }
  assert.ok(show.S.t - t0 > 3 * clockAt(0) * 0.99, `through three seconds of nonsense the journey goes on at the last good step (${(show.S.t - t0).toFixed(2)} of its seconds)`);
  // values kept from an earlier visit arrive as strings: they are numbers from the first frame on
  const senses = makeSenses(SELECTS);
  const s = senses.take({ params: { pace: '2', wrath: '0.5', glow: ' 1.5 ', trails: '0.4', seed: '7', reactivity: '0.5', poseReactivity: '2', mode: 'nowhere', detail: 'toString' }, dt: '0.016', time: '3' });
  assert.deepEqual([s.params.pace, s.params.wrath, s.params.glow, s.params.trails, s.params.seed, s.params.reactivity, s.params.poseReactivity, s.dt], [2, 0.5, 1.5, 0.4, 7, 0.5, 2, 0.016], 'numbers that arrive as strings are numbers from the first frame');
  assert.deepEqual([s.params.mode, s.params.detail], ['journey', 'auto'], 'a select that never had a good value starts at its first option');
  assert.equal(s.o, senses.o, 'what the picture hears is one object, written in place');
  for (const v of [false, 0, '0', -0]) assert.equal(senses.take({ params: { auto: v } }).params.auto, false, `a toggle given ${typeof v} ${String(v)} is off`);
  assert.equal(senses.take({ params: { auto: 1 } }).params.auto, true, 'a toggle given 1 is on');
  // a param the senses were not told of is passed on as it came; one that was a number when it first came stays a number
  const later = makeSenses(SELECTS);
  assert.equal(later.take({ params: { someday: 3, lamp: false, word: null } }).params.someday, 3, 'a param the senses were not told of is passed on');
  for (const v of ['x', '', null, undefined, NaN, Infinity, {}, true]) assert.equal(later.take({ params: { someday: v } }).params.someday, 3, `…and, a number when it first came, keeps its last one when given ${typeof v} ${String(v)}`);
  assert.deepEqual([later.take({ params: { someday: '4.5' } }).params.someday, later.take({ params: { someday: -1e6 } }).params.someday], [4.5, -1e6], '…takes a number that is spelt, and any finite one (its range is not known)');
  for (const v of ['y', 1, false, 0, true, 'z']) assert.equal(later.take({ params: { lamp: v } }).params.lamp, v, `one that was not a number when it first came is passed on as it comes (${typeof v} ${String(v)})`);
  assert.equal(later.take({ params: { lamp: NaN, word: 7 } }).params.lamp, 'z', '…though never a number gone bad');
  assert.equal(later.take({ params: { word: 'x' } }).params.word, 7, 'one that came empty at first is taken for what it is when it is first something');
  // the performer: seen when the camera is fairly sure of them; their head counts for as much as `poseReactivity` says
  const head = { 'pose.rel.head.x': 0.4, 'pose.rel.head.y': -0.2 }, who = (c) => ({ people: [{ confidence: c }] });
  const seen = (pose) => senses.take({ pose, channels: head }).seen;
  assert.deepEqual([seen(who(0.9)), seen(who(0.3)), seen(who(0.2)), seen({ people: [] }), seen(null)], [1, 1, 0, 0, 0], 'the performer is seen when the camera is fairly sure of them');
  for (const r of [0, 1, 2]) {
    const s2 = senses.take({ params: { poseReactivity: r }, pose: who(0.9), channels: head });
    assert.ok(Math.abs(s2.headX - 0.4 * r) < 1e-12 && Math.abs(s2.headY + 0.2 * r) < 1e-12, `at poseReactivity ${r} the head counts ${r} times (${s2.headX}, ${s2.headY})`);
  }
  const gone = senses.take({ params: { poseReactivity: 2 }, pose: null, channels: null });
  assert.ok(gone.headX === 0 && gone.headY === 0 && gone.seen === 0, 'with no camera there is no head to follow');
}
{
  // the audio frame has one reader, the brain's first lines: whatever is in it, the brain's numbers stay in range
  const brain = makeBrain(), r = rng(7);
  const junk = [NaN, undefined, null, -1, 0, 1e-9, 0.3, 1, 7, 1e9, Infinity, -Infinity, '0.5', 'x', {}, [], true];
  const spectra = [null, undefined, new Uint8Array(0), new Uint8Array(3), new Uint8Array(512).fill(255), new Float32Array(64).fill(NaN), [1, 2, NaN, 'x'], 'spectrum', 42, {}, { length: 700 }, { length: -5 }, { length: 'x' },
    new BigInt64Array(64).fill(3n), new BigUint64Array(512), [1n, 2n, 3n, 4n], [Symbol('a'), Symbol('b'), Symbol('c')], [0.5, Symbol('a'), {}, 'x', null, [], 9n, 0.5], { length: 8n }, { length: Symbol('n') }, { length: {} }, { length: Infinity }];
  const any = () => (r() < 0.4 ? junk[Math.floor(r() * junk.length)] : r());
  let t = 0;
  for (let i = 0; i < 2500; i++) {
    const onset = () => (r() < 0.05 ? any() : { active: r() < 0.1 ? any() : r() < 0.05, pulse: any() });
    const f = r() < 0.03 ? any() : { bands: r() < 0.05 ? any() : { bass: any(), mids: any(), highs: any(), total: any() }, beat: onset(), mids: onset(), highs: onset(), rms: any(), spectrum: spectra[Math.floor(r() * spectra.length)] };
    t = r() < 0.05 ? any() : (typeof t === 'number' && t - t === 0 ? t : 0) + 1 / 60;
    const bad = outOfRange(brain.step(f, r() < 0.15 ? any() : 1 / 60, t), UNIT);
    if (bad) assert.fail(`the brain on junk: ${bad} (step ${i})`);
  }
  // a level goes through the guard a slider goes through: junk in its place is silence for that step (and a
  // missing total the mean of the bands), a string that spells a number is that number
  const A = makeBrain(), B = makeBrain(), tune = makeMusic('steady', 126);
  const bad = [NaN, Infinity, -Infinity, 'x', '', null, undefined, {}, [], true];
  for (let i = 1; i <= 480; i++) {
    const m = tune.to(i / 60), v = bad[Math.floor(i / 14) % bad.length], hit = i % 7 === 0, spelt = i % 5 === 0;
    const fa = { bands: { ...m.bands }, beat: { ...m.beat }, mids: { ...m.mids }, highs: { ...m.highs }, rms: m.rms, spectrum: m.spectrum };
    const fb = { bands: { ...m.bands }, beat: { ...m.beat }, mids: { ...m.mids }, highs: { ...m.highs }, rms: m.rms, spectrum: m.spectrum };
    if (hit && i % 2) {
      fa.bands.bass = fa.bands.highs = fa.bands.total = fa.rms = v;
      fb.bands.bass = fb.bands.highs = 0; fb.bands.total = m.bands.mids / 3;
      delete fb.rms;                                                            // (a loudness that cannot be read is a loudness that was not given)
    } else if (hit) {
      fa.bands.mids = v;
      fb.bands.mids = 0;
    } else if (spelt) {
      fb.bands.total = m.bands.total / 2;                                       // (not the mean of the bands: it has to be read)
      for (const k in fb.bands) fa.bands[k] = String(fb.bands[k]);
      fa.rms = ` ${m.rms} `;
    }
    // (the app's own beat detector is not listened to: whatever it says)
    fa.beat = fa.mids = fa.highs = i % 3 ? { active: i % 2 === 0, pulse: v } : v;
    const a = A.step(fa, 1 / 60, i / 60), b = B.step(fb, 1 / 60, i / 60);
    for (const k in b) {
      const same = typeof b[k] === 'object' ? b[k].every((x, j) => x === a[k][j]) : a[k] === b[k];
      if (!same) assert.fail(`${hit ? `${typeof v} ${String(v)} for a level is not silence` : 'a level spelt as a string is not its number'}: ${k} is ${a[k]} for ${b[k]} (step ${i})`);
    }
  }
  assert.ok(A.o.kickCount >= tune.kicks.length - 2 && A.o.beatConf > 0.9, `and the beat is heard through it (${A.o.kickCount} kicks of ${tune.kicks.length}, trust ${A.o.beatConf.toFixed(2)})`);
  // …and junk for the level of a source that is silent is not sound
  const mute = makeBrain();
  for (let i = 1; i <= 240; i++) mute.step({ bands: { bass: 0, mids: 0, highs: 0, total: 0 }, rms: bad[i % bad.length], spectrum: new Uint8Array(64) }, 1 / 60, i / 60);
  assert.ok(mute.o.on === 0, `junk for a level is not sound (on ${mute.o.on})`);
  // a steady sound has no kick in it, whatever the app's own detector says of it
  const calm = makeBrain(), odd = ['x', {}, [], 1, Infinity, NaN, null, undefined, true];
  for (let i = 1; i <= 120; i++) {
    const beat = { active: odd[i % odd.length], pulse: odd[(i >> 3) % odd.length] };
    calm.step({ bands: { bass: 0.3, mids: 0.3, highs: 0.2, total: 0.27 }, beat, mids: beat, highs: beat, rms: 0.3, spectrum: new Uint8Array(64).fill(90) }, 1 / 60, i / 60);
  }
  assert.ok(calm.o.kickCount === 0 && calm.o.on === 1, `a steady sound is no kick (${calm.o.kickCount} heard)`);
  // a spectrum that claims a billion bins does not stall the frame
  const t0 = performance.now();
  calm.step({ bands: { bass: 0.3, mids: 0.3, highs: 0.2, total: 0.27 }, rms: 0.3, spectrum: { length: 1e9 } }, 1 / 60, 121 / 60);
  assert.ok(performance.now() - t0 < 500, `a spectrum of absurd length is not walked (${(performance.now() - t0).toFixed(0)} ms)`);
}
{
  // a spectrum is a list of numbers, bytes as the analyser gives them or levels of 0..1, and which of the two is
  // told off the array of each step: the same sound reads the same either way, and one frame of the other kind
  // (the first one, even) is not remembered
  const bytes = makeBrain(), levels = makeBrain(), late = makeBrain(), mixed = makeBrain(), tune = makeMusic('steady', 126);
  const asLevels = new Float32Array(64), blank = new Float32Array(64);
  for (let i = 1; i <= 240; i++) {
    const m = tune.to(i / 60), other = { ...m, spectrum: asLevels };
    for (let j = 0; j < 64; j++) asLevels[j] = m.spectrum[j] / 255;
    const a = bytes.step(m, 1 / 60, i / 60), b = levels.step(other, 1 / 60, i / 60);
    const c = late.step(i === 1 ? { ...m, spectrum: blank } : m, 1 / 60, i / 60), d = mixed.step(i & 1 ? other : m, 1 / 60, i / 60);
    for (let j = 0; j < NSPEC; j++) {
      if (Math.abs(b.spec[j] - a.spec[j]) > 1e-6 || Math.abs(d.spec[j] - a.spec[j]) > 1e-6) assert.fail(`a spectrum in levels of 0..1 does not read as the same spectrum in bytes (band ${j} at step ${i}: ${b.spec[j]} and, the two kinds taking turns, ${d.spec[j]} for ${a.spec[j]})`);
      if (i > 180 && Math.abs(c.spec[j] - a.spec[j]) > 1e-3) assert.fail(`a first spectrum of another kind is remembered (band ${j} reads ${c.spec[j]} for ${a.spec[j]}, three seconds on)`);
    }
  }
  // a bin that is no finite number is an empty bin: it costs itself, not its band, and nothing throws
  const whole = makeBrain(), holed = makeBrain(), flat = new Array(64).fill(0.5), holes = flat.map((v, j) => (j % 3 === 1 ? [NaN, 7n, Symbol('x'), 'x', null, {}, Infinity, -Infinity][(j >> 1) % 8] : v));
  for (let i = 1; i <= 60; i++) {
    const f = { bands: { bass: 0.3, mids: 0.3, highs: 0.2, total: 0.27 }, rms: 0.3 };
    whole.step({ ...f, spectrum: flat }, 1 / 60, i / 60); holed.step({ ...f, spectrum: holes }, 1 / 60, i / 60);
  }
  // (every third bin is a hole: a band two bins wide or more has a whole one in it, a narrower one may have
  // nothing but the slope into a hole)
  assert.ok(holed.o.spec.every((v) => v >= 0 && v <= 0.5 + 1e-6) && holed.o.spec.slice(24).every((v) => Math.abs(v - 0.5) < 1e-6), `bins that are no numbers are empty bins among the others (the bands read ${Array.from(holed.o.spec, (v) => v.toFixed(2)).join(' ')})`);
  assert.ok(whole.o.spec.every((v) => Math.abs(v - 0.5) < 1e-6), 'a flat spectrum in a plain array reads flat');
}
{
  // a frame whose audio cannot be read leaves no hit behind: what is found again a frame later, as loud as it was
  // before, did not rise (nor does the beat grid notice)
  const spoil = [() => null, () => ({}), (f) => ({ ...f, rms: NaN, spectrum: null }), (f) => ({ ...f, rms: 'x', spectrum: { length: -1 } })];
  for (const fps of [30, 60, 144]) {
    const A = makeBrain(), B = makeBrain(), tune = makeMusic('steady', 126);
    let bad = 0;
    for (let i = 1; i <= fps * 30; i++) {
      const m = tune.to(i / fps), lost = i > fps * 4 && i % 53 === 0;
      if (lost) bad++;
      const a = A.step(lost ? spoil[bad % spoil.length](m) : m, 1 / fps, i / fps), b = B.step(m, 1 / fps, i / fps);
      if (a.kickCount > b.kickCount) assert.fail(`at ${fps} fps a frame that could not be read is followed by a kick that was never played (${a.kickCount} for ${b.kickCount}, at ${(i / fps).toFixed(2)} s)`);
      let e = a.beatCount + a.beatPhase - b.beatCount - b.beatPhase;
      e -= Math.round(e);
      if (Math.abs(a.bpm - b.bpm) > 0.2 || Math.abs(e) > 0.02) assert.fail(`at ${fps} fps a frame that could not be read moves the beat grid (${a.bpm.toFixed(2)} bpm for ${b.bpm.toFixed(2)}, ${e.toFixed(3)} of a beat apart, at ${(i / fps).toFixed(2)} s)`);
    }
    // (a kick that fell in such a frame is heard a frame late, for it is still louder than what was before it)
    assert.ok(bad >= 12 && B.o.kickCount >= 60, `(${bad} such frames at ${fps} fps)`);
    assert.equal(A.o.kickCount, B.o.kickCount, `at ${fps} fps every kick is heard, and no other, through frames that could not be read`);
  }
  // …and two hits are two hits: a kick a sixth of a second after another is heard, one that comes again before
  // the last one is over is the same kick
  for (const [gap, want] of [[10, 2], [6, 1]]) {
    const roll = makeBrain();
    for (let i = 1; i <= 120; i++) {
      const since = i < 60 ? 99 : (i - (i >= 60 + gap ? 60 + gap : 60)) / 60, kick = Math.exp(-since * 25);
      roll.step({ bands: { bass: 0.2 + 0.6 * kick, mids: 0.3, highs: 0.2, total: 0.23 + 0.2 * kick }, rms: 0.2 + 0.3 * kick, spectrum: new Uint8Array(64).fill(90).fill(120 + Math.round(110 * kick), 0, 3) }, 1 / 60, i / 60);
    }
    assert.equal(roll.o.kickCount, want, `two kicks ${(gap / 60).toFixed(2)} s apart are heard as ${want}`);
  }
}
{
  // the quale reads the field through the senses and nowhere else
  const src = QUALE.replace(/\/\/[^\n]*/g, '');
  assert.ok(/senses\.take\(field\)/.test(src), 'guardian.js takes the field through its senses');
  const direct = src.match(/\bfield\s*\.\s*\w+/g) || [];
  assert.deepEqual(direct, [], `guardian.js reads nothing off the field itself (found ${direct.join(', ')}): a new input goes through guardian/senses.js`);
  // …and what the senses made of it goes where it belongs, as it is. (The file cannot be run here: these are
  // read off its source. Whoever rewires one of them rewrites its line here, knowing what it was for.)
  assert.ok(/\bdt\s*=\s*sensed\.dt\s*[,;]/.test(src), 'the frame\'s step is the senses\' dt as it is: "dt = sensed.dt", not cut down or held up on the way (the journey, the trails and the ears take the same one)');
  assert.ok(/\bo\s*:\s*senses\.o\s*[,}]/.test(src), 'the director is handed what the picture hears: "o: senses.o" in its inputs (not the listening brain\'s own output, which does not know the `reactivity` slider)');
  assert.ok(/uniform4fv\(\s*U\('uKick'\)\s*,\s*senses\.o\.kicks\s*\)/.test(src), 'the shaders\' uKick is the picture\'s kick waves: "senses.o.kicks" (the brain\'s own ring has every soft idle kick in it, and real ones at reactivity 0)');
  assert.ok(/\(\s*sensed\.seen\s*-\s*now\.presence\s*\)/.test(src), 'the gaze turns to the performer only while the camera sees one: presence eases towards "sensed.seen"');
  assert.ok(/governor\.step\(\s*now\.unjudged\s*,\s*S\.diving\s*,\s*detail !== 'auto' \|\| document\.hidden\s*,\s*sensed\.gap\s*,\s*S\.left\s*\)/.test(src), 'the detail governor is told of dives (and how long until the next), of a detail set by hand, of a hidden page and of pauses: "governor.step(now.unjudged, S.diving, detail !== \'auto\' || document.hidden, sensed.gap, S.left)"');
  assert.ok(/governor\.frame\(\s*now - rafLast\s*,\s*govPlain\s*,\s*govBusy\s*,\s*!govDrew\s*\)/.test(src), 'the detail governor is told of every frame what kind it was: "governor.frame(now - rafLast, govPlain, govBusy, !govDrew)"');
  assert.ok(/makeGovernor\(\s*undefined\s*,\s*learnt\s*\)/.test(src) && /govScale\s*=\s*governor\.canvas\(/.test(src), 'what the governor has learnt outlives the quale, and goes by the canvas: "makeGovernor(undefined, learnt)", "govScale = governor.canvas(…)"');
  assert.ok(/\bpx\s*=\s*sensed\.headX\s*,\s*py\s*=\s*sensed\.headY\s*;/.test(src), 'the gaze follows the performer\'s head, x for x and y for y: "px = sensed.headX, py = sensed.headY"');
}

{
  // the pause the app tells of reaches whoever asks (the detail governor does); with none told, it is the step itself
  const senses = makeSenses(SELECTS);
  assert.equal(senses.take({ dt: 0.1, renderDt: 40 }).gap, 40, 'forty seconds since the app last drew are forty seconds');
  for (const junk of [undefined, null, NaN, Infinity, 'x']) assert.equal(senses.take({ dt: 0.1, renderDt: junk }).gap, 0.1, `a pause of ${junk} is none`);
  assert.equal(senses.take({ dt: 0.1, renderDt: -3 }).gap, 0, 'nor does time run backwards');
}

// ── the frame's step is the app's own, whatever its length ──
{
  // the same music at 144, 60, 30, 5 frames a second and at 1: the same journey
  const runs = [144, 60, 30, 5, 1].map((fps) => {
    const show = makeShow({ pace: 2 }), worlds = [];
    play(show, makeMusic('steady', 126), fps, 60, (S) => { if (S.switched) worlds.push(S.cur.type + S.cur.seed); }, `at ${fps} fps`);
    return { fps, t: show.S.t, worlds, bpm: show.hear.bpm, conf: show.hear.beatConf };
  });
  const base = runs[1];
  for (const r of runs) {
    assert.ok(Math.abs(r.t / base.t - 1) < 0.05, `at ${r.fps} fps the journey runs at the same speed (${r.t.toFixed(1)} of its seconds in 60, ${base.t.toFixed(1)} at 60 fps)`);
    assert.ok(Math.abs(r.worlds.length - base.worlds.length) <= 1 && r.worlds.length >= 2, `at ${r.fps} fps as many dives (${r.worlds.length} for ${base.worlds.length})`);
    const n = Math.min(r.worlds.length, base.worlds.length);
    assert.deepEqual(r.worlds.slice(0, n), base.worlds.slice(0, n), `at ${r.fps} fps the same worlds in the same order`);
    if (r.fps >= 10) assert.ok(Math.abs(r.bpm - 126) < 1.3 && r.conf > 0.9, `at ${r.fps} fps the beat is found (${r.bpm.toFixed(1)} bpm)`);
  }
}
for (const days of [0, 12]) {
  // a stall: the app hands over a tenth of a second for a frame that took a third of one, and its clock says so.
  // The ears go by the clock (the music did not wait), so the grid is still on the beat afterwards. (And the
  // same on a clock that has been running for days.)
  const show = makeShow(), music = makeMusic('steady', 126), h = show.hear, P = music.P, t0 = days * 86400;
  let t = 0, worst = 0;
  for (let i = 1; i <= 60 * 12; i++) {
    const stall = i === 60 * 8;
    t += stall ? 0.35 : 1 / 60;
    show.field.audio = music.to(t); show.field.dt = stall ? 0.1 : 1 / 60; show.field.time = t0 + t;
    show.frame();
    sane(show, 'a stall');
    if (stall) assert.ok(Math.abs(h.dt - 0.35) < 1e-6, `the ears take a stall at its true length (${h.dt.toFixed(3)} s for 0.35)`);
    if (stall || (t > 8.3 && t < 8.8)) { let e = h.beatCount + h.beatPhase - t / P; e -= Math.round(e); worst = Math.max(worst, Math.abs(e) * P); }
  }
  assert.ok(worst < 0.04, `after a stall${days ? `, ${days} days in,` : ''} the grid is still on the beat (off by ${(worst * 1000).toFixed(0)} ms)`);
  assert.ok(Math.abs(h.bpm - 126) < 1.3 && h.beatConf > 0.9, '…and the beat is held through it');
}
{
  // the longest step: the ears never take one as longer than a second and a half, by the clock or at its word…
  const brain = makeBrain();
  brain.step(null, 1 / 60, 0);
  assert.deepEqual([brain.step(null, 0.1, 10).dt, brain.step(null, 5, 10).dt, brain.step(null, 0.5, 10.5).dt, brain.step(null, 0, 10.5).dt, brain.step(null, undefined, 10.75).dt], [1.5, 1.5, 0.5, 0, 0.25],
    'a step is as long as it is said to be, or as the clock says where it was cut short or not given, and never longer than 1.5 s');
  // …and for the picture a step longer than any there is, is no step at all: the last good one stands, and the
  // journey does not leap
  const show = makeShow(), music = makeMusic('steady', 126);
  play(show, music, 60, 3);
  const before = show.S.t, at = (dt, i) => { show.field.audio = music.to(3 + i / 60); show.field.dt = dt; show.field.time = 3 + i / 60; return show.frame().dt; };
  assert.equal(at(1e12, 1), 1 / 60, 'a step of 1e12 s is no step: the last good one stands');
  assert.ok(show.S.t - before < 0.03, `…and the journey does not leap (it moved ${(show.S.t - before).toFixed(3)} of its seconds)`);
  assert.deepEqual([at(2, 2), at(2.001, 3), at(Infinity, 4), at('7', 5), at(0.25, 6), at(-3, 7)], [2, 2, 2, 2, 0.25, 0], 'the longest step there is, is 2 s; a negative one is no time at all');
}
{
  // the kick waves are told in the ears' time, as the kicks are: at full listening the picture's four are the
  // last four kicks the ears heard, to the millisecond, whatever the frame's step says of itself (the app cut
  // it short after a stall; a frame that takes no time while the clock runs on). So waves never pile up.
  const show = makeShow(), music = makeMusic('steady', 126), h = show.hear, o = show.o;
  let t = 0, worst = 0, close = 30;
  for (let i = 1; i <= 60 * 16; i++) {
    const stall = i === 60 * 6, held = i > 60 * 9 && i <= 60 * 12;
    t += stall ? 0.35 : 1 / 60;
    show.field.audio = music.to(t); show.field.dt = stall ? 0.1 : held ? 0 : 1 / 60; show.field.time = t;
    show.frame();
    sane(show, 'the kick waves');
    if (t < 3) continue;
    for (let k = 0; k < 4; k++) worst = Math.max(worst, Math.abs(o.kicks[k] - h.kicks[k]));
    close = Math.min(close, o.kicks[1] - o.kicks[0]);
  }
  assert.ok(worst < 1e-3, `the picture's kick waves are the ears' last four kicks (off by up to ${worst.toFixed(4)} s)`);
  assert.ok(close > 0.4, `no two waves start on top of each other (${close.toFixed(3)} s apart at the least)`);
}

// ── the post chain's driver: a kaleidoscope that eases open and shut, rings that are born and die at nothing ──
const driveIn = (over = {}) => ({ mirrors: 0, trip: 0.5, kicks: new Float32Array(4).fill(99), on: 1, bass: 0.3, kick: 0, reach: 0.78, ...over });
const PUSH_MOST = 0.045;        // the most a ring may move the picture (screen units): much more, and the face stops reading
{
  // the kaleidoscope opens and closes over seconds, the same seconds at any frame rate, and never in a step
  const times = [];
  for (const fps of [24, 30, 60, 144]) {
    const dt = 1 / fps, d = makePostDrive(), inp = driveIn({ mirrors: 3 });
    let t = 0, half = 0, full = 0, prev = 0;
    while (!full && t < 20) {
      const o = d.step(dt, inp); t += dt;
      assert.ok(o.mirrors >= prev && o.mirrors - prev < 0.6 * dt + 1e-9, `the kaleidoscope opens smoothly at ${fps} fps`);
      if (!half && o.mirrors >= 0.5) half = t;
      if (o.mirrors === 1) full = t;
      prev = o.mirrors;
    }
    inp.mirrors = 0;
    let gone = 0;
    for (t = 0; !gone && t < 20;) {
      const o = d.step(dt, inp); t += dt;
      assert.ok(o.mirrors <= prev && prev - o.mirrors < 0.9 * dt + 1e-9, `the kaleidoscope closes smoothly at ${fps} fps`);
      if (o.mirrors === 0) gone = t;
      prev = o.mirrors;
    }
    times.push([fps, half, full, gone]);
  }
  const [, half0, full0, gone0] = times[2];
  assert.ok(full0 > 1.5 && full0 < 6 && gone0 > 1 && gone0 < 6, `opening and closing take seconds (${full0.toFixed(2)} s, ${gone0.toFixed(2)} s)`);
  for (const [fps, half, full, gone] of times) {
    const slack = 1 / fps + 1 / 60 + 1e-6;       // (each run sees the moment a frame late at most)
    assert.ok(Math.abs(half - half0) < slack && Math.abs(full - full0) < slack && Math.abs(gone - gone0) < slack,
      `the kaleidoscope keeps the same time at ${fps} fps (${half.toFixed(3)} / ${full.toFixed(3)} / ${gone.toFixed(3)} s against ${half0.toFixed(3)} / ${full0.toFixed(3)} / ${gone0.toFixed(3)})`);
  }
}
{
  // the count changes only while it is closed: asked for another while open, it closes, changes, and opens again
  for (const dt of [1 / 144, 1 / 60, 1 / 24, 0.1]) {
    const d = makePostDrive(), inp = driveIn({ mirrors: 3 });
    for (let i = 0; i < 6 / dt; i++) d.step(dt, inp);
    assert.ok(d.o.mirrors === 1 && d.o.mirrorN === 3, 'three mirrors, fully open');
    const script = [[6, 0.4], [3, 0.4], [8, 9], [0, 0.7], [4, 9], [5, 5], [2, 9]];      // [count asked for, for how many seconds]
    let prevM = 1, prevN = 3, changes = 0, sawClosed = false;
    for (const [want, secs] of script) {
      inp.mirrors = want;
      for (let i = 0; i < secs / dt; i++) {
        const o = d.step(dt, inp);
        assert.ok(MIRRORS.includes(o.mirrorN), 'the count is always one a kaleidoscope can have');
        if (o.mirrorN !== prevN) {
          changes++;
          assert.equal(prevM, 0, `the count changed (${prevN} to ${o.mirrorN}) while the kaleidoscope was closed`);
          assert.equal(o.mirrorN, want, 'it changed to the count asked for');
        }
        assert.ok(Math.abs(o.mirrors - prevM) < 0.9 * dt + 1e-9, 'the kaleidoscope never moves in a step, whatever is asked');
        if (o.mirrors === 0) sawClosed = true;
        prevM = o.mirrors; prevN = o.mirrorN;
      }
      // a count no kaleidoscope has is "none"; anything else is where it ends up
      if (secs >= 5) assert.ok(MIRRORS.includes(want) ? d.o.mirrors === 1 && d.o.mirrorN === want : d.o.mirrors === 0, `asked for ${want}: settled (${d.o.mirrorN} mirrors at ${d.o.mirrors})`);
    }
    // 3 (open) → 6 for a moment → back to 3: it opens again without a change; then 8, 4, 2, each by way of closed
    assert.equal(changes, 3, `the count changed three times in the script (${changes})`);
    assert.ok(sawClosed, 'it did close on the way');
  }
  for (const junk of ['off', undefined, null, NaN, 5, -3, '3']) {
    const d = makePostDrive();
    for (let i = 0; i < 120; i++) d.step(1 / 60, driveIn({ mirrors: junk }));
    assert.equal(d.o.mirrors, 0, `asked for ${junk}: no mirrors`);
  }
}
{
  // the whole chain on a song: the ears, the journey, and a kaleidoscope left to itself. The build before a drop
  // finds it shut or shuts it, so that the figure stands alone; the drop throws it open.
  const P = 60 / 126;
  let drops = 0, shut = 0, open = 0;
  for (const seed of [1, 2, 3, 4]) {
    const show = makeShow(), o = show.o, d = makePostDrive(), inp = driveIn({ mirrors: AUTO, seed, phrase: 0, drops: 0, build: 0 });
    let dropAt = NaN;
    play(show, makeMusic('song', 126), 30, 3 * 64 * P, (S, t) => {
      if (o.drop) { drops++; dropAt = t; if (d.o.mirrors < 0.05) shut++; }
      inp.phrase = o.phrases; inp.drops = o.drops; inp.build = S.build;
      d.step(1 / 30, inp);
      if (Math.abs(t - dropAt - 1.3) < 1 / 60 && d.o.mirrors > 0.95) open++;
    }, 'a song and its kaleidoscope');
    assert.ok(Math.abs(o.phrases - 12) <= 1, `phrases of sixteen beats are counted (${o.phrases} in 192 beats)`);
  }
  assert.ok(drops === 12 && shut === drops && open === drops, `each drop finds the kaleidoscope shut (${shut} of ${drops}) and has it open a second later (${open})`);
  // with `reactivity` at 0 the picture keeps its own time in this too: the idle clock's phrases, 12 s each
  const deaf = makeShow({ reactivity: 0 });
  play(deaf, makeMusic('steady', 174), 30, 62, null, 'reactivity 0');
  assert.equal(deaf.o.phrases, 5, `at reactivity 0 the phrases are the idle clock's (${deaf.o.phrases} in 62 s)`);
  // …and guardian.js hands these on as they are
  const src = QUALE.replace(/\/\/[^\n]*/g, '');
  for (const [id, from] of [['phrase', 'o.phrases'], ['drops', 'o.drops'], ['build', 'S.build'], ['on', 'o.on']]) {
    assert.ok(new RegExp(`driveIn\\.${id}\\s*=\\s*${from.replace('.', '\\.')}\\s*;`).test(src), `guardian.js drives the kaleidoscope with "driveIn.${id} = ${from};"`);
  }
}
{
  // left to itself the kaleidoscope keeps time with the music: closed for a few phrases, open for a couple
  const PHRASE = 7.6;                                    // seconds (16 beats at 126 to the minute)
  // one run: phrases counted by the ears (or not at all), drops and builds as scripted; returns what it did
  // (`since`: only what happens after that many seconds is measured; `noPhrase`: what the ears give in place of a count;
  //  `dropsFrom`: before that many seconds the ears give no count of drops)
  const run = ({ seed = 1, fps = 60, secs = 600, ears = true, noPhrase = undefined, drops = [], dropsFrom = 0, builds = [], phrase = PHRASE, since = 0 }) => {
    const dt = 1 / fps, d = makePostDrive(), inp = driveIn({ mirrors: AUTO, seed, build: 0, drops: 0, phrase: ears ? 0 : noPhrase });
    const spans = [];                                    // [open?, from, to, count], by what it wants
    let prevM = 0, prevN = d.o.mirrorN, wasOpening = false, from = 0, n = 0, steepest = 0, peak = 0;
    for (let i = 0; i < secs * fps; i++) {
      const t = (i + 1) * dt;
      if (ears) inp.phrase = Math.floor(t / phrase);
      inp.drops = t < dropsFrom ? undefined : 7 + drops.filter((at) => at <= t).length;
      inp.build = builds.some(([a, z]) => t >= a && t < z) ? 1 : 0;
      const o = d.step(dt, inp);
      assert.ok(MIRRORS.includes(o.mirrorN) && o.mirrors >= 0 && o.mirrors <= 1, 'left to itself: a count a kaleidoscope can have, open between 0 and 1');
      if (o.mirrorN !== prevN) assert.equal(prevM, 0, `left to itself: the count changed (${prevN} to ${o.mirrorN}) while it was closed`);
      if (t > since) { steepest = Math.max(steepest, Math.abs(o.mirrors - prevM) / dt); peak = Math.max(peak, o.mirrors); }
      const opening = o.mirrors > prevM || o.mirrors === 1;
      if (opening !== wasOpening && (o.mirrors !== prevM || i === 0)) {
        if (i > 0) spans.push([wasOpening, from, t, n]);
        wasOpening = opening; from = t;
      }
      if (opening) n = o.mirrorN;
      prevM = o.mirrors; prevN = o.mirrorN;
    }
    return { spans, steepest, peak, d, inp };
  };
  const counts = new Set();
  for (const fps of [30, 60, 144]) {
    const { spans, steepest } = run({ fps, secs: 1500 });
    assert.ok(spans.length > 20, `left to itself it opens and closes all night (${spans.length} turns at ${fps} fps)`);
    assert.ok(steepest < 0.9, `left to itself it never moves in a step (${steepest.toFixed(2)} a second at ${fps} fps)`);
    let openFor = 0, last = 0;
    for (const [open, a, z, n] of spans.slice(1)) {
      const phrases = (z - a) / PHRASE;
      if (open) {
        openFor += z - a;
        assert.ok(phrases > 1.95 && phrases < 3.05, `open for two or three phrases (${phrases.toFixed(2)} at ${fps} fps)`);
        assert.ok(n !== 2 && MIRRORS.includes(n), `a count of its own choosing is never the plain mirror (${n})`);
        assert.notEqual(n, last, 'never the count it had last time');
        last = n; counts.add(n);
      } else assert.ok(phrases > 2.95 && phrases < 5.05, `closed for three to five phrases (${phrases.toFixed(2)} at ${fps} fps)`);
    }
    const part = openFor / (spans.at(-1)[2] - spans[1][1]);
    assert.ok(part > 0.25 && part < 0.5, `open for a good third of the night (${(100 * part).toFixed(0)}% at ${fps} fps)`);
    assert.ok(!spans[0][0] && spans[0][2] > 2.95 * PHRASE, `it begins closed, and the figure has the first phrases to itself (${spans[0][2].toFixed(1)} s)`);
  }
  assert.ok(counts.size >= 4, `in a night it has shown 3, 4, 6 and 8 mirrors (${[...counts]})`);

  // the same at any frame rate, and the order is the seed's own
  const sig = (r) => r.spans.slice(0, 14).map(([open, a, , n]) => `${open ? n : '-'}@${Math.round(a / PHRASE)}`).join(' ');
  assert.equal(sig(run({ fps: 30, secs: 700 })), sig(run({ fps: 144, secs: 700 })), 'the same turns at 30 and at 144 fps');
  assert.equal(sig(run({ seed: 5, secs: 700 })), sig(run({ seed: 5, secs: 700 })), 'the same seed, the same night');
  const nights = new Set();
  for (let seed = 1; seed <= 8; seed++) nights.add(sig(run({ seed, secs: 700 })));
  assert.ok(nights.size >= 6, `another seed, another night (${nights.size} of 8 differ)`);

  // a drop throws it open, fast, and it stays for a while
  {
    const at = 2.5 * PHRASE + 1;                         // closed, and its turn is not yet
    const calm = run({ secs: at + 3 }), hit = run({ secs: at + 3, drops: [at] });
    assert.equal(calm.d.o.mirrors, 0, 'no drop: still closed');
    assert.equal(hit.d.o.mirrors, 1, 'a drop has thrown it open within three seconds');
    const quick = run({ secs: at + 1.3, drops: [at] });
    assert.equal(quick.d.o.mirrors, 1, 'thrown open within a second and a third');
    assert.ok(hit.steepest > 0.95 && hit.steepest < 1.3, `fast, and still no step (${hit.steepest.toFixed(2)} a second)`);
    const stays = run({ secs: at + 1.9 * PHRASE, drops: [at] });
    assert.equal(stays.d.o.mirrors, 1, 'thrown open, it stays for two phrases at least');
    // …and a drop while it is open keeps it open
    const turn = run({ secs: 900 }).spans.find(([open], i) => open && i > 0);
    const late = turn[2] - 0.4 * PHRASE;                 // late in an opening
    const kept = run({ secs: late + 1.6 * PHRASE, drops: [late] });
    assert.equal(kept.d.o.mirrors, 1, 'a drop late in its opening keeps it open two phrases more');
    // …and only the drop's own opening is fast: the next one takes its time again
    const after = run({ secs: 600, drops: [at], since: at + 4 * PHRASE });
    assert.ok(after.peak === 1 && after.steepest < 0.9, `after a drop's opening the next one takes its time (${after.steepest.toFixed(2)} a second)`);
    // a count of drops seen for the first time is no drop
    assert.equal(run({ secs: at + 3, dropsFrom: at }).d.o.mirrors, 0, 'the ears\' count of drops, seen for the first time, is no drop');
  }
  // the first phrase is the figure's own: a drop as the music starts opens nothing
  assert.equal(run({ secs: 6, drops: [0.5, 3] }).d.o.mirrors, 0, 'a drop in the first phrase opens nothing');
  // the build before a drop shuts it and keeps it shut; the drop opens it again, with the count it had if it was still closing
  {
    const turn = run({ secs: 900 }).spans.find(([open], i) => open && i > 0);
    const at = turn[1] + 0.5 * PHRASE;                   // early in an opening
    const shut = run({ secs: at + 2.2, builds: [[at, at + 60]] });
    assert.equal(shut.d.o.mirrors, 0, 'a build has shut it within two seconds and a bit');
    const held = run({ secs: at + 58, builds: [[at, at + 60]], since: at + 2.2 });
    assert.equal(held.peak, 0, 'and while the build lasts it stays shut, however many phrases go by');
    const back = run({ secs: at + 20 + 1.3, builds: [[at, at + 20]], drops: [at + 20] });
    assert.equal(back.d.o.mirrors, 1, 'the drop after the build throws it open');
    // (the build's level takes a moment to fall once its drop has come: that is not another build…)
    const trail = run({ secs: at + 20 + 1.3, builds: [[at, at + 20.5]], drops: [at + 20] });
    assert.equal(trail.d.o.mirrors, 1, 'a build whose level is still falling does not shut what its drop has opened');
    // (…but the next build is one)
    const again = run({ secs: at + 28, builds: [[at, at + 20.5], [at + 25, at + 60]], drops: [at + 20] });
    assert.equal(again.d.o.mirrors, 0, 'the build after that shuts it again');
    const short = run({ secs: at + 1 + 1.3, builds: [[at, at + 1]], drops: [at + 1] });
    assert.ok(short.d.o.mirrors === 1 && short.d.o.mirrorN === turn[3], 'a drop while it was still closing opens it again as it was');
    assert.ok(short.steepest < 1.3, 'and it turned round without a step');
  }
  // with no phrases from the ears it keeps a clock of its own
  {
    for (const noPhrase of [undefined, NaN, null, 'four', Infinity]) {
      const { spans } = run({ ears: false, noPhrase, secs: 900 });
      assert.ok(spans.length > 8, `with no phrases counted for it (${noPhrase}), it still opens and closes (${spans.length} turns)`);
      for (const [open, a, z] of spans.slice(1)) assert.ok(z - a > (open ? 17 : 26) && z - a < (open ? 28 : 46), `on its own clock: ${open ? 'open' : 'closed'} for ${(z - a).toFixed(1)} s`);
    }
  }
  // taken over by the performer and handed back: never a step, and it starts its rest afresh
  {
    const d = makePostDrive(), inp = driveIn({ mirrors: AUTO, seed: 2, phrase: 0, drops: 0, build: 0 });
    const script = [[AUTO, 60], [6, 5], [AUTO, 4], [0, 3], [AUTO, 90], [3, 1], [AUTO, 30], ['off', 2], [8, 6], [AUTO, 2.2]];
    let t = 0, prevM = 0, prevN = d.o.mirrorN;
    for (const [want, secs] of script) {
      inp.mirrors = want;
      for (let i = 0; i < secs * 60; i++) {
        t += 1 / 60; inp.phrase = Math.floor(t / PHRASE);
        const o = d.step(1 / 60, inp);
        if (o.mirrorN !== prevN) assert.equal(prevM, 0, 'handed back and forth: the count changes only while it is closed');
        assert.ok(Math.abs(o.mirrors - prevM) < 0.9 / 60 + 1e-9, 'handed back and forth: never a step');
        prevM = o.mirrors; prevN = o.mirrorN;
      }
      if (want === 6) assert.ok(d.o.mirrors === 1 && d.o.mirrorN === 6, 'the performer\'s count is the count');
    }
    assert.equal(d.o.mirrors, 0, 'handed back while open, it closes: its rest starts afresh');
  }
  // whatever it is fed, it answers with numbers
  {
    const d = makePostDrive(), r = rng(11), junk = [NaN, undefined, null, 'x', Infinity, -Infinity, -4, 1e9, 0.5];
    for (let i = 0; i < 4000; i++) {
      const o = d.step(i % 9 ? 0.2 * r() : i % 2 ? 1.5 : 0, driveIn({ mirrors: i % 5 ? AUTO : MIRRORS[i % 7] || 0, seed: junk[i % 4], phrase: i % 3 ? junk[i % junk.length] : i >> 4, drops: i % 4 ? junk[(i >> 1) % junk.length] : i >> 6, build: junk[(i >> 2) % junk.length] }));
      assert.ok(MIRRORS.includes(o.mirrorN) && o.mirrors >= 0 && o.mirrors <= 1 && Number.isFinite(o.fringe), 'left to itself and fed nonsense: still numbers');
    }
  }
}
{
  // the rings of a kick as light: where the rings that move the picture are, as strong as they are at trip 1, and there at trip 0 too
  const kicks = [0.45, 0.9, 1.2, 1.3];
  for (const [on, name] of [[1, 'music'], [0, 'silence']]) {
    const still = makePostDrive(), full = makePostDrive();
    for (let i = 0; i < 120; i++) { still.step(1 / 60, driveIn({ trip: 0, on, kicks })); full.step(1 / 60, driveIn({ trip: 1, on, kicks })); }
    let lit = 0;
    for (let i = 0; i < RINGS; i++) {
      const at = i * 3, push = full.o.rings[at + 1], light = full.o.waves[at + 1];
      assert.ok(light >= 0 && light <= 1, `${name}: ring ${i} is lit 0..1 (${light})`);
      assert.ok(still.o.rings[at + 1] === 0 && still.o.waves[at + 1] === light, `${name}: ring ${i} keeps its light at trip 0, and moves nothing`);
      assert.ok(full.o.waves[at] === full.o.rings[at] && full.o.waves[at + 2] === full.o.rings[at + 2], `${name}: the light of ring ${i} is where the ring is`);
      assert.ok(Math.abs(push - light * 0.045) < 1e-6, `${name}: ring ${i} is as bright as it is strong`);
      lit += light;
    }
    assert.ok(lit > 0.1, `${name}: some ring is lit (${lit.toFixed(2)})`);
  }
}
{
  // the mandala behind the figure: its rings travel outward at their own pace, the faster for the bass, and the whole turns
  const travel = (fps, secs, bass) => {
    const d = makePostDrive(), inp = driveIn({ bass });
    let rings = 0, turned = 0, prevR = 0, prevT = 0, most = 0;
    for (let i = 0; i < secs * fps; i++) {
      const g = d.step(1 / fps, inp).ground;
      assert.ok(g[0] >= 0 && g[0] < PETAL_RINGS && g[1] >= 0 && g[1] < PETALS, `the mandala's rings and its turn stay in range (${g[0]}, ${g[1]})`);
      const dr = (g[0] - prevR + PETAL_RINGS) % PETAL_RINGS, dq = (g[1] - prevT + PETALS) % PETALS;
      rings += dr; turned += dq; most = Math.max(most, dr * fps);
      prevR = g[0]; prevT = g[1];
    }
    return { rings, turned, most };
  };
  const quiet = travel(60, 600, 0), loud = travel(60, 600, 1);
  assert.ok(quiet.rings > 0.05 * 600 && quiet.rings < 0.25 * 600, `in a quiet passage the mandala's rings travel slowly outward (${(quiet.rings / 600).toFixed(3)} a second)`);
  assert.ok(loud.rings > 2 * quiet.rings && loud.rings < 5 * quiet.rings, `the bass hurries them (${(loud.rings / quiet.rings).toFixed(2)} times)`);
  assert.ok(loud.most < 0.8, `they never race: under a ring a second (${loud.most.toFixed(2)})`);
  assert.ok(quiet.turned > 0.1 * 600 && quiet.turned < 0.6 * 600 && Math.abs(quiet.turned - loud.turned) < 1e-3, `the whole turns at a steady, slow pace (${(quiet.turned / 600).toFixed(2)} petals a second)`);
  assert.ok(quiet.rings > 2 * PETAL_RINGS && quiet.turned > 2 * PETALS, 'ten minutes take them round more than twice (the wrap is exercised)');
  for (const fps of [24, 144]) {
    const other = travel(fps, 600, 0.4), ref = travel(60, 600, 0.4);
    assert.ok(Math.abs(other.rings - ref.rings) < 0.02 && Math.abs(other.turned - ref.turned) < 0.02, `the mandala keeps the same time at ${fps} fps`);
  }
  {
    // a frame that takes no time moves nothing; bad numbers leave it where it was, in range
    const d = makePostDrive(), r = rng(3);
    for (let i = 0; i < 200; i++) d.step(1 / 60, driveIn({ bass: 0.5 }));
    const a0 = d.o.ground[0], a1 = d.o.ground[1];
    d.step(0, driveIn({ bass: 1 }));
    assert.ok(d.o.ground[0] === a0 && d.o.ground[1] === a1, 'no time, no travel');
    for (let i = 0; i < 2000; i++) {
      const g = d.step(i % 5 ? 0.3 * r() : 1.5, driveIn({ bass: [NaN, -3, 7, undefined, 0.5][i % 5] })).ground;
      assert.ok(g[0] >= 0 && g[0] < PETAL_RINGS && g[1] >= 0 && g[1] < PETALS, `fed nonsense, the mandala's rings and turn are still in range (${g[0]}, ${g[1]})`);
    }
  }
}
{
  // the worlds give, as if they lay under slow water: how far, and where the waves of it stand
  const full = (over) => { const d = makePostDrive(), inp = driveIn({ trip: 1, ...over }); for (let i = 0; i < 900; i++) d.step(1 / 60, inp); return d.o.melt[0]; };
  const calm = full({ bass: 0 }), loud = full({ bass: 1 }), brink = full({ bass: 1, build: 1 });
  assert.ok(calm > 0.02 && loud > 1.2 * calm && brink > 1.2 * loud, `the worlds give further on the bass, and furthest at the top of a build (${[calm, loud, brink].map((x) => x.toFixed(4))})`);
  assert.ok(full({ trip: 0, bass: 1, build: 1 }) === 0 && Math.abs(full({ trip: 0.5, bass: 0 }) - calm / 2) < 1e-4, 'as far as trip says: at 0 not at all');
  // never so far that anything folds over itself: everywhere, the push changes by less than the distance it is taken over
  {
    const push = (x, y, w) => FLOWS.reduce((s, [kx, ky, k], i) => { const a = kx * x, b = ky * y + (i ? 1.3 - 2 * w : w); return [s[0] + k * Math.sin(a) * Math.sin(b), s[1] + k * Math.cos(a) * Math.cos(b)]; }, [0, 0]);
    const free = (d) => { const t = Math.min(1, Math.max(0, (d - FLOW_REST[0]) / (FLOW_REST[1] - FLOW_REST[0]))); return t * t * (3 - 2 * t); };
    const r = rng(21), at = (x, y, w) => { const p = push(x, y, w), k = brink * free(Math.hypot(x, y + 0.3)); return [x - k * p[0], y - k * p[1]]; };
    let least = 9, far = 0;
    for (let i = 0; i < 60000; i++) {
      const x = 4 * r() - 2, y = 4 * r() - 2, w = r() * 2 * Math.PI, a = r() * 2 * Math.PI, e = 1e-4;
      const p = at(x, y, w), q = at(x + e * Math.cos(a), y + e * Math.sin(a), w), m = at(-x, y, w);
      least = Math.min(least, ((q[0] - p[0]) * Math.cos(a) + (q[1] - p[1]) * Math.sin(a)) / e);
      far = Math.max(far, Math.hypot(p[0] - x, p[1] - y));
      assert.ok(Math.abs(m[0] + p[0]) < 1e-12 && Math.abs(m[1] - p[1]) < 1e-12, 'the two sides of a face give alike');
    }
    assert.ok(least > 0.2, `at its furthest nothing folds over itself (${least.toFixed(2)} of its size is the least anything keeps)`);
    assert.ok(far < 0.16, `…and nothing strays (${far.toFixed(3)} at the most)`);
  }
  // it swells and sinks slowly, whatever the music does, and its waves run on without a jump
  {
    const d = makePostDrive(), r = rng(8);
    let prev = 0, wave = 0, gone = 0;
    for (let i = 0; i < 60 * 300; i++) {
      const o = d.step(1 / 60, driveIn({ trip: r() < 0.02 ? 0 : 1, bass: r(), build: r(), kick: r() }));
      assert.ok(Math.abs(o.melt[0] - prev) < 0.004, 'it never steps');
      const went = (o.melt[1] - wave + 2 * Math.PI) % (2 * Math.PI);
      assert.ok(o.melt[1] >= 0 && o.melt[1] < 2 * Math.PI && went > 0 && went < 0.025, `its waves run on, slowly (${went})`);
      gone += went; prev = o.melt[0]; wave = o.melt[1];
    }
    assert.ok(gone > 4 * Math.PI, 'and have been round more than twice (the wrap is exercised)');
    for (let i = 0; i < 500; i++) {
      const o = d.step(i % 5 ? 0.3 * r() : 1.5, driveIn({ trip: [NaN, 9, -3, undefined, 0.5][i % 5], bass: [7, NaN, 'x', -1][i % 4], build: [undefined, NaN, 9][i % 3] }));
      assert.ok(o.melt[0] >= 0 && o.melt[0] < 0.1 && o.melt[1] >= 0 && o.melt[1] < 2 * Math.PI, 'fed nonsense it is in range');
    }
  }
}
{
  // the relief turns: slowly, on a path of its own, further the more trip there is; and flat in a dive
  const at = (over, secs = 40) => { const d = makePostDrive(), inp = driveIn({ trip: 1, bass: 0, dive: 0, leanX: 0, leanY: 0, ...over }); let x = [9, -9], y = [9, -9], z = [9, -9]; for (let i = 0; i < 60 * secs; i++) { const t = d.step(1 / 60, inp).turn; if (i > 300) [x, y, z].forEach((r, k) => { r[0] = Math.min(r[0], t[k]); r[1] = Math.max(r[1], t[k]); }); } return { x, y, z }; };
  const own = at({}), half = at({ trip: 0.5 }), none = at({ trip: 0 }), fall = at({ dive: 0.6 }), loud = at({ bass: 1, kick: 1 }), seen = at({ leanX: 1, leanY: -1 });
  assert.ok(own.x[0] < -0.05 && own.x[1] > 0.05 && own.y[0] < -0.03 && own.y[1] > 0.03, `it turns to every side (${own.x.map((v) => v.toFixed(3))}, ${own.y.map((v) => v.toFixed(3))})`);
  assert.ok(Math.max(...own.x, ...own.y, ...seen.x, ...seen.y.map(Math.abs)) < 0.13 && loud.z[1] < 0.2, 'and never so far that it would come apart');
  assert.ok(Math.abs(half.x[1] - own.x[1] / 2) < 1e-4 && Math.abs(half.z[1] - own.z[1] / 2) < 1e-4, 'half as far at half the trip');
  for (const flat of [none, fall]) assert.ok([...flat.x, ...flat.y, ...flat.z].every((v) => v === 0), 'without trip, and well into a dive, it lies flat');
  assert.ok(own.z[0] > 0.015 && loud.z[1] > 2 * own.z[1], `it stands out toward us, on a kick and full bass the further (${own.z[1].toFixed(3)}, ${loud.z[1].toFixed(3)})`);
  assert.ok(seen.x[0] > 0.03 && seen.y[1] < -0.03, `with a performer in view it turns toward them (${seen.x.map((v) => v.toFixed(3))}, ${seen.y.map((v) => v.toFixed(3))})`);
  // whatever comes, it never steps: through dives (their progress falls from 1 to 0 on landing), kicks, a performer who walks in and out
  const d = makePostDrive(), r = rng(31), kicks = new Float32Array(4).fill(99), prev = [0, 0, 0];
  let dive = 0, falling = false, kick = 0, x = 0, y = 0, most = 0;
  for (let i = 0; i < 60 * 240; i++) {
    if (falling) { dive += 1 / 60 / 1.2; if (dive >= 1) { dive = 0; falling = false; } } else if (r() < 1 / 400) falling = true;
    kick = r() < 1 / 30 ? 1 : kick * 0.92;
    if (r() < 1 / 200) { x = r() < 0.4 ? 0 : 2 * r() - 1; y = x && 2 * r() - 1; }
    const o = d.step(1 / 60, driveIn({ trip: 1, bass: 0.5 + 0.5 * Math.sin(i / 50), kick, kicks, dive, leanX: x, leanY: y }));
    for (let k = 0; k < 3; k++) { most = Math.max(most, Math.abs(o.turn[k] - prev[k])); prev[k] = o.turn[k]; }
    if (dive >= 0.25) assert.ok(o.turn.every((v) => v === 0), 'by a quarter of the way down a dive the relief is flat');
    assert.ok(Math.abs(o.lean[0]) < 0.45 && Math.abs(o.lean[1]) < 0.45, 'the lights move over with it, and stay in front of the figure');
  }
  assert.ok(most < 0.025, `it never steps (${most.toFixed(4)} in a frame at the most)`);
  for (let i = 0; i < 500; i++) {
    const o = d.step(i % 5 ? 0.3 * r() : 1.5, driveIn({ trip: [NaN, 9, -3, undefined, 0.5][i % 5], dive: [NaN, undefined, 7, -2, 0][i % 5], leanX: [NaN, 'x', 9, -9][i % 4], leanY: [undefined, -Infinity, 0.2][i % 3], kick: [NaN, 5][i % 2] }));
    assert.ok([...o.turn, ...o.lean].every((v) => Number.isFinite(v) && Math.abs(v) < 0.5), 'fed nonsense, it is still in range');
  }
}
{
  // the figure turns the way its eyes look: toward the performer (whose head counts y downward)
  const sign = (re) => { const m = QUALE.match(re); assert.ok(m, `guardian.js states ${re}`); return m[1] === '-' ? -1 : 1; };
  const eyes = [sign(/const gx = clamp\([^;]*?([+-]) px \*/), sign(/const gy = clamp\([^;]*?([+-]) py \*/)];
  const turn = [sign(/driveIn\.leanX = (-?)px \*/), sign(/driveIn\.leanY = (-?)py \*/)];
  assert.deepEqual(turn, eyes, 'the relief turns the way the eyes look');
  // …and what the drive works out reaches the passes that draw it
  for (const line of [
    "gl.uniform2fv(U('uMelt'), postDrive.o.melt);",      // the worlds, as they give
    'c.turn.set(pd.turn);',                              // compose, as it turns the relief
    'post.render(scene, painted.more[1], W, H);',        // …which is the worlds' second picture beside their glow
    'lean: postDrive.o.lean',                            // the light, as it moves over with it
  ]) assert.ok(QUALE.includes(line), `guardian.js hands it on: ${line}`);
}
{
  // The strip the shaders look colours and spectrum up in: every row is filled and sent before a world is drawn (one
  // sent later, or not at all, is a frame in the colours of the frame before), and each lies where the kit looks for it.
  const steps = ['strip.colours(0, S.cur.pal);', 'strip.colours(1, S.nxt.pal);', 'strip.values(2, spec);', 'strip.send();', 'drawWorld(parts[S.nxt.type], 1,', 'drawWorld(outer, 0,', 'light.render('];
  const at = steps.map((s) => QUALE.indexOf(s));
  steps.forEach((s, i) => assert.ok(at[i] > 0 && (i === 0 || at[i] > at[i - 1]), `guardian.js does, in this order: ${steps.join(' ')} (${s})`));
  assert.ok(QUALE.includes('makeStrip(gl, NSPEC, 3)'), 'the strip has a row for each world\'s palette and one for the spectrum');
  const kit = readFileSync(new URL('../src/lib/qualia/fx/guardian/kit.js', import.meta.url), 'utf8');
  assert.ok(/vec3 pot\(float i\) \{[^}]*\(uRole \+ 0\.5\) \/ 3\.0/.test(kit) && /float spec\(float x\) \{[^}]*2\.5 \/ 3\.0/.test(kit), 'the kit reads its palette from the row of its role, and the spectrum from the last');
  assert.ok(NSPEC % 8 === 0, 'the palette goes round the strip without a seam');
}
{
  // where the mirrors meet: far enough below the frame, at first, that no seam is in it; on the anchor once fully open
  const out = new Float32Array(3);
  const cornersInside = (aspect) => {
    for (const cx of [-aspect, aspect]) for (const cy of [-1, 1]) if (Math.atan2(Math.abs(cx - out[0]), cy - out[1]) > out[2]) return false;
    return true;
  };
  for (const n of MIRRORS) {
    for (const aspect of [9 / 16, 1, 16 / 9, 32 / 9]) {
      for (const [ax, ay] of [[0, 0], [0, -0.3], [0.4 * aspect, 0.2], [-0.7 * aspect, -0.5]]) {
        foldApex(0, n, ax, ay, aspect, out);
        assert.ok(Math.abs(out[2] - Math.PI / (2 * n)) < 1e-6, 'half a wedge is PI / 2n');
        assert.ok(cornersInside(aspect), `${n} mirrors, closed: the untouched wedge holds the whole frame (aspect ${aspect.toFixed(2)})`);
        foldApex(0.03, n, ax, ay, aspect, out);
        assert.ok(cornersInside(aspect), `${n} mirrors, barely open: still no seam in the frame`);
        foldApex(0.12, n, ax, ay, aspect, out);
        assert.ok(!cornersInside(aspect), `${n} mirrors: the seams are in the frame early on (not a long wait for nothing)`);
        foldApex(1, n, ax, ay, aspect, out);
        assert.ok(Math.abs(out[0] - ax) < 1e-6 && Math.abs(out[1] - ay) < 1e-6, 'fully open, the mirrors meet on the anchor');
        // …and on the way there the meeting point climbs without a jump, reaching the frame's bottom edge half way
        let prevY = foldApex(0, n, ax, ay, aspect, out)[1];
        const span = -1 - prevY;
        for (let k = 1; k <= 1000; k++) {
          const y = foldApex(k / 1000, n, ax, ay, aspect, out)[1];
          assert.ok(y >= prevY - 1e-6 || ay < -1, 'the meeting point only climbs');
          assert.ok(Math.abs(y - prevY) < (2.1 * span + 2.1 * Math.abs(ay + 1)) / 1000 + 1e-6, `the meeting point climbs without a jump (${n} mirrors, at ${k / 1000})`);
          if (k === 500) assert.ok(Math.abs(y + 1) < 1e-6, 'half way, the mirrors meet on the bottom edge');
          prevY = y;
        }
      }
    }
  }
}
{
  // rings: a function of the kicks' ages and nothing else
  const a = makePostDrive(), b = makePostDrive();
  const r = rng(5);
  for (let i = 0; i < 500; i++) a.step(0.01 + 0.05 * r(), driveIn({ kicks: Float32Array.from([r(), 1 + r(), 2 * r(), 3 * r()]), on: r(), trip: r() }));
  for (let i = 0; i < 50; i++) {
    const inp = driveIn({ kicks: Float32Array.from([0.17 + r(), 0.2 + 1.5 * r(), 2 * r(), 3 * r()]), on: 0.2 + 0.8 * r(), trip: r(), reach: 0.3 + r() });
    a.step(1 / 60, inp); b.step(1 / 60, inp);
    assert.deepEqual([...a.o.rings.subarray(0, 12)], [...b.o.rings.subarray(0, 12)], 'a kick\'s ring is the same whatever came before');
  }
  assert.equal(a.o.rings.length, 3 * RINGS, 'three numbers a ring');
}
// A kick train as the ears deliver it (ages count up; a kick shifts them along), each ring followed from birth to
// the step it is dropped: it is born at nothing, it never jumps, and it is spent by the time it has to go.
for (const gap of [0.1, 0.16, 0.21, 0.345, 0.48, 0.9, 2.5]) {
  for (const dt of [1 / 240, 1 / 60]) {
    const d = makePostDrive(), kicks = new Float32Array(4).fill(99), inp = driveIn({ kicks, trip: 1 });
    const born = [-1, -1, -1, -1], last = new Map();
    let since = 0, n = 0, peak = 0;
    const most = PUSH_MOST * 17 * dt + 1e-7;         // (a ring's push, at its steepest, turns over in a seventeenth of a second)
    for (let t = 0; t < 12; t += dt) {
      for (let i = 0; i < 4; i++) kicks[i] += dt;
      since += dt;
      if (since >= gap) {
        since = 0;
        if (born[3] >= 0) { assert.ok(last.get(born[3]) < 1e-6, `a ring is spent before it is dropped (kicks ${gap} s apart: it still pushed ${last.get(born[3])})`); last.delete(born[3]); }
        kicks[3] = kicks[2]; kicks[2] = kicks[1]; kicks[1] = kicks[0]; kicks[0] = 0;
        born[3] = born[2]; born[2] = born[1]; born[1] = born[0]; born[0] = n++;
      }
      const o = d.step(dt, inp);
      for (let i = 0; i < 4; i++) {
        if (born[i] < 0) continue;
        const push = o.rings[i * 3 + 1];
        assert.ok(Number.isFinite(push) && push >= 0 && Number.isFinite(o.rings[i * 3]) && o.rings[i * 3 + 2] > 0, 'a ring is finite');
        const was = last.has(born[i]) ? last.get(born[i]) : 0;       // (born at nothing)
        assert.ok(Math.abs(push - was) < most, `a ring never jumps (kicks ${gap} s apart, dt ${dt.toFixed(4)}: ${was.toFixed(5)} to ${push.toFixed(5)}, slot ${i})`);
        last.set(born[i], push);
        peak = Math.max(peak, push);
      }
      assert.equal(o.rings[13], 0, 'with music playing the tide is still');
    }
    // (ten kicks a second: each ring is out of the picture before it has reached the figure's edge)
    assert.ok(peak > (gap < 0.15 ? 0.005 : 0.02) && peak <= PUSH_MOST + 1e-6, `rings do push, and no harder than they may (${peak.toFixed(4)})`);
  }
}
{
  // no music: the kicks' rings stand down, and a slow soft ring of the chain's own keeps the picture moving
  const series = {};
  for (const fps of [30, 60]) {
    const dt = 1 / fps, d = makePostDrive(), kicks = new Float32Array(4).fill(99), inp = driveIn({ kicks, on: 0, trip: 1 });
    let prev = 0, peak = 0, waves = 0, wasOut = false;
    const at = [];
    for (let i = 0; i < 30 * fps; i++) {
      if (i % fps === 0) at.push(prev);                // (once a second, on the second)
      for (let k = 0; k < 4; k++) kicks[k] += dt;
      if (i % Math.round(1.9 * fps) === 0) { kicks[3] = kicks[2]; kicks[2] = kicks[1]; kicks[1] = kicks[0]; kicks[0] = 0; }    // the idle heartbeat
      const o = d.step(dt, inp);
      for (let k = 0; k < 4; k++) assert.equal(o.rings[k * 3 + 1], 0, 'without music a heartbeat sends no shock ring');
      const push = o.rings[13];
      assert.ok(Math.abs(push - prev) < PUSH_MOST * 2 * dt + 1e-7, 'the tide never jumps');
      if (push > 0 && !wasOut) waves++;
      wasOut = push > 0;
      peak = Math.max(peak, push);
      prev = push;
    }
    assert.ok(waves >= 4 && waves <= 9, `the tide comes every few seconds (${waves} in 30 s)`);
    assert.ok(peak > 0.008 && peak < 0.6 * PUSH_MOST, `…and it is soft (${peak.toFixed(4)} against a kick's ${PUSH_MOST})`);
    assert.ok(d.o.rings[14] < d.o.rings[2], 'the tide is a wider band than a kick\'s ring');
    series[fps] = at;
  }
  for (let i = 0; i < series[30].length; i++) assert.ok(Math.abs(series[30][i] - series[60][i]) < 1e-5, `the tide keeps the same time at 30 and 60 fps (${series[30][i]} against ${series[60][i]} after ${i} s)`);
}
{
  // trip is the strength of all three; at 0 there is none of them, exactly
  const d0 = makePostDrive(), d1 = makePostDrive(), d2 = makePostDrive();
  const kicks = Float32Array.from([0.5, 0.9, 1.2, 3]);
  let some = false;
  for (let i = 0; i < 600; i++) {
    const over = { kicks, on: i < 300 ? 1 : 0, bass: 0.5 + 0.4 * Math.sin(i * 0.1), kick: (i % 30) / 30 };
    const a = d0.step(1 / 60, driveIn({ ...over, trip: 0 })), b = d1.step(1 / 60, driveIn({ ...over, trip: 0.5 })), c = d2.step(1 / 60, driveIn({ ...over, trip: 1 }));
    for (let k = 0; k < RINGS; k++) assert.equal(a.rings[k * 3 + 1], 0, 'trip 0: no ring pushes');
    assert.ok(a.lens === 0 && a.fringe === 0, 'trip 0: no lens, no fringing');
    for (let k = 0; k < RINGS; k++) assert.ok(Math.abs(c.rings[k * 3 + 1] - 2 * b.rings[k * 3 + 1]) < 1e-6, 'a ring\'s push follows trip');
    assert.ok(Math.abs(c.lens - 2 * b.lens) < 1e-9, 'the lens follows trip');
    assert.ok(Math.abs(c.fringe - 4 * b.fringe) < 1e-9, 'the fringing follows its square: at the default the corners stay sharp');
    assert.ok(Math.abs(c.lens) < 0.25 && c.fringe > 0 && c.fringe < 0.05, `the lens and the fringing stay small (${c.lens.toFixed(3)}, ${c.fringe.toFixed(4)})`);
    if (c.lens !== 0 && c.rings[1] > 0) some = true;
  }
  assert.ok(some, 'at trip 1 the lens breathes and the rings push');
  // …and a slider easing toward 0 does arrive: what is left below a whisper is none
  const faint = makePostDrive().step(1 / 60, driveIn({ kicks, trip: 0.003, bass: 0.9, kick: 1 }));
  assert.ok(faint.lens === 0 && faint.fringe === 0 && faint.rings[1] === 0, 'a whisper of trip is none');
  // …and past 1 there is no more of it
  const full = makePostDrive().step(1 / 60, driveIn({ kicks, trip: 1, bass: 0.9, kick: 1 }));
  const over = makePostDrive().step(1 / 60, driveIn({ kicks, trip: 7, bass: 0.9, kick: 1 }));
  assert.ok(over.lens === full.lens && over.fringe === full.fringe && over.rings[1] === full.rings[1] && full.rings[1] > 0, 'trip is at most 1');
  // with the kaleidoscope open the fringing is held back (its copies out in the corners are small), and it
  // gives way as the mirrors come in, never in a step
  {
    const flat = makePostDrive(), folded = makePostDrive();
    let prev = -1, least = 1;
    for (let i = 0; i < 60 * 5; i++) {
      const a = flat.step(1 / 60, driveIn({ kicks, trip: 1, kick: 0.5 })), b = folded.step(1 / 60, driveIn({ kicks, trip: 1, kick: 0.5, mirrors: 6 }));
      const part = b.fringe / a.fringe;
      assert.ok(part <= 1 + 1e-9 && part > 0.4, `the kaleidoscope only ever holds the fringing back, and never to nothing (${part.toFixed(3)})`);
      if (prev >= 0) assert.ok(Math.abs(part - prev) < 0.01, 'the fringing gives way smoothly as the mirrors come in');
      prev = part; least = Math.min(least, part);
    }
    assert.ok(least < 0.7 && prev === least, `open, the kaleidoscope holds the fringing back for good (${least.toFixed(3)})`);
  }
  // whatever it is fed, it answers with numbers
  const d = makePostDrive(), r = rng(9);
  for (let i = 0; i < 2000; i++) {
    const o = d.step(i % 7 ? 1 / 240 + 0.1 * r() : 0, driveIn({ mirrors: MIRRORS[i % 9] || 0, trip: 3 * r() - 1, kicks: Float32Array.from([200 * r() * r(), r(), 0, 99]), on: 3 * r() - 1, bass: 3 * r() - 1, kick: 3 * r() - 1, reach: 4 * r() }));
    finite(o.rings, 'rings');
    assert.ok(Number.isFinite(o.lens) && Number.isFinite(o.fringe) && o.mirrors >= 0 && o.mirrors <= 1, 'the driver\'s numbers are finite');
  }
  // …even when what it is fed are no numbers at all, the frame's step included; and a bad frame spoils nothing after it
  {
    const bad = [NaN, undefined, null, 'loud', Infinity, -Infinity, -1, 1e12], pick = (i) => bad[i % bad.length];
    const fed = makePostDrive(), clean = makePostDrive();
    const good = driveIn({ mirrors: 4, trip: 1, bass: 0.5, kick: 0.5, kicks: Float32Array.from([0.3, 0.8, 1.1, 5]) });
    for (let i = 0; i < 3000; i++) {
      const junk = i % 3 === 0;
      const kicks = Float32Array.from([pick(i), pick(i + 3), 0.4, pick(i + 5)].map(Number));
      const o = fed.step(junk ? pick(i) : 1 / 60, junk ? { mirrors: i % 2 ? AUTO : 4, trip: pick(i + 1), kicks, on: pick(i + 2), bass: pick(i + 3), kick: pick(i + 4), reach: pick(i + 5), phrase: pick(i + 6), drops: pick(i + 7), build: pick(i), seed: pick(i + 1) } : good);
      finite(o.rings, 'rings'); finite(o.ground, 'ground');
      assert.ok(Number.isFinite(o.lens) && Number.isFinite(o.fringe) && o.mirrors >= 0 && o.mirrors <= 1 && MIRRORS.includes(o.mirrorN), `fed no numbers at all (frame ${i}), the driver still answers with numbers`);
      if (!junk) clean.step(1 / 60, good);
    }
    // the bad frames took no time: the two have lived the same number of good frames
    for (let i = 0; i < 600; i++) { fed.step(1 / 60, good); clean.step(1 / 60, good); }
    assert.ok(fed.o.mirrors === 1 && fed.o.mirrorN === 4, 'after the bad frames the kaleidoscope is where it was asked to be');
    assert.ok(Math.abs(fed.o.lens - clean.o.lens) < 1e-6 && Math.abs(fed.o.ground[1] - clean.o.ground[1]) < 1e-3 && Math.abs(fed.o.ground[0] - clean.o.ground[0]) < 1e-3,
      'a frame that is no time at all takes none: the lens and the mandala are where they would have been without it');
  }
}

console.log('check-qualia-guardian: all good');
