# The qualia code API — live-coding the whole instrument

`globalThis.qualia` is the programmatic control surface for everything on the
`/qualia` page: quales (visualizers), their params and presets, the top-level
effects (overlay layers, glitch posts, logo, camera walk), phase/cycle
automation, camera + pose, audience entanglement, and the audio engines
(mixer, Strudel transport, sequencer, looper/rig, vox). It exists so a set can
be *coded* — from the Strudel editor, the browser console, or anything else
with page access (MIDI handlers, the tether remote).

The same reference is searchable in the Strudel panel's **funcs** tab (search
"qualia"), and `qualia.help('cam')` prints it filtered to the console.

Implementation: [`src/lib/qualia/code-api.js`](../src/lib/qualia/code-api.js)
(installed by `page-init.js` with handles to every engine). The dataset behind
the funcs tab + `help()` is
[`src/data/qualia-functions.json`](../src/data/qualia-functions.json).
`node scripts/check-qualia-funcs.mjs` (part of `npm run check`) fails when a
registered pattern function lacks its own entry + example, or a top-level
`qualia.*` member never appears in any example — add the entry when you add
the function.

---

## Strudel pattern functions

Once the Strudel REPL has booted, the code API registers **first-class Strudel
functions** through Strudel's own `register()`, so they mini-notate, chain,
and transform (`.slow()`, `.euclid()`, `.sometimesBy()`, …) like stock
functions.

All the `q*` lane functions are **silent control lanes** — they produce no
audio and are meant to sit inside `stack(...)` next to your sound. Each event
fires at its *audible* time (latency-corrected), so visual changes land on the
beat you hear.

```js
setcps(0.5)
stack(
  s("bd*4"),
  s("~ hh ~ hh").gain(.7),

  quale("<chladni fractal galaxy>").slow(8),      // switch quale every 8 cycles
  qset("reactivity", sine.range(0.5, 2).segment(16)), // ride a param from a signal
  qset("palette", "<violet cyan>").slow(4),
  qpreset("<default punchy>").slow(16),
  qphase("1").slow(4),                             // phase step every 4th cycle
  qglitch("mosh", "<off off on flip>").slow(2),
  qualia.cam.walk("<0 1>").slow(8),                // patterned knob — walk on/off
  qcall(() => qualia.looper.grab(), "<~ ~ ~ 1>").slow(4), // actions, per event
)
```

| Function | Semantics |
|---|---|
| `quale(pat)` | Switch the active quale per event (fuzzy id/name). Honors transition style + cycle quantize. `"null"` selects the null quale (blank fx layer). Claims **auto-cycle**. |
| `qshade(pat)` | Put a saved **Shade** fragment on stage per event, by name — `qshade("<supernova 8k_intro_sk8>").slow(8)`. Only touches the shade quale: while another is up the name waits for the next time shade comes up, so it sits beside `quale("<null shade>")` without taking the stage (and claims nothing). Names are fuzzy: any case, underscores for spaces, a unique part (`sk8`); `builtin` is the built-in. |
| `qset(paramId, pat)` | Set an **active-quale** param per event. Continuous signals need `.segment(n)`. Claims **auto-phase** on a colliding param. |
| `qpreset(pat)` | Apply factory/user presets by name per event. Claims **auto-phase**. |
| `qphase(pat)` | Step the quale's phase per event (value = direction ±1). Claims **auto-phase**. |
| `qglitch(name, pat)` | Set a glitch post's mode per event (`ascii/mosh/edge/stitch/voxel/negative` × `off/on/blip/flip`). |
| `qtext(pat)` | Write the **Text** quale's text per event (the text video-synth — pair with `quale("text")`). Underscores render as spaces: `qtext("<VOID one_more_time>")`. |
| `qloop(pat)` | Rig looper transport on the beat: `play` (or `1`/`on`) starts every rig loop — each on its own next snap boundary, like the rig's ▶ — and `stop` (`0`/`off`) stops them all. `qloop("<play ~ ~ stop>").slow(4)`. Takes Strudel plays through `tape()` follow their own pattern. |
| `qcall(fn, pat)` | Call `fn(value, hap)` per event — the generic escape hatch. |
| `pat.qtrig(fn)` | **Chainable, keeps the audio**: fires `fn(value, hap)` on each event of the pattern it's chained to — `s("bd*4").qtrig(() => qualia.phase())`. |
| `qlog(...values)` / `pat.qlog(fmt?)` | **Stage console** — see below. `qlog(…)` prints now; chained, `.qlog()` keeps the audio and prints each event's value. |

### Printing to the stage — `qlog()` / `qualia.log()`

Read a value back without opening devtools. `qlog(...)` prints its arguments
(console.log-style) in a small console panel on the stage (home: the right
side, under the topbar) and to devtools too. Like the other floating panels it
drags by its faint `console` header, resizes from any edge or corner, remembers
its spot and size, and goes home with "reset layout"; the header's `×` clears it. Only what **you** print shows up there,
never the rest of the browser console:

```js
qlog(qualia.shades())                 // ['supernova', '8k_intro_sk8']
qlog('cps', qualia.strudel.cps())     // cps 0.5
qualia.log.warn('careful')            // amber line (.error = magenta)

$: s("bd sd").n("<0 1>").qlog(v => `${v.s} ${v.n}`)  // prints each event, keeps sounding
$: s("hh*2").log()                    // Strudel's own .log() is mirrored too
```

- **What shows**: `qlog()` / `qualia.log()` lines (accent), `.qlog()` and
  Strudel `.log()` / `.logValues()` events (signal blue), and the `[qualia] …`
  warnings your own calls raise (unknown quale, no shade of that name, unknown
  preset, a throwing `qcall`/`qtrig`; amber). Strudel's housekeeping messages
  (`[eval] code updated`, `[cyclist] start`, …) are left out: only logger
  events that carry a hap (what `.log()` emits) are mirrored.
- **Reads as typed**: strings print bare, lists and objects as you'd type them
  (`['a', 'b']`, `{cps: 0.5}`), numbers rounded to 4 places. A double-quoted
  `qlog("hello")` arrives mini-notated as a pattern; it prints that
  pattern's first cycle (`hello`).
- **Housekeeping**: up to 8 lines; a repeat of the last line bumps a `×n`
  counter; when full, a streaming `.qlog()` line gives way before a one-shot
  print does. Each line fades out ~20 s after it arrives:
  `qualia.log.fade(sec)` sets that (`0` = never, persisted).
  `qualia.log.clear()` wipes the console. `qualia.log.strudel(false)` stops
  mirroring Strudel's `.log()` (persisted). Click a line to copy its text.
- **Zen**: the lines stay up in zen, since everything on them was printed on
  purpose. The header turns invisible with the rest of the chrome but comes
  back when you hover the panel, so you can still move and size it in zen. `qlog()` returns its first argument, so it can wrap a value inline.
- A buffer with no `$:` pattern and no pattern as its last expression evaluates
  to silence (stock Strudel). To print mid-set without stopping the music, put
  the `qlog(...)` line in the same buffer as your `$:` patterns.

### Live qualia state into a pattern — `signal(fn)`

`qcall` / `.qtrig` carry the pattern **into** qualia: each event fires an
action. For the other direction, where live qualia state (horns, pose, hands,
audio bands, the crowd) shapes the music, use Strudel's own `signal(fn)`.

It's official Strudel core (`@strudel/pattern`'s `signal.mjs`, exported as a
bare global in the REPL). The stock `sine`, `saw` and `rand` are all built
from it, which is why it's easy to miss: the docs lead with the ready-made
signals rather than the constructor. `signal(fn)` returns a continuous
pattern whose value is `fn(t)` (`t` = cycle position). Strudel calls `fn`
again **every time the pattern is queried**, so a `qualia.*` read inside it
stays live.

```js
// ply the hats ×5 while 🤘 is held
qualia.horns.enabled(true)
s("hh*4").ply(signal(() => qualia.horns.active() ? 5 : 1))

// raise your hands to open the filter: pose.wristMidY is -1..+1, hands high → -1,
// so this sweeps 300 Hz (hands low) to 3300 Hz (hands up)
note("c2*8").s("sawtooth").lpf(signal(() => 1800 - 1500 * (qualia.channel("pose.wristMidY") ?? 0)))
```

- **Why not a bare value?** `.ply(qualia.horns.active() ? 5 : 1)` runs the
  read **once**, when you evaluate, and bakes in the answer. Wrapping it in
  `signal(() => …)` re-reads it on every query.
- **Structure.** A signal has no events of its own. As an argument (`.ply`,
  `.lpf`, `.gain`, …) it's sampled at each event of the pattern it modifies.
  To use it as a pattern on its own (as a `qset` value, or `n(...)`), give it
  steps with `.segment(n)`, the same as `sine`.
- **Timing.** The read happens when Strudel schedules the event, a fraction
  of a second before you hear it, not at the audible instant.
- `.range(lo, hi)` and the rest of the signal helpers chain onto it like any
  other signal.

### Widget sizing — `viz`

Strudel's inline widgets (`_scope`, `_pianoroll`, `_punchcard`, `_spectrum`,
`_spiral`, `_pitchwheel`) default to a 500×60 strip or a 200–275px square.
`viz()` returns an options object sized to where the widgets live instead: the
full width of the Strudel editor panel (minus its gutter and padding, so the
canvas never overflows into a horizontal scrollbar), 1/10 of the window height.
With no editor mounted it falls back to the window width. It's a bare global and also `qualia.viz`.
Implementation: [`src/lib/qualia/viz-opts.js`](../src/lib/qualia/viz-opts.js),
checked by `scripts/check-qualia-viz.mjs`.

```js
stack(
  s("bd*4, ~ hh").color("cyan")._scope(viz()),            // panel width, 1/10 high
  note("c3 eb3 g3").s("sawtooth")._pianoroll(viz('tall')), // 1/4 high
  s("~ sd")._scope(viz.thin({ thickness: 2, smear: .6 })), // 1/20 high, phosphor trail
)
```

| Call | Height |
|---|---|
| `viz()` / `viz('band')` | 1/10 of the window (default) |
| `viz('thin')` · `'tall'` · `'third'` · `'half'` · `'full'` | 1/20 · 1/4 · 1/3 · 1/2 · all of it |
| `viz(.2)` | a fraction of the window height (≤ 1) |
| `viz(120)` | pixels (> 1) |
| `viz('tall', {…})` / `viz({ height, … })` | merge extra widget options |
| `viz.tall()`, `viz.thin({…})`, … | shortcut per preset |

`width` in the object resolves the same way against the panel width
(`{ width: .5 }` is half the panel). Everything else passes through to the widget:
`thickness`, `scale`, `pos`, `smear` (0–1 trail) and `trigger` for `_scope`;
`cycles`, `playhead`, `fold`, `labels`, `vertical`, `autorange` and the like for
`_pianoroll` / `_punchcard`. Line colour comes from the pattern
(`.color("cyan")`), not the options: `_scope` and `_spectrum` overwrite a
`color` option with the hap's colour on every frame. Sizes are read on each
eval, so re-evaluate after resizing. The canvas pixel ratio is capped at 2,
because full-width widget canvases add up on a 3× display. Preset names work
in double quotes too, even though the editor turns those into mini-notation.

### Theme colours — `palette`

The active theme's colours as `'#rrggbb'` strings, ready for `.color()`. Hex is
the one CSS colour form mini-notation keeps as a single word (`#` is a step
character; `rgb(…)` would split into a sequence). Values are read on each eval:
switch theme, re-evaluate, and the pattern recolours. Bare global and
`qualia.palette`. Implementation:
[`src/lib/qualia/code-palette.js`](../src/lib/qualia/code-palette.js).

```js
stack(
  s("bd*4").color(palette.accent)._scope(viz()),
  note("c3 eb3 g3").s("sawtooth").color(palette.cycle())._pianoroll(viz('tall')),
  s("hh*8").color(palette.arc(.8))._punchcard(viz.thin()),
)
solid(...palette.rgb('pink')).out()      // Hydra: [r, g, b] in 0..1
```

| Member | Gives |
|---|---|
| `palette.accent` · `cyan` · `pink` · `green` · `amber` | the theme's accent set |
| `palette.text` · `muted` · `dim` · `bg` · `surface` · `border` | neutrals (`bg` is the visualizer clear colour) |
| `palette.cycle()` | `'<#a #b #c #d #e>'`: the five accents, one per cycle |
| `palette.cycle(6)` / `cycle(['pink', 'amber'])` | six stops along the theme's hue arc / those colours |
| `palette.arc(t)` · `palette.arcs(n)` | one point (t 0..1) / n stops on the hue arc the quales paint with |
| `palette.rgb(name)` | `[r, g, b]` 0..1, for Hydra |
| `palette.get(x)` · `palette.names()` | resolve a name, `'--token'` or CSS colour / list the names |

### Sample banks — `kit`

Bank names for the bundled collections ([`samples.md`](samples.md)), so you
don't have to remember the prefixes. Bare global and `qualia.kit`.
Implementation: [`src/lib/qualia/code-kit.js`](../src/lib/qualia/code-kit.js).

```js
stack(
  s("bd*2 [~ sd] rim hh*4").bank(kit.sig.metal),   // 'sigmetal'
  s("bd ~ sd ~").bank(kit.ab('lofi')),             // '<siglofi v0lofi r0lofi>'
  s("hh*8").bank(kit.tour()).gain(.5),             // every genre, one per cycle
)
```

| Member | Gives |
|---|---|
| `kit.sig.<genre>` · `kit.v0.<genre>` · `kit.r0.<genre>` | that collection's bank (`r0` streams, so it needs network) |
| `kit.ab(genre)` / `ab(genre, false)` | one genre across collections per cycle / without the network one |
| `kit.tour()` / `tour('sig')` | every genre in turn: active collection / pinned |
| `kit.bank(genre, bank?)` | the name, with a warning on a typo |
| `kit.ls()` / `ls(genre \| prefix \| 'active')` | the cheatsheet below as a console table (returns the rows) |
| `kit.use(collection)` | switch the active collection by prefix or id (`'sig'`/`'signature'`, `'v0'`/`'voidstar_0'`, `'r0'`/`'real_0'`); bare genre banks re-bind live, no reload, and the choice persists. Returns the active id (`kit.use()` alone just reads it) |
| `kit.voices` · `genres` · `collections` · `active()` | the ten voice names (`bd sd rim hh oh lt mt ht rd cr`), genres, collections, the active collection id |

Plain `.bank("metal")` plays whichever collection is active: the last one
chosen with `kit.use()` or the sequencer's source picker (signature on a fresh
browser). Both set the same value, so either one re-points every bare genre
bank at once:

```js
kit.use('v0')                 // now "dub" = v0dub, "metal" = v0metal, …
s("bd*2 [~ sd] hh*4").bank("dub")
```

Unknown names warn and leave the active collection alone. `kit.ls()` prints the table below in the browser console (and returns
it as rows); `kit.ls('metal')` / `kit.ls('r0')` / `kit.ls('active')` filter it.

#### Bank name cheatsheet

A bank name is **`<collection><genre>`**, glued with no separator, or the bare
genre for whichever collection is active. That shape is deliberate: Strudel's
`.bank("x")` rewrites `s("bd")` to `x_bd`, so `_` is the bank/sound joiner
and stays out of bank names (its `aliasBank()` also splits at the first `_`).
Lookups are case-insensitive, so `sigMetal` and `SIGMETAL` both work if
camel case reads better to you. Avoid `:` (mini-notation's sample index).

| Collection | Prefix | What it is |
|---|---|---|
| active | *(none)* | `metal`, `lofi`, …: whichever collection `kit.use()` or the sequencer's source picker last set (signature by default) |
| signature *(default)* | `sig` | Characterful on-brand synthetic one-shots. Offline. |
| voidstar_0 | `v0` | The original synthetic packs, a neutral baseline. Offline. |
| real_0 | `r0` | Real drum-machine recordings, streamed. **Needs network.** |

| Genre | Sound | `sig…` | `v0…` | `r0…` (machine) |
|---|---|---|---|---|
| `voidstar` | Clean, punchy 808/909, the original default | `sigvoidstar` | `v0voidstar` | `r0voidstar` (TR-909) |
| `lofi` | Warm, filtered boom-bap / chillhop | `siglofi` | `v0lofi` | `r0lofi` (MPC60) |
| `tape` | Saturated cassette: mellow, rolled-off, dusty | `sigtape` | `v0tape` | `r0tape` (CompuRhythm 1000) |
| `dub` | Heavy dubstep: deep sub kick, huge snare, wide space | `sigdub` | `v0dub` | `r0dub` (TR-808) |
| `jazz` | Clean modern jazz: soft, brushed, ride-forward | `sigjazz` | `v0jazz` | `r0jazz` (R-8) |
| `metal` | Tight metal: clicky kick, cracking snare | `sigmetal` | `v0metal` | `r0metal` (DMX) |
| `death` | Death metal: ultra-tight kick, pingy snare | `sigdeath` | `v0death` | `r0death` (XR10) |
| `hiphop` | Dusty Dilla-style boom-bap | `sighiphop` | `v0hiphop` | `r0hiphop` (SP-12) |

Every bank has the same ten voices: `bd sd rim hh oh lt mt ht rd cr`. The
genre descriptions live in `GENRE_DESCS` (`samples-manifest.js`); the real_0
machines in `scripts/gen-real-manifests.mjs`.

```js
// one genre, every collection, a collection per cycle
s("bd*2 [~ sd] rim hh*4").bank("<metal v0metal sigmetal r0metal>")
// same thing without typing the names
s("bd*2 [~ sd] rim hh*4").bank(kit.ab('metal'))
```

### The rig looper from code — `track()`, `tape()`, `._wave()`, `._rigscope()`

`track(name, cycles)` declares a rig-looper track the way the rest of a buffer
declares patterns: it says *"a take called `name`, `cycles` long, is looping"*,
and each **successful** evaluate brings the looper in line with what the code
says. Implementation:
[`src/lib/qualia/looper-strudel.js`](../src/lib/qualia/looper-strudel.js)
(declaration logic checked by `scripts/check-qualia-looper-strudel.mjs`); the
capture itself is the looper's — see
[`looper-and-sequencer.md`](looper-and-sequencer.md#code-tracks--track-from-strudel).

```js
setcps(0.5)
stack(
  s("bd*4, ~ sd"),
  track('a', 4)._wave(viz()),              // no take yet → count in, record 4 cycles, loop
  track('pad', 8, { snap: 1, lead: 2 }),   // start on any cycle, after a 2-cycle count-in
  s("hh*8")._rigscope(viz.thin()),         // live scope of the rig output
)
```

| The code says… | …and the looper |
|---|---|
| `track('a', 4)`, no take called `a` | counts in to the next downbeat, records exactly 4 cycles of the rig, loops it phase-locked |
| `track('a', 4)` again (any re-evaluate) | leaves it alone — re-evaluating **never** re-records |
| the line is gone (deleted, commented out) | stops the loop; the take is kept |
| the line is back | resumes it, dropped in at the right place in the phrase |
| `track('a', 4, { take: 2 })`, or a different length | re-records: the old take keeps looping through the count-in and is replaced on the downbeat |
| `track('a')` | plays an existing take; never records |
| an evaluate that **fails** | nothing changes (Strudel keeps the old pattern running; so do the loops) |

- **When recording starts.** IN is the next cycle that's a multiple of `snap`
  (default: `cycles`, so a 4-cycle take starts on a 4-cycle phrase boundary;
  `snap: 1` = the very next cycle) and at least `lead` cycles away (default 1 —
  time to get your hands back on the instrument). The `._wave()` widget counts
  it down. OUT is exactly `cycles` later; the loop starts about half a second
  after that (the recorder keeps a short tail so the nudge can slide the take),
  already at the right phase.
- **To re-record:** bump `take`, change the length, or delete the track and
  evaluate again. `snap`, `lead`, `gain` and `mute` are not part of the take's
  identity — changing them never triggers a re-take.
- **To delete a take:** removing the line only stops it. The 🗑 on its rig row,
  `qualia.looper.clear('a')`, or `qualia.looper.prune()` — every named track
  the current code no longer declares — remove it for good.
- **Level from code:** `track('a', 4, { gain: .6 })` (0–2) and `{ mute: true }`
  set this loop's level without moving the rig's fader or mute button; drop the
  option and it's back to the fader. (For *patterned* gain, use `tape()`.)
- **One at a time.** The recorder is a single stream, so several new tracks in
  one evaluate record one after another (in code order), each on its own next
  downbeat.
- **Strudel is the clock.** Recording needs Strudel playing; stopping Strudel
  (or restarting it) before a take finishes cancels it — the next evaluate
  tries again. Loops that are already playing keep playing when Strudel stops,
  like every rig loop. A manual ■ on the rig's record button, or pausing, also
  cancels a capture.
- **Scope of control.** Only tracks declared by `track()` are ever stopped by
  an evaluate. Takes recorded in the rig panel (and ones made with
  `qualia.looper.capture()`) are never touched. Code tracks show their name in
  the rig panel (`1·a`), persist with the other loops, and travel in qualems;
  after a reload the take is back and `track('a', 4)` plays it without
  recording.
- **Where it can sit.** On its own line or inside `stack(...)` — it returns a
  silent lane. Names are words (`a`, `verse`, `pad_2`); double quotes are fine.
- **The rig input must be open to record.** A capture opens it; the first one
  on a fresh page may raise the browser's microphone prompt.

#### `tape()` — a take as a Strudel sample

`track()` loops a take through the **rig** (its limiter and master; it keeps
going when Strudel stops). `tape()` declares the same take but has **Strudel**
play it, as a sample — so everything Strudel can do to a sample works on it:

```js
stack(
  s("bd*4, ~ sd"),
  tape('a', 4).room(.5).delay(.3)._wave(viz()),            // record, then loop through Strudel's fx
  // tape('a').chop(8).rev().lpf(sine.range(400, 4000).slow(8)),
  // tape('a').gain("<1 .5 1 0>").pan(sine.slow(4)),
  // track('a', 4), tape('a').hpf(2000).delay(.5),         // dry loop + a processed layer
)
s("loop_a").slice(8, "0 3 2 5 4 1 6 7").loopAt(4)          // the same take as a plain sound
```

- **Same declaration rules as `track()`** — no take → count in, record
  `cycles`, never re-record on re-evaluate, `{ take: 2 }` to redo. `tape('a')`
  plays an existing take.
- **Grabbed and panel takes (no name): use the row number.** `tape(2)` plays
  the take on rig-panel row 2 — the `1` `2` `3` beside each rig row — and
  every take is also the sound **`loop_<row>`**, so `s("loop_2")` works too.
  A row reference only *plays*: it never records, and it leaves that row's
  rig loop running (panel takes are yours, not the code's), so mute the row
  in the panel to hear only the processed tape. Rows renumber when a track
  above is deleted. For a stable handle, name the take:
  `qualia.looper.name(2, 'riff')` → `tape('riff')`, `s("loop_riff")`,
  `track('riff')`, with the rig voice handing over like any declared take
  (the row then shows `2·riff`; `name(2, null)` removes the name). A named
  take counts as captured for its current length, so `tape('riff', 16)` on a
  16-cycle grab plays it rather than re-recording — and, like any named
  track, `qualia.looper.prune()` deletes it once the code stops declaring it.

  ```js
  tape(2).chop(8).room(.4)._wave(viz())      // the grab on row 2, through Strudel
  s("loop_3").slice(8, "0 3 2 5").loopAt(16)  // row 3 as a plain sound
  ```
- **Who plays it.** A take declared by `tape()` alone is silent in the rig;
  declared by both `track()` and `tape()`, both play. Every *named* take is
  also registered as the sound **`loop_<name>`**, whether or not `tape()` is
  used; `tape('a', 4)` is `s("loop_a").loopAt(4)`, shifted so each pass starts
  on the cycles the take was recorded on (which matters with `snap: 1`).
- **No gap after recording.** Strudel can only start a pass on a loop
  boundary, and the take isn't finished until just after one — so the rig
  plays it dry until the *next* boundary and stops there as Strudel's first
  pass starts. You hear your take once clean, then processed.
- **Switching engines lands on the boundary.** `track` → `tape`: the rig voice
  finishes its pass, then hands over. `tape` → `track`: the rig voice starts
  on the boundary, where the sample pass that's still ringing ends.
- **What's different from `track()`.** It goes through Strudel's output — its
  volume, mute and effects, not the rig's limiter and master. It stops when
  Strudel stops. A tempo change repitches it, like any `loopAt` sample (a
  capture is cut to exactly `cycles`, so at the recorded tempo the rate is
  exactly 1). The rig's nudge still applies: the sample is cut from the same
  window. It costs memory: the take is held again as a WAV, and decoded once
  more inside Strudel.

Two **inline widgets** (the same kind as `_scope` — they sit under their line;
size them with `viz()`). Strudel's own `_scope` can't see the rig, which runs
in its own audio context. For the stage-sized scope behind the code, see
`rigscope()` below.

| Widget | Shows |
|---|---|
| `track('a', 4)._wave(viz())` (or `tape(…)`) | that track: a large count-in number, the take filling in as it records, then the loop with a sweeping playhead (captioned `a · tape` while Strudel is the one playing it) |
| `s("bd")._wave(viz('tall'))` | on any other pattern: **every** looper track, one lane each — takes recorded in the rig panel included |
| `._wave({ track: 'a' })` / `._wave({ track: 2 })` | one track by name / by rig-panel row number |
| `._rigscope(viz())` | live oscilloscope of the rig **out**put (live signal + loops — what reaches the speakers) |
| `._rigscope({ source: 'in' })` / `'loops'` | the raw input / the loop bus alone |

A widget has to hang off a pattern. When it shouldn't sit on a sounding line,
use **`aether`** — a stage name for Strudel's `silence` (the empty pattern: no
sound, changes nothing), on its own line or inside `stack(...)`:
`aether._rigscope(viz())`, `aether._wave(viz('tall'))`.

Both widgets **zoom to fit**, because an instrument-level signal sits far
below full scale and would be a hairline in a thin strip: each `._wave()` lane
is scaled so its take's loudest peak fills the lane (up to 40×, so a silent
take stays flat), and `._rigscope()` follows the signal's recent peak (instant
attack, ~1.5 s release). They show shape, not level — for level, use the rig
panel's own lanes and scopes, which stay true-scale.

`_rigscope` options: `color` (any CSS colour — `palette.accent` works),
`thickness` (px, default 2), `scale` (extra vertical zoom on top), `auto:
false` (true scale, no auto-zoom), `smear` (0–0.98 fading trail), `align:
false` (don't lock to a zero crossing; `align: 'first'` = the plain first
rising crossing). By default each frame locks onto the zero crossing whose
trace best matches the previous frame's, so a harmonically rich note (two
rising crossings per period) holds still instead of flickering between two
alignments, which reads as two superimposed lines at display rate. The trace turns pink on clipping. Widgets idle when scrolled out of view or when the panel is
hidden, and are disposed when their line leaves the code.

**Colours follow the theme.** With no `color`, everything here wears the
active theme's tokens (`rig-colors.js`), read live — switching themes
recolours running widgets, no re-evaluate needed:

| | token |
|---|---|
| rig **out** scope, even take lanes | `--accent` |
| rig **in** scope, odd take lanes | `--cyan` |
| **loops** scope | `--amber` |
| clipping trace, loop playhead | `--pink` |

The rig panel's own scopes and lanes use the same mapping, so the panel and
the code read as one instrument. Recording (record head, count-in number)
stays red on every theme. `color` overrides it per widget — on `._wave()` too:
`track('a', 4)._wave(viz({ color: palette.green }))`.

**`rigscope()` — the rig across the stage.** The background counterpart of
`._rigscope()`, the way Strudel's `.scope()` is to `._scope()`: the trace is
drawn full-width behind the code, over the visuals.

```js
rigscope()                                        // its own line: rig output, lower half of the stage
rigscope({ source: 'in', pos: .25, scale: .15 })  // a second one: the raw input, up top
s("bd*4").rigscope({ smear: .8, thickness: 5 })   // or chained, like .scope()
rigscope('br')                                    // a small one parked in the bottom-right corner
rigscope('tl', { source: 'in', size: .2 })        // place + options
rigscope({ x: .5, pos: .1, size: .4, scale: .05 })  // anywhere: centre x / pos, width, half-height
```

| option | |
|---|---|
| `pos` | the trace's centre line: 0 = top of the window, 1 = bottom (default `.75`, as `.scope()`) |
| `scale` | how far it reaches above and below `pos`, as a fraction of the window height (default `.25`; `.08` when placed; 0.02–0.5) |
| `place` | park a smaller strip instead of the full-width band: `'tl' 'tr' 'bl' 'br'` (corners), `'top' 'bottom'` (edge strips across the width), `'left' 'right' 'center'`. Also the first argument as a string: `rigscope('br')`. Aliases like `'bottom-right'` work |
| `size` | a placed strip's width, as a fraction of the window width (default `.3`) |
| `x` | a placed strip's horizontal centre (0 = left, 1 = right); `x` or `size` alone also makes a placed strip |
| `margin` | inset from the window edge for `place` (default `.02`) |
| `source`, `color`, `thickness` (default 3), `smear`, `align`, `auto` | as `._rigscope()` |

It is a declaration, like `track()`: the strips on stage are the ones the last
successful evaluate called for (up to 8), a failed evaluate changes nothing,
and — like `.scope()` — they clear when Strudel stops. Calling it (or
`track()`, `tape()`, `._rigscope()`) also presses the rig's ▶ if the live
signal is stopped, so the scope isn't a flat line; `qualia.rig.autoplay(false)`
turns that off. It needs no pattern to
hang on (as a bare call it returns `aether`), and it adds nothing to the
sound. Each strip is its own canvas layered right above Strudel's draw canvas
rather than painted into it (`.scope()` and `.pianoroll()` each wipe that
whole canvas every frame), so it coexists with them and with any quale or
Hydra sketch; the crawler grips its trace the way it grips Strudel's.

### Microtonal tuning helpers — 31-TET and beyond

Unlike the silent `q*` lanes, these are **sounding transforms**: they rewrite
pattern values into a raw `freq` control, which superdough honors end-to-end
on synths *and* samples — any tuning, no engine changes. (Upstream Strudel is
growing an `@strudel/edo` package; until the pinned bundle ships it, these
cover the ground, and if a future bundle brings its own `edo` the bundle's
wins automatically.) Math lives in
[`src/lib/qualia/microtonal.js`](../src/lib/qualia/microtonal.js), checked by
`scripts/check-qualia-edo.mjs`.

```js
setcps(0.5)
stack(
  s("bd*4"),
  n("0 8 18 26 31").edo(31).s("sawtooth").decay(.2).gain(.7),   // 31-TET degrees
  ji("a3", "1 5:4 3:2 15:8 2").s("sine").room(.4),              // just intonation
)
```

| Function | Semantics |
|---|---|
| `pat.edo(spec)` | Values are **N-EDO step degrees** → frequency. Spec: divisions + optional root — `31`, `"31:a3"`, `"19:440"` (root defaults to **c4**). Degrees may be negative, exceed N (octaves fold), or be fractional for free bends. |
| `pat.edoscale(spec)` | Values index a **degree subset** of an EDO — a mode carved out of the tuning — wrapping by octave: `n("0 1 2 4 6 7").edoscale('31:c4:0 5 10 13 18 23 28')`. Index 7 of a 7-note subset is the root an octave up; negatives wrap down. |
| `ji(root, pat)` | **Just intonation**: values are frequency ratios against a root (note name or Hz) → `freq`. (Named `ji` because stock Strudel already owns `ratio()`, a plain value→number converter.) Inside mini strings write ratios with a **colon** — `"1 5:4 3:2 2"` — because `/` is the slow operator there; plain JS numbers and `"5/4"` strings work too. |
| `pat.cents(offset)` | Detune **already-pitched** values by cents (the offset itself patterns: `.cents("<0 -14 14>")`). A `freq` scales by 2^(c/1200); a numeric `note`/`n` shifts by c/100 (fractional note numbers play true); note names convert first. Chain it *after* the pitch is resolved. |
| `pat.jitune(spec)` | Retune **already-pitched** values to just intonation — the `chord()`/`voicing()` companion: `chord("<C^7 Dm7 G7>").voicing().jitune("c3").s("piano")`. Each note's pitch class snaps to a 12-ratio table over the root (only the root's pitch *class* matters). Tables: `"c3"` = classic 5-limit (♭7 = 9:5) · `"c3:7"` = septimal (7:5 tritone, 7:4 harmonic seventh) · `"c3:neutral"` (`11`) = **neutral thirds + sevenths** (11:9 ≈ 347¢, 11:6 ≈ 1049¢ — major and minor collapse into the in-between maqam color, so ordinary chord symbols play neutral chords) · `"c3:super"` (`supermajor`) = wide septimal majors (9:7 third, 8:7 second, 27:14 seventh) · `"c3:sub"` (`subminor`) = dark septimal minors (7:6 third, 14:9 sixth, 7:4 seventh) · `"c3:meantone"` (`quarter-comma`, `qc`) = quarter-comma meantone, E♭–G♯ chain of 5^(1/4) fifths → pure 5:4 major thirds · `"c3:pythagorean"` (`pyth`, `3`) = 3-limit stacked pure fifths, wide bright 81:64 thirds — meantone's mirror image · `"c3:harmonic"` (`harm`, `overtone`) = every slot an overtone of the root (17:16, 19:16, 21:16, 11:8, 13:8, 7:4 — chords ring like one string) · `"c3:well"` (`werckmeister`, `wm3`) = Werckmeister III, the canonical Bach-era circulating well-temperament (a family — Kirnberger/Vallotti/Young stay reachable as custom tables) · `"c3:<12 ratios>"` = custom table · `"off"` (or `et`/`equal`/`-`/`none`) = bypass back to plain 12-TET equal temperament. The spec itself patterns — `.jitune("<c3 c3:neutral off>")` changes tuning per cycle, then back to equal temper (use `off`, not `~`: a mini rest silences that cycle instead of bypassing). A prior `.cents()` detune survives the snap. Fixed-root tables: chords ring pure against the root, and some internal fifths carry the comma — that's the physics, not a bug. **The root is optional** — a bare table name defaults it to C: `.jitune("meantone")` ≡ `.jitune("c3:meantone")` (bare numeric keys `5`/`7`/`3`/`11` read as tables, not Hz roots). **The root can chase the chords** instead of droning: `.jitune("chord")` / `.jitune("chord:meantone")` retunes each note against the chord that voiced it (the symbol rides through `chord().voicing()` automatically), so every chord rings pure over its *own* root — adaptive JI; root motion between chords stays 12-TET while each chord's insides are pure. Chord symbols also work as literal roots — `.jitune("Em7:harm")` anchors on E, and `.jitune(chordz)` (your chord pattern as the spec) tracks the progression the explicit way. Notes without chord info under `"chord:…"` warn once and pass through unchanged. |

Interval vocabulary for `ji()` (and custom `jitune` tables): neutral third
`11:9`, neutral seventh `11:6`, supermajor third `9:7`, supermajor second
`8:7`, subminor third `7:6`, subminor seventh `7:4`, septimal tritone `7:5` —
e.g. a neutral triad is `ji("c3", "[1,11:9,3:2]")`.

**Quoting rule for specs.** The editor mini-notates every double-quoted
string, and mini splits colon tokens (`"c3:super"` arrives as
`['c3','super']`) — the helpers rejoin those, so colon-only specs like
`"31:a3"`, `"c3:7"`, `"c3:meantone"` are safe in double quotes. Specs
containing **spaces** (custom ratio tables, `edoscale` degree lists) cannot
survive mini tokenization — write those as plain single-quoted JS strings:
`.edoscale('31:c4:0 5 10 13 18 23 28')`.

House rule holds: a bad spec or an unpitched value warns once in the console
and passes through unchanged — a live set never throws out of a pattern.

#### Named modes — `scales`

`.edoscale()` wants a mode as raw step numbers, which is easy to mistype
mid-set. `scales` names them: every value is the plain spec string, and being
a JS value rather than a quoted literal it also sidesteps the quoting rule
above. Bare global and `qualia.scales`. Implementation:
[`src/lib/qualia/code-scales.js`](../src/lib/qualia/code-scales.js) (checked by
`scripts/check-qualia-scales.mjs`). It is a **starter set, meant to be
pruned**: edit `SCALE_PRESETS` / `STEEL_TUNINGS` there and the object, the
cheatsheet and the check follow.

```js
n("0 1 2 3 4 5 6 7").edoscale(scales.edo31.major)       // '31:c4:0 5 10 13 18 23 28'
n("0 2 4 6").edoscale(scales.at('mohajira', 'd3'))      // same mode, new root
n("<[4 5 6] [5 6 7]>").edoscale(scales.steel.e9)        // pedal steel strings
scales.ls()                                             // cheatsheet in the console
```

| Tuning | Modes |
|---|---|
| `scales.edo31` | `major` · `minor` · `neutral` (neutral third + seventh, rast-like) · `pent` · `minpent` |
| `scales.edo24` (quarter tones) | `mohajira` (neutral seconds, thirds, sixths, sevenths) · `rast` · `bayati` |
| `scales.edo19` | `major` · `minor` · `pent` |
| `scales.edo22` | `major` (sweet 5:4 thirds) · `superpyth` (bright supermajor thirds) · `porcupine` (seven near-equal steps) |
| `scales.edo5` | `slendro` (five equal steps) |

| Member | Gives |
|---|---|
| `scales.<tuning>.<mode>` | the spec on **c4** |
| `scales.at(name, root)` | the same mode on another root (note name or Hz). `name` is `'edo31.major'`, or the bare mode when only one tuning has it (`'mohajira'`, `'rast'`, `'porcupine'`); an ambiguous or unknown name warns and falls back to 12-tone major |
| `scales.steel.e9` · `scales.steel.c6` | pedal steel open strings as a 12-tone spec: `n` 0…9 = strings 10…1 (the order the rig's fretboard lanes use) |
| `scales.steel.fret(tuning, fret)` | the same strings with the bar at a fret; fractions work |
| `scales.ls(filter?)` · `scales.names()` | console cheatsheet (`scales.ls('31')`, `scales.ls('pent')`) / every name |

### Patterned knobs — `qualia.cam.walk("<0 1>/4")`

Every **scalar knob** on the `qualia` object (the one-function get/set knobs
taking a boolean, number, or name — `cam.walk`, `blackout`, `zen`, `theme`,
`overlay(key, …)`, `cam.zoom`, `pose.scale`, `strudel.volume`, …) also
accepts a **pattern**. In the editor, double-quoted strings are mini-notation
(stock Strudel transpilation — single quotes stay plain strings), so handing
one to a knob passes a Pattern, and the knob returns a **silent control
lane** that drives itself per event instead of writing once:

```js
stack(
  s("bd*4"),
  qualia.cam.walk("<0 1>/4"),                        // walk 4 cycles on, 4 off
  qualia.overlay('sparks', "<1 0>").slow(4),
  qualia.pose.scale(sine.range(.5, 1).segment(8)),   // signals work too
)
```

The lane is a real Pattern (`.slow()`, `.euclid()`, `.sometimesBy()`, … all
chain), fires at the audible time like every `q*` lane, and only runs while
the evaluated pattern queries it — **as a bare top-level statement it is
inert**. So imperative writes keep using plain values or single quotes
(`qualia.theme('phosphor')`), and pattern arguments belong inside
`stack(...)`. Booleans are lenient: `1/0`, `on/off`, `true/false` all read
as expected. Knob lanes never claim the auto-cycle/auto-phase timers (none
of these knobs are ones the timers write); the panel's lanes chip lists them
collectively as `qualia.*` (signal-fed knobs with no quoted arg are beyond
its text-level scan and stay unlisted).
Config-object knobs (`walkConfig`, `mosh`, …) and action calls
(`nextQuale()`, `looper.grab()`, …) stay imperative — drive those per event
via `qcall`. From the console (no transpiler) pass a real pattern
(`mini("<0 1>")` once the REPL is up) or use `qcall`.

A param that has audio/pose modulators declared keeps them: `qset` writes the
*base* value and the modulation engine still resolves `base ⊕ modulators`
per frame — so patterns and audio-reactivity compose instead of fighting.

### Auto-yield — lanes claim the wheel

`quale()` and **auto-cycle** drive the same knob; `qphase()`, `qpreset()` and a
colliding `qset()` all write the same params **auto-phase** steps. Run both and
the control has two masters: the lane sets a look, the dwell timer moves it
seconds later, the lane snaps it back on its next hap — on stage that reads as
the visuals stuttering.

The typed pattern wins. A lane **claims** the wheel and the matching timer
stands down:

| Lane | Claims | On |
|---|---|---|
| `quale(pat)` | auto-cycle | any hap that resolves to a real quale |
| `qphase(pat)` | auto-phase | any hap that actually steps |
| `qpreset(pat)` | auto-phase | any preset that applies (it writes the same params) |
| `qset(id, pat)` | auto-phase | only a **collision** — `id` is a param the active quale's phase steps also write |

`qglitch` and `qcall` never claim; nothing fights over them.

**One claim per lane instance, and last deliberate act wins.** A lane object is
built fresh by every editor eval, so re-evaluating hands the wheel back. The
claim is spent even when the timer was already off — the lane asserting itself
is the event, not the write — so anything you do afterwards *sticks* instead of
being clawed back on the lane's next hap. And deliberately **arming** a timer
(topbar toggle, dwell picker, hotkey, `autoCycle(true)`, a qualem recall) voids
any outstanding claim, so an explicit arm outranks even a lane that hasn't
fired yet: recall a scene between a `.slow(32)` lane's haps and the recall
stands.

Deliberately narrow at the edges: a typo'd quale name fizzles with a warning
and costs you nothing, a `qphase()` hap on a quale with no phases is a no-op
that leaves the armed period waiting for the next supporting quale, and
`qset("reactivity", …)` — a param no phase step touches — leaves auto-phase
alone.

The yield goes through the same setters as the topbar buttons, so the toggle
face flips, the button pulses once (easy to catch at playing distance), and the
**remembered dwell survives** — one click, or `qualia.autoCycle(true)`, puts it
back exactly as it was.

```js
qualia.autoYield(false)   // opt out; let lanes and timers layer (persisted)
qualia.autoCycle(true)    // resume auto-cycle at its remembered dwell
qualia.phaseParams()      // params the active quale's phase steps write —
                          // i.e. the qset ids that would collide
```

The **random-pattern roller follows the same rule from the other end**: roll a
new pattern with auto-cycle on and its `quale()` lane comes out commented, with
a note saying why. Uncommenting it is then the explicit hand-off — the lane
fires and auto-cycle yields.

### Which lanes are live?

Silent lanes leave no trace in the UI, which is a problem three songs into a
set. The Strudel panel header's `// REPL` tag turns cyan while the current
buffer declares any lane, and its tooltip names them (`quale, qphase, qset`).
Patterned knobs count too, listed
collectively as `qualia.*` (a scalar-knob `qualia.…(` call with a
double-quoted argument; imperative-only calls like `qualia.quale(…)` /
`qualia.set(…)` are excluded). It's read from the buffer text, so a
parked lane correctly doesn't count, and a `.slow(32)` lane still shows up
between haps.

## The `qualia` object

Convention: every knob is one function — **no args reads, an arg writes**, and
the applied value is returned either way. Failures warn to the console and
never throw (a typo mid-set must not kill the scheduler).

### Quales & params

```js
qualia.quales()                    // [{id, name}] in dropdown order
qualia.quale()                     // active id
qualia.quale("singularity")        // switch (fuzzy match, transition + quantize)
qualia.nextQuale(); qualia.prevQuale(); qualia.randomQuale()
qualia.nullQuale()                 // blank the fx layer (the "null" quale)
qualia.quale(null)                 // same — JS null resolves to the null quale
```

**Shade** (id `shade`) runs pasted shader fragments from a library; its text
param `fragment` names the entry on stage, and `k1`…`k8` are the fragment's
knobs — `quale("shade")` with `qset("fragment", "<dunes seascape>")` and
`qset("k1", sine.segment(16))`. See [`shade-quale.md`](shade-quale.md).

```js
qualia.shades()                    // saved fragment names, sorted (this origin's library —
                                   // a preview deploy has its own, empty one)
qualia.shade()                     // the one on stage ('' = the built-in)
qualia.shade("supernova")          // put it on stage (fuzzy; switches to shade if needed)
qshade("<supernova 8k_intro_sk8>").slow(8)   // as a lane: picks the fragment, never switches the quale
```

Names resolve exact → any case → ignoring spaces/underscores/punctuation →
unique start → unique part, so a mini-notation token (`8k_intro_sk8`) or a
fragment of one (`sk8`) finds `8k Intro - Sk8`. Picking a fragment in the
shade panel prints its `qualia.shade('…')` call in the command log (training
mode, `qualia.echo(true)`). Unlike `qset("fragment", …)`, which needs the exact
name and shade already on stage, `qshade` resolves the name and keeps it for
when shade comes up; `qualia.shade(name)` also switches to shade.

The **null quale** (id `null`) is the blank default: it vacates the fx layer
while Hydra (below) and the overlay (above) keep running — unlike
`qualia.blackout(true)`, which darkens the whole stage. It's what shows on a
fresh boot until a quale is specified, and automatic pickers (auto-cycle,
`randomQuale()`, the audience vote) never land on it — only explicit
selection does, e.g. `quale("<null chladni>")` for a breathing gap between
visuals.

```js
qualia.params()                    // active quale's param specs
qualia.set("thickness", 0.7)       // set one param on the active quale
qualia.set({ palette: "cyan", speed: 2 })
qualia.get("thickness")            // live RESOLVED value (base ⊕ modulators)
qualia.setParam(fxId, paramId, v)  // original explicit-target form (kept)

qualia.preset()                    // {factory: [...], user: [...]} names
qualia.preset("punchy")            // apply either kind
qualia.savePreset("live-set-1")    // snapshot current sliders as a user preset
```

### Phase / cycle / transitions

```js
qualia.phase()                     // step phase (+1); qualia.phase(-1) back — true if it landed
qualia.autoPhase(10, "random")     // seconds (0=off), style: sequential|palettes|random
qualia.autoCycle(30, "random")     // quale auto-swap; sequential|random|progressive
qualia.autoCycle(true)             // 0/false = off, true = resume the remembered dwell
qualia.autoYield(false)            // stop lanes switching off the timer they'd fight
qualia.transition("wipe", 1200)    // cut | dissolve | wipe, duration ms
qualia.quantize("cycle")           // scene changes land on the Strudel downbeat
```

### Top-level effects & stage state

```js
qualia.overlay("skeleton", true)   // skeleton | sparks | aura | ripples | crawler
qualia.sparkStyle("emmons")        // dots | emmons | shobud
qualia.crawler({ follow: "pose" }) // the spider layer's tunables: follow auto|pointer|pose|code|logo|wander,
                                   // count 1..4|'pose' (one per person), legs 4..8, size, speed, stride,
                                   // anchor, boxes, boxSize, reblit, body frame|lens|void, silk (web
                                   // line shot on the bass beat toward where it's heading), reactivity,
                                   // quantize highs|mids|beat|off (feet step on hats / snare / kick),
                                   // code (grip the Strudel editor's words while it's unfocused),
                                   // palette theme|reel|mono — overlay('crawler', on) toggles
qualia.glitch("mosh", "flip")      // modes: off | on | blip | flip
                                   // blip/flip fire on hard kicks, round-robin across glitches;
                                   // a flip returns to the default (the 'on' glitch, else none)
                                   // on the next kick: default → flip1 → default → flip2 → …
qualia.mosh({ intensity: .8 })     // tunables; also qualia.edge / qualia.stitch / qualia.voxel
qualia.ascii({ color: 'color' })   // ascii: color mono|color|theme (per-character colour from
                                   // the fx pixels / the theme's hue arc), vivid 0..1 (lift
                                   // dim colours, color mode), cell (character height px)
qualia.voxel({ depth: 2, tilt: .6 }) // voxel: cellSize, depth, cutoff, gap, smooth, tilt, orbit,
                                   // speed, zoom, react, fog
qualia.logo(true); qualia.logoConfig({ caption: "voidstar" })
qualia.blackout(true)              // screen dark, audio keeps running
qualia.zen(true)                   // hide UI chrome
qualia.code(true)                  // live coding mode: snapshot + strip to the null quale
qualia.livecode(false)             // (alias) restore the scene
qualia.pause(true)                 // brake visuals + transports
qualia.fullscreen(true)
qualia.theme("phosphor")           // qualia.themes() lists; cycleTheme(±1)
qualia.echo(true)                  // training mode: UI actions echo their API call
qualia.tetherEcho(true)            // tether remote commands print on stage + their code
qualia.tetherEchoZen(true)         // …and keep them on screen in zen mode
qualia.tetherEchoFade(25)          // …each fades out 25 s after it arrives (0 = never)

qualia.fadeOut(20)                 // slow close: ALL audio buses + stage → black over 20 s
qualia.fadeIn(30)                  // slow open back to full (recordings fade too)
qualia.fade(0.3, 5)                // duck everything to 30%
qualia.fadeLevel()                 // current audio fade 0..1
qualia.unfade()                    // instant reset: full level + scrim cleared
```

`fadeOut`/`fadeIn` ramp every audio engine natively in its own context (no
main-thread work during the fade) and ride a fade-to-black scrim over the
stage — pass `{audio: false}` or `{visuals: false}` to fade only one side.
The fade *multiplies* the mixer levels (faders don't move), never persists
(a reload comes back at full level), and a manual fader/mute touch mid-fade
re-applies that channel at the fade's target level.

#### Live coding mode — `qualia.code()` / `qualia.livecode()`

One call to clear the stage for writing code in front of people, and one to
put it back. Also the topbar **code** button and **⇧L**.
Implementation: [`src/lib/qualia/code-mode.js`](../src/lib/qualia/code-mode.js).

```js
qualia.code(true)        // enter: snapshot, then strip
qualia.code(false)       // exit: restore
qualia.livecode(true)    // same function, for emphasis
qualia.code()            // read back → true/false
qualia.codeSnapshot()    // the saved values (null outside code mode)
qualia.code("<0 1>/8")   // patterned, like any knob
```

- **Entering** saves the current quale, the auto-cycle and auto-phase
  periods, every glitch post's mode, every overlay layer (skeleton, sparks,
  aura, hands, nightcall, ripples, crawler), cam walk and the logo. Then it
  switches each of them off and selects the null quale. Hydra, Strudel,
  audio, the mixer, the theme, zen and the camera feed are left alone.
- **Exiting** restores each saved value only if it is still the code-mode
  value. Anything you changed while in code mode (a `quale("fractal")` from
  Strudel, a post toggled on by hand) stays, and the exit notes it.
- **Echo:** each change prints as the exact `qualia.*` call that makes it, as
  one block on the api-echo strip at the bottom of the stage, shown even with
  training mode (`qualia.echo`) off, so the audience sees what is switching.
  Only things that actually changed are listed. Click a line to copy it. With
  training mode off the block clears after 30 s; with it on, the next echoed
  action replaces it. Zen hides the strip like the rest of the chrome.
- The snapshot is kept in localStorage, so a reload in code mode still
  restores on exit.

```text
qualia.code(true)  // live coding mode
qualia.autoCycle(0)
qualia.glitch('mosh', 'off')
qualia.overlay('sparks', false)
qualia.cam.walk(false)
qualia.quale('null')
```

### Live signal reads (for conditionals)

```js
qualia.CHANNELS                    // every modulator source id
qualia.channel("audio.bass")       // one channel, 0..1
qualia.channels()                  // full snapshot
qualia.bands()                     // {bass, mids, highs, total}
qualia.crowd()                     // audience aggregate {x, y, energy, ...}
qualia.channel("pose.rel.head.x")  // RELATIVE pose: movement against the performer's own
                                   // resting pose (0 wherever they sit) — also .head.y,
                                   // .shoulderRoll, .shoulderSpan, .wristSpread, .wristMidY
qualia.channel("pose.motion")      // 0..1 movement energy, any direction
```

Inside a pattern, wrap a read in `signal(() => …)` so it's re-read on every
query instead of once at eval. See
[Live qualia state into a pattern](#live-qualia-state-into-a-pattern--signalfn).

### Camera & pose

```js
qualia.cam.walk(true)              // camera-walk drift on/off
qualia.cam.walkConfig({ zoom: .8, punch: .6 })
qualia.cam.source("camera")        // webcam feed on ("off" stops it)
qualia.cam.rotate(90); qualia.cam.mirror(true); qualia.cam.flip()
                                   // rotate/mirror persist PER CAMERA (deviceId) —
                                   // switching cameras restores each one's own
await qualia.cam.list()            // [{index, id, label, active}] video inputs
qualia.cam.device()                // {id, label} of the open camera (null when off)
qualia.cam.device(1)               // switch by index (wraps, -1 = last), deviceId,
qualia.cam.device('logitech')      // or label (exact, then substring); opens the
                                   // camera if it's off. Async → {index, id, label}
qualia.cam.next(); qualia.cam.prev()
                                   // cycle through the video inputs
qualia.cam.show(false)             // hide the PREVIEW only — the camera keeps
                                   // running, so pose + camera quale carry on;
                                   // show(true) restores the last visible size
qualia.cam.size('full')            // preview size: small | large | full | under | hidden
                                   // full = over everything at 22% (100% in null);
                                   // under = full size UNDER the quale + Hydra, which
                                   // screen-blend over it (dark shows camera, light glows)
qualia.cam.underOpacity(0.8)       // camera opacity in 'under' (0.1..1, default 1)
qualia.cam.split('right')          // camera beside the visualizer: off | right |
                                   // left | below | above
qualia.cam.dual(true)              // duo sets: 2nd camera in the same frame, pose on
                                   // both (camera 2 → pose.b.*); laptop/desktop only
qualia.cam.dualLayout('pip')       // side | stack | pip | blend
qualia.cam.dualPip('tl')           // pip inset corner: br | bl | tr | tl
qualia.cam.dualRotate(2, 90)       // rotate one camera inside its panel
qualia.cam.dualSwap(true)          // swap which camera is main / first
qualia.cam.dualPose(false)         // pose tracking on camera 2 off / on
qualia.cam.dualSplit(0.35)         // side / stacked seam: camera 1's share of the frame,
                                   // 0.2–0.8 (0.5 = halves); patternable
qualia.cam.dualPipSize(0.45)       // pip inset size (share of the frame's width, 0.15–0.6)
qualia.cam.dualFrame(2, { x: 0.4, zoom: 1.5 })
                                   // frame a camera inside its panel (performer not in
                                   // the middle of their camera): x / y in [-1, 1] slide
                                   // the picture right / down, zoom 1–4. Skeletons follow.
                                   // Below 1 (side/stack/pip: down to where the feed
                                   // fits whole, e.g. ~0.32 for a camera turned 90°):
                                   // the whole picture with black bars, no crop
qualia.cam.dualFrame(1, 'x', sine.range(-1, 1).slow(8).segment(16))
                                   // one value — or a pattern, as a lane
qualia.cam.dualFrame(2, null)      // re-centre;  dualFrame(2) reads { x, y, zoom }
qualia.cam.dualBlend('add')        // blend layout: screen | lighten | add | difference |
                                   // multiply | overlay | mix (crossfade)
qualia.cam.dualMix(0.6)            // how strongly the top camera is blended in, 0–1;
                                   // patternable. dualBlend({ mode: 'mix', mix: 0.5 }) sets both
qualia.overlay('duoRings', true)   // per-player spectrum ring around each performer
                                   // (a = rig, b = vox); 'duoStrips' frames each camera
qualia.channel('audio.b.rms')      // per-player audio: audio.a.* (rig) / audio.b.* (vox)
qualia.cam.zoom(2)                 // hardware zoom where supported
qualia.cam.caps()                  // hardware controls the track reports (exposure,
                                   // shutter, iso, torch, …) — null when none
qualia.cam.adjust({ exposureCompensation: 2 })
                                   // apply by capability name; persisted (except torch)
                                   // and re-applied on the next camera open — the
                                   // dark-stage lever: fix light at the sensor first
qualia.cam.reset()                 // light pipeline back to defaults: boost off, hw
                                   // overrides cleared, exposure continuous, torch off
                                   // (zoom/facing/rotation untouched)

qualia.pose.smoothing(1.4)         // 0 raw … 1 default (the old max) … 2 trails ~2 s
qualia.pose.poses(2)               // tracked people 1..6
qualia.pose.thresholds({ detect: 0.1 })
qualia.pose.linger(1200)           // ms a vanished pose lingers
qualia.pose.scale(0.7)             // skeleton size about the screen centre (1 = raw)
qualia.pose.offsetX(-0.25)         // shift the skeleton left a quarter screen (>0 = right)
qualia.pose.offsetY(0.1)           // shift it up (>0 = up); 0 = centred, clamped ±1
qualia.pose.fps(15)                // inference throttle
qualia.pose.model('full')          // 'lite' fast · 'full' low-light robust · 'heavy' slow
qualia.pose.lowLight({ auto: true })
                                   // software boost on the frames the DETECTOR sees
                                   // (preview stays raw): {amount 0..1, auto}; auto
                                   // meters the room ~1×/s and tone-maps (white
                                   // balance + levels + shadow lift) = "night boost"
qualia.pose.lowLightGain()         // midtone gain the boost is applying now (1 = off)
qualia.pose.lowLightRoom()         // auto only: metered room brightness, median luma 0..1 (null = off / not yet)
qualia.pose.rescuing()             // true while pose searches for a lost performer (strong lift, re-detect each frame)
qualia.pose.detectZoom(2)          // detector-only centre crop for a far stage (1..3,
                                   // 1 = off); preview stays wide
qualia.pose.darkStage(true)        // one-switch low-light preset: full model, longer
                                   // linger, heavier smoothing, slower rate, night
                                   // boost; off restores
qualia.pose.people()               // currently tracked count
qualia.pose.confidence()           // per-person mean landmark visibility 0..1
qualia.pose.reset()                // every pose setting back to its default —
                                   // smoothing/rate/thresholds/linger/scale, model
                                   // lite, dark stage off

qualia.hat.pick(0.5, 0.2)          // hat tracking: set the hat's colour from the live picture
                                   // at raw frame coords (the pose card's pick → tap does this)
qualia.hat.enabled(true)           // tracking on/off (keeps the colour) · see docs/hat-tracking.md
qualia.hat.config({ tol: 0.5, tip: true, tipAction: 'next', glow: true })
                                   // colour tolerance 0..1 · tip of the hat on/off · what a
                                   // tip does ('none' | 'next' | 'prev' quale) · brim glow
qualia.hat.state()                 // {seen, x, y, size, angle, major, minor, tipAt, tips} | null
qualia.hat.tips() / qualia.hat.tip()   // tips this session · fire one by hand
                                   // channels: hat.x hat.y hat.size hat.tilt hat.seen hat.tip
qualia.horns.enabled(true)         // metal horns 🤘 detection (hands run in their own worker)
qualia.horns.config({ sound: 'voidstar', logoMs: 3000, eyesMs: 3000, logoAt: 'hand' })
                                   // reaction: one-shot sound name ('' = silent; the
                                   // default 'voidstar' is bundled — others load first)
                                   // + void* logo / nightcall red-eyes flash lengths
                                   // (0 = skip that flash; eyes flash even with the
                                   // nightcall toggle off, and never disturb it).
                                   // logoAt 'hand' (default): the logo pops out of the
                                   // throwing hand and glides away from the arm, growing
                                   // and fading; 'mark': flash at the logo's placement
qualia.horns.config({ sensitivity: 0.5, holdMs: 500, needsBody: true })
                                   // trigger gates (also on the pose card): sensitivity
                                   // 0 strict … 1 loose (finger shape + min hand
                                   // confidence), hold before firing, and only fire
                                   // while pose tracks a person. Detection also
                                   // sleeps while paused (fire() still works).
qualia.horns.active()              // horns held right now? (pattern conditionals)
qualia.horns.count()               // fires this session; each fire also dispatches
                                   // a `qualia:horns` window event
qualia.horns.fire()                // trigger the reaction manually (soundcheck / pad key)
```

### Entanglement (audience)

```js
qualia.entangle.open()             // open a room (returns {roomId, joinUrl})
qualia.entangle.mode("vote", true) // pose | param | vote | phase | skeleton
qualia.entangle.autoVote(true)
qualia.entangle.whitelist("hue")   // toggle a crowd-drivable param
qualia.entangle.peers(); qualia.entangle.room(); qualia.entangle.close()
```

### Audio engines

```js
qualia.audio.mode("mix")           // off | mic | mix | all (reactivity source)
qualia.audio.preset("metal")       // default|ambient|acoustic|edm|metal
qualia.audio.tunables({ ema: .4 }) // {gain, ema, thresh, cooldown}
qualia.audio.kick()                // hard-kick gates (blip/flip glitches, cam walk re-aim):
                                   // {floor, ratio, dominance, cooldown} — ratio is vs the recent
                                   // loudest kick, so it follows the mix; lower ratio = more kicks
qualia.audio.kick({ cooldown: 4000 })  // merge; kick('default') resets
qualia.audio.kicks()               // {count, agoMs} — is anything counting as a hard kick?
qualia.audio.levels(); qualia.audio.clipping()

// Audio-file player — run an existing track through the qualia signal (drives
// reactivity + monitors to the speakers + lands in the recordable mix; present
// in the 'mix'/'all' audio modes). The draggable "deck" panel has a file picker
// + a scrubber; from code you can also load a (CORS-reachable) URL. Play the rig
// over the top in 'all' mode.
await qualia.player.load("https://media.voidstar.sh/set/track.mp3")
qualia.player.play(); qualia.player.pause(); qualia.player.toggle(); qualia.player.stop()
qualia.player.seek(90)             // jump to 1:30
qualia.player.loop(true)           // get()/set() — loop the track
qualia.player.level(0.8)           // get()/set() — playback level (0..~1.5)
qualia.player.position(); qualia.player.duration(); qualia.player.playing()
qualia.player.state()              // {ready, playing, loop, level, name, duration, position, rate, pitchLock, transpose, region, trainer, …}
// Lick practice (the deck's practice section):
qualia.player.region(92.5, 97)     // A/B loop region in seconds (null leaves a side open); region(null) clears
qualia.player.speed(0.65)          // get()/set() — 0.25..1.5
qualia.player.pitchLock(true)      // get()/set() — hold the pitch when slowed (time-stretch)
qualia.player.transpose(-2)        // get()/set() — semitones, −12..12
qualia.player.trainer({ on: true, step: 0.05, every: 2, target: 1 })   // ramp the speed up every N loop passes

qualia.mixer.setLevel("strudel", .7)   // 'mic'|'rig'|'strudel'|'seq'|'vox'
qualia.mixer.setMuted("seq", true); qualia.mixer.setLimiter("vox", true)

qualia.strudel.play(); qualia.strudel.stop(); qualia.strudel.playing()
qualia.strudel.cps(0.6)            // the shared clock (sequencer follows)
qualia.strudel.volume(1.2); qualia.strudel.mute(true); qualia.strudel.limiter(true)

qualia.seq.play(); qualia.seq.cps(0.5); qualia.seq.kit("metal")
qualia.seq.genre("metal"); qualia.seq.source("sig"); qualia.seq.random()
qualia.seq.clear()                 // wipe the pattern (one undoable edit)
qualia.seq.undo(); qualia.seq.redo()   // tap-write / clear history
qualia.seq.pattern()               // current pattern model (snapshot)

qualia.looper.play(); qualia.looper.record(); qualia.looper.grab()
qualia.looper.freeze(); qualia.looper.freezePop(); qualia.looper.freezeClear()
qualia.looper.rigLevel(.8); qualia.looper.rigMute(false)
qualia.looper.tracks()             // every track with a take or a name:
                                   // [{ index, name, cycles, playing, phase (0..1
                                   // through the loop), muted, … }]
qualia.looper.capture('pad', 8)    // record a fixed-length take NOW (count-in → 8 cycles
                                   // → loop), replacing one of that name; {snap, lead}.
                                   // The imperative twin of track() — see above
qualia.looper.name(2, 'riff')      // name a grabbed / panel take (row 2) so code
                                   // can reach it: tape('riff'), s("loop_riff");
                                   // name(2, null) removes the name
qualia.looper.clear('pad')         // delete a track by name (or rig-panel row number)
qualia.looper.prune()              // delete every named track the code no longer
                                   // declares → the names removed

qualia.rig.play(); qualia.rig.stop(); qualia.rig.playing()
                                   // signal transport (header ▶) — play opens
                                   // the input capture + sends the live signal
                                   // to the mix; stop releases the device
qualia.rig.autoplay(false)         // don't auto-start the signal when an evaluate
                                   // calls track()/tape()/rigscope()/._rigscope()
                                   // (default true — it only ever starts it)
qualia.rig.stopAll()               // the header ■ — whole-rig stop: signal +
                                   // all loops + the freeze stack (+ closes a
                                   // running take)
qualia.rig.toggle("delay")         // flip a pedalboard stage
qualia.rig.stage("delay")          // is it engaged? stage("delay", true) sets it
                                   // (idempotent — what the tether echo prints)
qualia.rig.toggle("boost")         // the solo switch (lift + delay nudge)
qualia.rig.toggle("boostSat")      // boost pedals, each independent of solo:
                                   // boostMid · boostBloom · boostEp · boostSat
qualia.rig.toggle("octave")        // polyphonic octave; knobs direct · sub1 ·
qualia.rig.param("octave", "sub2", .5)  // sub2 · up · range · tone (0–1)
qualia.rig.param("reverb", "mix", .5)
qualia.rig.tone("glassy steel")    // apply a saved tone preset (amp+eq+cab)
qualia.rig.saveTone("glassy steel"); qualia.rig.tones()

qualia.vox.start(); qualia.vox.mute(true); qualia.vox.output(1.2)
qualia.vox.harmony(true)           // harmonizer on/off
```

### Modem simulator (dial-up tone generator)

A performance sound-generator that emulates an analog voiceband modem —
the dial tone, the DTMF dialing, the answering modem's 2100 Hz answer tone,
the V.8 handshake warble, the V.34 line-probe chord, and the V.32 (9600 bps)
data carrier. It can also transmit **real bytes as audible 300-baud FSK** —
the bleeps you hear literally *are* the string, framed as async serial and
genuinely decodable — and simulate the far-end modem panned opposite the near
end. Module: [`modem.js`](../src/lib/qualia/modem.js); it owns a private
`AudioContext` like the vocoder, hangs a limiter before its destination, and is
adopted as the `'modem'` audio source whenever it's sounding, so the chirps
**drive the visuals and land in recordings** for free.

```js
qualia.modem.connect({ number: "18005551234", farEnd: true })
                                   // the full cinematic handshake into the carrier.
                                   // opts: {number, farEnd, probe, busy, rings, dwell}
qualia.modem.command("ATDT5551234")// what an AT command sounds like: dial tone +
                                   // DTMF (non-dial commands → a short FSK chirp)
qualia.modem.data("<voidstar qualia>")           // HONEST 300-baud FSK — the bleeps are the bytes
qualia.modem.data("payload", { mode: "carrier" })// aesthetic V.32 hiss instead
qualia.modem.hangup()              // drop the carrier back to dial tone
qualia.modem.dtmf("1234,5678")     // DTMF a digit string (',' = Hayes pause)
qualia.modem.whistle("answer")     // play it as an instrument: a Hz number, a
                                   // [chord], a DTMF digit/'#', 'mark'/'space'
                                   // (V.21 FSK), or 'answer' (2100 Hz)
qualia.modem.tone([697, 1209], .3) // raw multi-tone primitive
qualia.modem.state()               // 'idle'|'dialing'|'handshake'|'connected'
qualia.modem.stop()                // silence everything now
```

Calls are **one-shots fired at eval time** (top-level statements, like
`qualia.zen(true)` — see the run-once note below), and each queues after the
last so sequences don't overlap chaotically. State changes fire a
`qualia:modem` window event (`{detail:{state}}`), the horns pattern — a quale
can flash on `"connected"`. There's also a **sounding Strudel lane** for
rhythmic data bursts:

```js
stack(
  s("bd*4"),
  modem("<voidstar qualia>").slow(2),               // one word transmitted per 2 cycles
  qcall(() => qualia.modem.connect(), "<~ ~ ~ 1>").slow(8), // a handshake now and then
)
```

`modem()` transmits each hap's value as FSK; the modem synthesises in its own
context, so the lane is silent-in-superdough and stacks like the `q*` lanes.
The dial/handshake one-shots stay imperative (drive them with `qcall`).

**The `modem()` argument is mini-notated** (double-quoted strings are, in the
editor) — so it only carries plain word tokens: spaces split into separate
haps and `/`, `//`, `<`, `>` are mini operators that will throw a parse error.
For an **arbitrary payload** (punctuation, slashes, whole sentences) send it
through `qcall` with a **single-quoted** JS string, which stays literal:
`qcall(() => qualia.modem.data('carrier lost // reconnecting'), "1").slow(4)`.

**Tone reference** (all real standards): DTMF rows 697/770/852/941 Hz ×
columns 1209/1336/1477/1633 Hz · US dial tone 350+440 · ringback 440+480 ·
busy 480+620 · answer tone (ANSam) 2100 Hz (15 Hz AM, phase-reversed) · V.21
FSK originate 980/1180, answer 1650/1850 · Bell 103 originate 1270/1070 · V.32
carrier 1800 Hz at 2400 baud. A future step could bridge real US Robotics
hardware over the Web Serial API (Chromium-only, client-side) — kept separate
from this audio simulator.

### Snapshots & perf

```js
qualia.qualem.save("drop section")       // whole-scene snapshot → saved list
await qualia.qualem.recall("drop section")
qualia.qualem.list()

qualia.perf.fps(30)                // viz frame cap (0 = uncapped; 1–5 = strobe)
qualia.perf.dpr(1.0)               // GPU lever
qualia.perf.reactFps(48); qualia.perf.reactSmooth(0.5)
```

The pre-existing flat knobs (`setParam`, `getField`, `setReactFps`,
`setDprCap`, `setStrudelLatency`, `setStrudelEditorPerf`, the editor font/line
toggles, `mixer.*`) all still exist unchanged.

---

## Discoverability

- **funcs tab**: the Strudel panel's funcs search includes every entry above
  under the `qualia*` categories — search "qualia", "glitch", "cam", etc.
- **stage console**: `qlog(value)` / `qualia.log(value)` prints on the stage,
  so you can read back `qualia.shades()`, `qualia.quales()` and friends
  without devtools (see *Printing to the stage* above).
- **console**: `qualia.help()` prints the whole reference; `qualia.help("seq")`
  filters.
- **api echo (training mode)**: `qualia.echo(true)` (or the diagnostics-card
  toggle) prints each UI action's `qualia.*` equivalent in a console strip at
  the bottom of the stage — move a slider and read off its param id, switch a
  quale and see `qualia.quale('no_mans_land')`. Click a line to copy it.
  Every camera and pose control echoes too: camera on/off, camera picker,
  size / rotate / mirror / split / flip, zoom, low light, hardware rows, and
  each pose-card slider (`qualia.pose.thresholds({ detect: 0.3 })`, …).
  So do the horns 🤘 toggle (`qualia.horns.enabled(true)`), the logo button
  and logo card (`qualia.logo`, `qualia.logoConfig({ … })`), fullscreen,
  spark shape, the walk / crawler / mosh / edge / ascii / stitch / voxel card
  controls (one-key config patches like `qualia.mosh({ smear: 0.4 })`),
  auto-phase / auto-cycle / transition / quantize pickers, and the deck's
  loop / speed / pitch-lock / transpose / level.
- **tether echo**: `qualia.tetherEcho(true)` (or the diagnostics-card
  **tether echo** row) prints each command sent from the tether phone remote
  as an amber `⌁ tether transmission: earth drive on` headline with its code
  under it (`qualia.rig.stage('earth', true)`) — so the audience sees what the
  phone just did, and the line pastes straight into Strudel or the console.
  Independent of training mode; each transmission fades out on its own
  ~25 s after it arrives (or last changed, for a slider drag) —
  `qualia.tetherEchoFade(sec)` / diag card **tether echo fade** sets the
  time, `0` = never (lines stay until newer ones push them off). Commands with no code equivalent (tuner, camera
  step, rec-delay, drum taps, set-clock reset) show the headline only.
  `qualia.tetherEchoZen(true)` (diag card **tether echo in zen**) keeps
  transmissions on screen through zen mode; training lines still hide.
- **hover ids**: every param label and fx-dropdown option shows its
  programmatic id (and the call that drives it) in its hover tooltip;
  `qualia.quales()`, `qualia.params()`, `qualia.preset()` and
  `qualia.phaseParams()` list the same ids from code.
- **autocomplete**: Strudel's built-in editor intellisense is generated from
  its bundled doc.json and is not extensible from outside the CDN bundle, so
  the `q*` functions don't appear in the popup completions. The funcs tab and
  `help()` are the canonical reference instead.

## Design notes / caveats

- **UI stays in sync.** Every setter goes through the same code path as the
  corresponding UI control (select handlers, preset buttons, sliders), so the
  chrome repaints and the change persists to localStorage exactly as if
  clicked.
- **Trusted-performer surface.** Like `setParam` before it, values are clamped
  by the receiving engines but not range-checked here (a pattern may drive a knob
  past its slider); nothing is reachable remotely. `setParam` does refuse what no
  quale can draw — a non-finite number for a range param, or an option a select
  doesn't have — and returns `false`.
- **Run-once calls are top-level statements, not stack entries.** The buffer
  is JavaScript: statements before the final pattern expression run once per
  eval, so the canonical "run once" is simply

  ```js
  qualia.zen(true)          // runs once, at eval time
  setcps(0.5)
  stack(s("bd*4"), ...)
  ```

  Re-evaluating re-runs them, which is harmless for idempotent setters like
  `zen(true)`. Dropping the same call *inside* `stack(...)` doesn't loop it —
  it still fires exactly once, at eval time — but its *return value* lands in
  the stack as a junk lane: a `null` return kills the whole pattern's query
  loop, and `.slow()` on it throws. So keep imperative calls out of
  `stack(...)`; to re-assert one rhythmically, wrap it in a lane:
  `qcall(() => qualia.nextQuale(), "1").slow(16)`.
- **What belongs in `stack(...)`:** the registered lane functions
  (`quale`/`qset`/`qpreset`/`qphase`/`qglitch`/`qtext`/`qloop`/`qcall`/`qtrig`), `track()` / `tape()`, and
  any scalar knob handed a pattern (the patterned-knobs section above) —
  those return real silent lanes.
- **Controls chained on the enclosing stack are fine.** `stack(...).room(.5)`
  unions every hap value into a control object, tucking a lane's plain value
  under the `value` key — lanes unwrap that before applying, so
  `quale("<chaos wake>")` still sees `chaos`, not `[object Object]`.
- **Silent lanes are dominant `onTrigger` patterns.** Stopping the pattern
  stops the lane; there is no state to clean up. `qtrig` is the only
  non-dominant (audio-keeping) binding.
- **Timing**: lane callbacks are deferred by the scheduler's lookahead
  (`targetTime − currentTime`) so effects land on the audible beat. Quale
  switches additionally respect `qualia.quantize("cycle")`.
- **`qualia.audio.mode()` is async on set** (may open the mic); it returns the
  previous mode synchronously — read it back a moment later if you need
  confirmation.
