// Shade — what a pasted fragment is written for, and the source it is built
// from. Pure (no GL, no DOM), so scripts/check-qualia-shade.mjs can run it.
//
// Two dialects are understood:
//   shadertoy   `void mainImage(out vec4, in vec2)` — GLSL ES 3.00, the
//               Shadertoy "Image" tab (with an optional "Common" tab in front)
//   sandbox     `void main()` writing gl_FragColor — GLSL ES 1.00 as written
//               on GLSL Sandbox (time / resolution / mouse) and in The Book of
//               Shaders (u_time / u_resolution / u_mouse). It is built as
//               GLSL ES 3.00 with the old words defined onto the new ones
//               (varying → in, texture2D → texture, gl_FragColor → an out):
//               a WebGL2 context compiles real 1.00 too, but without the
//               derivative functions (fwidth, dFdx) half of those fragments use.
//
// Either way the fragment is left as it was pasted and wrapped: a prelude
// declares what it expects to find, and a footer calls it with the pixel
// moved (zoom / spin / mirror) and grades what it answers (hue / gain). So
// those controls work on any fragment, without a line of it being edited.
//
// Line numbers: nothing is inserted *inside* the pasted text (a directive that
// has to move is blanked where it stood), so a compiler's "line 214" is the
// fragment's line 214 less the lines in front of it — see locate().

/** Longest fragment taken (characters). A paste beyond this is a mistake. */
export const MAX_SOURCE = 200_000;

/** Knob slots a fragment can read (`qK[0]` … `qK[7]`). */
export const KNOB_SLOTS = 8;

/** Comments blanked out, every character and line kept where it was. */
export function stripComments(src) {
  const s = String(src ?? '');
  let out = '';
  let i = 0;
  const n = s.length;
  while (i < n) {
    const c = s[i], d = s[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && s[i] !== '\n') { out += ' '; i++; }
    } else if (c === '/' && d === '*') {
      out += '  '; i += 2;
      while (i < n && !(s[i] === '*' && s[i + 1] === '/')) { out += s[i] === '\n' ? '\n' : ' '; i++; }
      if (i < n) { out += '  '; i += 2; }
    } else { out += c; i++; }
  }
  return out;
}

/**
 * What a fragment is written for.
 * @returns {{ dialect: 'shadertoy'|'sandbox'|null, why: string }}
 */
export function detectDialect(src) {
  const s = stripComments(src);
  if (!s.trim()) return { dialect: null, why: 'nothing to compile' };
  if (s.length > MAX_SOURCE) return { dialect: null, why: 'too long to be one fragment' };
  if (/\bvoid\s+mainImage\s*\(/.test(s)) return { dialect: 'shadertoy', why: '' };
  if (/\bvoid\s+main\s*\(/.test(s)) {
    if (/^[ \t]*#[ \t]*version[ \t]+3\d\d/m.test(s)) {
      return { dialect: null, why: 'a "#version 300 es" fragment with its own main() is not understood yet: paste one with mainImage(), or one that writes gl_FragColor' };
    }
    return { dialect: 'sandbox', why: '' };
  }
  return { dialect: null, why: 'no mainImage() or main() in it' };
}

// ── The wrapper ────────────────────────────────────────────────────────────

/** Fullscreen triangle from one attribute. */
export const VERT_TOY = `#version 300 es
layout(location = 0) in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;
/** The same, with the one varying GLSL Sandbox hands its fragments. */
export const VERT_SANDBOX = `#version 300 es
layout(location = 0) in vec2 aPos;
uniform vec2 qAspect;
out vec2 surfacePosition;
void main() { surfacePosition = aPos * qAspect; gl_Position = vec4(aPos, 0.0, 1.0); }
`;

// What every fragment may read of qualia, whatever it was written for.
const Q_UNIFORMS = `uniform vec4 qBands;
uniform vec2 qBeat;
uniform vec2 qMids;
uniform vec2 qHighs;
uniform float qRms;
uniform float qPitch;
uniform vec3 qHead;
uniform vec3 qWristL;
uniform vec3 qWristR;
uniform float qMotion;
uniform vec4 qCrowd;
uniform float qK[${KNOB_SLOTS}];
uniform vec4 qView;
uniform vec4 qGrade;`;

const PRELUDE_TOY = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
#define HW_PERFORMANCE 0
#define texture2D texture
uniform vec3 iResolution;
uniform float iTime;
uniform float iTimeDelta;
uniform int iFrame;
uniform float iFrameRate;
uniform vec4 iMouse;
uniform vec4 iDate;
uniform float iSampleRate;
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;
uniform vec3 iChannelResolution[4];
uniform float iChannelTime[4];
${Q_UNIFORMS}
out vec4 qOut;`;

const PRELUDE_SANDBOX = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
#define varying in
#define texture2D texture
#define texture2DLod textureLod
#define texture2DProj textureProj
#define textureCube texture
${Q_UNIFORMS}
uniform vec2 qRes;
out vec4 qOut;
vec4 qFragCoord;
#define gl_FragColor qOut
#define gl_FragCoord qFragCoord
#define main qUserMain`;

// The pixel a fragment is asked about: mirrored, spun and zoomed about the
// middle of the picture. qView = (zoom, angle, mirror 0 off · 1 x · 2 quad · 3 kaleido, –).
const warp = (res) => `
vec2 qWarp(vec2 fc) {
  vec2 c = 0.5 * ${res};
  vec2 p = fc - c;
  if (qView.z > 2.5) {
    float seg = 1.0471975512;
    float a = abs(mod(atan(p.y, p.x), seg) - 0.5 * seg);
    p = length(p) * vec2(cos(a), sin(a));
  } else {
    if (qView.z > 0.5) p.x = abs(p.x);
    if (qView.z > 1.5) p.y = abs(p.y);
  }
  float qs = sin(qView.y), qc = cos(qView.y);
  p = vec2(qc * p.x - qs * p.y, qs * p.x + qc * p.y) / max(qView.x, 0.001);
  return p + c;
}`;

// What it answered, graded. qGrade = (hue in turns, gain, flash, –).
const GRADE = `
vec3 qGradeIt(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  if (qGrade.x != 0.0) {
    float a = qGrade.x * 6.2831853;
    vec3 k = vec3(0.57735027);
    c = c * cos(a) + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cos(a));
  }
  return c * qGrade.y + qGrade.z;
}`;

// Fragments written to run both on Shadertoy and standalone often rename the
// reserved words in their Common tab (\`#define main shadertoy_main\`,
// \`#define gl_FragCoord …\`, \`#define uniform mediump\`). Those would rename
// the wrapper's own main() too, and it would clash with theirs, so they are
// undone before the wrapper starts. Nothing of the fragment follows.
const UNDEF_TOY = `
#undef main
#undef gl_FragCoord
#undef gl_FragColor
#undef uniform
#undef out
#undef in`;

const FOOTER_TOY = `${UNDEF_TOY}${warp('iResolution.xy')}${GRADE}
void main() {
  vec4 c = vec4(0.0, 0.0, 0.0, 1.0);
  mainImage(c, qWarp(gl_FragCoord.xy));
  vec3 rgb = c.rgb;
  if (any(isnan(rgb)) || any(isinf(rgb))) rgb = vec3(0.0);
  qOut = vec4(qGradeIt(rgb), 1.0);
}
`;

const FOOTER_SANDBOX = `
#undef main
#undef gl_FragCoord
#undef gl_FragColor${warp('qRes')}${GRADE}
void main() {
  qFragCoord = vec4(qWarp(gl_FragCoord.xy), gl_FragCoord.zw);
  qOut = vec4(0.0, 0.0, 0.0, 1.0);
  qUserMain();
  vec3 rgb = qOut.rgb;
  if (any(isnan(rgb)) || any(isinf(rgb))) rgb = vec3(0.0);
  qOut = vec4(qGradeIt(rgb), 1.0);
}
`;

const countLines = (s) => (s === '' ? 0 : s.split('\n').length);

// A #version cannot stand in the middle of the assembled source, and the
// #extension lines these fragments carry ask for what GLSL ES 3.00 has built
// in (and refuses to be asked for). Both are blanked where they stood: the
// line stays, so every line after it keeps its number.
function blankDirectives(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
    .map((line) => (/^[ \t]*#[ \t]*(?:version|extension)\b/.test(line) ? '' : line))
    .join('\n');
}

/**
 * The shaders a fragment is built from.
 * @param {{ source: string, common?: string, dialect: 'shadertoy'|'sandbox' }} f
 * @returns {{ vert: string, frag: string, map: { prelude: number, common: number, source: number } }}
 */
export function assemble({ source, common = '', dialect }) {
  const com = common && common.trim() ? blankDirectives(common) : '';
  const src = blankDirectives(source);
  const head = dialect === 'sandbox' ? PRELUDE_SANDBOX : PRELUDE_TOY;
  const parts = com ? [head, com, src] : [head, src];
  const frag = parts.join('\n') + '\n' + (dialect === 'sandbox' ? FOOTER_SANDBOX : FOOTER_TOY);
  return {
    vert: dialect === 'sandbox' ? VERT_SANDBOX : VERT_TOY,
    frag,
    map: { prelude: countLines(head), common: com ? countLines(com) : 0, source: countLines(src) },
  };
}

/** Where a line of the assembled source came from. */
export function locate(line, map) {
  if (line <= map.prelude) return { where: 'wrapper', line };
  if (line <= map.prelude + map.common) return { where: 'common', line: line - map.prelude };
  if (line <= map.prelude + map.common + map.source) return { where: 'fragment', line: line - map.prelude - map.common };
  return { where: 'wrapper', line };
}

/**
 * A compiler's log as the errors in it, each at the pasted line it is about.
 * @returns {Array<{ where: 'fragment'|'common'|'wrapper', line: number, msg: string }>}
 */
export function parseLog(log, map) {
  const out = [];
  for (const raw of String(log ?? '').split('\n')) {
    const m = /ERROR:\s*\d+:(\d+):\s*(.*)$/.exec(raw);
    if (m) out.push({ ...locate(Number(m[1]), map), msg: m[2].trim() });
  }
  if (!out.length) {
    const rest = String(log ?? '').trim();
    if (rest) out.push({ where: 'wrapper', line: 0, msg: rest.split('\n')[0].slice(0, 240) });
  }
  return out;
}

/** The first few errors, as a performer reads them. */
export function describeErrors(errors, limit = 3) {
  if (!errors.length) return 'did not compile';
  const lines = errors.slice(0, limit).map((e) => {
    if (e.where === 'fragment') return `line ${e.line}: ${e.msg}`;
    if (e.where === 'common') return `common, line ${e.line}: ${e.msg}`;
    return e.msg;
  });
  if (errors.length > limit) lines.push(`… and ${errors.length - limit} more`);
  return lines.join('\n');
}

/** The credit a fragment's opening comment gives, for the library. */
export function creditFrom(src) {
  const head = String(src ?? '').slice(0, 1500);
  const m = /^\s*(?:\/\*([\s\S]*?)\*\/|((?:[ \t]*\/\/.*\n?)+))/.exec(head);
  if (!m) return '';
  const text = (m[1] ?? m[2] ?? '').split('\n')
    .map((l) => l.replace(/^[ \t]*(?:\/\/+|\*+)?[ \t]?/, '').trim())
    .filter(Boolean);
  return text.slice(0, 4).join(' · ').slice(0, 300);
}
