// Inner Speech — design and implementation by Codex, for Randy / voidstar.sh.
// A thought takes the form of a two-sided recording ribbon. A travelling nib
// inscribes a little of the present into it; the same inscription can be read
// in all four folds. Rig pitch writes a continuous line, including steel bends.
import { scaleAudio } from '../field.js';
import { poseHeadX, poseHeadY } from '../pose-features.js';
import { compileProgram, makeUniformGetter } from '../webgl.js';

const TAU = Math.PI * 2;
const LENGTH = 192;
const ACROSS = 12;
const CELLS = 128;
const MODES = ['listen', 'consider', 'speak', 'recall'];

// Body in shadow, body in light, reflected silk, and the engraving nib.
const PALETTES = {
  nacre:     [0.17, 0.11, 0.32,   0.17, 0.55, 0.65,   0.72, 0.97, 0.96,   1.00, 0.75, 0.38],
  iris:      [0.10, 0.15, 0.33,   0.55, 0.31, 0.68,   0.99, 0.79, 0.91,   0.47, 0.98, 0.91],
  ember:     [0.23, 0.10, 0.21,   0.69, 0.34, 0.20,   1.00, 0.85, 0.63,   0.58, 0.94, 0.99],
  celadon:   [0.07, 0.18, 0.24,   0.27, 0.58, 0.43,   0.83, 0.96, 0.75,   1.00, 0.73, 0.48],
};
const defaultLook = {
  mode: 'listen', palette: 'nacre', speed: 1, breadth: 1, memory: 0.78,
  reactivity: 1, poseReactivity: 1,
};

// Cross-sections of the four rest shapes. Each describes the same piece of
// film, from leader to tail. The last two open the join in the closed loop.
function section(mode, u) {
  const a = u * TAU;
  switch (mode) {
    case 'listen': {
      const r = 0.79 + 0.15 * Math.sin(a * 2 + 0.5);
      return {
        x: r * Math.cos(a), y: 0.57 * Math.sin(a) + 0.19 * Math.sin(2 * a + 0.3),
        z: 0.36 * Math.cos(a + 0.8), width: 0.28 + 0.10 * Math.sin(a - 0.4),
        twist: 0.48 + 1.45 * Math.sin(a + 0.65),
      };
    }
    case 'consider': {
      const r = 0.71 + 0.28 * Math.cos(3 * a);
      return {
        x: r * Math.cos(2 * a), y: 0.83 * r * Math.sin(2 * a),
        z: 0.44 * Math.sin(3 * a), width: 0.14 + 0.037 * Math.cos(3 * a + 0.7),
        twist: 0.34 + 0.94 * Math.cos(3 * a - 0.4),
      };
    }
    case 'speak': {
      const arch = Math.sin(Math.PI * u);
      return {
        x: (u - 0.5) * 2.52 - 0.13 * Math.sin(2 * a),
        y: 0.33 * Math.sin(a * 1.56 + 0.2) - 0.25 + 0.48 * u,
        z: 0.42 * Math.cos(a * 1.56), width: 0.015 + 0.34 * arch * arch,
        twist: 1.62 * a - 0.73,
      };
    }
    default: { // Recall winds from a fine inner leader to a broad outer lip.
      const turn = 2.27 * a + 0.72;
      const r = 0.085 + 0.90 * u;
      return {
        x: 1.10 * r * Math.cos(turn), y: 0.87 * r * Math.sin(turn),
        z: 0.39 - 0.65 * u + 0.15 * Math.sin(turn),
        width: 0.035 + 0.12 * u, twist: 0.34 + 0.85 * Math.sin(turn + 0.4),
      };
    }
  }
}

// Bake the tangent frames at activation. The GPU interpolates corresponding
// sections between forms, so a partly finished phase change can be redirected.
function makeRibbon(gl) {
  const stride = 2 + MODES.length * 9; // uv, then centre / half-width / normal per form
  const vertices = new Float32Array((LENGTH + 1) * (ACROSS + 1) * stride);
  const indices = new Uint16Array(LENGTH * ACROSS * 6);
  for (let i = 0; i <= LENGTH; i++) {
    const u = i / LENGTH;
    for (let m = 0; m < MODES.length; m++) {
      const s = section(MODES[m], u);
      const before = section(MODES[m], u - 0.0001);
      const after = section(MODES[m], u + 0.0001);
      const dx = after.x - before.x, dy = after.y - before.y, dz = after.z - before.z;
      const length = Math.hypot(dx, dy, dz), planar = Math.hypot(dx, dy);
      const tx = dx / length, ty = dy / length, tz = dz / length;
      const fx = -dy / planar, fy = dx / planar;
      const c = Math.cos(s.twist), t = Math.sin(s.twist);
      // Roll the planar perpendicular around the tangent.
      const sx = c * fx - t * tz * fy, sy = c * fy + t * tz * fx;
      const sz = t * (tx * fy - ty * fx);
      const frame = [s.x, s.y, s.z, sx * s.width, sy * s.width, sz * s.width,
        ty * sz - tz * sy, tz * sx - tx * sz, tx * sy - ty * sx];
      for (let j = 0; j <= ACROSS; j++) {
        const offset = (i * (ACROSS + 1) + j) * stride;
        vertices[offset] = u;
        vertices[offset + 1] = 2 * j / ACROSS - 1;
        vertices.set(frame, offset + 2 + m * 9);
      }
    }
  }
  let k = 0;
  for (let i = 0; i < LENGTH; i++) {
    for (let j = 0; j < ACROSS; j++) {
      const left = i * (ACROSS + 1) + j, right = left + ACROSS + 1;
      indices[k++] = left; indices[k++] = right; indices[k++] = left + 1;
      indices[k++] = left + 1; indices[k++] = right; indices[k++] = right + 1;
    }
  }
  const vao = gl.createVertexArray();
  const vertex = gl.createBuffer(), index = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vertex);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  for (let loc = 0; loc <= MODES.length * 3; loc++) {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, loc === 0 ? 2 : 3, gl.FLOAT, false, stride * 4,
      loc === 0 ? 0 : (2 + (loc - 1) * 3) * 4);
  }
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  return { vao, vertex, index, count: indices.length };
}

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec2 uv;
layout(location=1) in mat3 listen;
layout(location=4) in mat3 consider;
layout(location=7) in mat3 speak;
layout(location=10) in mat3 recall;
uniform vec4 uForms;
uniform mat3 uView;
uniform vec2 uFit;
uniform float uTime, uHead, uBreadth, uMemory;
uniform vec3 uHits;
uniform sampler2D uScore;
out vec2 vUv;
out vec3 vNormal;
out float vDepth;

void main() {
  mat3 frame = listen*uForms.x + consider*uForms.y + speak*uForms.z + recall*uForms.w;
  vec3 edge = frame[1] * uBreadth;
  vec3 normal = frame[2] / max(length(frame[2]), 0.001);
  float age = fract(uHead - uv.x);
  float atNib = cos(6.2831853 * age) * 0.5 + 0.5;
  float kick = uHits.x * pow(atNib, 9.0);
  // A snare buckles four short sections. At least one crease is legible
  // even when the writing head is passing behind a fold.
  float crease = uHits.y * smoothstep(0.67, 1.0, cos(25.132741*age));
  float held = 1.0-smoothstep(uMemory*0.82, 0.025+uMemory, age);
  vec3 score = textureLod(uScore, vec2(uv.x, 0.5), 0.0).rgb * held;
  float breath = 0.042*sin(6.2831853*uv.x*2.0 - uTime*0.64);
  float camber = length(edge) * (0.36 + 0.09*score.g);
  float v = uv.y;
  vec3 p = frame[0] * (1.0 + 0.043*uHits.x + 0.095*kick) + edge*v*(1.0 + 0.30*kick - 0.13*crease);
  p += normal * (camber*(1.0-v*v) + breath + 0.035*score.r + kick*0.115 + 0.085*crease);
  vec3 view = uView * p;
  gl_Position = vec4(view.xy*uFit, -view.z*0.33, 1.0-view.z*0.10);
  vNormal = uView * (normal + edge*(2.0*camber*v / max(dot(edge,edge), 0.00001)));
  vDepth = view.z;
  vUv = uv;
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
in vec3 vNormal;
in float vDepth;
uniform sampler2D uScore;
uniform vec3 uInk[4], uHits;
uniform float uTime, uHead, uMemory;
out vec4 outColor;

// Coverage of a periodic engraved line, band-limited as a fold turns edge-on.
float ruling(float phase, float weight) {
  float px = max(fwidth(phase), 0.001);
  float d = abs(fract(phase + 0.5) - 0.5);
  return (1.0-smoothstep(max(0.0, weight-px*0.5), weight+px*0.5, d))
         * (1.0-smoothstep(0.32, 0.85, px));
}
void main() {
  float u = vUv.x, v = vUv.y, edge = abs(v);
  float age = fract(uHead-u);
  vec4 score = texture(uScore, vec2(u, 0.5));
  float held = 1.0-smoothstep(uMemory*0.82, 0.025+uMemory, age);
  vec3 n = normalize(vNormal + vec3(0.0, 0.0, 0.0001));
  if (n.z < 0.0) n = -n;
  float lambert = clamp(dot(n, vec3(-0.37,0.73,0.57))*0.5+0.5, 0.0, 1.0);
  float silk = dot(n, vec3(0.54,0.36,0.76));
  float reflection = exp(-24.0*(silk-0.64)*(silk-0.64));
  float face = 0.44 + 0.44*lambert + 0.12*vDepth;
  float grainAngle = silk*7.0 + v*1.6 + 6.2831853*u + uTime*0.10;
  float pearl = 0.5 + 0.5*sin(grainAngle);
  vec3 body = mix(uInk[0], uInk[1], smoothstep(0.12,0.90,lambert));
  body = mix(body, uInk[0], (1.0-pearl)*0.42);
  body = mix(body, uInk[2], reflection*(0.26+0.56*pearl));
  // Fine parallel cuts follow the material through every fold. Outside the
  // selvage the cuts open into a fringe of separate, backlit filaments.
  float phase = v*19.0 + 0.22*sin(12.56637*u + v*3.5);
  float groove = ruling(phase, 0.12);
  float fibre = ruling(phase+0.19, 0.075);
  float fray = smoothstep(0.69, 0.98, edge);
  body *= (0.50 + 0.50*face) * (1.0 - 0.71*groove);
  body += uInk[2]*fibre*(0.11 + 0.36*reflection);
  float gap = ruling(phase, 0.30);
  if (fray*gap > 0.50) discard;
  body *= 1.0 - 0.54*fray;

  // The margin is an actual seven-bit Gray code. Adjacent addresses differ
  // by one punch, so the pattern folds into longer phrases at each bit.
  float cut = ruling(u*96.0, 0.10);
  float stamp = cut * (1.0-smoothstep(0.34,0.57,edge)) * score.g*held;
  vec3 col = mix(body, uInk[0]*0.43, stamp*0.87);
  float column = u*128.0;
  int address = int(floor(column)) & 127;
  float lane = (v-0.30)*16.0;
  int bit = clamp(int(floor(lane)), 0, 6);
  int gray = address ^ (address >> 1);
  float punched = float((gray >> bit) & 1) * step(0.0,lane) * (1.0-step(7.0,lane));
  float hole = punched * ruling(column-0.5,0.21) * ruling(lane-0.5,0.25);
  float glint = clamp(score.b*held*0.96 + uHits.z*0.88, 0.0, 1.0);
  col = mix(col, mix(uInk[0]*0.26, uInk[2], glint), hole*0.90);

  // A faint pilot groove exists in silence. Voiced samples pull its height
  // to the tuner trace; confidence is represented by the reserved zero code.
  float voiced = smoothstep(0.02,0.20,score.a);
  float pilot = 0.095*sin(18.84956*u) + 0.040*sin(43.9823*u + uTime*0.27);
  float traceY = mix(pilot + held*(score.g-score.r)*0.22,
                     (score.a-0.60)*1.54, voiced*held);
  float distanceToTrace = abs(v-traceY);
  float aa = min(0.045, fwidth(v)*0.8);
  float trace = 1.0-smoothstep(0.008, 0.020+aa, distanceToTrace);
  col = mix(col, uInk[3], trace*(0.26+held*(0.36+0.36*voiced)));

  float nibDistance = min(age,1.0-age);
  float nib = 1.0-smoothstep(0.0016,0.0035+min(fwidth(u),0.003),nibDistance);
  float wake = 1.0-smoothstep(0.0,0.074,age);
  col = mix(col, uInk[3], wake*wake*0.38 + nib*0.58);
  float seam = (1.0-smoothstep(0.003,0.014,nibDistance)) *
               ruling(v*6.0,0.23) * uHits.y;
  col += uInk[3]*(0.52*seam + 0.22*nib);
  float hem = smoothstep(0.987-aa,0.997,edge);
  col = mix(col, uInk[2], hem*0.78);
  outColor = vec4(col,1.0);
}`;

/** @type {import('../types.js').QFXModule} */
export default {
  id: 'inner_speech',
  name: 'Inner Speech',
  contextType: 'webgl2',
  maxDpr: 1,
  params: [
    { id: 'mode', label: 'phase', type: 'select', options: MODES, default: 'listen' },
    { id: 'palette', label: 'palette', type: 'select', options: Object.keys(PALETTES), default: 'nacre' },
    { id: 'speed', label: 'tape speed', type: 'range', min: 0, max: 2, step: 0.05, default: 1,
      modulators: [{ source: 'audio.mids', mode: 'mul', amount: 0.24 }] },
    { id: 'breadth', label: 'ribbon width', type: 'range', min: 0.45, max: 1.55, step: 0.05, default: 1,
      modulators: [{ source: 'pose.wristSpread', mode: 'add', amount: 0.19 },
        { source: 'audio.bass', mode: 'mul', amount: 0.20 }] },
    { id: 'memory', label: 'memory length', type: 'range', min: 0, max: 1, step: 0.01, default: 0.78 },
    { id: 'reactivity', label: 'reactivity', type: 'range', min: 0, max: 2, step: 0.05, default: 1 },
    { id: 'poseReactivity', label: 'pose reactivity', type: 'range', min: 0, max: 2, step: 0.05, default: 1 },
  ],
  presets: {
    default: defaultLook,
    counterpoint: { ...defaultLook, mode: 'consider', palette: 'iris', speed: 0.75, breadth: 0.85 },
    soliloquy: { ...defaultLook, mode: 'speak', palette: 'ember', speed: 1.30, breadth: 1.20 },
    afterword: { ...defaultLook, mode: 'recall', palette: 'celadon', speed: 0.55, memory: 1 },
  },
  autoPhase: { steps: [
    { mode: 'listen', palette: 'nacre' }, { mode: 'consider', palette: 'iris' },
    { mode: 'speak', palette: 'ember' }, { mode: 'recall', palette: 'celadon' },
  ] },

  async create(canvas, { gl }) {
    const program = compileProgram(gl, VERT, FRAG);
    const U = makeUniformGetter(gl, program);
    const formLoc = U('uForms'), viewLoc = U('uView'), fitLoc = U('uFit');
    const inkLoc = U('uInk[0]'), timeLoc = U('uTime'), headLoc = U('uHead');
    const breadthLoc = U('uBreadth'), memoryLoc = U('uMemory'), hitsLoc = U('uHits');
    const ribbon = makeRibbon(gl);
    const score = new Uint8Array(CELLS * 4);
    const tape = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tape);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, CELLS, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, score);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.useProgram(program);
    gl.uniform1i(U('uScore'), 0);
    const forms = new Float32Array(4), inks = new Float32Array(12), view = new Float32Array(9);
    let fitX = 1, fitY = 1, time = 0, cursor = 0, breadth = 1, memory = 0.78;
    let dirty = false, first = true, hold = 0, headX = 0, headY = 0, yaw = 0, tilt = 0;
    let kick = 0, snare = 0, hats = 0, low = 0, mid = 0, high = 0;

    return {
      resize(w, h) {
        gl.viewport(0, 0, w, h);
        const scale = Math.min(w / 1.49, h / 1.08);
        fitX = scale / Math.max(1, w); fitY = scale / Math.max(1, h);
      },
      update(field) {
        const { params, dt } = field;
        const audio = scaleAudio(field.audio, params.reactivity);
        const target = MODES.indexOf(params.mode);
        const palette = PALETTES[params.palette] || PALETTES.nacre;
        const ease = first ? 1 : -Math.expm1(-3.2 * dt);
        for (let i = 0; i < forms.length; i++)
          forms[i] += ((i === Math.max(0, target) ? 1 : 0) - forms[i]) * ease;
        for (let i = 0; i < inks.length; i++) inks[i] += (palette[i] - inks[i]) * ease;
        breadth += (params.breadth - breadth) * ease;
        memory = params.memory;
        first = false;

        const person = field.pose.people[0];
        if (person?.head?.visibility > 0.3) {
          hold = 0.38;
          headX = poseHeadX(person); headY = poseHeadY(person);
        } else if ((hold -= dt) <= 0) {
          headX = 0; headY = 0;
        }
        yaw += (headX * params.poseReactivity * 0.48 - yaw) * ease;
        tilt += (headY * params.poseReactivity * 0.36 - tilt) * ease;
        time += dt * params.speed;
        const yAngle = yaw + 0.25 * Math.sin(time * 0.22 + 0.7);
        const xAngle = tilt + 0.19 * Math.sin(time * 0.17 - 0.35);
        const cy = Math.cos(yAngle), sy = Math.sin(yAngle);
        const cx = Math.cos(xAngle), sx = Math.sin(xAngle);
        view[0] = cy; view[1] = sx*sy; view[2] = -cx*sy;
        view[3] = 0;  view[4] = cx;    view[5] = sx;
        view[6] = sy; view[7] = -sx*cy; view[8] = cx*cy;

        kick = Math.min(1, audio.beat.pulse);
        snare = Math.min(1, audio.mids.pulse);
        hats = Math.min(1, audio.highs.pulse);
        // Peak-hold until the nib enters the next cell, so attacks falling
        // between two writes still leave a mark at slow transport speeds.
        low = Math.max(low, audio.bands.bass, kick);
        mid = Math.max(mid, audio.bands.mids, snare);
        high = Math.max(high, audio.bands.highs, hats);
        const next = cursor + dt * params.speed * CELLS / 12;
        const oldCell = Math.floor(cursor), newCell = Math.floor(next);
        if (params.speed === 0) low = mid = high = 0;
        if (newCell !== oldCell) {
          const pitched = field.audio.pitchConf * params.reactivity > 0.18;
          for (let cell = oldCell + 1; cell <= newCell; cell++) {
            const p = (cell % CELLS) * 4;
            score[p] = Math.min(1, low) * 255;
            score[p+1] = Math.min(1, mid) * 255;
            score[p+2] = Math.min(1, high) * 255;
            score[p+3] = pitched ? 52 + 203 * field.audio.pitch : 0;
          }
          dirty = true;
          low = mid = high = 0;
        }
        cursor = next % CELLS;
      },
      render() {
        gl.useProgram(program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tape);
        if (dirty) {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, CELLS, 1, gl.RGBA, gl.UNSIGNED_BYTE, score);
          dirty = false;
        }
        gl.uniform4fv(formLoc, forms);
        gl.uniformMatrix3fv(viewLoc, false, view);
        gl.uniform2f(fitLoc, fitX, fitY);
        gl.uniform3fv(inkLoc, inks);
        gl.uniform1f(timeLoc, time);
        gl.uniform1f(headLoc, (cursor + 0.5) / CELLS);
        gl.uniform1f(breadthLoc, breadth);
        gl.uniform1f(memoryLoc, memory);
        gl.uniform3f(hitsLoc, kick, snare, hats);
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.bindVertexArray(ribbon.vao);
        gl.drawElements(gl.TRIANGLES, ribbon.count, gl.UNSIGNED_SHORT, 0);
        gl.bindVertexArray(null);
        gl.disable(gl.DEPTH_TEST);
      },
      dispose() {
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.useProgram(null);
        gl.deleteTexture(tape);
        gl.deleteVertexArray(ribbon.vao);
        gl.deleteBuffer(ribbon.index);
        gl.deleteBuffer(ribbon.vertex);
        gl.deleteProgram(program);
      },
    };
  },
};
