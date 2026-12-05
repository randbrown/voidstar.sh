// Named modes for `.edoscale()` (src/lib/qualia/code-scales.js):
//   node scripts/check-qualia-scales.mjs
//
// Guards the starter set as it gets pruned and extended: every preset must be
// a spec .edoscale() really parses, with steps that make a scale, and the
// handful of intervals that give each mode its name must be where they say.

import {
  SCALE_PRESETS, STEEL_TUNINGS, DEFAULT_SCALE_ROOT, scaleSpec, findScale, makeScales,
} from '../src/lib/qualia/code-scales.js';
import { parseEdoSpec, edoFreq, scaleDegree, noteNameToMidi } from '../src/lib/qualia/microtonal.js';

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const cents = (steps, n) => (steps * 1200) / n;

const warnings = [];
let tabled = null;
const scales = makeScales({ warn: (m) => warnings.push(m), table: (rows) => { tabled = rows; } });

console.log('\nevery preset is a well-formed scale');
for (const [id, t] of Object.entries(SCALE_PRESETS)) {
  check(`${id}: id matches its divisions`, id === `edo${t.n}` && Number.isInteger(t.n) && t.n > 1);
  for (const [mode, m] of Object.entries(t.modes)) {
    const s = m.steps;
    const ascending = s.every((v, i) => Number.isInteger(v) && (i === 0 ? v === 0 : v > s[i - 1]));
    check(`${id}.${mode}: starts at 0, ascending, inside the octave, described`,
      ascending && s[s.length - 1] < t.n && s.length >= 3 && !!m.desc, JSON.stringify(s));
    const spec = scales[id][mode];
    const parsed = parseEdoSpec(spec);
    check(`${id}.${mode}: .edoscale() parses "${spec}"`,
      !!parsed && parsed.n === t.n && eq(parsed.degrees, s) && near(parsed.rootHz, 261.6256, 0.01));
  }
}

console.log('\nthe intervals each mode is named for');
const iv = (name, i) => { const f = findScale(name); return cents(f.steps[i], f.n); };
check('31 major: third within 2¢ of a pure 5:4, fifth near 3:2', near(iv('edo31.major', 2), 386.3, 2) && near(iv('edo31.major', 4), 702, 6));
check('31 minor: minor third near 6:5', near(iv('edo31.minor', 2), 315.6, 7));
check('31 neutral: third and seventh are neutral (≈ 348¢, ≈ 1045¢)', near(iv('edo31.neutral', 2), 348, 3) && near(iv('edo31.neutral', 6), 1045, 3));
check('24 mohajira: every second is 150 or 200¢, thirds neutral', (() => {
  const s = findScale('mohajira').steps;
  return s.slice(1).every((v, i) => [3, 4].includes(v - s[i])) && iv('mohajira', 2) === 350 && iv('mohajira', 4) === 700;
})());
check('24 rast: half-flat third and seventh over a plain fourth and fifth',
  iv('rast', 2) === 350 && iv('rast', 3) === 500 && iv('rast', 4) === 700 && iv('rast', 6) === 1050);
check('24 bayati: half-flat second, minor third', iv('bayati', 1) === 150 && iv('bayati', 2) === 300);
check('19 major: fifth near 3:2, minor third (5th − 3rd) near pure', near(iv('edo19.major', 4), 702, 8) && near(iv('edo19.major', 4) - iv('edo19.major', 2), 315.6, 1));
check('22 major: third near 5:4', near(iv('edo22.major', 2), 386.3, 5));
check('22 superpyth: third near 9:7', near(iv('superpyth', 2), 435.1, 2));
check('22 porcupine: six equal steps and one larger', (() => {
  const s = findScale('porcupine').steps; const d = s.map((v, i) => (i < s.length - 1 ? s[i + 1] : 22) - v);
  return d.filter((x) => x === 3).length === 6 && d.filter((x) => x === 4).length === 1;
})());
check('pentatonics have five notes, slendro is all of 5-EDO',
  findScale('edo31.pent').steps.length === 5 && findScale('edo31.minpent').steps.length === 5
  && findScale('edo19.pent').steps.length === 5 && eq(findScale('slendro').steps, [0, 1, 2, 3, 4]));

console.log('\nscales.<tuning>.<mode> and scales.at()');
check('edo31.major is the spec from the docs', scales.edo31.major === '31:c4:0 5 10 13 18 23 28');
check('presets sit on the default root', DEFAULT_SCALE_ROOT === 'c4' && scales.edo24.rast.startsWith('24:c4:'));
check('namespaces are frozen (a typo cannot overwrite a preset)', Object.isFrozen(scales.edo31) && Object.isFrozen(scales.steel));
check("at('edo31.major', 'd3') re-roots", scales.at('edo31.major', 'd3') === '31:d3:0 5 10 13 18 23 28');
check("at('31.major') accepts the bare number", scales.at('31.major') === scales.edo31.major);
check('a bare name works when only one tuning has it', scales.at('mohajira', 'a3') === '24:a3:0 3 7 10 14 17 21');
check('a root in Hz', scales.at('rast', 220) === '24:220:0 4 7 10 14 18 21' && parseEdoSpec(scales.at('rast', 220)).rootHz === 220);
check('case and spaces are forgiven', scales.at(' EDO19.Major ', ' eb3 ') === '19:eb3:0 3 6 8 11 14 17');
check('a mini-notated (double-quoted) name and root', scales.at({ queryArc: () => [{ value: 'porcupine' }] }, { queryArc: () => [{ value: 'g3' }] }) === '22:g3:0 3 6 9 12 15 18');
warnings.length = 0;
const amb = scales.at('major', 'd3');
check('an ambiguous bare name warns, names the choices, and still returns a playable spec',
  warnings.length === 1 && /edo31\.major/.test(warnings[0]) && /edo19\.major/.test(warnings[0]) && !!parseEdoSpec(amb)?.degrees, warnings[0]);
warnings.length = 0;
check('unknown tuning / mode / name each warn once', (() => {
  scales.at('edo99.major'); scales.at('edo31.nope'); scales.at('nope'); scales.at('');
  return warnings.length === 4;
})(), warnings.join(' | '));
check('findScale reports errors instead of throwing', !!findScale(undefined).error && !!findScale('edo31.').error);

console.log('\npedal steel');
const hz = (spec, i) => { const p = parseEdoSpec(spec); return edoFreq(p.rootHz, p.n, scaleDegree(p.degrees, p.n, i)); };
const noteHz = (name) => 440 * 2 ** ((noteNameToMidi(name) - 69) / 12);
for (const [id, t] of Object.entries(STEEL_TUNINGS)) {
  check(`${id}: ten strings, every index plays its string's pitch`,
    t.notes.length === 10 && t.notes.every((nn, i) => near(hz(scales.steel[id], i), noteHz(nn), 0.01)), scales.steel[id]);
}
check('e9 matches the rig fretboard (strings 10→1: B2 D3 E3 F#3 G#3 B3 E4 G#4 D#4 F#4)',
  eq(STEEL_TUNINGS.e9.notes.map(noteNameToMidi), [47, 50, 52, 54, 56, 59, 64, 68, 63, 66]));
check('e9 spec', scales.steel.e9 === '12:b2:0 3 5 7 9 12 17 21 16 19');
check('fret 0 = open strings', near(hz(scales.steel.fret('e9', 0), 6), noteHz('e4'), 0.01));
check('fret 3: every string three semitones up', [0, 4, 9].every((i) => near(hz(scales.steel.fret('e9', 3), i), hz(scales.steel.e9, i) * 2 ** (3 / 12), 0.01)));
check('fret 12 = an octave up; half a fret = 50¢', near(hz(scales.steel.fret('c6', 12), 0), noteHz('c3'), 0.01)
  && near(1200 * Math.log2(hz(scales.steel.fret('c6', 0.5), 0) / noteHz('c2')), 50, 0.01));
warnings.length = 0;
check('an unknown tuning warns and falls back to e9', scales.steel.fret('g13', 2) === scales.steel.e9 && warnings.length === 1);

console.log('\nnames() / ls()');
const count = Object.values(SCALE_PRESETS).reduce((a, t) => a + Object.keys(t.modes).length, 0) + Object.keys(STEEL_TUNINGS).length;
check('names() lists every preset once', scales.names().length === count && new Set(scales.names()).size === count && scales.names().includes('steel.e9'));
check('every name resolves to a string on the object', scales.names().every((nm) => { const [a, b] = nm.split('.'); return typeof scales[a][b] === 'string'; }));
const all = scales.ls();
check('ls() tables every preset and returns how to call each', all.length === count && tabled.length === count && all[0] === 'scales.edo31.major' && tabled.every((r) => r.spec && r.what));
check("ls('31') / ls('pent') filter", scales.ls('31').every((u) => u.includes('edo31')) && scales.ls('pent').length === 3);
check('scaleSpec', scaleSpec(31, 'c4', [0, 5]) === '31:c4:0 5');

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
