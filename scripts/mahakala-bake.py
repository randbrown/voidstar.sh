"""Bake a photo of a Mahakala mask into the textures the `mahakala` quale reads.

    pip install numpy scipy pillow opencv-python-headless
    python scripts/mahakala-bake.py <name> photo.jpg matte.png depth.npy \
        --crop X0 Y0 X1 Y1 --depth-rect DX0 DY0 DSIDE \
        --mouth U0 V0 U1 V1

Writes into src/assets/qualia/mahakala/:
    <name>-color.webp   1024 px wide RGBA cutout (straight alpha; the colour is
                        bled outward under alpha 0 so bilinear filtering never
                        drags the photo's background into the silhouette)
    <name>-relief.png   half-res RGB data map, lossless (the three channels
                        are independent, so no chroma-subsampled format):
                          R  height, 0 = the mask's back plane … 1 = nearest
                          G  signed distance to the silhouette, 0.5 = edge,
                             ±SDF_RANGE of the texture height (outside > 0.5)
                          B  wide-blurred alpha (soft halo / contact shadow)

Inputs you make first (neither model is a repo dependency):
    matte.png   a foreground matte of the photo, same size. The home mask's
                came from rembg:  rembg i -m birefnet-general -om photo.jpg matte.png
    depth.npy   a relative-depth array (bigger = nearer) for a SQUARE region of
                the photo, e.g. Depth Anything V2 run on a square crop resized
                to 518x518. --depth-rect says which source-pixel square it
                covers (x0 y0 side); it may run past the photo's edges.

--crop is the source-pixel box to keep (leave ~4% margin around the mask so
the distance field has room). --mouth is a loose box (in 0..1 texture coords of
the crop) around the open mouth: the dark see-through part of it is cut out of
the alpha so the quale can burn its inner fire behind the teeth.

The landmark anchors (eyes, skulls, mouth) live next to the textures in
<name>.json and are placed by hand, in the same 0..1 crop coords (v from the
top). This script does not write that file.
"""
import argparse, os
import numpy as np, cv2
from PIL import Image
from scipy import ndimage as ndi

OUT_W = 1024
SDF_RANGE = 0.125          # ± this fraction of the texture height maps to 0..1

ap = argparse.ArgumentParser()
ap.add_argument('name'); ap.add_argument('photo'); ap.add_argument('matte'); ap.add_argument('depth')
ap.add_argument('--crop', nargs=4, type=int, required=True)
ap.add_argument('--depth-rect', nargs=3, type=int, required=True)
ap.add_argument('--mouth', nargs=4, type=float, default=None)
ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', 'src', 'assets', 'qualia', 'mahakala'))
a = ap.parse_args()

X0, Y0, X1, Y1 = a.crop
cw, ch = X1 - X0, Y1 - Y0
W = OUT_W
H = int(round(W * ch / cw / 2)) * 2

photo = Image.open(a.photo).convert('RGB')
matte = Image.open(a.matte).convert('L')
rgb = np.asarray(photo.crop((X0, Y0, X1, Y1)).resize((W, H), Image.LANCZOS)).astype(np.float32)
alpha = np.asarray(matte.crop((X0, Y0, X1, Y1)).resize((W, H), Image.LANCZOS)).astype(np.float32) / 255

# ── depth → the crop's pixel grid ────────────────────────────────────────────
dx0, dy0, dside = a.depth_rect
d = np.load(a.depth).astype(np.float32)
d = cv2.resize(d, (dside, dside), interpolation=cv2.INTER_CUBIC)
ys = np.clip(np.arange(Y0, Y1) - dy0, 0, dside - 1)
xs = np.clip(np.arange(X0, X1) - dx0, 0, dside - 1)
depth = cv2.resize(d[np.ix_(ys, xs)], (W, H), interpolation=cv2.INTER_AREA)

# ── mouth: cut the see-through cavity out of the alpha ───────────────────────
hole = np.zeros((H, W), np.float32)
if a.mouth:
    u0, v0, u1, v1 = a.mouth
    box = (slice(int(v0 * H), int(v1 * H)), slice(int(u0 * W), int(u1 * W)))
    lum = rgb[box] @ np.array([0.299, 0.587, 0.114], np.float32)
    dbox = depth[box]
    m = ((lum < 62) & (dbox < np.percentile(dbox, 60))).astype(np.uint8)
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
    lab, n = ndi.label(m)
    if n:
        sizes = ndi.sum(m, lab, range(1, n + 1))
        keep = [i + 1 for i, s in enumerate(sizes) if s >= 0.04 * sizes.max()]
        m = np.isin(lab, keep).astype(np.float32)
    hole[box] = m
    hole = cv2.GaussianBlur(hole, (0, 0), 1.2)

# ── alpha: pull the edge in ~1.5 px so no background fringe survives ─────────
solid = (alpha > 0.5).astype(np.uint8)
solid = cv2.erode(solid, np.ones((3, 3), np.uint8), iterations=1).astype(np.float32)
a_out = np.clip(cv2.GaussianBlur(solid, (0, 0), 1.0) * 1.15 - 0.075, 0, 1) * (1 - hole)

# ── colour: bleed opaque colour outward under the transparent texels ─────────
opaque = a_out > 0.6
idx = ndi.distance_transform_edt(~opaque, return_distances=False, return_indices=True)
bled = rgb[idx[0], idx[1]]
bled = np.where(opaque[..., None], rgb, bled)
rgba = np.dstack([np.clip(bled, 0, 255), a_out * 255]).astype(np.uint8)

# ── height ───────────────────────────────────────────────────────────────────
inside = (alpha > 0.5) & (hole < 0.5)
lo, hi = np.percentile(depth[inside], [2.0, 99.8])
height = np.clip((depth - lo) / (hi - lo), 0, 1)
height *= np.clip(cv2.GaussianBlur((alpha > 0.5).astype(np.float32), (0, 0), 2.5) * 2 - 1, 0, 1)
height *= 1 - np.clip(cv2.GaussianBlur(hole, (0, 0), 1.5) * 1.6, 0, 1)
height = cv2.GaussianBlur(height, (0, 0), 1.6)

# ── signed distance to the silhouette (mouth filled in) ──────────────────────
sil = alpha > 0.5
sd = (ndi.distance_transform_edt(~sil) - ndi.distance_transform_edt(sil)) / H
sdf = np.clip(0.5 + sd / (2 * SDF_RANGE), 0, 1)

soft = cv2.GaussianBlur(sil.astype(np.float32), (0, 0), 0.02 * H)

relief = np.dstack([height, sdf, soft])
relief = cv2.resize(relief, (W // 2, H // 2), interpolation=cv2.INTER_AREA)
relief = (np.clip(relief, 0, 1) * 255 + 0.5).astype(np.uint8)

os.makedirs(a.out, exist_ok=True)
color_path = os.path.join(a.out, f'{a.name}-color.webp')
relief_path = os.path.join(a.out, f'{a.name}-relief.png')
Image.fromarray(rgba, 'RGBA').save(color_path, 'WEBP', quality=88, alpha_quality=95, method=6, exact=True)
Image.fromarray(relief, 'RGB').save(relief_path, 'PNG', optimize=True)
print(f'{color_path}  {W}x{H}  {os.path.getsize(color_path) / 1024:.0f} KB')
print(f'{relief_path}  {W // 2}x{H // 2}  {os.path.getsize(relief_path) / 1024:.0f} KB')
print(f'aspect (w/h) = {W / H:.4f}   height lo/hi = {lo:.3f}/{hi:.3f}')
