// How a quale's settings are kept, and that an older save never beats a newer:
//   node scripts/check-qualia-fx-params.mjs
//
// A knob or a pattern saves late (presets.js saveFxParamsDebounced: at most one
// write every 250 ms), everything else at once. A look recalled, a preset or a
// wipe right after a knob move must not be undone when the late one lands.

import { readFileSync } from 'node:fs';

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) console.log(`  ok   ${name}`);
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(t) { console.log(`\n${t}`); }

const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
const kept = new Map();
let writes = 0;
define('localStorage', {
  getItem: (k) => kept.get(k) ?? null,
  setItem: (k, v) => { writes++; kept.set(k, String(v)); },
  removeItem: (k) => { kept.delete(k); },
});
let due = null;
define('setTimeout', (fn) => { due = fn; return 1; });
define('clearTimeout', () => { due = null; });
const wait = () => { const fn = due; due = null; fn?.(); };   // the late save's moment has come

const { loadFxParams, saveFxParams, saveFxParamsDebounced, flushFxParams, loadFxModWeights, saveFxModWeights } = await import('../src/lib/qualia/presets.js');
const qualem = await import('../src/lib/qualia/qualem.js');
const is = (fx, want) => JSON.stringify(loadFxParams(fx)) === JSON.stringify(want);
const now = (fx) => JSON.stringify(loadFxParams(fx));

section('late saves');
for (let i = 1; i <= 50; i++) saveFxParamsDebounced('fire', { heat: i });
check('fifty changes in a row are not fifty writes', writes === 0, String(writes));
wait();
check('then once, with the last value', writes === 1 && is('fire', { heat: 50 }), `${writes} writes, ${now('fire')}`);
saveFxParamsDebounced('fire', { heat: 51 });
flushFxParams();
check('flush writes what is waiting', is('fire', { heat: 51 }), now('fire'));

section('a save made at once is the newer one');
saveFxParamsDebounced('fire', { heat: 1, smoke: 1 });
saveFxParams('fire', { heat: 9 });
wait();
check('it stays when the late one is due', is('fire', { heat: 9 }), now('fire'));
saveFxParamsDebounced('fire', { heat: 1, smoke: 1 });
saveFxParams('fire', { heat: 9 });
flushFxParams();
check('and through a flush (a change of quale starts with one)', is('fire', { heat: 9 }), now('fire'));
saveFxParamsDebounced('fire', { heat: 10 });
wait();
check('a knob moved after it is saved again', is('fire', { heat: 10 }), now('fire'));

section('another quale keeps its own');
saveFxParamsDebounced('fire', { heat: 12 });
saveFxParams('water', { flow: 3 });
flushFxParams();
check('a knob move waiting there is not lost', is('fire', { heat: 12 }) && is('water', { flow: 3 }), `${now('fire')} ${now('water')}`);

// ── Looks: the page's own functions, taken from page-init.js and run here ────
const page = readFileSync(new URL('../src/lib/qualia/page-init.js', import.meta.url), 'utf8');
const source = (name) => {
  const at = page.search(new RegExp(`(async )?function ${name}\\(`));
  if (at < 0) throw new Error(`page-init.js has no ${name}() any more`);
  return page.slice(at, page.indexOf('\n  }\n', at) + 4);
};
// A stage with two quales. As in core.js: a quale starts from what is stored
// when it is built, and a knob (or a pattern, or a phone) saves all of them late.
const quales = [
  { id: 'fire', params: [{ id: 'heat', type: 'range', default: 5 }, { id: 'smoke', type: 'range', default: 1 }] },
  { id: 'water', params: [{ id: 'flow', type: 'range', default: 3 }] },
];
let on = '', live = {}, strengths = {};
const core = {
  activeId: () => on,
  getBaseParams: () => live,
  async setActive(id) {
    flushFxParams();
    on = id;
    live = { ...Object.fromEntries(quales.find((m) => m.id === id).params.map((p) => [p.id, p.default])), ...loadFxParams(id) };
    strengths = loadFxModWeights(id) || {};
  },
};
const turn = (id, v) => { live = { ...live, [id]: v }; saveFxParamsDebounced(on, live); };
const react = (weights) => { strengths = weights; saveFxModWeights(on, weights); };
// The browser is asked for the look's devices, and answers when this script says so.
const asked = [];
const moment = () => new Promise((r) => setImmediate(r));
const answer = async () => { while (asked.length) { asked.shift()(); await moment(); } };
// Whatever else of the page they touch is a dummy that puts up with everything.
const dummy = new Proxy(() => {}, { get: (_t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : dummy), set: () => true, apply: () => dummy });
const partly = (what) => new Proxy(what, { get: (t, k) => (k in t ? t[k] : dummy) });
const known = {
  core: partly(core), flushFxParams, loadFxParams, saveFxParams, loadFxModWeights, saveFxModWeights,
  qualem: { ...qualem, pickBestDevice: (d) => new Promise((done) => { asked.push(() => done(d.deviceId)); }) },
  mesh: { get: (id) => quales.find((m) => m.id === id) || null, list: () => quales, ids: () => quales.map((m) => m.id) },
  canonQualeId: (id) => id,
  getStoredDeviceId: (kind) => kind,
};
const scope = new Proxy(known, { has: (_t, k) => typeof k === 'string' && (k in known || !(k in globalThis)), get: (t, k) => (typeof k === 'symbol' ? undefined : k in t ? t[k] : dummy), set: () => true });
const names = ['captureQualem', 'applyQualem', 'applyDefaultQualem'];
const { captureQualem, applyQualem, applyDefaultQualem } = new Function('scope', `with (scope) { let recallTurn = 0; ${names.map(source).join('\n')} return { ${names} }; }`)(scope);
const save = () => JSON.parse(JSON.stringify(captureQualem({ name: 'look' }), (_k, v) => (v === dummy ? undefined : v)));
const recall = async (look) => { const done = applyQualem(look); await answer(); await done; };
const shows = (want) => JSON.stringify(live) === JSON.stringify(want) && (wait(), flushFxParams(), JSON.stringify({ ...live, ...loadFxParams(on) }) === JSON.stringify(want));
const seen = () => `${on} ${JSON.stringify(live)}, stored ${JSON.stringify(loadFxParams(on))}`;

section('a look brings back what was saved');
kept.clear();
await core.setActive('fire');
const plain = save();
turn('heat', 8); wait(); react({ 'heat.0': 0.5 });
const hot = save();
check('it holds the settings, and the devices', hot.fx?.fire?.params?.heat === 8 && hot.fx.fire.modweights['heat.0'] === 0.5 && hot.devices?.mic?.deviceId === 'mic' && !plain.fx.fire, JSON.stringify(hot.fx));
turn('heat', 2);
await recall(hot);
check('right after a knob was moved', shows({ heat: 8, smoke: 1 }), seen());
turn('heat', 2);
{
  let playing = true;
  const pattern = (async () => { for (let i = 0; playing; i++) { turn('smoke', (i % 10) / 10); await moment(); } })();
  await recall(hot);
  playing = false; await pattern; wait();
  check('while a pattern goes on moving another one', live.heat === 8 && loadFxParams('fire').heat === 8, seen());
}
turn('heat', 2); react({ 'heat.0': 2 });
await recall(plain);
check('what stood at its default goes back there', shows({ heat: 5, smoke: 1 }) && !Object.keys(strengths).length, `${seen()}, ${JSON.stringify(strengths)}`);
await recall(hot);
check('reaction strengths too', strengths['heat.0'] === 0.5, JSON.stringify(strengths));
turn('heat', 5);
const back = save();                               // (the move back to the default is still waiting to be stored)
turn('heat', 9);
await recall(back);
check('saved right after a knob was moved: with that move', shows({ heat: 5, smoke: 1 }), seen());
await core.setActive('water'); turn('flow', 7);
await recall(hot);
check('from another quale, which keeps its own', shows({ heat: 8, smoke: 1 }) && is('water', { flow: 7 }), `${seen()}, water ${now('water')}`);

section('the look asked for last wins');
for (const [what, last] of [['tapped while another one waits for its devices', () => applyQualem({ ...back, devices: null })], ['"new"', () => applyDefaultQualem()]]) {
  await recall(hot);
  const first = applyQualem(hot), second = last();
  await answer(); await Promise.all([first, second]);
  check(what, shows({ heat: 5, smoke: 1 }), seen());
}
{
  const first = applyQualem(hot);
  await applyQualem({ format: hot.format, overlay: {} });      // the overlay's own file, no whole look
  await answer(); await first;
  check('a file for one panel does not take its place', shows({ heat: 8, smoke: 1 }), seen());
}

section('"new"');
for (const [quale, knob, v] of [['fire', 'heat', 2], ['water', 'flow', 9]]) {
  await core.setActive(quale); react({ [`${knob}.0`]: 0.7 }); turn(knob, v);
  await applyDefaultQualem();
  check(`right after a knob of ${quale} was moved: everything at its default`, shows({ heat: 5, smoke: 1 }) && !Object.keys(strengths).length && !loadFxParams('water') && !loadFxModWeights('water'), `${seen()}, water ${now('water')}`);
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
