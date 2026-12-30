// API echo ("training mode") — a virtual console strip at the bottom of the
// stage that prints the `qualia.*` expression equivalent to each UI action
// as the performer makes it: move a slider → `qualia.set('thickness', 0.72)`,
// switch the quale → `qualia.quale('no_mans_land')`, toggle the walk →
// `qualia.cam.walk(true)`.
//
// Why: every UI control already routes through the same setters as the code
// API, but the PROGRAMMATIC names (quale ids, param ids, preset names) are
// invisible from the chrome. The echo makes the id ↔ control mapping
// learnable by doing — the console shows exactly what to type in Strudel or
// the JS console to reproduce the gesture, in copy-pasteable form (click a
// line to copy it). Values are formatted the way the docs teach them:
// single-quoted strings (imperative), numbers rounded.
//
// Cost model: everything is behind the enabled flag (default off, persisted);
// disabled, log() is a boolean check. Enabled, a slider drag coalesces into
// ONE re-textContent per event via per-key line reuse — no layout churn, no
// per-frame work, nothing on the render/audio paths.

import { getBool, setBool, getNum, setRaw } from './prefs.js';

const KEY = 'voidstar.qualia.echo';
const TETHER_KEY = 'voidstar.qualia.echo.tether';
const TETHER_ZEN_KEY = 'voidstar.qualia.echo.tetherZen';
const TETHER_FADE_KEY = 'voidstar.qualia.echo.tetherFade';
const MAX_LINES = 3;
const IDLE_FADE_MS = 8000;   // strip dims after a quiet spell
const BURST_MAX = 16;        // a burst (code mode) can show this many lines at once
const BURST_TTL_MS = 30000;  // burst shown with training mode OFF clears after this
// Each tether transmission fades out this many seconds after it last changed
// (persisted; 0 = never — lines stay until newer ones push them off).
export const TETHER_FADE_DEFAULT_S = 25;
const TETHER_FADE_MAX_S = 600;
const TETHER_FADE_OUT_MS = 1500; // opacity ramp before the line is removed (matches CSS)

/** Format a JS value the way the docs write it: numbers rounded to ≤3
 *  decimals, strings single-quoted, booleans/others literal. */
export function fmtVal(v) {
  if (typeof v === 'number') {
    const r = Math.round(v * 1000) / 1000;
    return String(r);
  }
  if (typeof v === 'string') return `'${v.replace(/'/g, "\\'")}'`;
  return String(v);
}

export function createEcho() {
  const strip = document.getElementById('api-echo');
  let enabled = getBool(KEY, false);
  // Tether echo (tether-echo.js): the phone remote's commands print as
  // "tether transmission" lines with their code — its own toggle, shown
  // whether or not training mode is on.
  let tetherOn = getBool(TETHER_KEY, false);
  // Keep transmissions visible in zen mode (CSS: #api-echo.zen.zen-tether).
  let tetherZen = getBool(TETHER_ZEN_KEY, false);
  strip?.classList.toggle('zen-tether', tetherZen);
  let tetherFadeS = getNum(TETHER_FADE_KEY, TETHER_FADE_DEFAULT_S, 0, TETHER_FADE_MAX_S);
  let hushDepth = 0;
  /** @type {{key: string, el: HTMLElement, tether?: boolean, t?: any}[]} newest last */
  const lines = [];
  let fadeT = null;
  // A burst is a block of lines printed together (live-coding mode's
  // enter/exit), shown even with training mode off so the audience sees the
  // calls. `burstOn` keeps the strip visible and every line full-strength;
  // the next ordinary log ends it and trims back to MAX_LINES.
  let burstOn = false;
  let burstT = null;

  function applyVisibility() {
    const show = enabled || burstOn || (tetherOn && lines.some(l => l.tether));
    if (strip) strip.style.display = show && lines.length ? '' : 'none';
  }

  function makeLine(expr) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = expr.startsWith('//') ? 'api-echo-line note' : 'api-echo-line';
    el.title = 'click to copy';
    el.textContent = expr;
    el.addEventListener('click', () => {
      try { navigator.clipboard?.writeText(el.textContent || ''); } catch {}
      el.classList.add('copied');
      setTimeout(() => el.classList.remove('copied'), 600);
    });
    return el;
  }

  function clearLines() {
    for (const l of lines) l.el.remove();
    lines.length = 0;
  }

  function endBurst() {
    if (burstT) { clearTimeout(burstT); burstT = null; }
    if (!burstOn) return;
    burstOn = false;
    strip?.classList.remove('burst');
    if (!enabled) clearLines();
  }

  function poke() {
    if (!strip) return;
    strip.classList.remove('idle');
    if (fadeT) clearTimeout(fadeT);
    fadeT = setTimeout(() => strip.classList.add('idle'), IDLE_FADE_MS);
  }

  /**
   * Print one expression. `key` groups successive updates of the same
   * control (e.g. a slider drag) into a single line that updates in place;
   * defaults to the function path (text before the first paren).
   */
  function log(expr, key) {
    if (!enabled || !strip || hushDepth) return;
    if (burstOn) endBurst();
    const k = key || expr.slice(0, expr.indexOf('(') + 1 || expr.length);
    const last = lines[lines.length - 1];
    if (last && last.key === k) {
      last.el.textContent = expr;
    } else {
      const el = makeLine(expr);
      strip.appendChild(el);
      lines.push({ key: k, el });
      while (lines.length > MAX_LINES) {
        const dead = lines.shift();
        dead.el.remove();
      }
    }
    applyVisibility();
    poke();
  }

  /**
   * Print a block of expressions at once, replacing whatever is on the
   * strip — shown even with training mode off (this is the on-stage
   * "here's what just happened" for live-coding mode). Every line stays
   * full-strength until the next ordinary log. With training mode off the
   * block clears itself after BURST_TTL_MS.
   */
  function burst(exprs) {
    if (!strip || !exprs?.length) return;
    if (burstT) { clearTimeout(burstT); burstT = null; }
    clearLines();
    for (const expr of exprs.slice(-BURST_MAX)) {
      const el = makeLine(expr);
      strip.appendChild(el);
      lines.push({ key: `burst:${lines.length}`, el });
    }
    burstOn = true;
    strip.classList.add('burst');
    if (!enabled) {
      burstT = setTimeout(() => { burstT = null; endBurst(); applyVisibility(); }, BURST_TTL_MS);
    }
    applyVisibility();
    poke();
  }

  function pushLine(k, el, extra) {
    strip.appendChild(el);
    lines.push({ key: k, el, ...extra });
    while (lines.length > MAX_LINES) {
      const dead = lines.shift();
      dead.el.remove();
    }
  }

  /** (Re)arm one tether line's fade: after tetherFadeS it dims to nothing
   *  (CSS .fading), then leaves the strip. An update to the line (slider
   *  drag) re-arms it, so it fades a fade-time after the LAST change. */
  function armTetherFade(entry) {
    if (entry.t) { clearTimeout(entry.t); entry.t = null; }
    entry.el.classList.remove('fading');
    if (!(tetherFadeS > 0)) return;
    entry.t = setTimeout(() => {
      entry.el.classList.add('fading');
      entry.t = setTimeout(() => {
        entry.t = null;
        const i = lines.indexOf(entry);
        if (i < 0) return;
        entry.el.remove();
        lines.splice(i, 1);
        applyVisibility();
      }, TETHER_FADE_OUT_MS);
    }, tetherFadeS * 1000);
  }

  function dropTetherLines() {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].tether) { lines[i].el.remove(); lines.splice(i, 1); }
    }
  }

  function fillTransmission(el, label, code) {
    el.replaceChildren();
    const head = document.createElement('span');
    head.className = 'tx-head';
    head.textContent = `⌁ tether transmission: ${label}`;
    el.appendChild(head);
    if (code) {
      const c = document.createElement('span');
      c.className = 'tx-code';
      c.textContent = code;
      el.appendChild(c);
    }
    el.dataset.copy = code || '';
    el.title = code ? 'click to copy the code' : 'no code equivalent';
  }

  /**
   * Print one tether transmission: a headline (`label`, plain words) plus
   * the equivalent code. Successive transmissions with the same `key`
   * rewrite one line (a slider drag). Click copies the code.
   */
  function transmit(label, code, key) {
    if (!tetherOn || !strip) return;
    if (burstOn) endBurst();
    const k = key || `tether:${label}`;
    const last = lines[lines.length - 1];
    let entry;
    if (last && last.key === k) {
      fillTransmission(last.el, label, code);
      entry = last;
    } else {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'api-echo-line tether';
      fillTransmission(el, label, code);
      el.addEventListener('click', () => {
        const txt = el.dataset.copy;
        if (!txt) return;
        try { navigator.clipboard?.writeText(txt); } catch {}
        el.classList.add('copied');
        setTimeout(() => el.classList.remove('copied'), 600);
      });
      pushLine(k, el, { tether: true });
      entry = lines[lines.length - 1];
    }
    // Each transmission fades out on its own clock (training mode or not).
    armTetherFade(entry);
    applyVisibility();
    poke();
  }

  /** Run fn with ordinary log() lines suppressed (only while tether echo is
   *  on) — a tether command's transmission replaces its training line. */
  function hush(fn) {
    if (!tetherOn) return fn();
    hushDepth++;
    try { return fn(); } finally { hushDepth--; }
  }

  function setTetherEnabled(on) {
    tetherOn = !!on;
    setBool(TETHER_KEY, tetherOn);
    if (tetherOn) transmit('echo on', 'qualia.tetherEcho(true)', 'tether:echo');
    else { dropTetherLines(); applyVisibility(); }
    return tetherOn;
  }

  function setTetherZen(on) {
    tetherZen = !!on;
    setBool(TETHER_ZEN_KEY, tetherZen);
    strip?.classList.toggle('zen-tether', tetherZen);
    return tetherZen;
  }

  /** Seconds before each tether transmission fades out (0 = never).
   *  Re-arms the lines already on the strip with the new time. */
  function setTetherFade(sec) {
    const v = Number(sec);
    tetherFadeS = Number.isFinite(v) ? Math.max(0, Math.min(TETHER_FADE_MAX_S, v)) : TETHER_FADE_DEFAULT_S;
    setRaw(TETHER_FADE_KEY, tetherFadeS);
    for (const l of lines) if (l.tether) armTetherFade(l);
    return tetherFadeS;
  }

  function setEnabled(on) {
    enabled = !!on;
    setBool(KEY, enabled);
    endBurst();
    if (enabled) log("qualia.echo(true)  // training mode — UI actions echo their API call");
    else clearLines();
    applyVisibility();
    return enabled;
  }

  applyVisibility();
  return {
    log, burst, setEnabled, isEnabled: () => enabled,
    transmit, hush, setTetherEnabled, isTetherEnabled: () => tetherOn,
    setTetherZen, isTetherZen: () => tetherZen,
    setTetherFade, getTetherFade: () => tetherFadeS,
  };
}
