// Guardian — every kind of world the journey can pass through, by id.
//
// A world is a plain descriptor (no GL, no DOM, no asset imports, so the whole
// set can be checked in node):
//
//   id        its key here, and what `mode` selects
//   chunk     GLSL defining `vec3 world(vec2 q)` (linear light; may exceed 1)
//   bare      true: the chunk does without the pillow kit (HEAD + chunk + MAIN)
//   diveAt    phase of its life (0..1) at which the dive into its portal begins
//   lifeSec   seconds from waking to the dive at pace 1 (default 39)
//   diveSec   seconds the dive takes at pace 1 (default 24)
//   opens     true: it keeps the door: the journey's first world
//   single    true: it has one face only, so it never follows itself
//   textures  [{ uniform, asset, mips?, wrap? }] images it samples; the quale supplies the urls
//   kinds     how many set-pieces it knows (default 3); the journey deals them in turn
//   genome(seed, g, kind)   fill g (Float32Array(NP)) with its traits → uG[]. g[0] is the
//                           palette shift (a real number: candy() cross-fades between
//                           shifts); g[21..23] are for the kit's rnd(), if the world uses it
//   morph(seed, kind, mu, g, mem)   optional: a world whose face keeps changing. Fill g with
//                           its traits after morphing mu genomes on from the one it woke with
//                           (mu >= 0, real; continuous to the eye in mu; mu = 0 is how it
//                           wakes). mem is a plain object that stays with the world, for
//                           whatever the function wants to keep between calls.
//   morphRate genomes per second of the animation clock (default 0.1)
//   events(c, e)            fill e (Float32Array(NP)) with this frame's envelopes → uE[];
//                           e[14], e[15] must be the portal's position in the world.
//                           c: { t its animation clock; u the phase of its life (0..1); kind which
//                           of its set-pieces this life plays; piece how much of that set-piece
//                           may show (1, falling to 0 while the world is hurried to its dive:
//                           whatever a set-piece adds, the room its camera makes included, is to
//                           go with it); bass, mids, highs, kick, swell the music, given mass;
//                           build, drop its tension and its release; gazeX, gazeY, wrath the performer }
//   frame(aspect, e, cam)   the camera that frames it: cam = [cx, cy, scale]
//   anchor    [x, y]: the figure's visual centre in world units (default the origin): what the
//             post chain centres its mirrors, its echoes and its rings on
//   reach     the figure's radius about that point, in world units (default 1)
//   ground    false: it stands on the bare void: no mandala is laid in behind it
//   sky       which of its traits (an index into g) is the hour of its sky, 0 day … 2.4 dusk:
//             under a bright sky the light on the figure takes a little of its colour
//
// The sigil is the odd one out: it is only ever the first world, on screen
// while the others' shaders build.

import sigil from './world-sigil.js';
import deity from './world-deity.js';
import kirtimukha from './world-kirtimukha.js';
import eye from './world-eye.js';
import mahakala from './world-mahakala.js';

export const WORLDS = { sigil, deity, kirtimukha, eye, mahakala };
