// Bake a logo model for the death_logo quale: glTF → VSM1.
//
//   node scripts/bake-death-logo.mjs <name> <live.glb> [<detail.glb>]
//
// Writes src/assets/qualia/death-logo/<name>-live.vsm (and <name>-detail.vsm
// when a detail mesh is given), plus <name>.json when it doesn't exist yet.
// That's all it takes to add a logo: the quale discovers every *-live.vsm in
// the folder at build time, adds it to its `logo` picker and to auto-phase.
// Edit <name>.json to set the display label, order and orb positions.
//
// VSM1 is a quantized, GPU-ready layout (int16 positions, int8 normals,
// 16/32-bit indices) the quale uploads without decoding — see
// src/lib/qualia/death-logo-mesh.js. Expected input: one triangle mesh, about
// 2 units wide, centred on the origin, +Y up, front facing +Z (what the art
// pipeline in src/assets/qualia/death-logo/README.md produces). Source GLBs
// are not committed.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGlbMesh, encodeVsm, parseVsm } from '../src/lib/qualia/death-logo-mesh.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'src/assets/qualia/death-logo');
const [name, live, detail] = process.argv.slice(2);
if (!name || !live || !/^[a-z0-9_]+$/.test(name)) {
  console.error('usage: node scripts/bake-death-logo.mjs <name> <live.glb> [<detail.glb>]');
  console.error('       <name> is lowercase letters, digits and _ (it becomes the logo id)');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const jobs = [['live', live]];
if (detail) jobs.push(['detail', detail]);
for (const [tier, path] of jobs) {
  const src = readFileSync(path);
  const mesh = readGlbMesh(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength));
  const bin = encodeVsm(mesh);
  const check = parseVsm(bin);
  writeFileSync(join(outDir, `${name}-${tier}.vsm`), Buffer.from(bin));
  console.log(`${name}-${tier}: ${check.vertexCount} verts, ${check.indexCount / 3} tris, `
    + `${(src.byteLength / 1048576).toFixed(2)} MB → ${(bin.byteLength / 1048576).toFixed(2)} MB`);
}
const meta = join(outDir, `${name}.json`);
if (!existsSync(meta)) {
  writeFileSync(meta, JSON.stringify({ label: name.toUpperCase(), order: 100, orbs: [] }, null, 2) + '\n');
  console.log(`wrote ${name}.json — edit it to set the label, order and orbs`);
}
