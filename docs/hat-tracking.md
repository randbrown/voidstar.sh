# Hat tracking

A performer's hat is the easiest thing in the frame to follow: big, one colour,
a distinct shape, readable from any angle (overhead too, where the brim hides
the face the pose model keys on) and bright when the room goes dark. So the
hat gets its own tracker, its own channels and its own gesture.

| File | What |
| --- | --- |
| `src/lib/qualia/hat.js` | Pure half: colour pick, mask, connected blobs, blob choice, the smoothed tracker, tip-of-the-hat detector. Checked by `scripts/check-qualia-hat.mjs`. |
| `src/lib/qualia/hat-runtime.js` | Browser half: samples the shown `#video` (the composite on a duo set) into a 128×72 canvas ~15×/s, runs the tracker, publishes `field.pose.hat`, feeds hands to the tip detector. |
| `overlay.js` `hatGlow` | A breathing ring around the brim, sparks shed off the rim on the beat, a ripple + spark ring on a tip. |

## Using it

Pose card → **hat** → *pick*, then tap the hat on screen (or in the camera
preview). Tracking turns on and the status reads `on · <size>` / `lost`.
*hat match* is the colour tolerance: lower it if the lock spreads onto a pale
wall or a white beard, raise it if coloured stage light loses the hat.
*hat tip* picks what a tip of the hat does (flash only / next quale / prev
quale); *hat glow* toggles the overlay. Everything persists with the page
settings, the picked colour included.

A hatband made for the camera (one saturated colour nothing else in the room
has, or retroreflective segments) makes the lock close to foolproof: pick the
band instead of the brim.

## How it tracks

Colour match on chroma (r, g as fractions of r+g+b) within a radius of the
picked colour, plus a brightness band around it: chroma ignores how bright the
light is; the band keeps a lit wall or a white beard out of a cream hat.
Near-black pixels never match. Matching pixels are split into 4-connected
blobs; the hat is the blob nearest last tick's (scored against distance for
its size, plus size continuity), so a same-coloured wall elsewhere can't steal
the lock. Moments give centroid, area and the principal axis (brim tilt);
everything EMA-smooths. Missing for 0.7 s → `seen: false`; it re-acquires
near the pick point.

`field.pose.hat` = `{ seen, x, y, size, angle, major, minor, t, tipAt, tips }`
in raw frame coords like `field.pose.hands` (x/y 0..1, `major`/`minor` in
frame-width units, `angle` radians in frame coords).

**Tip of the hat:** a thumb / index / middle fingertip inside the brim
ellipse (grown 1.35×) held 250 ms fires once; the hand must leave for 700 ms
before it can fire again. It needs hand tracking, which arms itself while the
tip gesture is on and a colour is picked.

## Channels

| Channel | Range |
| --- | --- |
| `hat.x` / `hat.y` | −1…+1, mirrored like `pose.head.x` |
| `hat.size` | 0…1 (closer = bigger) |
| `hat.tilt` | −1…+1, brim angle (±45° = full scale) |
| `hat.seen` | 1 while tracked |
| `hat.tip` | 1 → 0 over 0.6 s after a tip |

All 0 while hat tracking is off or the hat is lost.

## Code

`qualia.hat.enabled(on)`, `qualia.hat.pick(x, y)`, `qualia.hat.config({ tol, tip, tipAction, glow })`,
`qualia.hat.state()`, `qualia.hat.tips()`, `qualia.hat.tip()` (fire by hand), and a
`qualia:hat-tip` window event.

Cost: one 128×72 draw + read and a flood fill per tick on the main thread,
well under a millisecond; nothing runs while tracking is off.
