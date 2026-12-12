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
//
// Layout (little-endian, every section 4-byte aligned):
//   0   'VSM1'
//   4   u32 vertexCount
//   8   u32 indexCount
//   12  u32 flags            bit 0: 32-bit indices
//   16  f32 center[3]
//   28  f32 halfExtent[3]
//   40  i16 positions[3·vc]  (+ pad to 4)
//   ..  i8  normals[3·vc]    (+ pad to 4)
//   ..  u16|u32 indices[ic]
//
// We parse the glTF ourselves rather than pull in GLTFLoader: three-host.js
// keeps `three/examples` addons out of the bundle, and this mesh only needs the
// one primitive's POSITION / NORMAL / indices.

const MAGIC = 0x314D5356;   // 'VSM1' read as a little-endian u32
const HEADER_BYTES = 40;
const FLAG_IDX32 = 1;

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
 * @param {{ positions: Float32Array, normals: Float32Array, indices: Uint32Array }} mesh
 * @returns {ArrayBuffer}
 */
export function encodeVsm({ positions, normals, indices }) {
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
  const total = idxOff + ic * (idx32 ? 4 : 2);

  const out = new ArrayBuffer(total);
  const dv = new DataView(out);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, vc, true);
  dv.setUint32(8, ic, true);
  dv.setUint32(12, idx32 ? FLAG_IDX32 : 0, true);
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
  return out;
}

/**
 * Parse a VSM1 binary into typed-array views over the same buffer (no copies).
 * @param {ArrayBuffer} buf
 * @returns {{ vertexCount: number, indexCount: number,
 *             center: [number, number, number], halfExtent: [number, number, number],
 *             positions: Int16Array, normals: Int8Array, indices: Uint16Array | Uint32Array }}
 */
export function parseVsm(buf) {
  if (!(buf instanceof ArrayBuffer) || buf.byteLength < HEADER_BYTES) throw new Error('VSM: too short');
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('VSM: bad magic');
  const vc = dv.getUint32(4, true);
  const ic = dv.getUint32(8, true);
  const idx32 = (dv.getUint32(12, true) & FLAG_IDX32) !== 0;
  const center = [0, 1, 2].map((a) => dv.getFloat32(16 + a * 4, true));
  const halfExtent = [0, 1, 2].map((a) => dv.getFloat32(28 + a * 4, true));
  const posOff = HEADER_BYTES;
  const nrmOff = posOff + align4(vc * 3 * 2);
  const idxOff = nrmOff + align4(vc * 3);
  const expect = idxOff + ic * (idx32 ? 4 : 2);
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
  };
}

/**
 * Build the logo list from the asset folder's files (the quale feeds it
 * `import.meta.glob` maps; the check script feeds it plain objects).
 * A logo exists when `<name>-live.vsm` does; `<name>-detail.vsm` and
 * `<name>.json` ({ label, order, orbs: [[x, y], …] }) are optional.
 * @param {Record<string, string>} vsmUrls  path → URL, for every *.vsm
 * @param {Record<string, any>} metas       path → parsed JSON, for every *.json
 * @returns {{ id: string, label: string, order: number, live: string,
 *             detail: string | null, orbs: number[][] }[]}  sorted by order, then id
 */
export function buildLogoRegistry(vsmUrls, metas) {
  const base = (p) => p.slice(p.lastIndexOf('/') + 1);
  const urlOf = {};
  for (const [path, url] of Object.entries(vsmUrls)) urlOf[base(path)] = url;
  const metaOf = {};
  for (const [path, json] of Object.entries(metas)) metaOf[base(path).replace(/\.json$/, '')] = json;

  const logos = [];
  for (const file of Object.keys(urlOf)) {
    const m = /^([a-z0-9_]+)-live\.vsm$/.exec(file);
    if (!m) continue;
    const id = m[1];
    const meta = metaOf[id] || {};
    const orbs = Array.isArray(meta.orbs)
      ? meta.orbs.filter((o) => Array.isArray(o) && o.length >= 2 && o.every(Number.isFinite)).slice(0, 3)
      : [];
    logos.push({
      id,
      label: typeof meta.label === 'string' && meta.label ? meta.label : id,
      order: Number.isFinite(meta.order) ? meta.order : 100,
      live: urlOf[file],
      detail: urlOf[`${id}-detail.vsm`] || null,
      orbs,
    });
  }
  logos.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return logos;
}
