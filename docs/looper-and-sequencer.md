# The looper, the sequencer & recording/export

Two programmable sound sources that sit alongside Strudel, plus the capture pipelines. Both adopt
their output analysers into `audio.js`, so they drive visuals and land in recordings automatically.
Read [`architecture.md`](architecture.md) §5 and §7 first.

All paths under `src/lib/qualia/`.

---

## Looper — a grid-locked multi-track live-looping pedal

A Reaper-style multi-track looper built into the rig panel. Captures the instrument and **snaps each
take to the Strudel cycle grid**: the IN point locks to the next grid downbeat, OUT rounds to the
nearest boundary, so every loop is an integer number of cycles and plays back phase-locked. Supports
multiple tracks (one "armed"), per-track snap (grid, labelled `snap` — the IN/OUT grid, not the loop length) / length / volume / pan / mute / fit / stretch, a retroactive **grab**
(pull the last N cycles from an always-on ~40 s lookback ring without having armed record), the full
guitar channel strip, a tuner, and a rig master with limiter. Loops persist to IndexedDB and
round-trip through `.qualem.zip`.

**Record is additive by default** (like grab): hitting ● while the armed track already holds a take
lands the new recording in a **fresh track** that becomes the armed one — a still-blank armed track
is reused, so record never strands an empty lane. The `rec → new` checkbox in the props row
(persisted at `voidstar.qualia.looper.recordNewTrack`, default on; also part of the qualem config)
turns this off for the old replace-the-armed-take behavior.

A take belongs to the track it was started on (`recTrackId`, fixed when ● lands), not to whichever
track is armed when ■ is pressed. Deleting that track mid-take discards the take; it is never
committed over another loop. The header 🗑 (clear every loop, no undo) takes two taps: the first
arms it for 3 s ("clear all?"), the second clears.

**Free-run record arming** — two ways to decide the IN point when you can't also be at the
keyboard for it (one hand on the computer, both on the steel). Chips live in the loop subhead
(`dly` · `♪` · `trns`) so they stay put with the tracks folded away, persist under
`voidstar.qualia.looper.recDelaySec` / `.recCountIn` / `.recTransient`, travel in the qualem, and
are on the tether's loop tab. Both are **free-run only** and grey out while `sync strudel` is on —
the cycle grid owns the IN point there, which is the whole point of syncing.
- **`dly`** (off / 1s / 2s / 4s) — ● starts a countdown, then arms. `♪` adds a **count-in**: two
  short pips spaced `delay / 2`, so the last gap *is* the "and…". They ride the rig master (see
  audio-engine.md), which is downstream of the recorder's tap on the strip output, so a count-in
  can never land in the take. Pressing ● (or ■, or pause) during the countdown cancels it; the
  button reads `◌` while it runs.
- **`trns`** — ● opens the buffer immediately and the loop's IN lands on your **first note**.
  Detection runs on the 128-frame quanta the recorder already posts to the main thread (no extra
  analyser, no audio-thread work): a floor that drops instantly to anything quieter and creeps up
  at 2 %/quantum, a hit being a quantum peaking ≥4× that floor (never below ≈ −38 dBFS), ~50 ms of
  warm-up so the capture settling can't fire it, and the onset pinned to the first sample over the
  bar rather than the quantum edge. `stopRecording` then backs IN off by 4 ms so the attack isn't
  shaved; what came before stays in the buffer as nudge pre-roll like any other take.

**Module split (clean — preserve it):**

| File | Responsibility |
|---|---|
| `looper.js` | Orchestrator: track model, all DOM/UI (incl. the strip's geq/peq editors), persistence, the qualem surface. (~3,500 lines — should shed the strip UI, tuner, and cab/amp library; see backlog.) |
| `looper-audio.js` | The capture + playback engine. Owns its **own native `AudioContext`** (worklets reject Tone's wrapped context). Hosts the rig strip and rig master. |
| `looper-render.js` | Pure canvas waveform renderer, one per track ("takes in lanes" + sweeping playhead), with cached min/max peaks. Also drives the inline Strudel widget (optional caption / count-in hooks). |
| `looper-strudel.js` | The Strudel-facing surface: `track(name, cycles)` declarations, the `._wave()` / `._rigscope()` inline widgets and the background `rigscope()`. Drives `looper.code.*`; owns no audio. See *Code tracks* below. |
| `rig-colors.js` | The rig canvases' colours from the active theme (`--accent` out / `--cyan` in / `--amber` loops / `--pink` clip + playhead), shared by the panel's scopes and lanes and the Strudel widgets. Cached until the theme changes, so it is safe per frame. |
| `looper-store.js` | Minimal IndexedDB store (`tracks` + `misc`). A take's PCM is written once (`putTrack`); later settings changes (volume, pan, mute, length, grid, fit, code name) go to a small `trackmeta:<id>` overlay record in `misc` (`putTrackMeta`) that `getAllTracks()` folds back in — a fader drag no longer copies and rewrites the whole take. `looper.js` decides which by the track's take revision (`rev`): a new take or a trim bumps it and forces a full write, which clears the overlay in the same transaction. |
| `looper-stretch.js` | Lazy loader for **signalsmith-stretch** (WASM + worklet, pitch-preserving time-stretch). |
| `worklets/looper-recorder.js` | The audio-thread processor: armed real-time capture (posts 128-frame quanta) **and** the always-on ~40 s ring for retro grabs (slice posted only on `{cmd:'grab'}`, so lookback is free until used). |

**Data flow.** Record: mic → strip → recorder worklet → per-channel `Float32` chunks on the main
thread → on stop, sliced to the grid-snapped region with 0.5 s headroom → `AudioBuffer`. The
recorder taps the strip **output** (post-StereoPanner), so takes — and retro grabs from the ring —
are **always stereo**, carrying the strip's ping-pong delay / pan / stereo reverb; the rig
channel toggle is an *input*-routing mode only (mono = sum a single-input instrument to centre,
stereo = pass L/R, ch 1/ch 2 = take one input of a stereo interface so e.g. the rig uses input 1
while the vox mic takes input 2 of the same 2-in device). Playback:
per-track channel (gain + optional stretch node) + transient voice (looping `BufferSource` for
varispeed, or stretch node for fit + preserve-pitch) → loop master → loop limiter → rig master →
rig limiter → destination, with the analyser (post loop limiter) adopted into `audio.js` as `'looper'`. Sync uses only **relative**
durations `(boundary − pos)/cps`, so it's portable across the two AudioContexts.

**Auto level** (`looper-level.js`, the `auto lvl` prop, on by default; checked by
`scripts/check-qualia-looper-level.mjs`). Every take is its own track summing on the loop bus, so
a stack grows ~√N in RMS (up to N× for parts in time with each other). With auto level on, the
loop master carries an extra trim of `1/N^0.35` over the N *audible* voices (playing, unmuted,
fader up) — gentler than the freeze stack's `1/√N`, so 4 layers net ≈ +1.8 dB instead of +6 dB
and a new part still adds lift. The trim glides over 250 ms and, for a take queued on a
boundary, waits until it actually enters. Behind it the loop bus has its **own** lookahead
limiter at −4 dBFS (1.5 ms lookahead, pre-compensated in `effLoopStartFrame` so loops stay on
the grid), so a coherent pile-up is caught there instead of driving the shared rig limiter and
ducking the live instrument. Off = trim 1 and the loop limiter goes transparent (its delay stays,
so timing never shifts).

**Phrase lock + lock watchdog** (`looper-lock.js`, pure math, checked by
`scripts/check-qualia-looper-lock.mjs`). Every synced take stores `anchorCycle` — the Strudel cycle
its head was played on (record: the IN downbeat; grab: OUT − length). Playback is in lock when, at
Strudel cycle `pos`, the loop is at phase `((pos − anchor) mod Lc) / Lc` (Lc = loop period in
cycles). Strudel's counter restarts at 0 on every ▶, but its pattern repeats on that same counter,
so this keeps a take on the bar of the phrase it was captured on across any stop/start on either
side. A voice starting on a grid boundary therefore starts at the *locked phase* on that boundary,
not always at its head (which landed multi-cycle takes a bar off the phrase whenever grid < length).
Takes without an anchor (free takes, pre-anchor loops) lock cycle ≡ 0 (mod Lc) to the head.

Voices are free-running once started, so a 250 ms watchdog compares each synced voice to Strudel's
clock and re-locks it (dropped in at the right phase immediately) after two consecutive reads more
than 30 ms off, or when the tempo moves by more than 1 %. That covers Strudel ■/▶, `setcps`,
playback-sync jumps, and loops started while Strudel was stopped (they free-run, then snap in when
it plays). It waits for `isStrudelSchedulerFresh()` so a restart's stale anchor can't trigger it.
`tile` loops aren't a whole number of cycles, so they track Strudel's clock but don't land on bars.

**Grab OUT** is the *nearest* grid boundary, like stop-record: pressed just before the downbeat, the
grab waits for it (up to half a grid unit) instead of dropping back a whole unit and grabbing the
previous phrase, then waits `PAD_SEC` more so a grab has the same post-roll headroom as a recorded
take — without it a positive nudge couldn't slide a grab, so grabs sat early by the whole nudge.
Synced with Strudel stopped, a grab is free-length at the panel cps, and the status says so.
A grab from a stopped looper starts the whole looper (every track with a take, same boundary lock as
▶), on every grab path: panel button, mini ⧉, hotkey `7`, MIDI, and the tether pad.

**Grab length = audible blocks.** `retro cyc` (default 8) is a *block size*, not a fixed count:
grab walks back from OUT one block at a time and keeps every consecutive block that has sound in
it (at least 25 % of its 50 ms windows over ≈ −40 dBFS RMS, `countAudibleBlocks` — so a pickup note poking into the end of the oldest block doesn't keep it; the pickup stays in the pre-roll), stopping at the first silent block
or the 40 s ring — always at least one block. New tracks (and still-blank ones) take their `snap`
from `retro cyc`, so a grab is a whole number of snap units and record IN/OUT land on block
downbeats too.

**Loop-seam crossfade.** Grid-snapped IN/OUT land mid-waveform, so a raw wrap is an amplitude step
(a click every pass). `playVoice` bakes an 8 ms equal-power crossfade at the region tail into the
audio immediately *before* the loop start (real recorded continuity from the take's pre-roll; a
micro fade-out/in when there's none), holds it for the voice's lifetime, and restores the pristine
samples on stop — so persisted PCM stays exact and a re-lock re-bakes at the new nudge position.
The stretch path applies the same crossfade to its region copies.

**Freeze / infinite-sustain STACK** (`frz` button next to strip/tune, hotkey `;`,
`padActions.freeze`): grabs the newest moment from the recorder ring (post-strip, so a pad carries
the amp/cab/verb that were on), loops it with a 25 % equal-power seam, and **layers** it onto a
stack — the Frippertronics move. Each `frz` tap **pushes another pad** over the last; `'` (button
*pop*) removes the top with a release fade; `\` (button *re-frz*) replaces the top with a fresh
grab; *clear* releases the whole stack. The `frz` button shows the depth (`frz²`, `frz³`…).

**Constant-loudness bus.** All pads sum through one gain node scaled `level / √N` — incoherent
layers add ~√N in RMS, so the total loudness stays roughly steady as you stack (pop and the
remaining layers swell back up) — then a lookahead **brickwall limiter** on the bus catches
coherent overshoot so a deep stack can never clip the rig sum (`makeLimiter`, always engaged
on the freeze bus). Graph: `pad.source → pad.gain (fade) → freezeBus (level/√N) → freezeLimiter →
rigMaster`, with an analyser teed off the limiter and adopted into `audio.js` as the **`'freeze'`**
source (a member of `'mix'`/`'all'`), so the pads drive reactivity and land in the screen-recording
mix like the `'rig'` and `'looper'` taps (it shares the mixer's rig meter). Without that tap the
stack summed past both of them — `rigMaster`'s own `outputAnalyser` only feeds the scope/GR meter.

The **▾ settings row** holds *level* (live, whole stack), *grain* (loop length grabbed, 0.5–4 s;
applies on the next grab), *release* (0.3–8 s, default 2 s), plus *pop* / *re-frz* / *clear*.
Settings persist (`voidstar.qualia.looper.freeze`). Needs the capture ring, so a grab opens
capture if the signal fader is up.

**Loaded via `?url&no-inline`** so Vite doesn't inline the worklet as a data URL that `addModule()`
can't reliably load.

### Code tracks — `track()` from Strudel

`track('a', 4)` in the Strudel editor declares a looper track; the user-facing behaviour (what each
evaluate does, the widgets) is in
[`qualia-code-api.md`](qualia-code-api.md#the-rig-looper-from-code--track-tape-_wave-_rigscope). How it's
built:

- **A code track is an ordinary track with a name.** `track.code` (the name) and `track.codeSig`
  (`"<cycles>:<take>"` — the declaration the take was captured for) ride the track model, IndexedDB,
  and the qualem assets. The rig row shows `1·a`. Nothing else about playback differs: phrase lock,
  the watchdog, nudge, fit modes, mute/volume all apply.
- **A capture is a synced take with its length fixed up front.** `looperAudio.startRecording` takes
  `lengthCycles` (OUT = IN + that, whenever stop is called — not "the boundary nearest the stop
  press") and `minLeadCycles` (a count-in: `recordInCycle()` in `looper-lock.js` skips a downbeat
  that's too close). `looper.js`'s `codeCapture` runs the state machine — `clock` (wait for a fresh
  Strudel clock; the declaring evaluate may have only just started it) → `armed` (counting in) →
  `recording` → `finishing` (OUT + the usual `PAD_SEC` post-roll) → `commitTake` with
  `immediate: true`, so the loop drops in at its locked phase ~0.5 s after OUT instead of waiting a
  whole snap unit for the next boundary. A 40 ms main-thread poll of Strudel's cycle clock calls
  stop ~120 ms before OUT; it also cancels the take if Strudel stops or its cycle counter jumps
  backwards (restart / sync jump), since the planned cycles no longer mean anything. When the
  tempo didn't move during the take, the region is cut to **exactly** `len / cps` frames rather
  than `OUT − IN` (two reads of two clocks that tick in 128-frame quanta — a few ms off): a
  natural-rate loop then holds lock without re-locks, and the take plays at rate 1.000 as a
  Strudel sample (a 6 ms error on a 2 s take is 5 cents). A **hand-stopped** synced take gets the
  same cut — its OUT snaps to a grid boundary, so at a steady tempo it is exactly
  `(cycleOut − cycleIn) / cps` long.
- **One recorder.** `codeBusy()` is true during a manual take, a count-in, a grab, or another
  capture; `looper-strudel.js` queues captures and feeds them one at a time. While a capture runs
  the code track is the armed track (the recorder writes to the armed track); when it ends the arm
  goes back where it was, or to a spare blank lane, so a manual ● can't land on the code take. A
  manual ■, pause, or rig stop during a capture cancels it (`abortRecording`) rather than cutting a
  short take. A re-take keeps the old take looping through the count-in and stops it on the IN
  downbeat; a cancelled re-take brings the old take back.
- **Declarations are committed per evaluate, not per call.** `track()` only records the declaration;
  `strudel-hydra.js`'s wrapped `evaluate` brackets every evaluate with `qualia:strudel-evaluate`
  (before the code runs) and `qualia:strudel-evaluated` (`{ ok }`, after Strudel has set the new
  pattern). On `ok`, `planActions()` diffs this evaluate's declarations against the last successful
  one's: capture / play / release. A failed evaluate discards its declarations, so a typo never
  stops a loop. Strudel's own `[eval] code updated` log is **not** used for this — its logger drops
  a message identical to the previous one within 1 s, so a quick double Ctrl-Enter would lose the
  second evaluate.
- **Takes as Strudel sounds (`tape()`).** `looper-strudel.js` registers every take as the
  sound `loop_<row>` (its 1-based panel row, so grabbed / panel takes are reachable) and every
  named take also as `loop_<name>` — the two share one WAV blob, and a row whose take changes (a
  delete renumbers rows) re-points at the new take's WAV. `tape(2)` is a row *reference*: no
  declaration, no capture, no hand-over — the row's rig voice keeps playing.
  `qualia.looper.name(row, name)` (`looper.code.rename`) sets `track.code` on an existing take,
  with `codeSig = "<length>:0"` so a matching `track(name, length)` doesn't re-record. Per take:
  `looper.code.exportTake` hands over the loop region (the nudge-adjusted
  window, as views), it's encoded to a 32-bit-float WAV (`wav.js`, ~8 ms for 16 s of stereo) behind
  a blob URL, and passed to Strudel's `samples()`. `looper.code.onChange` re-syncs on a new take,
  a delete, a restore, a length or nudge change; a deleted take's sound is removed from `soundMap`.
  Names `tape()` has asked for are pre-decoded with `loadBuffer` — superdough otherwise decodes on
  the first trigger and drops it if that outlasts the scheduler's lookahead, which for a loop is a
  whole pass of silence. `tape(name)` is a query-time wrapper around
  `s(loop_<name>).loopAt(cycles).late(anchor mod cycles)`, so the take (and its length / anchor)
  can arrive or change after the pattern was evaluated.
- **Rig voice ⇄ sample hand-over.** Each declaration carries `rig` / `tape` flags (`mergeDecl`);
  `track.tapeOnly` keeps a tape-only take out of the rig's ▶ / `playAll`. Strudel can only start a
  pass on a loop boundary (`nextLoopBoundary` in `looper-lock.js`: cycles ≡ anchor mod length, at
  least 0.25 cycles ahead so it's clear of what the scheduler has already queried), so switches
  happen there: `looper.code.handover` lets the rig voice finish the pass and stops it on the
  boundary (`looperAudio.stopVoiceIn` — a 12 ms fade scheduled on the looper's clock);
  `playAtBoundary` starts it there. A take captured for `tape()` alone is played by the rig voice
  until that first boundary. `looper-strudel.js` keeps a per-name *gate* — the cycle before which
  the sample must not start a pass (∞ while its take is being recorded, then the hand-over
  boundary) — so a chopped pattern can't play over the bridging rig voice.
- **Code-side mix.** `track(…, { gain, mute })` sets a per-channel multiplier / mute in
  `looper-audio.js` (`setTrackMod`) that multiplies the panel's fader × mute rather than writing to
  them, so code never moves or persists the performer's fader.
- **Widgets** register through the bundle's `registerWidget` / `setWidget` (the hook behind
  `_scope` / `_pianoroll`; `code-api.js` `defineWidget`). `._wave()` hosts one `looper-render.js`
  renderer per lane, fed by `looper.code.view/recordView/state`; a 4 Hz tick follows the track list
  and runs a lane's rAF loop only while it's on screen with something moving. `._rigscope()` reads
  `looper.getScopeAnalyser('out' | 'in' | 'loops')`. The background `rigscope()` draws the
  same trace into its own fixed strip canvas (one per call, sized to its band of the window,
  inserted right after Strudel's `#test-canvas`) on one shared rAF loop; the strips are reconciled
  per successful evaluate and removed when Strudel stops. CodeMirror only keeps on-screen lines in the
  DOM and hands the same element back when a widget scrolls into view, so "detached" doesn't mean
  "gone": widgets are stamped with an evaluate generation and disposed after a successful evaluate
  that didn't re-declare them.

### Panel chrome (the rig window itself)

- **Signal transport (header ▶/■)** — the vox play/stop idiom applied to the live-instrument
  path. The signal only reaches the monitor + mix after an explicit ▶, which also opens the input
  capture (`looperAudio.playSignal`); ■ silences it (`effSignal()` gates on the transport like it
  gates on mute) and releases the input device after the mute ramp, unless the lookback buffer or
  a running take still needs the capture. **Deliberately session-local** — like vox, a fresh page
  load starts stopped; nothing auto-opens the mic at boot anymore. The header mute stays the cheap
  mid-set gate (capture kept hot, click-free ramp); stop is the "really off" switch (no OS mic
  indicator). Loops, freeze, record, and the retro buffer have their own capture opens and keep
  working with the transport stopped. The signal-path chip names `stopped` first, and its
  one-click fix presses ▶ (raising a zeroed fader to the default on the way).
- **Tone presets (tone-zone subhead)** — the amp + eq + cab trio saved as one recallable "tone":
  a select applies one (and resets to the placeholder, the vox-preset idiom), `+` snapshots the
  current trio, and the `▸` drawer manages the list (inline rename, export/import as
  `.tone.json`, delete) using the shared `.sp-pat-row` idiom. Store in `tone-presets.js`. Tone
  state is also remembered **per amp** and re-applied on amp select, seeded on first select from
  the capture's NAM `gear_type` — see `docs/audio-engine.md` § "Capture gear type & the tone
  layer".
- **Sections.** `signal` · `strip` · `drive` · `tone` · `space` · `utility` · `loop`, all siblings
  in one scroll column with sticky subheads. `strip` is a header tab over the four strip zones —
  its chevron folds all of them at once (they're siblings, not children, so the fold rides
  `#looper-panel.strip-collapsed` rather than the shared `.collapsed` rule) and it carries the
  latency readout + `reset`. Every subhead has a `.rig-head-toggles` row: while that section is
  collapsed, its stage on/off buttons render there in the zone's tint, so a folded-away pedal is
  still one tap from the header. The `strip` header's row is the primary pedals — earth · metal ·
  amp · cab · spring · delay · reverb.
- **Mini pedalboard (▤ / ⇧G).** A knob pedal (LED + one knob) for earth · metal (drive) and
  spring · delay · reverb (mix), plus the rig master; every other toggleable stage is a pill —
  oct · solo · amp · cab, the four boosts (sat · mid · bloom · ep), eq · geq · peq, comp · hpf ·
  gate. Only the per-drive gates stay full-view only (they're part of their drive). A **signal**
  block (left edge, beside the tuner square) shows the full view's IN/OUT scopes in miniature with the input dB readout (pink frame on
  clip; double-click opens the full view with the signal section expanded); the
  freeze stack and loop transport close the board as 2×2 button grids. Every pedal, pill column and block wraps on its own (the effects group is `display: contents`), and the mini panel's height fits its content; a dragged height only caps it (mirrored into `--rig-mini-h` → `max-height`), so shrinking crops the board with no scrollbars (min width 160px). The scope rAF runs whenever the panel is open, in either view.
- **Two remembered geometries.** The panel persists the full station under
  `voidstar.qualia.panelPos.looper` and the mini pedalboard under `…panelPos.looper.mini`; drags
  and resizes route to whichever mode is in view (`attachPanelResize` takes an id *thunk* for
  this). Entering mini records where the full panel was and snaps the pedalboard hard into the
  **bottom-right** corner — clear of the params card — unless a mini position was already
  remembered; leaving it puts the full station back where it was. Inline width/height are cleared
  across the switch, since a full-panel height on the pedalboard is never what's wanted.

**Known sharp edges (backlog):** record keeps every 128-frame quantum as a separate array then
concatenates (GC pressure on long takes — pre-grow a single buffer); `stopRecording` waits for the
OUT boundary with `setTimeout` (fragile under tab-throttling — the worklet already has sample-
accurate timing); `teardownCapture` rebuilds the whole strip on every capture open.

### Strobe tuner (`looper.js`, fed by `looper-audio.js`'s 8192-sample pre-strip analyser)

A Peterson-StroboStomp-style strobe: striped bands that **drift** when the note is off (right =
sharp) and **freeze** when it's in tune. Everything precise is driven by **phase**, not by the
pitch estimate — each frame demodulates the input against a reference oscillator at the target's
exact frequency (I/Q heterodyne, allocation-free), anchored to the audio clock, so a δ-Hz error
rotates the phase at exactly δ cycles/sec. Four modes: **mono** (detect whatever you play),
**chord** / **strings** / **chroma** (the polytuner — one demodulator *lane* per declared target,
so no polyphonic pitch detection is needed). Temperament-aware throughout: every target frequency
folds in `temperOffset()`.

**Strings mode — key + drop.** The string-set picker (guitar / open E / bass / steel E9) is joined
by a **key** picker (E, E♭, D, D♭, C, B — shifts the whole set down) and a **drop** toggle (lowest
string down a whole step: drop D in E standard, drop D♭ in E♭…). Key applies to guitar / open E /
bass, drop to guitar / bass; steel E9 is a fixed copedent and ignores both. Persisted at
`voidstar.qualia.looper.tunerKey` / `.tunerDrop` (instrument setup, never in qualems).

**Temperament editor + presets.** The editor below the tuner (full mode only) holds the tuner
setup: ET ⇄ custom toggle, the 12 per-note cent offsets (±50¢, C..B — sweetened tunings), and the
reference pitch for A. A preset row saves/recalls the whole setup as named presets (same name
overwrites; persisted at `voidstar.qualia.looper.tunerPresets`). The tuner setup is how the
*instrument* is tuned, not part of the performance patch, so it is deliberately **excluded from
qualems**: new/random/recalled qualems (and rig-section loads) never touch it — old qualems that
still carry `temperament`/`customCents`/`refPitch` have those keys ignored on load. Presets are
the only way the setup moves.

Two design points, both aimed at high notes — the pedal steel's plain 1st/3rd strings and the top
of its range (A5):

- **Detection range (mono).** The autocorrelation search is bounded by a range preset —
  `steel` (G#2–A5) · `gtr` (E2–E6) · `bass` (B0–G#4) · `wide` (everything). Bounding it is the
  single biggest win up top: an unbounded search lets a ringing low string, or a sub-harmonic of
  the note you plucked, win the correlation peak. It also lets `detectorGeometry()` drop the
  decimation the wide search needs — at 24 kHz one lag step at A5 is ~63¢, so a high note can't
  even be *identified* reliably, let alone read to ±3¢. Detection itself is NSDF (level- and
  decay-independent, from prefix sums) + an octave guard + a fractional-lag refinement, then a
  ~1.2 s note-hold so a decaying pluck doesn't flicker back to "play a note". Persists to
  `voidstar.qualia.looper.tunerRange`; the picker shows in mono mode only.
- **Constant capture width in cents (all modes).** `demodLen()` sizes each demod window to a fixed
  number of *periods* rather than a fixed number of samples. A full 8192-sample window is ±157¢
  wide at B2 but only ±23¢ at A5 — which is why the high strings dropped out of the polytuner the
  moment they drifted, while the low ones held on. Now every target captures ±~84¢
  (`CAPTURE_CENTS`). Because lanes then use *different* window lengths, magnitudes are normalised
  to peak **amplitude** (`_dem.amp`) before any cross-lane comparison — the voiced gate, the band
  opacity, and chord mode's auto-octave pick all depend on that.

The per-lane cents readout comes from the strobe's own **drift rate** (Δphase/Δt), which is
sub-cent precise but only unambiguous below π per frame. So each lane also carries a wrap-free
coarse error (`coarseErrHz()` — an amplitude sweep across the capture window, refreshed on the
140 ms readout tick, not per frame) and the drift is unwrapped toward it. Without that, a badly-out
string reads as a small error of the *wrong sign* — a false green, the one failure a tuner can't
have. Past `CAPTURE_CENTS` the lane shows `··` rather than a number it doesn't have.

**Known limit:** mono locks onto the loudest *periodic* component, and two harmonically-related
strings sounding together are genuinely periodic at the **low** one's period — so with the whole
neck ringing, mono will name the low note (and no threshold tweak fixes that; even the high peak's
location is skewed). That's what the polytuner modes are for: a narrowband demod at a declared
target is immune to the other strings. `strings` + the `steel E9` preset is the mode for tuning a
steel string by string.

---

## Sequencer — a cycle-locked Tone.js drum machine

A custom step/pattern drum machine, the second programmable source beside Strudel. Design rule
(from Rhythm Rascal): a pattern is just `beats × steps` integers — triplets/quintuplets are just
different `steps`, not special cases. Plays sample-accurately locked to the Strudel cycle, with a
`cycles` control for half/double-time feels without dragging Strudel's CPS.

| File | Responsibility |
|---|---|
| `sequencer.js` | Orchestrator + UI + transport + Tone scheduling + Strudel sync + kit selection/swap. |
| `sequencer-voices.js` | Kit builders, all sharing one `{ output, trigger, has, dispose }` interface: `createKit()` (default 808/909 synth), `createLofiKit()` (warm tape-flavoured synth), `createSampleKit()` (plays decoded samples from a shared `strudel.json`). Phone-speaker-tuned, stable trigger thunks. |
| `sequencer-kits.js` | The kit **catalog** — kits as a genre × source grid (source = `synth` or a sample collection), kit-id parsing/migration, and voice-id → sample-name maps. |
| `sequencer-patterns.js` | JSON pattern **model** storage/validation/CRUD + `VOICES` catalog (localStorage). Stores models, not code strings. |

**Kits.** A kit is the instrument the pads play through — a **genre × source**
pair (source = `synth` or a sample collection); all kits speak the same voice ids
so a groove re-voices onto any kit without touching the grid. The choice persists
(`voidstar.qualia.sequencer.kit`) and is swapped live from the settings-pane
**genre** and **source** dropdowns — `setKit()` builds + wires the new kit, then
disposes the old (no silent gap). **Sample kits** load one-shots from the same Strudel
`strudel.json` packs Strudel uses, so both engines share sounds — see
[`samples.md`](samples.md). Synth kits are offline/always-available; sample kits
load async and a not-yet-loaded voice is simply silent.

**Scheduling.** `kit.output → seqLimiter → rawCtx.destination`, deliberately **bypassing
`Tone.getDestination()`** (both nodes tagged `__qualiaBypassMute`) because Strudel mutes via
`Tone.Destination.mute`. A pre-limiter analyser is adopted into `audio.js` as `'sequencer'`.
`Transport.scheduleRepeat` at `cellDuration = cycles / (cps·beats·steps)`; `computeAlignedStart`
anchors cell 0 to a cycle that's a multiple of `model.cycles`; `armAutoResync` polls until the
Strudel scheduler is "fresh" then resyncs once.

> **Note the parallel pattern stores:** `patterns.js` holds **Strudel** patterns (code strings +
> `@title` + random generator); `sequencer-patterns.js` holds **sequencer** models. Same CRUD
> shape, different payloads — keep them distinct.

**Known sharp edges (backlog):** the audio callback uses `for…of` (allocates an iterator per tick
on the audio thread — switch to indexed); heavy localStorage boilerplate (shared `prefs` helper
wanted); `newBlank`/`newRandom`/`applyModel` share a skeleton (extract `swapModel`); no `dispose()`
(listeners/observers/Tone nodes leak if ever re-created). The playhead repaint is already optimized
(`colCells` caches column→cell refs) — follow that model.

---

## Recording & export

Two **unrelated** pipelines (see architecture §7 for the full rationale):

### Screen recorder (`recorder.js`)
MediaRecorder over a composited fx+overlay canvas + the recordable audio mix.
- **Video bitrate follows the frame size** (`videoBitrateFor`): 4 Mb/s up to ~720p (phone frames
  are unchanged), then ≈0.13 bits per pixel per frame at 30 fps — 8 Mb/s at 1080p, capped at 12.
  A flat 4 Mb/s blocked up fast generative motion at stage resolution. Capture stays at 30 fps.
- **Backends:** `viewport` (default — composites in-page, no screen-share dialog), `tab`
  (`getDisplayMedia`, captures the whole tab including panels), `tab-ext` (same full-tab
  pixels via a `chrome.tabCapture` stream ID minted by the companion extension in
  `extras/capture-extension`), and `obs` (see below — not a capture backend at all).
  Mobile browsers (Chrome Android,
  iOS Safari, Samsung Internet) have no working `getDisplayMedia` and no web API to launch the OS
  screen recorder, so there the tab menu item is repurposed as a **sys rec** helper: it enters
  fullscreen (hides browser chrome) and toasts instructions to start the system screen recorder —
  the only panel-inclusive capture path on phones. Stored/imported `captureMode: 'tab'` is coerced
  back to `viewport` on those devices.
- **The "Sharing this tab" banner:** Chrome pins it over the page for every `getDisplayMedia`
  tab capture — fullscreen included, in tabs and installed-PWA windows alike — and no flag/policy
  hides it. It's browser chrome, so it never lands in the saved file; it only pollutes what a live
  audience sees. `tab-ext` exists for exactly this: the extension path's only indicator is the
  tab-strip badge. Trigger is the extension hotkey/icon (the tabCapture API requires user
  invocation, so the in-page rec button can stop, but never start, these takes). See
  `extras/capture-extension/README.md` for install + use.
- **Window Controls Overlay:** the qualia manifest declares
  `display_override: ["window-controls-overlay"]`, so the installed PWA can collapse its OS title
  bar (chevron in the title bar; Chrome remembers) — the topbar then becomes the de-facto title
  bar (drag region + `titlebar-area-*` padding in `qualia.astro`), reclaiming a strip of vertical
  space during performances.
- **Codec:** MP4 (H.264+AAC) preferred, with an explicitly-ordered candidate list (high profiles
  first — Chrome Android falsely reports Baseline support then throws `EncodingError` on big
  canvases). A per-device `voidstar.recorder.skipMp4` flag falls back to WebM permanently on
  failure.
- **Sinks (priority):** File System Access direct-to-disk (with a post-close re-read because
  Chrome-on-Windows sometimes resolves `close()` with nothing on disk) → OPFS → in-memory blob,
  always keeping a belt-and-braces `memChunks` recovery copy.
- **Duration fixes:** MediaRecorder emits no duration tag (Android rejects these). WebM →
  `fix-webm-duration`; MP4 → `fixMp4Duration` then `addTimecodeTrack` (a hand-rolled ISOBMFF
  injector adding a **SMPTE `tmcd`** track + wall-clock `creation_time`). Timecode remux is skipped
  for tab/auto-save takes (it restructures the MP4 in a way QuickTime refuses).
- Output is VFR; the **CFR-normalization ffmpeg recipe** for multi-camera sync lives in the root
  `README.md` (preserves the `tmcd` track and `creation_time`).
- Backlog: `addTimecodeTrack` does a full second copy of the (multi-GB) file via `concat` — pass
  subarray views to `new Blob([...])`.

### OBS capture mode (`obs.js`)
The `obs` item in the rec menu is **not a capture backend** — it captures nothing and touches
neither the composite canvas nor MediaRecorder. It is a remote control for OBS Studio over
[obs-websocket 5.x](https://github.com/obsproject/obs-websocket), and OBS does the recording.

It exists because **qualia is meant to be recorded in its entirety.** For a live-coding set the
strudel REPL, the panels, the QR interject popups and the theme *are* the show, not chrome around
it — which is exactly what `viewport` structurally cannot capture (it composites fx + overlay only)
and what `tab` can only capture with Chrome's "Sharing this tab" banner pinned over the page. So
`obs` is the primary mode for a performance capture, and `viewport` is the fallback for when the
clean fx output is what you want.

- **Transport.** `ws://127.0.0.1:4455` by default. An insecure `ws://` to a *loopback* host is not
  mixed-content-blocked from an https page (loopback counts as potentially trustworthy) — verified
  on Chromium 141 from a non-loopback https origin. Auth is obs-websocket's challenge/response
  (`base64(sha256(base64(sha256(pw+salt)) + challenge))`) via WebCrypto. Only the `Outputs` event
  category is subscribed, which is what carries `RecordStateChanged`.
- ⚠️ **OBS has to be on the same machine as the browser** — the address must be loopback. A LAN
  address (`ws://192.168.x.x:4444`) cannot work from `https://voidstar.sh`, for two independent
  browser reasons, *neither of them OBS's fault and neither fixable from the app*:
  1. **`upgrade-insecure-requests`.** The site ships that CSP directive (`public/_headers`), and
     Chromium rewrites `ws://` → `wss://` **including for IP-literal hosts** — the spec's IP
     carve-out is not what Chromium implements. Measured on Chromium 141: with the header,
     `new WebSocket('ws://<lan-ip>:4444').url` is `wss://<lan-ip>:4444/`; without it, `ws://`.
     obs-websocket serves no TLS, so the handshake dies and DevTools blames a `wss://` URL the
     user never typed.
  2. **Mixed content.** Even with the directive gone, a plaintext `ws://` to a non-loopback host
     is blocked from a secure context before a packet leaves.
  So `obsUrlProblem()` judges the address *before* opening a socket and `connect()` rejects a
  blocking one immediately — otherwise this presents as a six-second `timed out connecting to OBS`
  and sends you hunting through OBS's settings, where nothing is wrong. The `obs…` dialog renders
  the diagnosis and a one-press **use 127.0.0.1** fix that keeps whatever port you typed (OBS's
  Server Port is user-settable — 4455 is only the default). It also flags a missing scheme
  (`new WebSocket('localhost:4455')` throws SyntaxError) and warns, without refusing, on `wss://`
  (wrong for stock OBS, right for someone running a TLS proxy). As a backstop against any future
  policy change the precheck can't model, `connect()` compares `ws.url` against the address it
  asked for and bails on a silent scheme rewrite. Covered by `scripts/check-obs-url.mjs`.
  A genuinely remote OBS needs a `wss://` reverse proxy in front of obs-websocket.
- **What the rec button does:** connect if needed → optional `SetCurrentProgramScene` →
  restart the scene's captures (below) → `StartRecord`. **Nothing that *reconfigures* OBS runs at
  showtime** — see the canvas warning below for why that rule exists. The button label, timer and
  toast are driven from OBS's own `RecordStateChanged`, and `GetRecordStatus` syncs on connect so
  attaching to an already-recording OBS doesn't show "stopped".
- **`stream` mode** (the `stream` item in the rec menu) is the same remote pointed at OBS's stream
  output: same connect → scene → restart-captures sequence, then `StartStream` / `StopStream`. The
  idle button reads `stream`, the live label `live ● mm:ss`, and both are driven from
  `StreamStateChanged` (`GetStreamStatus` syncs on connect). The destination (service + key) is
  whatever OBS → Settings → Stream says. Deck "rec with play" never starts a stream — streaming is
  manual only, and stream mode won't fall back to an in-page take either.
- **Auto "Restart Capture"** (`restartCaptures`, on by default). macOS ScreenCaptureKit sources come
  back from a display sleep, a Space switch or a permission re-grant *alive but dead* — the source is
  active, OBS reports no error, and the take is black and/or silent. The only cure is the source's own
  **Restart Capture** button, which had to be pressed by hand on the video source *and* the audio
  source before every take. So the rec button now does it: flatten the target scene to its inputs
  (descending through groups and nested scenes), keep the capture kinds (`/capture|input/i` — which is
  every screen/window/game/av/audio capture on every OS, and nothing else), and for each one
  `PressInputPropertiesButton` with the candidate ids `reactivate_capture`, `restart_capture`,
  `reactivate`, `restart` until one takes. obs-websocket has **no request that enumerates a source's
  properties**, so pressing a button means guessing its id and reading the failure — hence the list.
  Kinds with no such button fall back to `GetInputSettings` → `SetInputSettings` with `overlay: true`
  (identical values, but `obs_source_update` runs regardless and a capture source's update handler
  rebuilds its stream). Then a `restartSettleMs` (default 700 ms) wait, because a freshly re-armed SCK
  stream needs a beat before its first frame — starting the recording inside that gap is the
  black-first-second case. Deliberately **not** in the candidate list: `activate` (dshow's is a
  Deactivate/Activate *toggle* — pressing it on a live device turns it off) and `refreshnocache` (a
  browser-source reload, which would blow away REPL state). Restarts run **sequentially** (re-arming
  two SCK streams at once is how one comes back black), fail per-input without stopping the others,
  and never block `StartRecord` — a take with a black first second still beats no take. This is the
  one showtime action that touches OBS's sources and it is *not* a walk-back of the rule above: it
  touches one source at a time and never calls `obs_reset_video`, so there's no pipeline teardown to
  race. Toggle + a `restart now` button (same code path, so you can prove it before the set) live in
  the `obs…` dialog; covered by `scripts/check-obs-restart.mjs`, which drives the real client against
  a fake obs-websocket server.
- ⚠️ **`SetVideoSettings` crashes OBS.** It makes OBS run `obs_reset_video()`, tearing down and
  rebuilding the whole video pipeline; driven from the WebSocket (a pooled request thread, not the
  UI thread) it's a known upstream crasher, notably on macOS —
  [obsproject/obs-studio#10946](https://github.com/obsproject/obs-studio/issues/10946). The first
  version of this mode applied it on every rec press to match the canvas to the display, and it
  took OBS down (`SIGABRT` on the pooled thread, main thread parked in
  `obs_wait_for_destroy_queue`). It is now a manual `match ⚠` button in the `obs…` dialog that
  confirms first, no-ops when the size already matches, and refuses while any output
  (record / stream / virtual cam) is live. The legacy `matchResolution` / `fps` config keys are
  **dropped on load** so an old profile can't reintroduce the crash. Setting the canvas by hand in
  *OBS → Settings → Video* remains the safe route.
- **Modifiers:** `auto-⛶` applies (a fullscreen window makes a clean display capture, and hides no
  panels). `auto-zen` and `auto-save` read **n/a** and are ignored — zen hides the HUD, which is the
  reason to use this mode at all, and OBS owns its own output file.
- **The deck's *rec with play* honors this mode too.** When `captureMode` is `obs`, `beginSyncTake`
  drives OBS instead of the in-page recorder and **waits for OBS to confirm it's rolling**
  (`waitForObsRecording`, after the restart-capture settle + `StartRecord`) before the deck starts
  playing — the OBS delay would otherwise clip the top of the take. See the deck section in
  [`audio-engine.md`](audio-engine.md).
- **Scene setup lives in OBS**, deliberately: *Display Capture* of the screen the app is
  fullscreened on is the most faithful (it catches native `<select>` dropdowns and OS menus that
  window capture can miss); *Window Capture* of the installed PWA window when you want the app
  without the rest of the desktop. Audio comes from OBS's per-app capture (Windows *Application
  Audio Capture*; macOS 13+ *macOS Screen Capture* app audio; Linux PipeWire) or a virtual device —
  the in-page mix bus is not involved.
- **Failure is a toast, never an `alert()`** — a modal you must dismiss mid-set is worse than a
  failed take. There is no way to launch OBS from a page, so "OBS isn't running with its WebSocket
  server enabled" is the message. Selecting the mode (and opening `obs…`) warms the connection so
  that surfaces before showtime rather than on the first rec press.
- Config (address / password / scene / `restartCapture` / `restartSettleMs`) persists under `voidstar.qualia.obs.config`
  and is machine-local — it deliberately does **not** travel in a qualem, though `captureMode: 'obs'`
  does.
- **Watch item:** Chrome 141+ ships the Local Network Access permission prompt for
  public-origin → loopback requests. WebSockets aren't covered yet but are on the roadmap, so expect
  a one-time "voidstar.sh wants to access your local network" grant at some point.

### Set/loop export (`zip.js` + `wav.js`)
- `zip.js` — dependency-free **store-only ZIP** (CRC32 + local/central/EOCD), bundles `.qualem.zip`:
  a qualem JSON + loop WAVs + cab/amp captures + video clips.
- `wav.js` — minimal WAV codec: writes **32-bit IEEE float** (bit-exact round-trip for looper PCM
  in IndexedDB), reads float/16/32/8-bit. Backlog: mono fast-path for export speed.
- Orchestrated by `exportBundle`/`importBundle` in `page-init.js` via `looper.collectAssets()` /
  `installAssets()`.

> R2 (`infra/r2/`) is **not** where recordings go — it hosts large source clips for the Video quale
> (`fx/video.js`), which needs a CORS policy so `<video crossOrigin>` frames can be read into a
> WebGL texture.
