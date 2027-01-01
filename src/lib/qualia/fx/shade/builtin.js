// Shade — the fragment that is there before any other is.
//
// Written for this repository (nothing here is from Shadertoy or anywhere
// else), in the Shadertoy dialect, so it is also a worked example of what the
// paste box takes: a mainImage(), a handful of named constants (four of them
// handed over as knobs below), and iMouse steering the view.
//
// A flight through a folded lattice of light: dark, slow, alive with no sound.

export const BUILTIN_SOURCE = `// lattice — the Shade built-in (voidstar.sh)

const float WARP  = 0.55;   // how far the lattice breathes out of true
const float GLOW  = 1.00;   // how much light the lattice gives
const float TWIST = 0.30;   // how the tunnel rolls with depth
const float DRIFT = 0.55;   // flight speed
const int   STEPS = 44;     // march steps: the cost of a frame

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float lattice(vec3 p) {
  p.xy *= rot(p.z * TWIST * 0.22);
  float g = dot(sin(p), cos(p.yzx));
  float h = dot(sin(p * 2.03 + 1.3), cos(p.zxy * 2.03)) * 0.5;
  return abs(g + h * WARP);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  vec2 m = iMouse.z > 0.0 ? iMouse.xy / iResolution.xy - 0.5 : vec2(0.0);
  float t = iTime * DRIFT;

  vec3 ro = vec3(sin(t * 0.31) * 0.5, cos(t * 0.23) * 0.5, t);
  vec3 rd = normalize(vec3(uv, 1.15));
  rd.xz *= rot(m.x * 2.2 + sin(t * 0.11) * 0.25);
  rd.yz *= rot(-m.y * 1.5 + cos(t * 0.09) * 0.18);
  rd.xy *= rot(t * 0.06);

  vec3 acc = vec3(0.0);
  float far = 0.25;
  for (int i = 0; i < STEPS; i++) {
    vec3 p = ro + rd * far;
    float d = lattice(p);
    float fog = exp(-far * 0.24);
    float band = 0.5 + 0.5 * sin(p.z * 0.45 + p.x * 0.3 + t * 0.4);
    vec3 tint = mix(vec3(0.42, 0.22, 1.00), vec3(0.10, 0.80, 1.00), band);
    tint = mix(tint, vec3(1.00, 0.30, 0.78), smoothstep(0.75, 1.0, sin(p.y * 0.9 - t * 0.7)) * 0.6);
    float step_ = max(d * 0.5, 0.03);
    acc += tint * fog * GLOW * step_ * 0.0030 / (0.0005 + d * d);
    far += step_;
    if (far > 22.0) break;
  }

  vec3 col = 1.0 - exp(-acc * 1.1);
  col *= smoothstep(1.35, 0.3, length(uv));
  col = pow(col, vec3(1.7)) * 1.25 + vec3(0.004, 0.004, 0.016);
  fragColor = vec4(col, 1.0);
}
`;

/** The built-in as a library record (its name is the empty `fragment` param). */
export const BUILTIN = {
  format: 'qualia-fragment', v: 1,
  name: '',
  source: BUILTIN_SOURCE,
  common: '',
  dialect: 'shadertoy',
  channels: ['noise', 'noise', 'noise', 'noise'],
  knobs: [
    { name: 'WARP',  kind: 'float', value: 0.55, slot: 0, min: 0,  max: 1.1, routes: [{ source: 'audio.bass', amount: 0.45 }] },
    { name: 'GLOW',  kind: 'float', value: 1.0,  slot: 1, min: 0,  max: 2.0, routes: [{ source: 'audio.beatPulse', amount: 0.35 }] },
    { name: 'TWIST', kind: 'float', value: 0.3,  slot: 2, min: 0,  max: 0.6, routes: [{ source: 'pose.rel.shoulderRoll', amount: 0.5 }] },
    { name: 'STEPS', kind: 'int',   value: 44,   slot: 3, min: 22, max: 66,  routes: [] },
  ],
  k: [],
  level: null,
  credit: 'lattice — voidstar.sh',
};
