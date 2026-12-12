# death_logo models

Logo meshes for the **Death Logo** quale (`src/lib/qualia/fx/death-logo.js`).
Every `<name>-live.vsm` here is one logo in the quale's `logo` picker and in its
auto-phase rotation. Files are found at build time, so adding a logo needs no code.

| File | Required | What |
|---|---|---|
| `<name>-live.vsm` | yes | Default mesh. Aim for ≤ ~100k triangles (≈ 1 MB). |
| `<name>-detail.vsm` | no | Shown when `mesh: detail` is picked; fetched only then. |
| `<name>.json` | no | `{ "label", "order", "orbs": [[x, y], …] }`. `order` sorts the picker (lower first); `orbs` (up to 3) are mesh x/y points that get a glowing halo that flares with the highs. |

## Adding a logo

```sh
node scripts/bake-death-logo.mjs <name> path/to/live.glb [path/to/detail.glb]
```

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
free-standing sculpture. The three electron halos are baked into the geometry.
The source GLBs and the pipeline scripts aren't committed here; rerun them from
the art package to regenerate.

## void

The wide `void*` death-metal logo, from the first concept art (Dec 2026). Made
with `scripts/death-logo-relief.py` (live: width 640, 100k triangles; detail:
width 1024, 400k triangles), so it carries the depth layering from the first
prototype: lettering and orbit loops forward, spikes back, gentle bulge. About
2.4 × 1.8 units and 0.5 deep. Orbs are baked in; `void.json` places their halos.
