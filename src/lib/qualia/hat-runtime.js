// Hat tracking — the browser half. Samples the SHOWN camera picture (the
// #video element: the raw camera solo, dual cam's composite on a duo set) into
// a HAT_W × HAT_H canvas ~15×/s, runs the pure tracker from hat.js over it and
// publishes the result on the pose frame as `frame.hat`, in the same raw
// frame coords as frame.hands (so overlay.js places it with lmToCanvas and
// the tip-of-the-hat check compares like with like):
//   { seen, x, y, size, angle, major, minor, t, tipAt, tips }
// `tipAt` is the performance.now() of the last tip of the hat (-Infinity
// before the first), `tips` the session count.
//
// Cost: one 128×72 drawImage + getImageData and a flood fill per tick on the
// main thread (well under a millisecond); nothing runs until a colour is
// picked, and nothing at all while tracking is off.

import { HAT_W, HAT_H, HAT_TOL_DEFAULT, createHatTracker, createHatTipDetector, sampleHatColor } from './hat.js';

const TICK_MS = 66;

export const HAT_DEFAULTS = { on: false, color: null, tol: HAT_TOL_DEFAULT, tip: true, tipAction: 'none', glow: true };
export const HAT_TIP_ACTIONS = ['none', 'next', 'prev'];

export function createHatRuntime({ frame, getVideo, isPaused = () => false, onChange = () => {} } = {}) {
  const cfg = { ...HAT_DEFAULTS };
  const tracker = createHatTracker({ tol: cfg.tol });
  const tipDetector = createHatTipDetector();
  const tipCbs = [];
  let canvas = null, ctx = null;
  let timer = 0;
  let tips = 0, tipAt = -Infinity;
  let pendingPick = null;       // {x, y}: sample the next frame there

  frame.hat = null;

  function ensureCanvas() {
    if (ctx) return true;
    try {
      canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(HAT_W, HAT_H) : Object.assign(document.createElement('canvas'), { width: HAT_W, height: HAT_H });
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    } catch { ctx = null; }
    return !!ctx;
  }
  function grab() {
    const v = getVideo?.();
    if (!v || v.readyState < 2 || !v.videoWidth || !ensureCanvas()) return null;
    ctx.drawImage(v, 0, 0, HAT_W, HAT_H);
    return ctx.getImageData(0, 0, HAT_W, HAT_H).data;
  }
  function publish(s) {
    if (!s) { frame.hat = null; return; }
    const h = frame.hat || (frame.hat = {});
    h.seen = s.seen; h.x = s.x; h.y = s.y; h.size = s.size; h.angle = s.angle;
    h.major = s.major; h.minor = s.minor; h.t = s.t; h.tipAt = tipAt; h.tips = tips;
  }
  function tick() {
    if (!cfg.on) return;
    const rgba = grab();
    if (!rgba) return;
    const t = performance.now();
    if (pendingPick) {
      const c = sampleHatColor(rgba, HAT_W, HAT_H, pendingPick.x, pendingPick.y);
      const at = pendingPick;
      pendingPick = null;
      if (c) { cfg.color = c; tracker.setColor(c, at); onChange('color'); }
      else onChange('pick-failed');
    }
    if (!cfg.color) { publish(null); return; }
    publish(tracker.update(rgba, HAT_W, HAT_H, t));
  }
  function sync() {
    const want = cfg.on;
    if (want && !timer) timer = setInterval(tick, TICK_MS);
    if (!want && timer) { clearInterval(timer); timer = 0; frame.hat = null; tracker.reset(); }
  }

  /** Hands result (pose.onHands) → tip-of-the-hat detection. */
  function onHands(hands, t) {
    if (!cfg.on || !cfg.tip || isPaused()) { tipDetector.reset(); return; }
    const r = tipDetector.update(hands, frame.hat, t);
    if (r.fired) fireTip();
  }
  function fireTip() {
    tips++; tipAt = performance.now();
    if (frame.hat) { frame.hat.tipAt = tipAt; frame.hat.tips = tips; }
    for (const cb of tipCbs) { try { cb({ count: tips, action: cfg.tipAction }); } catch (err) { console.warn('[qualia] hat tip callback:', err); } }
    try { window.dispatchEvent(new CustomEvent('qualia:hat-tip', { detail: { count: tips } })); } catch {}
  }

  function configure(c = {}) {
    if (!c || typeof c !== 'object') return getConfig();
    if ('on' in c) cfg.on = !!c.on;
    if ('tol' in c && Number.isFinite(+c.tol)) { cfg.tol = Math.min(1, Math.max(0, +c.tol)); tracker.setTolerance(cfg.tol); }
    if ('tip' in c) cfg.tip = c.tip !== false;
    if ('glow' in c) cfg.glow = c.glow !== false;
    if ('tipAction' in c && HAT_TIP_ACTIONS.includes(c.tipAction)) cfg.tipAction = c.tipAction;
    if ('color' in c) {
      const k = c.color;
      cfg.color = k && Number.isFinite(+k.cr) && Number.isFinite(+k.cg) && Number.isFinite(+k.lum)
        ? { cr: +k.cr, cg: +k.cg, lum: +k.lum } : null;
      tracker.setColor(cfg.color);
    }
    sync();
    return getConfig();
  }
  function getConfig() { return { ...cfg, color: cfg.color ? { ...cfg.color } : null }; }

  return {
    configure, getConfig, onHands, fireTip,
    /** Set the hat's colour from the next frame at (x, y), raw frame coords 0..1. Turns tracking on. */
    pick(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      pendingPick = { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
      configure({ on: true });
      return true;
    },
    /** Hands are only needed for the tip gesture. */
    wantsHands: () => cfg.on && cfg.tip && !!cfg.color,
    onTip(cb) { if (typeof cb === 'function') tipCbs.push(cb); },
    count: () => tips,
    state: () => frame.hat,
    dispose() { clearInterval(timer); timer = 0; },
  };
}
