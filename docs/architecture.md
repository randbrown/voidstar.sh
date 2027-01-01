# Architecture, tech stack & realtime budgets

The technical companion to [`AGENTS.md`](../AGENTS.md). This is the *why* behind the stack and the
hard numbers a realtime instrument has to hit. For per-subsystem detail, follow the links in
`AGENTS.md`.

---

## 1. What kind of software this is

voidstar.sh is a **browser-native audiovisual live-coding instrument** (a "performance
workstation"). It sits at the intersection of three established traditions, and it helps to know
the vocabulary when reading/writing code and docs:

- **Live coding** (TOPLAP / algorave lineage) — the audio side is **Strudel** (the JS port of
  TidalCycles); the visual side bridges to **Hydra**, a live-coding *visual synthesizer*. Our fx
  engine is, in industry terms, a visual synth; a "quale"/"qfx" is one of its patches/generators.
- **VJ / visualist tooling** — comparable products are TouchDesigner, Resolume, VDMX, MadMapper,
  Notch. The "active fx + overlay post-FX + projector/OBS output" model is the VJ "media server"
  pattern.
- **Digital musical instruments (DMI / NIME)** — the rig, looper, and vox stack are software
  analogues of an amp modeler (cf. **NAM** neural amp modeling), a loop station, and a vocal
  processor (cf. TC-Helicon VoiceLive, Eventide Harmonizer). The audience layer is "networked /
  participatory performance."

Use these terms in docs and commit messages; keep the project's own coinages (qualia, quale,
entanglement, Ramblin' Visioneer) for product/brand surfaces.

---

## 2. Stack at a glance

| Layer | Choice | Notes |
|---|---|---|
| Site framework | **Astro 6** (static output, no SSR adapter) | `astro.config.mjs`, `site: https://voidstar.sh`, mdx + sitemap |
| Language | **Vanilla JS + JSDoc types** | No TypeScript build, no VDOM/React. JSDoc typedefs in `src/lib/qualia/types.js` give editor IntelliSense without a TS toolchain. |
| Hosting | **Cloudflare Pages** | `wrangler.toml`; auto-deploy on push to `main` (ungated — `.github/workflows/ci.yml` runs `npm run check` + build on every push/PR as the regression gate). Output `dist/`, Node 22. |
| Audience signaling | **Cloudflare Worker + Durable Object** | `workers/entangle-signal/` — deployed separately. SQLite-backed DO, WebSocket Hibernation API. |
| Large media | **Cloudflare R2** | `voidstar-media` bucket for the Video quale's source clips (CORS in `infra/r2/`). Not where recordings go. |
| Audio | **Web Audio API** (native) + **Tone.js 15** (sequencer only) | Multi-context by design — see §5. |
| DSP | Custom **AudioWorklets** + **signalsmith-stretch** (WASM) | Neural amp LSTM, formant phase-vocoder, looper recorder; time-stretch via signalsmith. |
| Visuals | **Canvas2D + raw WebGL2 + Three.js 0.165** | Each fx picks its `contextType`. Three renderer is core-owned and shared. |
| Live coding | **Strudel** (CDN) + **Hydra** (CDN page globals) | Loaded at runtime, not bundled. |
| Pose / vision | **MediaPipe Tasks-Vision** (CDN) | `pose_landmarker_lite`, run in a worker. |
| Persistence | **localStorage** (params/presets) · **IndexedDB** (loop PCM) · **OPFS + File System Access** (recordings) | |

Heavy third-party libs (Strudel, Hydra, MediaPipe, qrcode, Trystero) are **lazy-imported from
CDN ESM at runtime**, never bundled — this keeps the static build tiny and lets the app degrade if
a CDN is unavailable. Bundled npm deps are deliberately few: `astro`, `three`, `tone`,
`signalsmith-stretch`, `fix-webm-duration` (+ astro integrations).

One first-party module is split out the same way: the **Code** quale scrolls the project's own
source, a ~5 MB `?raw` glob that lives in its own chunk (`fx/code-source.js`) and is imported on
the quale's first activation, so `/qualia` doesn't parse it at boot (the main script went 8.4 →
2.9 MB). `page-init.js` fetches the chunk once, ~20 s after boot at idle, purely so the service
worker has it cached for an offline set.

---

## 3. Page topology

- **`/qualia`** (`src/pages/qualia.astro`, the standalone workstation shell) — the instrument.
  Has its own PWA manifest, service worker, build-stamp, and Eruda debug overlay. It does **not**
  wrap `BaseLayout`. All behavior is wired in `src/lib/qualia/page-init.js`.
- **`/lab/entangle`** (`src/pages/lab/entangle.astro`) — the audience-participant phone page.
  Deliberately lightweight: no viz engine, just `entangle-client.js`. Reached by scanning the QR.
- **`/lab/cymatics`, `/lab/spectrum-pose`, `/lab/pose-particles`** — legacy standalone experiments
  (each is a self-contained Astro page with all logic inline). The qualia harness was extracted
  from these. Keep them working; don't extend them.
- **`/lab/qualia`** — a permanent meta-refresh **redirect to `/qualia`** (promoted out of the lab).
- Marketing/content: `/`, `/about`, `/videos`, `/posts/*`, `/lab`.

**Installable apps (PWAs).** `/qualia`, `/lab/setlist`, `/lab/mind`, and `/lab/tether` are each
meant to install as their **own** standalone desktop/home-screen app. Each ships a dedicated
manifest (`public/manifest-<app>.webmanifest`) with a unique `id`, a **narrow `scope`**
(`/qualia`, `/lab/setlist`, `/lab/mind`, `/lab/tether`) so an install owns only its own routes,
and its own color-coded icon set (`public/icon-<app>-*.png`, built by
`scripts/gen-app-icons.mjs`: crystal-lotus star-eye qualia · chart-lines planet with an
accretion-gold orbit setlist · neural-orb brain mind (ghost green / neural magenta) ·
crystal-lotus bolt tether; qualia/mind/tether are raster art from `src/assets/art/app_icons/`,
setlist is generated SVG in the same language, the `any` icons are shaped glyphs on transparent,
the maskable ones full-bleed). Tether
(formerly "spooky" — `/lab/spooky` now redirects) installs `display: fullscreen` (it's a stage
remote) and persists its room + control token
from the last scanned QR so a home-screen launch reconnects without the URL fragment. The root `public/manifest.webmanifest` (`id`/`scope` `/`) is the whole-site app. Keep
each lab's scope narrow — a broad `/` scope makes one install swallow the entire site into a single
window, which is exactly the "it's all one app" bug this split fixed. The service worker
(`/sw.js`, origin-wide) is shared across all of them.

**Offline / lie-fi boot rule.** An installed app must launch from cache with no usable network —
including *lie-fi* (plane or captive-portal wifi, where `navigator.onLine` is true but requests hang
instead of failing). Three pieces keep that true; don't regress them:
- `sw.js` serves navigations network-first but falls back to the cached page after
  `NAV_TIMEOUT_MS` (3 s) instead of waiting out the browser's connect timeout.
- Google Fonts load non-blocking (`media="print" onload="this.media='all'"`). A render-blocking
  cross-origin `<link rel="stylesheet">` or a classic `<script src="https://…">` in `<head>` blocks
  first paint on lie-fi, whatever the SW does, so never add one.
- `StyleGuard` probes that the origin actually answers before wiping SW caches to self-heal.
  Otherwise a lie-fi page that loads slowly would delete the only copy that can run offline.

- Cross-origin runtime caching (Strudel bundle, samples, soundfonts, models, fonts) lives in
  unversioned `voidstar-cdn-1` / `voidstar-media-1` caches that SW version bumps keep. StyleGuard
  only clears the versioned `voidstar-v<N>` shell caches. See `docs/livecoding.md` → Offline use.

The app data layers (setlist, mind) are already local-first: IndexedDB is the source of truth,
edits set a dirty flag, and Drive sync runs off the boot path and catches up when the network
returns. Keep Drive/GIS/Spotify work off the first render.

`page-init.js` (~5,100 lines) is the imperative integration layer that assembles `core` + `mesh` +
`audio` + `pose` + the panels + the keymap/MIDI handlers + export/import. It is the largest single
file and the primary structural refactor target (see `plans/maintenance-backlog.md`).

---

## 4. The qualia render core

`core.js` (`createCore`) is the host: it owns the viz `<canvas>`, **one** `requestAnimationFrame`
loop, the DPR cap, and exactly one active fx instance (switching tears down then rebuilds). It is
deliberately ignorant of audio/pose/strudel internals — they're injected — and it is the strongest,
cleanest module in the tree. Treat its design as the reference.

**The single most important realtime decision: three decoupled cadences in one rAF loop.**

| Cadence | Default | Drives | Why decoupled |
|---|---|---|---|
| **rAF tick** | display refresh | the whole loop; `dt` clamped to 0.05s | — |
| **Reactivity tick** | ~60 Hz (`setReactFps`) | `audio.tick`, band smoothing, beat/edge detectors (`onTick`) | A 120/144 Hz panel must not run audio analysis 144×/s and starve the **Strudel cyclist** (which schedules audio events ahead of time). Audio reactivity is pinned to a sane rate independent of display refresh. |
| **Viz render** | ≤ display, raised when editors open (`setAuxFps`) | `computeChannels → resolveParams → fx.update → fx.render → onFrame` (overlay, recorder) | While the Strudel or sequencer editor is open, the page *lowers* the viz framerate (15 fps) to give the main thread back to live coding. The rig panel does not count: it is open for most of a set and the cap reaches the projector window and recordings. |

The frame-cap uses **slop scaled to real tick length** so a 60-cap actually hits 60 on a 60 Hz
panel but can't overshoot on 144 Hz. The `update`/`render` split lets the loop skip render under
pause without breaking simulation.

**Per-frame data — `QualiaField`** (`field.js`, typed in `types.js`): `{ dt, reactDt, renderDt,
fps, time, audio, pose, crowd, params, channels }`. Plugins read state **only** through this object
— never globals — which is what makes them swappable and live-codeable.

**Modulation** (`modulation.js`) is the system's best abstraction: named scalar *channels* derived
from the field — `audio.*` (11, incl. `audio.pitch` / `audio.pitchClass` / `audio.pitchConf` —
the rig tuner's clean monophonic pitch, so `audio.pitchClass`→hue makes a quale track *what note*
the steel is playing; 0 when the rig isn't capturing), `pose.*` (8), `crowd.*` (8, the audience),
`time.*` (6 LFOs with
incommensurate periods so auto-pilot visuals don't visibly loop). An fx declares `modulators` on a
numeric param; `resolveParams` bakes `base ⊕ source*amount` into `field.params` each frame, scaled
by the fx's `reactivity` / `poseReactivity` masters and the user's per-modulator weight. The result
is discoverable in the UI (a pill with a live meter) and targetable from Strudel.

**Three.js ownership:** the `WebGLRenderer` is created once per canvas by core and **shared** across
all `three` quales — quales must not dispose it (see `three-host.js`). This fixed a real
lost-context bug. WebGL2 contexts are created with `preserveDrawingBuffer: true` so the overlay's
post-FX (ASCII/mosh/edge/stitch) can read pixels back from any fx.

**Overlay post passes** (`overlay.js` + `post-mosh.js` / `post-stitch.js` / `post-voxel.js`): mutually-exclusive
full-frame glitches over the active fx — ASCII, data-mosh, edge-detect, stitch, voxel, negative. ASCII draws one
fillText per row; its colour modes tint a white glyph mask with the downsampled frame (`source-in`) rather than
drawing per cell. Data-mosh is a real
motion-vector melt (WebGL2, offscreen ≤960px sim): per-macroblock motion estimation between
consecutive frames advects a persistent buffer (I-frame-removal emulation), still regions heal,
a `cycle` timer lands periodic clean keyframes, beats fire block-teleport bursts + rainbow residue;
falls back to a Canvas2D smear without WebGL2. Stitch is a palette-quantized tile mosaic (tatreez /
theme / mono palettes) with a cross-stitch texture, pose-bbox cell subdivision, and beat-spawned
word pills from a user-editable list. Voxel extrudes the frame into a 3D cube field (WebGL2, one
instanced draw: a cube per grid cell, colour from the cell, height from its brightness, dark cells
dropped as void, ≤48k cubes) under a drifting perspective camera (tilt / orbit / zoom, beat dolly
kicks); a tiny grid-res ping-pong pass eases heights so video noise doesn't strobe the towers.
Falls back to a flat block mosaic without WebGL2.

**Crawler layer** (`crawler.js`, composited by `overlay.js` on the pose canvas, so it stacks with any
glitch and lands in recordings for free): a procedural spider — eight (or six) two-bone IK legs on
an alternating-tetrapod gait (4–8 legs), home-position stepping — that walks over whatever the stage shows,
chasing the pointer, the most visible wrist, or wandering. Feet don't land on the ideal spot: the
overlay keeps a ≤128-cell-wide luma + gradient *feature grid* of the composited scene (Hydra ⊕ fx
canvas, or the active post canvas, with Strudel's `.pianoroll()` / `.scope()` draw canvas screened on
top — the pose canvas sits above `#test-canvas`, so the crawler walks over the pattern's visuals and
its feet grip notes and scope traces), refreshed every fourth frame, and each step seeks the strongest
edge within reach and boxes the bright blob it grips — the pixel-space answer to Rybin's DOM
`elementFromPoint` trick — and re-prints the gripped patch as a glowing ghost (zoomed / tilted /
skewed / inverted per foot, `reblit`). Up to four creatures (`count`, or `'pose'` for one per
tracked person, each chasing its own person); with the logo mark up they climb it, feet latching
onto its perimeter (`follow: 'logo'`, also the auto fallback). Legs run 4–8; odd counts add one
unpaired leg trailing straight back. The body is an outline, a see-through negative of the raw scene clipped to the body cell itself (`lens`),
or a gravitational lens (`void`: the body becomes an orb whose perimeter the hips move onto; inside
it seven annular slices of the raw scene are pulled and twisted harder toward a small true-black
singularity; the legs sit evenly around the orb; the outline is stroked on top with a dot at each hip, and nothing
outside it is touched).
Audio: beat pulse quickens steps + bounces the body, bass crouches it, highs make the legs tremble;
the gait is *quantized* to a transient train (`quantize`: highs = hats by default, mids = snare,
beat = kick, or off) — a leg that wants to step waits for the next hit, swings short enough to
land before the one after, the body's top speed and turn rate are hard-capped (a silk tug can't overshoot them) so the hits set
its pace even on a sparse kick or snare train — hits are latched at the reactivity cadence so a
viz frame cap can't drop them — and the gait
free-runs again after 1.5 s without a hit (overstretched legs always step). Everything is lazily built on first enable and allocation-free per
frame; the sim is DOM-free and covered by `scripts/check-qualia-crawler.mjs`. Toggled in the
topbar layers ▾ group (hotkey ⇧B), tuned in the crawler card, persisted in settings + qualems,
`qualia.overlay('crawler', on)` / `qualia.crawler({…})` from code.

*Code footholds* (`code`, on by default): while the Strudel editor is open and **not focused**, the
page (`crawler-code.js`) scans the words CodeMirror is showing — a Range rect per word over the
visible `.cm-line`s, every 200 ms, ≤512 words, nothing written to CodeMirror's DOM — and the sim
grips them like the logo rect: a foot landing within half a reach of a word stands on its midline,
boxes exactly that word, and the reblit pass re-prints the word's text (zoomed / tilted / skewed /
knocked out). `follow: 'code'` (and the auto fallback after pointer + pose) reads along the code,
mostly a few words forward, sometimes a jump. The editor panel (z18) is above the pose canvas, so
the part of a creature inside the Strudel panel's rect (header included) is drawn on `#qualia-crawler-top` (pointer-events
none, after the panels in DOM order, its z-index matched to the panel's: 18, or 19 once
click-to-front raises it) and the pose canvas draws the rest under complementary clips. While
anything in the Strudel panel has focus (typing, or a header control) the holds drop and the top
canvas hides at once: the creature is back under the code until you click off the panel. Only the pose-canvas half is recorded (the editor text isn't either), and the top
canvas doesn't ride the cam walk (the editor doesn't).

**Cam walk** (`cam-walk.js`) is a top-level virtual-camera drift over the whole scene stack (Hydra +
fx canvas + transition freeze-frame + overlay — never the camera panel or UI): random pan (up to
±60% of the stage), exponential zoom (up to 20×), and unbounded rotation (a spin velocity, so the
frame can roll upside down or past 360° between re-aims). Each gated hard beat re-aims ONE axis
round-robin (sometimes two); the very hardest kicks (the shared hard-kick detector) re-aim all
three with a zoom punch, and an idle fallback keeps it wandering without audio. Applied as a
compositor-only CSS transform (zero pixel cost) with an auto cover-zoom computed from the actual
angle/offset so edges never show. Per-layer scope toggles choose whether Hydra, the pose overlays,
and the glitch post ride the walk or stay screen-pinned (the ascii/mosh/edge/stitch/voxel passes render to their
own `postCanvas` under the pose canvas — display:none when idle — precisely so they can be scoped
independently; a pinned post re-reads the raw fx buffer, so an active full-frame glitch hides the
walk — a deliberate "fixed HUD" look). The recorder composite mirrors the same matrix and scoping
so recordings match the live view. Toggled by the topbar `walk` button (post ▾ group, hotkey `U`),
tuned in the walk card, persisted in settings and qualems.

---

## 5. Why audio runs in multiple AudioContexts

There is **no single master bus.** Each sound-making subsystem runs in its own `AudioContext` and
writes to `ctx.destination`; the OS sums them at the device. This is intentional, and unifying them
would break things:

- **The rig + looper need a *native* `AudioContext`** because the native `AudioWorkletNode`
  constructor rejects Tone's wrapped (standardized-audio-context) nodes — the looper-recorder and
  neural-amp worklets simply won't instantiate in Tone's context.
- **The sequencer uses Tone's context** for sample-accurate `Transport.scheduleRepeat`.
- **The vocoder owns a private context** so it can't be caught by Strudel's destination mute or the
  sequencer's Tone master.
- **Strudel** mutes globally via `Tone.Destination.mute` and monkey-patches `AudioNode.connect`;
  the sequencer/looper tag their output nodes `__qualiaBypassMute` so Strudel's mute-gate leaves
  them alone.

Because there's no master bus, **every track hangs its own brickwall limiter** (`limiter.js`,
ceiling −1 dB) just before its destination. The **mixer** (`mixer.js`) is therefore a *surface*
over scattered per-subsystem controls, not a real summing node — each channel adapter calls into
the owning module.

Cross-context audio is bridged for two consumers:
- **Visual reactivity:** each source's analyser is `adopt`ed into `audio.js`, which merges them into
  the single `AudioFrame`.
- **Recording:** a lazily-created recordable-mix `AudioContext` re-sources adopted analysers via
  `MediaStreamAudioDestinationNode` so the screen recorder captures everything.

---

## 6. Realtime performance budget (the hard numbers)

**Visuals**
- Target **30+ fps at 1080p on an integrated GPU**; stretch 60.
- Global DPR cap **1.5×** (a 1920×1080 viewport → ≤ 2880×1620 backing buffer). Heavy fragment
  shaders may declare `maxDpr: 1.0` to halve fragment work on hi-DPI screens (Fractal, at 800
  iterations a pixel, declares 1.25). The fx GL contexts ask for `powerPreference:
  'high-performance'` so a dual-GPU laptop lands on the discrete GPU. A quale that governs
  its own internal resolution (Guardian) may declare more than 1.5: phones then get a finer canvas,
  never more than 1080p's pixels, and never more than a cap the performer set.
- The hot path (`update` + `render`) must allocate **zero** per frame. Pre-allocate in `create()`,
  reuse buffers/Path2D/ImageData forever. (Current allocation hotspots are tracked in the backlog.)

**Audio (stricter — this is non-negotiable)**
- Worklet `process()` must be **allocation-free and lock-free**. The neural amp is the hottest work
  in the app; treat anything there as expensive and prefer lookup tables / WASM-SIMD over naive
  scalar JS. The NAM WaveNet backend is the worked example — scalar JS cost ~100% of a core, the
  SIMD kernel (`qualia/wasm/nam-wavenet.c`) does it in ~15% (see `docs/audio-engine.md`).
- Never rebuild large buffers (waveshaper curves, IRs, noise) on the audio thread or on every
  knob tick — quantize/cache by value and rebuild only on meaningful change.
- The reactivity tick is decoupled (§4) specifically to protect the Strudel cyclist's lookahead.
  Anything you add to `onTick`/`onFrame` runs every cadence — keep it cheap and `try/catch`-guarded.

**Memory / lifecycle**
- WebGL/Three fx must release GPU resources in `dispose()`. Canvas2D-only fx can no-op.
- Long sets toggle cameras, fx, and panels repeatedly — disposal leaks compound. Several modules
  currently lack teardown (tracked in the backlog); new code should ship a `dispose()`.

**Degradation ladder** (apply in order under load): lower DPR → fewer particles → drop optional
overlay passes → idle mode. A feature that can't degrade isn't done.

---

## 7. Recording & export

Two unrelated pipelines:

- **Screen recorder** (`recorder.js`): composites fx + overlay into one canvas, `captureStream(30)`
  + the recordable audio mix → **MediaRecorder** (video bitrate scales with the frame: 4 Mb/s to
  ~720p, 8 at 1080p, 12 max). Prefers MP4 (H.264+AAC) with a carefully ordered
  codec candidate list (high profiles first, because Chrome Android *reports* Baseline support then
  throws `EncodingError` on large canvases). Sinks in priority order: File System Access
  direct-to-disk → OPFS → in-memory blob, with belt-and-braces recovery copies. Post-processing
  fixes MediaRecorder's missing-duration bug (`fix-webm-duration` / `fixMp4Duration`) and appends a
  **SMPTE `tmcd` timecode track** + wall-clock `creation_time` (`mp4-timecode.js`) so clips align
  on an NLE timeline. Output is variable-frame-rate; the CFR-normalization ffmpeg recipe is in the
  root `README.md`.
- **Set/loop export** (`zip.js` + `wav.js`): a dependency-free store-only ZIP bundles a `.qualem.zip`
  — a qualem JSON snapshot plus loop WAVs (32-bit float, bit-exact) and cab/amp captures. This is
  the round-trip for the looper's IndexedDB PCM, orchestrated in `page-init.js`.

`qualem.js` encodes the **whole-experience snapshot** (all params/presets, sparse-diffed against
schema defaults, gzip + base64url, device-fingerprinted) — the basis for shareable scene URLs.
Recalling one (`applyQualem` in `page-init.js`) puts the recalled quale back to its defaults and lays
the saved values over them, right before `core.setActive()` and with nothing awaited in between: any
param a pattern or a knob moves saves *all* of the old look's params again. A look recalled while an
earlier one still waits for the device list takes its place.

A qualem is the *whole* experience, so the panel's **new** and **random** buttons clear the
performance state too (`clearPerformanceState` in `page-init.js`): loops, the freeze stack and —
for **new** — the Strudel pattern and the sequencer grid. Loops and freeze pads were played to the
*previous* patterns, so leaving them under a fresh roll is never what either button means.

---

## 8. Control surface

The **DOIO KB16-01** macro pad runs a Keychron-Launcher keymap that sends *plain keystrokes* the
page already listens for (no custom firmware). Knob encoders are matched by physical `e.code` so
layout/NumLock can't break them. Hotkeys are suppressed only while a code editor or text field has
focus — the rig panel's sliders stay live so knobs nudge them. Both the keystroke path and a
**full MIDI path** (buttons→Note-On, knobs→CC1/2/7, Chromium only) dispatch through one shared
`padActions` map in `page-init.js`, so they never drift. MIDI matters for lid-shut / screen-off
gigs: notes reach a backgrounded/occluded window and don't wake a sleeping display, unlike
keystrokes. `H` (topbar ☾) is an **in-app blackout** — `core.setRenderSuspended` stops the fx
render to free the GPU while audio keeps playing (a web page can't power down the backlight; sleep
the real display at the OS level for that). Full mapping:
[`docs/doio-kb16-qualia-keymap.md`](doio-kb16-qualia-keymap.md); lid-shut / screen-off playbook:
[`docs/headless-and-screen-off.md`](headless-and-screen-off.md).
