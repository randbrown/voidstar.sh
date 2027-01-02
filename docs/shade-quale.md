# Shade — running pasted shader fragments

**Shade** (`shade`) is a quale that runs a piece of fragment-shader code pasted in from
Shadertoy, GLSL Sandbox or The Book of Shaders, and drives it from qualia's audio analysis and
pose tracking. A pasted piece of code, as kept in the library, is called a **fragment**.
"Shade" always means the quale; "fragment" always means the code.

Source: [`src/lib/qualia/fx/shade.js`](../src/lib/qualia/fx/shade.js) and
[`src/lib/qualia/fx/shade/`](../src/lib/qualia/fx/shade/). Checks:
`node scripts/check-qualia-shade.mjs` (part of `npm run check`).

## Using it

1. Pick **Shade**. A built-in fragment ("lattice") is on stage before anything is pasted.
2. Paste code into the box in the params panel and press **compile**. The fragment on stage
   stays until the new one is built; if it does not build, the error is shown with the line
   number of the pasted text, and the stage does not change.
3. Under **knobs**, tick up to 8 of the fragment's own named constants. Each becomes a slider
   (`k1`…`k8`, labelled with the constant's name) and can be routed from any modulation channel.
4. Give it a name and press **save** to keep it in the library. Saved fragments are picked from
   the list at the top of the panel.

Try a fragment before a set, not during one. What it costs is only known once it runs.

### What can be pasted

| Dialect | Recognised by | Notes |
|---|---|---|
| Shadertoy | a `mainImage(out vec4, in vec2)` function | The **Image** tab, plus an optional **Common** tab in its own box. A Common tab that renames the reserved words so the shader also runs standalone (`#define main shadertoy_main`, `#define gl_FragCoord …`, `#define uniform mediump`, common in demoscene intros) works: the wrapper `#undef`s `main`, `gl_FragCoord`, `gl_FragColor`, `uniform`, `in` and `out` before its own `main()`. |
| GLSL Sandbox / Book of Shaders | `void main()` writing `gl_FragColor` | `time` / `resolution` / `mouse` and `u_time` / `u_resolution` / `u_mouse`. Built as GLSL ES 3.00 with the old words defined onto the new ones, so `fwidth` and `dFdx` work. |

Not supported in this version:

- **Buffer A–D tabs** (multi-pass shaders, feedback, trails). The Image tab of such a shader
  compiles but shows nothing useful.
- **Shadertoy's own textures, cubemaps, videos and keyboard input.** Each `iChannel` can be set
  to `noise` (256² RGBA; green and alpha are red and blue moved by (37, 17), the layout many
  value-noise functions rely on), `grey`, `audio` (512×2: spectrum row, waveform row, as on
  Shadertoy), `camera` (the live camera), or `none`.
- A fragment that brings its own `#version 300 es` `main()`.

## What drives a fragment

### Controls that work on any fragment

| Param | Effect | Default modulation |
|---|---|---|
| `speed` | Rate of the fragment's clock. `iTime` is integrated, so a surge never makes it jump. | `audio.bass`, `audio.beatPulse` |
| `orbitSource`, `orbit` | Drives `iMouse`, which most 3D fragments use as their camera. `sway` (movement relative to the performer's rest pose), `head`, `hands`, `drift` (a slow wander), `off`. A slow wander stays underneath in every mode, and is all there is when nobody is tracked. | — |
| `zoom`, `spin`, `mirror` | Change the pixel coordinate the fragment is asked about: zoom about the centre, a steady rotation, and `x` / `quad` / `kaleido` mirroring. | `audio.beatPulse`, `pose.rel.shoulderSpan` on `zoom` |
| `hue`, `gain` | Hue rotation and brightness applied to the fragment's output. | `audio.beatPulse` on `gain` |
| `detail` | `auto` lets the governor choose the internal resolution; `full` / `balanced` / `light` / `tiny` pin it at 100 / 72 / 50 / 25 %. | — |
| `fragment` | Name of the library entry on stage (`''` = the built-in). Hidden in the panel; the library list sets it. | — |
| `reactivity`, `poseReactivity` | Scale every audio-driven and pose-driven input, including knob routes and the `q*` uniforms. | — |

### Knobs: the fragment's own constants

The panel lists top-level `const float|int NAME = <number>;`, plain numeric globals, and
`#define NAME <number>`. Ticking one rewrites its declaration (in place, so line numbers hold)
to `#define NAME (qK[n])`, and binds it to slot `k1`…`k8`.

- A slot runs 0…1 across the knob's **from / to** range. The opening range puts the author's
  value at 0.5 (a float `v` gets `0…2v`; an int `n` gets `n ± n/2`).
- Each knob takes up to two **routes**: a channel from `CHANNEL_IDS` and an amount, added to the
  slot in slot units (1 = the whole range). Audio routes scale with `reactivity`, pose routes
  with `poseReactivity`.
- Float knobs may be driven past their range. **Integer knobs are clamped to their range**
  whatever a pattern or a route sends: they are usually loop counts, and a loop count of 10 000
  would hang the GPU.
- Listed but not tickable, with the reason: constants of mathematics (`PI`, `EPSILON`, …),
  constants another global is built from, array sizes, `switch` cases, `#if` operands, globals
  the code assigns to, and names declared more than once.
- The scan reads the text; it is not a compiler. If a fragment fails to build with its knobs
  handed over, it is built as written and the panel says so.

Knob ranges and routes belong to the fragment and are saved with it. The slot positions
(`k1`…`k8`) are ordinary params: they persist, travel in qualems, and can be set from code.

### Uniforms

Shadertoy dialect: `iResolution`, `iTime`, `iTimeDelta`, `iFrame`, `iFrameRate`, `iMouse`,
`iDate`, `iSampleRate` (44100), `iChannel0`…`3`, `iChannelResolution[4]`, `iChannelTime[4]`.

Both dialects also get qualia's own, for hand-wiring a fragment:

| Uniform | Type | Holds |
|---|---|---|
| `qBands` | `vec4` | bass, mids, highs, total (0…1) |
| `qBeat`, `qMids`, `qHighs` | `vec2` | transient active (0/1), decaying pulse |
| `qRms`, `qPitch`, `qMotion` | `float` | level, pitch class, movement energy |
| `qHead`, `qWristL`, `qWristR` | `vec3` | x (screen-right), y (up), both 0…1; visibility |
| `qCrowd` | `vec4` | audience x, y, energy, count |
| `qK[8]` | `float[]` | the knob slots, as the fragment's numbers |

A fragment that uses none of these still runs on Shadertoy unchanged.

### From code

```js
stack(
  quale("<null shade>").slow(8),                    // the quale lane owns the stage
  qshade("<dunes seascape 8k_intro_sk8>").slow(16), // which fragment shade shows
  qset("k1", sine.range(0.2, 0.9).segment(16)),     // ride a knob
)
qualia.shade("supernova")   // the same, once; qualia.shade() reads, qualia.shades() lists
```

`qshade` / `qualia.shade` take a fuzzy name: any case, underscores for spaces, a unique start
or part (`sk8` finds `8k Intro - Sk8`), `builtin` for the built-in. `qualia.shade` switches to the
shade quale if another is up; the `qshade` lane never does (the name waits for the next time
shade comes up), so it can sit beside `quale("<null shade>")`. `qset("fragment", …)` still works but wants the exact name, with shade
already on stage. Picking a fragment in the panel prints its `qualia.shade('…')` call in the
command log (training mode).

A name the device does not have leaves what is on stage and shows a notice in the panel.
Qualems carry the fragment's **name**, not its code: share links stay small, and a link cannot
make someone else's GPU run code they have not seen.

## Realtime safety

A fragment is somebody else's code, of unknown cost. Three things keep it from hurting a set.

- **Builds never block.** Compiles go through `makeBuilder`
  ([`fx/guardian/engine.js`](../src/lib/qualia/fx/guardian/engine.js)):
  `KHR_parallel_shader_compile` where present, a fence fallback otherwise, and a first draw on
  one pixel before the fragment is shown. Nothing on the render path queries compile status.
- **The governor** ([`shade/governor.js`](../src/lib/qualia/fx/shade/governor.js)). The fragment
  is drawn into an offscreen target at a fraction of the canvas and stretched to fit. A new
  fragment starts at 50 %, is raised while it holds 30 fps and lowered when it does not; the
  level it settles on is saved with it. Only frames the app was free to draw are judged, so the
  15 fps cap while an editor panel is open, or a performer's own cap, is not read as a slow
  GPU. The panel shows the current size (`drawn at 72% · 1382 × 778 · auto`).
- **Blame marks** ([`shade/store.js`](../src/lib/qualia/fx/shade/store.js), `localStorage`,
  written synchronously):
  - A named fragment is marked *loading* until the GPU confirms (by fence) that it finished
    its first 8 frames. If that mark is still set at the next start, the page died under the
    fragment: it is marked **suspect**.
  - If the GL context is lost while a fragment is on stage, and the fragment is still loading
    or has never run a clean minute, it is marked suspect at once. Core rebuilds the quale
    250 ms after a lost context; without the mark it would load the culprit again.
  - A fragment that has run a clean minute is *proven*. It is reloaded after one lost context
    (a sleep/wake GPU reset should not blacklist a good fragment); a second loss within a
    minute marks it suspect.
  - A suspect fragment is never loaded automatically. It shows ⚠ in the list; **try again**
    clears the mark and loads it. Saving different code under the same name clears *proven*.

`create()` throws only if the built-in itself cannot be built, which is a platform failure;
core then falls back to the last working quale. A pasted fragment that fails stays a message
in the panel.

## Library, files and Drive

- Library: IndexedDB `voidstar.qualia.fragments`, one record per name:
  `{ format: 'qualia-fragment', v: 1, name, source, common, dialect, channels, knobs, k, level,
  credit, addedAt, updatedAt }`. `knobs` holds each ticked constant's slot, range and routes;
  `k` the slot positions at save time; `level` the governor level it settled on.
- **export** / **import**: the same record as a `.fragment.json` file.
- **↑ drive** / **↓ drive**: the library to and from `voidstar_qualia/fragments/`
  (see [`qualia-drive-sync.md`](qualia-drive-sync.md)). Fragments there can also be added from
  the qualem card's Drive browser. Imported and Drive fragments are added to the library, never
  run on arrival.
- Pasting a whole fragment over another starts a new draft: the name, credit, channels and
  knobs of the one it replaced are cleared, so **save** cannot put new code under the old name
  or the old author's credit.

### Licence

Most Shadertoy code is **CC BY-NC-SA 3.0** unless its author says otherwise. The credit line is
filled from the fragment's opening comment and kept with it. Whether a given fragment suits a
paid gig or a monetised recording is the performer's call. No third-party shader code is
committed to this repository; the built-in was written for it.

## Files

| File | Holds |
|---|---|
| `fx/shade.js` | The quale: params, build queue, per-frame inputs, render, panel callbacks |
| `fx/shade/dialect.js` | Dialect detection, the wrapper source, compiler-log lines mapped back to the paste |
| `fx/shade/knobs.js` | Constant scan, rewrite, ranges, the integer clamp |
| `fx/shade/governor.js` | Internal-resolution level from frame times |
| `fx/shade/store.js` | IndexedDB library, record validation, blame marks |
| `fx/shade/panel.js` | The paste box, library list, knob list |
| `fx/shade/builtin.js` | The built-in fragment |

Shade's panel renames and hides the generic param rows for the knob slots through
`opts.panel.relabel(id, text)` / `opts.panel.setHidden(id, hidden)`, which `create()` receives
from core (see the fx README).

## Not yet

- Buffer A–D with float targets, and previous-frame feedback.
- Import by Shadertoy id (needs the user's own API key) and ISF files.
- A live GLSL editor panel.
- Frame rate on real hardware has not been measured: the checks run in software-rendered
  headless Chromium, where frame times say nothing about a GPU.
