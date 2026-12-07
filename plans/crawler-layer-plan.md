# Crawler layer — research + design log

*Point-in-time build log (Oct 2026). For current behaviour read `docs/architecture.md`
("Crawler layer") and `src/lib/qualia/crawler.js`; this file records the research and the
why.*

## 1. The reference

**Artist:** Slava Rybin, **@rybinfx** (rybinfx.com · instagram/tiktok/x `@rybinfx` ·
github.com/rybinfx · hello@rybinfx.com). Self-described "systems artist exploring perception,
feedback, complexity" — TouchDesigner, GLSL, Python, WebGL; based in Thailand/Bali. Prior work:
ORBITA (Signal festival 2024), a run of TouchDesigner grid/"bugs"/anisotropic-damping studies on X.

**The piece:** posted 1 Oct 2026 as **"Web crawlers /[•]\ #js x #css"** (X) — the Instagram reel
in the request is the same work ("Web crawler /// [•] \\\", Aphex Twin "Cock/ver10"). An
eight-legged line spider scuttles over a scrolling Wikipedia reference list about spiders, chases
the cursor, and every foot grips a real word/link; gripped elements get boxed, enlarged,
recoloured, skewed; a thin amber dragline trails from the body to a distant element.

**Correction to the request:** the artist tags it **JS × CSS**, not TouchDesigner. The page is
real DOM text (every word wrapped in a span), the legs are a transparent `<canvas>` on top, and
the highlights are CSS classes toggled on the spans/links. No screen capture is involved.

**Source:** Rybin publishes **no source** for it — no repo, Patreon, Gumroad, `.toe`, tutorial or
write-up (his only public repo is `pixy-processing`, 2017 evolutionary shaders, MIT, unrelated).
What exists is a cluster of third-party clean-room recreations made within days of the post,
all crediting him:

| Repo | Licence | Notes |
|---|---|---|
| github.com/adampog/literal-web-crawler | MIT | DOM-free engine + host interface (`footholdNear`, `tearOff`); fixed alternating tetrapod groups; two-bone IK. The technique source for our sim. |
| github.com/cyohei9907/web-crawlers | none (all rights reserved) | Most faithful look: `elementFromPoint` anchoring, threshold gait, CSS mutation taxonomy, scroll-following camera. Read for technique only — nothing vendored. |
| github.com/majidmanzarpour/threejs-procedural-spider | MIT | Three.js variant, body tilt from the plane of planted feet. |
| github.com/felixyu9722/WebCrawlerMY | MIT | Canvas 2D, heavier on FX. |
| github.com/Sheraff/spider-inverse-kinematics | none | 279-line minimal mouse-chasing canvas spider. |

Background reading for the model every one of these uses: Ryan Juckett, *Analytic Two-Bone IK
in 2D*; weaverdev, *Procedural Animation Tutorial* (home-position stepping, "don't step while
the neighbour steps"); Merxon22, *Recreating Rain World's 2D procedural animation*.

## 2. The technique, reconstructed

1. **Body steering.** Position + velocity; target = pointer or a random waypoint; ease the
   velocity toward a capped speed, slow on arrival; heading lerps toward the velocity.
2. **Legs.** 8 legs = rest angle/offset per leg relative to the heading; two bones
   (L1 ≈ 0.56·reach, L2 ≈ 0.64·reach) solved by the law of cosines with a **fixed bend sign per
   leg** so knees never flip.
3. **Gait.** Each foot has a rest spot (hip + rest vector rotated by heading). A planted foot
   stays glued in page space while the body moves. It steps when `|foot − rest| > stride·reach`
   **and** the opposite gait group is on the ground → emergent alternating tetrapod. Overstretched
   legs step urgently. Step target = rest + velocity lead; swing 0.07–0.17 s, smoothstep, with a
   "lift" done by pulling the foot toward the hip (top-down 2D). Idle twitches when stopped.
4. **Anchoring.** When choosing a landing, sample `document.elementFromPoint` around the step
   target (or a spatial hash of word rects) and snap to the nearest word/link; re-derive the
   planted foot from the element rect each frame so it rides scroll/reflow.
5. **Highlights.** On plant, toggle a short-lived CSS class on the gripped element (outline,
   fill, monospace enlargement, rotate, skew, strike…), batched into one commit per frame.

## 3. What translates to qualia, and what doesn't

- A quale is **pixels, not words**: there is no DOM to `elementFromPoint`. The pixel-space
  equivalent is a low-res **feature grid** (luma + gradient) of the composited scene; feet seek
  the strongest *edge* near their intended landing and box the connected bright blob they grip.
  On the Code / Text / Liner Notes quales that lands feet on glyphs — closest to the reel; on
  particle quales it grips particles; on a flat dark quale it walks bare floor.
- "Scroll following" has no analogue (nothing scrolls), so the body simply chases.
- The overlay already owns the right canvas: stage-registered, device-pixel space, already
  readback-capable (the edge post), already recorded by the recorder composite and scoped by the
  cam walk. So the crawler is an **overlay layer** (`opts.crawler`, like sparks/ripples), **not**
  a post (it must stack with the glitches) and **not** a quale (it has to ride over any quale).
- Targets: pointer (passive `pointermove` on window, mapped through the stage rect), the most
  visible wrist of person 0 via `lmToCanvas` (EMA + 1.5 s linger — never snap on a dropout), or
  autonomous wander. `auto` prefers a pointer that moved in the last 3 s, then pose, then wander.
  (Later tweak: in `auto` the pose only claims the creature on a *gesture* — wrist travels
  ≥12% of the short side — and holds 2.5 s after the last one. Merely being tracked pinned it to
  the performer's skeleton all set long. `follow: 'pose'` still chases unconditionally.)
- Audio: beat pulse quickens steps and bounces the body, bass crouches it, highs make the legs
  tremble — all through the layer's `reactivity`, all eased.

## 4. What shipped

- `src/lib/qualia/crawler.js` — DOM-free: `solveTwoBone`, `createFeatureGrid` (ingest / seek /
  blob), `createCrawlerSim` (steering, gait, anchoring, audio envelopes), `drawCrawler`
  (Canvas2D renderer; `theme` / `reel` / `mono` palettes).
- `overlay.js` — `crawler` option + `crawlerConfig`, pointer tracking, scene sampling
  (Hydra ⊕ fx canvas, or the active post canvas) into a ≤128-cell grid every 4th frame, tick +
  draw on the pose canvas (lands in recordings for free).
- `page-init.js` / `qualia.astro` — `crawler` button in the layers ▾ group (⇧B), a crawler card
  (follow, legs, size, speed, stride, anchor, boxes, silk, reactivity, palette, reset), settings
  persistence, qualem save/recall, button+card repaint at the `setOption` choke point.
- `code-api.js` — `qualia.crawler({...})`; `qualia.overlay('crawler', on)` toggles (pattern
  lanes work: `qualia.overlay('crawler', "<0 1>")`).
- `scripts/check-qualia-crawler.mjs` — 47 node checks (IK, grid, gait invariants, anchoring,
  audio response, rescale); wired into `npm run check`.

## 5. Round two (same day)

- **Packs + per-person:** `count` 1–4 or `'pose'` (one creature per tracked person, min 1). In
  pointer/auto modes creature 0 chases the pointer and the rest wander; in pose/auto creature *i*
  chases person *i*'s most visible wrist. Sims are independent instances; spawn points are spread.
- **Re-blits:** gripped patches are re-printed from the scene canvas (fx canvas, or the post
  canvas when a glitch is up) with a per-foot treatment chosen at plant — zoom, tilt, skew, or
  negative (`filter: invert(1) hue-rotate(180deg)`) — additive, fading with plant age. The pixel
  version of the reel's enlarged/skewed/recoloured words.
- **Body modes:** `frame` (outline), `lens` (the pane is a see-through negative of the *raw*
  fx scene — the null-portal idea carried around), `hole` (the inverse: the overlay paints a
  full-frame negative onto the post canvas, or reuses an active glitch post, and *clears* the
  pane out of it so only the body shows the raw scene). First cut had the lens sampling the post
  canvas and the hole falling back to lens without a post, which made the two indistinguishable
  — negative∘negative is identity. Fixed by giving the hole its own field and the lens the raw
  scene.
- **Void body (hole retired):** `hole` (the full-stage negative with the body as the clear
  window) was dropped after a session with it — not a performance tool. Replaced by `void`: a
  gravitational lens. First cut put the lensing rim *outside* a black disc; on stage that read as
  a big black circle with a halo, so the rings moved inside: within the body ellipse, seven
  annular slices of the raw scene are re-drawn through an even-odd clip, continuous with the
  stage at the outline (scale 1, no twist) and pulled (to 2.4×) + twisted (to 0.9 rad, slowly
  breathing) harder toward a small true-black singularity with a photon ring in the core colour
  that flares on beats; a radial darkening sells the fall-in. Third pass tied the lens to the
  body's *definition*: the void body is an orb (≈0.52 × 0.42 reach) and the sim moves the hips
  onto its perimeter (`setHipMode('orb')`, each hip at the angle of its leg's rest direction),
  everything is clipped to the orb and the outline is stroked on top with a dot per hip — so the
  legs visibly meet the body and the distortion lives inside it. (A slim-rectangle variant was
  tried in between; the orb read better on stage.) Seven small `drawImage` calls
  per creature; no readback. Stored `body: 'hole'` migrates to `void`.
- **Void is the default body** (was `frame`) — it's the one that reads as voidstar on stage.
  The frame / lens core dot moved from just behind centre to the *front* of the cell
  (`+0.35 × bodyLen`), so the dot is the head and tells you which way the creature faces.
- **Frame / lens trimmed to the cell:** the frame and lens bodies lost their soft additive halo
  ellipse (it read as an outer circle around the body), and the lens pane shrank from a
  1.5 × 3.2 window around the cell — which covered the hips and leg joints — to the cell itself,
  with no outline: the body *is* the lens. Only the front core dot is drawn over it.
- **Silk became a web line (was a dragline):** the old silk re-pinned, on a 35% coin flip per
  strong grip, a straight thread from the spinneret *back* to where a foot had landed — no audio
  link, and it read as a trail rather than intent. Now it's thrown *forward*, Spider-Man style:
  on each bass beat (`audio.beat.active`, 0.45 s cooldown; every ~2.5 s when audio is off or
  reactivity is 0), if the chase target is more than a reach away, the head shoots a line up to
  6 reach toward it, snapping the far end to the nearest landmark around that point (the logo
  perimeter if it's within 1.5 reach, else the grid's strongest edge within 1.2 reach, else the
  bare point; a snap that ends up behind the body is dropped). The tip races out over 0.12 s,
  lands with a flash ring, and gives the body one velocity kick (1.6 reach/s) toward the anchor;
  the line lets go when the body arrives or after 2.6 s.
- **Box size control:** boxes were capped at a fixed 23 × 7 grid cells — up to ~345 × 105 px on a
  1920-wide canvas, ~4 reach wide, and on bright scenes most boxes hit the cap. New `boxSize`
  (0.05..1, default 0.35) caps width at `boxSize × 4 × reach` and height at 0.3 × that, so boxes
  scale with the creature instead of the canvas; `boxes` stays the opacity.
- **Step quantize:** the gait steps *on the hats*. `quantize` picks a transient train (highs =
  hat/cymbal detector, default; mids = snare; beat = kick; off). Each tick goes to ONE gait
  group — alternating, the way the free gait's tetrapod does — and any foot of that group that
  is ≥0.18 reach off its rest lifts on it (the hits decide the stride; the stride slider rules
  the free gait only). The swing is capped to 0.7 × the EMA'd tick period so it lands before
  the next hit, and overstretched legs still break through. Two bugs on the way: without the
  alternation the first group in leg order took every tick and starved the other into urgent
  off-beat steps; and at the free top speed every leg went urgent anyway, so locked, the
  body's top speed is capped to 0.6 reach / (2 × period − landing lead) — a foot stands for
  two ticks, and lags short of the urgent threshold in that time. The hits set the pace: fast
  hats ≈ three-quarters of free speed, a slow kick a deliberate stalk. 1.5 s without a tick (ambient passage, audio off,
  reactivity 0) and the gate opens — free gait until the hits return. Why highs: hats are the
  subdivision layer, so the creature scuttles at the groove's pace rather than lumbering on the
  kick; note the hat detector's cooldown (0.45 × the beat cooldown, ≈225 ms stock) caps the
  tick train near 4 Hz, so fast 16ths quantize to every other hat.
- **Leg counts 4–8:** layouts are generated per count (pairs spread front→rear, widest in the
  middle); an odd count adds one unpaired leg trailing straight back (hip on the cell's rear
  end), the pairs compressed forward so nothing overlaps it, in the gait group opposite the rear
  pair — a lopsided scuttle. In the orb body every leg is evenly spaced around the ellipse
  (half-step offset so pairs mirror; the odd leg lands at π), hips and rest feet alike. The
  core's photon ring was dropped after a look on stage — the black singularity reads cleaner bare.
- **Logo latch:** `follow: 'logo'` (and the auto fallback after pointer + pose) steers the pack
  around the logo mark's rect, fanned by index; any foot landing within half a reach of the
  rect's perimeter snaps to it and boxes the whole mark, so the creature climbs the mark as it
  drifts. The page hands the overlay `logoMark.getStageRelRect()` via `setCrawlerSources`.

## 6. Round three: crawling the code

The request: let it walk over the Strudel editor text the way Rybin's walks over Wikipedia, every
foot on a real word, but never while typing. The editor is the one part of the stage that *is*
DOM text, so this is the reel's trick done literally rather than through the feature grid:

- `crawler-code.js` (page side) scans the visible `.cm-line`s every 200 ms with a Range rect per
  identifier-ish run (`s`, `bd`, `fast`, `2`), ≤512, and returns null while the editor is hidden or
  focused (focus anywhere inside `#strudel-mount`; the header buttons don't count). It writes
  nothing into CodeMirror's DOM — CM rebuilds nodes it doesn't own, and toggling classes on its
  spans (what the reel does) would fight it, so the highlighting stays on our canvases.
- The sim takes `holds` (device-px word rects + text). `lift()` grips the nearest word within
  half a reach before trying the grid; the foot carries the word as `label`, the box is the word
  rect, and the reblit pass re-prints the text (the reel's enlarged / skewed / recoloured words).
  The silk snaps to a word too.
- `follow: 'code'` (and auto, after pointer + pose, before logo) reads along: the target is the
  next 1–3 words, 25% of the time a random one, re-picked after a short dwell.
- Layering: the editor panel is z18, the pose canvas z5. Raising the pose canvas would put
  skeletons over every HUD panel and above the stage fade, so the creature is split at the
  editor rect instead: inside it draws on a lazily created z18 canvas after the panel, outside on
  the pose canvas, under complementary clips (a creature wholly on one side draws once).
- First cut on the real page found nothing: @strudel/repl mounts `.cm-editor` as a *sibling* of
  `<strudel-editor>` in the mount, not inside it. And the top canvas sat at a fixed z18, but the
  panels' click-to-front raises the touched panel to 19, so after clicking the editor the
  creature was under the code again. The scan now reports the panel's z and the top canvas
  matches it. (Briefly it stayed above while typing too; on stage that got in the way, so focus
  anywhere in the Strudel panel now drops it back under the code until you click off the panel.)
  The split clip was the code area at first, which cut the creature where it met the panel
  header (legs over the code, under the header); it's the whole panel rect now.
- Cost: the scan is a few hundred Range rects at 5 Hz, only while engaged; per frame it's a
  version check, plus a second clipped draw only for creatures straddling the editor edge.

## 7. Known limits / next steps

- Feature sampling costs one small WebGL→2D readback every 4th frame. Fine on a GPU; under
  software GL it shows as a p90 spike. `anchor = 0` skips sampling entirely (degradation path).
- The grid samples the *raw* fx buffer; with the cam walk on and the pose overlay pinned (the
  walk's `pose` scope off) the feet grip slightly offset features — the same caveat the pinned
  posts already carry.
- Re-blits and the lens body sample the fx canvas (not Hydra) when no post is active; over a
  Hydra-only scene they show nothing. Compositing Hydra into the scene source is a follow-up.
- The logo is gripped as a rectangle; the mark itself is round. Gripping its silhouette would
  need the mark canvas sampled into the feature grid (it is screen-blended above the overlay).
- A `body: 'logo'` mode (the creature *carries* the void* glyph as its body) is the other way
  to marry the two layers; the mark's sprite bake would need exporting from logo-mark.js.
- Crowd input: `field.crowd.x/y` as a fifth `follow` source would let the audience steer it.
- Code holds: planted feet don't ride an editor scroll (they stay put until their next step), and
  the top-canvas half isn't recorded or cam-walked.
