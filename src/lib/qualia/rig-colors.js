// rig-colors.js — the colours the rig's canvases stroke with, from the active
// theme: the rig panel's IN / OUT scopes and take lanes (looper.js,
// looper-render.js) and their Strudel twins — ._wave(), ._rigscope() and the
// background rigscope() (looper-strudel.js).
//
// One role per accent, so the panel and the code widgets read as one
// instrument on every theme:
//   out   → --accent   the rig's output (and even take lanes)
//   in    → --cyan     the raw input (and odd take lanes)
//   loops → --amber    the loop bus alone
//   clip  → --pink     a trace that hit full scale; also the loop playhead
//   lane ground / centre lines → --text, faint
//
// rigColors() is safe on a per-frame path: theme.js caches its knobs until
// the theme changes, and the strings here are rebuilt only when that cache
// object does.

import { readKnobs, cssVar } from './theme.js';
import { parseCssColor } from './code-palette.js';

const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/** Pure: [r, g, b] per role → the stroke/fill strings. */
export function buildRigColors({ accent, cyan, pink, amber, text }) {
  return {
    out:   rgba(accent, 0.92),
    in:    rgba(cyan, 0.9),
    loops: rgba(amber, 0.9),
    clip:  rgba(pink, 0.95),
    laneA: rgba(accent, 0.85), laneALive: rgba(accent, 0.7),
    laneB: rgba(cyan, 0.85),   laneBLive: rgba(cyan, 0.7),
    head:  rgba(pink, 0.95),
    laneBg:  rgba(text, 0.035),
    laneMid: rgba(text, 0.08),
    axis:    rgba(text, 0.06),
  };
}

// What these canvases wore before they followed the theme — used when there
// is no document to read tokens from.
export const FALLBACK_RIG_COLORS = buildRigColors({
  accent: [139, 92, 246], cyan: [34, 211, 238], pink: [244, 114, 182], amber: [251, 191, 36], text: [255, 255, 255],
});

let _knobs = null, _colors = FALLBACK_RIG_COLORS;

/** The active theme's rig colours (cached until the theme changes). */
export function rigColors() {
  let k;
  try { k = readKnobs(); } catch { return FALLBACK_RIG_COLORS; }
  if (k === _knobs) return _colors;
  _knobs = k;
  let text = null;
  try { text = parseCssColor(cssVar('--text')); } catch {}
  const ac = k.ac;
  _colors = buildRigColors({
    accent: ac.accent.rgb, cyan: ac.cyan.rgb, pink: ac.pink.rgb, amber: ac.amber.rgb,
    text: text ? text.slice(0, 3) : [255, 255, 255],
  });
  return _colors;
}
