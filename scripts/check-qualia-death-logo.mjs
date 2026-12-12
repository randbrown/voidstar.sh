// Checks for the death_logo quale's mesh codec + logo registry
// (src/lib/qualia/death-logo-mesh.js) and the committed models.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeVsm, parseVsm, buildLogoRegistry } from '../src/lib/qualia/death-logo-mesh.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'src/assets/qualia/death-logo');

// ── round-trip a small mesh ──
{
  const positions = new Float32Array([-1, -0.5, 0.1,  1, -0.5, -0.2,  0, 0.75, 0.3]);
  const normals = new Float32Array([0, 0, 2,  0, 0.6, 0.8,  1, 0, 0]);
  const indices = new Uint32Array([0, 1, 2]);
  const vsm = parseVsm(encodeVsm({ positions, normals, indices }));
  assert.equal(vsm.vertexCount, 3);
  assert.equal(vsm.indexCount, 3);
  assert.ok(vsm.indices instanceof Uint16Array, 'small meshes use 16-bit indices');
  for (let i = 0; i < 9; i++) {
    const a = i % 3;
    const back = vsm.center[a] + (vsm.positions[i] / 32767) * vsm.halfExtent[a];
    assert.ok(Math.abs(back - positions[i]) < 1e-4, `position ${i} round-trips`);
  }
  assert.deepEqual([...vsm.normals.slice(0, 3)], [0, 0, 127], 'normals are renormalized');
  assert.deepEqual([...vsm.indices], [0, 1, 2]);
}

// ── 32-bit indices when needed ──
{
  const n = 70000;
  const positions = new Float32Array(n * 3).map((_, i) => (i % 7) - 3);
  const normals = new Float32Array(n * 3).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0));
  const indices = new Uint32Array([0, 1, n - 1]);
  const vsm = parseVsm(encodeVsm({ positions, normals, indices }));
  assert.ok(vsm.indices instanceof Uint32Array);
  assert.equal(vsm.indices[2], n - 1);
}

// ── corrupt input is rejected ──
assert.throws(() => parseVsm(new ArrayBuffer(8)), /too short/);
assert.throws(() => parseVsm(new ArrayBuffer(64)), /bad magic/);

// ── registry ──
{
  const logos = buildLogoRegistry(
    { '/x/b-live.vsm': 'u:b', '/x/a-live.vsm': 'u:a', '/x/a-detail.vsm': 'u:ad', '/x/stray.vsm': 'u:s' },
    { '/x/a.json': { label: 'A!', order: 5, orbs: [[0, 0], [1, 'x'], [2, 2]] }, '/x/b.json': { order: 1 } },
  );
  assert.deepEqual(logos.map((l) => l.id), ['b', 'a'], 'sorted by order');
  assert.equal(logos[1].label, 'A!');
  assert.equal(logos[1].detail, 'u:ad');
  assert.equal(logos[0].detail, null);
  assert.equal(logos[0].label, 'b', 'label falls back to the id');
  assert.deepEqual(logos[1].orbs, [[0, 0], [2, 2]], 'malformed orbs dropped');
}

// ── every committed model parses ──
const files = readdirSync(dir);
const vsmFiles = files.filter((f) => f.endsWith('.vsm'));
const metas = Object.fromEntries(files.filter((f) => f.endsWith('.json'))
  .map((f) => [f, JSON.parse(readFileSync(join(dir, f), 'utf8'))]));
const logos = buildLogoRegistry(Object.fromEntries(vsmFiles.map((f) => [f, f])), metas);
assert.ok(logos.some((l) => l.id === 'voidstar'), 'the voidstar logo is present');
for (const f of vsmFiles) {
  const b = readFileSync(join(dir, f));
  const vsm = parseVsm(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  for (let i = 0; i < vsm.indexCount; i++) {
    if (vsm.indices[i] >= vsm.vertexCount) throw new Error(`${f}: index ${i} out of range`);
  }
  if (f.endsWith('-live.vsm')) {
    assert.ok(vsm.indexCount / 3 <= 150000, `${f}: live mesh should stay ≤ 150k triangles`);
  }
}

console.log(`death_logo: codec + registry ok, ${logos.length} logo(s), ${vsmFiles.length} model file(s)`);
