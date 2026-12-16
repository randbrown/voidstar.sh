# death_logo models

Logo meshes for the **Death Logo** quale (`src/lib/qualia/fx/death-logo.js`).
Every `<name>-live.vsm` here is one logo in the quale's `logo` picker and in its
auto-phase rotation. Files are found at build time, so adding a logo needs no code.

| File | Required | What |
|---|---|---|
| `<name>-live.vsm` | yes | Default mesh. Aim for ≤ ~100k triangles (≈ 1 MB). |
| `<name>-detail.vsm` | no | Shown when `mesh: detail` is picked; fetched only then. |
| `<name>.json` | no | `{ "label", "order", "cut", "atom" }`. `order` sorts the picker (lower first). `cut: [[x, y, r], …]` (mesh units) removes circles from the mesh at bake time; the quale lights up to 3 of them as electron sockets. `atom: { "center": [x, y], "radii": [a, b] }` places the live orbit rings. |

## Adding a logo

```sh
# optional but recommended: region labels from the 2D art (lettering, thorns, drips)
python scripts/death-logo-labels.py art.png <name>.vsl --extent X0 X1 Y0 Y1 --letters PX0 PY0 PX1 PY1
node scripts/bake-death-logo.mjs <name> path/to/live.glb [path/to/detail.glb] [--labels <name>.vsl]
```

Labels are what let the quale animate parts of the model: thorns sprout on
the kick, drips stretch and snap back, the lettering throbs on the bass. A
model baked without them still renders, it just moves as one piece.
`--extent` maps the image to mesh units (mesh x at its left/right edges, mesh
y at its top/bottom) and `--letters` is the lettering box in image pixels; see
the script's docstring.

`<name>` is lowercase letters, digits and `_`. The script converts glTF to VSM1
(quantized and GPU-ready, see `src/lib/qualia/death-logo-mesh.js`) and writes a
starter `<name>.json` if there isn't one. The GLB should hold one triangle mesh
with normals, about 2 units wide, centred on the origin, +Y up, front facing +Z.
Plain glTF only, no Draco or meshopt. Run `npm run check` afterwards: it parses
every model here.

Starting from 2D art (light strokes on dark)? `scripts/death-logo-relief.py`
turns an image into a rounded relief GLB at a given triangle budget; its
docstring has the full recipe. That's how `void` was made.

## voidstar

The extreme death-metal VOIDSTAR logo. Made by the art pipeline (Dec 2026): the
source image is thresholded with hysteresis, then a signed distance field gives
each stroke a rounded cross-section. That volume is meshed with marching cubes,
saddle-warped so it reads as a curved shell, and quadric-decimated to 90k
triangles (live) and 420k (detail). It is a relief about 0.44 deep, not a
free-standing sculpture. The source GLBs and the pipeline scripts aren't committed here; rerun them from
the art package to regenerate. Baked with:

```sh
python scripts/death-logo-labels.py source.png voidstar.vsl --extent -1.0 1.0051 1.0 -1.0051 \
  --letters 60 390 1180 660 --lo 0.44 --hi 0.557
node scripts/bake-death-logo.mjs voidstar voidstar-live.glb voidstar-detail.glb --labels voidstar.vsl
```

`voidstar.json` cuts the dark cores out of the three baked orbs; their halo
rings stay and become the glowing electron sockets.

## void

The wide `void*` death-metal logo, from the first concept art (Dec 2026). Made
with `scripts/death-logo-relief.py` (live: width 640, 100k triangles; detail:
width 1024, 400k triangles), so it carries the depth layering from the first
prototype: lettering and orbit loops forward, spikes back, gentle bulge. About
2.4 × 1.8 units and 0.5 deep. Its bright orbs are kept as baked geometry.
Baked with:

```sh
python scripts/death-logo-relief.py art.png void-live.glb 640 100000
python scripts/death-logo-relief.py art.png void-detail.glb 1024 400000
python scripts/death-logo-labels.py art.png void.vsl --extent -1.2 1.2 0.9 -0.9 --letters 300 330 1080 600
node scripts/bake-death-logo.mjs void void-live.glb void-detail.glb --labels void.vsl
```
