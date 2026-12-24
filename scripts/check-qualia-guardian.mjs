// Checks for the Guardian quale's pure parts (src/lib/qualia/fx/guardian/):
// the director (the journey, the dive camera), its ears, every world's
// descriptor, and what drives the post chain. The promise being guarded is
// "it never cuts": whatever happens, the picture at the bottom of a dive is
// the picture the next world starts on, and nothing laid over it jumps either.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { NP, NSPEC, ZOOM, PETALS, PETAL_RINGS, mandala } from '../src/lib/qualia/fx/guardian/kit.js';
import { WORLDS } from '../src/lib/qualia/fx/guardian/worlds.js';
import { G as DEITY, SP as DEITY_SET } from '../src/lib/qualia/fx/guardian/world-deity.js';
import { ART as MASK_ART, JAW as MASK_JAW } from '../src/lib/qualia/fx/guardian/world-mahakala.js';
import { makeDirector, PALETTES, PALETTE_IDS } from '../src/lib/qualia/fx/guardian/director.js';
import { makeBrain } from '../src/lib/qualia/fx/guardian/brain.js';
import { rng, makeGovernor } from '../src/lib/qualia/fx/guardian/util.js';
import { makePostDrive, foldApex, MIRRORS, AUTO, RINGS } from '../src/lib/qualia/fx/guardian/post-drive.js';

const finite = (arr, what) => { for (let i = 0; i < arr.length; i++) assert.ok(Number.isFinite(arr[i]), `${what}[${i}] is finite (got ${arr[i]})`); };
const ids = Object.keys(WORLDS);
const journey = ids.filter((id) => id !== 'sigil');
// For the director's checks: the real worlds plus a stand-in, so there are
// always at least two kinds to choose between.
const REG = { ...WORLDS, twin: { ...WORLDS[journey[0]], id: 'twin' } };
const regJourney = Object.keys(REG).filter((id) => id !== 'sigil');

// A quiet, steady audio frame for the director's inputs.
const brainOut = (over = {}) => ({ bass: 0.3, mids: 0.3, highs: 0.2, energy: 0.4, level: 0.4, kickEnv: 0, on: 1, idle: 0, ...over });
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
        for (const name of ['mandala', 'uGround', 'uWave', 'uWaveAt', 'MANDALA']) assert.ok(!new RegExp(`\\b${name}\\b`).test(w.chunk.replace(/\/\/[^\n]*/g, '')), `${id}: leaves the name ${name} to the kit`);
      }
    }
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
    // (under five seconds at the usual pace) does little of it move.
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

// ── the mahakala: the mask's anchors, its baked jaw, and a throat that rides the jaw ──
/** The pixels of an 8-bit RGBA PNG (as much of the format as a baked data strip needs). */
function readPng(url) {
  const b = readFileSync(url);
  assert.equal(b.toString('latin1', 1, 4), 'PNG', `${url}: a PNG`);
  let width = 0, height = 0;
  const data = [];
  for (let p = 8; p < b.length;) {
    const n = b.readUInt32BE(p), type = b.toString('latin1', p + 4, p + 8);
    if (type === 'IHDR') {
      width = b.readUInt32BE(p + 8); height = b.readUInt32BE(p + 12);
      assert.deepEqual([b[p + 16], b[p + 17], b[p + 20]], [8, 6, 0], `${url}: 8-bit RGBA, not interlaced`);
    }
    if (type === 'IDAT') data.push(b.subarray(p + 8, p + 8 + n));
    p += n + 12;
  }
  const raw = inflateSync(Buffer.concat(data)), row = width * 4, px = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (row + 1)];                        // the row's filter
    for (let i = 0; i < row; i++) {
      const a = i >= 4 ? px[y * row + i - 4] : 0, up = y ? px[(y - 1) * row + i] : 0, ul = y && i >= 4 ? px[(y - 1) * row + i - 4] : 0;
      const pa = Math.abs(up - ul), pb = Math.abs(a - ul), pc = Math.abs(a + up - 2 * ul);
      const pred = f === 1 ? a : f === 2 ? up : f === 3 ? (a + up) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? up : ul) : 0;
      px[y * row + i] = raw[y * (row + 1) + 1 + i] + pred;
    }
  }
  return { width, height, px };
}
{
  const w = WORLDS.mahakala;
  const art = new URL('../src/assets/qualia/mahakala/', import.meta.url);
  const c = { t: 0, u: 0, kind: 0, piece: 1, bass: 0.3, mids: 0.3, highs: 0.2, kick: 0, swell: 0.3, gazeX: 0, gazeY: 0, wrath: 1, build: 0, drop: 0 };
  const e = new Float32Array(NP), cam = new Float32Array(3);

  // The world carries a copy of the anchors it draws from. It has to be the
  // file's: an eye moved in home.json and not here is an iris beside its socket.
  const home = JSON.parse(readFileSync(new URL('home.json', art), 'utf8'));
  const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
  assert.deepEqual(MASK_ART, {
    aspect: home.aspect,
    eyes: { left: pick(home.eyes.left, ['at', 'r']), third: pick(home.eyes.third, ['at', 'r']), right: pick(home.eyes.right, ['at', 'r']) },
    skulls: home.skulls.map((s) => pick(s, ['at', 'top', 'r', 'lean'])),
    mouth: pick(home.mouth, ['at', 'r']),
    jaw: pick(home.jaw, ['fadeFrom', 'fadeTo']),
  }, 'mahakala: the anchors are home.json\'s (after a re-bake, copy them into ART)');

  // …and the shader's constants are those anchors in figure units: the mask
  // spans x ±aspect, y ±1, y up.
  const A = home.aspect, fx = (u) => (u - 0.5) * 2 * A, fy = (v) => (0.5 - v) * 2;
  const num = (re) => { const m = w.chunk.match(re); assert.ok(m, `mahakala: the shader states ${re}`); return m.slice(1).map(Number); };
  const vecs = (name) => {
    const m = w.chunk.match(new RegExp(`const \\w+\\s+${name}(?:\\[\\d\\])? = (.+);`));
    assert.ok(m, `mahakala: the shader states ${name}`);
    return [...m[1].matchAll(/vec\d\(([^()]*)\)/g)].map((v) => v[1].split(',').map(Number));
  };
  const near = (got, want, what) => {
    assert.equal(got.length, want.length, `mahakala: ${what}`);
    want.forEach((x, i) => assert.ok(Math.abs(got[i] - x) < 2e-5, `mahakala: ${what} (${got} for ${want})`));
  };
  near(num(/const float M_ASPECT = ([\d.]+);/), [A], 'the figure has the art\'s aspect');
  for (const [name, eye] of [['M_EYE_L', home.eyes.left], ['M_EYE_3', home.eyes.third], ['M_EYE_R', home.eyes.right]]) {
    near(vecs(name)[0], [fx(eye.at[0]), fy(eye.at[1]), eye.r * 2 * A], `${name} is where the art has that eye`);
  }
  near(vecs('M_MOUTH')[0], [fx(home.mouth.at[0]), fy(home.mouth.at[1]), home.mouth.r[0] * 2 * A, home.mouth.r[1] * 2], 'M_MOUTH is the art\'s mouth');
  const skulls = vecs('M_SKULL'), crowns = vecs('M_CROWN');
  assert.equal(skulls.length, 5, 'mahakala: five skulls');
  home.skulls.forEach((s, i) => {
    const lean = s.lean * Math.PI / 180;
    near(skulls[i].slice(0, 3), [fx(s.at[0]), fy(s.at[1]), s.r * 2 * A], `skull ${i} is where the art has it`);
    near(crowns[i], [fx(s.top[0]), fy(s.top[1]), Math.sin(lean), Math.cos(lean)], `flame ${i} stands on its skull's crown, along its lean`);
  });
  const [ox, oy] = vecs('M_ORIGIN')[0], [mx, my, mrx, mry] = vecs('M_MOUTH')[0];
  near([ox], [-fx(home.eyes.third.at[0])], 'the third eye is on the world\'s axis');

  // The jaw's cut is baked into a strip (scripts/bake-guardian-jaw.mjs), and the
  // numbers that bake printed are in the world. One re-baked without the other
  // opens the mouth somewhere else.
  const strip = readPng(new URL('home-jaw.png', art));
  assert.deepEqual([strip.width, strip.height], [512, 1], 'mahakala: the jaw strip is 512 by 1');
  const [u0, u1, v0, v1] = MASK_JAW.strip, [hx, hy, hw, hh] = MASK_JAW.hole, [gapTop, cut] = MASK_JAW.gap;
  near(vecs('M_STRIP')[0], MASK_JAW.strip, 'the shader reads the strip where it was baked');
  near(vecs('M_HOLE')[0], MASK_JAW.hole, 'the shader has the mouth hole as it was measured');
  assert.ok(0 < u0 && u0 < u1 && u1 < 1 && 0 < v0 && v0 < v1 && v1 < 1, 'mahakala: the strip lies inside the art');
  const column = (x) => Math.floor(((x / (2 * A) + 0.5 - u0) / (u1 - u0)) * 512);          // figure x → the strip's column
  const xOf = (i) => fx(u0 + (u1 - u0) * i / 512);                                           // …and a column's left edge back
  const cutAt = (i) => fy(v0 + (v1 - v0) * strip.px[4 * i] / 255);                           // a column's cut, figure y
  let gap = 0, first = -1, last = -1;
  for (let i = 0; i < 512; i++) {
    assert.equal(strip.px[4 * i + 3], 255, 'mahakala: the strip is opaque (so no decoder premultiplies it away)');
    if (strip.px[4 * i + 2] > 127) { gap++; if (first < 0) first = i; last = i; }
  }
  assert.ok(first > 8 && last < 503 && last - first > 128, `mahakala: the gap lies well inside the strip (columns ${first}..${last})`);
  assert.ok(gap > 0.8 * (last - first + 1), `mahakala: tooth tips close the gap here and there, no more (${gap} of ${last - first + 1} columns are open)`);
  for (let i = first; i <= last; i++) assert.equal(strip.px[4 * i + 1], 255, 'mahakala: across the gap the jaw moves as a block');
  assert.ok(strip.px[1] === 0 && strip.px[4 * 511 + 1] === 0, 'mahakala: by the strip\'s ends nothing moves as a block (lips and cheeks stretch)');
  assert.ok(Math.abs(xOf(first) - (hx - hw)) < 0.004 && Math.abs(xOf(last + 1) - (hx + hw)) < 0.004, 'mahakala: the gap spans the mouth hole the world states');
  assert.ok(Math.abs(hx - mx) < 0.25 * mrx && Math.abs(hy - my) < mry && hw > 0.5 * mrx && hw < 1.5 * mrx && hh > 0.5 * mry && hh < 1.5 * mry, 'mahakala: the hole is the mouth the anchors place');
  assert.ok(strip.px[4 * column(mx) + 2] > 127, 'mahakala: the portal\'s column has a gap to open');
  assert.ok(Math.abs(cutAt(column(mx)) - cut) < 0.003, `mahakala: the cut the world states is the strip's at the mouth's centre (${cutAt(column(mx)).toFixed(4)} for ${cut})`);
  assert.ok(gapTop >= cut && gapTop - cut < 0.08, 'mahakala: at rest the tooth rows all but meet');
  assert.ok(cut > hy - hh - 0.01 && gapTop < hy + hh + 0.01, 'mahakala: the gap is inside the hole');

  // The throat is the middle of the gap the jaw has opened at the mouth's centre
  // column, by the same travel the shader moves the art by: whatever the music does.
  const [jawRest, jawDrop] = num(/const float M_JAW_REST = ([\d.]+), M_JAW_DROP = ([\d.]+);/);
  assert.ok(jawRest > 0 && jawDrop > 3 * jawRest, 'mahakala: the gap is open at rest, and a roar opens it wide');
  const moment = { ...c, t: 12.3, u: 0.4, kind: 1, kick: 0.6, build: 0.3 };
  const before = [...w.events(moment, new Float32Array(NP))];
  const r = rng(9);
  for (let k = 0; k < 4000; k++) {
    c.t = r() * 600; c.u = r(); c.kind = k % 3; c.bass = r(); c.swell = r(); c.kick = r() < 0.3 ? r() : 0; c.wrath = 0.5 + r();
    c.build = r() < 0.3 ? r() : 0; c.drop = r() < 0.3 ? r() : 0; c.gazeX = r() * 2 - 1; c.gazeY = r() * 2 - 1;
    w.events(c, e);
    assert.ok(e[0] >= 0 && e[0] <= 1, `mahakala: the jaw stays in its travel (${e[0]})`);
    assert.ok(Math.abs(e[14] - (mx + ox)) < 1e-5, 'mahakala: the portal is on the mouth\'s centre column');
    assert.ok(Math.abs(e[15] - (0.5 * (gapTop + cut - (jawRest + jawDrop * e[0])) + oy)) < 1e-5, `mahakala: the portal is the middle of the opened gap (jaw ${e[0].toFixed(2)})`);
    if (c.u >= 0.9) assert.ok(e[0] > 0.999, `mahakala: the jaw is open all the way through the dive (${e[0].toFixed(3)} at u=${c.u.toFixed(2)})`);
  }
  assert.deepEqual([...w.events(moment, new Float32Array(NP))], before, 'mahakala: events keeps nothing between frames');

  // Three set-pieces, each over the photograph in the middle of a life: none has
  // begun when the world wakes, all are over before the dive, and nothing in a
  // life jumps (a held world plays it forwards and backwards). The mask arrives
  // as beads, is the photograph, and is beads again when it is dived into.
  const MANE = 2, RAD = 5, SUN = 6, REACH = 8, MOSAIC = 17;
  const piece = [MANE, RAD, SUN, REACH];
  const mid = [];
  for (let kind = 0; kind < w.kinds; kind++) {
    Object.assign(c, { kind, t: 10, bass: 0.3, swell: 0.3, kick: 0, wrath: 1, build: 0, drop: 0, gazeX: 0, gazeY: 0 });
    let prev = null, prevCam = null;
    for (let k = 0; k <= 2000; k++) {
      c.u = k / 2000;
      w.events(c, e);
      w.frame(9 / 16, e, cam);
      if (c.u < 0.05 || c.u >= w.diveAt) for (const i of piece) assert.equal(e[i], 0, `mahakala kind ${kind}: no set-piece at u=${c.u}`);
      if (c.u === 0 || c.u >= w.diveAt) assert.ok(e[MOSAIC] > 0.999, `mahakala kind ${kind}: all beads at u=${c.u}`);
      if (k === 400) assert.ok(e[MOSAIC] < 0.001, `mahakala kind ${kind}: the photograph, clean, at u=${c.u}`);
      if (prev) {
        for (let i = 0; i < NP; i++) assert.ok(Math.abs(e[i] - prev[i]) < 0.02, `mahakala kind ${kind}: slot ${i} does not jump at u=${c.u}`);
        for (let i = 0; i < 3; i++) assert.ok(Math.abs(cam[i] - prevCam[i]) < 0.004, `mahakala kind ${kind}: the camera does not jump at u=${c.u}`);
      }
      prev = Float32Array.from(e); prevCam = Float32Array.from(cam);
      if (k === 800) mid.push([e[MOSAIC], e[SUN], e[MANE]]);
    }
    assert.ok(Math.max(...mid[kind]) > 0.8, `mahakala kind ${kind}: a set-piece is in full swing mid-life`);
  }
  assert.ok(mid.length >= 2, 'mahakala: more than one set-piece');
  for (let a = 0; a < mid.length; a++) {
    for (let b = a + 1; b < mid.length; b++) assert.ok(mid[a].some((v, i) => Math.abs(v - mid[b][i]) > 0.5), `mahakala: kinds ${a} and ${b} are different set-pieces`);
  }

  // The frame holds the whole mask, with room above the crown for its flames
  // and beside it for the outermost two, which lean out, whatever the screen's
  // shape. It gives way to a set-piece, which comes slowly, and never to the
  // music: a drop is a push, and a camera that answered it would lurch.
  const crown = Math.max(...home.skulls.map((s) => fy(s.top[1]))) + oy, chin = -1 + oy;
  const reach = Math.max(...home.skulls.map((s) => Math.abs(fx(s.top[0]) + ox)));             // the outermost flame's foot, from the axis
  for (const aspect of [9 / 16, 1, 16 / 9, 32 / 9]) {
    for (let kind = 0; kind < w.kinds; kind++) {
      for (let k = 0; k <= 100; k++) {
        Object.assign(c, { kind, u: k / 100, t: 3 + k * 0.37, kick: k % 7 === 0 ? 1 : 0, build: 0, drop: 0 });
        w.events(c, e);
        const [cx, cy, s] = w.frame(aspect, e, cam);
        if (c.u < w.diveAt) {
          assert.ok(Math.abs(cx + (ox - A) * s) < aspect && Math.abs(cx + (ox + A) * s) < aspect, `mahakala: the mask's width is in the frame (aspect ${aspect.toFixed(2)}, u=${c.u})`);
          assert.ok(cy + chin * s > -1 && (1 - cy) / s - crown > 0.6, `mahakala: chin to crown is in the frame, with the flames' room above (aspect ${aspect.toFixed(2)}, u=${c.u})`);
          assert.ok((aspect - Math.abs(cx)) / s - reach > 0.2, `mahakala: the outermost flames stand in the frame, with room to lean (aspect ${aspect.toFixed(2)}, u=${c.u})`);
        }
        Object.assign(c, { build: 1, drop: 1 });
        w.events(c, e);
        assert.deepEqual([...w.frame(aspect, e, new Float32Array(3))], [cx, cy, s], `mahakala: the music does not move the camera (u=${c.u})`);
      }
    }
  }

  // Its eyes are the kit's. Of the kit's eye the shader keeps the iris, and lets
  // the lids grow in from their outer edge: for that it repeats two of the
  // kit's own measures, and they have to stay the kit's.
  const kit = readFileSync(new URL('../src/lib/qualia/fx/guardian/kit.js', import.meta.url), 'utf8');
  const kitNum = (re) => { const m = kit.match(re); assert.ok(m, `mahakala: the kit's eye states ${re}`); return Number(m[1]); };
  const [irisAsked] = num(/drawEye\(e, ea, eb, ([\d.]+) \* ep\.z \/ ea,/);
  const [irisKept, irisCap, lidBand] = num(/float Ri = min\(([\d.]+) \* ep\.z, eb \* ([\d.]+)\), lw = ([\d.]+) \* ea;/);
  assert.equal(irisKept, irisAsked, 'mahakala: the iris it keeps is the iris it asks the kit for');
  assert.equal(irisCap, kitNum(/float Ri = min\(a \* ik, b \* ([\d.]+)\);/), 'mahakala: the iris it keeps is held inside the lids as the kit holds it');
  assert.ok(Math.abs(lidBand - 2 * kitNum(/float lw = ([\d.]+) \* a;/)) < 1e-9, 'mahakala: the lids it grows are as wide as the kit draws them');

  // What the engine is told about it.
  assert.equal(w.single, true, 'mahakala: it has one face, so it never follows itself');
  const quale = readFileSync(new URL('../src/lib/qualia/fx/guardian.js', import.meta.url), 'utf8');
  assert.deepEqual(w.textures.map((x) => x.asset), ['mahakala-color', 'mahakala-relief', 'mahakala-jaw'], 'mahakala: the cutout, its relief and the jaw strip');
  for (const x of w.textures) {
    assert.ok(w.chunk.includes(`uniform sampler2D ${x.uniform};`), `mahakala: the shader declares ${x.uniform}`);
    assert.ok(quale.includes(`'${x.asset}':`), `mahakala: guardian.js has an image called ${x.asset}`);
  }
  assert.ok(/import (\w+)\s+from '[^']*mahakala\/home-jaw\.png\?url';[\s\S]*'mahakala-jaw': \1,/.test(quale), 'mahakala: the image called mahakala-jaw is the baked strip');
  assert.equal(w.textures[2].mips, false, 'mahakala: the strip is read as it was baked (a mip of a cut is no cut)');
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
  const a = run(5, 60 * 150, 1 / 60, inputs());
  const b = run(5, 60 * 150, 1 / 60, inputs());
  assert.ok(a.length >= 4, `the journey moves on (${a.length} dives in 150 s)`);
  assert.deepEqual(a, b, 'the same seed gives the same journey');
  const c = run(6, 60 * 150, 1 / 60, inputs());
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
    run(11, Math.round(120 / dt), dt, inp, (S) => {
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
      for (let i = 0; i < Math.round(150 / dt); i++) {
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
  for (let i = 0; i < 60 * 8 && !switched; i++) if (d.step(1 / 60, inp).switched) switched++;
  assert.equal(switched, 1, 'the dive goes as soon as it can');
}

// ── a world that can never be drawn is replaced by one that can ──
{
  const dead = regJourney[0];
  const inp = inputs({ mode: dead, ready: (t) => t !== dead, usable: (t) => t !== dead });
  const seen = new Set();
  run(4, 60 * 120, 1 / 60, inp, (S) => { seen.add(S.cur.type); });
  assert.ok(!seen.has(dead), 'a failed world is never entered');
  assert.ok(seen.size >= 2, 'the journey carries on without it');
  // the same when its shader just never finishes: after a wait, another is taken
  const slow = inputs({ mode: dead, ready: (t) => t !== dead });
  const seen2 = new Set();
  run(4, 60 * 120, 1 / 60, slow, (S) => { seen2.add(S.cur.type); });
  assert.ok(!seen2.has(dead) && seen2.size >= 2, 'a world that never becomes ready is passed over');
}

// ── held (auto dive off): the world lives without leaving; "dive now" still dives ──
{
  const inp = inputs({ auto: false });
  const memory = { seed: 2, index: 0 };
  const d = makeDirector(WORLDS, memory);
  let switched = 0;
  for (let i = 0; i < 60 * 12; i++) if (d.step(1 / 60, inp).switched) switched++;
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
  while (switched < 2 && steps < 60 * 30) { if (d.step(1 / 60, inp).switched) switched++; steps++; }
  assert.equal(switched, 2, 'dive now dives');
  assert.ok(steps / 60 < 14, `…promptly (${(steps / 60).toFixed(1)} s)`);
}

// ── "dive now" in the middle of a life: the world lets go of its set-piece, it does not play it through in a blink ──
for (const type of journey) {
  for (const aspect of [9 / 16, 16 / 9]) {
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
      while (!S.diving && steps++ < 60 * 8) {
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
      assert.ok(S.diving && steps / 60 < 2.6, `${type}: "dive now" at u=${u0.toFixed(2)} is answered (${(steps / 60).toFixed(2)} s)`);
      // the camera only ever comes home: it is never taken further out than it was when the key was pressed
      assert.ok(far <= Math.abs(pressScale - restScale) + 0.012 * restScale, `${type} kind ${kind}: hurried at u=${u0.toFixed(2)} the camera goes straight to the dive (strayed ${(far / restScale * 100).toFixed(1)}% against ${(Math.abs(pressScale - restScale) / restScale * 100).toFixed(1)}% at the press, aspect ${aspect.toFixed(2)})`);
      assert.ok(zoom < 0.05, `${type} kind ${kind}: …and at no more than a dive's own speed (${(zoom * 100).toFixed(1)}% in one frame)`);
      assert.ok(S.piece < 0.05, `${type}: the set-piece has been let go of by the time the dive begins (${S.piece.toFixed(3)})`);
      // …and nothing it is told moves in a flick on the way (what was put away for a split comes back as gently as it left)
      assert.ok(flick < 0.18, `${type} kind ${kind}: hurried at u=${u0.toFixed(2)}, no slot is thrown (slot ${flicked} moved ${flick.toFixed(3)} in one frame)`);
      // how long the letting go takes goes by how much there is to let go of
      const out = Math.abs(Math.log(pressScale / restScale));
      assert.ok(gone > 0.4 && gone < 1.2, `${type} kind ${kind}: letting go takes about a second at most (${gone.toFixed(2)} s)`);
      if (out < 0.02) { quick++; assert.ok(gone < 0.55, `${type} kind ${kind}: with the camera at home there is little to let go of, and it is quick (${gone.toFixed(2)} s at u=${u0.toFixed(2)})`); }
      if (out > 1.0) { slow++; assert.ok(gone > 0.7, `${type} kind ${kind}: from far out the camera is given time to come home (${gone.toFixed(2)} s at u=${u0.toFixed(2)})`); }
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
  for (let i = 0; i < 60 * 60 && memory.index < 3; i++) {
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
  for (let i = 0; i < 60 * 12; i++) d.step(1 / 60, inp);
  if (when === 'mid-dive') { let n = 0; while (!d.S.diving && n++ < 60 * 60) d.step(1 / 60, inp); assert.ok(d.S.diving, 'reached a dive'); }
  const want = regJourney[regJourney.length - 1];
  const inWindow = d.S.nxt.type;
  inp.mode = want;
  inp.auto = false;
  let steps = 0, arrived = false, firstSwitch = null;
  while (!arrived && steps < 60 * 60) {
    const S = d.step(1 / 60, inp); steps++;
    if (S.switched) { if (firstSwitch === null) firstSwitch = S.cur.type; if (S.cur.type === want) arrived = true; }
  }
  assert.ok(arrived, `asking for "${want}" ${when} dives into it`);
  if (when === 'mid-dive') assert.equal(firstSwitch, inWindow, 'a dive under way lands where it was heading');
  assert.ok(steps / 60 < 30, `…without waiting out a whole life (${(steps / 60).toFixed(1)} s)`);
}
{
  const inp = inputs({ auto: false, palette: 'drift' });
  const d = makeDirector(WORLDS, { seed: 8, index: 0 });
  for (let i = 0; i < 60 * 12; i++) d.step(1 / 60, inp);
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
  for (let i = 0; i < 60 * 12; i++) d.step(1 / 60, inp);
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
  for (let i = 0; i < 60 * 90; i++) { if (d.step(1 / 60, inp).switched) moved++; finite(S.E, 'E'); finite(S.camOut, 'camOut'); finite(S.win, 'win'); }
  assert.ok(moved >= 2, `the journey goes on afterwards (${moved} dives)`);
}

// ── a new seed starts its journey at the beginning, whenever it is chosen ──
{
  const fresh = [];
  { const d = makeDirector(REG, { seed: 6, index: 0 }); const inp = inputs(); for (let i = 0; i < 60 * 100 && fresh.length < 3; i++) { const S = d.step(1 / 60, inp); if (S.switched) fresh.push(`${S.cur.type}/${S.cur.seed}/${S.cur.kind}`); } }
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
      for (let i = 0; i < 60 * 40; i++) step();                      // a few worlds in
      let n = 0;
      if (when === 'at rest') while (d.S.diving && n++ < 3600) step();
      else if (when === 'mid-dive') while (!(d.S.diving && d.S.w > 0.3) && n++ < 3600) step();
      else while (!(d.S.diving && d.S.u + d.S.diveRate / 60 >= 1) && n++ < 3600) step();
      assert.ok(n < 3600, `reached "${when}"`);
      if (when !== 'at rest') inWindow = `${d.S.nxt.type}/${d.S.nxt.seed}/${d.S.nxt.kind}`;
    }
    memory.seed = 6;
    d.redeal();
    entered.length = 0;
    for (let i = 0; i < 60 * 100 && entered.length < 4; i++) step();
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
    assert.ok(at > 22 && at < 26, `…as soon as it can be drawn (${at.toFixed(1)} s)`);
  }
  // the door-keeper is the late one: the others can be drawn from the start, it only after eight seconds
  for (const [late, want, label] of [[3, 'b', 'a door-keeper three seconds late is waited for'], [8, 'a', 'one eight seconds late gives its turn away'], [Infinity, 'a', 'one that never comes gives its turn away']]) {
    let t = 0;
    const d = makeDirector(reg, { seed: 3, index: 0 });
    const inp = inputs({ ready: (type) => type !== 'b' || t > late });
    const went = [];
    let first = 0;
    for (let i = 0; i < 60 * 60 && went.length < 7; i++) { t += 1 / 60; const S = d.step(1 / 60, inp); if (S.switched) { went.push(S.cur.type); if (!first) first = t; } }
    assert.equal(went[0], want, `${label} (${went})`);
    assert.ok(first < 9.5, `${label}: the opening is held five seconds at the most (${first.toFixed(1)} s)`);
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
    if (shape) shape(t, o);
    const wasDiving = d.S.diving, wasType = d.S.cur.type;
    const S = d.step(dt, inp);
    onStep(S, t, bar, wasDiving, wasType, o);
  }
}
for (const bpm of [92, 126, 150, 174]) {
  for (const dt of [1 / 144, 1 / 60, 1 / 30]) {
    let starts = 0, lands = 0;
    gridRun(bpm, 150, dt, null, (S, t, bar, wasDiving, wasType) => {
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
  // a build winds the world up and holds it open at the brink; the drop lets it go
  let brinkAt = -1, diveAt = -1, dropAt = -1;
  gridRun(126, 60, 1 / 60, (t, o) => {
    o.build = t > 6 ? 0.8 : 0;                             // a long build from early in the first world's life…
    if (dropAt < 0 && t > 22 && o.barPhase < 0.01) { o.drop = true; dropAt = t; }   // …and its drop, on a bar line
    if (dropAt > 0) o.build = 0;
  }, (S, t, bar, wasDiving, wasType) => {
    if (wasType === 'sigil' || S.cur.type === 'sigil') return;
    if (brinkAt < 0 && !S.diving && S.u >= S.cur.desc.diveAt) brinkAt = t;
    if (diveAt < 0 && S.diving && !wasDiving) diveAt = t;
  });
  assert.ok(brinkAt > 0 && brinkAt < 18, `a build brings the world to the brink early (at ${brinkAt.toFixed(1)} s)`);
  assert.ok(dropAt > 0 && Math.abs(diveAt - dropAt) < 0.02, `the dive begins on the drop (drop ${dropAt.toFixed(2)} s, dive ${diveAt.toFixed(2)} s)`);
}
{
  // a build that never drops does not hold the journey for ever
  let diveAt = -1, brinkAt = -1;
  gridRun(126, 90, 1 / 60, (t, o) => { o.build = 0.8; }, (S, t, bar, wasDiving, wasType) => {
    if (wasType === 'sigil' || S.cur.type === 'sigil') return;
    if (brinkAt < 0 && !S.diving && S.u >= S.cur.desc.diveAt) brinkAt = t;
    if (diveAt < 0 && S.diving && !wasDiving) diveAt = t;
  });
  assert.ok(diveAt > 0 && diveAt - brinkAt < 24 + 4.5 + 2, `a build with no drop is given up on (held ${(diveAt - brinkAt).toFixed(1)} s)`);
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
  for (let i = 0; i < 60 * 120 && diveAt < 0; i++) {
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
  assert.ok(diveAt - secondBrink > 20, `a hold starts afresh each time the world comes to the brink (the second lasted ${(diveAt - secondBrink).toFixed(1)} s)`);
}
{
  // ears that claim a beat no music has (an endless bar, a vanishing one) are not followed: the journey keeps its own time
  for (const period of [Infinity, 1e6, 60, 1e-8, 0, -1, NaN]) {
    const o = brainOut({ beatConf: 1, period, beatCount: 0, bar: 0, barPhase: 0.5, build: 0, drop: false, dropEnv: 0, calm: 0 });
    const inp = inputs({ o });
    const d = makeDirector(REG, { seed: 9, index: 0 });
    let dives = 0, longest = 0, since = 0;
    for (let i = 0; i < 30 * 150; i++) {
      const S = d.step(1 / 30, inp);
      since = S.diving ? since + 1 / 30 : 0;
      longest = Math.max(longest, since);
      if (S.switched) dives++;
    }
    assert.ok(dives >= 3 && longest < 12, `a beat of ${period} s is no beat (${dives} dives in 150 s, the longest ${longest.toFixed(1)} s)`);
  }
}
for (const bpm of [92, 126, 174]) {
  // a build that fades without its drop, however long it held the world open: the dive still begins on a bar line
  for (const held of [1.3, 3.1, 4.7, 6.2, 9.9, 14.5]) {
    let brinkAt = -1, diveAt = -1, off = 0;
    gridRun(bpm, 80, 1 / 60, (t, o) => { o.build = t > 6 && (brinkAt < 0 || t < brinkAt + held) ? 0.8 : 0; }, (S, t, bar, wasDiving, wasType) => {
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
    gridRun(126, 30, 1 / 60, (t, o) => {
      if (dropAt < 0 && t > 9 && o.barPhase < 0.01) { o.drop = true; dropAt = t; }
    }, (S, t, bar, wasDiving, wasType) => {
      if (diveAt < 0 && dropAt > 0 && S.diving && !wasDiving && wasType !== 'sigil') diveAt = t;
    }, { auto });
    if (auto) assert.ok(diveAt > 0 && diveAt - dropAt < 2.6, `a drop is answered with a dive (${(diveAt - dropAt).toFixed(2)} s later)`);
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
    if (pressed < 0 && t > 12.1) { d.dive(); pressed = t; }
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
function audioFrame() {
  return { bands: { bass: 0, mids: 0, highs: 0, total: 0 }, beat: { active: false, pulse: 0 }, mids: { active: false, pulse: 0 }, highs: { active: false, pulse: 0 }, rms: 0, spectrum: new Uint8Array(512), waveform: null };
}
// The app updates audio on its own 60 Hz tick; a render frame sees whatever the last tick left.
function countKicks(renderFps, bpm, seconds) {
  const brain = makeBrain();
  const a = audioFrame();
  const r = rng(99);
  let kicks = 0, beats = 0, lastBeat = -1, tickT = 0, t = 0;
  const dt = 1 / renderFps, beatLen = 60 / bpm;
  while (t < seconds) {
    t += dt;
    let fired = false;
    while (tickT + 1 / 60 <= t) {
      tickT += 1 / 60;
      const idx = Math.floor(tickT / beatLen);
      const on = idx !== lastBeat;
      if (on) { lastBeat = idx; beats++; }
      fired = on;                                          // only the last tick's flag is visible
      a.beat.active = on;
      a.beat.pulse = on ? 1 : a.beat.pulse * Math.pow(0.001, 1 / 60);
      const ph = (tickT / beatLen) % 1;
      a.bands.bass = 0.3 + 0.5 * Math.exp(-ph * 7); a.bands.mids = 0.3; a.bands.highs = 0.2;
      a.bands.total = (a.bands.bass + 0.5) / 3; a.rms = 0.5;
      for (let i = 0; i < 512; i++) a.spectrum[i] = 60 + 100 * r();
    }
    void fired;
    const o = brain.step(a, dt, t);
    if (o.kick) kicks++;
    finite(o.spec, 'spec'); finite(o.kicks, 'kicks');
    for (const k of ['on', 'bass', 'mids', 'highs', 'energy', 'level', 'kickEnv']) assert.ok(o[k] >= 0 && o[k] <= 1.0001, `${k} in 0..1 (${o[k]})`);
  }
  return { kicks, beats };
}
for (const fps of [24, 30, 60, 144]) {
  for (const bpm of [90, 126, 150]) {
    const { kicks, beats } = countKicks(fps, bpm, 30);
    assert.ok(Math.abs(kicks - beats) <= 2, `one kick per beat at ${fps} fps, ${bpm} bpm (${kicks} for ${beats})`);
  }
}
{
  // nothing playing: it still breathes, and says so
  const brain = makeBrain();
  const a = audioFrame();
  a.spectrum = null;
  let kicks = 0;
  for (let i = 0; i < 60 * 30; i++) { const o = brain.step(a, 1 / 60, i / 60); if (o.kick) kicks++; }
  const o = brain.o;
  assert.ok(o.on < 0.01 && o.idle > 0.99, 'silence is idle');
  assert.ok(o.bass > 0.05 && o.energy > 0.05, 'idle still breathes');
  assert.ok(kicks >= 8 && kicks <= 24, `idle has a slow heartbeat (${kicks} in 30 s)`);
  assert.equal(o.spec.length, NSPEC);
  assert.ok(o.spec.some((v) => v > 0.05), 'idle spectrum is not flat zero');
}
{
  // a connected but silent source is idle too (non-null spectrum, no sound)
  const brain = makeBrain();
  const a = audioFrame();
  for (let i = 0; i < 60 * 10; i++) brain.step(a, 1 / 60, i / 60);
  assert.ok(brain.o.on < 0.05, 'a silent source counts as idle');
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
for (const gap of [0.16, 0.21, 0.345, 0.48, 0.9, 2.5]) {
  for (const dt of [1 / 240, 1 / 60]) {
    const d = makePostDrive(), kicks = new Float32Array(4).fill(99), inp = driveIn({ kicks, trip: 1 });
    const born = [-1, -1, -1, -1], last = new Map();
    let since = 0, n = 0, peak = 0;
    const most = PUSH_MOST * 13 * dt + 1e-7;         // (a ring's push, at its steepest, turns over in a twelfth of a second)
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
    assert.ok(peak > 0.02 && peak <= PUSH_MOST + 1e-6, `rings do push, and no harder than they may (${peak.toFixed(4)})`);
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
    assert.ok(Math.abs(c.lens - 2 * b.lens) < 1e-9 && Math.abs(c.fringe - 2 * b.fringe) < 1e-9, 'the lens and the fringing follow trip');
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

// ── the detail governor: resolution for frame rate, without hunting ──
// A display with refresh `hz` and a GPU that needs `fullMs` for a frame at full
// resolution (cost falls with the square of the scale); frames land on vsync.
function govern(hz, fullMs, seconds, events = () => {}) {
  const g = makeGovernor();
  const vs = 1000 / hz;
  let t = 0, acc = 0, changes = 0, last = g.scale;
  const trace = [];
  while (t < seconds) {
    const cost = fullMs(t) * g.scale * g.scale;
    const interval = Math.max(1, Math.ceil(cost / vs - 1e-9)) * vs;
    events(g, t);
    g.frame(interval + (((t * 1000) | 0) % 3 - 1) * 0.3);      // a little jitter, like a real clock
    t += interval / 1000; acc += interval / 1000;
    if (acc >= 0.5) { g.step(acc); acc = 0; if (g.scale !== last) { changes++; last = g.scale; } }
    trace.push({ t, scale: g.scale, fps: 1000 / interval });
  }
  const tail = trace.filter((r) => r.t > seconds - 60);
  return { scale: g.scale, changes, fps: tail.reduce((a, r) => a + r.fps, 0) / tail.length, level: g.level };
}
{
  const fast = govern(60, () => 6, 300);
  assert.equal(fast.scale, 1, 'a GPU with room to spare keeps full detail');
  assert.equal(fast.changes, 0, '…and is never touched');

  const hi = govern(144, () => 5, 300);
  assert.equal(hi.scale, 1, 'a 144 Hz display with a fast GPU keeps full detail');

  const weak = govern(60, () => 45, 600);
  assert.ok(weak.scale < 1, 'a weak GPU gives up resolution');
  assert.ok(weak.fps >= 30, `…and holds 30 fps or better (${weak.fps.toFixed(1)})`);
  assert.ok(weak.changes <= 14, `…without hunting (${weak.changes} changes in 10 minutes)`);

  const hopeless = govern(60, () => 400, 300);
  assert.equal(hopeless.scale, 0.5, 'a hopeless GPU ends at the lowest level and stays');

  // a 30 Hz display looks slow at every resolution: that is found out, and full detail kept
  const thirty = govern(30, () => 20, 600);
  assert.equal(thirty.scale, 1, 'a 30 Hz display ends at full detail');
  assert.ok(thirty.changes <= 10, `…after one look, not a habit (${thirty.changes} changes in 10 minutes)`);

  // a heavy passage that passes: detail comes back, eventually
  const passing = govern(60, (t) => (t < 60 ? 45 : 6), 600);
  assert.equal(passing.scale, 1, 'detail returns when the load has gone');

  // stalls (a tab switch, a GC pause) say nothing
  const g = makeGovernor();
  for (let i = 0; i < 600; i++) { g.frame(i % 50 === 0 ? 900 : 16.7); if (i % 30 === 0) g.step(0.5); }
  assert.equal(g.scale, 1, 'isolated stalls do not cost detail');
}

console.log('check-qualia-guardian: all good');
