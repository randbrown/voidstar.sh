"""Region labels for a death_logo model, from its 2D source art.

    pip install numpy scipy pillow
    python scripts/death-logo-labels.py art.png out.vsl \
        --extent X0 X1 Y0 Y1 --letters PX0 PY0 PX1 PY1 [--lo 0.40 --hi 0.55]

Writes a VSL1 label map that `node scripts/bake-death-logo.mjs` samples per
vertex (pass it with --labels). The quale animates the model by region with
soft weights, so parts bend instead of tearing at the welds:

  letter  0..1  thick strokes inside the lettering box (throb on the bass)
  tip     0..1  how far out along a thorn/drip a point is, from 0 where it
                leaves a thick trunk to 1 at the tip (thorns sprout on kicks)
  drip    0..1  tip weight for downward-hanging strands (drips stretch)
  seed    0..1  random per trunk anchor, so each thorn moves as one piece
  anchor  dx,dy pixel offset to the nearest trunk point (the thorn's root)

--extent maps the image into mesh units: mesh x at the image's left and right
edges, mesh y at its top and bottom. --letters is the lettering box in image
pixels. --lo/--hi are the hysteresis thresholds (0..1 brightness): strokes
start at --hi and grow through anything above --lo, which keeps faint nebula
texture out.

VSL1 layout (little-endian): 'VSL1', u32 w, u32 h, f32 x0, x1, y0, y1,
then u8 [letter, tip, drip, seed] × w·h, then i16 [dx, dy] × w·h.
"""
import argparse
import struct

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ap = argparse.ArgumentParser()
ap.add_argument('source')
ap.add_argument('output')
ap.add_argument('--extent', type=float, nargs=4, required=True, metavar=('X0', 'X1', 'Y0', 'Y1'))
ap.add_argument('--letters', type=float, nargs=4, required=True, metavar=('PX0', 'PY0', 'PX1', 'PY1'))
ap.add_argument('--lo', type=float, default=0.40)
ap.add_argument('--hi', type=float, default=0.55)
ap.add_argument('--width', type=int, default=768)
a = ap.parse_args()

im = Image.open(a.source).convert('L')
k = a.width / im.width
w, h = a.width, round(im.height * k)
g = np.asarray(im.resize((w, h), Image.LANCZOS), np.float32) / 255
mask = ndi.binary_propagation(g > a.hi, mask=g > a.lo)

d = ndi.distance_transform_edt(mask)
R = ndi.maximum_filter(d, size=7) * mask                       # local stroke radius
# Trunks: the thickest ~third of stroke pixels, cleaned of specks.
thr = np.percentile(R[mask], 66)
trunk = ndi.binary_opening(mask & (R >= thr), iterations=1)
lab, n = ndi.label(trunk)
cnt = np.bincount(lab.ravel()); cnt[0] = 0
trunk = cnt[lab] >= 40

# Distance to (and nearest point of) the trunks, for every pixel.
dist, (iy, ix) = ndi.distance_transform_edt(~trunk, return_indices=True)
reach = max(8.0, 0.06 * w)                                     # tip length scale
tip = np.clip(dist / reach, 0, 1) * mask
tip = ndi.gaussian_filter(tip, 1.0)

yy, xx = np.mgrid[0:h, 0:w]
dx = (xx - ix).astype(np.float32)
dy = (yy - iy).astype(np.float32)
ln = np.sqrt(dx * dx + dy * dy) + 1e-6
down = np.clip((dy / ln - 0.6) / 0.4, 0, 1)                    # image y grows downward
drip = tip * down

px0, py0, px1, py1 = (v * k for v in a.letters)
inbox = (xx >= px0) & (xx <= px1) & (yy >= py0) & (yy <= py1)
letter = ndi.gaussian_filter((trunk & inbox).astype(np.float32), 0.012 * w)
letter = np.clip(letter / max(letter.max(), 1e-6) * 1.6, 0, 1)

# One seed per trunk anchor cell, so a whole thorn shares its phase.
cell = (ix // 6).astype(np.uint64) * 7919 + (iy // 6).astype(np.uint64) * 104729
seed = ((cell * np.uint64(2654435761)) % np.uint64(4294967296)).astype(np.float64) / 4294967296.0

u8 = lambda v: np.clip(np.round(v * 255), 0, 255).astype(np.uint8)
chan = np.stack([u8(letter), u8(tip), u8(drip), u8(seed)], -1)
off = np.stack([np.clip(dx, -32767, 32767), np.clip(dy, -32767, 32767)], -1).astype('<i2')
with open(a.output, 'wb') as f:
    f.write(b'VSL1' + struct.pack('<II4f', w, h, *a.extent))
    f.write(chan.tobytes())
    f.write(off.tobytes())
print(a.output, f'{w}x{h}', 'trunk px', int(trunk.sum()), 'tip>0.5', int((tip > 0.5).sum()),
      'drip>0.5', int((drip > 0.5).sum()), 'letter>0.5', int((letter > 0.5).sum()))
