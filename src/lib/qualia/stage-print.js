// Stage print — an on-screen console for what YOU print from Strudel.
//
// Before this, `qualia.shades()` or any other value you wanted to read back
// from a Strudel buffer only reached the devtools console — useless on stage,
// and lost among every other log the page makes. This is a small styled
// console panel on the stage that shows ONLY what the performer prints:
//
//   qlog(qualia.shades())           // print now (plain global, any values)
//   qualia.log('cps', getCps())     // same thing, on the qualia object
//   n("0 2 4").qlog()               // print each event's value as it plays
//   s("bd sd").log()                // Strudel's own .log() is mirrored too
//
// plus the `[qualia] …` warnings the code API raises when a call you made
// doesn't land (unknown quale, no shade fragment of that name, …). Nothing
// else from the browser console ever appears here.
//
// Lines fade out on their own clock (qualia.log.fade(sec), 0 = never), a
// repeat of the previous line bumps a ×n counter instead of stacking, and
// clicking a line copies its text. Everything is still console.log'd too.
//
// Cost model: nothing runs until something prints; a print is one DOM line.
// `.qlog()` lanes print at audible time via setTimeout — no per-frame work,
// nothing on the render/audio paths.
//
// formatPrint / formatValue are pure (node-testable, see
// scripts/check-qualia-stage-print.mjs); createStagePrint needs a DOM.

import { getBool, setBool, getNum, setRaw } from './prefs.js';
import { makeDraggablePanel } from './panel-pos.js';

const FADE_KEY = 'voidstar.qualia.print.fade';
const MIRROR_KEY = 'voidstar.qualia.print.strudelLog';
export const PRINT_FADE_DEFAULT_S = 20;
const PRINT_FADE_MAX_S = 600;
const FADE_OUT_MS = 1200;   // matches the CSS opacity transition
export const PRINT_MAX_LINES = 8;
const MAX_CHARS = 2000;     // one print never floods the stage
export const PRINT_KINDS = ['log', 'warn', 'error', 'hap'];

/** Duck-typed Strudel Pattern (instanceof is fragile against the CDN bundle). */
export function isPatternLike(v) {
  return !!v && typeof v === 'object'
    && typeof v.queryArc === 'function' && typeof v.onTrigger === 'function';
}

const roundNum = (n) => (Number.isInteger(n) || !Number.isFinite(n)) ? String(n) : String(Math.round(n * 1e4) / 1e4);

/**
 * One value as stage text. Top-level strings print bare (like console.log);
 * inside arrays/objects values read the way you'd type them back.
 * @param {any} v
 * @param {boolean} [nested]
 */
export function formatValue(v, nested = false) {
  if (typeof v === 'string') return nested ? `'${v}'` : v;
  if (typeof v === 'number') return roundNum(v);
  if (typeof v === 'bigint') return `${v}n`;
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'symbol') return v.toString();
  if (typeof v === 'function') return `ƒ ${v.name || 'anonymous'}()`;
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (isPatternLike(v)) {
    // A Strudel Pattern — its first cycle's values, which is what a
    // mini-notated "hello" or "a b c" argument means.
    try {
      const vals = v.firstCycleValues ?? v.queryArc(0, 1).map((h) => h.value);
      return vals.map((x) => formatValue(x, false)).join(' ');
    } catch { return '[pattern]'; }
  }
  const seen = new WeakSet();
  const walk = (x) => {
    if (x === null || typeof x !== 'object') return formatValue(x, true);
    if (seen.has(x)) return '[circular]';
    seen.add(x);
    if (Array.isArray(x)) return `[${x.map(walk).join(', ')}]`;
    if (x instanceof Map) return `Map{${[...x].map(([k, y]) => `${walk(k)} => ${walk(y)}`).join(', ')}}`;
    if (x instanceof Set) return `Set{${[...x].map(walk).join(', ')}}`;
    if (isPatternLike(x)) return '[pattern]';
    if (typeof Element !== 'undefined' && x instanceof Element) return `<${x.tagName.toLowerCase()}>`;
    let keys;
    try { keys = Object.keys(x); } catch { return '{…}'; }
    return `{${keys.map((k) => {
      let y;
      try { y = x[k]; } catch { y = '?'; }
      return `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : `'${k}'`}: ${walk(y)}`;
    }).join(', ')}}`;
  };
  return walk(v);
}

/** console.log-style join of several values, capped at MAX_CHARS. */
export function formatPrint(args) {
  const s = args.map((a) => formatValue(a)).join(' ');
  return s.length > MAX_CHARS ? `${s.slice(0, MAX_CHARS)}…` : s;
}

/**
 * The stage console. Mounts into #qualia-print / #qprint-body (qualia.astro;
 * a bare panel is created if missing) as a draggable, resizable panel.
 * @returns {{
 *   print: (kind: string, args: any[]) => void,
 *   clear: () => void,
 *   setFade: (sec: any) => number, getFade: () => number,
 *   setMirror: (on: any) => boolean, isMirror: () => boolean,
 * }}
 */
export function createStagePrint() {
  let panel = document.getElementById('qualia-print');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'qualia-print';
    panel.setAttribute('aria-live', 'polite');
    document.body.appendChild(panel);
  }
  // Lines go in the body; the header (qualia.astro) is the drag handle.
  const body = document.getElementById('qprint-body') || panel;
  panel.style.display = 'none';
  // Drag by #qprint-header, resize from any edge, geometry persisted under
  // panelPos.qprint — same machinery (and "reset layout") as strudel/deck.
  const reposition = document.getElementById('qprint-header')
    ? makeDraggablePanel('qprint', panel)
    : () => {};
  document.getElementById('qprint-clear')?.addEventListener('click', () => clear());
  let fadeS = getNum(FADE_KEY, PRINT_FADE_DEFAULT_S, 0, PRINT_FADE_MAX_S);
  let mirror = getBool(MIRROR_KEY, true);
  /** @type {{el: HTMLElement, text: string, kind: string, n: number, t: any}[]} newest last */
  const lines = [];

  const sync = () => {
    const show = lines.length > 0;
    const was = panel.style.display !== 'none';
    panel.style.display = show ? '' : 'none';
    if (show && !was) reposition();   // it skips hidden panels — catch up on show
  };

  function drop(entry) {
    if (entry.t) clearTimeout(entry.t);
    const i = lines.indexOf(entry);
    if (i >= 0) lines.splice(i, 1);
    entry.el.remove();
    sync();
  }

  function arm(entry) {
    if (entry.t) { clearTimeout(entry.t); entry.t = null; }
    entry.el.classList.remove('fading');
    if (!(fadeS > 0)) return;
    entry.t = setTimeout(() => {
      entry.el.classList.add('fading');
      entry.t = setTimeout(() => { entry.t = null; drop(entry); }, FADE_OUT_MS);
    }, fadeS * 1000);
  }

  function fill(entry) {
    entry.el.replaceChildren();
    const txt = document.createElement('span');
    txt.className = 'qprint-text';
    txt.textContent = entry.text;
    entry.el.appendChild(txt);
    if (entry.n > 1) {
      const c = document.createElement('span');
      c.className = 'qprint-count';
      c.textContent = `×${entry.n}`;
      entry.el.appendChild(c);
    }
  }

  function print(kind, args) {
    const k = PRINT_KINDS.includes(kind) ? kind : 'log';
    const text = formatPrint(args);
    const last = lines[lines.length - 1];
    if (last && last.text === text && last.kind === k) {
      last.n++;
      fill(last);
      arm(last);
      return;
    }
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `qprint-line ${k}`;
    el.title = 'click to copy';
    const entry = { el, text, kind: k, n: 1, t: null };
    el.addEventListener('click', () => {
      try { navigator.clipboard?.writeText(entry.text); } catch {}
      el.classList.add('copied');
      setTimeout(() => el.classList.remove('copied'), 600);
    });
    fill(entry);
    // Pinned to the newest line unless you've scrolled back to read.
    const atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 8;
    body.appendChild(el);
    lines.push(entry);
    // Over budget: a streaming .qlog()/.log() line gives way first, so a
    // one-shot qlog() you're reading isn't pushed off by a busy pattern.
    while (lines.length > PRINT_MAX_LINES) {
      const oldHap = lines.find((l) => l.kind === 'hap' && l !== entry);
      drop(oldHap ?? lines[0]);
    }
    arm(entry);
    sync();
    if (atEnd) body.scrollTop = body.scrollHeight;
  }

  function clear() {
    while (lines.length) drop(lines[0]);
  }

  function setFade(sec) {
    const v = Number(sec);
    fadeS = Number.isFinite(v) ? Math.max(0, Math.min(PRINT_FADE_MAX_S, v)) : PRINT_FADE_DEFAULT_S;
    setRaw(FADE_KEY, fadeS);
    for (const l of lines) arm(l);
    return fadeS;
  }

  function setMirror(on) {
    mirror = !!on;
    setBool(MIRROR_KEY, mirror);
    return mirror;
  }

  // Strudel's own logger dispatches `strudel.log` on document for every
  // message it makes (eval, cyclist, samples, …). Only the ones a `.log()` /
  // `.logValues()` in YOUR pattern made carry a `hap` in their data — mirror
  // exactly those, nothing of Strudel's housekeeping.
  document.addEventListener('strudel.log', (e) => {
    if (!mirror) return;
    const d = /** @type {CustomEvent} */ (e).detail;
    if (!d || !d.data || !d.data.hap) return;
    print('hap', [String(d.message ?? '').replace(/^\[hap\]\s*/, '')]);
  });

  return {
    print, clear,
    setFade, getFade: () => fadeS,
    setMirror, isMirror: () => mirror,
  };
}
