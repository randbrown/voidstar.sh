// Checks for the Guardian quale's looks (src/lib/qualia/fx/guardian/material.js, and what
// ./director.js, ./kit.js, the worlds and ../guardian.js do with them): what a world is made of
// is dealt, worn and changed without a step, and a world that wears none is the picture as painted.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HEAD, KIT } from '../src/lib/qualia/fx/guardian/kit.js';
import { WORLDS } from '../src/lib/qualia/fx/guardian/worlds.js';
import { makeDirector, LIFE, FALL } from '../src/lib/qualia/fx/guardian/director.js';
import { makeSenses } from '../src/lib/qualia/fx/guardian/senses.js';
import { turn } from '../src/lib/qualia/fx/guardian/util.js';
import {
  STRENGTHS, NM, NX, ECHO, BLOOM, LOOK_SIZE, CHASE, LOOKS, LOOK_IDS, lookRow, dealLook, easeLook, makeMaterial, stepMaterial,
} from '../src/lib/qualia/fx/guardian/material.js';

const FPS = [24, 30, 60, 144];
const DOOR = WORLDS.sigil.lifeSec + WORLDS.sigil.diveSec, LAP = LIFE + FALL;      // the opening, and a world with the dive out of it, at pace 1
const BAD = [NaN, undefined, null, 'x', -3, -Infinity, {}];
const close = (a, b, e, what) => assert.ok(Math.abs(a - b) <= e, `${what} (${a} against ${b})`);
const QUALE = readFileSync(new URL('../src/lib/qualia/fx/guardian.js', import.meta.url), 'utf8');
const bare = (glsl) => glsl.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');

// ── the table ──
{
  assert.deepEqual([...LOOK_IDS].sort(), Object.keys(LOOKS).sort(), 'every look can be asked for by name');
  for (const id of LOOK_IDS) {
    const look = LOOKS[id], row = lookRow(id);
    assert.deepEqual(Object.keys(look).sort(), [...STRENGTHS, 'echo', 'bloom'].sort(), `${id}: names every strength and both wishes, and nothing else`);
    for (const k in look) if (k !== 'bloom') assert.ok(look[k] >= 0 && look[k] <= 1, `${id}: ${k} is in 0..1`);
    assert.ok(look.bloom >= 0.4 && look.bloom <= 1.6, `${id}: leaves some bloom, and asks for no fog`);
    assert.equal(row.length, LOOK_SIZE);
    STRENGTHS.forEach((k, i) => close(row[i], look[k], 1e-6, `${id}: ${k} sits in its place in the row`));
    close(row[ECHO], look.echo, 1e-6, `${id}: its echo`); close(row[BLOOM], look.bloom, 1e-6, `${id}: its bloom`);
    for (let i = STRENGTHS.length; i < NM; i++) assert.equal(row[i], 0, `${id}: a spare strength is 0`);
  }
  // plain is the picture as painted: it is what everything else is measured against
  for (const k of STRENGTHS) assert.equal(LOOKS.plain[k], 0, `plain asks for no ${k}`);
  assert.ok(LOOKS.plain.echo === 0 && LOOKS.plain.bloom === 1, 'plain asks nothing of the post chain');
  assert.equal(lookRow('nothing of the kind'), lookRow('plain'), 'a look nobody knows is the plain one');
  assert.equal(STRENGTHS[CHASE], 'chase');
  assert.ok(NM >= STRENGTHS.length && ECHO >= NM && BLOOM >= NM && ECHO !== BLOOM && Math.max(ECHO, BLOOM) < LOOK_SIZE, 'the wishes sit behind the strengths, out of the shaders’ sight');
  // no two looks alike
  for (const a of LOOK_IDS) for (const b of LOOK_IDS) if (a < b) assert.ok(lookRow(a).some((v, i) => Math.abs(v - lookRow(b)[i]) > 0.25), `${a} and ${b} differ`);
}

// ── the shaders read the row by the same names, in the same order ──
{
  const glsl = HEAD + KIT;
  assert.ok(new RegExp(`uniform float uM\\[${NM}\\];`).test(glsl) && new RegExp(`uniform float uMx\\[${NX}\\];`).test(glsl), 'the uniforms are as long as what is sent');
  STRENGTHS.forEach((k, i) => assert.ok(new RegExp(`#define L_${k.toUpperCase()}\\s+uM\\[${i}\\]`).test(glsl), `L_${k.toUpperCase()} is uM[${i}]`));
  ['RIM', 'FILM', 'LAMP', 'BASS', 'HIGH', 'BEAT'].forEach((k, i) => assert.ok(new RegExp(`#define X_${k}\\s+uMx\\[${i}\\]`).test(glsl), `X_${k} is uMx[${i}]`));
  assert.equal((bare(KIT).match(/\buMx?\[/g) || []).length, 0, 'below its names the kit never reaches into the rows by number');
}

// ── every world wears them ──
for (const id of Object.keys(WORLDS)) {
  const w = WORLDS[id], src = bare(w.chunk);
  assert.ok(!/\b(?:uMx?|uKick)\s*\[/.test(src), `${id}: asks for strengths and drivers by name`);
  if (w.bare) { assert.ok(!/\b(?:kitReset|ripple|tag[A-Z]\w*|L_[A-Z]+)\b/.test(src), `${id}: drawn without the kit`); continue; }
  const resets = [...src.matchAll(/\bkitReset\(\)/g)];
  assert.equal(resets.length, 1, `${id}: clears the kit's brush once a pixel`);
  const at = resets[0].index, after = src.slice(at + resets[0][0].length);
  assert.match(after, /^\s*;\s*ripple\(/, `${id}: the kick's ring is laid before anything is painted (it is what swells and turns the paint)`);
  assert.ok(/\btagBead\(|\bputBeads\(/.test(src), `${id}: has beads that may twinkle`);
  assert.ok(/\btagBare\(/.test(src), `${id}: says where it has painted by hand`);
  // in the depth of a dive a pixel is a few millionths of a world: a bead as small as that is not too small to be drawn
  assert.ok(!/\bvec[234]\(\s*1e-\d+\s*\)/.test(src), `${id}: what is not there has a size of 0, not a small one`);
  // a colour asked for with one argument stands still when the kick's ring passes: right for a backdrop, wrong on the figure
  const call = (from) => { let d = 1, i = from, commas = 0; for (; d; i++) { const c = src[i]; if (c === '(') d++; else if (c === ')') d--; else if (c === ',' && d === 1) commas++; } return { args: commas + 1, text: src.slice(from, i - 1) }; };
  const heads = [...src.matchAll(/^(?:float|vec[234]|void|bool|int|mat2)\s+(\w+)\s*\(/gm)], still = new Set();
  for (const m of src.matchAll(/\bcandy\(/g)) {
    const { args, text } = call(m.index + m[0].length);
    if (args === 1) still.add(heads.filter((h) => h.index < m.index).at(-1)[1]);
    else assert.ok(!/\buTime\b|\buAudio\b|\bspec\(/.test(text), `${id}: a colour's phase is a place, never a time (candy(${text}))`);
  }
  assert.ok(!still.has('world'), `${id}: no colour on the figure itself stands still in the ring`);
  for (const f of still) assert.ok(!new RegExp(`\\b${f}\\(`).test(after), `${id}: ${f}() paints with colours that stand still in the ring, and is only used behind the figure`);
}

// ── dealing them ──
{
  const second = {}, opening = new Set();
  for (let seed = 0; seed < 1000; seed++) {
    const worlds = Array.from({ length: 70 }, (_, i) => dealLook(seed, i));
    assert.deepEqual(worlds.map((_, i) => dealLook(seed, 69 - i)).reverse(), worlds, 'a deal is a function of its journey and its place in it');
    assert.equal(worlds[0], 'candy', 'a journey opens in candy');
    for (let i = 1; i < 70; i++) assert.notEqual(worlds[i], worlds[i - 1], `seed ${seed}: never the same stuff twice running (worlds ${i - 1} and ${i})`);
    for (let r = 0; r < 70; r += 7) {
      const n = { candy: 0, neon: 0, pearl: 0 };
      for (const id of worlds.slice(r, r + 7)) n[id]++;
      assert.deepEqual(n, { candy: 3, neon: 2, pearl: 2 }, 'a round of seven: candy three times, neon and pearl twice (and plain only when it is asked for)');
    }
    second[worlds[1]] = (second[worlds[1]] || 0) + 1;
    opening.add(worlds.slice(0, 7).join());
    const rounds = new Set(Array.from({ length: 10 }, (_, r) => worlds.slice(r * 7, r * 7 + 7).join()));
    assert.ok(rounds.size >= 4, `seed ${seed}: the rounds of one journey differ too (${rounds.size} orders in ten rounds)`);
  }
  assert.ok(second.neon > 300 && second.pearl > 300, `after the candy comes neon as often as pearl (${second.neon}, ${second.pearl})`);
  assert.ok(opening.size >= 8, `journeys open in many orders (${opening.size})`);
}

// ── taking turns (palettes by the world, set-pieces by the kind of world) ──
for (let n = 3; n <= 16; n++) {
  const firsts = new Array(n).fill(0);
  for (let seed = 0; seed < 400; seed++) {
    let last = -1;
    for (let round = 0; round < 6; round++) {
      const seen = new Set();
      for (let i = 0; i < n; i++) {
        const who = turn(seed * 53, round * n + i, n);
        assert.ok(who !== last, `of ${n}, seed ${seed}: nobody goes twice running (turn ${round * n + i})`);
        seen.add(last = who);
        if (!round && !i) firsts[who]++;
      }
      assert.ok(seen.size === n && [...seen].every((w) => w >= 0 && w < n), `of ${n}, seed ${seed}: everybody once a round`);
    }
    assert.equal(turn(seed * 53, 4, n), [...Array(5).keys()].map((i) => turn(seed * 53, i, n))[4], 'a turn is a function of its seed and its number');
  }
  assert.ok(Math.min(...firsts) > 0 && Math.max(...firsts) < 3 * 400 / n, `of ${n}: anybody may be the first (${firsts.join()})`);
}

// ── easing between them ──
{
  for (const from of LOOK_IDS) for (const to of LOOK_IDS) {
    const ends = [];
    for (const fps of FPS) {
      const row = Float32Array.from(lookRow(from)), mid = Float32Array.from(row), goal = lookRow(to), dt = 1 / fps;
      let most = 0, last = Float32Array.from(row), half = null;
      for (let t = 0; t < 4; t += dt) {
        easeLook(row, mid, goal, dt);
        for (let i = 0; i < LOOK_SIZE; i++) {
          most = Math.max(most, Math.abs(row[i] - last[i]) / dt);
          const lo = Math.min(lookRow(from)[i], goal[i]) - 1e-6, hi = Math.max(lookRow(from)[i], goal[i]) + 1e-6;
          assert.ok(row[i] >= lo && row[i] <= hi, `${from} → ${to}: never overshoots`);
        }
        last.set(row);
        if (half === null && t >= 0.5) half = [...row];
      }
      assert.ok(most <= 6 / Math.E + 0.05, `${from} → ${to} at ${fps} fps: no strength moves faster than an S a second long (${most.toFixed(2)} a second)`);
      assert.deepEqual([...row], [...goal], `${from} → ${to} at ${fps} fps: arrives exactly`);
      assert.deepEqual([...mid], [...goal]);
      ends.push(half);
    }
  }
  // the same road at any frame rate: one step of a tenth, or twelve of a hundred and twentieth
  const a = Float32Array.from(lookRow('plain')), am = Float32Array.from(a), b = Float32Array.from(a), bm = Float32Array.from(a);
  for (let k = 1; k <= 12; k++) {
    easeLook(a, am, lookRow('neon'), 0.1);
    for (let j = 0; j < 12; j++) easeLook(b, bm, lookRow('neon'), 0.1 / 12);
    a.forEach((v, i) => close(v, b[i], 2e-4, `after ${k / 10} s: the same at 10 and at 120 frames a second`));
  }
  // it sets off from rest
  const c = Float32Array.from(lookRow('plain')), cm = Float32Array.from(c);
  easeLook(c, cm, lookRow('neon'), 1 / 60);
  assert.ok(Math.max(...c.slice(0, NM)) < 0.006, 'the first frame of a change hardly shows');
  for (const dt of [...BAD, 0]) { const was = [...c]; easeLook(c, cm, lookRow('pearl'), dt); assert.deepEqual([...c], was, `no time (${String(dt)}) is no change`); }
}

// ── the drivers ──
{
  const apart = (a, b, wrap) => { const d = Math.abs(a - b) % wrap; return Math.min(d, wrap - d); };
  const WRAP = [Math.PI * 2, 1, 1];
  for (const fps of [...FPS, 7]) {
    const M = makeMaterial(), dt = 1 / fps, last = Float32Array.from(M.mx);
    stepMaterial(M, dt, 0, 0, 0, 0, false); last.set(M.mx);
    let kicks = 0, went = 0, t = 0, sinceKick = 9, quiet = 0;
    for (let f = 0; f < 60 * fps; f++) {
      t += dt; sinceKick += dt;
      const hit = sinceKick >= 60 / 128, quietNow = f > 40 * fps;
      if (hit) sinceKick = 0;
      const env = Math.exp(-sinceKick * 9);
      stepMaterial(M, dt, 0.5 + 0.5 * Math.sin(t * 3), 0.5, Math.abs(Math.sin(t * 7)), env, hit && !quietNow);
      if (hit && !quietNow) kicks++;
      went += M.stepped;
      assert.ok(M.stepped >= 0, 'the palette never steps back');
      if (fps >= 24) assert.ok(M.stepped <= 0.40, `a kick's step is spread over frames at ${fps} fps (${M.stepped.toFixed(2)} in one)`);
      for (let i = 0; i < NX; i++) {
        assert.ok(M.mx[i] >= 0 && M.mx[i] <= (WRAP[i] || 1) + 1e-6, `driver ${i} stays in its range (${M.mx[i]})`);
        if (i < 3) assert.ok(apart(M.mx[i], last[i], WRAP[i]) <= dt * [0.55, 0.15, 0.17 + 25 / Math.E / 3][i] + 1e-5, `driver ${i} turns at a bounded rate at ${fps} fps`);
      }
      last.set(M.mx);
    }
    close(went, kicks, 1e-3, `at ${fps} fps every kick is one whole step in the end`);
    assert.ok(kicks > 60);
  }
  // the lamps go on to the next bead with every kick, and creep on without any
  {
    const M = makeMaterial();
    for (let f = 0; f < 60; f++) stepMaterial(M, 1 / 60, 0, 0, 0, 0, false);
    const was = M.mx[2];
    for (let f = 0; f < 60; f++) stepMaterial(M, 1 / 60, 0, 0, 0, 0, f === 0);
    close((M.mx[2] - was + 1) % 1, 1 / 3 + 0.17, 2e-3, 'a kick takes the lamps a third of the way to the next lamp, over their own creep');
  }
  // the music with mass: quick up, slow down, and never in one frame
  {
    const M = makeMaterial();
    stepMaterial(M, 1 / 60, 1, 1, 1, 1, true);
    assert.ok(M.mx[3] < 0.16 && M.mx[4] < 0.45 && M.mx[5] < 0.32, 'the first frame of a hit is a start, not an arrival');
    for (let f = 0; f < 60; f++) stepMaterial(M, 1 / 60, 1, 1, 1, 1, false);
    assert.ok(M.mx[3] > 0.99 && M.mx[4] > 0.99 && M.mx[5] > 0.99, 'held, it arrives');
    stepMaterial(M, 1 / 60, 0, 0, 0, 0, false);
    assert.ok(M.mx[3] > 0.95 && M.mx[4] > 0.91 && M.mx[5] > 0.89, 'let go, it lingers');
    for (let f = 0; f < 240; f++) stepMaterial(M, 1 / 60, 0, 0, 0, 0, false);
    assert.ok(M.mx[3] < 0.01 && M.mx[4] < 0.01 && M.mx[5] < 0.01, 'and is gone');
  }
  // a bad number is silence, and a bad time is none; nothing it touched stays poisoned
  for (const bad of [...BAD, Infinity, 7]) {
    const M = makeMaterial();
    for (let f = 0; f < 5; f++) stepMaterial(M, bad, bad, bad, bad, bad, false);
    for (let f = 0; f < 5; f++) stepMaterial(M, 1 / 60, bad, bad, bad, bad, true);
    for (const v of M.mx) assert.ok(Number.isFinite(v) && v >= 0 && v <= Math.PI * 2, `drivers stay numbers whatever comes (${String(bad)})`);
    assert.ok(Number.isFinite(M.stepped));
  }
}

// ── the director: each world wears its own, and what they ask of the post chain glides ──
const EARS = makeSenses().o;
const out = (over = {}) => {
  const o = { ...EARS, bass: 0.3, mids: 0.3, highs: 0.2, energy: 0.4, on: 1, calm: 0, ...over };
  return new Proxy(o, {       // (the ears' stand-in has what the ears have, and nothing else)
    get(t, k) { assert.ok(typeof k === 'symbol' || k in EARS, `the ears have no ${String(k)}`); return t[k]; },
    set(t, k, v) { assert.ok(k in EARS, `the ears have no ${String(k)}`); t[k] = v; return true; },
  });
};
const inputs = (over = {}) => ({
  aspect: 16 / 9, height: 720, pace: 1, auto: true, mode: 'journey', palette: 'drift', look: 'drift',
  o: out(), gazeX: 0, gazeY: 0, wrath: 1, ready: () => true, usable: () => true, ...over,
});
const wheel = (a, b) => { const d = Math.abs(a - b) % 8; return Math.min(d, 8 - d); };
{
  const worn = [];
  for (const seed of [1, 3, 8]) {
    const again = [];
    for (const run of [0, 1]) {
      const D = makeDirector(WORLDS, { seed, index: 0 }), S = D.S, inp = inputs({ pace: 3 }), dt = 1 / 60;
      let echo = null, bloom = 0, chase = null, was = null, wore = [], since = 0, worlds = 0;   // (the director reuses its worlds: what one wore is remembered by name)
      const order = [];
      for (let f = 0; f < 60 * 8 * LAP && worlds < 14; f++) {
        since += dt;
        inp.o.kick = since >= 60 / 126;
        if (inp.o.kick) since = 0;
        inp.o.kickEnv = Math.exp(-since * 9);
        D.step(dt, inp);
        const cur = S.cur, nxt = S.nxt;
        if (echo === null) {
          assert.ok(cur.type === 'sigil' && cur.lookId === 'plain' && S.echo === 0 && S.bloom === 1, 'the sigil wears nothing, and asks for nothing');
          assert.ok(nxt.lookId === 'candy' && nxt.look.every((v, i) => v === lookRow('candy')[i]), 'the first world stands in its window already in candy');
        } else {
          assert.ok(Math.abs(S.echo - echo) < 0.02 && Math.abs(S.bloom - bloom) < 0.03, `the frame's echo and bloom glide through dives and over the switch (${(S.echo - echo).toFixed(3)}, ${(S.bloom - bloom).toFixed(3)})`);
          if (cur === was || S.switched) assert.ok(wheel(cur.chase, S.switched ? chase[1] : chase[0]) < 0.40, 'a palette that chases the kick walks, and takes its place along through the switch');
        }
        if (S.switched) {
          assert.ok(cur.lookId !== wore[0] && cur.palId !== wore[1], `each world is of other stuff and other colours than the one before (${wore.join(', ')} → ${cur.lookId}, ${cur.palId})`);
          assert.ok(cur.look.every((v, i) => Math.abs(v - lookRow(cur.lookId)[i]) < 1e-6), 'a world arrives in the look it wore in the window');
          worlds++; order.push(cur.lookId + '/' + cur.palId);
        }
        if (cur.lookId !== 'neon') assert.ok(cur.look[CHASE] < 1e-6 ? cur.chase === (cur === was ? chase[0] : cur.chase) : true, 'where nothing chases, the palette stays where it is');
        if (S.w > 0.2 && S.w < 0.8) assert.notEqual(cur.lookId, nxt.lookId, 'what stands in the window is made of other stuff than what stands round it');
        echo = S.echo; bloom = S.bloom; chase = [cur.chase, nxt.chase]; was = cur; wore = [cur.lookId, cur.palId];
        assert.ok(cur.chase >= 0 && cur.chase < 8 && nxt.chase >= 0 && nxt.chase < 8);
        assert.equal(S.mx.length, NX);
      }
      assert.ok(worlds >= 10, `travelled (${worlds} worlds)`);
      again.push(order.join());
      if (!run) worn.push(...order.map((x) => x.split('/')[0]));
      assert.equal(new Set(order.slice(0, 6).map((x) => x.split('/')[1])).size, 6, `six worlds, six palettes (${order.slice(0, 6).join(' ')})`);
    }
    assert.equal(again[0], again[1], `seed ${seed}: the same journey wears the same looks`);
  }
  for (const id of ['candy', 'neon', 'pearl']) assert.ok(worn.includes(id), `${id} is worn on the way (${worn.join()})`);
  assert.ok(!worn.includes('plain'), 'nobody is dealt plain');
}
// a look the performer asks for: everything eases into it at once, the window included, and drift gives each its own back
{
  const D = makeDirector(WORLDS, { seed: 5, index: 0 }), S = D.S, inp = inputs({ auto: false }), dt = 1 / 60;
  const run = (s, each) => { for (let f = 0; f < s * 60; f++) { D.step(dt, inp); if (each) each(f); } };
  run(DOOR + 3);
  assert.notEqual(S.cur.type, 'sigil', 'out of the sigil');
  const own = [S.cur.lookId, S.nxt.lookId];
  for (const id of ['neon', 'pearl', 'plain', 'candy']) {
    const a = Float32Array.from(S.cur.look), b = Float32Array.from(S.nxt.look), G = [...S.cur.G];
    inp.look = id;
    run(3, () => {
      for (let i = 0; i < LOOK_SIZE; i++) assert.ok(Math.abs(S.cur.look[i] - a[i]) < 0.045 && Math.abs(S.nxt.look[i] - b[i]) < 0.045, `${id} eases in`);
      a.set(S.cur.look); b.set(S.nxt.look);
    });
    assert.ok(S.cur.lookId === id && S.nxt.lookId === id, `${id} is worn by the world and by the one in its window`);
    assert.deepEqual([...S.cur.look], [...lookRow(id)], `${id} has arrived`);
    assert.equal(S.cur.G[0], G[0], 'and it is still the same world');
  }
  inp.look = 'drift'; run(3);
  assert.deepEqual([S.cur.lookId, S.nxt.lookId], own, 'on drift each world has its own again');
  // asked for by a name nobody knows, it is the journey's
  for (const odd of [undefined, null, 7, 'constructor', '__proto__', 'toString']) { inp.look = odd; run(0.1); assert.deepEqual([S.cur.lookId, S.nxt.lookId], own, `${String(odd)} is no look`); }
}
// the kicks step the palette of what chases them, by whole steps, and nothing else
{
  for (const [id, per] of [['neon', 1], ['candy', 0], ['plain', 0]]) {
    const D = makeDirector(WORLDS, { seed: 5, index: 0 }), S = D.S, inp = inputs({ auto: false, look: id }), dt = 1 / 60;
    for (let f = 0; f < 60 * (DOOR + 3); f++) D.step(dt, inp);
    const was = S.cur.chase;
    for (let k = 0; k < 5; k++) for (let f = 0; f < 30; f++) { inp.o.kick = f === 0; D.step(dt, inp); }
    close(wheel(S.cur.chase, (was + 5 * per) % 8), 0, 2e-3, `${id}: five kicks are ${5 * per} steps of the palette`);
  }
}

// ── the quale hands it all on ──
{
  const src = bare(QUALE);
  const says = (re, what) => assert.match(src, re, what);
  says(/const MATTER = \['drift', \.\.\.LOOK_IDS\];/, 'the performer may leave it to the journey, or ask for any look by name');
  says(/inp\.look = p\.look;/, 'the director is told');
  says(/uniform1fv\(U\('uM\[0\]'\), world\.look, 0, NM\);/, 'each world’s program gets the strengths of its own look, and only those');
  says(/uniform1fv\(U\('uMx\[0\]'\), S\.mx\);/, '…and the drivers');
  says(/uniform1f\(U\('uFlow'\), \(now\.flow \+ world\.chase\) % 8\);/, '…and a palette stepped on by its own kicks');
  says(/c\.glow = Math\.min\(now\.glow \* \(1 \+ \(S\.bloom - 1\) \* now\.dark\), 2\.5\);/, 'a look’s wish for more bloom or less counts as far as the void is dark, and never past what is still a picture');
  says(/c\.echo = Math\.max\(now\.echo, S\.echo \* now\.dark\);/, '…and so does its wish for echoes, which never takes away the performer’s own');
  says(/\{ id: 'dive',[^\n]*\bmomentary: true\b/, '"dive now" is declared as a key: phones draw a button for it');
  says(/setParam\?\.\('guardian', 'dive', false\)\) diveSeen = false;/, '…it is put back, and counts as off from that moment on');
  // a preset or a phase step only overwrites what it names: one that named no look would wear whatever the last one left
  const look = (row) => (/\blook:\s*'(\w+)'/.exec(row) || [])[1], known = (id) => id === 'drift' || Object.hasOwn(LOOKS, id);
  const presets = [.../\bpresets:\s*\{([\s\S]*?)\n {2}\},/.exec(src)[1].matchAll(/^ {4}(\w+):\s*(\{.*\})/gm)], steps = [.../\bsteps:\s*\[([\s\S]*?)\]/.exec(src)[1].matchAll(/\{.*\}/g)];
  assert.ok(presets.length >= 6 && steps.length >= 6, 'the presets and the phase steps are read off the source, one to a line');
  for (const [, id, row] of presets) assert.ok(known(look(row)), `the preset ${id} names its look, and one there is (${look(row)})`);
  // …and all the rest of what makes a show, or it would keep what the one before it left: a journey that stands still, or one
  // colour in every world. (Which seed it is, how fine and how lively the picture is are the performer's own.)
  const keys = (row) => [...row.matchAll(/(\w+):/g)].map(([, k]) => k), own = ['dive', 'seed', 'detail', 'reactivity', 'poseReactivity'];
  const show = keys(presets.find(([, id]) => id === 'default')[2]).filter((k) => !own.includes(k));
  assert.ok(show.length >= 10, 'the default preset is read off the source');
  for (const [, id, row] of presets) assert.deepEqual(show.filter((k) => !keys(row).includes(k)), [], `the preset ${id} names all there is to a show`);
  for (const [row] of steps) assert.ok(known(look(row)), `a phase step names its look, and one there is (${row})`);
  for (const id of ['drift', 'candy', 'neon', 'pearl']) assert.ok(steps.some(([row]) => look(row) === id), `the phase key comes by ${id}`);
}

console.log('check-qualia-guardian-looks: all good');
