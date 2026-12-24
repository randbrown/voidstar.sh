// Guardian — what happens to the picture after the worlds are drawn:
// trails (the previous frame, warped and fading, under the new one), bloom
// (so anything brighter than paper white glows like neon), and the grade.
// Every pass is a fullscreen triangle with FULLSCREEN_VERT (vUv).
//
// makePost() owns the whole chain: its programs, its targets, and the order
// of the passes. The quale hands it the scene target and a few numbers
// (`controls`) once a frame.

import { FULLSCREEN_VERT } from '../../webgl.js';

const BLOOM_LEVELS = 5;

const HEAD = /* glsl */`#version 300 es
precision highp float;
precision highp sampler2D;   // the targets are half-float: a low-precision sampler would crush them on phones
in vec2 vUv;
out vec4 outColor;
// What may be written to a float target: finite, not negative, bounded.
vec3 safe(vec3 c) { return mix(clamp(c, 0.0, 64.0), vec3(0.0), isnan(c)); }
`;

// cur = the scene over what the last frame left behind. The history is first
// put back where the picture has moved to (the camera's own motion, which
// differs inside the portal's window), then given its drift.
const COMPOSE_FRAG = HEAD + /* glsl */`
uniform sampler2D uScene;
uniform sampler2D uPrev;
uniform vec4 uTrail;       // x what survives of the last frame (already per-step), y zoom, z turn, w hue drift
uniform float uFloor;      // taken off the history each step (8-bit targets only: there a fade alone never reaches black)
uniform float uAspect;
uniform vec3 uReOut;       // last frame's position of a pixel of the world we are in: A.xy + B * p
uniform vec3 uReIn;        // …and of a pixel inside the window
uniform vec3 uWin;         // the window: centre xy, radius (screen units)
vec3 hueTurn(vec3 c, float a) {
  const vec3 k = vec3(0.57735);
  float ca = cos(a), sa = sin(a);
  return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
}
void main() {
  vec3 s = texture(uScene, vUv).rgb;
  vec2 p = (vUv - 0.5) * vec2(2.0 * uAspect, 2.0);
  vec3 re = length(p - uWin.xy) < uWin.z ? uReIn : uReOut;
  vec2 c = re.xy + re.z * p;
  float cs = cos(uTrail.z), sn = sin(uTrail.z);
  c = vec2(cs * c.x - sn * c.y, sn * c.x + cs * c.y) * uTrail.y;
  vec3 h = texture(uPrev, c / vec2(2.0 * uAspect, 2.0) + 0.5).rgb;
  // (read through safe(): a bad texel heals in one frame instead of spreading)
  h = max(hueTurn(safe(h), uTrail.w) * uTrail.x - uFloor, 0.0);
  outColor = vec4(safe(max(s, h)), 1.0);
}
`;

// Dual-filter bloom, after Marius Bjørge's "Bandwidth-efficient rendering":
// each level halves; the first also keeps only what is brighter than paper.
const DOWN_FRAG = HEAD + /* glsl */`
uniform sampler2D uSrc;
uniform vec2 uTexel;       // one texel of the source
uniform float uKnee;       // > 0: keep only the light above this
void main() {
  vec3 s = texture(uSrc, vUv).rgb * 4.0;
  s += texture(uSrc, vUv + uTexel).rgb;
  s += texture(uSrc, vUv - uTexel).rgb;
  s += texture(uSrc, vUv + vec2(uTexel.x, -uTexel.y)).rgb;
  s += texture(uSrc, vUv - vec2(uTexel.x, -uTexel.y)).rgb;
  s *= 0.125;
  if (uKnee > 0.0) {
    float l = max(s.r, max(s.g, s.b));
    s *= max(l - uKnee, 0.0) / max(l, 1e-4);
    s = min(s, vec3(6.0));
  }
  outColor = vec4(safe(s), 1.0);
}
`;
const UP_FRAG = HEAD + /* glsl */`
uniform sampler2D uSrc;
uniform vec2 uTexel;       // one texel of the (smaller) source
void main() {
  vec2 t = uTexel;
  vec3 s = texture(uSrc, vUv + vec2(-2.0 * t.x, 0.0)).rgb + texture(uSrc, vUv + vec2(2.0 * t.x, 0.0)).rgb
         + texture(uSrc, vUv + vec2(0.0, -2.0 * t.y)).rgb + texture(uSrc, vUv + vec2(0.0, 2.0 * t.y)).rgb;
  s += 2.0 * (texture(uSrc, vUv + vec2(-t.x, t.y)).rgb + texture(uSrc, vUv + vec2(t.x, t.y)).rgb
            + texture(uSrc, vUv + vec2(-t.x, -t.y)).rgb + texture(uSrc, vUv + vec2(t.x, -t.y)).rgb);
  outColor = vec4(s / 12.0, 1.0);
}
`;

// To the canvas: bloom, a little colour fringing toward the corners, the
// grade, a vignette, and a dither against banding. Alpha is always 1.
const FINAL_FRAG = HEAD + /* glsl */`
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec4 uPost;        // x bloom, y fringing, z vignette, w lift (a kick's breath of light)
void main() {
  vec2 c = vUv - 0.5;
  float r2 = dot(c, c);
  vec2 ca = c * r2 * uPost.y;
  vec3 col = vec3(texture(uScene, vUv + ca).r, texture(uScene, vUv).g, texture(uScene, vUv - ca).b);
  col += texture(uBloom, vUv).rgb * uPost.x;
  col *= 1.0 + uPost.w;
  float l = dot(col, vec3(0.30, 0.59, 0.11));
  col = mix(vec3(l), col, 1.12);
  // a soft shoulder: paper white and below pass untouched, light above it rolls off
  vec3 over = max(col - 0.8, 0.0);
  col = min(col, vec3(0.8)) + 0.2 * (1.0 - exp(-over * 3.2));
  col *= 1.0 - uPost.z * r2;
  col = pow(safe(col), vec3(0.94));
  // dither, after the curve (interleaved gradient noise: no sin, the same on every GPU)
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  outColor = vec4(clamp(col + (n - 0.5) / 255.0, 0.0, 1.0), 1.0);
}
`;

/**
 * @param {WebGL2RenderingContext} gl
 * @param {ReturnType<import('./engine.js').makeBuilder>} builder
 * @param {ReturnType<import('./engine.js').makeTargets>} targets
 */
export function makePost(gl, builder, targets) {
  /** What the quale sets each frame (plain numbers; nothing here is a param id). */
  const controls = {
    dt: 1 / 60,      // seconds since the last frame
    time: 0,         // the animation clock
    trails: 0,       // 0..1 how long the last frames linger
    glow: 1,         // 0..2.5 bloom
    kick: 0,         // 0..1 envelope of the last kick
    lift: 0,         // 0..1 how much a kick may lift the whole frame (kept small: this is the one global flash)
    // the director's reprojection (see director.js): [Ax, Ay, B] for the world, for the window, and the window itself
    reOut: new Float32Array([0, 0, 1]),
    reIn: new Float32Array([0, 0, 1]),
    win: new Float32Array(3),
  };
  let rw = 0, rh = 0;
  let trailA = null, trailB = null, haveHistory = false;      // made the first time trails are wanted
  const bloom = [];
  const v4 = new Float32Array(4);

  const black = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, black);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindTexture(gl.TEXTURE_2D, null);

  const on = (key) => { const e = builder.get(key); return e && e.state === 'ready' ? e : null; };
  const levelW = (i) => Math.max(2, rw >> (i + 1));
  const levelH = (i) => Math.max(2, rh >> (i + 1));

  return {
    controls,

    /** Queue the shaders. 'first': the pass no frame can do without; 'rest': the others. */
    addPrograms(which) {
      if (which === 'first') builder.add('final', FULLSCREEN_VERT, FINAL_FRAG);
      else {
        builder.add('compose', FULLSCREEN_VERT, COMPOSE_FRAG);
        builder.add('down', FULLSCREEN_VERT, DOWN_FRAG);
        builder.add('up', FULLSCREEN_VERT, UP_FRAG);
      }
    },
    keys: ['final', 'compose', 'down', 'up'],

    /** Can a frame reach the canvas yet? */
    ready() { return !!on('final'); },

    /** The internal resolution changed. */
    resize(w, h) {
      if (w === rw && h === rh) return;
      rw = w; rh = h;
      if (trailA) { targets.size(trailA, rw, rh); targets.size(trailB, rw, rh); haveHistory = false; }
      for (let i = 0; i < bloom.length; i++) targets.size(bloom[i], levelW(i), levelH(i));
    },

    /**
     * scene → canvas (W x H device px). Expects: blend, depth, scissor off; the
     * fullscreen-triangle VAO bound. Leaves the canvas framebuffer bound.
     */
    render(scene, W, H) {
      const fin = on('final');
      if (!fin) return false;
      const c = controls;
      let src = scene;

      // ── trails ──
      const comp = on('compose');
      const tr = c.trails < 0 ? 0 : c.trails > 1 ? 1 : c.trails;
      if (tr > 0.004 && comp) {
        if (!trailA) {
          trailA = targets.size(targets.make({ wrap: gl.MIRRORED_REPEAT }), rw, rh);
          trailB = targets.size(targets.make({ wrap: gl.MIRRORED_REPEAT }), rw, rh);
        }
        if (trailA.ok && trailB.ok) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, trailA.fbo);
          gl.viewport(0, 0, rw, rh);
          gl.useProgram(comp.prog);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, scene.tex);
          gl.uniform1i(comp.U('uScene'), 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, haveHistory ? trailB.tex : black);
          gl.uniform1i(comp.U('uPrev'), 1);
          // what survives of the last frame after this step: a time constant, never a per-frame factor
          v4[0] = Math.exp(-c.dt / (0.10 + 1.1 * tr * tr));
          v4[1] = Math.exp(-c.dt * (0.10 + 0.30 * tr + 0.5 * c.kick * tr));      // the echo swells outward
          v4[2] = c.dt * 0.10 * tr * Math.sin(c.time * 0.13);                    // …turns a little
          v4[3] = c.dt * 1.6 * tr;                                               // …and drifts through the hues
          gl.uniform4fv(comp.U('uTrail'), v4);
          gl.uniform1f(comp.U('uAspect'), rw / rh);
          gl.uniform1f(comp.U('uFloor'), targets.isHdr() ? 0 : (1.5 / 255) * Math.min(1, c.dt * 60));
          gl.uniform3fv(comp.U('uReOut'), c.reOut);
          gl.uniform3fv(comp.U('uReIn'), c.reIn);
          gl.uniform3fv(comp.U('uWin'), c.win);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          src = trailA;
          const swap = trailA; trailA = trailB; trailB = swap;      // trailB now holds this frame
          haveHistory = true;
        }
      } else haveHistory = false;

      // ── bloom ──
      const down = on('down'), up = on('up');
      let bloomTex = black;
      if (c.glow > 0.004 && down && up) {
        if (!bloom.length) for (let i = 0; i < BLOOM_LEVELS; i++) bloom.push(targets.size(targets.make(), levelW(i), levelH(i)));
        let ok = true;
        for (let i = 0; i < bloom.length; i++) ok = ok && bloom[i].ok;
        if (ok) {
          gl.useProgram(down.prog);
          gl.activeTexture(gl.TEXTURE0);
          gl.uniform1i(down.U('uSrc'), 0);
          let from = src;
          for (let i = 0; i < bloom.length; i++) {
            const to = bloom[i];
            gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
            gl.viewport(0, 0, to.w, to.h);
            gl.bindTexture(gl.TEXTURE_2D, from.tex);
            gl.uniform2f(down.U('uTexel'), 1 / from.w, 1 / from.h);
            gl.uniform1f(down.U('uKnee'), i === 0 ? (targets.isHdr() ? 0.92 : 0.80) : 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            from = to;
          }
          gl.useProgram(up.prog);
          gl.uniform1i(up.U('uSrc'), 0);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);
          for (let i = bloom.length - 1; i > 0; i--) {
            const to = bloom[i - 1];
            from = bloom[i];
            gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
            gl.viewport(0, 0, to.w, to.h);
            gl.bindTexture(gl.TEXTURE_2D, from.tex);
            gl.uniform2f(up.U('uTexel'), 1 / from.w, 1 / from.h);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          }
          gl.disable(gl.BLEND);
          bloomTex = bloom[0].tex;
        }
      }

      // ── the grade, to the canvas ──
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.useProgram(fin.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform1i(fin.U('uScene'), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bloomTex);
      gl.uniform1i(fin.U('uBloom'), 1);
      v4[0] = c.glow * 0.85;
      v4[1] = 0.020;
      v4[2] = 0.32;
      v4[3] = c.lift * c.kick;
      gl.uniform4fv(fin.U('uPost'), v4);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    },

    dispose() {
      targets.free(trailA);
      targets.free(trailB);
      trailA = trailB = null;
      for (const t of bloom) targets.free(t);
      bloom.length = 0;
      gl.deleteTexture(black);
    },
  };
}
