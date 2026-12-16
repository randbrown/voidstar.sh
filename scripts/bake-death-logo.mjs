// Bake a logo model for the death_logo quale: glTF → VSM1.
//
//   node scripts/bake-death-logo.mjs <name> <live.glb> [<detail.glb>] [--labels <name>.vsl]
//
// Writes src/assets/qualia/death-logo/<name>-live.vsm (and <name>-detail.vsm
// when a detail mesh is given), plus <name>.json when it doesn't exist yet.
// That's all it takes to add a logo: the quale discovers every *-live.vsm in
// the folder at build time, adds it to its `logo` picker and to auto-phase.
//
// <name>.json (edit it; read here before baking):
//   cut: [[x, y, r], …]   circles cut out of the mesh (e.g. baked orbs that
//                         the quale's live electrons replace)
//   label, order, atom    runtime only — see buildLogoRegistry()
// --labels: a VSL1 region map from scripts/death-logo-labels.py. Its weights
// (lettering / thorn tip / drip / seed + thorn roots) are sampled per vertex
// and drive the quale's per-region animation. Without it the model is static
// apart from the global deformation.
//
// VSM1 is a quantized, GPU-ready layout (int16 positions, int8 normals,
// 16/32-bit indices, optional aux + anchors) the quale uploads without
// decoding — see src/lib/qualia/death-logo-mesh.js. Expected input: one
// triangle mesh, about 2 units wide, centred on the origin, +Y up, front facing
// +Z. Source GLBs are not committed.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readGlbMesh, encodeVsm, parseVsm, parseVsl, sampleLabels, cutCircles, cutCirclesOf,
} from '../src/lib/qualia/death-logo-mesh.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'src/assets/qualia/death-logo');
const args = process.argv.slice(2);
let labelsPath = null;
const li = args.indexOf('--labels');
if (li >= 0) { labelsPath = args[li + 1]; args.splice(li, 2); }
const [name, live, detail] = args;
if (!name || !live || !/^[a-z0-9_]+$/.test(name)) {
  console.error('usage: node scripts/bake-death-logo.mjs <name> <live.glb> [<detail.glb>] [--labels <file.vsl>]');
  console.error('       <name> is lowercase letters, digits and _ (it becomes the logo id)');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

const metaPath = join(outDir, `${name}.json`);
if (!existsSync(metaPath)) {
  writeFileSync(metaPath, JSON.stringify({ label: name.toUpperCase(), order: 100 }, null, 2) + '\n');
  console.log(`wrote ${name}.json — edit it to set the label, order, cut circles and atom rings`);
}
const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
const circles = cutCirclesOf(meta);
const vsl = labelsPath ? parseVsl(ab(readFileSync(labelsPath))) : null;

const jobs = [['live', live]];
if (detail) jobs.push(['detail', detail]);
for (const [tier, path] of jobs) {
  const src = readFileSync(path);
  const mesh = readGlbMesh(ab(src));
  const before = mesh.indices.length / 3;
  mesh.indices = cutCircles(mesh.positions, mesh.indices, circles);
  if (vsl) Object.assign(mesh, sampleLabels(mesh.positions, vsl));
  const bin = encodeVsm(mesh);
  const check = parseVsm(bin);
  writeFileSync(join(outDir, `${name}-${tier}.vsm`), Buffer.from(bin));
  console.log(`${name}-${tier}: ${check.vertexCount} verts, ${check.indexCount / 3} tris`
    + (circles.length ? ` (${before - check.indexCount / 3} cut)` : '')
    + (vsl ? ', labelled' : '')
    + `, ${(src.byteLength / 1048576).toFixed(2)} MB → ${(bin.byteLength / 1048576).toFixed(2)} MB`);
}
