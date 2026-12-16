// Death Logo mesh codec — the pure half of the death_logo quale (node-testable;
// see scripts/check-qualia-death-logo.mjs).
//
// The quale's geometry ships as a compact, GPU-ready binary ("VSM1") baked from
// the art pipeline's glTF by scripts/bake-death-logo.mjs. Every array in it
// uploads straight to a BufferAttribute with no CPU decode:
//
//   positions  Int16 ×3, normalized: the mesh's bbox mapped to [-1, 1] per axis.
//              The quale rescales with `center` + `halfExtent` (mesh transform),
//              so precision is ~1/32767 of the bbox (≈ 0.03 mm on a 2 m logo).
//   normals    Int8 ×3, normalized: unit normals × 127.
//   indices    Uint16 when every index fits, else Uint32.
//   aux        (optional) Uint8 ×4, normalized: per-vertex region weights
//              [letter, tip, drip, seed] from the 2D labels (see
//              scripts/death-logo-labels.py). The quale animates by region.
//   anchors    (optional) Int16 ×2, normalized like positions x/y: the root
//              of the thorn/drip each vertex belongs to.
//
// Layout (little-endian, every section 4-byte aligned):
//   0   'VSM1'
//   4   u32 vertexCount
//   8   u32 indexCount
//   12  u32 flags            bit 0: 32-bit indices, bit 1: aux + anchors
//   16  f32 center[3]
//   28  f32 halfExtent[3]
//   40  i16 positions[3·vc]  (+ pad to 4)
//   ..  i8  normals[3·vc]    (+ pad to 4)
//   ..  u16|u32 indices[ic]  (+ pad to 4)
//   ..  u8  aux[4·vc]        (flag bit 1)
//   ..  i16 anchors[2·vc]    (flag bit 1)
//
// We parse the glTF ourselves rather than pull in GLTFLoader: three-host.js
// keeps `three/examples` addons out of the bundle, and this mesh only needs the
// one primitive's POSITION / NORMAL / indices.

const MAGIC = 0x314D5356;   // 'VSM1' read as a little-endian u32
const HEADER_BYTES = 40;
const FLAG_IDX32 = 1;
const FLAG_AUX = 2;

const align4 = (n) => (n + 3) & ~3;

// glTF accessor componentType → typed-array constructor.
const COMPONENT = {
  5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array,
};
const TYPE_SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/**
 * Read the first mesh primitive's positions, normals and indices out of a GLB.
 * Only what the art pipeline emits is supported: plain (non-Draco, non-meshopt)
 * buffers, tightly packed accessors, triangles.
 * @param {ArrayBuffer} buf
 * @returns {{ positions: Float32Array, normals: Float32Array, indices: Uint32Array }}
 */
export function readGlbMesh(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('not a GLB (bad magic)');
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4E4F534A) throw new Error('GLB: first chunk is not JSON');
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const binHeader = 20 + jsonLen;
  if (dv.getUint32(binHeader + 4, true) !== 0x004E4942) throw new Error('GLB: missing BIN chunk');
  const binStart = binHeader + 8;

  const prim = json.meshes?.[0]?.primitives?.[0];
  if (!prim) throw new Error('GLB: no mesh primitive');
  if (prim.extensions) throw new Error('GLB: compressed primitives are not supported');
  if (prim.mode !== undefined && prim.mode !== 4) throw new Error('GLB: only triangle lists are supported');

  const read = (idx) => {
    const acc = json.accessors[idx];
    const view = json.bufferViews[acc.bufferView];
    const Ctor = COMPONENT[acc.componentType];
    const n = acc.count * TYPE_SIZE[acc.type];
    if (!Ctor) throw new Error(`GLB: unsupported componentType ${acc.componentType}`);
    if (view.byteStride && view.byteStride !== Ctor.BYTES_PER_ELEMENT * TYPE_SIZE[acc.type]) {
      throw new Error('GLB: interleaved buffers are not supported');
    }
    const off = binStart + (view.byteOffset || 0) + (acc.byteOffset || 0);
    // slice() → an aligned copy, whatever the source offset was.
    return new Ctor(buf.slice(off, off + n * Ctor.BYTES_PER_ELEMENT));
  };

  const positions = read(prim.attributes.POSITION);
  if (prim.attributes.NORMAL === undefined) throw new Error('GLB: mesh has no normals');
  const normals = read(prim.attributes.NORMAL);
  const vc = positions.length / 3;
  const indices = prim.indices !== undefined
    ? Uint32Array.from(read(prim.indices))
    : Uint32Array.from({ length: vc }, (_, i) => i);
  return { positions, normals, indices };
}

/**
 * Quantize a float mesh into the VSM1 binary.
 * @param {{ positions: Float32Array, normals: Float32Array, indices: Uint32Array,
 *           aux?: Uint8Array, anchors?: Float32Array }} mesh
 *   aux: 4 bytes per vertex; anchors: mesh-space x,y per vertex.
 * @returns {ArrayBuffer}
 */
export function encodeVsm({ positions, normals, indices, aux, anchors }) {
  const vc = positions.length / 3;
  const ic = indices.length;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const a = i % 3, v = positions[i];
    if (v < min[a]) min[a] = v;
    if (v > max[a]) max[a] = v;
  }
  const center = [0, 1, 2].map((a) => (min[a] + max[a]) / 2);
  const half = [0, 1, 2].map((a) => Math.max(1e-6, (max[a] - min[a]) / 2));

  let maxIndex = 0;
  for (let i = 0; i < ic; i++) if (indices[i] > maxIndex) maxIndex = indices[i];
  const idx32 = maxIndex > 0xFFFF;

  const posOff = HEADER_BYTES;
  const nrmOff = posOff + align4(vc * 3 * 2);
  const idxOff = nrmOff + align4(vc * 3);
  const hasAux = !!(aux && anchors);
  if (hasAux && (aux.length !== vc * 4 || anchors.length !== vc * 2)) throw new Error('VSM: aux/anchors size mismatch');
  const auxOff = idxOff + align4(ic * (idx32 ? 4 : 2));
  const ancOff = auxOff + vc * 4;
  const total = hasAux ? ancOff + vc * 4 : idxOff + ic * (idx32 ? 4 : 2);

  const out = new ArrayBuffer(total);
  const dv = new DataView(out);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, vc, true);
  dv.setUint32(8, ic, true);
  dv.setUint32(12, (idx32 ? FLAG_IDX32 : 0) | (hasAux ? FLAG_AUX : 0), true);
  for (let a = 0; a < 3; a++) {
    dv.setFloat32(16 + a * 4, center[a], true);
    dv.setFloat32(28 + a * 4, half[a], true);
  }

  const pos = new Int16Array(out, posOff, vc * 3);
  for (let i = 0; i < pos.length; i++) {
    const a = i % 3;
    const t = (positions[i] - center[a]) / half[a];
    pos[i] = Math.round(Math.max(-1, Math.min(1, t)) * 32767);
  }
  const nrm = new Int8Array(out, nrmOff, vc * 3);
  for (let v = 0; v < vc; v++) {
    const x = normals[v * 3], y = normals[v * 3 + 1], z = normals[v * 3 + 2];
    const len = Math.hypot(x, y, z) || 1;
    nrm[v * 3]     = Math.round((x / len) * 127);
    nrm[v * 3 + 1] = Math.round((y / len) * 127);
    nrm[v * 3 + 2] = Math.round((z / len) * 127);
  }
  const idx = idx32 ? new Uint32Array(out, idxOff, ic) : new Uint16Array(out, idxOff, ic);
  idx.set(indices);
  if (hasAux) {
    new Uint8Array(out, auxOff, vc * 4).set(aux);
    const anc = new Int16Array(out, ancOff, vc * 2);
    for (let i = 0; i < anc.length; i++) {
      const a = i % 2;
      const t = (anchors[i] - center[a]) / half[a];
      anc[i] = Math.round(Math.max(-1, Math.min(1, t)) * 32767);
    }
  }
  return out;
}

/**
 * Parse a VSM1 binary into typed-array views over the same buffer (no copies).
 * @param {ArrayBuffer} buf
 * @returns {{ vertexCount: number, indexCount: number,
 *             center: [number, number, number], halfExtent: [number, number, number],
 *             positions: Int16Array, normals: Int8Array, indices: Uint16Array | Uint32Array,
 *             aux: Uint8Array | null, anchors: Int16Array | null }}
 */
export function parseVsm(buf) {
  if (!(buf instanceof ArrayBuffer) || buf.byteLength < HEADER_BYTES) throw new Error('VSM: too short');
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('VSM: bad magic');
  const vc = dv.getUint32(4, true);
  const ic = dv.getUint32(8, true);
  const flags = dv.getUint32(12, true);
  const idx32 = (flags & FLAG_IDX32) !== 0;
  const hasAux = (flags & FLAG_AUX) !== 0;
  const center = [0, 1, 2].map((a) => dv.getFloat32(16 + a * 4, true));
  const halfExtent = [0, 1, 2].map((a) => dv.getFloat32(28 + a * 4, true));
  const posOff = HEADER_BYTES;
  const nrmOff = posOff + align4(vc * 3 * 2);
  const idxOff = nrmOff + align4(vc * 3);
  const auxOff = idxOff + align4(ic * (idx32 ? 4 : 2));
  const ancOff = auxOff + vc * 4;
  const expect = hasAux ? ancOff + vc * 4 : idxOff + ic * (idx32 ? 4 : 2);
  if (buf.byteLength !== expect) throw new Error(`VSM: size ${buf.byteLength}, expected ${expect}`);
  if (ic % 3 !== 0) throw new Error('VSM: index count is not a multiple of 3');
  return {
    vertexCount: vc,
    indexCount: ic,
    center,
    halfExtent,
    positions: new Int16Array(buf, posOff, vc * 3),
    normals: new Int8Array(buf, nrmOff, vc * 3),
    indices: idx32 ? new Uint32Array(buf, idxOff, ic) : new Uint16Array(buf, idxOff, ic),
    aux: hasAux ? new Uint8Array(buf, auxOff, vc * 4) : null,
    anchors: hasAux ? new Int16Array(buf, ancOff, vc * 2) : null,
  };
}

/**
 * Build the logo list from the asset folder's files (the quale feeds it
 * `import.meta.glob` maps; the check script feeds it plain objects).
 * A logo exists when `<name>-live.vsm` does; `<name>-detail.vsm` and
 * `<name>.json` are optional. JSON fields:
 *   label, order          picker text and sort key (lower first)
 *   cut: [[x, y, r], …]   circles removed from the mesh at bake time (e.g. a
 *                         baked orb's core); the quale lights each one as an
 *                         empty electron socket
 *   atom: { center: [x, y], radii: [a, b] }
 *                         where the live orbit rings sit (mesh units);
 *                         defaults to a ring around the whole mesh
 * @param {Record<string, string>} vsmUrls  path → URL, for every *.vsm
 * @param {Record<string, any>} metas       path → parsed JSON, for every *.json
 * @returns {{ id: string, label: string, order: number, live: string,
 *             detail: string | null, atom: { center: number[], radii: number[] } | null,
 *             sockets: { x: number, y: number, r: number }[] }[]}
 */
export function buildLogoRegistry(vsmUrls, metas) {
  const base = (p) => p.slice(p.lastIndexOf('/') + 1);
  const urlOf = {};
  for (const [path, url] of Object.entries(vsmUrls)) urlOf[base(path)] = url;
  const metaOf = {};
  for (const [path, json] of Object.entries(metas)) metaOf[base(path).replace(/\.json$/, '')] = json;
  const pair = (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);

  const logos = [];
  for (const file of Object.keys(urlOf)) {
    const m = /^([a-z0-9_]+)-live\.vsm$/.exec(file);
    if (!m) continue;
    const id = m[1];
    const meta = metaOf[id] || {};
    const atom = meta.atom && pair(meta.atom.center) && pair(meta.atom.radii)
      ? { center: meta.atom.center, radii: meta.atom.radii } : null;
    logos.push({
      id,
      label: typeof meta.label === 'string' && meta.label ? meta.label : id,
      order: Number.isFinite(meta.order) ? meta.order : 100,
      live: urlOf[file],
      detail: urlOf[`${id}-detail.vsm`] || null,
      atom,
      sockets: cutCirclesOf(meta),
    });
  }
  logos.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return logos;
}

/** Bake-time circles from a logo's JSON `cut` field. */
export function cutCirclesOf(meta) {
  return (Array.isArray(meta?.cut) ? meta.cut : [])
    .filter((c) => Array.isArray(c) && c.length === 3 && c.every(Number.isFinite) && c[2] > 0)
    .map(([x, y, r]) => ({ x, y, r }));
}

/**
 * Parse a VSL1 label map (scripts/death-logo-labels.py).
 * @param {ArrayBuffer} buf
 */
export function parseVsl(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x314C5356) throw new Error('VSL: bad magic');   // 'VSL1'
  const w = dv.getUint32(4, true), h = dv.getUint32(8, true);
  const extent = [0, 1, 2, 3].map((i) => dv.getFloat32(12 + i * 4, true));   // x0, x1, y0, y1
  const chanOff = 28, offOff = chanOff + w * h * 4;
  if (buf.byteLength !== offOff + w * h * 4) throw new Error('VSL: size mismatch');
  return {
    w, h, extent,
    chan: new Uint8Array(buf, chanOff, w * h * 4),
    off: new Int16Array(buf.slice(offOff)),
  };
}

/**
 * Per-vertex aux bytes + anchor points from a label map (nearest pixel).
 * @param {Float32Array} positions  mesh-space xyz
 * @param {ReturnType<typeof parseVsl>} vsl
 * @returns {{ aux: Uint8Array, anchors: Float32Array }}
 */
export function sampleLabels(positions, vsl) {
  const { w, h, extent: [x0, x1, y0, y1], chan, off } = vsl;
  const vc = positions.length / 3;
  const aux = new Uint8Array(vc * 4);
  const anchors = new Float32Array(vc * 2);
  const sx = (x1 - x0) / w, sy = (y1 - y0) / h;   // mesh units per pixel
  for (let v = 0; v < vc; v++) {
    const x = positions[v * 3], y = positions[v * 3 + 1];
    const px = Math.min(w - 1, Math.max(0, Math.floor((x - x0) / sx)));
    const py = Math.min(h - 1, Math.max(0, Math.floor((y - y0) / sy)));
    const i = py * w + px;
    aux.set(chan.subarray(i * 4, i * 4 + 4), v * 4);
    anchors[v * 2] = x - off[i * 2] * sx;
    anchors[v * 2 + 1] = y - off[i * 2 + 1] * sy;
  }
  return { aux, anchors };
}

/**
 * Drop triangles whose centroid lies inside any circle (mesh x/y), e.g. the
 * baked orbs that live electrons replace. Unreferenced vertices are kept
 * (cheap, and indices stay valid).
 * @param {Float32Array} positions
 * @param {Uint32Array} indices
 * @param {{ x: number, y: number, r: number }[]} circles
 * @returns {Uint32Array}
 */
export function cutCircles(positions, indices, circles) {
  if (!circles.length) return indices;
  const keep = [];
  for (let t = 0; t < indices.length; t += 3) {
    let cx = 0, cy = 0;
    for (let k = 0; k < 3; k++) { cx += positions[indices[t + k] * 3]; cy += positions[indices[t + k] * 3 + 1]; }
    cx /= 3; cy /= 3;
    if (!circles.some((c) => (cx - c.x) ** 2 + (cy - c.y) ** 2 < c.r * c.r)) keep.push(indices[t], indices[t + 1], indices[t + 2]);
  }
  return Uint32Array.from(keep);
}
