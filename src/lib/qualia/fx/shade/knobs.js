// Shade — a fragment's own numbers, found and handed to the performer.
//
// A shader is full of named constants its author tuned by hand
// (`const float SEA_HEIGHT = 0.6;`, `#define SPEED 2.0`). Each is a knob
// nobody wired. scanKnobs() lists them; applyKnobs() rewrites the chosen ones
// to read a uniform slot (`qK[n]`), on the very line they were declared on,
// so line numbers hold. Pure (no GL, no DOM).
//
// Not every constant can become a uniform. GLSL wants a true constant where
// another global is built from it, in an array size, in a `#if` and in a
// `case`; those are listed with the reason. The scan is a reading of the text,
// not a compiler, so a fragment that still fails with knobs on is built again
// without them (shade.js) rather than trusted.

import { stripComments, KNOB_SLOTS } from './dialect.js';

const NUM = '[-+]?(?:\\d+\\.\\d*|\\.\\d+|\\d+)(?:[eE][-+]?\\d+)?';
const RE_DECL = new RegExp(`^\\s*(const\\s+)?(?:(?:highp|mediump|lowp)\\s+)?(float|int)\\s+([A-Za-z_]\\w*)\\s*=\\s*\\(?\\s*(${NUM})\\s*\\)?\\s*;\\s*$`);
const RE_DEFINE = new RegExp(`^\\s*#\\s*define\\s+([A-Za-z_]\\w*)\\s+\\(?\\s*(${NUM})\\s*\\)?\\s*$`);
const RE_INT = /^[-+]?\d+$/;
// Numbers of mathematics, not of the picture.
const RE_MATHS = /^(?:m_)?(?:pi|tau|two_?pi|half_?pi|pi_?2|pi2|inv_?pi|e|phi|sqrt\d+|eps|epsilon\w*|inf\w*|infinity|max_?float|min_?float|big|huge|tiny)$/i;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The constants of a fragment that could be knobs.
 * @param {string} source   (either dialect: both are built as GLSL ES 3.00, so the rules are the same)
 * @returns {Array<{ name: string, kind: 'float'|'int', form: 'const'|'global'|'define',
 *                   value: number, line: number, ok: boolean, why: string }>}
 *          `line` counts from 1. `ok` false: listed, with `why` it cannot be one.
 */
export function scanKnobs(source) {
  const text = stripComments(String(source ?? '').replace(/\r\n?/g, '\n'));
  const lines = text.split('\n');
  const depthAt = new Int32Array(lines.length);      // brace depth at the start of each line
  const top = new Array(lines.length);               // what of each line stands outside every brace
  let depth = 0;
  for (let i = 0; i < lines.length; i++) {
    depthAt[i] = depth;
    let t = '';
    for (const ch of lines[i]) {
      if (ch === '{') { depth++; t += ' '; }
      else if (ch === '}') { depth = Math.max(0, depth - 1); t += ' '; }
      else t += depth === 0 ? ch : ' ';
    }
    top[i] = t;
  }

  const found = [];
  const seen = new Map();
  for (let i = 0; i < lines.length; i++) {
    if (depthAt[i] !== 0) continue;
    const line = lines[i];
    let m = RE_DEFINE.exec(line);
    let k = null;
    if (m) {
      k = { name: m[1], kind: RE_INT.test(m[2]) ? 'int' : 'float', form: 'define', value: Number(m[2]) };
    } else if ((m = RE_DECL.exec(line))) {
      k = { name: m[3], kind: m[2], form: m[1] ? 'const' : 'global', value: Number(m[4]) };
    }
    if (!k || !Number.isFinite(k.value)) continue;
    k.line = i + 1; k.ok = true; k.why = '';
    seen.set(k.name, (seen.get(k.name) || 0) + 1);
    found.push(k);
  }

  for (const k of found) {
    const name = new RegExp(`\\b${escapeRe(k.name)}\\b`);
    const fail = (why) => { if (k.ok) { k.ok = false; k.why = why; } };
    if (seen.get(k.name) > 1) fail('declared more than once');
    if (RE_MATHS.test(k.name)) fail('a number of mathematics');
    const n = escapeRe(k.name);
    const assigned = new RegExp(`\\b${n}\\s*(?:[-+*/%]?=(?!=)|\\+\\+|--)|(?:\\+\\+|--)\\s*${n}\\b`);
    const inBrackets = new RegExp(`\\[[^\\]\\n]*\\b${n}\\b[^\\]\\n]*\\]`);
    const inCase = new RegExp(`\\bcase\\s+${n}\\b`);
    for (let i = 0; i < lines.length && k.ok; i++) {
      if (i === k.line - 1) continue;
      const line = lines[i];
      if (!name.test(line)) continue;
      const pre = /^\s*#\s*(\w+)/.exec(line);
      if (pre) {
        if (pre[1] === 'if' || pre[1] === 'elif') fail('a #if depends on it');
        else if (pre[1] === 'ifdef' || pre[1] === 'ifndef' || pre[1] === 'undef') fail('the preprocessor tests for it');
        continue;                                   // (inside another #define it is only text)
      }
      if (assigned.test(line)) fail('the code assigns to it');
      else if (inBrackets.test(line)) fail('an array size or index uses it');
      else if (inCase.test(line)) fail('a switch case uses it');
      // (outside every function: a global's initializer, unless the line is a function's own heading)
      else if (name.test(top[i]) && !/\)\s*$/.test(top[i])) fail('another global is built from it');
    }
  }
  return found;
}

/**
 * The range a knob opens with: the author's value in the middle of it, so a
 * slot at 0.5 is the fragment as it was written.
 */
export function defaultRange(value, kind) {
  if (kind === 'int') {
    // The same distance either side, so the fragment's own count is the
    // middle of the slot whatever it is (1 gives 0…2, 24 gives 12…36).
    const v = Math.round(value);
    const d = Math.max(1, Math.round(Math.abs(v) * 0.5));
    return { min: v - d, max: v + d };
  }
  if (value > 0) return { min: 0, max: value * 2 };
  if (value < 0) return { min: value * 2, max: 0 };
  return { min: -1, max: 1 };
}

/** Where the author's value sits in a knob's range, as a slot position (0…1). */
export function restOf(knob) {
  const span = knob.max - knob.min;
  if (!(Math.abs(span) > 1e-12) || !Number.isFinite(knob.value)) return 0.5;
  return Math.max(0, Math.min(1, (knob.value - knob.min) / span));
}

/**
 * A slot position as the number the fragment reads.
 *
 * A float may be driven past its range (a pattern doing so is a live-coding
 * move, and a shader bounds what it must). An int is a loop count more often
 * than not: it is rounded and never leaves [min, max], so nothing a pattern
 * or a modulator sends can ask the GPU for ten thousand march steps.
 */
export function knobValue(knob, pos) {
  if (!Number.isFinite(pos)) pos = restOf(knob);
  const v = knob.min + (knob.max - knob.min) * pos;
  if (knob.kind === 'int') {
    const lo = Math.min(knob.min, knob.max), hi = Math.max(knob.min, knob.max);
    return Math.max(lo, Math.min(hi, Math.round(v)));
  }
  return v;
}

/**
 * A fragment with the chosen constants reading their slots.
 * @param {string} source
 * @param {Array<{ name: string, slot: number }>} picks
 * @returns {{ source: string, applied: string[], dropped: Array<{ name: string, why: string }> }}
 */
export function applyKnobs(source, picks) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const byName = new Map(scanKnobs(source).map((k) => [k.name, k]));
  const applied = [], dropped = [];
  const used = new Set();
  for (const p of picks || []) {
    const k = byName.get(p.name);
    const slot = p.slot | 0;
    if (!k) { dropped.push({ name: p.name, why: 'no longer in the fragment' }); continue; }
    if (!k.ok) { dropped.push({ name: p.name, why: k.why }); continue; }
    if (slot < 0 || slot >= KNOB_SLOTS || used.has(slot)) { dropped.push({ name: p.name, why: 'no free slot' }); continue; }
    used.add(slot);
    lines[k.line - 1] = k.kind === 'int'
      ? `#define ${k.name} (int(qK[${slot}]))`
      : `#define ${k.name} (qK[${slot}])`;
    applied.push(k.name);
  }
  return { source: lines.join('\n'), applied, dropped };
}

/**
 * A saved fragment's knobs, as they can be kept: those its text still has and
 * can hand over, in free slots, each with a range and routes that mean something.
 * @param {string} source
 * @param {Array<Object>} knobs
 * @param {(id: string) => boolean} [isChannel]
 */
export function cleanKnobs(source, knobs, isChannel = () => true) {
  const byName = new Map(scanKnobs(source).map((k) => [k.name, k]));
  const out = [];
  const used = new Set();
  for (const raw of Array.isArray(knobs) ? knobs : []) {
    const k = raw && byName.get(raw.name);
    if (!k || !k.ok) continue;
    let slot = Number.isInteger(raw.slot) ? raw.slot : -1;
    if (slot < 0 || slot >= KNOB_SLOTS || used.has(slot)) {
      slot = -1;
      for (let s = 0; s < KNOB_SLOTS; s++) if (!used.has(s)) { slot = s; break; }
    }
    if (slot < 0) break;
    used.add(slot);
    const def = defaultRange(k.value, k.kind);
    let min = Number.isFinite(raw.min) ? raw.min : def.min;
    let max = Number.isFinite(raw.max) ? raw.max : def.max;
    if (k.kind === 'int') { min = Math.round(min); max = Math.round(max); }
    if (min === max) { min = def.min; max = def.max; }
    const routes = [];
    for (const r of Array.isArray(raw.routes) ? raw.routes : []) {
      if (routes.length >= 2) break;
      if (!r || typeof r.source !== 'string' || !isChannel(r.source)) continue;
      const amount = Number(r.amount);
      if (!Number.isFinite(amount) || amount === 0) continue;
      routes.push({ source: r.source, amount: Math.max(-4, Math.min(4, amount)) });
    }
    out.push({ name: k.name, kind: k.kind, value: k.value, slot, min, max, routes });
  }
  return out;
}
