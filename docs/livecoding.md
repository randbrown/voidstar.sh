# Live coding — Strudel, Hydra & the param bridge

How the live-coding surface works and how pattern code reaches the visuals. Read
[`architecture.md`](architecture.md) §1 and §4 for where this sits in the stack.

All paths under `src/lib/qualia/`.

---

## What's here

The live-coding surface is **~95% Strudel, ~5% Hydra**:

- **Strudel** (the JS port of TidalCycles) is the audio live-coding language. It runs as a
  `<strudel-editor>` web component, loaded from CDN at runtime.
- **Hydra** is a live-coding *visual synthesizer*. It's initialized as page globals (not in this
  module); the qualia side just feeds it `globalThis.a.fft` and clears its outputs on demand.
- The fx engine is itself a visual synth — but it's driven through params/modulation, not Hydra
  code. Hydra composites *underneath* the fx canvas via CSS `mix-blend-mode: screen`.

`strudel-hydra.js` (`createStrudelHydra`, the sole export) embeds the REPL, taps its audio into the
app analyser, exposes the live-code → fx bridge, and provides transport / mixer / cyclist-probe /
pattern persistence. `strudel-reference.js` is just a curated dataset for the functions help tab.

**Panel modes.** Two orthogonal per-panel toggles, both persisted: **ghost** (◌, chrome-strip —
tabs and header extras hide, the frame goes transparent, the code floats over the visuals) and the
**fullscreen editor** (⛶ or `⇧X`; `Esc` or `⇧X` exits). Fullscreen pins the panel to the viewport
edges — geometry only, chrome stays — while clearing the **live topbar band** (`--topbar-h` tracks
the wrapped height) so the transport menu stays reachable; the bottom runs to the screen edge, and
**zen (`Z`) hides the HUD and hands fullscreen the true edge-to-edge canvas**. A fullscreen editor is
the **backdrop** of the workspace, not the front window: it sits at z16, under the camera preview,
every other floating panel (rig / mix / seq / vox / deck) and the lower HUD, and click-to-front
doesn't lift it — so going fullscreen never buries a window you have open. The crawler's
on-top-of-the-code canvas follows the panel's layer, so it still climbs over the code while the
editor is unfocused (and stays under those windows). The **pad** slider insets every edge
(persisted, 0–64 px) for screen-protector cutoffs; CSS `max()`es the pad against
`env(safe-area-inset-*)` so notches still win. Drag/resize suspend while fullscreen and the
pre-fullscreen geometry returns on exit. Ghost + fullscreen compose: bare code over full-bleed
visuals; `⇧X` + `Z` (+ `X` browser fullscreen) = total immersion. Relatedly, every floating panel
now clamps its header below the live topbar (drag, north-resize, and restored positions after the
topbar wraps taller), so a panel can never strand its grab-bar under the HUD — zen lifts the clamp.

---

## The audio tap

Strudel's audio is **superdough → `ctx.destination`** (Tone.js is only peripherally involved — a
belt-and-braces destination mute). To both control and analyze it, the module installs a
**permanent global monkey-patch of `AudioNode.prototype.connect`**: anything connecting to
`ctx.destination` is rerouted through a mute-gate → limiter, and a 2048-FFT analyser is teed off the
post-mute node and handed to `audio.adoptAnalyser(... 'strudel')`. That analyser is what makes
Strudel patterns drive the visuals.

> This patch is global and is **never torn down** (see Caveats). The sequencer and looper cooperate
> with it by tagging their output nodes `__qualiaBypassMute` so the mute-gate skips them.

---

## The live-code → fx bridge

`globalThis.qualia` is the full code-side control surface — quales, params/presets, glitches,
camera/pose, entanglement, set-level fades (`fadeOut`/`fadeIn`), and the audio engines — plus
Strudel-registered pattern functions
(`quale`, `qset`, `qpreset`, `qphase`, `qglitch`, `qtext`, `qcall`, `.qtrig`), the looper's
`track(name, cycles)` (capture a take of the rig from code and loop it), `tape(name, cycles)` (the
same take played by Strudel as a sample, so `.chop()` / `.room()` / `.delay()` apply) and the inline
`._wave()` / `._rigscope()` widgets (and `rigscope()`, the rig's scope across the stage like
Strudel's `.scope()`). Scalar `qualia.*` knobs are
also **patternable**: handed a pattern (in the editor, any double-quoted string) they return a
silent control lane — `qualia.cam.walk("<0 1>/4")` inside `stack(...)` rides the pattern. The
complete reference is [`qualia-code-api.md`](qualia-code-api.md) (module: `code-api.js`, installed
by `page-init.js`); the same docs are searchable in the panel's funcs tab and via `qualia.help()`.

**Microtonal tuning helpers** ride the same registration: `.edo(31)` maps degree patterns of any
N-EDO to raw frequency, `.edoscale("31:c4:0 5 10 13 18 23 28")` plays modes carved from a tuning,
`ji("a3", "1 5:4 3:2 2")` is just intonation (colon ratios — `/` means slow in mini),
`.cents("<0 -14 14>")` detunes already-pitched values, and `.jitune("c3")` retunes
chord-symbol/`voicing()`/`note()` output to a tuning table (5-limit default; named tables `:7`
septimal, `:neutral` 11:9/11:6 thirds+sevenths, `:super`/`:sub` septimal majors/minors,
`:meantone` quarter-comma, `:pythagorean` pure fifths, `:harmonic` overtone slots, `:well` Werckmeister III; `"off"` (`et`/`equal`) bypasses back to 12-TET, and the spec itself patterns).
All emit the `freq` control, which superdough
honors on synths and samples alike. Reference: [`qualia-code-api.md`](qualia-code-api.md), math in
`microtonal.js`.

**Lanes vs. the auto modes.** `quale()` and auto-cycle drive the same knob; `qphase()`, `qpreset()`
and a colliding `qset()` write the same params auto-phase steps. Running both hands one control to
two masters and the visuals stutter between them. The pattern wins: a lane **claims** the wheel on
its first hap that would fight, and the matching timer stands down — via the same setters the topbar
buttons use, so the toggle face flips, the button pulses once, and the remembered dwell survives.
One claim per lane instance (rebuilt on every eval), and deliberately arming a timer voids an
outstanding claim, so the last deliberate act wins. The random-pattern roller closes the loop from
the other side — with a timer running it emits that lane **commented out**, so a fresh roll never
starts a fight. The panel header chips the buffer's live lanes, since the lanes themselves are
silent. `qualia.autoYield(false)` opts out. Details in [`qualia-code-api.md`](qualia-code-api.md).

The original hook, `qualia.setParam(fxId, paramId, value)` → `core.setParam(...)`, is unchanged.
Param ids are the fx's `params[].id` (also the localStorage keys), so they're a small stable
public API — choose them like one.

Because modulation resolves audio/pose/crowd into `field.params` each frame, a pattern that targets
a modulated param gets the audio-reactive curve for free. (See [`README.md`](../src/lib/qualia/README.md)
and `modulation.js`.)

There is also `globalThis.a` for Hydra (`a.fft[]` etc.), refreshed by `strudel.perFrame`.

---

## Cycle clock / sync

`getScheduler()` reads `repl.scheduler` and supports both Strudel scheduler variants (h3 and
neocyclist) in `probeStrudelState`. It computes latency-corrected audible cycle boundaries, which is
what the sequencer and looper sync against (they consume relative `(boundary − pos)/cps` durations).
The current CPS is surfaced to the timer HUD (`chron.js`) and the sequencer.

---

## Offline use

Qualia works offline the way the Strudel REPL PWA does: whatever was loaded while online keeps
working offline, and only sounds that were never fetched fail. The service worker (`public/sw.js`,
`runtimePolicy`) caches an allowlist of cross-origin requests in two caches that survive deploys:

| Cache | What | Strategy |
|---|---|---|
| `voidstar-media-1` | samples (any host, by audio extension), sample maps (`*.json`) and everything else from `raw.githubusercontent.com`, `felixroos.github.io` (soundfonts), `cdn.freesound.org`, `shabda.ndre.gr`; voidstar's own `/samples/` | audio cache-first, maps network-first with a 3 s deadline; LRU-trimmed to 4000 entries |
| `voidstar-cdn-1` | `unpkg.com` / `cdn.jsdelivr.net` / `esm.sh` (the pinned `@strudel/repl` bundle, hydra, MediaPipe wasm), MediaPipe models, Google Fonts | exact-pinned (`@x.y.z`) paths cache-first, the rest network-first with the deadline |

Requests from a `<script>`/`<link>` tag are no-cors, which would give an opaque response that can't
be cached safely. The service worker re-issues those as CORS requests, which all the allowlisted
hosts accept. To prepare for a gig with no network, play through the set once online on that device.
Every sample and soundfont it touches is then cached. A new host that a pattern pulls from needs an
entry in `runtimePolicy` unless its sample URLs end in an audio extension.

## Caveats & known issues (see `plans/maintenance-backlog.md`)

`strudel-hydra.js` is the most fragile module in the tree:

- **Strudel is loaded from CDN, pinned** (`STRUDEL_VERSION` in `strudel-hydra.js`) — bump it
  deliberately and re-test a set; much of the code is fallback paths against version drift.
- **Global `fetch` patch for sample manifests** — Strudel's prebake fetches its default banks from
  `raw.githubusercontent.com` with no `res.ok` check or retry, and GitHub raw serves 404/429 as
  plain text, so a venue-network blip used to surface as
  `SyntaxError: Unexpected non-whitespace character after JSON at position 3` with the bank silently
  missing for the whole set. `installManifestFetchRetry()` wraps `globalThis.fetch` to retry `.json`
  GETs on that host with backoff. Like the connect patch, it's global and never torn down.
- **No disposal path at all** — the connect-patch, the manifest-fetch patch, document/window
  listeners, two ResizeObservers, the ~8 s auto-save interval, the tap-poll interval, and the audio
  nodes all leak for the page lifetime. Module-global mutable state would clash if instantiated twice.
- The `setParam` bridge is an **unvalidated** pass-through (acceptable for a trusted local performer;
  note it if the surface ever becomes remotely reachable).

**Editor theming:** the REPL's syntax colours follow the site theme by two routes, both driven
from `themes.css`. `--code-filter` is a CSS filter over the editor (retints any palette
approximately; the default for most themes). `--code-theme` names one of Strudel's own ~40
CodeMirror themes and is pushed through `StrudelMirror.updateSettings({ theme })` by
`applyEditorSettings()` — the exact route, for a site theme built from a real editor theme
(`studio` ↔ `vscodeDark`). `:root` declares `strudelTheme`, so a theme that doesn't override it is
unaffected, and a name Strudel doesn't know falls back to `strudelTheme` on its side with a console
warning. Both re-apply on `voidstar:themechange` (and on every editor re-mount). Two things to
know: this token is authoritative — it overrides whatever Strudel persisted in its own settings
store — and `activateTheme()` inside Strudel also writes the chosen theme's colours to `:root` as
`--background`/`--caret`/… and toggles a global `dark` class, so pick a **dark** theme. The
editor's own background stays transparent regardless (the shadow-DOM transparency layer wins), so
the REPL keeps floating over the visuals. See [`THEMES.md`](THEMES.md) for the token.

**Performance lever:** the editor's "perf mode" (disable per-frame pattern highlighting + eval
flash) is the single biggest main-thread saving during a set — the ⚡ button in the panel's tab
bar toggles it (persisted; also `qualia.setStrudelEditorPerf(true)`). The viz framerate is
already lowered via `setAuxFps` while editors are open (see architecture §4), and the engines'
`perFrame` hooks (`a.fft` refresh, sequencer playhead) ride the ~60 Hz reactivity tick.

## Editing on a phone (keyboard mode + line wrap)

A touch keyboard takes roughly half a phone screen, and the topbar plus the panel's own
header/tabs take most of the rest. While the keyboard is up *and the caret is in the Strudel
panel*, `strudel-hydra.js` (`syncOSK`, driven by `visualViewport`) adds `.osk` to
`#strudel-panel`: the panel fills the whole visible area above the keyboard, the topbar is hidden,
and the chrome collapses to ▶ ■ ↵ ×. It is sticky until the keyboard closes, and header-button
taps keep the caret (so ▶ re-evaluates without folding the keyboard). Nothing is persisted — the
panel's saved geometry is untouched. A keyboard raised by some other panel's input only gets the
older max-height clamp.

The **( )** toggle turns CodeMirror's auto-closing brackets and quotes on
(`isBracketClosingEnabled`, persisted at `voidstar.qualia.strudel.closeBrackets`). It is **off by
default** here — Strudel's own default is on — so typing `(` types only `(`.

The ↩ toggle in the tab bar wraps long lines (`isLineWrappingEnabled`); it defaults on at phone
widths, off on desktop, and an explicit choice is stored (`voidstar.qualia.strudel.lineWrap`).
