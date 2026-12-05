// `scales` — named modes for `.edoscale()`, so a microtonal mode doesn't have
// to be typed as raw step numbers mid-set.
//
//   n("0 1 2 3 4 5 6 7").edoscale(scales.edo31.major)     // '31:c4:0 5 10 13 18 23 28'
//   n("0 2 4 6").edoscale(scales.at('mohajira', 'd3'))    // same mode, new root
//   n("<[3 5 6] [4 5 7]>").edoscale(scales.steel.e9)      // pedal steel strings
//   scales.ls()                                           // cheatsheet in the console
//
// Every value is the plain spec string `.edoscale()` already takes —
// "N:root:d0 d1 …" — so a preset is nothing but a name for it. Being a JS
// value rather than a double-quoted literal, it also sidesteps the editor's
// mini-notation, which would split the spaces (the reason hand-written specs
// must be single-quoted).
//
// A STARTER SET, meant to be pruned: add, rename or delete entries in
// SCALE_PRESETS / STEEL_TUNINGS and the object, the cheatsheet and the check
// script (scripts/check-qualia-scales.mjs) follow. Steps are degrees of the
// EDO above the root, ascending, starting at 0.
//
// Pure (no DOM, no Strudel) so the check script runs it in node.

import { noteNameToMidi } from './microtonal.js';

export const DEFAULT_SCALE_ROOT = 'c4';

/** tuning id → { n: divisions per octave, modes: { name: { steps, desc } } } */
export const SCALE_PRESETS = {
  edo31: {
    n: 31,
    modes: {
      major:   { steps: [0, 5, 10, 13, 18, 23, 28], desc: 'meantone major: near-pure major thirds' },
      minor:   { steps: [0, 5, 8, 13, 18, 21, 26],  desc: 'natural minor' },
      neutral: { steps: [0, 5, 9, 13, 18, 23, 27],  desc: 'major with a neutral third and seventh (rast-like)' },
      pent:    { steps: [0, 5, 10, 18, 23],         desc: 'major pentatonic' },
      minpent: { steps: [0, 8, 13, 18, 26],         desc: 'minor pentatonic' },
    },
  },
  edo24: {
    n: 24,
    modes: {
      mohajira: { steps: [0, 3, 7, 10, 14, 17, 21], desc: 'neutral seconds, thirds, sixths and sevenths over a plain fourth and fifth' },
      rast:     { steps: [0, 4, 7, 10, 14, 18, 21], desc: 'maqam rast: major with a half-flat third and seventh' },
      bayati:   { steps: [0, 3, 6, 10, 14, 16, 20], desc: 'maqam bayati: minor with a half-flat second' },
    },
  },
  edo19: {
    n: 19,
    modes: {
      major: { steps: [0, 3, 6, 8, 11, 14, 17], desc: 'major: near-pure minor thirds, soft major thirds' },
      minor: { steps: [0, 3, 5, 8, 11, 13, 16], desc: 'natural minor' },
      pent:  { steps: [0, 3, 6, 11, 14],        desc: 'major pentatonic' },
    },
  },
  edo22: {
    n: 22,
    modes: {
      major:     { steps: [0, 4, 7, 9, 13, 16, 20],  desc: 'just-style major: sweet 5:4 thirds, wide fifths' },
      superpyth: { steps: [0, 4, 8, 9, 13, 17, 21],  desc: 'bright major: supermajor (9:7) thirds, tiny semitones' },
      porcupine: { steps: [0, 3, 6, 9, 12, 15, 18],  desc: 'seven near-equal steps: the classic 22-tone scale' },
    },
  },
  edo5: {
    n: 5,
    modes: {
      slendro: { steps: [0, 1, 2, 3, 4], desc: 'five equal steps: slendro-like, no semitones anywhere' },
    },
  },
};

// Pedal steel open tunings, as 12-tone specs: index 0 is string 10 (the
// lowest), index 9 is string 1 — the same 10→1 order the rig's fretboard
// lanes use (looper.js). E9's top strings are re-entrant, so the list is not
// strictly ascending.
export const STEEL_TUNINGS = {
  e9: { notes: ['b2', 'd3', 'e3', 'f#3', 'g#3', 'b3', 'e4', 'g#4', 'd#4', 'f#4'], desc: 'E9 Nashville, strings 10 → 1' },
  c6: { notes: ['c2', 'f2', 'a2', 'c3', 'e3', 'g3', 'a3', 'c4', 'e4', 'g4'],     desc: 'C6, strings 10 → 1' },
};

/** { n, root, steps } → the `.edoscale()` spec string. */
export function scaleSpec(n, root, steps) {
  return `${n}:${root}:${steps.join(' ')}`;
}

// A double-quoted argument reaches us as a Pattern (the editor mini-notates
// it): take its first value. A dotted name ("edo31.major") arrives split.
function plain(v) {
  if (v && typeof v.queryArc === 'function') {
    try { v = v.queryArc(0, 1)[0]?.value; } catch { v = undefined; }
  }
  return Array.isArray(v) ? v.join(':') : v;
}

/** A steel tuning's notes → { root, steps } in semitones above its lowest string. */
function steelSteps(notes) {
  const midi = notes.map(noteNameToMidi);
  return { root: notes[0], rootMidi: midi[0], steps: midi.map((m) => m - midi[0]) };
}

/**
 * Find a mode by name: 'edo31.major', '31.major', or a bare name when only
 * one tuning has it ('mohajira').
 * → { id, n, name, steps, desc } | { error }
 */
export function findScale(name, presets = SCALE_PRESETS) {
  const raw = String(name ?? '').trim().toLowerCase();
  if (!raw) return { error: 'scales.at(name, root): name is required' };
  const dot = raw.indexOf('.');
  if (dot > 0) {
    let id = raw.slice(0, dot);
    if (/^\d+$/.test(id)) id = `edo${id}`;
    const mode = raw.slice(dot + 1);
    const t = presets[id];
    if (!t) return { error: `no tuning "${id}" (have: ${Object.keys(presets).join(', ')})` };
    const m = t.modes[mode];
    if (!m) return { error: `no mode "${mode}" in ${id} (have: ${Object.keys(t.modes).join(', ')})` };
    return { id, n: t.n, name: mode, steps: m.steps, desc: m.desc };
  }
  const hits = Object.entries(presets).filter(([, t]) => raw in t.modes);
  if (!hits.length) return { error: `no scale "${raw}" — scales.names() lists them` };
  if (hits.length > 1) return { error: `"${raw}" is in several tunings — say which: ${hits.map(([id]) => `'${id}.${raw}'`).join(', ')}` };
  const [id, t] = hits[0];
  return { id, n: t.n, name: raw, steps: t.modes[raw].steps, desc: t.modes[raw].desc };
}

/**
 * Build the `scales` object.
 * @param {{ warn?: (msg: string) => void, table?: (rows: object[]) => void }} [env]
 */
export function makeScales({ warn = (m) => console.warn(m), table = (rows) => console.table(rows) } = {}) {
  const scales = {};
  for (const [id, t] of Object.entries(SCALE_PRESETS)) {
    const ns = {};
    for (const [mode, m] of Object.entries(t.modes)) ns[mode] = scaleSpec(t.n, DEFAULT_SCALE_ROOT, m.steps);
    scales[id] = Object.freeze(ns);
  }

  /** The same mode on another root: scales.at('edo31.major', 'd3'),
   *  scales.at('mohajira', 'a3'). Root is a note name or Hz; default c4. */
  scales.at = (name, root) => {
    const f = findScale(plain(name));
    if (f.error) { warn(`[qualia] ${f.error}`); return scaleSpec(12, DEFAULT_SCALE_ROOT, [0, 2, 4, 5, 7, 9, 11]); }
    const r = plain(root);
    return scaleSpec(f.n, (r === undefined || r === null || r === '') ? DEFAULT_SCALE_ROOT : String(r).trim(), f.steps);
  };

  // Pedal steel: scales.steel.e9 / .c6 are the open strings (n = 0…9 ↔
  // strings 10…1); scales.steel.fret('e9', 3) is the bar at the 3rd fret.
  const steel = {};
  for (const [id, t] of Object.entries(STEEL_TUNINGS)) {
    const s = steelSteps(t.notes);
    steel[id] = scaleSpec(12, s.root, s.steps);
  }
  steel.fret = (tuning, fret = 0) => {
    const id = String(plain(tuning) ?? '').trim().toLowerCase();
    const t = STEEL_TUNINGS[id];
    if (!t) { warn(`[qualia] scales.steel.fret: no tuning "${id}" (have: ${Object.keys(STEEL_TUNINGS).join(', ')})`); return steel.e9; }
    const s = steelSteps(t.notes);
    const f = Number(plain(fret));
    // The root as Hz, so a fractional fret (a bar slightly off the line) works too.
    const hz = 440 * 2 ** ((s.rootMidi + (Number.isFinite(f) ? f : 0) - 69) / 12);
    return scaleSpec(12, +hz.toFixed(4), s.steps);
  };
  scales.steel = Object.freeze(steel);

  /** Every preset as 'edo31.major' … plus 'steel.e9' … */
  scales.names = () => [
    ...Object.entries(SCALE_PRESETS).flatMap(([id, t]) => Object.keys(t.modes).map((m) => `${id}.${m}`)),
    ...Object.keys(STEEL_TUNINGS).map((id) => `steel.${id}`),
  ];

  /** Cheatsheet in the console; a filter narrows it: scales.ls('31'), scales.ls('pent'). */
  scales.ls = (filter) => {
    const q = String(plain(filter) ?? '').trim().toLowerCase();
    const rows = [];
    for (const [id, t] of Object.entries(SCALE_PRESETS)) {
      for (const [mode, m] of Object.entries(t.modes)) {
        rows.push({ use: `scales.${id}.${mode}`, notes: m.steps.length, spec: scales[id][mode], what: m.desc });
      }
    }
    for (const [id, t] of Object.entries(STEEL_TUNINGS)) {
      rows.push({ use: `scales.steel.${id}`, notes: t.notes.length, spec: steel[id], what: t.desc });
    }
    const out = q ? rows.filter((r) => `${r.use} ${r.what}`.toLowerCase().includes(q)) : rows;
    table(out);
    return out.map((r) => r.use);
  };

  return scales;
}
