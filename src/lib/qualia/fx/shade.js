// Shade — runs a pasted shader fragment, and hands it to the music and the body.
//
// A fragment is a piece of shader code as it is found on Shadertoy, GLSL
// Sandbox or in The Book of Shaders: pasted in, compiled, kept in a library
// under a name. Shade is the quale that runs one. (See docs/shade-quale.md.)
//
// What drives a fragment, none of it needing a line of the fragment edited:
//   speed      → the fragment's clock (iTime is integrated, so audio can surge
//                it and it never jumps)
//   orbit      → iMouse, which most 3D fragments use as their camera: the
//                performer's sway, head or hands look around the scene
//   zoom / spin / mirror → the pixel the fragment is asked about
//   hue / gain → what it answers
//   k1…k8      → the fragment's OWN constants, picked in the panel and
//                rewritten to read a uniform; each may be routed from any
//                audio / pose / crowd channel
//   iChannel0…3 → generated noise, the live spectrum + waveform, the camera
//
// What keeps it from hurting a set (the fragment is somebody else's code, of
// unknown cost):
//   · it is built off the main thread's back (makeBuilder: never a blocking
//     status query), and the fragment on stage stays until the next is ready;
//   · it is drawn into a target a fraction of the canvas's size, which the
//     governor sets to what this machine holds at 30 fps;
//   · a fragment that took the page or the GL context down is marked, in
//     localStorage and at once, and is not loaded by itself again. Core
//     rebuilds this quale 250 ms after a lost context: without the mark that
//     would load the culprit straight back.
// create() throws only if the built-in cannot be built — a broken platform,
// for which core's fallback to the last working quale is the right answer. A
// pasted fragment that fails stays a message in the panel.

import { makeBuilder } from './guardian/engine.js';
import { getVideoEl } from '../video.js';
import { CHANNEL_IDS } from '../modulation.js';
import * as gdrive from '../gdrive.js';
import { assemble, detectDialect, parseLog, describeErrors, KNOB_SLOTS } from './shade/dialect.js';
import { applyKnobs, cleanKnobs, knobValue, restOf } from './shade/knobs.js';
import { makeGovernor, START_LEVEL, DETAILS } from './shade/governor.js';
import { marks, listFragments, putFragment, deleteFragment, cleanRecord, cleanName } from './shade/store.js';
import { BUILTIN } from './shade/builtin.js';
import { buildPanel } from './shade/panel.js';

const ID = 'shade';
const K_IDS = Array.from({ length: KNOB_SLOTS }, (_, i) => `k${i + 1}`);
const MIRRORS = ['off', 'x', 'quad', 'kaleido'];
const ORBITS = ['sway', 'head', 'hands', 'drift', 'off'];
const CHANNEL_SET = new Set(CHANNEL_IDS);
const isChannel = (id) => CHANNEL_SET.has(id);

// A fragment's first frames, during which the "loading" mark stands. They are
// counted when the GPU says it has finished them (a fence), not when they were
// asked for: a GPU that has hung on a fragment takes draw calls all the same.
const PROBATION_FRAMES = 8;
const PROVEN_MS = 60_000;           // clean running after which one lost context is forgiven
const SETTLED_MS = 15_000;          // running after which the governor's level is worth keeping
const AUDIO_W = 512;

// Set while a Shade instance is up: lets a fragment added from elsewhere (the
// Drive browser in the qualem card) show in its library at once.
let refreshLibrary = null;

// The command log (api echo): page-init hands in a printer so picking a
// fragment in the panel shows the qualia.shade(…) call that does the same.
let echoPick = null;
/** @param {((name: string) => void) | null} fn  called with the picked name ('' = the built-in) */
export function setShadeEcho(fn) { echoPick = typeof fn === 'function' ? fn : null; }

/**
 * Add a fragment document (a file's or Drive's JSON) to the library. It is
 * not run: the performer picks it. Resolves the name it was kept under, or ''.
 */
export async function addFragmentToLibrary(raw) {
  const rec = cleanRecord(raw, isChannel);
  if (!rec) return '';
  if (!(await putFragment(rec))) return '';
  marks().unprove(rec.name);        // (it may be other code than what ran under this name)
  try { refreshLibrary?.(rec); } catch { /* the panel is not up */ }
  return rec.name;
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @type {import('../types.js').QFXModule} */
export default {
  id: ID,
  name: 'Shade',
  contextType: 'webgl2',
  // Shade sets its own internal resolution (the governor); a denser canvas
  // would only be more pixels to stretch a smaller picture over.
  maxDpr: 1.0,

  params: [
    // The library entry on stage ('' = the built-in). Hidden in the panel (the
    // library list stands for it); here so a look, a qualem or a pattern can
    // name a fragment: quale("shade") with qset("fragment", "seascape").
    { id: 'fragment', label: 'fragment', type: 'text', placeholder: '(built-in)', default: '' },
    { id: 'speed', label: 'speed', type: 'range', min: 0, max: 4, step: 0.01, default: 1.0,
      modulators: [
        { source: 'audio.bass',      mode: 'mul', amount: 0.40 },
        { source: 'audio.beatPulse', mode: 'mul', amount: 0.80 },
      ] },
    { id: 'orbitSource', label: 'orbit by', type: 'select', options: ORBITS, default: 'sway' },
    { id: 'orbit', label: 'orbit', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5 },
    { id: 'zoom', label: 'zoom', type: 'range', min: 0.25, max: 4, step: 0.01, default: 1.0,
      modulators: [
        { source: 'audio.beatPulse',       mode: 'mul', amount: 0.06 },
        { source: 'pose.rel.shoulderSpan', mode: 'mul', amount: 0.35 },
      ] },
    { id: 'spin', label: 'spin', type: 'range', min: -1, max: 1, step: 0.01, default: 0 },
    { id: 'mirror', label: 'mirror', type: 'select', options: MIRRORS, default: 'off' },
    { id: 'hue', label: 'hue', type: 'range', min: 0, max: 1, step: 0.005, default: 0 },
    { id: 'gain', label: 'gain', type: 'range', min: 0, max: 2, step: 0.01, default: 1.0,
      modulators: [
        { source: 'audio.beatPulse', mode: 'mul', amount: 0.20 },
      ] },
    { id: 'detail', label: 'detail', type: 'select', options: DETAILS, default: 'auto' },
    // The knob slots. Each stands for one of the fragment's own constants (the
    // panel shows its name), 0…1 across the range set for it; 0.5 is the value
    // the fragment was written with, until a range is changed.
    ...K_IDS.map((id) => ({ id, label: id, type: 'range', min: 0, max: 1, step: 0.001, default: 0.5 })),
    { id: 'reactivity',     label: 'reactivity',      type: 'range', min: 0, max: 2, step: 0.05, default: 1.0 },
    { id: 'poseReactivity', label: 'pose reactivity', type: 'range', min: 0, max: 2, step: 0.05, default: 1.0 },
  ],

  // The controls around the fragment, never the fragment or its knobs: those
  // belong to the fragment and stay when the look is reset.
  presets: {
    default: { speed: 1.0, orbitSource: 'sway', orbit: 0.5, zoom: 1.0, spin: 0, mirror: 'off', hue: 0, gain: 1.0, detail: 'auto', reactivity: 1.0, poseReactivity: 1.0 },
    still:   { speed: 0.35, orbit: 0.25, spin: 0, mirror: 'off' },
    kaleido: { mirror: 'kaleido', spin: 0.15, zoom: 1.2 },
    mirror:  { mirror: 'x', spin: 0 },
  },

  autoPhase: {
    steps: [
      { mirror: 'off',     spin: 0,     hue: 0 },
      { mirror: 'x',       spin: 0,     hue: 0.08 },
      { mirror: 'kaleido', spin: 0.12,  hue: 0.5 },
      { mirror: 'quad',    spin: -0.06, hue: 0.8 },
    ],
  },

  async create(canvas, { gl, paramsContainer, panel: rows }) {
    const M = marks();
    // A fragment that was still on its first frames when the page last went
    // away took it down: it is suspect from here on.
    const stale = M.takeStale();

    let disposed = false;
    let lost = false;
    const builder = makeBuilder(gl, { tag: 'shade', quiet: true, attribs: ['aPos'] });

    // ── Geometry: one triangle over the whole picture ──────────────────────
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    // ── What the channels can hold ─────────────────────────────────────────
    function texture(w, h, internal, format, data, { repeat = false, mips = false } = {}) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.UNSIGNED_BYTE, data);
      if (mips) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      return t;
    }
    // Noise, 256²: the green and alpha channels are the red and blue ones
    // moved by (37, 17) — the layout a great many fragments' value-noise
    // functions count on to fetch two layers of a lattice in one read.
    const N = 256;
    const noise = new Uint8Array(N * N * 4);
    {
      const rnd = mulberry(0x51ade);
      for (let i = 0; i < N * N; i++) { noise[i * 4] = rnd() * 256; noise[i * 4 + 2] = rnd() * 256; }
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const from = (((y + 17) & 255) * N + ((x + 37) & 255)) * 4, to = (y * N + x) * 4;
        noise[to + 1] = noise[from]; noise[to + 3] = noise[from + 2];
      }
    }
    const grey = new Uint8Array(N * N * 4);
    {
      const rnd = mulberry(0x9e3779);
      for (let i = 0; i < N * N; i++) { const v = rnd() * 256; grey[i * 4] = grey[i * 4 + 1] = grey[i * 4 + 2] = v; grey[i * 4 + 3] = 255; }
    }
    const audioBytes = new Uint8Array(AUDIO_W * 2).fill(0);
    audioBytes.fill(128, AUDIO_W);                   // (a silent waveform sits in the middle)
    const TEX = {
      noise:  texture(N, N, gl.RGBA, gl.RGBA, noise, { repeat: true, mips: true }),
      grey:   texture(N, N, gl.RGBA, gl.RGBA, grey, { repeat: true, mips: true }),
      audio:  texture(AUDIO_W, 2, gl.R8, gl.RED, audioBytes),
      camera: texture(1, 1, gl.RGBA, gl.RGBA, new Uint8Array([0, 0, 0, 255])),
      none:   texture(1, 1, gl.RGBA, gl.RGBA, new Uint8Array([0, 0, 0, 255])),
    };
    const SIZE = { noise: [N, N], grey: [N, N], audio: [AUDIO_W, 2], camera: [1, 1], none: [1, 1] };
    const chanRes = new Float32Array(12);
    const chanTime = new Float32Array(4);
    let wantsAudio = false, wantsCamera = false;

    // ── The target the fragment is drawn into ──────────────────────────────
    const target = gl.createTexture();
    const fbo = gl.createFramebuffer();
    let TW = 0, TH = 0;
    function sizeTarget(w, h) {
      TW = w; TH = h;
      gl.bindTexture(gl.TEXTURE_2D, target);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    sizeTarget(16, 16);

    // ── What is on stage, and what is being built ──────────────────────────
    // `rec` is a working copy (ranges, routes and channels changed in the panel
    // land there, and are kept only by "save"); `from` is the record it came from.
    /** @type {null | { key: string, prog: WebGLProgram, L: Object, T: Object, rec: Object, from: Object, dialect: string, knobs: Array, frames: number, done: number, fence: WebGLSync|null, cleanMs: number, proven: boolean, cleared: boolean }} */
    let live = null;
    /** @type {null | Object} */
    let pend = null;
    let seq = 0;
    let W = canvas.width || 1, H = canvas.height || 1;
    const governor = makeGovernor({ target: 30 });
    let detail = 'auto';

    // Frame state, written by update() and read by render().
    const S = {
      time: 0, dt: 0, wall: 0, frame: 0, fps: 60, angle: 0,
      zoom: 1, mirror: 0, hue: 0, gain: 1,
      mx: 0.5, my: 0.5, mouseOn: 0,
      bass: 0, mids: 0, highs: 0, total: 0, rms: 0, pitch: 0, motion: 0,
      beatOn: 0, beat: 0, midsOn: 0, midsP: 0, highsOn: 0, highsP: 0,
      head: new Float32Array(3), wl: new Float32Array(3), wr: new Float32Array(3),
      crowd: new Float32Array(4),
      year: 0, month: 0, day: 0, dayAt: 0, secAt: 0,
    };
    const kv = new Float32Array(KNOB_SLOTS);
    {
      const d = new Date();
      S.year = d.getFullYear(); S.month = d.getMonth(); S.day = d.getDate();
      S.secAt = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000;
      S.dayAt = performance.now();
    }

    // ── The library ────────────────────────────────────────────────────────
    const lib = new Map();
    const libReady = listFragments().then((all) => {
      for (const raw of all) { const r = cleanRecord(raw, isChannel); if (r) lib.set(r.name, r); }
    });
    const libNames = () => [...lib.keys()].sort((a, b) => a.localeCompare(b));
    const suspectNames = () => libNames().filter((n) => M.isSuspect(n));

    // ── Building ───────────────────────────────────────────────────────────
    function uniformTable(prog) {
      const L = Object.create(null), T = Object.create(null);
      const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const info = gl.getActiveUniform(prog, i);
        if (!info) continue;
        const name = info.name.replace(/\[0\]$/, '');
        L[name] = gl.getUniformLocation(prog, info.name);
        T[name] = info.type;
      }
      return { L, T };
    }

    /**
     * Build a fragment; when it is ready it takes the stage. Resolves
     * { ok, message, knobs }. The fragment on stage is not touched until then.
     */
    function request(rec, { noKnobs = false, note = '' } = {}) {
      if (disposed) return Promise.resolve({ ok: false, message: '', knobs: [] });
      // (one build at a time: a newer request takes the older one's place, without a word)
      if (pend) { const old = pend; pend = null; builder.drop(old.key); old.done({ ok: false, message: '', knobs: old.rec.knobs }); }
      const { dialect, why } = detectDialect(rec.source);
      if (!dialect) return Promise.resolve({ ok: false, message: why, knobs: [] });
      const knobs = noKnobs ? [] : cleanKnobs(rec.source, rec.knobs, isChannel);
      const applied = applyKnobs(rec.source, knobs);
      const asm = assemble({ source: applied.source, common: rec.common, dialect });
      const key = `f${++seq}`;
      builder.add(key, asm.vert, asm.frag);
      return new Promise((done) => {
        pend = { key, rec, dialect, knobs, map: asm.map, noKnobs, note, done };
      });
    }

    function adopt(p, e) {
      const { L, T } = uniformTable(e.prog);
      gl.useProgram(e.prog);
      for (let i = 0; i < 4; i++) gl.uniform1i(L[`iChannel${i}`], i);
      gl.useProgram(null);
      const old = live;
      for (const k of p.knobs) {
        for (const r of k.routes) r.gain = r.source.startsWith('audio.') ? 1 : r.source.startsWith('pose.') ? 2 : 0;
      }
      live = { key: p.key, prog: e.prog, L, T, rec: { ...p.rec }, from: p.rec, dialect: p.dialect, knobs: p.knobs, frames: 0, done: 0, fence: null, cleanMs: 0, proven: M.isProven(p.rec.name), cleared: !p.rec.name };
      if (old) {
        builder.drop(old.key);
        if (old.fence) gl.deleteSync(old.fence);
        if (old.rec.name && old.rec.name !== p.rec.name) M.endLoad(old.rec.name);
      }
      applyChannels(p.rec.channels);
      governor.reset(Number.isInteger(p.rec.level) ? p.rec.level : START_LEVEL);
      S.frame = 0;
      if (p.rec.name) M.beginLoad(p.rec.name);
      nameRows();
      showDetail();
    }

    /** The size the fragment is drawn at, told in the panel (on change, not per frame). */
    function showDetail() {
      const s = governor.scale;
      ui.setMeter(`drawn at ${Math.round(s * 100)}% · ${Math.max(16, Math.min(W, Math.round(W * s)))} × ${Math.max(16, Math.min(H, Math.round(H * s)))}${governor.pinned ? '' : ' · auto'}`);
    }

    function applyChannels(channels) {
      if (!live) return;
      live.rec.channels = channels;
      wantsAudio = channels.includes('audio');
      wantsCamera = channels.includes('camera');
    }

    /** Ranges and routes changed in the panel: the program is the same. */
    function retune(knobs, channels) {
      if (!live) return;
      const clean = cleanKnobs(live.rec.source, knobs, isChannel);
      for (const k of live.knobs) {
        const c = clean.find((x) => x.name === k.name);
        if (!c) continue;
        k.min = c.min; k.max = c.max;
        k.routes = c.routes.map((r) => ({ ...r, gain: r.source.startsWith('audio.') ? 1 : r.source.startsWith('pose.') ? 2 : 0 }));
      }
      live.rec.knobs = live.knobs.map(({ name, kind, value, slot, min, max, routes }) => ({ name, kind, value, slot, min, max, routes: routes.map(({ source, amount }) => ({ source, amount })) }));
      if (Array.isArray(channels)) applyChannels(channels.slice(0, 4));
    }

    /** The knob slots' rows in the auto panel: named after what they move, or hidden. */
    function nameRows() {
      if (!rows) return;
      rows.setHidden('fragment', true);
      for (let s = 0; s < KNOB_SLOTS; s++) {
        const k = live?.knobs.find((x) => x.slot === s);
        rows.setHidden(K_IDS[s], !k);
        rows.relabel(K_IDS[s], k ? `${K_IDS[s]} · ${k.name}` : K_IDS[s]);
      }
    }

    function drawProgram(P, w, h) {
      const L = P.L, T = P.T;
      gl.useProgram(P.prog);
      const mx = S.mx * w, my = S.my * h;
      if (P.dialect === 'shadertoy') {
        gl.uniform3f(L.iResolution, w, h, 1);
        gl.uniform1f(L.iTime, S.time);
        gl.uniform1f(L.iTimeDelta, S.dt);
        gl.uniform1i(L.iFrame, S.frame);
        gl.uniform1f(L.iFrameRate, S.fps);
        if (S.mouseOn) gl.uniform4f(L.iMouse, mx, my, mx, -my); else gl.uniform4f(L.iMouse, 0, 0, 0, 0);
        gl.uniform4f(L.iDate, S.year, S.month, S.day, (S.secAt + (performance.now() - S.dayAt) / 1000) % 86400);
        gl.uniform1f(L.iSampleRate, 44100);
        gl.uniform3fv(L.iChannelResolution, chanRes);
        gl.uniform1fv(L.iChannelTime, chanTime);
      } else {
        // GLSL Sandbox names, and The Book of Shaders'. A fragment declares
        // them itself, so each is set by the type it was declared with.
        gl.uniform2f(L.qRes, w, h);
        gl.uniform2f(L.qAspect, w / h, 1);
        if (T.resolution === gl.FLOAT_VEC3) gl.uniform3f(L.resolution, w, h, 1); else gl.uniform2f(L.resolution, w, h);
        if (T.u_resolution === gl.FLOAT_VEC3) gl.uniform3f(L.u_resolution, w, h, 1); else gl.uniform2f(L.u_resolution, w, h);
        gl.uniform1f(L.time, S.time);
        gl.uniform1f(L.u_time, S.time);
        if (S.mouseOn) { gl.uniform2f(L.mouse, S.mx, S.my); gl.uniform2f(L.u_mouse, mx, my); }
        else { gl.uniform2f(L.mouse, 0.5, 0.5); gl.uniform2f(L.u_mouse, 0, 0); }
      }
      gl.uniform4f(L.qBands, S.bass, S.mids, S.highs, S.total);
      gl.uniform2f(L.qBeat, S.beatOn, S.beat);
      gl.uniform2f(L.qMids, S.midsOn, S.midsP);
      gl.uniform2f(L.qHighs, S.highsOn, S.highsP);
      gl.uniform1f(L.qRms, S.rms);
      gl.uniform1f(L.qPitch, S.pitch);
      gl.uniform3fv(L.qHead, S.head);
      gl.uniform3fv(L.qWristL, S.wl);
      gl.uniform3fv(L.qWristR, S.wr);
      gl.uniform1f(L.qMotion, S.motion);
      gl.uniform4fv(L.qCrowd, S.crowd);
      gl.uniform1fv(L.qK, kv);
      gl.uniform4f(L.qView, S.zoom, S.angle, S.mirror, 0);
      gl.uniform4f(L.qGrade, S.hue, S.gain, 0, 0);
      const ch = P.rec.channels;
      for (let i = 0; i < 4; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, TEX[ch[i]] || TEX.none);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    /** Move whatever is being built along. Runs on the browser's own frames,
     *  so a fragment builds while the stage is paused or capped. */
    function tickBuild() {
      if (disposed || lost) return;
      builder.pump();
      if (!pend) return;
      const e = builder.get(pend.key);
      if (!e) return;
      if (e.state === 'failed') {
        const p = pend;
        pend = null;
        const errors = parseLog(e.log, p.map);
        builder.drop(p.key);
        if (!p.noKnobs && p.knobs.length) {
          // The scan is a reading of the text, not a compiler. Build it as it
          // was written, and say the knobs are what did not work.
          request(p.rec, { noKnobs: true, note: `it does not build with its knobs handed over (${describeErrors(errors, 1)}): running it as written` }).then(p.done);
          return;
        }
        p.done({ ok: false, message: describeErrors(errors), knobs: p.rec.knobs });
        return;
      }
      if (e.state !== 'ready') return;
      if (!e.warm) {
        // Its first draw, spent on one pixel before it is shown.
        builder.warm(e, () => {
          const probe = { prog: e.prog, ...uniformTable(e.prog), rec: pend.rec, dialect: pend.dialect };
          gl.useProgram(e.prog);
          for (let i = 0; i < 4; i++) gl.uniform1i(probe.L[`iChannel${i}`], i);
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.viewport(0, 0, 1, 1);
          drawProgram(probe, TW, TH);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        });
        return;
      }
      if (e.warm !== 2) return;
      const p = pend;
      pend = null;
      adopt(p, e);
      const what = p.rec === BUILTIN ? 'built-in' : p.rec.name ? `"${p.rec.name}"` : 'draft (not saved)';
      const told = p.noKnobs && p.note ? p.note : `${what} · ${p.dialect}${p.knobs.length ? ` · ${p.knobs.length} knob${p.knobs.length > 1 ? 's' : ''}` : ''}`;
      p.done({ ok: !(p.noKnobs && p.note), message: told, knobs: p.knobs.map(({ name, kind, value, slot, min, max, routes }) => ({ name, kind, value, slot, min, max, routes: routes.map(({ source, amount }) => ({ source, amount })) })) });
    }

    // The browser's frames, watched on the side: they move the build along,
    // and they are what tells a GPU short of time from a frame cap.
    let rafId = 0, rafLast = 0, drewSince = false;
    const stepBuild = () => { try { tickBuild(); } catch (err) { console.warn('[qualia] shade: build step failed', err); } };
    const onFrame = (now) => {
      if (disposed) return;
      rafId = requestAnimationFrame(onFrame);
      if (rafLast && governor.frame(now - rafLast, drewSince, document.hidden || !live || !!pend)) showDetail();
      drewSince = false;
      rafLast = now;
      stepBuild();
    };
    // This window's frames stop while it is covered (the stage then lives in
    // the output window, which drives core). A build must not wait for them.
    const buildTimer = setInterval(() => { if (pend) stepBuild(); }, 120);

    // ── The GL context going away ──────────────────────────────────────────
    // Core rebuilds this quale on a new canvas a quarter of a second from now.
    // Whether the fragment on stage may come back with it is decided here, at
    // once, where it cannot be lost.
    const onLost = () => {
      lost = true;
      const name = live?.rec.name;
      if (name && M.contextLost(name, Date.now())) console.warn(`[qualia] shade: the GL context was lost under "${name}"; it will not be loaded by itself again`);
      // A build in flight cannot finish on a dead context: answer it now. If
      // that was the built-in, create() throws, which is what core's recovery
      // expects of a quale that could not start (it retries on a new canvas).
      if (pend) { const p = pend; pend = null; p.done({ ok: false, message: 'the graphics context was lost', knobs: p.rec.knobs || [] }); }
    };
    function stopTicking() {
      if (rafId) cancelAnimationFrame(rafId);
      clearInterval(buildTimer);
      rafId = 0;
    }
    canvas.addEventListener('webglcontextlost', onLost);

    // ── The panel ──────────────────────────────────────────────────────────
    let wantName = null;           // the `fragment` param as last acted on (null: not yet read)
    let rawName = null, want = '';  // the param as written, and as a name
    let reload = false;            // the performer picked an entry: load it even if the param already names it
    let loadSeq = 0;
    let lastParams = null;         // field.params as update() last saw them
    let ready = false;             // the built-in is up: the panel may ask for builds
    const notYet = (d) => ({ ok: false, message: 'still starting — try again in a moment', knobs: d.knobs });
    const setParam = (id, v) => { try { globalThis.qualia?.setParam?.(ID, id, v); } catch { /* no panel to write to */ } };

    const ui = buildPanel({
      container: paramsContainer,
      channelIds: CHANNEL_IDS,
      on: {
        // (the same text built again, a knob ticked: it keeps the size it has
        // earned; other text starts at the cautious one)
        compile: (d) => (ready ? request({ ...d, name: '', level: live && d.source === live.rec.source ? governor.level : null, k: [] }) : notYet(d)),
        retune,
        async save(d) {
          if (!ready) return notYet(d);
          const rec = cleanRecord({ ...d, level: governor.level, k: K_IDS.map((id) => lastParams?.[id] ?? null), addedAt: lib.get(d.name)?.addedAt }, isChannel);
          if (!rec) return { ok: false, message: detectDialect(d.source).why || 'nothing to save' };
          // New code under an old name starts without the old code's record.
          const was = lib.get(rec.name);
          if (was && (was.source !== rec.source || was.common !== rec.common)) M.unprove(rec.name);
          const res = await request(rec);
          if (!res.ok) return res;
          rec.knobs = res.knobs;
          if (!(await putFragment(rec))) return { ok: false, message: 'compiled, but the library could not be written (storage full or blocked)', knobs: res.knobs };
          M.clearSuspect(rec.name);
          lib.set(rec.name, rec);
          wantName = rec.name;
          setParam('fragment', rec.name);
          ui.setLibrary(libNames(), rec.name, suspectNames());
          return { ok: true, message: `saved "${rec.name}"`, knobs: res.knobs };
        },
        pick(name) {
          reload = true;
          setParam('fragment', name);
          try { echoPick?.(name); } catch { /* the log is a nicety */ }
        },
        async remove(name) {
          await deleteFragment(name);
          lib.delete(name);
          M.forget(name);
          if ((lastParams?.fragment ?? '') === name) setParam('fragment', '');
          ui.setLibrary(libNames(), lastParams?.fragment ?? '', suspectNames());
          ui.setStatus(`deleted "${name}"`);
        },
        retry(name) {
          M.clearSuspect(name);
          ui.setLibrary(libNames(), name, suspectNames());
          reload = true;
          setParam('fragment', name);
        },
        exportDraft(d) {
          const rec = cleanRecord({ ...d, name: d.name || 'fragment' }, isChannel);
          if (!rec) { ui.setStatus('nothing to export', 'error'); return; }
          const url = URL.createObjectURL(new Blob([JSON.stringify(rec, null, 1)], { type: 'application/json' }));
          const a = document.createElement('a');
          a.href = url; a.download = `${gdrive.safeName(rec.name, 'fragment')}.fragment.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
        },
        async importFile(file) {
          try {
            if (file.size > 2_000_000) return 'that file is too large to be a fragment';
            const name = await addFragmentToLibrary(JSON.parse(await file.text()));
            return name ? `added "${name}" to the library — pick it to run it` : 'not a fragment file';
          } catch { return 'not a fragment file'; }
        },
        async driveSave() {
          try { await gdrive.ensureAccess(); } catch { return 'connect Drive first (qualem card)'; }
          let n = 0;
          for (const rec of lib.values()) {
            try { await gdrive.saveJson('fragments', `${gdrive.safeName(rec.name, 'fragment')}.json`, rec); n++; }
            catch (err) { console.warn('[qualia] shade: drive save failed', rec.name, err); }
          }
          return n ? `saved ${n} fragment${n > 1 ? 's' : ''}` : 'no saved fragments yet';
        },
        async driveLoad() {
          let files;
          try { files = await gdrive.listFiles('fragments'); } catch { return 'connect Drive first (qualem card)'; }
          if (!files.length) return 'no fragments in Drive';
          let n = 0;
          for (const f of files) {
            try {
              const raw = await gdrive.readJson(f.id);
              if (raw && typeof raw.name === 'string' && lib.has(cleanName(raw.name))) continue;
              if (await addFragmentToLibrary(raw)) n++;
            } catch (err) { console.warn('[qualia] shade: drive load failed', f.name, err); }
          }
          return n ? `added ${n} fragment${n > 1 ? 's' : ''}` : 'already have all Drive fragments';
        },
      },
    });
    refreshLibrary = (rec) => {
      lib.set(rec.name, rec);
      ui.setLibrary(libNames(), lastParams?.fragment ?? '', suspectNames());
    };
    libReady.then(() => { if (!disposed) ui.setLibrary(libNames(), lastParams?.fragment ?? '', suspectNames()); });

    /** Put the named library entry on stage ('' = the built-in). */
    async function loadNamed(name, applyKnobValues, again) {
      const turn = ++loadSeq;
      await libReady;
      if (disposed || turn !== loadSeq) return;
      ui.setLibrary(libNames(), name, suspectNames());
      if (name && !lib.has(name)) {
        // (a look or a pattern naming one this device does not have: what is
        // on stage stays, the way it does when a paste fails to build)
        ui.setStatus(`no fragment named "${name}" in this library: what is on stage stays`, 'error');
        return;
      }
      if (name && M.isSuspect(name)) {
        ui.setStatus(`"${name}" is not loaded: ${M.whySuspect(name)}.\nPick it and press "try again" to load it anyway.`, 'error');
        ui.showRecord(lib.get(name));
        return;
      }
      const rec = name ? lib.get(name) : BUILTIN;
      if (!again && live && live.from === rec) return;      // (already on stage)
      const res = await request(rec);
      if (disposed || turn !== loadSeq) return;
      if (res.message) ui.setStatus(res.message, res.ok ? 'ok' : 'error');
      if (!live) return;
      ui.showRecord({ ...rec, knobs: res.ok ? res.knobs : rec.knobs });
      if (res.ok && applyKnobValues) {
        // Its knobs where it was saved with them (or as it was written).
        for (const k of live.knobs) setParam(K_IDS[k.slot], Number.isFinite(rec.k?.[k.slot]) ? rec.k[k.slot] : restOf(k));
      }
    }

    // ── The built-in first: create() answers once something can be drawn ───
    rafId = requestAnimationFrame(onFrame);
    const first = await request(BUILTIN);
    if (!first.ok || !live) {
      // Not a fragment's fault: the platform cannot build a known-good shader
      // (or took the context away while it was building).
      dispose();
      throw new Error(`shade: the built-in fragment did not build (${first.message || 'no GL program'})`);
    }
    ready = true;
    ui.showRecord({ ...BUILTIN, knobs: first.knobs });
    ui.setStatus(stale ? `"${stale}" was loading when the page last went away: it is marked ⚠ and will not load by itself.` : first.message, stale ? 'error' : 'ok');
    nameRows();

    // ── Per frame ──────────────────────────────────────────────────────────
    let driftT = 0, present = 0;

    function update(field) {
      const p = field.params, ch = field.channels, a = field.audio, dt = field.dt;
      lastParams = p;

      // The fragment asked for (by the library list, a look, a qualem, a pattern).
      if (p.fragment !== rawName) { rawName = p.fragment; want = typeof rawName === 'string' ? cleanName(rawName) : ''; }
      if (want !== wantName || reload) {
        // At the start the built-in is already up, and the knob slots hold
        // what was saved with the look: nothing to load, nothing to reset.
        const fromStart = wantName === null && !reload, again = reload;
        wantName = want;
        reload = false;
        if (!(fromStart && want === '')) loadNamed(want, !fromStart, again);
      }
      if (p.detail !== detail) { detail = p.detail; governor.pin(detail); showDetail(); }

      const ar = p.reactivity, pr = p.poseReactivity;
      S.wall = dt * 1000;
      S.dt = dt * p.speed;
      S.time += S.dt;
      if (dt > 0) S.fps += (Math.min(240, 1 / dt) - S.fps) * 0.1;
      S.angle += dt * p.spin * 0.8;
      if (S.angle > 1e4 || S.angle < -1e4) S.angle %= (Math.PI * 2);
      S.zoom = p.zoom;
      S.mirror = Math.max(0, MIRRORS.indexOf(p.mirror));
      S.hue = p.hue;
      S.gain = p.gain;

      // The body, as a fragment may read it (qHead, qWristL, qWristR).
      const ease = 1 - Math.exp(-dt * 3);
      const person = field.pose.people[0];
      joint(S.head, person?.head, ease);
      joint(S.wl, person?.wrists?.l, ease);
      joint(S.wr, person?.wrists?.r, ease);

      // Where the "mouse" is: the body, over a slow wander that is all there
      // is when nobody is seen. (A fragment that reads iMouse gives up its own
      // camera move for it, so the wander never stops altogether.)
      driftT += dt;
      const dx = Math.sin(driftT * 0.13) * 0.5, dy = Math.sin(driftT * 0.09 + 1.3) * 0.35;
      let tx = 0, ty = 0, seen = 0;
      const src = p.orbitSource;
      if (src === 'sway') { tx = ch['pose.rel.head.x'] * pr; ty = -ch['pose.rel.head.y'] * pr; seen = ch['pose.confidence'] > 0.2 ? 1 : 0; }
      else if (src === 'head') { tx = ch['pose.head.x'] * pr; ty = -ch['pose.head.y'] * pr; seen = ch['pose.confidence'] > 0.2 ? 1 : 0; }
      else if (src === 'hands') {
        // the middle of the hands (or the one hand that is seen)
        const l = S.wl[2], r = S.wr[2], w = l + r;
        if (w > 0.3) { tx = ((S.wl[0] * l + S.wr[0] * r) / w * 2 - 1) * pr; ty = ((S.wl[1] * l + S.wr[1] * r) / w * 2 - 1) * pr; seen = 1; }
      }
      present += (seen - present) * (1 - Math.exp(-dt * 1.2));
      tx = tx * present + dx * (1 - 0.65 * present);
      ty = ty * present + dy * (1 - 0.65 * present);
      tx = 0.5 + Math.max(-0.5, Math.min(0.5, tx * 0.5)) * p.orbit;
      ty = 0.5 + Math.max(-0.5, Math.min(0.5, ty * 0.5)) * p.orbit;
      S.mx += (tx - S.mx) * ease;
      S.my += (ty - S.my) * ease;
      S.mouseOn = (src !== 'off' && p.orbit > 0) ? 1 : 0;

      // What a fragment may read of qualia directly (the q* uniforms).
      S.bass = a.bands.bass * ar; S.mids = a.bands.mids * ar; S.highs = a.bands.highs * ar; S.total = a.bands.total * ar;
      S.rms = a.rms * ar;
      S.beatOn = a.beat.active ? 1 : 0; S.beat = a.beat.pulse * ar;
      S.midsOn = a.mids.active ? 1 : 0; S.midsP = a.mids.pulse * ar;
      S.highsOn = a.highs.active ? 1 : 0; S.highsP = a.highs.pulse * ar;
      S.pitch = ch['audio.pitchClass'] || 0;
      S.motion = (ch['pose.motion'] || 0) * pr;
      S.crowd[0] = ch['crowd.x'] || 0; S.crowd[1] = ch['crowd.y'] || 0; S.crowd[2] = ch['crowd.energy'] || 0; S.crowd[3] = ch['crowd.count'] || 0;

      // The knobs: the slot, plus whatever is routed to it, as the fragment's number.
      kv.fill(0);
      if (live) {
        const knobs = live.knobs;
        for (let i = 0; i < knobs.length; i++) {
          const k = knobs[i];
          let pos = p[K_IDS[k.slot]];
          const routes = k.routes;
          for (let r = 0; r < routes.length; r++) {
            const route = routes[r];
            pos += (ch[route.source] || 0) * route.amount * (route.gain === 1 ? ar : route.gain === 2 ? pr : 1);
          }
          kv[k.slot] = knobValue(k, pos);
        }
      }

      // The spectrum and the waveform, as Shadertoy lays them out (512 × 2).
      if (wantsAudio) {
        const sp = a.spectrum, wf = a.waveform;
        if (sp && sp.length) {
          const step = (sp.length * 0.5) / AUDIO_W;
          for (let i = 0; i < AUDIO_W; i++) audioBytes[i] = sp[(i * step) | 0];
        } else audioBytes.fill(0, 0, AUDIO_W);
        if (wf && wf.length) {
          const step = wf.length / AUDIO_W;
          for (let i = 0; i < AUDIO_W; i++) audioBytes[AUDIO_W + i] = wf[(i * step) | 0];
        } else audioBytes.fill(128, AUDIO_W);
      }
      chanTime[0] = chanTime[1] = chanTime[2] = chanTime[3] = S.time;

      if (live && live.rec.name) probation(live);
    }

    // A named fragment earning trust: past its first frames the "loading" mark
    // comes off; a minute on, it is proven, and the size it runs at is kept.
    function probation(P) {
      const name = P.rec.name;
      if (!P.cleared) {
        if (!P.fence) return;
        const st = gl.clientWaitSync(P.fence, 0, 0);
        if (st === gl.TIMEOUT_EXPIRED) return;             // the GPU is still on that frame
        gl.deleteSync(P.fence);
        P.fence = null;
        if (st !== gl.WAIT_FAILED && ++P.done >= PROBATION_FRAMES) { P.cleared = true; P.cleanMs = 0; M.endLoad(name); }
        return;
      }
      P.cleanMs += S.wall;
      if (!P.proven && P.cleanMs >= PROVEN_MS) { P.proven = true; M.prove(name); keepLevel(P); }
    }

    /** What the governor settled on goes with the fragment: it starts there next time. */
    function keepLevel(P) {
      const rec = lib.get(P.rec.name);
      if (!rec || rec !== P.from || governor.pinned || rec.level === governor.level) return;
      rec.level = governor.level;
      putFragment(rec);
    }

    // A joint as a fragment reads it: x to the right on screen, y up, both
    // 0…1, and how surely it is seen. It eases, and stays put when lost.
    function joint(out, lm, ease) {
      if (lm && lm.visibility > 0.3) {
        out[0] += ((1 - lm.x) - out[0]) * ease;
        out[1] += ((1 - lm.y) - out[1]) * ease;
        out[2] += (lm.visibility - out[2]) * ease;
      } else {
        out[2] += (0 - out[2]) * ease;
      }
    }

    function render() {
      if (lost || gl.isContextLost()) return;
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.SCISSOR_TEST);
      if (!live) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, W, H);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        return;
      }
      const ch = live.rec.channels;
      if (wantsAudio) {
        gl.bindTexture(gl.TEXTURE_2D, TEX.audio);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, AUDIO_W, 2, gl.RED, gl.UNSIGNED_BYTE, audioBytes);
      }
      if (wantsCamera) {
        const v = getVideoEl();
        if (v && v.readyState >= 2 && v.videoWidth > 0) {
          try {
            gl.bindTexture(gl.TEXTURE_2D, TEX.camera);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v);
            SIZE.camera[0] = v.videoWidth; SIZE.camera[1] = v.videoHeight;
          } catch { /* a frame that cannot be read is skipped */ }
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        }
      }
      for (let i = 0; i < 4; i++) {
        const sz = SIZE[ch[i]] || SIZE.none;
        chanRes[i * 3] = sz[0]; chanRes[i * 3 + 1] = sz[1]; chanRes[i * 3 + 2] = 1;
      }

      const s = governor.scale;
      const tw = Math.max(16, Math.min(W, Math.round(W * s))), th = Math.max(16, Math.min(H, Math.round(H * s)));
      const direct = tw === W && th === H;
      if (!direct && (tw !== TW || th !== TH)) sizeTarget(tw, th);
      gl.bindFramebuffer(gl.FRAMEBUFFER, direct ? null : fbo);
      gl.viewport(0, 0, tw, th);
      drawProgram(live, tw, th);
      if (!direct) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        gl.blitFramebuffer(0, 0, tw, th, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.LINEAR);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      gl.useProgram(null);
      if (!live.cleared && !live.fence) {
        live.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
      }
      S.frame++;
      live.frames++;
      drewSince = true;
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      stopTicking();
      canvas.removeEventListener('webglcontextlost', onLost);
      if (refreshLibrary) refreshLibrary = null;
      // A clean exit: nothing is left "loading". What the governor settled on
      // is kept with the fragment, so it starts there next time.
      if (live?.rec.name && !lost) {
        M.endLoad(live.rec.name);
        if (live.cleared && live.cleanMs >= SETTLED_MS) keepLevel(live);
      }
      if (pend) { const p = pend; pend = null; p.done({ ok: false, message: '', knobs: [] }); }
      try {
        if (live?.fence) gl.deleteSync(live.fence);
        builder.dispose();
        for (const k in TEX) gl.deleteTexture(TEX[k]);
        gl.deleteTexture(target);
        gl.deleteFramebuffer(fbo);
        gl.deleteBuffer(vbo);
        gl.deleteVertexArray(vao);
      } catch { /* the context is already gone */ }
      live = null;
      try { ui.destroy(); } catch { /* the panel was cleared with the container */ }
    }

    function instance() {
      return {
        resize(w, h) { W = Math.max(1, w); H = Math.max(1, h); if (live) showDetail(); },
        update,
        render,
        dispose,
      };
    }
    return instance();
  },
};
