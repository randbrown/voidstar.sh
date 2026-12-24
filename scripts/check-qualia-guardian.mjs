// Checks for the Guardian quale's pure parts (src/lib/qualia/fx/guardian/):
// the director (the journey, the dive camera), its ears, and every world's
// descriptor. The promise being guarded is "it never cuts": whatever happens,
// the picture at the bottom of a dive is the picture the next world starts on.
import assert from 'node:assert/strict';
import { NP, NSPEC, ZOOM } from '../src/lib/qualia/fx/guardian/kit.js';
import { WORLDS } from '../src/lib/qualia/fx/guardian/worlds.js';
import { G as DEITY } from '../src/lib/qualia/fx/guardian/world-deity.js';
import { makeDirector, PALETTES, PALETTE_IDS } from '../src/lib/qualia/fx/guardian/director.js';
import { makeBrain } from '../src/lib/qualia/fx/guardian/brain.js';
import { rng, makeGovernor } from '../src/lib/qualia/fx/guardian/util.js';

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
    // a shader is ASCII; a stray curly quote or dash in a comment breaks some compilers
    assert.ok(!/[^\x09\x0a\x0d\x20-\x7e]/.test(w.chunk.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')), `${id}: GLSL outside comments is ASCII`);
    for (const x of w.textures || []) assert.ok(x.uniform && x.asset, `${id}: a texture names its uniform and its asset`);
    for (let kind = 0; kind < 3; kind++) {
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
    // a press at a different moment of each of the next few lives (so every kind of set-piece is met, before it, in it and after)
    const at = [0.08, 0.22, 0.34, 0.47, 0.60, 0.70, 0.27, 0.52, 0.40];
    let pressed = 0, n = 0;
    while (pressed < at.length && n++ < 60 * 600) {
      d.step(1 / 60, inp);
      if (S.cur.type !== type || S.diving || S.hurry || S.u < at[pressed] * S.cur.desc.diveAt / 0.8) continue;
      // where the camera stands, and how far the set-piece has it from its plain framing
      const pressScale = S.camOut[2], kind = S.cur.kind, u0 = S.u;
      d.dive();
      let far = 0, zoom = 0, prev = pressScale, steps = 0, restScale = pressScale;
      const path = [pressScale];
      while (!S.diving && steps++ < 60 * 8) {
        d.step(1 / 60, inp);
        if (S.diving) break;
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
      pressed++;
    }
    assert.equal(pressed, at.length, `${type}: every press was made`);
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

// ── set-pieces take turns, per kind of world ──
{
  const light = (id, over = {}) => ({ ...WORLDS.sigil, id, diveAt: 0.5, lifeSec: 1.1, diveSec: 2.6, kinds: 3, ...over });
  const registries = {
    'three kinds of world': { sigil: WORLDS.sigil, a: light('a'), b: light('b'), c: light('c') },
    'one of them with a single face and two set-pieces': { sigil: WORLDS.sigil, a: light('a', { single: true, kinds: 2 }), b: light('b', { kinds: 4 }), c: light('c') },
    'two kinds of world with two set-pieces each': { sigil: WORLDS.sigil, a: light('a', { kinds: 2 }), b: light('b', { kinds: 2 }) },
  };
  for (const [label, reg] of Object.entries(registries)) {
    for (const flaky of [false, true]) {
      for (let seed = 1; seed <= 6; seed++) {
        let n = 0;
        // (flaky: world b's shader is not there for a third of the time, so the journey has to go round it)
        const inp = inputs({ pace: 4, ready: (type) => !(flaky && type === 'b' && n % 1200 < 400) });
        const d = makeDirector(reg, { seed, index: 0 });
        const turns = {};
        let prev = null, landings = 0;
        while (landings < 90 && n++ < 2e5) {
          const S = d.step(1 / 30, inp);
          if (!S.switched) continue;
          landings++;
          const { type, kind } = S.cur, kinds = reg[type].kinds;
          if (prev) {
            assert.ok(!(prev.type === type && reg[type].single), `${label}: a world with one face never follows itself`);
            assert.ok(!(prev.type === type && prev.kind === kind), `${label}: never the same world and set-piece twice running`);
          }
          const mine = turns[type] || (turns[type] = []);
          if (mine.length) assert.notEqual(kind, mine[mine.length - 1], `${label}: "${type}" never plays the set-piece of its last visit (seed ${seed}${flaky ? ', flaky' : ''})`);
          mine.push(kind);
          if (mine.length % kinds === 0) assert.equal(new Set(mine.slice(-kinds)).size, kinds, `${label}: "${type}" plays every one of its set-pieces once a round`);
          prev = { type, kind };
        }
        assert.equal(landings, 90, `${label}: the journey keeps moving`);
      }
    }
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
  const c = { t: 0, u: 0, kind: 0, mids: 0.3, highs: 0.2, ...quiet };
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
