"""Turn 2D logo art into a rounded 3D relief mesh (GLB) for the death_logo quale.

    pip install numpy scipy scikit-image trimesh fast-simplification pillow
    python scripts/death-logo-relief.py art.png live.glb 640 100000
    python scripts/death-logo-relief.py art.png detail.glb 1024 400000
    node scripts/bake-death-logo.mjs <name> live.glb detail.glb

Args: source image, output GLB, working width in px, target triangle count.
Expects light strokes on a dark background. Output is ~2.4 units wide,
centred, +Y up, front facing +Z.

How: threshold with hysteresis (faint strands survive only when connected to
bright ones) and drop specks; a signed distance field gives every stroke a
round cross-section (z extent ∝ local stroke radius) and marching cubes meshes
it, so the holes are real empty space. Then a depth layer pulls the thick
cores (lettering, orbit loops, orbs) forward and pushes the spiky periphery
back, with a gentle bulge, so the logo has parallax when the camera moves.
Finally quadric decimation down to the target count.
"""
import sys, numpy as np, trimesh, fast_simplification
from PIL import Image
from scipy import ndimage as ndi
from skimage.measure import marching_cubes
src, out, width, target = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
im = Image.open(src).convert('L')
H = round(im.height * width / im.width)
g = np.asarray(im.resize((width, H), Image.LANCZOS), np.float32) / 255
mask = ndi.binary_propagation(g > 0.55, mask=g > 0.40)
lab, n = ndi.label(mask, np.ones((3, 3)))
cnt = np.bincount(lab.ravel()); cnt[0] = 0
mask = cnt[lab] >= max(6, width // 100)
P = 3; mask = np.pad(mask, P); h, w = mask.shape
d = ndi.distance_transform_edt(mask) - ndi.distance_transform_edt(~mask)
inside = np.maximum(d, 0)
R = np.maximum(ndi.maximum_filter(inside, size=9), 0.9)          # local stroke radius
zs = np.arange(-1.0, 1.0001, 0.08) * (inside.max() + 1)
vol = np.empty((len(zs), h, w), np.float32)
for k, z in enumerate(zs):
    vol[k] = d - (z * z) / R                                     # round cross-section
verts, faces, _, _ = marching_cubes(vol, 0, spacing=(zs[1] - zs[0], 1, 1), allow_degenerate=False)
s = 2.4 / (w - 2 * P)
x = (verts[:, 2] - (w - 1) / 2) * s
y = ((h - 1) / 2 - verts[:, 1]) * s
z = (verts[:, 0] + zs[0]) * s * 1.1
# depth layering from the prototype: thick cores (letters, loops, orbs) forward,
# spiky periphery back, whole shield gently bulged.
core = ndi.gaussian_filter((inside > 2.5 * width / 1024).astype(np.float32), 35 * width / 1024)
yy, xx = np.mgrid[0:h, 0:w]
r = np.sqrt(((xx - w / 2) / (w / 2)) ** 2 + ((yy - h / 2) / (h / 2)) ** 2)
layer = ndi.gaussian_filter(np.clip(0.55 * (1 - r) + 0.6 * core / core.max(), 0, 1), 4 * width / 1024)
layer /= layer.max()
lv = ndi.map_coordinates(layer, [verts[:, 1], verts[:, 2]], order=1)
z = z + lv * 0.32 - 0.16 * (x * x / 1.44 + y * y)
m = trimesh.Trimesh(np.column_stack([x, y, z]), faces, process=True)
if m.volume < 0: m.invert()
print('raw', len(m.faces))
if len(m.faces) > target:
    v2, f2 = fast_simplification.simplify(m.vertices.astype(np.float32), m.faces.astype(np.int32), target_count=target)
    m = trimesh.Trimesh(v2, f2, process=True)
    if m.volume < 0: m.invert()
sc = trimesh.Scene(); sc.add_geometry(m, geom_name='Void_Filaments', node_name='Void_Filaments')
open(out, 'wb').write(trimesh.exchange.gltf.export_glb(sc, include_normals=True))
print(out, len(m.vertices), len(m.faces), m.bounds.round(3).tolist())
