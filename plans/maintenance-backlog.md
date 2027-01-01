# Maintenance backlog — refactors, perf wins, tech debt

A living, prioritized record of code-health findings from a full-codebase review (2026-06). These
are **identified, not yet done** — pick from here when you have cleanup budget. Nothing here is a
correctness emergency; the instrument works. Items are grouped and roughly ordered by leverage.

Companion reading: [`../docs/architecture.md`](../docs/architecture.md) (perf budgets),
[`../docs/audio-engine.md`](../docs/audio-engine.md), [`../docs/looper-and-sequencer.md`](../docs/looper-and-sequencer.md),
[`../docs/livecoding.md`](../docs/livecoding.md), [`../docs/entanglement.md`](../docs/entanglement.md).

---

## A. Structural refactors (highest leverage)

1. **Split `page-init.js` (~5,100 lines).** The entire imperative integration layer is one file.
   Extract, in rough order of independence: the fx registration list; the export/import
   `.qualem.zip` bundle (`exportBundle`/`importBundle`); the DOIO keymap + MIDI handlers (already
   spec'd in `docs/doio-kb16-qualia-keymap.md`); per-panel wiring. `core.js` is already cleanly
   injectable — this is pure mechanical decomposition.
2. **Harden + decompose `strudel-hydra.js` (~1,636 lines).**
   - ✅ **Pin the Strudel CDN version** — *done:* pinned to `@1.3.0` (was `@latest`) via a
     `STRUDEL_VERSION` const with a bump note.
   - Add a real `dispose()`: the global `AudioNode.connect` patch, two ResizeObservers, two
     intervals, window/document listeners, and audio nodes all leak.
   - Split into transport / audio-tap / cycle-clock / editor-settings / pattern-API.
3. **Shed UI from the large audio files:** `looper.js` (~2,765), `vocoder.js` (~1,557),
   `sequencer.js`. Each mixes engine + DOM; extract the panel UI (and the shared drag block, B2).
4. **Split `overlay.js` (~803 lines)** into pose-visuals / ripples / post-process (ASCII, mosh,
   edge) — three independent units.

## B. Cross-cutting duplication → shared utilities

1. ✅ **`prefs.js` (`getRaw`/`setRaw`/`getBool`/`setBool`/`getNum`/`getJSON`/`setJSON`/`clamp01`).**
   *Done:* added the module and migrated `sequencer.js`, `sequencer-patterns.js`, `patterns.js`
   (behavior-preserving — same keys, defaults, and post-parse validation) and pointed `looper.js`'s
   `lsGet`/`lsSet`/`clamp01` at it. Remaining inline localStorage lives in `looper.js`'s larger
   config blob and `strudel-hydra.js`/`vocoder.js` panel state — migrate opportunistically.
2. ✅ **`makeDraggablePanel(id, panel)`.** *Done:* the verbatim drag/reposition/ResizeObserver
   block (~70 lines × 4) now lives in `panel-pos.js`; `mixer.js`, `sequencer.js`, `vocoder.js`, and
   `strudel-hydra.js` each call `makeDraggablePanel('<id>', panel)` (grip derived as `${id}-header`,
   returns `reposition` for their `open()`). **Needs a smoke test** (UI, not build-checkable): open
   each panel, drag it by the header, confirm it moves and clamps to the viewport, resize via the
   corner, reload → position persists, and each panel still tucks under the topbar on open.
   *Remaining:* `entangle-ui.js` and `looper.js`/`page-init.js` have their own drag variants — fold
   in opportunistically if they match.
3. **`fx-helpers.js`.** `ema`/`damp`/`decay`, idle-spectrum sine fallback, fade-fill,
   smoothed-pose-target, `hslToRgb`, `drawFullscreen` (webgl) are reinvented across nearly every fx
   (~6 hand-rolled EMA variants). Centralizing also kills per-fx allocation drift.
4. ✅ **Reuse `limiter.js` in the vocoder** — *done:* `makeLimiter(ctx, on, { ceilingDb: -1.5 })`
   (the shared lookahead limiter now takes a ceiling option).
5. ✅ **Move the `getUserMedia` ladder into `devices.js`** — *done:* `openMicStream(deviceId, base)`
   holds the try-exact-then-default fallback ladder; `audio.js` and `vocoder.js` each keep their own
   `MIC_CONSTRAINTS` (stereo vs low-latency hint) and pass it in. **Needs a mic smoke test:** mic
   input still drives visuals/monitor (audio.js) and the vocoder still captures; switching the mic
   picker to a now-unplugged device falls back to default rather than erroring.
6. **Array-based disposal** for `rig-strip.js` and `vocoder.js` — both hand-list ~40 nodes in
   teardown (drift risk). Push nodes into an array at creation; iterate on dispose.
7. ✅ **Share the cycle-pool / phase-pool predicate** — *done:* `isStepInPhase` now delegates to
   `isInCycle`; both pool files + `panel-pos.js` also moved their raw localStorage onto `prefs.js`.
8. **Unify the audio-uniform upload** shape (`webgl.js` vs `three-host.js`).

## C. Realtime performance wins (ranked)

0. ✅ **Rig monitoring latency** — *done:* the fixed graph delay on the live path is gone.
   Drive shapers oversample `'4x'` only while ON (bypass = `'none'`; the resamplers cost ~4 ms
   group delay per shaper), the strip comp HARD-bypasses (rewired around under a ~6 ms gain dip —
   Chromium's `DynamicsCompressor` keeps its ~6 ms lookahead even when "transparent"), and the rig
   master limiter is now a zero-latency soft-clip `WaveShaper` (`makeSoftLimiter`) instead of the
   compressor brickwall. The strip subhead shows a live latency readout
   (`looper-audio.getLatencyInfo()`: output latency + enabled-stage delay + mic/output
   sample-rate-mismatch warning), and enabling earth/metal/comp pops a transient "+~N ms" note.
   *Note:* the LSTM/WASM item below is a **throughput** lever, not a latency one — the LSTM is
   causal and adds no delay.
1. **Neural amp LSTM worklet (`worklets/neural-amp.js`)** — hottest *scalar* loop in the app
   (O(4·H²) mul-adds + 4 `exp`/`tanh` per hidden unit per sample). tanh/sigmoid **lookup table**
   (or the tanh-based sigmoid identity to share one call); add **denormal flushing** for
   silent-decay state. *The WASM/SIMD lever is now built* — `wasm/nam-wavenet.c` runs the NAM
   WaveNet backend at ~15% of a core where scalar JS needed ~100%; the LSTM path could move onto
   the same kernel style if it ever needs the headroom.
2. **Waveshaper curve churn on knob drags** — vocoder gate/de-ess rebuild 1–2K-float arrays on
   every slider tick. Quantize/cache by amount, rebuild on epsilon change. (*Rig Earth/Metal done:*
   one fixed curve each, drive lives in the pre-gain.)
3. ✅ **`pinkNoiseBuffer` generated 2× per vocoder build** — *done:* memoized per (ctx, seconds).
4. ✅ **`pitch.js` allocates a `Float32Array` per call**, called per frame — *done:* hoisted to a
   reused module scratch (guard cells zeroed to preserve fresh-alloc semantics).
5. ✅ **`field.js scaleAudio` allocates a nested frame object** every frame for every fx with
   reactivity ≠ 1 — *done:* writes into a reused module scratch.
6. **Per-frame canvas2d gradients** — `overlay.js` creates a linear gradient *per bone per person*;
   `neural-field.js` a radial gradient *per soma*. Cache by quantized hue.
7. ✅ **`sequencer.js` audio callback uses `for…of`** (iterator alloc per tick on the audio thread)
   — *done:* indexed loop.
8. **`chladni.js evalField` returns 3-tuple arrays per particle** (~6,000 allocs/frame) + a
   `createImageData` every frame in field mode — return via out-params, reuse the ImageData.
9. **Strudel editor "perf mode" default-on** in performance contexts (disable per-frame pattern
   highlighting) — the biggest single main-thread lever during a set. *Partial (2026-08):* perf
   mode is now persisted and one click away (⚡ in the panel tab bar) instead of console-only;
   the default flip is still open.
10. ✅ **Fix/clarify `strudel.perFrame` wired to `core.onFps` (~5 Hz)** — *done:* the
    strudel/sequencer/looper `perFrame` hooks now ride `core.onTick` (the ~60 Hz reactivity
    cadence, not gated by the viz cap), so Hydra `a.fft` updates at full rate and the sequencer
    playhead no longer skips cells at faster tempos. The HUD/chron/diag stay on `onFps`.
11. **`mp4-timecode.addTimecodeTrack` full second copy** of a multi-GB file via `concat` — pass
    subarray views to `new Blob([...])`. (Auto-save already skips this pass.)
12. ✅ **`recMixCtx` (recordable-mix AudioContext) is never closed** — *done:* the composite
    recorder's `onCaptureEnd` calls `audio.releaseRecordableMix()` (detach taps, close the ctx);
    the next take rebuilds it. The sync A/V follower pins the bus (`getRecordableStream({pin})`).
    Tab-capture takes don't fire `onCaptureEnd`, so their bus still lingers.
13. **Pose:** downscale the source before `createImageBitmap` (landmarks don't need 1920px) to cut
    copy + inference cost, especially on phones.
14. **Looper record** keeps every 128-frame quantum as a separate array then concatenates — pre-grow
    a single buffer (the live-view ring already does this).
15. **Overlay sparks** loop iterates the full 2,400-slot ring every frame regardless of live count —
    track a live-count cursor.
16. **Session health readout** — the diag card's *health* rows (`perf-health.js`: heap Δ, DOM
    count, long-task jank / 10 s, live AudioContexts · rates · output latency, underruns where
    Chrome exposes `playbackStats`) are the first stop for a "gets slower over a set" report.

## D. Correctness / robustness

1. **Entangle Worker/DO has no validation, rate-limiting, size-cap, or auth** — bandwidth flood +
   `role`/`target` spoof are possible. Add a per-socket token bucket, message-size cap, drop unknown
   topics. (Low-stakes for an intimate set; do before any public deployment.)
2. ✅ **Delete or honestly relabel `entangle-transport.js`** — *done (relabeled):* banner on the
   file + corrected the `entangle.js` comment so it's marked research-only, not a drop-in fallback.
3. **Smooth direct audience param control** — add a per-param slew so phone-driven sliders don't
   step on the projection.
4. **Add `dispose()` paths** where missing: `strudel-hydra.js` (worst), `sequencer.js`,
   `entangle-ui.js` (intervals + perpetual skeleton rAF), and terminate the **pose worker** on
   `stopCamera`.
5. ✅ **`entangle.js`** — *done:* `modes.skeleton` now initialized to `false` explicitly.
6. **`looper-audio.js stopRecording`** uses `setTimeout` to wait for the OUT boundary — fragile
   under tab-throttling; the worklet has sample-accurate timing it could use.
7. **Port mind's Drive token-lifecycle fixes to setlist + qualia (P2).** The mind sync automation
   pass (2026-07) established ground truth: GIS `requestAccessToken({prompt:'none'})` is **always a
   popup** (no iframe path in the token client), so a gestureless "silent renew" is popup-blocked in
   most browsers — and capturing one ~1h token at client init 401s forever in long sessions.
   Setlist ported the renewal machinery (single-flight + throttles + `armGestureRenewal`, 2026-07-13);
   `qualia/gdrive.js` still does none of it (its docs repeat the hidden-iframe claim). Still to port
   to BOTH from mind's 2026-07-14 pass: the stored **account `hint`** on every token request (a
   multi-account profile fails every `prompt:'none'` renewal with `account_selection_required`
   without it) and the **denial latch** (`_renewDeniedAt` — when Google answers
   `interaction_required` & co., stop timer retries for 60 min instead of flashing a doomed popup
   every 5 min on the installed desktop app). Mind's fix also supersedes setlist finding G3
   (reconnect visibility) as the model to copy.
8. **mind: `changes.list` freshness peek (P3).** The scheduler heartbeat peeks via three
   `files.list` calls; Drive's `changes.list` with a persisted `startPageToken` (supported under
   `drive.file`; the cursor never expires) would make it one cheap request and detect attachment
   binaries too. Quota is a non-issue at current cadence (~2-7 req/min/device vs 12k/min/user) —
   do it if the cadence ever tightens or the corpus grows shards. A `changes.watch` webhook +
   Web Push relay (true realtime pings + closed-app wake on Android) would need a small Worker
   (patterned on `workers/setlist-sync` + `workers/entangle-signal`); park until polling feels slow.

## E. Documentation drifts (most fixed in this pass — keep them fixed)

- `agent-reference.md` said "GitLab Pages" → it's **Cloudflare Pages**. *(fixed)*
- `/lab/qualia` is a redirect to `/qualia`; AGENTS.md / THEMES.md / fx-contract README referenced
  the old path. *(fixed)*
- `lab.astro` card + `qualia-plan.md` said "3 reference fx" → there are **22 + arcade**.
  *(lab.astro fixed; plan files carry a historical-doc banner)*
- `qualia-plan.md` "no Three.js" is reversed → Three.js is a dependency. *(banner added)*
- `src/lib/qualia/README.md` (fx contract) predated `types.js`: missing `'three'` context, `text`/
  `file` param types, `autoPhase`, `maxDpr`, `crowd.*` channels. *(fixed)*
- `_synthwave.md` said "not yet implemented" → `synthwave.js` ships. *(banner added)*
- Root `README.md` was the Astro starter boilerplate. *(rewritten)*
- GitHub handle drift: `lab.astro` linked `github.com/voidstar` vs `randbrown` elsewhere. *(fixed)*

## F. Easy value-adds (low cost, existing infra)

- **`ParamText`/`ParamFile` already exist** in `types.js` — synthwave's deferred custom text and any
  title/label/cue text is now trivial.
- **MIDI-learn for any param** — the MIDI CC path + the modulation channel registry already exist;
  generalize beyond the three hard-coded CCs.
- **Recorder chapter markers** — a SMPTE timecode track is already written; add a hotkey to drop
  named markers for post.
- **Visual metronome / click** bound to `cps` (the tuner + cps clock already exist).
- ✅ **Scene crossfade** between scenes — *done:* `core.beginTransition({style, durationMs})`
  freezes the outgoing viz canvas in a screen-blended layer and dissolves/wipes it out as
  the incoming scene renders underneath. Wired into every scene change (auto-phase steps,
  auto-cycle swaps, manual quale switch / V / swipe, qualem recall). Global `transition-style`
  (cut / dissolve / wipe) + `transition-ms` controls in the topbar `auto` popover, persisted in
  settings; also composited into recordings.
- **Shared offscreen-canvas pool** for the overlay post-FX (each currently keeps its own).
- ✅ **Icon-shaped overlay sparks (Iconism tie-in, 2026-07).** *Done:* the Iconism sprite
  bakes (Emmons atoms / Sho-Bud suits, palettes, suit `Path2D` construction) now live in the
  shared `icon-sprites.js`, consumed by both `fx/iconism.js` and `overlay.js`. The overlay
  gained a `spark shape` select in the pose popover (`dots` | `emmons` | `shobud`, persisted
  in settings + qualems): sprite styles blit the baked icons (per-spark angle/spin in new
  `sang`/`sspin` arrays — zero cost for `dots`) instead of the `arc()` dot, with emission cut
  ~10× (continuous ~40×), icon-scale sizes, and longer lives so the shapes read — dozens on
  screen, not thousands. Atoms/suits now ride on top of ANY active quale via the existing z:3
  overlay canvas, no new layer, no per-frame allocation. Sprites bake lazily on first use.
- ✅ **Apps-review value-adds (2026-07):** `audio.pitch`/`audio.pitchClass`/`audio.pitchConf`
  modulation channels (rig-tuner pitch → any knob; hue-by-note); per-quale fps badge in the fx
  picker; **cycle-quantized scene changes** (`♩ cycle` in the auto popover — quale/phase changes
  land on the Strudel downbeat); **projector/OBS output window** (⧉ in the capture group,
  captureStream of the clean composite); loop-seam crossfades; **freeze/infinite-sustain pedal**
  (`frz` / `;`). See `docs/looper-and-sequencer.md` + `docs/architecture.md`.

## G. Setlist app (`/lab/setlist`) — review findings (2026-07)

From a focused review of the setlist lab + its worker. The backup-merge hardening from the same
pass (auto-push now pull-merges, duplicate data files heal, sources/settings merge fill-empty,
key parses from chart text) is already **done** — these are the items still open:

1. **Escape interpolations in `views.js` templates (security, P1).** Song titles/artists/notes are
   interpolated into `innerHTML` across the views, and those fields are populated from external
   sources (Spotify track names, Drive filenames, web-search results). A hostile name is stored
   XSS, and localStorage holds Drive + Spotify tokens. The pickers already use `textContent`
   deliberately; the persisted fields need the same treatment — add an `esc()` helper (or DOM
   builders) at every `${}` that can carry non-local data.
2. **Worker has no auth (security/cost, P1).** CORS is not access control: anyone who learns the
   worker URL can call `/ai/chart` (burns `ANTHROPIC_API_KEY`/`GEMINI_API_KEY` per call),
   `/spotify/search-batch` (100 searches/call), and the Drive/search routes (API-key quota).
   Add a `WORKER_TOKEN` secret checked on every route, stored client-side in sources (which now
   rides the Drive backup) and sent as a header. Also: `/ai/chart` sets `Cache-Control` but worker
   responses aren't edge-cached automatically — use the Cache API so repeat calls are free.
3. **Reconnect visibility (P2).** The GIS token lives ~1 h and can't refresh without a gesture; the
   "↻ reconnect" pill only exists on the dashboard, so edits made elsewhere silently stay
   local-only until the next visit to #home. Surface the reconnect state on the song/setlist pages
   (the `syncNowButton` status line is the natural spot).
4. **Merge granularity (P3).** Backup merge is last-write-wins per whole record; simultaneous edits
   to *different fields* of the same song on two devices lose one side. Acceptable single-user, but
   `statuses` could union cheaply if it ever bites.
5. **Direct-linked PDF charts cache but don't render (P3).** `isDirectFile` accepts `.pdf` and the
   cache stores the PDF blob, but the render path puts it in an `<img>`. Route Drive-id PDFs exist
   (thumbnail rasterize); direct PDF URLs should either be rejected from cache or rendered via
   object/iframe.
6. **Settings UX (P3).** "restore from drive" and "back up now" run the identical merge cycle —
   keep one and label it honestly ("back up & pull now"). The dashboard button "sources" opens a
   page titled "sources & auto-link" that also holds backup/Spotify/offline — rename to
   "settings" and move Drive backup to the top. (✅ "scrape" is now "read chart".)
7. **Dead code (P3).** `store.getNotesForSongBulk` is unused (and ignores its argument);
   `sources.driveCharts` has a default + sync path but no Settings UI writes it.
8. **Perf nits (P3).** `renderSetlistView`/`renderPerformMode` `await store.getSong()` per song in
   a loop (fine ≤50 songs, `Promise.all` when it itches); worker `search-batch` searches
   sequentially.
9. ✅ **Value-adds** — *done (2026-07):* LRCLIB lyrics (`lyrics.js`, synced lines follow the
   timecode timer), scanned-chart vision read (worker `POST /ai/chart-read`, wired into the song
   page's "read chart" button), and iTunes metadata in `/meta/song`
   (artist/genre/year/artwork/duration, applied by the "fetch info" button). Still open:
   MusicBrainz as a second canonical-artist source if iTunes misses.
10. ✅ **Value-adds, second pass** — *done (2026-07, apps-review follow-up):* deletion
   tombstones + authoritative restore + **Trash view** (`#trash`); perform-mode **set timer /
   pacing HUD** (elapsed vs summed `durationSec`, amber when over); worker `WORKER_TOKEN` gate +
   per-IP throttle; the `views.js` esc() sweep (G1) and reconnect false-positive fix.
11. **Capo-aware chord display** (deliberate FUTURE DEV, deferred by choice 2026-07): render the
   "played shape" chord names for a given capo alongside the Nashville numbers, so a guitarist
   reads shapes at a glance. `song.capo` is already in the model (chart-doc headers and
   "read chart" write it; no edit UI since the form slimmed to key + key changes). Would need:
   a capo edit affordance again, a number→shape mapping per key/capo, and a display toggle on
   the song page + perform mode. Parked, not rejected — revisit when a real charts-with-capo
   set makes it concrete.

## H. Performance-rig review (2026-12) — what is still open

Two batches from this review are in. Pre-show: tether re-auth + volatile sends, core sizing /
switch token / context-loss recovery, the 15 fps rig-panel cap, anchored gain ramps, stomp duck,
reverb IR cache, looper take pinning, key-repeat guard, offline-safe reset-all, retired Strudel
editors. Follow-up: lazy Code-quale source chunk, `powerPreference`, ripple/spectrum colour-string
caches, Fractal `maxDpr`, cab idle, looper settings overlay (no PCM rewrite per tweak), pose rebuild
without a tracking gap + settled threshold sliders, MIDI device/channel filter, `setParam` refusing
non-finite / unknown-option values, on-screen worklet crash notice, recording bitrate by frame
size, 720p-class alt camera, 340 ms default beat cooldown, exact-length cut for hand-stopped
synced takes.

Still open:

- **Stomp duck when the main thread is busy.** The swap timer is a `setTimeout`; when it runs more
  than ~60 ms late the level has already returned and the swap clicks as before. A worklet-side
  swap (or a crossfading twin insert) would be sample-accurate. A redesign, not a patch.
- **`setParam` range clamp** — deliberately not done: driving a knob past its slider from a
  pattern is a live-coding move. Only NaN/Infinity and unknown select options are refused. Revisit
  only if a specific quale misbehaves out of range (fix it in that quale).
- **`btn-qualem-random`** clears live performance state without a confirm (the comment says
  deliberate). Performer's call — a two-tap like the looper trash is the obvious shape if wanted.
- **`spectrum` bars** still build a `createLinearGradient` per bar per frame (~80 kB/s, was ~560
  with the colour strings). One gradient per frame in bar-local space would remove the rest.
- **Recording frame rate** is still a fixed `captureStream(30)`; only the bitrate follows the
  frame size. 60 fps doubles encoder load — make it an opt-in, not a default.
- **Pose rebuild swap** (`pose-worker.js` builds the new landmarker before closing the old) is
  not covered by a headless check — MediaPipe doesn't load in CI. Needs a look on real hardware:
  drag a threshold with a body in frame; the skeleton should not freeze.

Checked and dropped (the review was wrong, or the cost wasn't real):

- *Spring engage/bypass click* — measured in the offline harness: no step above steady state
  (ratio 0.9) with the oversample swap where it is. Nothing to fix.
- *Gargantua `maxDpr`* — its loops are ≤ 4 iterations; it is not a heavy raymarcher.
- *Looper "WAV-encodes on close"* — it doesn't; `encodeWav` is only used to hand a take to
  Strudel as a sample.
