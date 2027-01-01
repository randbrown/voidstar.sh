# Entanglement (audience participation) & pose

Two related systems: **pose tracking** (the performer's body, and each audience phone's body, drive
visuals) and **entanglement** (audience phones become part of the show). Read
[`architecture.md`](architecture.md) §1–§4 for context.

All paths under `src/lib/qualia/` and `workers/`.

---

## Pose tracking

Body drives visuals. The performer's camera (and each phone) feeds MediaPipe `PoseLandmarker`;
landmarks become named joints, then `pose.*` / `crowd.*` modulation channels.

| File | Responsibility |
|---|---|
| `pose.js` | `createPose()` — owns the video element, the `getUserMedia` attempt-ladder, the detect loop, adaptive smoothing, linger, output scale, joint reshaping (`shapePerson`), model quality (lite/full/heavy), hardware camera controls (`getCamCaps`/`setCamConstraint`), and the low-light boost config. |
| `pose-sanity.js` | Pure helpers that screen out impossible bodies, fold duplicates and match fresh bodies to last frame's people (see *Keeping the skeleton on the performer*). |
| `pose-smooth.js` | The smoothing curve: amount `k` (0…2, default 1) → the adaptive low-pass's floor / cap / slope. 0…1 is the original curve (saved settings keep their feel; 1 was the old slider maximum and is now the default); 1…2 keeps going — at 15 detections/s a big move is 90 % done in 0.6 s at 1, ~1 s at 1.5, ~1.9 s at 2. Per detection, so a higher detect rate shortens those. Checked in `check-qualia-pose-sanity.mjs`. |
| `pose-worker.js` | Classic worker running `detectForVideo()` off-thread (and `detect()` on an IMAGE-mode landmarker during the rescue search). Preps the transferred bitmap before inference (**low-light boost**, optional **selfie letterbox pad**, one draw) and maps landmarks back to original-frame coords. Also hosts the **opt-in face anchor** (BlazeFace; entangle phones, below). |
| `hand-worker.js` | Classic worker running the **hand landmarker** for every hands consumer (horns, `wantsHands` quales, fingers overlay): a whole-frame tracker plus **pose-guided wrist crops** for far/dark hands, on the RAW frame (no low-light boost). See *Hands in the dark* below. |
| `horns.js` | Metal horns 🤘 — pure geometric classifier over MediaPipe hand landmarks + hold/re-arm debounce (node-testable: `scripts/check-qualia-horns.mjs`). |
| `pose-features.js` | Shared normalization math + wire pack/unpack (8 floats) + skeleton pack/unpack/orient. Used by **both** the host engine and the participant client, so a participant's "wrist spread" means exactly what the performer's does. |
| `vision-loader.js` | Memoizes a single shared `FilesetResolver` (prevents a known mobile hang when two Tasks-Vision consumers each initialize). |
| `video.js` | The performer's local camera rotation + mirror; `lmToCanvas` maps a normalized landmark to on-screen canvas pixels matching the mirrored/rotated `<video>` preview. |

**Off-main-thread design (important):** `detectForVideo()` is synchronous and blocks its thread for
the whole forward pass (~20–40 ms), which would jank the editor and starve the Strudel cyclist. So
the main thread only does `createImageBitmap(source)` and transfers it to the worker; the worker
runs inference; smoothing/linger/reshaping stay on the (cheap) main thread. One frame in flight at a
time (`workerBusy`) with a 2 s watchdog, graceful fallback to synchronous main-thread inference if
the worker fails, **CPU delegate first** (the GPU is busy with shaders + Hydra), detection throttled
to ~15 fps (raw landmark noise updates faster than smoothing settles).

**Pose scale (pose card → *scale*, `qualia.pose.scale()`).** A uniform scale applied to every
landmark about the **frame centre**, on the way out of the pipeline — the fix for a camera that sits
close enough that the body runs off the edges (head, hands and feet land outside 0..1, so the
skeleton/aura/sparks draw off-screen) when moving the lens isn't an option mid-set. The frame centre
is the anchor rather than the body's own centroid so the gesture stays predictable: <1 always pulls
the figure toward the middle of the screen, >1 always pushes it out, and a half-cropped body (hips
estimated below the bottom edge) can't drag the head off the top. It's applied in `rebuildPeople`
into reused buffers — never in place on `smoothed`, which is the running smoothing state and would
compound the factor every tick. Since it lands before `shapePerson`, everything downstream sees one
consistent pose: fx, the `raw` array the overlays draw, the `pose.*` modulation channels, and the
skeleton shipped to the audience mesh.

**Pose position (pose card → *shift ↔* / *shift ↕*, `qualia.pose.offsetX()` / `offsetY()`).** A
translation applied right after the scale, in the same `scaleLandmarks` pass — for parking the
skeleton off-centre (beside a projected visual, say) without moving the camera. The values are in
**screen** terms (fraction of the frame; x>0 = right, y>0 = up) and are converted to a landmark-space
shift on every rebuild by undoing `lmToCanvas`'s mirror + rotation, so toggling the mirror never
reverses "left". The converted shift is published as `frame.poseOffsetX/Y` alongside `poseScale` so
RAW-hands consumers (fingers overlay, null_portal) stay welded to the wrists. Persisted with settings
and saved in qualems (missing → 0); pose reset re-centres it.

**Low light (dark stages).** Five layers, cheapest first — all live in the pose/camera cards and
`qualia.pose.*` / `qualia.cam.*`:

- **Hardware exposure** (camera card, rows built per-track from `getCapabilities()`;
  `qualia.cam.caps()` / `.adjust({...})`). Exposure mode/compensation/shutter/iso/brightness/
  contrast/color temperature/torch, whatever the track reports (iOS Safari: none — the rows simply
  don't render). Dragging shutter or iso auto-switches exposure to `manual`; exp-comp switches back
  to `continuous`. Persisted (except torch) and re-applied on the next camera open. Fixing light at
  the sensor beats everything below.
- **Low-light boost** (camera card → *low light* off / manual / auto, one mode at a time; pose card
  → *night boost* = auto on/off; `qualia.pose.lowLight`). Brightens the frames **the detector sees** — the preview and
  camera quale read the raw `<video>` and stay untouched. Runs in the pose worker on the
  already-transferred bitmap; hands get their own RAW frame (see *Hands in the dark*). Manual
  *amount* is a linear canvas-filter brightness+contrast (screen-blend fallback where `ctx.filter`
  doesn't exist). **Auto is a tone map** ("night boost"): a 64×36 probe ~1×/s measures per-channel
  means and a luma histogram, and a per-channel LUT (a) partially neutralises a coloured wash
  (grey-world, strength 0.35, gains clamped 0.75–1.6 — a purple stage leaves green nearly empty),
  (b) stretches levels (black ≈ 1st percentile, white ≈ 99.5th but floored at 112 so a black room
  isn't stretched into noise), and (c) gamma-lifts until the median sits near 0.32 (γ ≥ 0.45).
  Every parameter EMA-settles so lighting changes don't pump the skeleton. The LUT pass is a
  `getImageData` loop on a ≤960 px copy, in the worker. The engine keeps `{amount, auto}` and auto
  wins over the amount, so the UI treats them as alternatives: *manual* shows a boost slider
  (1.1×–2.5×, remembered while you try the other modes), *auto* shows a *room* readout instead —
  a word for the metered median luma (`qualia.pose.lowLightRoom()`: <0.1 very dark, <0.24 dark,
  <0.4 dim, else bright) plus the effective midtone gain (`qualia.pose.lowLightGain()`). That gain
  follows the room, the camera's own exposure and what's in frame, and settles over a few
  seconds, which is why it reads in words first. *rescue lift* shows while the rescue search
  (below) overrides both.
- **Detect zoom** (pose card → *detect zoom*, `qualia.pose.detectZoom`). Crowd-phone case: the band
  is small figures mid-frame and BlazePose's 224² letterboxed detector input leaves each body a few
  dozen pixels tall. A centre crop (1 = off … 3×) hands the model the stage at more pixels; the
  probe meters the crop, not the dark room around it. Detector-only — the preview stays wide and
  landmarks map back through the same affine as the selfie pad. Persisted.
- **Model quality** (pose card → *model*, `qualia.pose.model`). `lite` (default) / `full` / `heavy`,
  URLs pinned like everything else. `full` is markedly more robust in low light for ~2–3× the
  inference cost — still off the main thread, so on a capable machine it's the honest fix; `heavy`
  wants a lower detect rate. Rebuilds the landmarker in place, linger holds through the swap.
  Every rebuild (model, thresholds, pose count) builds the new landmarker **before** closing the
  old one, and the worker keeps answering frames with the old one meanwhile, so tracking doesn't
  freeze for the model load; overlapping rebuilds resolve to the newest. The threshold sliders
  rebuild once the drag settles (300 ms) or is released, not on every tick.
- **Dark stage** (pose card toggle, `qualia.pose.darkStage`). One switch: model `full` (only steps
  up from `lite`), linger 1600 ms, smoothing raised to at least 1.3 (never lowered), detect 12 fps, night boost on. Previous values are stored (and persisted) so *off* returns
  exactly where you were. Thresholds are left alone — they already default to 0.05, the floor.

**Keeping the skeleton on the performer** (`pose-sanity.js`, used by `pose.js`; checked by
`scripts/check-qualia-pose-sanity.mjs`). The 0.05 confidence floors mean BlazePose also returns
garbage in a dark, close or hatted frame, and two or three near-duplicates of the performer whose
count and order change every few frames. Three layers deal with it, all automatic:

- **Screening.** Every detection must look like a body: shoulders at least 3 % of the frame apart,
  the nose off the shoulder line (≥ 0.18 spans), a torso at least half a span long, head and hips
  on opposite sides of the shoulders, and the head within 70° of the screen's up (the preview's
  rotation is taken into account; dual camera's per-camera rotation is already undone by then).
  Bodies whose shoulder centres sit within half a span of each other are one person, and so are
  bodies of comparable size whose **heads coincide** (noses within 0.3 spans) — in a close-up the
  shoulders sit at the frame edge and the model's copies agree on the face but not the shoulders.
  The more confident copy stays. Rejected frames count as empty, so linger holds the last good pose.
- **Identity.** Smoothing matches each fresh body to the person it was last frame by shoulder
  centre, so slot 0 keeps meaning the same performer, and a person missed for a frame keeps their
  slot for `lingerMs`. It used to match by array index and restart whenever the count changed,
  which made the skeleton jump between duplicates even on a clean frame. The same-person test
  applies across frames too: a fresh body that missed the shoulder gate but shares the tracked
  person's head takes that slot, and a missed slot does **not** linger when a body seen this
  frame is that same person — otherwise a model that flips between two reads of one performer
  kept two slots alive, drawn as two skeletons on one body.
- **Tracker restart and rescue search** (worker path only). VIDEO-mode tracking keeps following
  the one body it found first; under a wide-brim hat that was a ghost on the brim, forever. After
  ~0.5 s of nothing but rejects the landmarker is rebuilt (from model bytes kept in memory) so
  the next frame detects afresh. After 0.8 s with nobody believable, the worker switches to the
  **rescue search**: a fixed strong lift (white 200, γ 0.6 — overrides the manual/auto boost) on an
  IMAGE-mode landmarker, which runs the person detector on every frame and returns every
  candidate. On the hat frame, the raw frame and the ~1.2× auto boost gave only ghosts, while the
  lifted IMAGE-mode frame gave the performer. A rescue that finds nobody gives up after 4 s, rests
  1.5 s and tries again. One that finds the performer stays for 4 s, then hands back to normal
  tracking. If tracking loses them at once, rescue returns and the next stay doubles, up to a
  minute. `qualia.pose.rescuing()` says whether it is on.

The pose card also shows a live **confidence** readout (per-person mean landmark visibility, the
same number `shapePerson` computes) so exposure/boost changes at soundcheck are measurable instead
of eyeballed.

**Resets.** Sliders reset individually on double-click (the app-wide idiom — back to the markup
default; exposure compensation resets to 0 EV via `data-reset`). Each card also has a *defaults*
button: the pose card's (`qualia.pose.reset()`) returns every pose setting to factory — smoothing,
rate, thresholds, linger, scale, shift, detect zoom, horns sensitivity / hold / needs-body, model
lite, dark stage off, night boost off, max poses 3; the camera card's (`qualia.cam.reset()`)
resets the light pipeline only — boost off (manual and auto), hardware overrides cleared, exposure
handed back to `continuous`, torch off — plus the under-opacity (100 %). Left alone on purpose:
zoom, facing, rotation, mirror and camera size (framing choices with their own controls), the lens
gap (it matches a physical clip-on lens on this device), and the dual-camera layout (its framing
has its own *reset* button).

**Metal horns 🤘 (pose menu → *horns*, `qualia.horns`).** Opt-in hand-gesture detection: while on,
`hand-worker.js` runs MediaPipe's `HandLandmarker` (pinned model, CPU-first like pose) on its own
bitmap of the frame, every pose tick (up to ~15 fps) — one extra `createImageBitmap` on the main
thread, the inference on another core so the pose rate is untouched. A geometric check in
`horns.js` (index + pinky extended, middle + ring curled; thumb deliberately ignored so 🤘 and 🤟
both count; scale/mirror/rotation-invariant) is debounced by a hold → fire → re-arm state machine:
the gesture must be *held* (`holdMs`, default 500 ms) to fire, then released before it can fire again.
Anti-phantom gates (pose card → *horns sens / hold / body*, or `qualia.horns.config`): `sensitivity`
0 strict … 1 loose slides the finger-shape bars and a minimum hand confidence (the landmarker's
handedness score; the hand worker runs at a permissive 0.3 so clutter can read as a hand),
`needsBody` (default on) ignores hands unless pose is tracking a person, and detection sleeps while
the page is paused (the hold resets, so a horn held through a pause needs a fresh hold). On fire:
a transient void* logo flash (via `logoMark` directly, so it never fights the performer's own logo
toggle or persisted settings), a nightcall red-eyes flash on the tracked skeleton (`eyesMs`,
ownership-tracked at the `overlay.setOption` choke point so it works with the nightcall toggle off,
snapshots/qualems never freeze the transient, and ANY other nightcall write mid-flash — button, API,
pattern lane, qualem recall — takes the wheel back; skipped under the nightcall THEME, whose eyes
are always on by design), an optional one-shot sample through superdough
(`qualia.horns.config({sound})` — default `'voidstar'`, a shabda speech render bundled in
`public/samples/speech/` and registered when Strudel boots, so it plays offline with no `samples()`
line; any other name must be registered first; unregistered names hint once and stay silent), and a `qualia:horns` window event (+ `qualia.horns.active()` / `.count()` for patterns).
Off = the hand model is never fetched (and the hand worker is terminated). Worker-only by design:
hands never run on the main thread, even when pose itself has fallen back there.
The performer's own hands are **not** shipped to the entanglement mesh. (Audience phones run the
same hand worker for their *face + hands* input — below — and ship only palm centres.)

The horns toggle is not the model's only consumer: a quale that declares `wantsHands: true` (e.g.
`null_portal`, which steers its pane corners with real fingertips) keeps the same `HandLandmarker`
armed while it is active, and so does the **fingers** overlay toggle (pose menu →
*fingers*, `qualia.overlay('hands', …)`) — 21-point finger skeletons drawn on the pose overlay in
the body-skeleton style, riding on top of whatever quale is live. The page ORs all three consumers
at one choke point, so switching quales never disarms a horns performer and toggling horns off
never blinds an active hands quale or the fingers layer. Results land in `field.pose.hands` either
way. The fingers layer smooths the raw hand results itself (pose.js smooths only body
landmarks) and ghosts out on dropout instead of snapping.

**Hands in the dark (`hand-worker.js`).** Hands used to ride the pose worker every 2nd tick, on the
low-light-boosted frame, at MediaPipe's default 0.5 confidence. That failed in exactly the null_portal
situation — a performer at stage distance in low light — for three measurable reasons, each fixed:

- **Distance.** The palm detector sees the whole frame squeezed to 192², so a far hand is a few
  pixels. The body model finds wrists far more reliably, so for each side the whole-frame tracker
  isn't already holding, the worker crops a square around that wrist (2.4 forearm lengths, pushed
  0.4 forearms past the wrist, from the latest *raw* — unsmoothed — pose, which doesn't lag a
  moving wrist) and runs a per-side landmarker on the 256² upscale (MediaPipe Holistic's
  hand-ROI-from-pose idea). The whole-frame tracker still runs for close-up hands and whenever a
  side isn't crop-tracked.
- **The low-light boost.** A linear brightness lift amplifies sensor noise and flattens the finger
  edges the palm detector keys on — with the boost on, dark hands went to ~0%. Hands now always get
  the **raw** frame; the boost still applies to the body model.
- **Cadence + threshold.** Every tick instead of every other (a stale result on a moving hand is a
  wrong corner), in its own worker so the 1–3 inferences per tick never slow pose; confidence 0.3
  instead of 0.5 (more dark close-ups kept, no extra false hands in testing).

Measured through the real pipeline on moving test scenes (close-up hands and a full-body performer,
lit and darkened with sensor noise), scoring the 5 joints null_portal uses: **old 34% of hands
correct (21% with the boost on) → new 60–67% (63% with boost on)**. Far performer: 0% → ~55% lit,
0% → ~25% dark. Dark close-ups: 42% → 70–84%. Near-black frames still fail — no model recovers a
hand the sensor didn't capture; that's a lighting problem (see the camera card's hardware exposure,
or put a little light on the hands).

### Participant inputs (phone picks one)

A front-camera selfie at arm's length almost never shows a body, so the phone page offers three
inputs (picker above the *tap to entangle* button, remembered per phone in
`voidstar.entangle.cam`). **All three fill the same 8-float `pose` vector**, so the host, the
`crowd.*` reduction and the qualia are unchanged; the host can't tell which input a phone uses.

| Input | What runs on the phone | Feature mapping | Skeleton overlay |
|---|---|---|---|
| **face + hands** (default) | BlazeFace in the pose worker with the **body model disabled** (`pose.setBodyEnabled(false)` — the pose `.task` is never fetched) + the hand worker (whole-frame tracker; no body ⇒ no wrist crops). ~230 KB + hand model, a few ms + one hand pass per tick, vs `full` BlazePose's 40–140 ms. | `faceHandFeatures` in `pose-features.js`: head x/y from the face (as before); **wristSpread** = two hands' distance, or for one hand (the other holds the phone) twice its distance from the face; **wristMidY** = hand height → `crowd.rise`; face size → shoulderSpan, eye-line tilt → shoulderRoll, rough nod → headPitch. No hand ⇒ spread/rise stay 0 (neutral). Confidence = 0.8 × head visibility, floored at 0.5 while a hand is held. | head ring + eyes/mouth, finger skeletons, dashed reach strands head → hand (see *Figures*). |
| **tilt + shake** | No camera, no ML: `deviceorientation` + `devicemotion` (`entangle-motion.js`). iOS permission is requested inside the tap. Works in total darkness and on any phone. | gamma → headX (±40°), beta relative to the pose at start → headY (±35°), high-passed acceleration envelope → wristSpread (0..1) and −wristMidY (rise). Screen rotation is accounted for. | a balance beam tilting with the phone. Preview is a tilt puck (position = tilt, halo = shake). |
| **full body** | The previous selfie-tuned pipeline below (BlazePose `full` + face anchor). For a phone propped up a few steps away. | `poseFeatures` | upper-body skeleton |

**Phone-measured energy (9th float).** `crowd.energy` used to be estimated on the host from
per-message deltas of head x/y and wrist spread, which for a face-only phone (the phone moves *with*
the face) came out near zero, and most crowd-reactive qualia listen mainly to energy. Phones now
append a 9th float: their own movement envelope (`createEnergyMeter` in `pose-features.js`: speed of
head + palms + index tips for face + hands, head + wrists for full body, shake or fast tilting for
tilt + shake; fast attack, ~0.5 s release). The host uses it when present and falls back to the old
delta estimate for 8-float payloads. Each phone's energy also brightens its own figure on the crowd
overlay, so the overlay reacts even on a quale that ignores `crowd.*`.

**Figures** (`entangle-figure.js`, one renderer shared by the host overlay and the phone preview).
The skeleton payload may extend past the 9 joints with 6 BlazeFace keypoints and 2×21 hand
landmarks (114 numbers, ~700 bytes, same message rate). Face + hands phones draw as a **head ring
with eyes and a mouth** that tilts with the head, plus **finger skeletons**, tied to the head by
dashed reach strands; tilt + shake phones draw as a **balance beam** that tilts with the phone;
full body is unchanged. Host ingress validates every point (`unpackFigure`).

Palms are smoothed on the phone (EMA 0.55, 450 ms linger) since pose.js smooths body joints only.
Sides are assigned by image x (the front camera isn't mirrored, so the subject's left hand is on the
image's right). The host now also counts **wristMidY** changes as motion, so a waved hand feeds
`crowd.energy`. Pure math is covered by `scripts/check-qualia-entangle-inputs.mjs`.

### Participant (selfie) tuning — *full body* input

Audience phones are the opposite case from the performer's camera: front lens, held at arm's length
(face fills the frame, hips never visible), usually in a dark room. BlazePose anchors its detector on
the hips, so on those frames it returns a **confident but nonsense body** (a sideways "T" on the
chin, a tiny skeleton on the tie) — raising thresholds doesn't help, the garbage scores high.
`entangle-client.js` therefore runs its own defaults (`SELFIE` there), chosen by measurement:

- **Face anchor** (`pose.setFaceAnchor(true)`, worker-only). The worker also runs BlazeFace
  short-range — built for front-camera selfies, ~230 KB, a few ms — on the same prepped bitmap, and
  `frame.face` holds the largest face. `anchorToFace` in `pose.js` keeps a body only if it agrees
  with the face: nose near the face centre, shoulder line within ~45° of the eye line (same
  direction), shoulders on the chin side, span 1.2–5 face widths. Otherwise the person degrades to
  **head-only** (nose from the face keypoint, other joints invisible), so `headX/headY` — and the
  crowd x/y/sway/energy they drive — keep working even when the body can't be found. No face → no
  person (linger covers blinks); while the detector is still loading, unanchored bodies are held
  back rather than shown. A face-detector build failure falls back to unanchored pose.
- **Model `full`, 1 pose.** One pose = the phone's owner, no background ghosts. If `full` averages
  >140 ms per detection after 4 s, the client steps down to `lite` once.
- **Letterbox pad 0.1** (`pose.setInputPad`). A thin black border gives a face-filled frame room for
  the torso; landmarks are mapped back, so nothing downstream knows. Larger pads (0.25) *hurt* in
  the dark — the person shrinks in the 256² model input.
- **Software low-light boost OFF.** On dark selfies the linear lift cost accuracy (it amplifies
  sensor noise and clips highlights without adding information). Instead the camera asks for
  `frameRate: 24` (lets auto-exposure run longer shutters), `width: 1280`, and the widest zoom.
- Thresholds stay at the 0.05 floor; linger 1200 ms, smoothing 0.6, 15 fps.
- The phone sends **upper-body confidence** (head, shoulders, elbows, wrists — never hips), floored
  at half the face score for a head-only track, so the host's 0.15 gate counts selfie phones.
- Skeleton packing drops joints outside the camera frame (guessed-at hips, off-edge elbows).
- A live hint under the preview says why tracking is weak (searching / face-only / weak / shoulders
  out of frame).

Measured on a ground-truth set (a portrait cropped chest/close/tight × lit/dim/dark/very-dark, joints
scored against the heavy model on the uncropped lit image): old phone defaults (lite, 3 poses, no
anchor) **28/52 correct, 25 wrong joints drawn**; shipped defaults **36/52 correct, 16 wrong**, and
the head stays tracked in the very-dark frames where the old path found nothing or garbage.

> **Note:** `video.js` and `pose-features.js` implement the orientation transform twice (performer
> canvas-pixel space vs participant normalized space). `pose-features.js` is the better-factored one
> (single `orientPoint` shared between wire and preview). Don't add a third.

---

### Dual camera (duo sets) — `dual-cam.js`

Camera card → *dual cam* (`qualia.cam.dual(true)`, layout via `qualia.cam.dualLayout('side'|'stack'|'pip'|'blend')`).
Two cameras on one qualia screen, pose tracked on each:

- **Composite, not a second preview.** Both raw feeds play in hidden `<video>`s; a 1920×1080 canvas (cameras asked for 1080p too — at 720p a rotated camera filling the main panel was upscaled and soft)
  draws them (side by side / stacked / picture-in-picture / blend, *swap* trades places) and its
  `captureStream(30)` is handed to `pose.startCamera({ stream, … })`. So `#video`, the camera /
  detector quales, the object detector, split screen and recording all see one frame with both
  performers — no consumer changed. Per-camera **rotate** (cam 1 / cam 2, 90° steps, drawn and
  landmark-mapped inside the panel) and the **PiP corner** (as seen on screen, mirror-aware) live
  in the camera card (`qualia.cam.dualRotate(2, 90)`, `qualia.cam.dualPip('tl')`). Mirror/rotation apply to the composite (stored under the
  pseudo-device `dual`).
- **Finer control of the view.** All in the camera card, saved, and on the code API:
  - *Framing* — each camera can be zoomed and slid inside its own panel, for a performer who is not
    in the middle of their camera's picture (`qualia.cam.dualFrame(2, { x: 0.4, zoom: 1.5 })`).
    `x` / `y` in [-1, 1] slide the picture right / down by a share of the travel: in side / stacked
    / pip that is exactly what the cover-fit crops off, so at zoom ≥ 1 a panel is always filled.
    Zoom may go below 1 there too, but only as far as the feed then fits whole (`fitZoom` — ~0.32
    for a camera turned 90° in a landscape panel): black bars, nothing cut off, and x / y slide it
    within the bars. A camera whose shape matches its panel stays at ≥ 1. In blend it is
    half the frame more (and zoom may go down to 0.5), so two performers can be set side by side or
    overlapped. Pan is in the composite's own axes, before the whole-frame mirror, so a framing
    keeps showing the same part of the camera when mirror is toggled.
  - *The seam* — `dualSplit(0.35)` is camera 1's share of the frame in side / stacked (0.2–0.8; swap
    moves the cameras, each keeps its share); `dualPipSize(0.45)` sizes the inset.
  - *Blend* — `dualBlend('add')` picks how camera 2 is laid over camera 1 (screen, lighten, add,
    difference, multiply, overlay, or `mix` = plain crossfade) and `dualMix(0.6)` how strongly;
    swap changes which camera is on top.

  The geometry is the pure module `dual-cam-layout.js` (checked by
  `scripts/check-qualia-dual-cam.mjs`): one fit per camera drives both the drawn picture and the
  landmark map, so skeletons stay on the bodies however a panel is framed.
- **Pose per raw feed.** The page's pose instance detects on camera 1's raw feed (`detectOn`), a
  second `createPose()` (own worker) on camera 2's — full resolution, so a PiP inset or a blend
  tracks as well as a half. Each maps landmarks into composite coords with the same cover-fit the
  compositor draws (`mapLandmarks`). Camera 2 is a *companion*: its people are appended after
  camera 1's, and every pose setter (model, thresholds, smoothing, scale, low light, …) is
  forwarded to it, so the one pose card drives both. *pose on cam 2* off halves the cost.
- **Upright detect + panel clip.** Each feed's detector gets its raw frame turned upright first
  (its panel rotation plus the preview rotation; the worker's `rot`, mapped back after) — a camera
  mounted sideways handed BlazePose a sideways performer, which it found far less reliably. And a
  joint that maps outside its own camera's panel (the model guesses hips/wrists a head-and-shoulders
  camera can't see) gets visibility 0, so a picture-in-picture skeleton no longer spills over the
  other camera. Single camera: the preview rotation turns the detect frame the same way. The
  main-thread fallback (no worker) doesn't turn frames.
- **Detect only what the panel shows.** Each feed's body detector gets just the part of its raw
  picture its panel displays (`dual-cam-layout.js` `visibleCrop`, +4 % margin; none when the
  whole picture shows), cropped and turned upright in the worker and mapped back. Zoom and slide
  used to change only the drawing, so the model still searched off-screen clutter, and the
  performer filled less of its input. Hands already ran on the shown composite.
- **Hand anchor for camera 2.** While hand tracking is on, a camera-2 body is kept only while one
  of its wrists (or elbows) is near a tracked hand (`pose-sanity.js` `nearHands`: reach ≥ 0.08 or
  0.8 × shoulder span), held 1.5 s after the last contact. An overhead camera over the steel tracks
  hands cleanly, but the body model latched onto the pedal rods. Hands off = no anchor.
- **Channels.** `pose.*`, `pose.rel.*` and `pose.motion` follow camera 1's first person; camera 2's
  people carry `person.cam = 1` and its first one drives **`pose.b.*`** (same eight features; 0
  when dual is off). Both are picked **by camera, not by index** (`primaryPerson` / `secondPerson`
  in `pose-features.js`): `people` is camera 1's list then camera 2's, so when camera 1's performer
  steps out of frame, camera 2's becomes `people[0]` — and the main channels must rest at 0 (as on
  a solo set) rather than jump to the other player. A quale that means "the main performer" should
  use `primaryPerson(field.pose.people)` too; on a solo set it is exactly `people[0]`. Overlays and people-reading quales just see more people. Hands / horns run on the
  composite (both performers' hands), wrist crops guided by camera 1. Crowd channels are unaffected.
- **Hardware controls** (zoom / exposure / keep-alive) follow camera 1's track. Camera 1 lost →
  back to single camera on that lens; camera 2 lost → back to camera 1. Any other camera action
  (source off, flip, picker) drops to one camera; source off→on restores dual.
- **Devices.** Works where the browser can run two cameras at once: laptops/desktops with two
  webcams (MacBook built-in + USB cam or Continuity Camera iPhone; Chrome/Safari/Firefox). Most
  phones can't from a browser — Android Chrome usually rejects the second open (`NotReadableError`)
  or silently steals the first lens; both are detected (dead/muted track, no frames) and the card
  says so, leaving the single camera running. Cost on a laptop: two lite-model workers at 15 fps
  plus one 1080p canvas blit per frame.

**Per-player audio (duo).** `audio.js` also slices its analysis per player — `PLAYER_SOURCES`:
**a** = rig side (`rig`, `looper`, `freeze`), **b** = vox (`vocoder`; needs the vox *feed* on). Each
player gets smoothed bands, rms, an onset pulse and a 32-bar log spectrum in
`field.audio.players.{a,b}`, read in the same per-source pass (no extra analyser reads). The merged
`audio.*` fields are unchanged, so every quale still reacts to the summed mix. They surface as:
- **`audio.a.*` / `audio.b.*`** modulation channels (bass, mids, highs, total, rms, beatPulse) — opt-in.
- **layers → *duo rings*** (`qualia.overlay('duoRings', true)`): a mirrored spectrum ring around each
  performer — camera 1's first person = player a (theme cyan), camera 2's = player b (pink); bass
  at the feet, highs overhead, radius from shoulder span. Works single-camera too (ring a only).
- **layers → *duo strips*** (`duoStrips`): a spectrum strip along each dual-camera panel's bottom
  edge (blend: b hangs from the top), from `pose.frame.camRects` mapped through the preview transform.

Typical 2-in interface routing: rig input = *ch 1*; vox → preset **Duo · player 2 passthrough**
(input channel *right* = input 2, raw vox 1.0, output 1.0, gate 0, vocoder + harmonizer off, feed
on, master **flat** — the vox `flat` switch parks the clarity chain's rumble cut / mud dip /
presence / de-ess / compressor at neutral, leaving only the −1.5 dBFS clip limiter; any other
preset turns flat back off); audio mode *mix*. Loading Duo also moves a *mono*/*stereo* rig input
to *ch 1* — mono sums both inputs, which pulls player 2 through the pedalboard and into ring a.

## Entanglement — the audience mesh

Turns audience phones into part of the show. The performer opens a "field" (a room); the audience
scans a QR (`/lab/entangle#r=<roomId>`) and joins on their phones. **Each phone runs its own pose
tracking** and ships small derived signals; the host reduces the whole crowd into 8 `crowd.*`
scalars that modulate the active quale, and can draw every participant's skeleton on the projection.

**The headline constraint — THE NO-LAG GUARANTEE:** nothing heavy runs on the performer's machine
for the audience. Phones do the ML; inbound messages only stamp tiny per-peer records and never
touch the render loop.

| File | Responsibility |
|---|---|
| `entangle-protocol.js` | The wire contract (no DOM, no transport): topic constants `T`, `MODES`, room-id helpers, and the two ingress validators `clampToSpec` / `manifestParam`. **The single security gate.** |
| `entangle.js` | `createEntangle({core, mesh, actions})` — headless host manager. Owns the peers Map, manifest, vote tally, phase quorum, and `reduceInto(out, dt)` (the only field write). Knows nothing about the DOM. |
| `entangle-ui.js` | `initEntangleUI(...)` — self-mounting host UI: launcher, QR/moderation modal, crowd HUD, the full-screen skeleton overlay, and the hot-path glue `core.onTick(field => entangle.reduceInto(field.crowd, field.reactDt))`. |
| `entangle-client.js` | `initEntangleClient(root)` — runs on the phone. Renders controls from the host manifest, runs the chosen input (face + hands / tilt + shake / full body), ships throttled `pose`/`skeleton`/`param`/`vote`/`phase`. Loads none of the viz engine. |
| `entangle-figure.js` | The participant figure: extended skeleton wire format (face keypoints + finger landmarks), host-safe unpack, and the one `drawFigure` renderer used by host overlay + phone preview. |
| `entangle-motion.js` | The phone's *tilt + shake* input: sensor permission, listeners, and the pure `motionFeatures` mapping. |
| `entangle-transport-cf.js` | The transport in use (see below). |
| `qr.js` | Lazy `qrcode` CDN wrapper (theme-aware on-screen + dark-on-white for print), plus the artistic voidstar renderer (`renderArtisticQR` — portal-ring finders, star-dust modules, `void*` chip at ECL H). |
| `qr-interject.js` | `initQRInterject(...)` — self-mounting corner QR card. Chron's `qr.every` marks fire it on a schedule (entangle join / site link, resolved at fire time); the chron card has a "show qr now" manual trigger. |
| `workers/entangle-signal/` | The Cloudflare Worker + Durable Object star relay. |

### Transport — WebSocket → Cloudflare Worker + Durable Object

**Not WebRTC.** One DO instance per room; clients connect `wss://…/r/<appId>/<room>?id=&role=`.
Routing is **role-aware hub-and-spoke**: a participant's message fans only to hosts, a host's only
to participants, a `target`ed message goes to one peer — keeping fan-out linear, not N². Uses the
**WebSocket Hibernation API** + SQLite-backed DO so idle rooms cost nothing (free-tier eligible).
The front-end stays pure static assets; all stateful coordination lives in the separately-deployed
Worker. The CF transport resolves immediately, connects in the background with exponential-backoff
reconnect, and buffers sends in an outbox until the socket opens (built for flaky venue wifi).

### Crowd channels

The host reduces every connected participant into `field.crowd` once per react-tick:
`{x, y, energy, spread, rise, sway, count, confidence}` → the `crowd.*` modulation channels (see
`modulation.js`). All-zero when nobody's entangled (identity for any modulator), so a quale that
modulates against `crowd.*` simply sees 0 during a solo set.

### Live values on the phones

The host sends a whitelisted param's base value when it has changed (`T.VALUES`, every 200 ms at
most), and once more after any change a phone asked for, whether it was taken or not. A phone keeps
the newest value and shows it once the participant has let go of the control and 1.2 s have passed
since their own change. It is never dropped: a value is sent only once, so the control would stay on
one the stage no longer has. A toggle declared `momentary: true` (Guardian's *dive now*) is a key,
not a state: phones show a button and every tap sends `true`. `scripts/check-qualia-entangle-values.mjs`
runs the real host against the real phone page.

### Security model

Host-side ingress is solid: every param passes `clampToSpec` against the manifest, votes are checked
against the registry, pose is a fixed-length float array, **nothing is ever `eval`'d**, and per-peer
throttles + `MAX_PEERS` apply.

**Relay hardening (worker side).** The DO is now defended at the edge — it's on a public
`workers.dev` URL, so anyone who learns the room could otherwise drive or flood it:

- **Origin allowlist** on the WebSocket upgrade (`ALLOWED_ORIGINS`, comma-separated; localhost
  always allowed for dev). WebSockets bypass CORS, so this is the only thing stopping a third-party
  page from opening sockets into a room.
- **Host key (trust-on-first-use per room).** `role=host` is no longer a free claim: the host
  presents a high-entropy per-room key (`getOrCreateHostKey`, persisted on the performer's device,
  **never in the QR/join URL**). The first host to present a key registers it in DO storage; a later
  `host` claim without the matching key is silently **downgraded to participant**. So a phone that
  scans the QR can only ever join as audience and can't hijack the projection.
- **Same-role eviction only** — a reconnect with an existing id can't close a socket of the *other*
  role, so a participant can't knock the host offline by reusing its id.
- **Targeting boundary** — a participant may only `target` a host; a host may target anyone.
- **Per-message size cap** (16 KB) + **per-socket token bucket** (best-effort, in-memory) + **topic
  allowlist** (unknown topics dropped).

Unguessable room IDs still gate discovery (custom slugs are guessable, so the host key is what
actually protects a slug-named room). This remains an intimate-art-piece design, but it's now safe
to run on the public relay.

### Known issues (see `plans/maintenance-backlog.md`)

- **Dead + misleading transport:** `entangle-transport.js` (Nostr/WebRTC) is imported nowhere **and**
  is signature-drifted (it ignores the `role` arg the live code depends on), so the "drop-in
  fallback" claim is false. Delete it or relabel it honestly.
- **No disposal** in `entangle-ui.js` (intervals, resize listener, a perpetual skeleton rAF) or full
  teardown in the client. The pose worker is never terminated on `stopCamera`.
- **Direct audience param control is unsmoothed** — a dragged phone slider applies in steppy
  ~25 Hz jumps on the projection; add a per-param slew.
- `entangle.js` initializes `modes` without a `skeleton` key (works via falsy-undefined, but should
  be explicit).
