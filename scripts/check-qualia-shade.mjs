// Shade (the quale that runs pasted shader fragments): the parts that can be
// run without a GPU.
//   node scripts/check-qualia-shade.mjs
//
//   dialect   what a paste is written for; the wrapper; a compiler's line
//             numbers mapped back to the pasted text
//   knobs     a fragment's constants found, refused where GLSL needs a true
//             constant, rewritten on their own line; an int never leaves its range
//   governor  resolution given up for a slow GPU and only for that: not for a
//             frame cap, not for a page busy elsewhere
//   marks     a fragment that took the page or the GL context down is not
//             loaded by itself again; a good one survives a GPU reset

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) console.log(`  ok   ${name}`);
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(t) { console.log(`\n${t}`); }

const D = await import('../src/lib/qualia/fx/shade/dialect.js');
const K = await import('../src/lib/qualia/fx/shade/knobs.js');
const G = await import('../src/lib/qualia/fx/shade/governor.js');
const S = await import('../src/lib/qualia/fx/shade/store.js');
const { BUILTIN } = await import('../src/lib/qualia/fx/shade/builtin.js');

const TOY = `/* "Dunes" — a fixture.
 * License: CC0 */
const int NUM_STEPS = 24;
const float PI = 3.141592;
const float EPSILON = 1e-3;
#define EPSILON_NRM (0.1 / iResolution.x)
const float DUNE_HEIGHT = 0.6;   // tall
const float DUNE_CHOPPY = 4.0;
const float DUNE_SPEED = -0.8;
const float DUNE_ZERO = 0.0;
#define DUNE_TIME (1.0 + iTime * DUNE_SPEED)
#define RINGS 9
const vec3 BASE = vec3(0.1) * DUNE_CHOPPY;
const int TAPS = 4;
float weights[TAPS];
#define QUALITY 2
#if QUALITY > 1
float extra = 1.0;
#endif
float wobble = 0.5;
float f(float x) { return x * DUNE_HEIGHT; }
float g(float x)
{
  float SPEED2 = 1.0;
  wobble += x;
  return x;
}
// const float COMMENTED = 1.0;
void mainImage(out vec4 c, in vec2 p) { for (int i = 0; i < NUM_STEPS; i++) {} c = vec4(DUNE_HEIGHT * float(RINGS)); }`;

const SANDBOX = `#ifdef GL_ES
precision mediump float;
#endif
#extension GL_OES_standard_derivatives : enable
uniform float time;
uniform vec2 resolution;
#define SPEED 1.5
void main( void ) {
  gl_FragColor = vec4(fwidth(gl_FragCoord.x) * SPEED * time);
}`;

// ── dialect ────────────────────────────────────────────────────────────────
section('dialect');
{
  const stripped = D.stripComments(TOY);
  check('comments out, every line where it was', stripped.split('\n').length === TOY.split('\n').length && stripped.length === TOY.length && !stripped.includes('COMMENTED') && !stripped.includes('Dunes'));
  check('mainImage is the Shadertoy dialect', D.detectDialect(TOY).dialect === 'shadertoy');
  check('main + gl_FragColor is the sandbox dialect', D.detectDialect(SANDBOX).dialect === 'sandbox');
  check('a mainImage in a comment is not one', D.detectDialect('// void mainImage(out vec4 c, in vec2 p) {}\nfloat x;').dialect === null);
  check('nothing pasted: said so', D.detectDialect('   \n').dialect === null && /nothing/.test(D.detectDialect('').why));
  check('its own #version 300 main(): refused with the reason', D.detectDialect('#version 300 es\nout vec4 o;\nvoid main() { o = vec4(1.0); }').dialect === null);
  check('far too long: refused', D.detectDialect('void mainImage(out vec4 c, in vec2 p) {}\n' + ' '.repeat(D.MAX_SOURCE)).dialect === null);

  const a = D.assemble({ source: TOY, dialect: 'shadertoy' });
  const lines = a.frag.split('\n');
  check('the wrapper opens with the version line', lines[0] === '#version 300 es');
  check('the pasted text follows the prelude, unchanged', lines[a.map.prelude] === TOY.split('\n')[0] && lines[a.map.prelude + 6] === TOY.split('\n')[6]);
  check('a compiler line maps back to the pasted line', D.locate(a.map.prelude + 7, a.map).where === 'fragment' && D.locate(a.map.prelude + 7, a.map).line === 7);
  check('a line before it is the wrapper\'s', D.locate(3, a.map).where === 'wrapper');
  check('a line after it is the wrapper\'s', D.locate(a.map.prelude + a.map.source + 2, a.map).where === 'wrapper');
  check('the footer calls the fragment through the warp', /mainImage\(c, qWarp\(gl_FragCoord\.xy\)\)/.test(a.frag));

  const common = 'float shared(float x) {\n  return x * 2.0;\n}';
  const b = D.assemble({ source: TOY, common, dialect: 'shadertoy' });
  check('a Common tab goes in front, and is counted', b.map.common === 3 && b.frag.split('\n')[b.map.prelude] === 'float shared(float x) {');
  check('…its lines are named as common', D.locate(b.map.prelude + 2, b.map).where === 'common' && D.locate(b.map.prelude + 2, b.map).line === 2);
  check('…and the fragment\'s lines still count from 1', D.locate(b.map.prelude + 3 + 5, b.map).where === 'fragment' && D.locate(b.map.prelude + 3 + 5, b.map).line === 5);
  {
    // A Common tab written to run standalone too renames the reserved words;
    // the wrapper's own main() must not be renamed with them.
    const portable = '#define main shadertoy_main\n#define gl_FragCoord shadertoy_fragcoord\n#define gl_FragColor shadertoy_fragcolor\n#define uniform mediump\nvec2 gl_FragCoord;\nvec4 gl_FragColor;';
    const src = 'uniform float scroll;\nvoid main() { gl_FragColor = vec4(gl_FragCoord, scroll, 1.0); }\nvoid mainImage(out vec4 o, in vec2 u) { gl_FragCoord = u; main(); o = gl_FragColor; }';
    const p = D.assemble({ source: src, common: portable, dialect: 'shadertoy' }).frag;
    const foot = p.slice(p.lastIndexOf('void main()'));
    const undone = ['main', 'gl_FragCoord', 'gl_FragColor', 'uniform'].every((w) => p.lastIndexOf(`#undef ${w}\n`) > p.indexOf(src) && p.lastIndexOf(`#undef ${w}\n`) < p.lastIndexOf('void main()'));
    check('a Common tab that #defines main / gl_FragCoord / uniform: undone before the wrapper\'s main()', undone && /gl_FragCoord\.xy/.test(foot));
  }
  check('an empty Common tab adds nothing', D.assemble({ source: TOY, common: '  \n ', dialect: 'shadertoy' }).map.common === 0);

  const s = D.assemble({ source: SANDBOX, dialect: 'sandbox' });
  const sl = s.frag.split('\n');
  check('sandbox: built as GLSL ES 3.00', sl[0] === '#version 300 es' && s.vert.startsWith('#version 300 es'));
  check('sandbox: the #extension line is blanked where it stood', sl[s.map.prelude + 3] === '' && !/#extension/.test(s.frag));
  check('sandbox: so line numbers hold', sl[s.map.prelude + 8] === SANDBOX.split('\n')[8] && D.locate(s.map.prelude + 9, s.map).line === 9);
  check('sandbox: main is renamed and called', /#define main qUserMain/.test(s.frag) && /qUserMain\(\);/.test(s.frag) && /#undef main/.test(s.frag));
  check('sandbox: gl_FragColor becomes the output', /#define gl_FragColor qOut/.test(s.frag));

  const log = `ERROR: 0:${a.map.prelude + 21}: 'undefinedThing' : undeclared identifier\nERROR: 0:${a.map.prelude + 22}: 'x' : no such field\nWARNING: 0:3: unused\n`;
  const errs = D.parseLog(log, a.map);
  check('a compiler log becomes errors at pasted lines', errs.length === 2 && errs[0].where === 'fragment' && errs[0].line === 21 && /undefinedThing/.test(errs[0].msg));
  check('…told in a line each', D.describeErrors(errs) === "line 21: 'undefinedThing' : undeclared identifier\nline 22: 'x' : no such field");
  check('…with the rest counted, not listed', /and 3 more/.test(D.describeErrors([...errs, ...errs, errs[0]], 2)));
  check('a log with no line in it is still told', D.parseLog('Link failed: something odd', a.map)[0].msg === 'Link failed: something odd');
  check('an empty log says it did not compile', D.describeErrors(D.parseLog('', a.map)) === 'did not compile');
  check('the credit is read off the opening comment', /Dunes/.test(D.creditFrom(TOY)) && /CC0/.test(D.creditFrom(TOY)));
  check('no opening comment, no credit', D.creditFrom('void main() {}') === '');
}

// ── knobs ──────────────────────────────────────────────────────────────────
section('knobs');
{
  const found = K.scanKnobs(TOY);
  const by = Object.fromEntries(found.map((k) => [k.name, k]));
  const ok = found.filter((k) => k.ok).map((k) => k.name);
  check('the tunable constants are found', ['NUM_STEPS', 'DUNE_HEIGHT', 'DUNE_SPEED', 'DUNE_ZERO', 'RINGS'].every((n) => ok.includes(n)), ok.join(','));
  check('a const float is a float, a const int an int', by.DUNE_HEIGHT.kind === 'float' && by.NUM_STEPS.kind === 'int' && by.NUM_STEPS.value === 24);
  check('a #define with a whole number is an int, with a point a float', by.RINGS.kind === 'int' && by.RINGS.form === 'define');
  check('the line it stands on is kept', TOY.split('\n')[by.DUNE_HEIGHT.line - 1].includes('DUNE_HEIGHT = 0.6'));
  check('pi and epsilon are not knobs', !by.PI.ok && !by.EPSILON.ok && /mathematics/.test(by.PI.why));
  check('a constant another global is built from is refused', !by.DUNE_CHOPPY.ok && /another global/.test(by.DUNE_CHOPPY.why));
  check('a constant used in an array size is refused', !by.TAPS.ok);
  check('a constant a #if depends on is refused', !by.QUALITY.ok && /#if/.test(by.QUALITY.why));
  check('a global the code assigns to is refused', !by.wobble.ok && /assigns/.test(by.wobble.why));
  check('use inside another #define is only text', by.DUNE_SPEED.ok);
  check('use inside a one-line function is not a global\'s initializer', by.DUNE_HEIGHT.ok);
  check('a local inside a function is not listed', !('SPEED2' in by));
  check('a constant in a comment is not listed', !('COMMENTED' in by));
  check('a #define that is an expression is not listed', !('EPSILON_NRM' in by) && !('DUNE_TIME' in by));
  check('declared twice: refused', !K.scanKnobs('#define A 1.0\n#define A 2.0\nvoid mainImage(out vec4 c, in vec2 p){c=vec4(A);}')[0].ok);

  const picks = [{ name: 'DUNE_HEIGHT', slot: 0 }, { name: 'NUM_STEPS', slot: 1 }, { name: 'DUNE_CHOPPY', slot: 2 }, { name: 'GONE', slot: 3 }, { name: 'RINGS', slot: 1 }];
  const ap = K.applyKnobs(TOY, picks);
  const out = ap.source.split('\n');
  check('rewriting keeps every line where it was', out.length === TOY.split('\n').length);
  check('a float reads its slot', out[by.DUNE_HEIGHT.line - 1] === '#define DUNE_HEIGHT (qK[0])');
  check('an int reads its slot as an int', out[by.NUM_STEPS.line - 1] === '#define NUM_STEPS (int(qK[1]))');
  check('a refused constant is left alone, with the reason', out[by.DUNE_CHOPPY.line - 1] === TOY.split('\n')[by.DUNE_CHOPPY.line - 1] && ap.dropped.some((d) => d.name === 'DUNE_CHOPPY' && /another global/.test(d.why)));
  check('one that is gone, and one without a free slot, are dropped', ap.dropped.some((d) => d.name === 'GONE') && ap.dropped.some((d) => d.name === 'RINGS' && /slot/.test(d.why)));
  check('only those handed over are named', ap.applied.join(',') === 'DUNE_HEIGHT,NUM_STEPS');
  check('no picks, no change', K.applyKnobs(TOY, []).source === TOY);

  for (const [v, kind] of [[0.6, 'float'], [-0.8, 'float'], [0, 'float'], [24, 'int'], [1, 'int'], [-6, 'int'], [0, 'int']]) {
    const r = K.defaultRange(v, kind);
    const rest = K.restOf({ value: v, kind, ...r });
    check(`the opening range of ${v} (${kind}) has it in the middle`, r.min < r.max && Math.abs(rest - 0.5) < (kind === 'int' ? 0.26 : 1e-9), `${r.min}…${r.max} rest ${rest}`);
  }
  const steps = { name: 'NUM_STEPS', kind: 'int', value: 24, min: 12, max: 36 };
  check('an int at the ends of its slot is the ends of its range', K.knobValue(steps, 0) === 12 && K.knobValue(steps, 1) === 36);
  check('an int is a whole number', Number.isInteger(K.knobValue(steps, 0.37)));
  check('an int driven far past its slot never leaves its range', K.knobValue(steps, 400) === 36 && K.knobValue(steps, -400) === 12);
  check('…nor one whose range was entered backwards', K.knobValue({ ...steps, min: 36, max: 12 }, 400) === 12 && K.knobValue({ ...steps, min: 36, max: 12 }, -3) === 36);
  const height = { name: 'DUNE_HEIGHT', kind: 'float', value: 0.6, min: 0, max: 1.2 };
  check('a float may be driven past its slider', Math.abs(K.knobValue(height, 1.5) - 1.8) < 1e-9);
  check('a value that is not a number falls back to the fragment\'s own', Math.abs(K.knobValue(height, NaN) - 0.6) < 1e-9 && K.knobValue(steps, Infinity) === 24);

  const isChannel = (id) => id === 'audio.bass' || id === 'pose.motion';
  const clean = K.cleanKnobs(TOY, [
    { name: 'DUNE_HEIGHT', slot: 0, min: 0, max: 2, routes: [{ source: 'audio.bass', amount: 0.5 }, { source: 'nope', amount: 1 }, { source: 'pose.motion', amount: 99 }, { source: 'audio.bass', amount: 1 }] },
    { name: 'NUM_STEPS', slot: 0, min: 8.4, max: 8.4 },
    { name: 'DUNE_CHOPPY', slot: 2 },
    { name: 'RINGS', slot: 99, routes: 'junk' },
    null, 'junk',
  ], isChannel);
  check('kept knobs are those the fragment can hand over', clean.map((k) => k.name).join(',') === 'DUNE_HEIGHT,NUM_STEPS,RINGS');
  check('…each in a slot of its own', new Set(clean.map((k) => k.slot)).size === 3 && clean.every((k) => k.slot >= 0 && k.slot < 8));
  check('…with routes that name a real channel, two at most, bounded', clean[0].routes.length === 2 && clean[0].routes[1].source === 'pose.motion' && clean[0].routes[1].amount === 4);
  check('…and a range that is one', clean[1].min < clean[1].max && Number.isInteger(clean[1].min));
  check('nine knobs asked for, eight given', K.cleanKnobs(Array.from({ length: 9 }, (_, i) => `const float A${i} = 1.0;`).join('\n') + '\nvoid mainImage(out vec4 c, in vec2 p){c=vec4(A0+A1+A2+A3+A4+A5+A6+A7+A8);}', Array.from({ length: 9 }, (_, i) => ({ name: `A${i}` }))).length === 8);
}

// ── the built-in ───────────────────────────────────────────────────────────
section('the built-in fragment');
{
  check('it is a Shadertoy-dialect fragment', D.detectDialect(BUILTIN.source).dialect === 'shadertoy');
  const found = Object.fromEntries(K.scanKnobs(BUILTIN.source).map((k) => [k.name, k]));
  check('its four knobs are constants it has, and can hand over', BUILTIN.knobs.every((k) => found[k.name]?.ok && found[k.name].kind === k.kind && found[k.name].value === k.value));
  check('…each at rest in the middle of its slot', BUILTIN.knobs.every((k) => Math.abs(K.restOf(k) - 0.5) < 1e-9));
  check('…in slots of their own', new Set(BUILTIN.knobs.map((k) => k.slot)).size === BUILTIN.knobs.length);
  check('it reads nothing of Shade\'s own (it would run on Shadertoy as it is)', !/\bq[A-Z]\w*/.test(D.stripComments(BUILTIN.source)));
  const ap = K.applyKnobs(BUILTIN.source, BUILTIN.knobs);
  check('all four are rewritten', ap.applied.length === 4 && ap.dropped.length === 0);
}

// ── governor ───────────────────────────────────────────────────────────────
section('governor');
{
  const VSYNC = 1000 / 60;
  // A display at 60 Hz and a GPU that takes `full` ms for the picture at full
  // size, less in proportion to the pixels. `every`: the app draws one frame
  // in that many (a frame cap). `busy`: ms the page loses each frame elsewhere.
  function run(g, { full, seconds, every = 1, busy = 0, from = 0 }) {
    let t = from, tick = 0, drewLast = false, moves = 0;
    const end = from + seconds * 1000;
    while (t < end) {
      // the interval that follows a drawn frame is as long as the draw took
      const cost = drewLast ? full * g.scale * g.scale : 0;
      const dt = Math.max(1, Math.ceil((Math.max(cost, busy) - 0.5) / VSYNC)) * VSYNC;
      t += dt;
      const drew = (tick++ % every) === 0;
      if (g.frame(dt, drewLast)) moves++;
      drewLast = drew;
    }
    return { t, moves };
  }

  let g = G.makeGovernor();
  check('a fragment nobody has measured starts small', g.level === G.START_LEVEL && g.scale === G.LEVELS[G.START_LEVEL]);
  run(g, { full: 6, seconds: 40 });
  check('a light fragment is raised to full size', g.level === 0 && g.scale === 1, `level ${g.level}`);

  g = G.makeGovernor();
  run(g, { full: 160, seconds: 40 });
  check('a heavy one is taken down until it holds 30 fps', g.level > G.START_LEVEL && 160 * g.scale * g.scale <= 36, `level ${g.level}, ${(160 * g.scale * g.scale).toFixed(1)} ms`);
  const settled = g.level;
  const after = run(g, { full: 160, seconds: 60 });
  check('…and then left alone (no hunting)', after.moves <= 2 && Math.abs(g.level - settled) <= 1, `${after.moves} moves, level ${g.level}`);

  g = G.makeGovernor({ level: 0 });
  run(g, { full: 6, seconds: 30, every: 4 });
  check('a 15 fps cap over a light fragment takes nothing away', g.level === 0, `level ${g.level}`);

  g = G.makeGovernor({ level: 0 });
  run(g, { full: 6, seconds: 30, every: 60 });
  check('nor does a 1 fps cap', g.level === 0, `level ${g.level}`);

  g = G.makeGovernor({ level: 0 });
  run(g, { full: 120, seconds: 40, every: 4 });
  check('under a cap, a heavy fragment is still found out', g.level >= 3, `level ${g.level}`);

  g = G.makeGovernor({ level: 2 });
  run(g, { full: 6, seconds: 60, busy: 50 });
  check('a page busy elsewhere does not walk the picture down', g.level <= 3, `level ${g.level}`);

  g = G.makeGovernor({ level: 0 });
  g.pin('light');
  run(g, { full: 300, seconds: 20 });
  check('a level the performer chose is held', g.pinned && g.scale === 0.5 && g.level === 0);
  check('…each setting is a fraction', ['full', 'balanced', 'light', 'tiny'].map((d) => { g.pin(d); return g.scale; }).join(',') === '1,0.72,0.5,0.25');
  g.pin('auto');
  check('…and auto gives it back to the governor', !g.pinned && g.scale === 1);

  g = G.makeGovernor({ level: 0 });
  for (let i = 0; i < 8; i++) g.frame(600, true);
  check('frames that take over half a second each: straight to the smallest', g.level === G.LEVELS.length - 1);

  g = G.makeGovernor({ level: 0 });
  for (let i = 0; i < 400; i++) { g.frame(16.7, true); if (i === 200) g.frame(900, true); }
  check('one stall among good frames changes nothing', g.level === 0);

  g = G.makeGovernor({ level: 2 });
  for (let i = 0; i < 600; i++) g.frame(120, true, true);
  check('nothing is learnt while the page is hidden', g.level === 2);

  g = G.makeGovernor({ level: 5 });
  g.reset(1);
  check('a fragment starts at the level it is known to hold', g.level === 1);
  g.reset();
  check('…or at the cautious one', g.level === G.START_LEVEL);
  g.reset(99); const hi = g.level; g.reset(-5);
  check('a level out of range is brought in', hi === G.LEVELS.length - 1 && g.level === 0);
  check('no frame, no verdict', g.frame(0, true) === false && g.frame(NaN, true) === false);
}

// ── marks ──────────────────────────────────────────────────────────────────
section('blame marks');
{
  const fake = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, m }; };
  let st = fake(), M = S.makeMarks(st);
  check('a clean start has nothing stale', M.takeStale() === '');
  M.beginLoad('sea');
  M.endLoad('sea');
  check('loaded and settled: nothing stale, not suspect', M.takeStale() === '' && !M.isSuspect('sea'));

  M.beginLoad('hang');
  M = S.makeMarks(st);                       // the page died and came back
  check('still loading when the page died: named at the next start', M.takeStale() === 'hang');
  check('…and suspect from then on', M.isSuspect('hang') && /died/.test(M.whySuspect('hang')));
  check('…told once', M.takeStale() === '');
  M.clearSuspect('hang');
  check('"try again" clears it', !M.isSuspect('hang'));

  st = fake(); M = S.makeMarks(st);
  M.beginLoad('fresh');
  check('a lost context on a fragment\'s first run: suspect at once', M.contextLost('fresh', 1000) === true && M.isSuspect('fresh'));
  check('…and it is no longer "loading" (one mark, not two)', M.takeStale() === '');

  st = fake(); M = S.makeMarks(st);
  check('a lost context under an unproven fragment: suspect', M.contextLost('new', 1000) === true);
  M.prove('good');
  check('a proven fragment is forgiven one lost context', M.contextLost('good', 1000) === false && !M.isSuspect('good'));
  check('…but not two within a minute', M.contextLost('good', 1000 + S.LOSS_WINDOW_MS - 1) === true && M.isSuspect('good'));
  M.clearSuspect('good');
  check('two a long while apart are two accidents', M.contextLost('good', 5_000_000) === false && M.contextLost('good', 5_000_000 + S.LOSS_WINDOW_MS + 1) === false && !M.isSuspect('good'));
  M.prove('other');
  M.contextLost('other', 6_000_000);
  check('another fragment\'s loss is not counted against this one', M.contextLost('good', 6_000_001 + S.LOSS_WINDOW_MS * 3) === false);
  check('the built-in (no name) is never marked', M.contextLost('', 1) === false && !M.isSuspect(''));
  M.markSuspect('gone', 'x'); M.prove('gone'); M.beginLoad('gone');
  M.forget('gone');
  check('a deleted fragment takes its marks with it', !M.isSuspect('gone') && !M.isProven('gone') && M.takeStale() === '');

  const broken = S.makeMarks({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  let threw = false;
  try { broken.beginLoad('a'); broken.endLoad('a'); broken.takeStale(); broken.markSuspect('a', 'b'); broken.contextLost('a', 1); broken.prove('a'); broken.forget('a'); broken.isSuspect('a'); } catch { threw = true; }
  check('storage that refuses everything never throws', !threw);
  st = fake(); st.m.set('voidstar.qualia.shade.suspect', '{not json'); M = S.makeMarks(st);
  check('a mangled mark reads as none', !M.isSuspect('a') && (M.markSuspect('a', 'b'), M.isSuspect('a')));
}

// ── records ────────────────────────────────────────────────────────────────
section('fragment records');
{
  const isChannel = (id) => id.startsWith('audio.');
  const rec = S.cleanRecord({ name: '  sea \n side ', source: TOY.replace(/\n/g, '\r\n'), channels: ['audio', 'bogus', 'camera'], knobs: [{ name: 'DUNE_HEIGHT', slot: 0, routes: [{ source: 'audio.bass', amount: 0.3 }, { source: 'pose.x', amount: 1 }] }], k: [0.2, 'x', 0.9], level: 3, credit: 42, evil: '<script>' }, isChannel);
  check('a record is brought to shape', rec && rec.name === 'sea side' && rec.dialect === 'shadertoy' && !rec.source.includes('\r') && !('evil' in rec) && rec.credit === '');
  check('…its channels are ones that exist', rec.channels.join(',') === 'audio,noise,camera,noise');
  check('…its knobs and routes are ones that mean something', rec.knobs.length === 1 && rec.knobs[0].routes.length === 1);
  check('…its knob positions are numbers or nothing', rec.k[0] === 0.2 && rec.k[1] === null && rec.k[2] === 0.9 && rec.level === 3);
  check('junk is no record', [null, 'x', 42, {}, { name: 'a' }, { name: '', source: TOY }, { name: 'a', source: 'float x;' }, { name: 'a', source: 'x'.repeat(D.MAX_SOURCE + 1) }].every((r) => S.cleanRecord(r) === null));
  check('a name is one short line', S.cleanName('  a\tb\n\u0007c  ' + 'z'.repeat(200)).length === 64 && S.cleanName('a\tb\nc') === 'a b c');
  check('a record survives being written and read back', JSON.stringify(S.cleanRecord(JSON.parse(JSON.stringify(rec)), isChannel)) === JSON.stringify({ ...rec, updatedAt: S.cleanRecord(JSON.parse(JSON.stringify(rec)), isChannel).updatedAt }));
}

section('fragment names (qualia.shade / qshade)');
{
  const names = ['8k Intro - Sk8', 'Supernova', 'seascape', 'sea side', 'dunes'];
  const m = (q) => S.matchName(names, q);
  check('exact name', m('seascape') === 'seascape' && m('8k Intro - Sk8') === '8k Intro - Sk8');
  check('any case', m('supernova') === 'Supernova' && m('SUPERNOVA') === 'Supernova');
  check('underscores for spaces (a mini-notation token)', m('8k_intro_sk8') === '8k Intro - Sk8' && m('sea_side') === 'sea side');
  check('a unique start', m('super') === 'Supernova' && m('dun') === 'dunes');
  check('a unique part', m('sk8') === '8k Intro - Sk8');
  check('ambiguous: nothing', m('sea') === null);
  check('unknown: nothing', m('lattice2') === null && m('!!') === null);
  check('the built-in by word', m('builtin') === '' && m('') === '' && m('default') === '');
  check('a fragment actually called "default" wins over the word', S.matchName(['default'], 'default') === 'default');
  check('names before the library is read: none', Array.isArray(S.knownNames()));
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall shade checks passed');
process.exit(failed ? 1 : 0);
