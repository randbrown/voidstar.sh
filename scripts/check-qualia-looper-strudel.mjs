// Declaration logic behind the Strudel `track()` function + its widgets'
// captions (the pure half of src/lib/qualia/looper-strudel.js):
//   node scripts/check-qualia-looper-strudel.mjs

import {
  unpattern, normalizeDecl, rowRef, isTrackName, mergeDecl, planActions, stateLabel, countInNumber, risingCrossing,
  soundName, tapeOffset, followPeak, scopeZoom, scopeBand,
  matchCrossing, scopeRect, normalizePlace, SCOPE_PLACES,
} from '../src/lib/qualia/looper-strudel.js';
import { normalizeZoom } from '../src/lib/qualia/looper-render.js';
import { buildRigColors, rigColors, FALLBACK_RIG_COLORS } from '../src/lib/qualia/rig-colors.js';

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

section('rowRef / isTrackName');
check('row numbers: 2, "2", a mini-notated "2"', rowRef(2) === '2' && rowRef('2') === '2' && rowRef(' 12 ') === '12' && rowRef(pat(3)) === '3');
check('not rows: 0, negatives, fractions, words, empty', rowRef(0) === null && rowRef(-1) === null && rowRef(1.5) === null
  && rowRef('a') === null && rowRef('2a') === null && rowRef('') === null && rowRef(undefined) === null && rowRef('0') === null);
check('leading zeros normalise', rowRef('02') === '2');
check('names are words not starting with a digit', isTrackName('riff') && isTrackName('pad_2') && !isTrackName('2') && !isTrackName('') && !isTrackName(2));
check("track('2') error points at tape(2) / looper.name", /tape\(2\)/.test(normalizeDecl('2', 4).error || '') && /looper\.name\(2/.test(normalizeDecl(2).error || ''));

section('normalizeDecl');
const d = normalizeDecl('a', 4);
check("track('a', 4)", eq(d, { name: 'a', cycles: 4, snap: 4, lead: 1, take: 0, sig: '4:0', gain: 1, mute: false }), JSON.stringify(d));
check('snap defaults to cycles; overridable', normalizeDecl('a', 8, { snap: 1 }).snap === 1 && normalizeDecl('a', 8).snap === 8);
check('lead: default 1, clamped 0..16', normalizeDecl('a', 4, { lead: 0 }).lead === 0 && normalizeDecl('a', 4, { lead: 99 }).lead === 16 && normalizeDecl('a', 4, { lead: -2 }).lead === 0);
check('take changes the sig', normalizeDecl('a', 4, { take: 2 }).sig === '4:2' && normalizeDecl('a', 4).sig !== normalizeDecl('a', 4, { take: 2 }).sig);
check('cycles changes the sig', normalizeDecl('a', 4).sig !== normalizeDecl('a', 8).sig);
check('snap / lead do NOT change the sig (no surprise re-take)', normalizeDecl('a', 4, { snap: 1, lead: 3 }).sig === normalizeDecl('a', 4).sig);
check('bare reference: cycles + sig null', eq(normalizeDecl('a'), { name: 'a', cycles: null, snap: null, lead: 1, take: 0, sig: null, gain: 1, mute: false }));
check('gain: default 1, clamped 0..2', normalizeDecl('a', 4, { gain: .5 }).gain === 0.5 && normalizeDecl('a', 4, { gain: 9 }).gain === 2 && normalizeDecl('a', 4, { gain: -1 }).gain === 0);
check('mute: true / 1 / "on"; anything else is off', normalizeDecl('a', 4, { mute: true }).mute && normalizeDecl('a', 4, { mute: 1 }).mute && normalizeDecl('a', 4, { mute: 'on' }).mute
  && !normalizeDecl('a', 4, { mute: 0 }).mute && !normalizeDecl('a', 4, { mute: 'off' }).mute && !normalizeDecl('a', 4, {}).mute);
check('gain / mute do NOT change the sig (no re-take)', normalizeDecl('a', 4, { gain: .3, mute: true }).sig === normalizeDecl('a', 4).sig);
check('mini-notated name and count', eq(normalizeDecl(pat('pad_2'), pat(8)), normalizeDecl('pad_2', 8)));
check('cycles rounded + clamped to 1..64', normalizeDecl('a', 3.6).cycles === 4 && normalizeDecl('a', 500).cycles === 64);
check('names are trimmed', normalizeDecl(' verse ', 2).name === 'verse');
for (const bad of [undefined, null, '', '1', '2nd', 'has space', 7, {}, 'x'.repeat(40), 'a.b']) {
  check(`rejects name ${JSON.stringify(bad)}`, !!normalizeDecl(bad, 4).error);
}
for (const bad of [0, -1, 0.4, 'four', NaN]) {
  check(`rejects cycles ${String(bad)}`, !!normalizeDecl('a', bad).error);
}

section('mergeDecl — track() and tape() calls for one name');
const rigOnly = mergeDecl(undefined, normalizeDecl('a', 4, { gain: .5 }), 'rig');
check("track('a', 4) → rig", rigOnly.rig === true && rigOnly.tape === false && rigOnly.sig === '4:0' && rigOnly.gain === 0.5);
const tapeOnly = mergeDecl(undefined, normalizeDecl('a', 4), 'tape');
check("tape('a', 4) → tape only", tapeOnly.tape === true && tapeOnly.rig === false && tapeOnly.sig === '4:0');
const both = mergeDecl(mergeDecl(undefined, normalizeDecl('a', 4, { mute: true }), 'rig'), normalizeDecl('a'), 'tape');
check("track('a', 4) + tape('a') → both, length from the one that gave it", both.rig && both.tape && both.cycles === 4 && both.sig === '4:0' && both.mute === true, JSON.stringify(both));
const both2 = mergeDecl(mergeDecl(undefined, normalizeDecl('a'), 'tape'), normalizeDecl('a', 8, { take: 1 }), 'rig');
check('order does not matter', both2.rig && both2.tape && both2.cycles === 8 && both2.sig === '8:1');
check('two lengths: the later call wins', mergeDecl(mergeDecl(undefined, normalizeDecl('a', 4), 'rig'), normalizeDecl('a', 8), 'tape').sig === '8:0');
check("tape() never carries the rig mix", mergeDecl(undefined, normalizeDecl('a', 4, { gain: .2, mute: true }), 'tape').gain === 1
  && mergeDecl(undefined, normalizeDecl('a', 4, { gain: .2, mute: true }), 'tape').mute === false);
check('bare tape() reference', eq(mergeDecl(undefined, normalizeDecl('a'), 'tape'),
  { name: 'a', cycles: null, snap: null, lead: 1, take: 0, sig: null, gain: 1, mute: false, rig: false, tape: true }));

section('planActions');
const rig = (name, cycles, opts) => mergeDecl(undefined, normalizeDecl(name, cycles, opts), 'rig');
const tape = (name, cycles, opts) => mergeDecl(undefined, normalizeDecl(name, cycles, opts), 'tape');
const info = (o = {}) => ({ hasTake: true, playing: true, sig: '4:0', capturing: null, capturingSig: null, ...o });
const plan = (decls, prev, infos, queued = {}) => planActions({
  decls: new Map(decls.map((x) => [x.name, x])),
  prev: new Map(prev.map((x) => (typeof x === 'string' ? [x, rig(x, 4)] : [x.name, x]))),
  infoOf: (n) => (n in infos ? infos[n] : null),
  queuedSigOf: (n) => queued[n],
}).map((a) => `${a.type}:${a.name}`);

check('new declaration, no track → capture', eq(plan([rig('a', 4)], [], {}), ['capture:a']));
check('declared again, looping → nothing', eq(plan([rig('a', 4)], ['a'], { a: info() }), []));
check('declared again, stopped → play (never re-record)', eq(plan([rig('a', 4)], ['a'], { a: info({ playing: false }) }), ['play:a']));
check('line removed → release', eq(plan([], ['a'], { a: info() }), ['release:a']));
check('line removed, track already gone → still release (drops a queued capture)', eq(plan([], ['a'], {}), ['release:a']));
check('never releases what it did not declare', eq(plan([rig('b', 2)], [], { a: info(), b: info({ sig: '2:0' }) }), []));
check('take bumped → capture', eq(plan([rig('a', 4, { take: 2 })], ['a'], { a: info() }), ['capture:a']));
check('length changed → capture', eq(plan([rig('a', 8)], ['a'], { a: info() }), ['capture:a']));
check('gain / mute changed → nothing (applied without a re-take)', eq(plan([rig('a', 4, { gain: .2, mute: true })], ['a'], { a: info() }), []));
check('track exists but blank → capture', eq(plan([rig('a', 4)], ['a'], { a: info({ hasTake: false, playing: false, sig: null }) }), ['capture:a']));
check('being captured for this declaration → nothing', eq(plan([rig('a', 4)], ['a'], { a: info({ hasTake: false, playing: false, sig: null, capturing: 'armed', capturingSig: '4:0' }) }), []));
check('being captured for an OLDER declaration → capture again', eq(plan([rig('a', 8)], ['a'], { a: info({ capturing: 'recording', capturingSig: '4:0' }) }), ['capture:a']));
check('already queued for this declaration → nothing', eq(plan([rig('a', 4)], ['a'], {}, { a: '4:0' }), []));
check('queued for an older declaration → capture (replaces it)', eq(plan([rig('a', 8)], ['a'], {}, { a: '4:0' }), ['capture:a']));
check("bare track('a'), take stopped → play", eq(plan([rig('a')], [], { a: info({ playing: false }) }), ['play:a']));
check("bare track('a'), no take → nothing (never records)", eq(plan([rig('a')], [], {}), []) && eq(plan([rig('a')], [], { a: info({ hasTake: false, playing: false }) }), []));
check("bare track('a') while it is being captured → nothing", eq(plan([rig('a')], ['a'], { a: info({ hasTake: false, playing: false, capturing: 'armed', capturingSig: '4:0' }) }), []));
check('mixed: release one, keep one, capture one', eq(
  plan([rig('b', 4), rig('c', 2)], ['a', 'b'], { a: info(), b: info() }),
  ['release:a', 'capture:c']));

// Which engine plays the take.
check("tape('a', 4), no take → capture (same as track)", eq(plan([tape('a', 4)], [], {}), ['capture:a']));
check('tape only, rig voice silent → nothing (Strudel plays it)', eq(plan([tape('a', 4)], [tape('a', 4)], { a: info({ playing: false }) }), []));
check('track → tape: the playing rig voice hands over on the boundary', eq(plan([tape('a', 4)], [rig('a', 4)], { a: info() }), ['handover:a']));
check('tape only, but the rig voice was started by hand → hand over again', eq(plan([tape('a', 4)], [tape('a', 4)], { a: info() }), ['handover:a']));
check('tape → track: the rig voice waits for the boundary', eq(plan([rig('a', 4)], [tape('a', 4)], { a: info({ playing: false }) }), ['playAtBoundary:a']));
check('tape → both: likewise (the sample pass is still ringing)', eq(plan([both], [tape('a', 4)], { a: info({ playing: false }) }), ['playAtBoundary:a']));
check('both → track: rig already playing → nothing', eq(plan([rig('a', 4)], [both], { a: info() }), []));
check('both → tape: hand over', eq(plan([tape('a', 4)], [both], { a: info() }), ['handover:a']));
check('first evaluate after a reload, track(): plays at once', eq(plan([rig('a', 4)], [], { a: info({ playing: false }) }), ['play:a']));
check('tape line removed → release (resets the track to an ordinary rig one)', eq(plan([], [tape('a', 4)], { a: info({ playing: false }) }), ['release:a']));
check('tape re-take → capture', eq(plan([tape('a', 4, { take: 3 })], [tape('a', 4)], { a: info({ playing: false }) }), ['capture:a']));

section('sounds');
check('sound name', soundName('a') === 'loop_a' && soundName('pad_2') === 'loop_pad_2');
check('tape offset: anchor on a phrase boundary → 0', tapeOffset(8, 4) === 0 && tapeOffset(0, 4) === 0 && Object.is(tapeOffset(0, 4), 0));
check('tape offset: take started mid-phrase (snap: 1)', tapeOffset(9, 4) === 1 && tapeOffset(11, 4) === 3 && tapeOffset(5, 2) === 1);
check('tape offset: negative / missing anchor', tapeOffset(-1, 4) === 3 && tapeOffset(null, 4) === 0 && tapeOffset(undefined, 0) === 0);
check('tape offset doubles as the loop position', tapeOffset(13.5 - 9, 4) / 4 === 0.125);

section('captions');
check('no such track (by name / by row)', stateLabel(null, 'a') === 'a · no take' && stateLabel({ state: 'none' }, 3) === 'track 3 · none');
check('count-in', stateLabel({ state: 'count', name: 'a', toInCycles: 1.46 }, 'a') === 'a · in 1.5 cyc');
check('recording, fixed length', stateLabel({ state: 'rec', name: 'a', head: 2.31, target: 4 }, 'a') === 'a · ● 2.3 / 4');
check('recording, open-ended (a manual take)', stateLabel({ state: 'rec', index: 2, head: 0.5, target: 0 }, 2) === 'track 2 · ● 0.5');
check('playing = just the name', stateLabel({ state: 'playing', name: 'a' }, 'a') === 'a');
check('playing but muted', stateLabel({ state: 'playing', name: 'a', muted: true }, 'a') === 'a · muted');
check('stopped, but Strudel is playing it as a tape', stateLabel({ state: 'stopped', name: 'a' }, 'a', true) === 'a · tape');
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

const fwave = Float32Array.from(wave, (b) => (b - 128) / 128);
check('same crossing on float data (zero = 0)', risingCrossing(fwave, 32, 0) === x);

// A tone with a strong 2nd harmonic crosses zero upward TWICE per period:
// first-crossing trigger hops between those two alignments frame to frame
// (two superimposed traces on screen); matchCrossing stays on one.
const P = 100, N = 2048, SPAN = 1024;
const rich = (off) => Float32Array.from({ length: N }, (_, i) => {
  const t = (i + off) / P * 2 * Math.PI;
  return Math.sin(t) + 0.9 * Math.sin(2 * t + 0.7);
});
const ups = (b) => { const o = []; for (let i = 1; i < N - SPAN; i++) if (b[i - 1] < 0 && b[i] >= 0) o.push(i); return o; };
check('fixture: two rising crossings per period', ups(rich(0)).filter((i) => i < P).length === 2, JSON.stringify(ups(rich(0)).slice(0, 4)));
// Frame A aligned on the "big" crossing; next frame the buffer has moved on
// so the FIRST crossing in it is the other one.
const fa = rich(0), aFrom = matchCrossing(fa, N - SPAN, SPAN, null, 0);
check('no previous frame → first crossing', aFrom === risingCrossing(fa, N - SPAN, 0));
const prevA = fa.slice(aFrom, aFrom + SPAN);
let hops = 0, steady = 0;
for (let off = 7; off < 400; off += 37) {
  const fb = rich(off);
  const first = risingCrossing(fb, N - SPAN, 0);
  const m = matchCrossing(fb, N - SPAN, SPAN, prevA, 0);
  const phase = (i) => ((i + off) % P + P) % P;
  const d = Math.abs(phase(m) - aFrom % P);
  if (phase(first) !== aFrom % P) hops++;
  if (d <= 1 || d >= P - 1) steady++;
}
check('first-crossing trigger hops alignment on a rich tone', hops > 0, `hops ${hops}`);
check('matchCrossing keeps the same alignment every frame', steady === 11, `steady ${steady}/11`);
check('matchCrossing: no crossing → 0', matchCrossing(new Float32Array(N), N - SPAN, SPAN, prevA, 0) === 0);

section('zoom — waveforms fill their strip');
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
check('lane: a take peaking at 0.1 is drawn 10× (fills the lane)', near(normalizeZoom(0.1), 10));
check('lane: full-scale take is drawn at 1×', normalizeZoom(1) === 1 && normalizeZoom(1.4) === 1);
check('lane: capped at 40× — silence stays flat', normalizeZoom(0) === 40 && normalizeZoom(0.001) === 40 && normalizeZoom(NaN) === 40);
check('lane: while recording the floor is higher (10× at most)', normalizeZoom(0.01, 0.1) === 10 && near(normalizeZoom(0.5, 0.1), 2));
check('scope: follower jumps to a louder peak at once', followPeak(0.1, 0.6, 0.016) === 0.6);
check('scope: …and lets go slowly (≈ 37 % after the release time)', near(followPeak(0.6, 0, 1.5), 0.6 / Math.E, 1e-9));
check('scope: one quiet frame barely moves it', followPeak(0.6, 0.05, 0.016) > 0.59);
check('scope: no time passed → holds', followPeak(0.4, 0.1, 0) === 0.4);
check('scope: zoom fills the strip for a quiet signal', near(scopeZoom(0.05), 20) && scopeZoom(1) === 1);
check('scope: capped at 40× for silence', scopeZoom(0) === 40 && scopeZoom(1e-6) === 40);

section('rigscope() band (pos / scale, as Strudel\'s .scope())');
check('defaults: centre .75, reach .25 → the lower half', eq(scopeBand(), { pos: 0.75, scale: 0.25, top: 0.5, height: 0.5 }));
check('pos / scale place the strip', eq(scopeBand(0.25, 0.125), { pos: 0.25, scale: 0.125, top: 0.125, height: 0.25 }));
check('clamped: pos 0..1, scale .02...5', scopeBand(7, 9).pos === 1 && scopeBand(7, 9).scale === 0.5 && scopeBand(-1, 0).pos === 0 && scopeBand(-1, 0).scale === 0.02);
check('junk falls back to the defaults', eq(scopeBand('x', NaN), scopeBand()));

section('rigscope() placement (place / x / size / margin)');
const close = (a, b) => Object.keys(b).every((k) => typeof b[k] === 'number' ? Math.abs(a[k] - b[k]) < 1e-9 : a[k] === b[k]);
check('no placement → full-width band, as before', eq(scopeRect({}), { ...scopeBand(), left: 0, width: 1, place: '' }));
check('pos / scale alone stay full width', scopeRect({ pos: 0.25, scale: 0.1 }).width === 1 && close(scopeRect({ pos: 0.25, scale: 0.1 }), { top: 0.15, height: 0.2 }));
const br = scopeRect({ place: 'br' });
check("'br': .3 wide, .16 tall, inset .02 from the bottom-right", close(br, { left: 0.68, top: 0.82, width: 0.3, height: 0.16, place: 'br' }), JSON.stringify(br));
check("'tl' mirrors it", close(scopeRect({ place: 'tl' }), { left: 0.02, top: 0.02, width: 0.3, height: 0.16 }));
check("'center' is centred", close(scopeRect({ place: 'center' }), { left: 0.35, top: 0.42, width: 0.3, height: 0.16 }));
check("'bottom' spans the width inside the margins", close(scopeRect({ place: 'bottom' }), { left: 0.02, width: 0.96, top: 0.82 }));
check("'right' sits mid-height on the right", close(scopeRect({ place: 'right' }), { left: 0.68, top: 0.42 }));
check('size / scale / margin resize it', close(scopeRect({ place: 'br', size: 0.2, scale: 0.05, margin: 0 }), { left: 0.8, top: 0.9, width: 0.2, height: 0.1 }));
check('pos overrides the place\'s height', close(scopeRect({ place: 'br', pos: 0.5 }), { top: 0.42, left: 0.68 }));
check('x alone → a placed strip centred on x', close(scopeRect({ x: 0.25 }), { left: 0.1, width: 0.3, top: 0.67 }));
check('kept inside the window', (() => { const r = scopeRect({ x: 1, pos: 1, size: 0.5, scale: 0.2 }); return close(r, { left: 0.5, top: 0.6 }); })());
check('aliases: bottom-right / BR / rb', ['bottom-right', 'BR', 'rb'].every((p) => normalizePlace(p) === 'br'));
check('unknown place → full-width default', normalizePlace('nowhere') === '' && scopeRect({ place: 'nowhere' }).width === 1);
check('every SCOPE_PLACES entry places a strip', SCOPE_PLACES.every((p) => scopeRect({ place: p }).place === p));

section('theme colours for the rig canvases');
const rc = buildRigColors({ accent: [1, 2, 3], cyan: [4, 5, 6], pink: [7, 8, 9], amber: [10, 11, 12], text: [13, 14, 15] });
check('out = accent, in = cyan, loops = amber, clip = pink', rc.out === 'rgba(1,2,3,0.92)' && rc.in === 'rgba(4,5,6,0.9)' && rc.loops === 'rgba(10,11,12,0.9)' && rc.clip === 'rgba(7,8,9,0.95)');
check('lanes alternate accent / cyan; playhead pink', rc.laneA === 'rgba(1,2,3,0.85)' && rc.laneB === 'rgba(4,5,6,0.85)' && rc.head === 'rgba(7,8,9,0.95)');
check('lane ground from the text colour', rc.laneBg === 'rgba(13,14,15,0.035)' && rc.laneMid === 'rgba(13,14,15,0.08)');
check('no document → the fallback set, not a throw', rigColors() === FALLBACK_RIG_COLORS);

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
