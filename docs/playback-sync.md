# Playback sync & the tether remote

Two stage features sharing one relay room: **playback sync** (lock cycles + CPS across
devices — no audio crosses the wire) and **tether** (the performer's phone as a wireless
remote control). Read [`architecture.md`](architecture.md) §5 and
[`livecoding.md`](livecoding.md) ("Cycle clock / sync") first — both features hang off the
same Strudel cycle clock the sequencer and looper already phase-lock to.

All paths under `src/lib/qualia/` unless noted.

---

## What these are for

- **Two performers, two rigs, one groove** — each runs qualia with local audio to the
  board; the sync room keeps their Strudel/sequencer/looper grids cycle-locked.
- **Phone sequencer + laptop rig** — the phone runs its own qualia instance as a
  *follower* (audio to the board), the laptop *leads* and renders video. Since the
  sequencer and looper phase-lock to the local Strudel grid, syncing Strudel syncs
  everything.
- **Tether** — no second rig at all: the phone joins as a *controller* and drives the
  leader's rig remotely (the DOIO action surface + live drum pads).

| File | Responsibility |
|---|---|
| `sync-protocol.js` | Wire contract: topics, room/token/key helpers, action + slider allowlists, the clock math (`projectLeaderPos`, `csyncSample`, `estimateOffset`). **The security gate.** |
| `sync.js` | `createSync(deps)` — headless engine. Leader: beacon + csync pong + controller ingress. Follower: offset estimation + the lock loop. |
| `sync-ui.js` | `initSyncUI(deps)` — self-mounting launcher (`⌁ sync`, in the **stage** card on `/qualia`) + modal (role, room, QRs, status, trim, A/V controls). |
| `sync-av.js` | `createSyncAV(deps)` — the WebRTC A/V feed layer: follower publishes fx canvas + recordable mix; leader composites feeds (pip/split/full/blend) and adopts remote audio as source `'remote'`. |
| `tether-client.js` + `src/pages/lab/tether.astro` | The phone remote page. Loads no viz engine. (`/lab/spooky`, the old name, is a hash-preserving redirect stub.) |
| `workers/entangle-signal/` | Same relay as entanglement; the sync topics are in its allowlist. **Redeploy the Worker when topics change.** |

The transport is the existing Cloudflare DO star relay (`entangle-transport-cf.js`) in a
**separate room namespace** (`SYNC_APP_ID = 'voidstar-sync-v1'`), so a performance's sync
room never mixes with its audience room. Roles map onto the relay's existing routing with
zero server-side routing changes: leader = `host` (TOFU leader key), followers and
controllers = `participant`s.

---

## How the clock sync works

The local clock's ground truth (see `strudel-hydra.js`) is `(cps, anchorCycle, anchorSec)`
against the device's own `AudioContext.currentTime` — which is **not portable across
devices**. So:

1. **Beacon** — the leader broadcasts `{cps, pos, tw, playing}` every 1.5 s (and
   immediately on any cps/transport change, hooked into the existing `setcps` wraps in
   `page-init.js`): `pos` is the absolute *audible* cycle float corrected for the
   device's **output latency** (what actually leaves the speakers), `tw` is
   `performance.now()` at sample time.
2. **Offset estimation** — followers ping (`csync`) NTP-style: keep the lowest-RTT half
   of a rolling sample window, take the median offset. Symmetric network latency cancels;
   accuracy lands in the low single-digit ms even through the Cloudflare edge.
3. **Lock loop** (400 ms cadence, follower):
   - project the leader's position into local time (`projectLeaderPos`),
   - compare against the local audible position (also speaker-corrected),
   - **> 120 ms error** → hard jump: `strudel.setCyclePos()` (scheduler `setCycle` when
     the build has it, else a direct anchor rewrite of the h3 cyclist fields) + exact cps,
   - **4–120 ms** → soft PLL: chase with a bounded cps skew (±4 %) — inaudible,
   - **< 4 ms** → locked; settle on the leader's exact cps and hold.
   - Absolute cycle **numbers** match, not just phase — `<a b c d>`-style multi-cycle
     patterns land on the same cycle on every device.
4. The **sequencer and looper need no changes**: they already consume the local Strudel
   grid, so they inherit the lock.

A per-device **trim slider** (±200 ms, persisted) covers what physics won't cancel:
interface buffers the browser can't see, and speaker placement. Trust ears over numbers.

**Leader owns the tempo.** Follower-side tempo edits get overwritten by the next lock
tick — by design (predictable on stage). The follower can also mirror the leader's
play/stop (`follow transport`, default on); it still needs its own pattern in the editor
to make sound.

Join paths: the sync modal pins a room; a second rig opens the **follower link**
(`/qualia?syncroom=<room>` — auto-joins on load), the phone scans the **tether QR**.

---

## Tether (remote control)

The phone-to-rig link (formerly "spooky"). `/lab/tether#r=<room>&k=<token>` — the
fragment carries the **control token**, minted per room on the leader, checked on every
message. The QR is for the performer's own phone: **don't project it** (the follower link
is the shareable, listen-only one). Rotate the token by minting a fresh room.

Remote actions dispatch through the **same `padActions` map** as the DOIO keystrokes
and MIDI notes (`page-init.js`) — three input paths, one behavior, no drift. Ingress is
allowlisted (`CTL_ACTIONS`, `CTL_SLIDERS` + clamps in `sync-protocol.js`), rate-limited
per peer, and never eval'd — same posture as entangle ingress.

The **quale** tab also has a jump-to picker listing every quale as `Display Name · code_id`.
The list rides only the targeted `cstate` a controller gets on hello (`quales`, from
`getCtlQuales`); a pick is sent as `{k, q:<id>}` and the host only acts on an id its registry
knows (`setQuale` in the sync deps — same quantized scene change as prev/next).

Tabs: **rig** (freeze stack + **grab**, the **octave** pad + drives, the **★ solo** macro pad (lift + delay) with the four
boost pedal pads under it — mid · bloom · ep · sat, each its own on/off, independent of solo — strip toggles, the **signal ▶/■** state
pad beside pause — the rig's signal transport is session-local, so after a rig reload
the phone is where you notice it's stopped and start it; spring/delay/reverb on/off pads
(signal order — spring is the pre-amp tank); rig/spring/delay/reverb + earth/metal
gain sliders — absolute, like MIDI CC; press-and-hold a slider's ↺ chip ~0.4 s to snap it back to
default — the chip sits in the label row, off the track, so a reset can't graze the
fader, and the fill sweep confirms the hold; grab lives here as well as on **loop**
because freeze and grab are the same "keep what just happened" reflex and this is the
tab already open when a phrase turns out to be worth keeping), **loop** (looper
transport + grab, **one rec button with three states** — idle `⏺ rec` / counting in
`◌ arming` / rolling `⏹ rec`, so there's nothing to pick mid-phrase; the free-run
**record-start modes** ⏱ delay and ⇢ transient, which grey out with a note while the
looper is synced to Strudel; vox mute), **seq** (strudel/seq transport, tempo slider, **live drum pads** — tap to sound a
voice; arm *write* to also quantize the hit into the pattern at the nearest cell, via
`sequencer.tapHit`; **undo / redo / clear** pads edit the pattern via
`sequencer.tapUndo`/`tapRedo`/`clearPattern` — history entries are stamped with the
pattern id, so loading another pattern retires them safely, and a clear is itself one
undoable entry), **quale** (quale/phase steps, **auto toggles** — auto-cycle, auto-phase,
cam walk — camera, pause, blackout).

**Set clock strip.** Above the tabs, under the status row, the **τ running time**
is always on screen (mm:ss, h:mm:ss past an hour, with `/ Nm` when a horizon is set
and the same redshift tint as the rig's τ HUD). The rig's τ is wall-clock and keeps
counting through pause, so the phone runs it forward locally between the 1 Hz
snapshots and re-anchors on each one. **↺ restart** is a ~0.4 s press-and-hold (the
slider-chip fill sweep), never a tap, and sends `chronReset`; it goes inert with the
rest of the pad under the ⏻ hold.

Feedback: the leader broadcasts a 1 Hz `cstate` snapshot (transport lit-states —
including the rig signal ▶/■ — the record-arm state — `recArming` + `recArm {delaySec, countIn, transient, free}` — freeze
depth, strip toggles — octave/earth/metal/spring/delay/reverb/tuner, solo + its four voices — pause, vox mute, blackout,
active quale, pad voices, cps, tap-history depths, auto/walk toggle states, and the
chron clock `tau`/`horizonMin` behind the τ readout) so the phone reflects reality;
every on/off pad on the remote is stateful (lit from the snapshot, flipped
optimistically on tap). A remote action also triggers a coalesced ~120 ms `cstate`
echo from the leader, so lit pads track taps at tap speed, not at the 1 Hz cadence.
**On-stage echo (optional).** With **tether echo** on (diagnostics card, or
`qualia.tetherEcho(true)`), every remote command also prints on the stage's
api-echo strip as `⌁ tether transmission: <what happened>` plus the
equivalent `qualia.*` call, copy-pasteable into Strudel or the console
(`tether-echo.js` wraps the sync deps in `page-init.js`; the headline reads
the post-command `cstate` snapshot, so it shows the real state). Off by default;
**tether echo in zen** (`qualia.tetherEchoZen(true)`) keeps them visible in zen mode;
**tether echo fade** (`qualia.tetherEchoFade(25)`, default 25 s, `0` = never) sets how
long each transmission stays up before it fades out.
The link-status pill is a fixed one-liner ("livecoding station transceiver link
active" / "(unlinked)" / "(link lost)" …); longer guidance renders under it.

**Link health.** The phone does not trust an open socket. It tracks when it last
heard the leader (`cstate` at 1 Hz, `clock` beacons every 1.5 s) and whether a tap's
echo came back. Nothing heard for 5 s, or the socket down: the pads dim
(`#tether-root.linkdown`), the pill reads "(link lost — reconnecting)", taps answer
with a double buzz instead of being sent, and the socket is rebuilt (`transport.kick()`,
at most every 8 s, only while the page is visible). A tap whose echo is 1.5 s late
re-sends the `chello`. Coming back to the foreground or back online does the same at
once. Control messages are **volatile**: sent now or dropped, never queued — a tap made
while the link was down must not fire in a burst when it returns. Sliders send on the
first move and then every 40 ms (leading + trailing), so a drag is heard as a sweep.

The relay re-announces a peer every time its socket is accepted, including a
same-id reconnect that never produced a `leave`. The transport passes every one of
those on (`onPeer`), which is what makes the phone re-send its hello after the rig's
laptop roams wifi or wakes from sleep — the leader forgets its controllers when its
socket is replaced. A follower rig also drops its clock estimate on that signal, so a
reloaded leader is followed at once. `scripts/check-relay-transport.mjs` pins this.

The status row also carries the **⏻ hold chip** — the pocket lock. Tap it to
*deactivate* the whole pad: the three send helpers (`act`/`slide`/`tap`) go
inert (no relay traffic at all) and the body + tabs dim behind
`pointer-events: none`. Re-arming takes a deliberate ~0.4 s press-and-hold
(the same fill-sweep idiom as the slider ↺ chips) — locking is instant,
unlocking can't happen by pocket graze. The lock is not persisted; a fresh
launch always starts live. The page also holds a **screen wake lock**
(re-requested on every return to visible), so the phone doesn't dim or sleep
mid-set while it's the active remote.

**Install it.** Tether is its own PWA (`public/manifest-tether.webmanifest`, `display:
standalone`, cyan ⌁ icon — standalone rather than fullscreen on purpose, so the phone's
status bar stays visible and the performer keeps the time and battery in view; only
the performer sees this screen) — scan the QR once, then "Add to Home screen"; in Chrome an
**⤓ install app** chip appears top-left (from `beforeinstallprompt`) for a one-tap
install, and the tether shell is in the service worker's precache so an installed
launch survives flaky venue wifi. The room +
control token persist in `localStorage` (`voidstar.tether.creds`, with a read-fallback
to the pre-rename `voidstar.spooky.creds`) on every scan, so the installed app launches
straight into the last-paired room with no URL fragment; a fresh QR re-pairs. In a
browser tab there's a ⛶ fullscreen toggle instead (hidden when the page runs as the
installed app). Note the qualia PWA's scope is `/qualia`, so tether can never open
*inside* that install — its own app is the intended path. Old installs and QRs pointing
at `/lab/spooky` land on a client-side redirect that carries the URL fragment across.

**Version check (rig ⇄ tether).** A phone can end up on an old copy of `/lab/tether` (the
service worker's cached shell after a slow launch, an old browser tab, or a Cloudflare
preview URL frozen at some old commit). It still connects and drives the rig, just with
the pads added since missing (the boosts, octave and set clock went missing this way). So both bundles carry a build stamp
(`src/lib/qualia/build-stamp.js`: short git commit + commit time, injected as
`__VOIDSTAR_BUNDLE__` by Vite `define` in `astro.config.mjs`). The tether sends it as `b`
in `chello`, the leader answers `cwelc` with its own `build` + `origin`, and
`compareBuilds()` (sync-protocol.js) decides:
- **tether older** → reload past the caches (its `/lab/tether` entries are dropped from the
  `voidstar-v*` shell caches first), onto the rig's origin when that differs. At most one
  automatic reload a minute; after that an **↻ update ready** chip and a note in the pad.
- **tether newer** → a note to reload qualia on the rig.
- A `chello` with **no** stamp comes from a tether that predates the check. The leader refuses it
  (`cwelc {ok:false, why:'stale'}`), so that old page shows its "grab a fresh tether QR" screen,
  and the ⌁ sync panel counts it as an out-of-date tether.

The footer shows the tether's build. The service worker also posts `voidstar-shell-stale`
when a cached navigation turns out to differ from the network copy (sw.js v19); tether
handles it the same way.

---

## A/V feed (one rig renders the combined show)

The stretch layer (`sync-av.js`): a **follower** can publish its fx canvas
(`canvas.captureStream(30)`, track swapped via `core.onCanvas` on quale switches) and/or
its **recordable audio mix** (`audio.getRecordableStream()` — the same everything-bus the
screen recorder uses) to the leader over a direct **WebRTC** peer connection. Only
SDP/ICE signaling rides the relay (`rtc` topic, targeted); the media goes rig-to-rig —
on one LAN that's a host-candidate direct path (STUN fallback, deliberately no TURN).

Leader-side compositing is **CSS-only** (cam-walk philosophy — zero pixel cost): a
`#qsync-feeds` layer above the fx canvas with modes **off / pip / split / full / blend**
(`blend` = `mix-blend-mode: screen`, the same composite the Hydra layer uses). Remote
audio runs through a WebAudio bus with a volume fader and its analyser is **adopted into
`audio.js` as `'remote'`** — so a follower's audio drives the leader's visuals and lands
in the leader's recordings exactly like every local source.

Use it for **single-point recording / streaming / projection**, not for musical
monitoring: Opus + jitter buffer lands ~40–100 ms late (constant, but late). The cycle
lock above is what keeps performers tight; the wire is for capture.

## Caveats & sharp edges

- **Worker deploy**: the new topics (`clock`, `csync`, `fhello`, `chello`, `cwelc`,
  `ctl`, `cstate`, `sbye`, `rtc`) must be in the deployed Worker's `KNOWN_TOPICS` —
  redeploy `workers/entangle-signal` or every sync message is silently dropped.
- The A/V feed carries the follower's **fx canvas only** (no Hydra layer, no DOM
  overlays), and the leader's viewport recorder doesn't composite the feed `<video>`
  elements — remote *audio* records, feed *video* is view-only. Compositing feeds into
  the recorder canvas is the natural next step.
- No TURN server: if the two rigs can't reach each other directly (cellular hotspots,
  AP client isolation), the feed won't connect — the clock sync still works (it's
  relay-carried). Venue wifi with client isolation is the classic trap.
- The follower's soft-PLL routes through the (possibly wrapped) `scheduler.setCps`, so a
  follower with sequencer-sync armed re-schedules its Tone loop on each micro-correction.
  Harmless in testing but worth knowing; a raw-setCps path is a candidate refinement.
- `setCyclePos` touches cyclist internals (same fields `probeStrudelState` reads). It's
  version-pinned like everything else in `strudel-hydra.js` — re-test after a
  `STRUDEL_VERSION` bump; if the jump path breaks, the engine falls back to slew-only
  (slower initial lock, still correct).
- Remote sliders are **send-only absolute** (the host doesn't yet expose strip-param
  getters) — touching one jumps the host value, exactly like an absolute MIDI CC knob.
- Latency on drum-pad taps is real (relay round trip ~30–100 ms). Tap-to-sound feels
  near-instant; tap-to-*write* quantizes to the nearest cell, which absorbs it for
  ordinary grids. For tight sub-100 ms grids, place hits on the rig instead.
- Clock-offset estimation assumes symmetric network delay; a pathological venue network
  (asymmetric uplink) shows up as a constant skew — that's what the trim slider is for.
