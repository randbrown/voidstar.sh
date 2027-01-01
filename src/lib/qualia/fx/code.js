// Code — streams the qualia lab's own source code on screen, with multiple
// visualization modes. Self-referential: the source it renders is gathered at
// build time from this folder via `import.meta.glob` (see code-source.js), so
// the quale visualizes the very code that draws it.
//
// Modes:
//   greenscreen  Retro CRT terminal. Optional rotated, overlapping panels
//                of the same code stream (à la andreasgysin "X-Y-(Z)").
//   mono         Soft white-on-black, clean, minimal — no glow, no glitch.
//   syntax       VSCode-style colorized tokens. Five palettes: classic,
//                dracula, monokai, strudel, neon.
//   binary       Matrix-style waterfall of 0s and 1s with occasional code
//                glyphs mixed in. Palette tints the trail.
//   drift        Code lines floating in 3D space with depth-fade and
//                parallax — the "floating-code" cinematic look.
//   meltdown     After andreasgysin's "Meltdown": colour-connected token
//                blocks slough off and tumble down, scattering off the walls
//                and the pile they build. See fx/code-meltdown.js.
//   tetris       Cellular cousin of meltdown — matched colour runs clear and
//                everything above cascades down.
//   spiral       Text spiral — the source stream wound onto a logarithmic
//                spiral, syntax-coloured, flowing inward and shrinking into
//                a dark core. Self-similar: every turn holds the same number
//                of glyphs, so the arms read as one continuous vortex.
//
// Audio bindings (declarative on params): bass + beatPulse → scrollSpeed,
// highs → glow, midsPulse → glitch. Spectrum tilts binary column intensity.
// meltdown/tetris additionally bind bass+beat → meltRate, mids → scatter.
// spiral: scrollSpeed is the inward flow, beat pulse breathes the radius,
// mids push the spin, and each turn brightens with its slice of the spectrum
// (outer arms = bass, inner = treble). head.x nudges the core off-centre.
// Pose: shoulderSpan → fontScale (lean-in/out for bigger/smaller code), and
// head.x is used directly as a small tilt on rotated greenscreen panels. In
// meltdown/tetris the engine reads pose directly: head.x tilts the melt's
// gravity, wrist-spread blasts blocks outward, shoulder-span (lean-in) melts
// faster — all scaled by the `poseReactivity` master.

import { scaleAudio, VOID } from '../field.js';
import { createMeltEngine } from './code-meltdown.js';

// ── Source code ingestion ──────────────────────────────────────────────────
// The source text lives in its own chunk (code-source.js) and is fetched the
// first time this quale is activated. It used to be inlined here, which put
// 5 MB of strings into the main /qualia script and built ~100k line records at
// boot for a quale that most sets never open.
let sourceLinesPromise = null;
/** @returns {Promise<Array<{text:string, file:string, header:boolean}>>} */
function loadSourceLines() {
  if (!sourceLinesPromise) {
    sourceLinesPromise = import('./code-source.js')
      .then((m) => m.buildSourceLines())
      .catch((err) => { sourceLinesPromise = null; throw err; });   // retry on the next activation
  }
  return sourceLinesPromise;
}
/** Fetch the source chunk without building anything — the page calls this when
 *  idle so the service worker has it cached and the quale still opens offline. */
export function preloadCodeSource() {
  return import('./code-source.js').then(() => true, () => false);
}

// ── Palettes ───────────────────────────────────────────────────────────────
const SYNTAX_PALETTES = {
  classic: { bg:'#0f0f1e', text:'#d4d4d4', kw:'#569cd6', str:'#ce9178', num:'#b5cea8', com:'#6a9955', op:'#dcdcaa', punct:'#d4d4d4' },
  dracula: { bg:'#282a36', text:'#f8f8f2', kw:'#ff79c6', str:'#f1fa8c', num:'#bd93f9', com:'#6272a4', op:'#50fa7b', punct:'#f8f8f2' },
  monokai: { bg:'#272822', text:'#f8f8f2', kw:'#f92672', str:'#e6db74', num:'#ae81ff', com:'#75715e', op:'#a6e22e', punct:'#f8f8f2' },
  strudel: { bg:'#0a0a14', text:'#f0e6ff', kw:'#ff6b9d', str:'#ffd93d', num:'#6bcfff', com:'#7a6f9e', op:'#a8ff60', punct:'#f0e6ff' },
  neon:    { bg:'#000010', text:'#00ffff', kw:'#ff00ff', str:'#ffff00', num:'#00ff66', com:'#666688', op:'#00ffaa', punct:'#88ffff' },
};

// Binary mode — head char is bright white, body chars use `body`, tail fades to `dim`.
const BINARY_PALETTES = {
  classic: { bg:'#000000', head:'#eaffea', body:'#00ff66', dim:'#001a0a' },
  dracula: { bg:'#0a0810', head:'#ffffff', body:'#bd93f9', dim:'#1a0f33' },
  monokai: { bg:'#0a0808', head:'#ffffff', body:'#f92672', dim:'#330812' },
  strudel: { bg:'#08080f', head:'#ffffff', body:'#ffd93d', dim:'#332a08' },
  neon:    { bg:'#000010', head:'#ffffff', body:'#ff00ff', dim:'#1a001a' },
};

const PALETTE_NAMES = Object.keys(SYNTAX_PALETTES);

// Extra glyph pool that gets sprinkled into binary mode for visual interest.
const BINARY_EXTRA_GLYPHS = '01010101101001ABCDEF{}[]()=+*-/<>;:.';

// Reserved-word set for the simple syntax tokenizer. Not exhaustive — covers
// what shows up frequently in this codebase.
const KEYWORDS = new Set([
  'const','let','var','function','return','if','else','for','while','do','switch',
  'case','break','continue','default','new','class','extends','this','super',
  'import','export','from','as','async','await','typeof','instanceof','in','of',
  'try','catch','finally','throw','null','undefined','true','false','void','yield',
  'static','get','set','delete',
]);

// ── Tokenizer for syntax mode ──────────────────────────────────────────────
// Token kinds: 'kw'|'str'|'num'|'com'|'op'|'punct'|'text'
// Returns an array of { t, s } per line. Cheap regex-based; not a real parser.
const TOKEN_RE = new RegExp([
  /(\/\/[^\n]*)/.source,                       // line comment
  /(\/\*[\s\S]*?\*\/)/.source,                 // block comment (single line)
  /('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)/.source, // strings
  /(\b\d+(?:\.\d+)?\b)/.source,                // numbers
  /([+\-*/%=<>!&|^~?]+)/.source,               // operators
  /([{}\[\]();,.:])/.source,                   // punctuation
  /([A-Za-z_$][\w$]*)/.source,                 // identifiers / keywords
  /(\s+)/.source,                              // whitespace
].join('|'), 'g');

function tokenizeLine(line) {
  const out = [];
  if (!line) return out;
  let m;
  TOKEN_RE.lastIndex = 0;
  let last = 0;
  while ((m = TOKEN_RE.exec(line)) !== null) {
    if (m.index > last) {
      out.push({ t: 'text', s: line.slice(last, m.index) });
    }
    if (m[1] != null)      out.push({ t: 'com',   s: m[1] });
    else if (m[2] != null) out.push({ t: 'com',   s: m[2] });
    else if (m[3] != null) out.push({ t: 'str',   s: m[3] });
    else if (m[4] != null) out.push({ t: 'num',   s: m[4] });
    else if (m[5] != null) out.push({ t: 'op',    s: m[5] });
    else if (m[6] != null) out.push({ t: 'punct', s: m[6] });
    else if (m[7] != null) out.push({ t: KEYWORDS.has(m[7]) ? 'kw' : 'text', s: m[7] });
    else if (m[8] != null) out.push({ t: 'text',  s: m[8] });
    last = TOKEN_RE.lastIndex;
  }
  if (last < line.length) out.push({ t: 'text', s: line.slice(last) });
  return out;
}

// ── Module ─────────────────────────────────────────────────────────────────
/** @type {import('../types.js').QFXModule} */
export default {
  id: 'code',
  name: 'Code',
  contextType: 'canvas2d',

  params: [
    { id: 'mode', label: 'mode', type: 'select',
      options: ['greenscreen', 'mono', 'syntax', 'binary', 'drift', 'spectrum', 'heatmap', 'meltdown', 'tetris', 'spiral'], default: 'greenscreen' },
    { id: 'palette', label: 'palette', type: 'select',
      options: PALETTE_NAMES, default: 'dracula' },
    { id: 'scrollSpeed', label: 'scroll speed', type: 'range',
      min: 0, max: 2, step: 0.02, default: 0.2,
      modulators: [
        { source: 'audio.bass',      mode: 'mul', amount: 0.6 },
        { source: 'audio.beatPulse', mode: 'add', amount: 0.4 },
      ] },
    { id: 'fontScale', label: 'font scale', type: 'range',
      min: 0.4, max: 2.5, step: 0.05, default: 1.0,
      modulators: [
        { source: 'pose.shoulderSpan', mode: 'mul', amount: 0.0 },
      ] },
    { id: 'glow', label: 'glow', type: 'range',
      min: 0, max: 2, step: 0.05, default: 0.7,
      modulators: [
        { source: 'audio.highs',      mode: 'mul', amount: 0.8 },
        { source: 'audio.beatPulse',  mode: 'add', amount: 0.4 },
      ] },
    { id: 'glitch', label: 'glitch', type: 'range',
      min: 0, max: 1, step: 0.02, default: 0.25,
      modulators: [
        { source: 'audio.midsPulse', mode: 'mul', amount: 1.4 },
      ] },
    { id: 'layers', label: 'panels', type: 'range',
      min: 0, max: 3, step: 1, default: 1 },
    { id: 'reactivity', label: 'reactivity', type: 'range',
      min: 0, max: 2, step: 0.05, default: 1.0 },
    // ── meltdown / tetris knobs ──────────────────────────────────────────
    { id: 'meltRate', label: 'melt rate', type: 'range',
      min: 0, max: 2, step: 0.02, default: 0.6,
      modulators: [
        { source: 'audio.bass',      mode: 'mul', amount: 0.7 },
        { source: 'audio.beatPulse', mode: 'add', amount: 0.5 },
        { source: 'crowd.energy',    mode: 'add', amount: 0.4 },
      ] },
    { id: 'bounce', label: 'scatter', type: 'range',
      min: 0, max: 1, step: 0.02, default: 0.55,
      modulators: [
        { source: 'audio.midsPulse', mode: 'add', amount: 0.25 },
        { source: 'crowd.spread',    mode: 'add', amount: 0.20 },
      ] },
    { id: 'matchLen', label: 'match len', type: 'range',
      min: 2, max: 8, step: 1, default: 3 },
    { id: 'blockFill', label: 'block fill', type: 'toggle', default: false },
    { id: 'poseReactivity', label: 'pose react', type: 'range',
      min: 0, max: 2, step: 0.05, default: 1.0 },
  ],

  presets: {
    default:     { mode: 'greenscreen', palette: 'dracula', scrollSpeed: 0.2, fontScale: 1.0, glow: 0.7, glitch: 0.25, layers: 1, reactivity: 1.0, meltRate: 0.6, bounce: 0.55, matchLen: 3, blockFill: false, poseReactivity: 1.0 },
    greenscreen: { mode: 'greenscreen', layers: 0, glow: 0.9, glitch: 0.15 },
    layered:     { mode: 'greenscreen', layers: 3, glow: 1.0, glitch: 0.30, fontScale: 0.9 },
    mono:        { mode: 'mono', layers: 0, glow: 0.0, glitch: 0.05, scrollSpeed: 0.12 },
    syntax:      { mode: 'syntax', palette: 'dracula', glow: 0.4, glitch: 0.05 },
    monokai:     { mode: 'syntax', palette: 'monokai', glow: 0.5 },
    matrix:      { mode: 'binary', palette: 'classic', scrollSpeed: 1.2, glow: 1.1, fontScale: 0.9 },
    binary_pink: { mode: 'binary', palette: 'monokai', scrollSpeed: 0.9, glow: 0.9 },
    drift:       { mode: 'drift', glow: 0.5, scrollSpeed: 0.4, fontScale: 1.1 },
    spectrum:    { mode: 'spectrum', glow: 0.4, glitch: 0.0, scrollSpeed: 0.18 },
    heatmap:     { mode: 'heatmap',  glow: 0.6, glitch: 0.0, scrollSpeed: 0.15 },
    meltdown:       { mode: 'meltdown', palette: 'neon',    meltRate: 0.6, bounce: 0.55, glow: 0.4, fontScale: 1.1, blockFill: false },
    meltdown_block: { mode: 'meltdown', palette: 'monokai', meltRate: 0.8, bounce: 0.50, glow: 0.3, fontScale: 1.2, blockFill: true },
    tetris:         { mode: 'tetris',   palette: 'classic', matchLen: 5,   glow: 0.3, fontScale: 1.2, blockFill: true, scrollSpeed: 0.3 },
    spiral:         { mode: 'spiral',   palette: 'strudel', glow: 0.6, glitch: 0.05, scrollSpeed: 0.35, fontScale: 1.0 },
  },

  // Phase steps walk every mode plus a couple palette variants. Stays inside
  // the active quale — switches the `mode`/`palette` params, leaves user-set
  // sliders alone.
  autoPhase: {
    steps: [
      { mode: 'greenscreen', layers: 0 },
      { mode: 'greenscreen', layers: 2 },
      { mode: 'mono' },
      { mode: 'syntax', palette: 'dracula' },
      { mode: 'syntax', palette: 'monokai' },
      { mode: 'syntax', palette: 'strudel' },
      { mode: 'binary', palette: 'classic' },
      { mode: 'binary', palette: 'strudel' },
      { mode: 'drift' },
      { mode: 'spectrum' },
      { mode: 'heatmap' },
      { mode: 'meltdown', palette: 'neon' },
      { mode: 'meltdown', palette: 'monokai', blockFill: true },
      { mode: 'tetris', palette: 'classic' },
      { mode: 'spiral', palette: 'strudel' },
    ],
  },

  async create(canvas, { ctx }) {
    const SOURCE_LINES = await loadSourceLines();
    let W = canvas.width, H = canvas.height;

    const FONT_FAMILY = "'Menlo', 'Consolas', 'DejaVu Sans Mono', 'Courier New', monospace";
    const BASE_FONT_PX = 14;        // pre-scale base size

    // Streaming scroll offsets (in pixels) for the main panel and each
    // rotated overlay panel. Pre-allocated max 3 layers.
    const mainScroll = { y: 0 };
    const layerStates = [
      { y: 0, angle: -0.18, speed: 0.55, scaleX: 1.05, scaleY: 1.05, ofsX: -W * 0.08, ofsY: 0, alpha: 0.35 },
      { y: 0, angle:  0.22, speed: 1.30, scaleX: 0.85, scaleY: 0.85, ofsX:  W * 0.12, ofsY: 0, alpha: 0.40 },
      { y: 0, angle: -0.34, speed: 0.85, scaleX: 1.20, scaleY: 1.20, ofsX:  W * 0.04, ofsY: -H * 0.05, alpha: 0.30 },
    ];

    // Binary mode — per-column drops. Re-allocated in resize() to fit the
    // current column count at the current font scale.
    const dropPool = []; // { col, y, speed, len, glyphs:[], lastAdvance }

    // Drift mode — pre-allocated line records floating in 3D.
    const DRIFT_LINES = 80;
    const driftLines = new Array(DRIFT_LINES);
    function spawnDriftLine(i) {
      driftLines[i] = {
        idx:  Math.floor(Math.random() * SOURCE_LINES.length),
        x:    (Math.random() - 0.5) * 1.4,        // [-0.7, +0.7] horizontal
        y:    (Math.random() - 0.5) * 1.6,        // [-0.8, +0.8] vertical
        z:    0.05 + Math.random() * 1.2,         // depth 0.05..1.25
        vz:   -0.05 - Math.random() * 0.10,       // moves toward viewer
      };
    }
    for (let i = 0; i < DRIFT_LINES; i++) spawnDriftLine(i);

    // Meltdown / tetris physics engine. Self-contained, bounded by a cell
    // budget; reads source + tokenizer from this module.
    const melt = createMeltEngine({
      ctx,
      sourceLines: SOURCE_LINES,
      tokenizeLine,
      fontFamily: FONT_FAMILY,
    });

    // Pose-driven smoothed inputs.
    let smoothHeadX = 0;
    let smoothPresence = 0;

    // Heatmap mode — per-line frozen audio band snapshot, keyed by ABSOLUTE
    // scrolled-line number (Math.floor(scrollY/lineH) + row). Each line
    // captures the bands the moment it first scrolls into view, then carries
    // that color upward as it scrolls past — a true spectrogram-on-text
    // waterfall. Bounded to keep memory stable.
    const bandHistory = new Map();
    function pruneBandHistory() {
      if (bandHistory.size <= 600) return;
      // Drop the oldest 200 entries (smallest absolute line numbers).
      const keys = Array.from(bandHistory.keys());
      keys.sort((a, b) => a - b);
      for (let i = 0; i < 200; i++) bandHistory.delete(keys[i]);
    }

    // Tokenize cache for syntax mode — only the visible window of lines
    // gets tokenized. Keyed by line index.
    const tokenCache = new Map();
    function getTokens(idx) {
      let toks = tokenCache.get(idx);
      if (!toks) {
        toks = tokenizeLine(SOURCE_LINES[idx].text);
        tokenCache.set(idx, toks);
        // Bound the cache to keep memory stable.
        if (tokenCache.size > 2000) {
          const firstKey = tokenCache.keys().next().value;
          tokenCache.delete(firstKey);
        }
      }
      return toks;
    }

    // Compute the source-line index for a given panel y-position. SOURCE_LINES
    // wraps cyclically so the stream never runs out.
    function lineAt(scrollY, row, lineHeight) {
      const idx = Math.floor((scrollY / lineHeight) + row);
      const n = SOURCE_LINES.length;
      return ((idx % n) + n) % n;
    }

    // ── Renderers ────────────────────────────────────────────────────────
    // Each renderer is invoked once per frame. They read from `scratch` only.

    function fontSizeFor(params) {
      // Clamp font scale safely — avoid sub-pixel sizes that vanish.
      const px = Math.max(6, Math.round(BASE_FONT_PX * params.fontScale));
      return px;
    }

    /** Draw a single stream of lines into the current ctx transform. */
    function drawTextStream(scrollY, params, palette, opts) {
      const fontPx = opts.fontPx;
      const lineH = Math.round(fontPx * 1.25);
      ctx.font = `${fontPx}px ${FONT_FAMILY}`;
      ctx.textBaseline = 'top';
      const xPad = 16;
      const visW = opts.viewW;
      const visH = opts.viewH;
      const rows = Math.ceil(visH / lineH) + 2;
      const sub = scrollY % lineH;
      for (let r = 0; r < rows; r++) {
        const lineIdx = lineAt(scrollY, r, lineH);
        const yPx = r * lineH - sub;
        const rec = SOURCE_LINES[lineIdx];

        // Glitch: occasionally skip drawing or jitter horizontally.
        let xOff = 0;
        if (params.glitch > 0 && Math.random() < params.glitch * 0.08) {
          xOff = (Math.random() - 0.5) * fontPx * 6;
        }
        if (params.glitch > 0 && Math.random() < params.glitch * 0.04) continue;

        if (opts.kind === 'plain') {
          ctx.fillStyle = opts.color;
          ctx.fillText(rec.text, xPad + xOff, yPx);
        } else if (opts.kind === 'syntax') {
          // Draw token-by-token with palette colors.
          let x = xPad + xOff;
          if (rec.header) {
            ctx.fillStyle = palette.com;
            ctx.fillText(rec.text, x, yPx);
            continue;
          }
          const toks = getTokens(lineIdx);
          for (let ti = 0; ti < toks.length; ti++) {
            const tk = toks[ti];
            ctx.fillStyle = palette[tk.t] || palette.text;
            ctx.fillText(tk.s, x, yPx);
            x += ctx.measureText(tk.s).width;
            if (x > visW + 200) break;
          }
        }
      }
    }

    function paintBackground(color, fade) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${fade})`;
      ctx.fillRect(0, 0, W, H);
    }

    function renderGreenscreen(audio, params) {
      // Trail-fade background. Small fade keeps phosphor smear; bigger fade on
      // bass pumps for that breathing CRT look.
      const fade = 0.28 + audio.bands.bass * 0.10;
      paintBackground({ r: 5, g: 12, b: 6 }, fade);

      const fontPx = fontSizeFor(params);
      const glow = Math.max(0, params.glow);
      ctx.shadowColor = `rgba(0,255,128,${0.45 * glow})`;
      ctx.shadowBlur = 6 + 14 * glow;

      // Main stream — straight-on, full opacity.
      ctx.globalAlpha = 0.92;
      drawTextStream(mainScroll.y, params, null, {
        kind: 'plain',
        color: '#7cff9a',
        viewW: W, viewH: H, fontPx,
      });

      // Optional rotated overlay panels (Andreas Gysin layered look). Each
      // has its own scroll, angle, and parallax offset. Subtle head.x tilt
      // is added for live, person-aware motion.
      const layerCount = Math.min(3, Math.max(0, params.layers | 0));
      for (let li = 0; li < layerCount; li++) {
        const ls = layerStates[li];
        ctx.save();
        ctx.globalAlpha = ls.alpha;
        ctx.translate(W / 2 + ls.ofsX, H / 2 + ls.ofsY);
        ctx.rotate(ls.angle + smoothHeadX * 0.12);
        ctx.scale(ls.scaleX, ls.scaleY);
        ctx.translate(-W / 2, -H / 2);
        // Bright cyan-green border like the screenshot frames.
        ctx.strokeStyle = `rgba(120,255,180,${0.55 + audio.beat.pulse * 0.35})`;
        ctx.lineWidth = 2;
        ctx.shadowBlur = 12 * (1 + glow);
        ctx.shadowColor = `rgba(120,255,180,${0.45 * glow})`;
        const inset = 18;
        ctx.strokeRect(inset, inset, W - inset * 2, H - inset * 2);
        // Code inside the frame.
        ctx.shadowBlur = 4 + 10 * glow;
        ctx.shadowColor = `rgba(0,255,160,${0.55 * glow})`;
        ctx.beginPath();
        ctx.rect(inset, inset, W - inset * 2, H - inset * 2);
        ctx.clip();
        drawTextStream(ls.y, params, null, {
          kind: 'plain',
          color: '#9bffb6',
          viewW: W, viewH: H, fontPx: Math.round(fontPx * (li === 1 ? 0.85 : 1.0)),
        });
        ctx.restore();
      }

      // Hard kick: white phosphor flash.
      if (audio.beat.active) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = `rgba(180,255,200,${0.10 + audio.beat.pulse * 0.10})`;
        ctx.fillRect(0, 0, W, H);
      }

      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
    }

    function renderMono(audio, params) {
      // Crisp solid black background — minimal phosphor fade, intentionally clean.
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#06060a';
      ctx.fillRect(0, 0, W, H);

      const fontPx = fontSizeFor(params);
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.92;
      drawTextStream(mainScroll.y, params, null, {
        kind: 'plain',
        color: '#e8e8ee',
        viewW: W, viewH: H, fontPx,
      });

      // Subtle dim line under the cursor row for a typewriter feel.
      ctx.globalAlpha = 0.05 + audio.bands.total * 0.10;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, H * 0.5, W, 1);
      ctx.globalAlpha = 1;
    }

    function renderSyntax(audio, params) {
      const palette = SYNTAX_PALETTES[params.palette] || SYNTAX_PALETTES.dracula;
      // Hex bg → rgb for trail fade.
      const bgR = parseInt(palette.bg.slice(1, 3), 16);
      const bgG = parseInt(palette.bg.slice(3, 5), 16);
      const bgB = parseInt(palette.bg.slice(5, 7), 16);
      paintBackground({ r: bgR, g: bgG, b: bgB }, 0.55 + audio.bands.bass * 0.25);

      const fontPx = fontSizeFor(params);
      const glow = Math.max(0, params.glow);
      ctx.shadowColor = `rgba(255,255,255,${0.20 * glow})`;
      ctx.shadowBlur = 2 + 6 * glow;
      ctx.globalAlpha = 1;
      drawTextStream(mainScroll.y, params, palette, {
        kind: 'syntax',
        viewW: W, viewH: H, fontPx,
      });
      ctx.shadowBlur = 0;
    }

    function renderBinary(audio, params) {
      const palette = BINARY_PALETTES[params.palette] || BINARY_PALETTES.classic;
      const bgR = parseInt(palette.bg.slice(1, 3), 16);
      const bgG = parseInt(palette.bg.slice(3, 5), 16);
      const bgB = parseInt(palette.bg.slice(5, 7), 16);
      // Heavy trail fade — short tail keeps it Matrix-y, longer tail with bass.
      paintBackground({ r: bgR, g: bgG, b: bgB }, 0.18 + audio.bands.bass * 0.15);

      const fontPx = Math.max(8, Math.round(BASE_FONT_PX * params.fontScale * 0.85));
      const charW  = Math.max(6, Math.round(fontPx * 0.62));
      const lineH  = Math.round(fontPx * 1.05);
      ctx.font = `${fontPx}px ${FONT_FAMILY}`;
      ctx.textBaseline = 'top';

      const cols = Math.ceil(W / charW);

      // Spawn drops to fill columns. Each column may host 0–2 active drops.
      // Active drop count target: cols × 0.55, modulated lightly by mids.
      const target = Math.floor(cols * (0.45 + audio.bands.mids * 0.35));
      while (dropPool.length < target) {
        dropPool.push({
          col: Math.floor(Math.random() * cols),
          y: -Math.random() * H * 0.4,
          speed: 60 + Math.random() * 220,   // px/sec
          len: 6 + Math.floor(Math.random() * 18),
          glyphs: [],
        });
      }

      const glow = Math.max(0, params.glow);
      ctx.shadowColor = palette.body;
      ctx.shadowBlur = 1 + 8 * glow;

      for (let i = 0; i < dropPool.length; i++) {
        const d = dropPool[i];
        // Lazily fill the glyph trail to its `len`.
        while (d.glyphs.length < d.len) {
          d.glyphs.push(BINARY_EXTRA_GLYPHS[(Math.random() * BINARY_EXTRA_GLYPHS.length) | 0]);
        }
        const x = d.col * charW;
        // Spectrum-weighted column intensity — louder mid-spectrum = brighter.
        let specBoost = 1;
        if (audio.spectrum) {
          const sIdx = Math.floor((d.col / cols) * audio.spectrum.length);
          specBoost = 0.7 + (audio.spectrum[sIdx] / 255) * 0.6;
        }
        // Trail
        for (let k = 0; k < d.len; k++) {
          const yy = d.y - k * lineH;
          if (yy < -lineH || yy > H + lineH) continue;
          const t = k / d.len;
          // Lerp body→dim along the trail.
          const headFrac = 1 - t;
          const alpha = headFrac * specBoost;
          if (k === 0) {
            ctx.fillStyle = palette.head;
            ctx.globalAlpha = Math.min(1, 0.95 * alpha);
          } else {
            // RGB blend body→dim in linear space (cheap).
            const bH = parseInt(palette.body.slice(1, 3), 16);
            const bM = parseInt(palette.body.slice(3, 5), 16);
            const bL = parseInt(palette.body.slice(5, 7), 16);
            const dH = parseInt(palette.dim.slice(1, 3), 16);
            const dM = parseInt(palette.dim.slice(3, 5), 16);
            const dL = parseInt(palette.dim.slice(5, 7), 16);
            const r = Math.round(bH * headFrac + dH * t);
            const g = Math.round(bM * headFrac + dM * t);
            const b = Math.round(bL * headFrac + dL * t);
            ctx.fillStyle = `rgb(${r},${g},${b})`;
            ctx.globalAlpha = Math.min(1, alpha);
          }
          ctx.fillText(d.glyphs[k], x, yy);
        }
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
    }

    function renderDrift(audio, params) {
      // 3D depth-faded code lines — perspective projection, sorted back-to-front.
      paintBackground({ r: 4, g: 6, b: 14 }, 0.30 + audio.bands.bass * 0.15);

      const baseFontPx = fontSizeFor(params);
      ctx.textBaseline = 'middle';
      const cx = W / 2, cy = H / 2;
      // Sort by z descending (far first).
      driftLines.sort((a, b) => b.z - a.z);

      const glow = Math.max(0, params.glow);
      ctx.shadowColor = `rgba(180,200,255,${0.30 * glow})`;
      ctx.shadowBlur = 2 + 8 * glow;

      for (let i = 0; i < DRIFT_LINES; i++) {
        const ln = driftLines[i];
        if (ln.z < 0.04) continue;
        const persp = 0.5 / ln.z;
        const sx = cx + ln.x * W * persp;
        const sy = cy + ln.y * H * persp;
        const fontPx = Math.max(6, Math.round(baseFontPx * persp));
        ctx.font = `${fontPx}px ${FONT_FAMILY}`;
        const depthAlpha = Math.min(1, persp * 0.9);
        const hue = 200 + audio.bands.mids * 80;
        ctx.fillStyle = `hsla(${hue},75%,${65 + persp * 15}%,${depthAlpha})`;
        ctx.fillText(SOURCE_LINES[ln.idx].text, sx, sy);
      }
      ctx.textBaseline = 'top';
      ctx.shadowBlur = 0;
    }

    // Spectrum-mode color: position → hue (red bass, violet treble),
    // amplitude → brightness. Single allocation-free hsl string per call.
    function spectrumColor(xFrac, amp) {
      const hue = Math.round(xFrac * 280);
      const lum = Math.round(28 + amp * 60);
      return `hsl(${hue},92%,${lum}%)`;
    }

    function renderSpectrum(audio, params) {
      paintBackground({ r: 4, g: 6, b: 14 }, 0.34 + audio.bands.bass * 0.18);

      const fontPx = fontSizeFor(params);
      const lineH = Math.round(fontPx * 1.25);
      ctx.font = `${fontPx}px ${FONT_FAMILY}`;
      ctx.textBaseline = 'top';
      const xPad = 16;
      // Monospaced font: every char advances by the same width — measure once.
      const charW = ctx.measureText('M').width;
      const rows = Math.ceil(H / lineH) + 2;
      const sub = mainScroll.y % lineH;

      const spec = audio.spectrum;
      const specLen = spec ? spec.length : 0;
      const t = scratch.time;

      // No per-char shadow (cost would balloon at ~4k chars/frame). Glow comes
      // from amplitude-driven brightness in the chars themselves.
      ctx.shadowBlur = 0;

      for (let r = 0; r < rows; r++) {
        const lineIdx = lineAt(mainScroll.y, r, lineH);
        const yPx = r * lineH - sub;
        const text = SOURCE_LINES[lineIdx].text;
        if (!text) continue;

        let xOff = 0;
        if (params.glitch > 0 && Math.random() < params.glitch * 0.08) {
          xOff = (Math.random() - 0.5) * fontPx * 6;
        }
        if (params.glitch > 0 && Math.random() < params.glitch * 0.04) continue;

        let x = xPad + xOff;
        for (let ci = 0; ci < text.length; ci++) {
          if (x > W + 10) break;
          const ch = text.charCodeAt(ci);
          // Skip pure spaces — fillText still pays per call.
          if (ch === 32) { x += charW; continue; }
          const xFrac = x / W;
          let amp;
          if (spec) {
            const bin = Math.min(specLen - 1, Math.max(0, Math.floor(xFrac * specLen)));
            amp = spec[bin] / 255;
          } else {
            // Idle: gentle traveling rainbow wave so the screen still feels alive.
            amp = 0.45 + 0.35 * Math.sin(t * 0.8 - xFrac * 4.5);
          }
          ctx.fillStyle = spectrumColor(xFrac, amp);
          ctx.fillText(text[ci], x, yPx);
          x += charW;
        }
      }
    }

    function renderHeatmap(audio, params) {
      paintBackground({ r: 6, g: 6, b: 12 }, 0.32 + audio.bands.bass * 0.16);

      const fontPx = fontSizeFor(params);
      const lineH = Math.round(fontPx * 1.25);
      ctx.font = `${fontPx}px ${FONT_FAMILY}`;
      ctx.textBaseline = 'top';
      const xPad = 16;
      const rows = Math.ceil(H / lineH) + 2;
      const sub = mainScroll.y % lineH;
      const baseLine = Math.floor(mainScroll.y / lineH);

      const glow = Math.max(0, params.glow);
      const audioOn = !!audio.spectrum;
      const t = scratch.time;

      for (let r = 0; r < rows; r++) {
        const abs = baseLine + r;
        const lineIdx = lineAt(mainScroll.y, r, lineH);
        let snap = bandHistory.get(abs);
        if (!snap) {
          if (audioOn) {
            snap = { b: audio.bands.bass, m: audio.bands.mids, h: audio.bands.highs };
          } else {
            // Idle: paint each new line with a slow rainbow drift so the
            // waterfall isn't dead when audio is off.
            snap = {
              b: 0.35 + 0.30 * Math.sin(t * 0.7 + abs * 0.18),
              m: 0.35 + 0.30 * Math.sin(t * 0.9 + abs * 0.18 + 2.094),
              h: 0.35 + 0.30 * Math.sin(t * 1.1 + abs * 0.18 + 4.188),
            };
          }
          bandHistory.set(abs, snap);
        }
        const yPx = r * lineH - sub;
        // RGB direct from bands. Floor keeps text legible at silence;
        // ceiling caps blowout. Slight gain so soft audio still tints visibly.
        const rcol = Math.min(255, Math.max(45, Math.round(snap.b * 380)));
        const gcol = Math.min(255, Math.max(35, Math.round(snap.m * 380)));
        const bcol = Math.min(255, Math.max(70, Math.round(snap.h * 420)));
        ctx.shadowColor = `rgba(${rcol},${gcol},${bcol},0.55)`;
        ctx.shadowBlur = 2 + 10 * glow;
        ctx.fillStyle = `rgb(${rcol},${gcol},${bcol})`;

        let xOff = 0;
        if (params.glitch > 0 && Math.random() < params.glitch * 0.08) {
          xOff = (Math.random() - 0.5) * fontPx * 6;
        }
        if (params.glitch > 0 && Math.random() < params.glitch * 0.04) continue;

        ctx.fillText(SOURCE_LINES[lineIdx].text, xPad + xOff, yPx);
      }
      ctx.shadowBlur = 0;
      pruneBandHistory();
    }

    // ── Spiral mode ──────────────────────────────────────────────────────
    // The source is read as one continuous glyph stream: each line trimmed,
    // empty lines dropped, a single space between lines. `spiralPrefix[i]`
    // is the stream offset of SOURCE_LINES[i], so any stream index maps back
    // to (line, column) with a binary search — no giant joined string.
    const spiralPrefix = new Int32Array(SOURCE_LINES.length + 1);
    const spiralStart = new Int32Array(SOURCE_LINES.length); // leading-ws skip
    for (let i = 0; i < SOURCE_LINES.length; i++) {
      const t = SOURCE_LINES[i].text;
      let a = 0;
      while (a < t.length && (t.charCodeAt(a) === 32 || t.charCodeAt(a) === 9)) a++;
      let b = t.length;
      while (b > a && (t.charCodeAt(b - 1) === 32 || t.charCodeAt(b - 1) === 9)) b--;
      spiralStart[i] = a;
      spiralPrefix[i + 1] = spiralPrefix[i] + (b > a ? (b - a) + 1 : 0);
    }
    const SPIRAL_TOTAL = Math.max(1, spiralPrefix[SOURCE_LINES.length]);
    // Per-line token kind per char (trimmed text, trailing separator), so a
    // glyph knows its syntax colour without re-tokenizing each frame.
    const KIND_KEYS = ['text', 'kw', 'str', 'num', 'com', 'op', 'punct'];
    const KIND_INDEX = { text: 0, kw: 1, str: 2, num: 3, com: 4, op: 5, punct: 6 };
    const spiralKinds = new Map();
    function kindsFor(li) {
      let k = spiralKinds.get(li);
      if (k) return k;
      const rec = SOURCE_LINES[li];
      const len = spiralPrefix[li + 1] - spiralPrefix[li];
      k = new Uint8Array(len);
      if (rec.header) {
        k.fill(KIND_INDEX.com);
      } else {
        const toks = getTokens(li);
        const a = spiralStart[li];
        let col = 0;
        for (let ti = 0; ti < toks.length; ti++) {
          const tk = toks[ti];
          const code = KIND_INDEX[tk.t] || 0;
          for (let c = 0; c < tk.s.length; c++, col++) {
            const o = col - a;
            if (o >= 0 && o < len) k[o] = code;
          }
        }
      }
      spiralKinds.set(li, k);
      if (spiralKinds.size > 1500) spiralKinds.delete(spiralKinds.keys().next().value);
      return k;
    }
    function spiralLineOf(idx) {
      let lo = 0, hi = SOURCE_LINES.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (spiralPrefix[mid] <= idx) lo = mid; else hi = mid - 1;
      }
      return lo;
    }
    // Stream position (in glyphs) and the global spin angle.
    const spiral = { s: 0, spin: 0 };

    function renderSpiral(audio, params) {
      const palette = SYNTAX_PALETTES[params.palette] || SYNTAX_PALETTES.strudel;
      const bgR = parseInt(palette.bg.slice(1, 3), 16);
      const bgG = parseInt(palette.bg.slice(3, 5), 16);
      const bgB = parseInt(palette.bg.slice(5, 7), 16);
      // Darker than the palette bg so the core reads as void, short smear.
      paintBackground({ r: bgR >> 1, g: bgG >> 1, b: bgB >> 1 }, 0.55 + audio.bands.bass * 0.2);

      // Glyphs per turn — constant on a log spiral. Bigger fontScale = fewer,
      // larger glyphs per turn. `g` is the per-turn radial shrink that makes
      // neighbouring arms sit one line-height apart.
      const fs = Math.max(0.4, params.fontScale);
      const perTurn = Math.max(40, Math.round(90 / fs));
      const dTheta = (Math.PI * 2) / perTurn;
      const g = (Math.PI * 2 * 1.2) / (0.62 * perTurn);
      const k = -Math.log(1 - Math.min(0.6, g)) / (Math.PI * 2);
      const decay = Math.exp(-k * dTheta);   // radius ratio per glyph step

      const cx = W / 2 + smoothHeadX * W * 0.06;
      const cy = H / 2;
      const breathe = 1 + audio.beat.pulse * 0.05 + audio.bands.bass * 0.03;
      const rMax = Math.hypot(W, H) * 0.55 * breathe;
      const rMin = Math.max(3, Math.min(W, H) * 0.012);

      const frac = spiral.s - Math.floor(spiral.s);
      const head = Math.floor(spiral.s);
      // Sub-glyph advance: slot j sits at (j + frac) steps along the path, so
      // the stream glides inward instead of ticking.
      let theta = spiral.spin + frac * dTheta;
      let r = rMax * Math.exp(-k * frac * dTheta);

      const glow = Math.max(0, params.glow);
      const spec = audio.spectrum;
      const specLen = spec ? spec.length : 0;
      const t = scratch.time;
      const glitch = Math.max(0, params.glitch);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';

      // Source reads inward along the arm (outer glyph first). Char c sits at
      // slot c + s, so as `s` grows each glyph slides one slot further in.
      let idx = (((-head) % SPIRAL_TOTAL) + SPIRAL_TOTAL) % SPIRAL_TOTAL;
      let li = spiralLineOf(idx);
      let kinds = kindsFor(li);
      let lastFont = -1;
      let lastStyle = null;
      const shadowTurns = perTurn * 2;
      const maxGlyphs = perTurn * 60;
      for (let j = 0; j < maxGlyphs && r > rMin; j++) {
        const fontPx = r * g / 1.2;
        if (fontPx < 4) break;
        const off = idx - spiralPrefix[li];
        const text = SOURCE_LINES[li].text;
        const col = spiralStart[li] + off;
        const isSep = col >= text.length || off >= kinds.length - 1;
        if (!isSep) {
          const ch = text[col];
          const fp = Math.round(fontPx);
          if (fp !== lastFont) { ctx.font = `${fp}px ${FONT_FAMILY}`; lastFont = fp; }
          const style = palette[KIND_KEYS[kinds[off]]] || palette.text;
          if (style !== lastStyle) {
            ctx.fillStyle = style;
            if (j < shadowTurns && glow > 0) ctx.shadowColor = style;
            lastStyle = style;
          }
          if (j === shadowTurns) ctx.shadowBlur = 0;
          else if (j === 0) ctx.shadowBlur = glow > 0 ? 2 + 8 * glow : 0;

          // Depth fade into the core + this turn's slice of the spectrum.
          const depth = Math.min(1, Math.log(r / rMin) / Math.log(rMax / rMin));
          let amp;
          const turnFrac = 1 - depth;          // 0 outer → 1 core
          if (spec) {
            amp = spec[Math.min(specLen - 1, (turnFrac * turnFrac * specLen) | 0)] / 255;
          } else {
            amp = 0.5 + 0.3 * Math.sin(t * 1.1 - turnFrac * 9);
          }
          ctx.globalAlpha = Math.min(1, (0.15 + 0.85 * depth) * (0.55 + 0.6 * amp));

          let rr = r;
          if (glitch > 0 && Math.random() < glitch * 0.02) rr += (Math.random() - 0.5) * fontPx * 2;
          const c = Math.cos(theta), sn = Math.sin(theta);
          // Glyph baseline runs along the tangent in the reading direction,
          // tops facing outward.
          ctx.setTransform(-sn, c, -c, -sn, cx + c * rr, cy + sn * rr);
          ctx.fillText(ch, 0, 0);
        }
        // Next glyph: one step inward along the spiral, one char on in source.
        theta += dTheta;
        r *= decay;
        idx++;
        if (idx >= spiralPrefix[li + 1]) {
          if (idx >= SPIRAL_TOTAL) idx = 0;
          li = spiralLineOf(idx);
          kinds = kindsFor(li);
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      ctx.textAlign = 'start';
      ctx.textBaseline = 'top';

      // Faint event-horizon ring at the core, kicked by the beat.
      ctx.strokeStyle = palette.kw;
      ctx.globalAlpha = 0.10 + audio.beat.pulse * 0.35;
      ctx.lineWidth = 1 + audio.beat.pulse * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, rMin * 4 * breathe, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // ── Main update/render ───────────────────────────────────────────────
    const scratch = { audio: null, params: null, time: 0 };

    function update(field) {
      const audio = scaleAudio(field.audio, field.params.reactivity);
      scratch.audio = audio;
      scratch.params = field.params;
      scratch.time = field.time;

      // Meltdown / tetris run their own grid sim — skip the scroll/3D/binary
      // bookkeeping below. Slightly larger cells than the text modes read as
      // chunkier "blocks" while staying inside the engine's cell budget.
      const m = field.params.mode;
      if (m === 'meltdown' || m === 'tetris') {
        const fontPx = Math.max(12, Math.round(BASE_FONT_PX * field.params.fontScale * 1.1));
        melt.step(W, H, fontPx, field, field.params, audio, m);
        return;
      }

      const dt = field.dt;
      const speed = Math.max(0, field.params.scrollSpeed);
      if (m === 'spiral') {
        // Glyphs/sec flowing inward; spin rides the mids.
        spiral.s += speed * 40 * dt;
        spiral.spin += (0.05 + audio.bands.mids * 0.5) * speed * dt;
        if (spiral.s > SPIRAL_TOTAL) spiral.s -= SPIRAL_TOTAL; // seamless wrap
      }
      const fontPx = fontSizeFor(field.params);
      const lineH = Math.round(fontPx * 1.25);
      // Pixels/second for the main stream.
      const px = lineH * speed * 6;
      mainScroll.y += px * dt;

      // Layer streams advance at distinct ratios so the rotated panels
      // visibly differ from the main stream.
      for (let li = 0; li < layerStates.length; li++) {
        layerStates[li].y += px * dt * layerStates[li].speed;
      }

      // Pose smoothing.
      const person = field.pose?.people?.[0];
      if (person && person.confidence > 0.3) {
        const targetX = (1.0 - person.head.x) * 2.0 - 1.0;  // [-1, +1], mirrored
        smoothHeadX += (targetX - smoothHeadX) * Math.min(1, dt * 3.0);
        smoothPresence += (1 - smoothPresence) * Math.min(1, dt * 2.0);
      } else {
        smoothHeadX  *= Math.pow(0.5, dt / 0.6);  // 600ms half-life back to 0
        smoothPresence *= Math.pow(0.5, dt / 1.2);
      }

      // Drift mode: advance Z toward viewer and reset when too close.
      if (field.params.mode === 'drift') {
        const driftSpeed = (1 + audio.bands.total * 1.4 + audio.beat.pulse * 0.6);
        for (let i = 0; i < DRIFT_LINES; i++) {
          const ln = driftLines[i];
          ln.z += ln.vz * dt * driftSpeed;
          if (ln.z < 0.04 || ln.z > 1.5) spawnDriftLine(i);
        }
      }

      // Binary mode: advance drops; spawn/recycle when off-screen.
      if (field.params.mode === 'binary') {
        const cols = Math.max(8, Math.ceil(W / Math.max(6, Math.round(fontPx * 0.62))));
        // Beat boost: kick speeds drops up briefly via beat.pulse.
        const speedMul = 1 + audio.beat.pulse * 1.6 + audio.bands.bass * 0.4;
        for (let i = dropPool.length - 1; i >= 0; i--) {
          const d = dropPool[i];
          d.y += d.speed * dt * speedMul;
          // Occasional glyph mutation for "shimmering" look.
          if (Math.random() < 0.08 + audio.bands.highs * 0.20) {
            const k = (Math.random() * d.glyphs.length) | 0;
            d.glyphs[k] = BINARY_EXTRA_GLYPHS[(Math.random() * BINARY_EXTRA_GLYPHS.length) | 0];
          }
          // Recycle when fully past the bottom.
          if (d.y - d.len * Math.round(fontPx * 1.05) > H) {
            d.col = Math.floor(Math.random() * cols);
            d.y = -Math.random() * H * 0.5;
            d.speed = 60 + Math.random() * 220;
            d.len = 6 + Math.floor(Math.random() * 18);
            d.glyphs.length = 0;
          }
        }
        // Trim pool if it grew above target.
        const target = Math.floor(cols * 0.7);
        if (dropPool.length > target) dropPool.length = target;
      }
    }

    function render() {
      const audio = scratch.audio;
      const params = scratch.params;
      if (!audio || !params) {
        ctx.fillStyle = VOID;
        ctx.fillRect(0, 0, W, H);
        return;
      }
      const mode = params.mode || 'greenscreen';
      if (mode === 'meltdown' || mode === 'tetris') {
        const palette = SYNTAX_PALETTES[params.palette] || SYNTAX_PALETTES.dracula;
        melt.draw(palette, params, audio, mode);
        return;
      }
      switch (mode) {
        case 'greenscreen': renderGreenscreen(audio, params); break;
        case 'mono':        renderMono(audio, params);        break;
        case 'syntax':      renderSyntax(audio, params);      break;
        case 'binary':      renderBinary(audio, params);      break;
        case 'drift':       renderDrift(audio, params);       break;
        case 'spectrum':    renderSpectrum(audio, params);    break;
        case 'heatmap':     renderHeatmap(audio, params);     break;
        case 'spiral':      renderSpiral(audio, params);      break;
        default:            renderGreenscreen(audio, params); break;
      }
    }

    return {
      resize(w, h /*, dpr */) {
        W = w; H = h;
        // Layer parallax offsets are size-relative — recompute.
        layerStates[0].ofsX = -W * 0.08;
        layerStates[1].ofsX =  W * 0.12;
        layerStates[2].ofsX =  W * 0.04;
        layerStates[2].ofsY = -H * 0.05;
        // Drop pool is column-count dependent; let update() refill from empty.
        dropPool.length = 0;
      },
      update,
      render,
      dispose() {
        tokenCache.clear();
        bandHistory.clear();
        spiralKinds.clear();
        dropPool.length = 0;
        melt.dispose();
      },
    };
  },
};
