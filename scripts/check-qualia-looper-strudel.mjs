// Declaration logic behind the Strudel `track()` function + its widgets'
// captions (the pure half of src/lib/qualia/looper-strudel.js):
//   node scripts/check-qualia-looper-strudel.mjs

import {
  unpattern, normalizeDecl, planActions, stateLabel, countInNumber, risingCrossing,
} from '../src/lib/qualia/looper-strudel.js';

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(title) { console.log(`\n${title}`); }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Stand-in for a mini-notated "a": anything with queryArc.
const pat = (value) => ({ queryArc: () => [{ value }] });

section('unpattern');
check('plain values pass through', unpattern('a') === 'a' && unpattern(4) === 4 && unpattern(undefined) === undefined);
check('a Pattern yields its first value', unpattern(pat('verse')) === 'verse');
check('a throwing Pattern yields undefined', unpattern({ queryArc: () => { throw new Error('x'); } }) === undefined);

section('normalizeDecl');
const d = normalizeDecl('a', 4);
check("track('a', 4)", eq(d, { name: 'a', cycles: 4, snap: 4, lead: 1, take: 0, sig: '4:0' }), JSON.stringify(d));
check('snap defaults to cycles; overridable', normalizeDecl('a', 8, { snap: 1 }).snap === 1 && normalizeDecl('a', 8).snap === 8);
check('lead: default 1, clamped 0..16', normalizeDecl('a', 4, { lead: 0 }).lead === 0 && normalizeDecl('a', 4, { lead: 99 }).lead === 16 && normalizeDecl('a', 4, { lead: -2 }).lead === 0);
check('take changes the sig', normalizeDecl('a', 4, { take: 2 }).sig === '4:2' && normalizeDecl('a', 4).sig !== normalizeDecl('a', 4, { take: 2 }).sig);
check('cycles changes the sig', normalizeDecl('a', 4).sig !== normalizeDecl('a', 8).sig);
check('snap / lead do NOT change the sig (no surprise re-take)', normalizeDecl('a', 4, { snap: 1, lead: 3 }).sig === normalizeDecl('a', 4).sig);
check('bare reference: cycles + sig null', eq(normalizeDecl('a'), { name: 'a', cycles: null, snap: null, lead: 1, take: 0, sig: null }));
check('mini-notated name and count', eq(normalizeDecl(pat('pad_2'), pat(8)), normalizeDecl('pad_2', 8)));
check('cycles rounded + clamped to 1..64', normalizeDecl('a', 3.6).cycles === 4 && normalizeDecl('a', 500).cycles === 64);
check('names are trimmed', normalizeDecl(' verse ', 2).name === 'verse');
for (const bad of [undefined, null, '', '1', '2nd', 'has space', 7, {}, 'x'.repeat(40), 'a.b']) {
  check(`rejects name ${JSON.stringify(bad)}`, !!normalizeDecl(bad, 4).error);
}
for (const bad of [0, -1, 0.4, 'four', NaN]) {
  check(`rejects cycles ${String(bad)}`, !!normalizeDecl('a', bad).error);
}

section('planActions');
const decl = (name, cycles, opts) => normalizeDecl(name, cycles, opts);
const info = (o = {}) => ({ hasTake: true, playing: true, sig: '4:0', capturing: null, capturingSig: null, ...o });
const plan = (decls, prev, infos, queued = {}) => planActions({
  decls: new Map(decls.map((x) => [x.name, x])),
  prev: new Set(prev),
  infoOf: (n) => (n in infos ? infos[n] : null),
  queuedSigOf: (n) => queued[n],
}).map((a) => `${a.type}:${a.name}`);

check('new declaration, no track → capture', eq(plan([decl('a', 4)], [], {}), ['capture:a']));
check('declared again, looping → nothing', eq(plan([decl('a', 4)], ['a'], { a: info() }), []));
check('declared again, stopped → play (never re-record)', eq(plan([decl('a', 4)], ['a'], { a: info({ playing: false }) }), ['play:a']));
check('line removed → release', eq(plan([], ['a'], { a: info() }), ['release:a']));
check('line removed, track already gone → still release (drops a queued capture)', eq(plan([], ['a'], {}), ['release:a']));
check('never releases what it did not declare', eq(plan([decl('b', 2)], [], { a: info(), b: info({ sig: '2:0' }) }), []));
check('take bumped → capture', eq(plan([decl('a', 4, { take: 2 })], ['a'], { a: info() }), ['capture:a']));
check('length changed → capture', eq(plan([decl('a', 8)], ['a'], { a: info() }), ['capture:a']));
check('track exists but blank → capture', eq(plan([decl('a', 4)], ['a'], { a: info({ hasTake: false, playing: false, sig: null }) }), ['capture:a']));
check('being captured for this declaration → nothing', eq(plan([decl('a', 4)], ['a'], { a: info({ hasTake: false, playing: false, sig: null, capturing: 'armed', capturingSig: '4:0' }) }), []));
check('being captured for an OLDER declaration → capture again', eq(plan([decl('a', 8)], ['a'], { a: info({ capturing: 'recording', capturingSig: '4:0' }) }), ['capture:a']));
check('already queued for this declaration → nothing', eq(plan([decl('a', 4)], ['a'], {}, { a: '4:0' }), []));
check('queued for an older declaration → capture (replaces it)', eq(plan([decl('a', 8)], ['a'], {}, { a: '4:0' }), ['capture:a']));
check("bare track('a'), take stopped → play", eq(plan([decl('a')], [], { a: info({ playing: false }) }), ['play:a']));
check("bare track('a'), no take → nothing (never records)", eq(plan([decl('a')], [], {}), []) && eq(plan([decl('a')], [], { a: info({ hasTake: false, playing: false }) }), []));
check("bare track('a') while it is being captured → nothing", eq(plan([decl('a')], ['a'], { a: info({ hasTake: false, playing: false, capturing: 'armed', capturingSig: '4:0' }) }), []));
check('mixed: release one, keep one, capture one', eq(
  plan([decl('b', 4), decl('c', 2)], ['a', 'b'], { a: info(), b: info() }),
  ['release:a', 'capture:c']));

section('captions');
check('no such track (by name / by row)', stateLabel(null, 'a') === 'a · no take' && stateLabel({ state: 'none' }, 3) === 'track 3 · none');
check('count-in', stateLabel({ state: 'count', name: 'a', toInCycles: 1.46 }, 'a') === 'a · in 1.5 cyc');
check('recording, fixed length', stateLabel({ state: 'rec', name: 'a', head: 2.31, target: 4 }, 'a') === 'a · ● 2.3 / 4');
check('recording, open-ended (a manual take)', stateLabel({ state: 'rec', index: 2, head: 0.5, target: 0 }, 2) === 'track 2 · ● 0.5');
check('playing = just the name', stateLabel({ state: 'playing', name: 'a' }, 'a') === 'a');
check('playing but muted', stateLabel({ state: 'playing', name: 'a', muted: true }, 'a') === 'a · muted');
check('stopped / empty / waiting', stateLabel({ state: 'stopped', index: 1 }, 1) === 'track 1 · stopped'
  && stateLabel({ state: 'empty', name: 'a' }, 'a') === 'a · no take'
  && stateLabel({ state: 'wait', name: 'a' }, 'a') === 'a · waiting for strudel');
check('big count-in number: whole cycles left', countInNumber({ state: 'count', toInCycles: 2.4 }) === '3'
  && countInNumber({ state: 'count', toInCycles: 1 }) === '1' && countInNumber({ state: 'count', toInCycles: 0.2 }) === '1');
check('no big number outside a count-in', countInNumber({ state: 'rec', toInCycles: 0 }) === '' && countInNumber(null) === '' && countInNumber({ state: 'count', toInCycles: 0 }) === '');

section('scope alignment');
const wave = Uint8Array.from({ length: 64 }, (_, i) => 128 + Math.round(100 * Math.sin((i - 5) / 64 * Math.PI * 4)));
const x = risingCrossing(wave, 32);
check('finds the first rising zero crossing', x > 0 && wave[x - 1] < 128 && wave[x] >= 128, String(x));
check('flat buffer → 0', risingCrossing(new Uint8Array(64).fill(128), 32) === 0);
check('respects the search limit', risingCrossing(wave, 2) === 0);

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
