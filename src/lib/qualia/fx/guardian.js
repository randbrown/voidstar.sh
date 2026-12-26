// Guardian — an endlessly morphing protector deity, built from candy beads,
// ribbed coils, fangs and eyes, that never cuts: every change of face, colour
// or kind of world arrives by diving through a portal (a throat, a pupil) into
// the next world nested inside it.
//
// How it is drawn (see ./guardian/kit.js): "pillow relief" — 2D signed-distance
// primitives inflated into height. No raymarch, no mesh: one fragment pass
// paints a world and leaves its relief beside it, and two more light that.
//
// The frame:
//   1. the world we are in            → four targets: its own glow (half-float where possible),
//      + during a dive, the next        its paint, its relief, and what it is made of
//        world, as a disc drawn nearer than the frame, so the depth test
//        spares the outer world what the window covers.
//        Its alpha is the figure's coverage: what the passes below keep whole
//   2. light                          → scene target: shadows and hollows at half size, then slopes,
//                                       highlights and mirrorings, for both worlds alike
//   3. compose   (optional)           → the relief turned in depth, rings and a lens that move the
//                                       picture, a kaleidoscope, and old light laid in behind the
//                                       figure (echoes, trails)
//   4. bloom     (optional)           → dual-filter chain; light above paper white glows
//   5. grade                          → canvas, alpha 1
//
// The pieces:
//   ./guardian/kit.js          shared GLSL (pillow kit, primitives, fine ornament, eye, throat, mandala)
//   ./guardian/world-*.js      one file per kind of world: GLSL chunk + genome + events + framing
//   ./guardian/light.js        what lights the worlds: shadows, hollows, highlights
//   ./guardian/director.js     the journey: life phases, the dive camera, palettes (pure)
//   ./guardian/senses.js       the one door for what comes from outside: sliders, clock, music, performer (pure)
//   ./guardian/brain.js        ears: kicks, tempo and beat grid, builds and drops, spectrum (pure)
//   ./guardian/material.js     the looks: what a world is made of, and the drivers its light moves by (pure)
//   ./guardian/engine.js       shader builds that do not stall the page; render targets
//   ./guardian/post.js         compose, bloom, grade
//   ./guardian/post-drive.js   what that chain is driven by: the mirrors' ease, the kick's rings (pure)
//   ./guardian/governor.js     resolution for frame rate, where a GPU cannot have both (pure)
//
// Shaders build without holding the main thread (see ./guardian/engine.js),
// so create() returns at once and the music's scheduler is never held up.
// Until the worlds are ready a small sigil is on screen — an eye opening in
// the void — and the first world arrives the way every world does: through
// the portal. The sigil waits until every world is built and has had its
// first draw, so nothing is left to hitch once the journey is under way.

import { makeFullscreenTri } from '../webgl.js';
import { HEAD, KIT, MAIN, NSPEC, mandala, WORLD_VERT, DISC_VERTS } from './guardian/kit.js';
import { makeLight } from './guardian/light.js';
import { makeBuilder, makeTargets, makeImages, makeStrip } from './guardian/engine.js';
import { makePost } from './guardian/post.js';
import { makePostDrive, MIRRORS, AUTO } from './guardian/post-drive.js';
import { makeDirector, PALETTE_IDS } from './guardian/director.js';
import { LOOK_IDS, NM } from './guardian/material.js';
import { makeSenses } from './guardian/senses.js';
import { makeGovernor, sizing, DETAILS } from './guardian/governor.js';
import { clamp, ease } from './guardian/util.js';
import { WORLDS as TYPES } from './guardian/worlds.js';
// The relief of the Mahākāla mask (see src/assets/qualia/mahakala/README.md), shared with the mahakala quale.
// Its shape is all that is used of it: no photograph is ever drawn here.
import mahakalaReliefUrl from '../../../assets/qualia/mahakala/home-relief.png?url';

// Images a world may ask for by name (worlds stay free of asset imports, so they load anywhere).
const ASSETS = {
  'mahakala-relief': mahakalaReliefUrl,
};

// What the selects offer (the first is where each starts: see ./guardian/senses.js).
const MODES = ['journey', ...Object.keys(TYPES).filter((id) => id !== 'sigil')];
const COLOURS = ['drift', ...PALETTE_IDS];
const MATTER = ['drift', ...LOOK_IDS];
const BACKDROPS = ['mandala', 'void', 'sky'];
const MIRROR_COUNTS = ['auto', 'off', ...MIRRORS.map(String)];

// Where the journey stands. Module-level so that coming back to this quale
// carries on to the next world instead of starting over.
const memory = { seed: 1, index: 0, seedParam: -1 };
// What the detail governor has learnt about this machine and its display, kept
// for the same reason: the quale made again starts at the level it had found.
const learnt = {};

/** A journey seed for "tonight": the same worlds all night (it turns over at noon, not at midnight), new ones tomorrow. */
function tonightSeed() {
  const d = new Date(Date.now() - 12 * 3600e3);
  return 1 + ((d.getFullYear() * 372 + d.getMonth() * 31 + d.getDate()) % 9973);
}

/** @type {import('../types.js').QFXModule} */
export default {
  id: 'guardian',
  name: 'Guardian',
  contextType: 'webgl2',
  maxDpr: 2.25,          // (above the app's default: a finer canvas on a phone's dense screen, filled only as far as the frame rate allows)

  params: [
    // what kind of world to travel through: any change arrives by a dive
    { id: 'mode',     label: 'world',    type: 'select', options: MODES, default: 'journey' },
    { id: 'palette',  label: 'colour',   type: 'select', options: COLOURS, default: 'drift' },
    // what the figure is made of: on drift each world has its own (and a change arrives by the dive); a look chosen here eases in
    { id: 'look',     label: 'look',     type: 'select', options: MATTER, default: 'drift' },
    // what stands behind the figure: a lotus mandala in the world's colours, the bare void, or a day sky
    { id: 'backdrop', label: 'backdrop', type: 'select', options: BACKDROPS, default: 'mandala' },
    // a momentary key: on = dive now (it puts itself back)
    { id: 'dive',     label: 'dive now', type: 'toggle', momentary: true, default: false },
    { id: 'auto',     label: 'auto dive', type: 'toggle', default: true },
    { id: 'pace',     label: 'pace',     type: 'range', min: 0.2, max: 4, step: 0.05, default: 1.0,
      modulators: [
        { source: 'audio.total', mode: 'mul', amount: 0.60 },
        { source: 'pose.motion', mode: 'mul', amount: 0.50 },
      ] },
    { id: 'wrath',    label: 'wrath',    type: 'range', min: 0, max: 2, step: 0.02, default: 1.0,
      modulators: [
        { source: 'audio.rms',    mode: 'mul', amount: 0.50 },
        { source: 'crowd.energy', mode: 'add', amount: 0.40 },
      ] },
    { id: 'glow',     label: 'glow',     type: 'range', min: 0, max: 2, step: 0.02, default: 1.0,
      modulators: [{ source: 'audio.beatPulse', mode: 'add', amount: 0.25 }] },
    { id: 'trails',   label: 'trails',   type: 'range', min: 0, max: 1, step: 0.01, default: 0.30 },
    // a kaleidoscope round the figure: how many mirrors (a change of count closes it, then opens it again),
    // or left to itself: it keeps time with the music, thrown open by a drop and shut by the build before it
    { id: 'mirrors',  label: 'mirrors',  type: 'select', options: MIRROR_COUNTS, default: 'auto' },
    // echoes of the figure's silhouette, fanning out behind it
    { id: 'echo',     label: 'echo',     type: 'range', min: 0, max: 1, step: 0.01, default: 0 },
    // how far the picture itself gives: the relief turning in depth, its slow liquid sway, the rings a kick sends out,
    // the breathing lens, the colour fringing
    { id: 'trip',     label: 'trip',     type: 'range', min: 0, max: 1, step: 0.01, default: 0.5 },
    { id: 'seed',     label: 'journey (0 = tonight\'s)', type: 'range', min: 0, max: 999, step: 1, default: 0 },
    // auto: full detail, finer where a dense screen shows it and the GPU has the time, coarser only if it cannot
    // hold the frame rate; ultra: half as fine again as full, whatever it costs (for a strong GPU)
    { id: 'detail',   label: 'detail',   type: 'select', options: DETAILS, default: 'auto' },
    // how much the picture listens: 0 not at all (it keeps a clock of its own), 1 to what there is, 2 to every whisper
    { id: 'reactivity',     label: 'reactivity', type: 'range', min: 0, max: 2, step: 0.05, default: 1.0 },
    { id: 'poseReactivity', label: 'pose react', type: 'range', min: 0, max: 2, step: 0.05, default: 1.0 },
  ],

  // The phase key walks the colours, what the worlds are made of and the mirrors:
  // colours and looks ease, the mirrors open and close. The kind of world it leaves
  // alone, as a step comes every few seconds and a world stands for the better part
  // of a minute: that is for the journey to change, or the performer.
  autoPhase: {
    steps: [
      { palette: 'drift',    look: 'drift', mirrors: 'auto' },
      { palette: 'mahakala', look: 'candy', mirrors: 'off' },
      { palette: 'voidstar', look: 'neon',  mirrors: '6' },
      { palette: 'candy',    look: 'candy', mirrors: 'off' },
      { palette: 'acid',     look: 'neon',  mirrors: '4' },
      { palette: 'dusk',     look: 'pearl', mirrors: 'off' },
      { palette: 'candy',    look: 'candy', mirrors: '8' },
      { palette: 'ember',    look: 'pearl', mirrors: 'off' },
      { palette: 'voidstar', look: 'neon',  mirrors: '3' },
    ],
  },

  presets: {
    default: { mode: 'journey', palette: 'drift', look: 'drift', backdrop: 'mandala', dive: false, auto: true, pace: 1.0, wrath: 1.0, glow: 1.0, trails: 0.30, mirrors: 'auto', echo: 0, trip: 0.5, seed: 0, detail: 'auto', reactivity: 1.0, poseReactivity: 1.0 },
    // the figure alone in the dark: no mandala behind it, no mirrors
    void:     { mode: 'journey', palette: 'drift', look: 'drift', auto: true, pace: 1.0, wrath: 1.0, backdrop: 'void', glow: 1.0, trails: 0.30, mirrors: 'off', echo: 0, trip: 0.5 },
    // the look of the reel that started this: bright sky, rainbow candy
    daylight: { mode: 'journey', palette: 'candy', look: 'candy', auto: true, pace: 1.0, wrath: 1.0, backdrop: 'sky', glow: 0.6, trails: 0.0, mirrors: 'off', echo: 0, trip: 0.5 },
    still:    { mode: 'journey', palette: 'drift', look: 'pearl', auto: false, pace: 0.5, wrath: 0.5, backdrop: 'void', glow: 0.8, trails: 0.15, mirrors: 'off', echo: 0, trip: 0.25 },
    rush:     { mode: 'journey', palette: 'drift', look: 'neon', auto: true, pace: 3.5, wrath: 1.5, backdrop: 'mandala', glow: 1.4, trails: 0.55, mirrors: 'auto', echo: 0, trip: 0.8 },
    // the figure in a wheel of its own reflections, echoes fanning out behind it
    kaleido:  { mode: 'journey', palette: 'drift', look: 'drift', auto: true, pace: 1.2, wrath: 1.0, backdrop: 'mandala', glow: 1.2, trails: 0.45, mirrors: '6', echo: 0.6, trip: 0.8 },
  },

  create(canvas, { gl }) {
    let disposed = false;
    let W = canvas.width || 1, H = canvas.height || 1;     // canvas, device px
    let density = 1;                                       // …to a CSS px
    let rw = 0, rh = 0;                                    // internal resolution
    let detail = 'auto';

    // The browser's own frame rate, watched on the side: it is what tells a
    // struggling GPU from a frame cap (see makeGovernor).
    const governor = makeGovernor(undefined, learnt);
    let govScale = governor.scale, rafId = 0, rafLast = 0;
    let govPlain = false, govBusy = false, govDrew = false;      // what update() last saw; whether it ran since the last frame
    let rafs = 0;                                                // the browser's frames so far
    const onFrame = (now) => {
      if (disposed) return;
      if (rafLast && !document.hidden) governor.frame(now - rafLast, govPlain, govBusy, !govDrew);
      govDrew = false;
      rafLast = now;
      rafs++;
      rafId = requestAnimationFrame(onFrame);
    };
    rafId = requestAnimationFrame(onFrame);

    const builder = makeBuilder(gl);
    const targets = makeTargets(gl);
    const images = makeImages(gl);
    const post = makePost(gl, builder, targets);
    const vao = makeFullscreenTri(gl);

    // Build order = what the screen needs first: the sigil and the passes
    // behind it, the world that keeps the door, then the others. Each world's
    // program and images are looked up once, here: the frame only ever follows these.
    const turn = (id) => (id === 'sigil' ? 0 : TYPES[id].opens ? 1 : 2);
    const worldIds = Object.keys(TYPES).sort((a, b) => turn(a) - turn(b));
    const parts = {};                                      // by world id: { entry, tex: [{ uniform, image }] }
    const program = (id) => builder.add('w:' + id, WORLD_VERT, HEAD + (TYPES[id].bare ? '' : KIT) + TYPES[id].chunk + mandala(TYPES[id]) + MAIN);
    post.addPrograms('first');
    const light = makeLight(gl, builder, targets);
    light.addPrograms();
    parts.sigil = { entry: program('sigil'), tex: [] };
    post.addPrograms('rest');
    let mostImages = 0;
    for (const id of worldIds) {
      if (id !== 'sigil') parts[id] = { entry: program(id), tex: [] };
      // a world may bring images: [{ uniform, asset, mips?, wrap? }]
      for (const x of TYPES[id].textures || []) parts[id].tex.push({ uniform: x.uniform, image: images.load(id + ':' + x.uniform, ASSETS[x.asset], x) });
      mostImages = Math.max(mostImages, parts[id].tex.length);
    }
    const imagesIn = (part) => {
      for (let i = 0; i < part.tex.length; i++) if (part.tex[i].image.state !== 'ready') return false;
      return true;
    };
    // A world can be drawn once its shader is built and has had its first
    // draw, and its images are in; it is out of the journey for good if its
    // shader or an image failed.
    const built = (type) => { const e = parts[type].entry; return e.state === 'ready' && e.warm === 2; };
    const drawable = (type) => built(type) && imagesIn(parts[type]);
    const usable = (type) => {
      const part = parts[type];
      if (part.entry.state === 'failed') return false;
      for (let i = 0; i < part.tex.length; i++) if (part.tex[i].image.state === 'failed') return false;
      return true;
    };
    // The opening waits for the worlds' shaders: all of them, unless one is
    // taking far longer than the rest (it then joins the journey when it is
    // done). It does not wait for images: a world whose images are still on
    // their way joins when they are in.
    let booted = false, bootWait = 0;
    const ready = (type) => drawable(type) && (booted || S.cur.type !== 'sigil');

    // (mirrored at its edges: the post chain's mirrors and lens may look a little past them)
    const scene = targets.make({ depth: true, wrap: gl.MIRRORED_REPEAT });
    // What the worlds leave for the light: their own glow, and beside it the paint, the relief and its wear.
    const painted = targets.make({ depth: true, more: 3 });
    // What the shaders look up per pixel: the two worlds' palettes, and the spectrum.
    const strip = makeStrip(gl, NSPEC, 3);

    // Everything that comes in from outside (sliders, clock, music, the performer) is taken here, and only here.
    const senses = makeSenses({ mode: MODES, palette: COLOURS, look: MATTER, backdrop: BACKDROPS, mirrors: MIRROR_COUNTS, detail: DETAILS });
    const director = makeDirector(TYPES, memory);
    const S = director.S;
    const postDrive = makePostDrive();
    const driveIn = { mirrors: 0, trip: 0, dive: 0, leanX: 0, leanY: 0, kicks: senses.o.kicks, on: 0, bass: 0, kick: 0, reach: 1, phrase: 0, drops: 0, build: 0, seed: 0 };

    // Everything render() needs, stashed by update(); nothing is allocated per frame.
    const inp = {
      aspect: 1, height: 1, pace: 1, auto: true, mode: 'journey', palette: 'drift', look: 'drift',
      o: senses.o, gazeX: 0, gazeY: 0, wrath: 1, ready, usable,
    };
    const audio4 = new Float32Array(4);
    const spec = new Float32Array(senses.o.spec.length);   // the spectrum as the shaders get it: with a little mass
    let reseed = false, diveSeen = null, frames = 0, blank = true;
    // What the picture follows, each eased toward where it is wanted: so neither a
    // modulator's edge (a kick on `glow`) nor a jump from code or a controller ever
    // lands as a step. (In one object: a number written to a variable of create()
    // is allocated anew at each writing.)
    const now = {
      pace: -1, wrath: 1, glow: 1, trails: 0, echo: 0, trip: 0,       // the sliders (pace -1: not heard of yet)
      dark: 1, ground: 0,                                             // the backdrop: void or sky, and the mandala
      presence: 0, lookX: 0, lookY: 0,                                // the performer, and the gaze
      flow: 0,                                                        // how far the colours have travelled along the coils
      release: 0,                                                     // seconds until the dive key is put back
      unjudged: 0,                                                    // seconds since the governor last looked at the frames
    };

    function sizeTargets() {
      // (the governor's level goes with the pixels it was found on: it is told the canvas's, at full detail)
      const of = sizing(W, H, density);
      govScale = governor.canvas(of.pixels, of.finest);
      const k = detail === 'auto' ? of.full * govScale : of[detail] || of.full;
      const w = Math.max(2, Math.round(W * k)), h = Math.max(2, Math.round(H * k));
      if (w === rw && h === rh && scene.ok) return;
      rw = w; rh = h;
      targets.size(scene, rw, rh);
      targets.size(painted, rw, rh);
      light.resize(rw, rh);
      post.resize(rw, rh);
    }

    // A world's images, on units 2 and up (one that has not arrived yet: its stand-in).
    function bindImages(part) {
      const tex = part.tex;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, strip.tex);
      gl.uniform1i(part.entry.U('uStrip'), 1);
      for (let i = 0; i < tex.length; i++) {
        gl.activeTexture(gl.TEXTURE2 + i);
        gl.bindTexture(gl.TEXTURE_2D, tex[i].image.tex || images.blank());
        gl.uniform1i(part.entry.U(tex[i].uniform), 2 + i);
      }
      gl.activeTexture(gl.TEXTURE0);
    }

    function drawWorld(part, role, world, E, cam, disc) {
      const entry = part.entry, U = entry.U;
      gl.useProgram(entry.prog);
      gl.uniform2f(U('uRes'), rw, rh);
      gl.uniform1f(U('uTime'), S.t - world.t0);
      gl.uniform3fv(U('uCam'), cam);
      gl.uniform1f(U('uRole'), role);
      gl.uniform4fv(U('uWin'), S.win);
      gl.uniform1f(U('uRing'), role ? 1 : S.ring);
      gl.uniform1f(U('uDisc'), disc);
      gl.uniform1fv(U('uE[0]'), E);
      gl.uniform1fv(U('uG[0]'), world.G);
      gl.uniform3fv(U('uPal[0]'), world.pal);
      gl.uniform1f(U('uFlow'), (now.flow + world.chase) % 8);
      gl.uniform4fv(U('uAudio'), audio4);
      gl.uniform1f(U('uVoid'), now.dark);
      gl.uniform1fv(U('uM[0]'), world.look, 0, NM);
      gl.uniform1fv(U('uMx[0]'), S.mx);
      gl.uniform4fv(U('uKick'), senses.o.kicks);
      // the mandala: the bass lends it light, and a kick's rings light it as they pass
      gl.uniform3f(U('uGround'), now.ground > 0.004 ? now.ground * (0.7 + 0.3 * S.swell) : 0, postDrive.o.ground[0], postDrive.o.ground[1]);
      gl.uniform3fv(U('uWave[0]'), postDrive.o.waves);
      gl.uniform2fv(U('uWaveAt'), S.anchor);
      gl.uniform2fv(U('uMelt'), postDrive.o.melt);
      gl.uniform4f(U('uGeom'), S.win[0], S.win[1], role ? S.win[2] : 0, rw / rh);
      bindImages(part);
      gl.drawArrays(gl.TRIANGLES, 0, role ? DISC_VERTS : 3);
    }

    // What the light has to know of the frame, and of each world in it.
    const lit = {
      win: S.win, mx: S.mx, dark: 1, lean: postDrive.o.lean, strip: strip.tex,
      sky: (world) => world.G[TYPES[world.type].sky] || 0,
      flow: (world) => (now.flow + world.chase) % 8,
      clock: (world) => S.t - world.t0,
    };

    // A program's first draw can cost a moment of its own (several backends
    // finish their work only then, for the exact state it is drawn in). Spend
    // it early, on a single pixel, in the state every world draw uses; the
    // builder reports when it is over. One program at a time.
    let warmPart = null, allWarm = false;
    const warmDraw = (e) => {
      gl.viewport(0, 0, 1, 1);
      gl.useProgram(e.prog);
      bindImages(warmPart);
      gl.uniform4f(e.U('uGeom'), 0, 0, 1, 1);
      gl.drawArrays(gl.TRIANGLES, 0, DISC_VERTS);
      gl.viewport(0, 0, rw, rh);
    };
    /** Call inside the scene pass (target bound, the worlds' draw state set). True if it drew. */
    function warmOne() {
      if (allWarm) return false;
      let left = false;
      for (let i = -1; i < worldIds.length; i++) {
        // the world we are about to dive into first
        const part = parts[i < 0 ? S.nxt.type : worldIds[i]];
        if (part.entry.warm === 2 || !usable(i < 0 ? S.nxt.type : worldIds[i])) continue;       // done, or never to be drawn
        left = true;
        warmPart = part;
        if (builder.warm(part.entry, warmDraw)) return true;
      }
      allWarm = !left;
      return false;
    }

    function toVoid() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.clearColor(0.004, 0.004, 0.016, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    function tidy() {
      gl.enable(gl.DITHER);
      gl.disable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ZERO);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.bindVertexArray(null);
      for (let i = Math.max(1 + mostImages, light.lastUnit); i > 0; i--) {          // (a world's images sit on units 2 and up)
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.useProgram(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
    }

    return {
      /** True while shaders are still building (for tooling; the quale itself never waits). */
      get busy() {
        if (builder.busy() || images.busy()) return true;
        for (const id of worldIds) if (usable(id) && !drawable(id)) return true;
        return false;
      },
      debug() {
        const b = {};
        for (const k of [...post.keys, ...light.keys, ...worldIds.map((id) => 'w:' + id)]) {
          const e = builder.get(k);
          if (e) b[k] = e.state === 'ready' ? Math.round(e.ms) + (e.warm === 2 ? '+' + Math.round(e.warmMs) : '') : e.state;
        }
        return { buildMs: b, parallel: builder.parallel, hdr: targets.isHdr(), res: [rw, rh], world: S.cur.type, look: S.cur.lookId, next: S.nxt.type, index: memory.index, u: +S.u.toFixed(3), w: +S.w.toFixed(3), x: [+(S.win[2] * rh * 0.5).toFixed(1), senses.hear.kick ? 1 : 0, +senses.o.kickEnv.toFixed(2), +senses.o.on.toFixed(2), S.drawInner ? 1 : 0],
          ears: { bpm: +senses.hear.bpm.toFixed(1), lock: +senses.o.beatConf.toFixed(2), build: +senses.o.build.toFixed(2), drops: senses.hear.dropCount, listen: +senses.listen.toFixed(2), gain: +senses.gain.toFixed(2) } };
      },

      resize(w, h, dpr) {
        W = Math.max(1, w | 0); H = Math.max(1, h | 0);
        density = dpr > 0 ? dpr : 1;
        blank = true;                 // (giving a canvas its size empties it)
        if (disposed || gl.isContextLost()) return;
        sizeTargets();
      },

      update(field) {
        // The field is read once, by the senses: from here on p is the sliders with
        // every bad value replaced by the last good one, dt the app's own step (one
        // step a frame, however long: the ears, the journey and the trails all take
        // the same one), o what the picture hears.
        const sensed = senses.take(field);
        const p = sensed.params, dt = sensed.dt, o = sensed.o;

        // the journey's seed: a fixed number, or tonight's
        const seedParam = Math.round(p.seed);
        if (seedParam !== memory.seedParam) {
          memory.seedParam = seedParam;
          memory.seed = seedParam || tonightSeed();
          reseed = true;       // another journey starts at its beginning: the worlds ahead are dealt again (never the one on screen)
        }

        // "dive now" is a momentary key: switching it on dives, and it is put back
        // a moment later so it can be pressed again (from the panel, from code, or
        // by a pattern). A stored "on" is not a press.
        if (p.dive !== diveSeen) {
          if (p.dive) { now.release = 0.25; if (diveSeen !== null) director.dive(); }
          diveSeen = p.dive;
        }
        if (now.release > 0 && (now.release -= dt) <= 0) {
          // (seen as off from here on: a press before the next frame is a new one)
          try { if (globalThis.qualia?.setParam?.('guardian', 'dive', false)) diveSeen = false; } catch { /* no panel to put back */ }
        }

        // the gaze: a slow wander, and the performer when the camera sees one
        now.presence += (sensed.seen - now.presence) * ease(dt, 1.5);
        const px = sensed.headX, py = sensed.headY;
        const wander = 1 - 0.7 * now.presence;
        const gx = clamp((0.7 * Math.sin(S.t * 0.47) + 0.3 * Math.sin(S.t * 1.3)) * wander + px * 1.6 * now.presence, -1, 1);
        const gy = clamp(0.6 * Math.sin(S.t * 0.39 + 1.0) * wander - py * 1.2 * now.presence, -1, 1);
        const kg = ease(dt, 5);
        now.lookX += (gx - now.lookX) * kg;
        now.lookY += (gy - now.lookY) * kg;

        govDrew = true;
        govPlain = S.cur.type === 'sigil' && !S.diving;
        govBusy = S.diving || builder.busy();
        if ((now.unjudged += dt) >= 0.5) {
          // (it moves nothing in the middle of a dive, and holds what it has while detail is set by hand or the page is hidden;
          // it is told how long ago the app last drew: what it had seen before a pause is not judged after it;
          // and how long it is until the next dive: what it begins has to be over by then)
          const sc = governor.step(now.unjudged, S.diving, detail !== 'auto' || document.hidden, sensed.gap, S.left);
          now.unjudged = 0;
          if (sc !== govScale) { govScale = sc; if (detail === 'auto' && !gl.isContextLost()) sizeTargets(); }
        }
        if (detail !== p.detail) { detail = p.detail; if (!gl.isContextLost()) sizeTargets(); }
        inp.aspect = (rw || W) / (rh || H);
        inp.height = rh || H;
        if (now.pace < 0) { now.pace = p.pace; now.wrath = p.wrath; now.glow = p.glow; now.trails = p.trails; now.echo = p.echo; now.trip = p.trip; }
        const ks = ease(dt, 12), kf = ease(dt, 3);
        now.pace += (p.pace - now.pace) * ks;
        now.wrath += (p.wrath - now.wrath) * ks;
        now.glow += (p.glow - now.glow) * ks;
        now.trails += (p.trails - now.trails) * kf;
        now.echo += (p.echo - now.echo) * kf;
        now.trip += (p.trip - now.trip) * kf;
        inp.pace = now.pace;
        inp.auto = p.auto;
        inp.mode = p.mode;
        inp.palette = p.palette;
        inp.look = p.look;
        inp.gazeX = now.lookX; inp.gazeY = now.lookY;
        inp.wrath = now.wrath;
        if (reseed) { reseed = false; director.redeal(); }
        if (!booted) {
          let pending = false, some = false;
          for (const id of worldIds) {
            if (id === 'sigil' || !usable(id)) continue;
            if (drawable(id)) some = true;
            if (!built(id)) pending = true;
          }
          if (some && pending) bootWait += dt;
          // (without off-thread compiles a build freezes the picture: never let one fall inside the journey)
          booted = !pending || (builder.parallel && bootWait > 4);
        }
        director.step(dt, inp);

        const kb = ease(dt, 1.4);
        now.dark += ((p.backdrop === 'sky' ? 0 : 1) - now.dark) * kb;
        now.ground += ((p.backdrop === 'mandala' ? 1 : 0) - now.ground) * kb;
        now.flow = (now.flow + dt * (0.05 + 0.25 * o.mids)) % 8;        // (the palette has eight colours: a whole turn is no change)
        audio4[0] = S.bass; audio4[1] = S.mids; audio4[2] = S.highs; audio4[3] = S.kick;
        const ku = ease(dt, 28), kd = ease(dt, 40);
        for (let i = 0; i < spec.length; i++) { const v = o.spec[i]; spec[i] += (v - spec[i]) * (v > spec[i] ? ku : kd); }

        const c = post.controls;
        c.dt = dt;
        c.trails = now.trails;
        // (a look made of light asks for more bloom and for echoes; against a bright sky it is not, and does not)
        c.glow = Math.min(now.glow * (1 + (S.bloom - 1) * now.dark), 2.5);
        c.kick = S.kick;
        c.lift = 0.05 * Math.min(1, c.glow);
        c.reOut.set(S.reOut);
        c.reIn.set(S.reIn);
        c.win[0] = S.win[0]; c.win[1] = S.win[1]; c.win[2] = S.drawInner ? S.win[2] : 0;
        c.anchor.set(S.anchor);
        c.reach = S.reach;
        c.echo = Math.max(now.echo, S.echo * now.dark);
        driveIn.mirrors = p.mirrors === 'auto' ? AUTO : +p.mirrors || 0;
        driveIn.phrase = o.phrases;
        driveIn.drops = o.drops;
        driveIn.build = S.build;
        driveIn.seed = memory.seed;
        driveIn.trip = now.trip;
        driveIn.dive = S.w;
        driveIn.leanX = px * now.presence; driveIn.leanY = -py * now.presence;      // (a head that goes down is +)
        driveIn.on = o.on;
        driveIn.bass = S.swell;
        driveIn.kick = S.kick;
        driveIn.reach = S.reach;
        const pd = postDrive.step(dt, driveIn);
        c.mirrors = pd.mirrors;
        c.mirrorN = pd.mirrorN;
        c.lens = pd.lens;
        c.fringe = pd.fringe;
        c.rings.set(pd.rings);
        c.turn.set(pd.turn);
      },

      render() {
        if (disposed || gl.isContextLost() || !W || !H) return;
        // Where a build holds the driver up, frames drawn now would only queue
        // behind it: leave the last one standing, if there is one.
        if (!blank && builder.stalling()) { builder.pump(); return; }
        blank = false;

        // The context is shared with whichever webgl2 fx ran before: set what we depend on.
        gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.STENCIL_TEST);
        gl.disable(gl.DITHER);                                       // (heights go into bytes: they are to be the ones written)
        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        gl.colorMask(true, true, true, true);
        gl.blendEquation(gl.FUNC_ADD);
        gl.depthMask(true);
        gl.depthFunc(gl.LESS);
        gl.bindVertexArray(vao);
        gl.activeTexture(gl.TEXTURE0);

        // (a world whose shader failed is not waited for: the frame goes on without it,
        // so the others still get their first draws and the journey can leave it)
        // The very first time, the browser's first dozen frames are only cleared, also where the programs are there at once
        // (the browser has them from an earlier visit): they are what the governor learns the display's pace from, and the
        // GPU's must not be taken for it. (A hidden page has no frames of its own to learn from.)
        const outer = parts[S.cur.type], gone = outer.entry.state === 'failed';
        const early = builder.parallel && !learnt.disp && rafs < 14 && !document.hidden;
        if (early || !post.ready() || !light.ready() || !(gone || outer.entry.state === 'ready') || !scene.ok || !painted.ok) toVoid();
        else {
          // ── the worlds ──
          // Both are drawn in one and the same state (depth-tested and
          // depth-written), so each program is only ever one pipeline.
          gl.bindFramebuffer(gl.FRAMEBUFFER, painted.fbo);
          gl.viewport(0, 0, rw, rh);
          gl.clearColor(0, 0, 0, 0);                  // (alpha is the figure's coverage: none yet)
          gl.clearDepth(1);
          gl.enable(gl.DEPTH_TEST);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          if (warmOne()) gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          // the next world first, as a disc nearer than the frame: the depth test
          // then spares the outer world every pixel the window covers
          const inner = S.drawInner && ready(S.nxt.type);
          strip.colours(0, S.cur.pal);
          strip.colours(1, S.nxt.pal);
          strip.values(2, spec);
          strip.send();
          if (inner) drawWorld(parts[S.nxt.type], 1, S.nxt, S.R, S.camIn, S.discIn);
          if (!gone) drawWorld(outer, 0, S.cur, S.E, S.camOut, S.discOut);

          // ── the light, over both in the same way ──
          lit.dark = now.dark;
          light.render(painted, scene, lit, gone ? null : S.cur, S.camOut, inner ? S.nxt : null, S.camIn);
          gl.disable(gl.DEPTH_TEST);

          // ── compose, bloom, grade → canvas ──
          post.render(scene, painted.more[1], W, H);
        }
        tidy();
        // One piece of background work a frame, after the frame's own draws (the
        // first frame goes out before any build is submitted): a shader's
        // status, or one image upload.
        if (frames++ > 0 && !builder.pump()) images.pump();
      },

      dispose() {
        disposed = true;
        cancelAnimationFrame(rafId);
        if (gl.isContextLost()) return;
        tidy();
        post.dispose();
        builder.dispose();
        images.dispose();
        targets.free(scene);
        targets.free(painted);
        light.dispose();
        strip.dispose();
        gl.deleteVertexArray(vao);
      },
    };
  },
};
