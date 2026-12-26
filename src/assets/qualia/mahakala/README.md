# mahakala mask art

Textures for the **Mahakala** quale (`src/lib/qualia/fx/mahakala.js`): the
face of the deity is a real mask, photographed and baked so the shader can
turn it in parallax, open its jaw, move its eyes and repaint it.

The **Guardian** quale (`src/lib/qualia/fx/guardian.js`) builds one of its
worlds on the same mask, in its own beads, yarn and candy
(`src/lib/qualia/fx/guardian/world-mahakala.js`). It takes the shape and
nothing else: the height in `home-relief.png` is the ground his face stands
on, and the anchors in `home.json` say where the features go. It never loads
the photograph. That world carries its own copy of the anchors it needs (the
eyes, the skulls and the mouth), so moving one means copying it into `ART`
there too. `npm run check` fails while they disagree.

| File | What |
|---|---|
| `home-color.webp` | 1024 px RGBA cutout of the mask (straight alpha). The mouth cavity is cut out so the quale can burn a fire behind the teeth. |
| `home-relief.png` | Half-res data map, lossless. **R** height (0 back plane … 1 nearest), **G** signed distance to the silhouette (0.5 = edge), **B** soft alpha. |
| `home.json` | Hand-placed anchors in 0..1 texture coords (v from the top): the three eyes, the five skulls, the mouth, the jaw line. |

`home` is the blue Mahākāla that hangs by the back door at Randyland2. The
source photo isn't in the repo; only these derived textures are.

## What the anchors drive

- `eyes` — `left` / `third` / `right`, each `{ at, r, h }`: iris centre, iris
  radius (fraction of texture **width**) and relief height there. The quale
  slides the irises (gaze) and lights them (past · present · future).
- `skulls` — five, left to right: `at` (centre), `top` (where its flame
  stands), `r`, `lean` (degrees from vertical, the flame's direction), `h`.
- `mouth` — `at` + `r: [rx, ry]` of the cavity (for the inner fire and the
  roar rings).
- `jaw` — `line`: the v of the gap between the tooth rows; everything below it
  drops when the jaw opens. `fang` / `fangFrom` / `fangTo` dip the line under
  the long upper fangs; `fadeFrom` / `fadeTo` (distance from the mouth's centre,
  fraction of width) taper the drop to nothing at the cheeks.
- `pivot` — the relief height that stays put while the mask turns (≈ the
  face's mean height); `aspect` — texture width / height.

## Drawing the mask without the photo

The quale's digital `render` styles are drawn from these maps, not from the
photograph, so the mask can show up elsewhere on the site as a model rather
than a picture. What each one reads (see `shadeMask()` in the fx):

| Style | Needs |
|---|---|
| `wire`, `points`, `topo` | relief **R** (height) for the form; the colour map only tints the lines — a flat ink colour works as well |
| `clay`, `normal` | relief **R** only (normals are its finite differences; clay's cavity shading is a blurred copy of it) |
| `facet` | relief **R** + one colour sample per triangle |
| `holo` | the colour map's luminance + relief **R** for the fresnel edge |
| silhouette, glow, outline | relief **G** (the signed distance) and **B** (alpha) alone |

So a wireframe / contour / point-cloud mask costs one 512 px PNG (~170 KB) and
no photo.

## Re-baking, or baking another mask

```sh
pip install numpy scipy pillow opencv-python-headless
python scripts/mahakala-bake.py <name> photo.jpg matte.png depth.npy \
    --crop X0 Y0 X1 Y1 --depth-rect DX0 DY0 DSIDE --mouth U0 V0 U1 V1
```

The script's docstring has the full recipe, including how the matte (rembg,
`birefnet-general`) and the depth map (Depth Anything V2 on a square crop) for
`home` were made — neither model is a repo dependency. `home` was baked with:

```sh
python scripts/mahakala-bake.py home front.jpg matte.png depth.npy \
    --crop 89 160 1540 2153 --depth-rect -186 156 2000 --mouth 0.33 0.685 0.715 0.80
```

Shoot the mask straight on, evenly lit, against anything that isn't the
mask's own colours. After baking, place the anchors by eye in `<name>.json`
(open the cutout in any image editor and read pixel positions ÷ size).

The quale currently imports `home-*` by name. To add a second mask, bake it
under a new name and add it beside the `home` imports at the top of the fx.
