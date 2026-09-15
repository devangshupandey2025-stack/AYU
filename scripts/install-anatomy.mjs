#!/usr/bin/env node
/**
 * Install a licensed anatomical model into the scene.
 *
 *   node scripts/install-anatomy.mjs --url <glb-url> --source "<source>" \
 *        --licence "<licence>" --attribution "<required credit>" [--commercial] [--id human-body]
 *
 * The scene will not render a body until this has been run, by design: a
 * procedural humanoid cannot be made to look like a real human, so no placeholder
 * is substituted.
 *
 * The script refuses to install anything it cannot verify as binary glTF, and
 * refuses to record a model with no licence — the provenance file is the record
 * that keeps an unlicensed asset from quietly entering the repository.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]?.replace(/^--/, '');
  if (!key) continue;
  args.set(key, process.argv[i + 1] ?? 'true');
}

const url = args.get('url');
const source = args.get('source');
const licence = args.get('licence');
const attribution = args.get('attribution');
const id = args.get('id') ?? 'human-body';
const commercial = args.has('commercial');

if (!url || !source || !licence || !attribution) {
  console.error(`
Usage:
  node scripts/install-anatomy.mjs --url <glb-url> --source "<source>" \\
       --licence "<licence>" --attribution "<required credit>" [--commercial] [--id human-body]

Refusing to install without --source, --licence and --attribution. An asset whose
licence is unrecorded cannot be shipped.
`);
  process.exit(1);
}

const modelsDir = path.join(process.cwd(), 'models');
const target = path.join(modelsDir, `${id}.glb`);
const provenancePath = path.join(modelsDir, 'anatomy-provenance.json');

console.log(`Downloading ${url}`);
const response = await fetch(url);
if (!response.ok) {
  console.error(`Download failed: HTTP ${response.status}`);
  process.exit(1);
}

const bytes = Buffer.from(await response.arrayBuffer());

// --- verify it really is binary glTF -----------------------------------------
if (bytes.length < 20 || bytes.subarray(0, 4).toString('ascii') !== 'glTF') {
  console.error('Not a binary glTF: the first four bytes are not the "glTF" magic.');
  console.error('A zip, OBJ or FBX needs converting to GLB before it can be installed.');
  process.exit(1);
}

const jsonLength = bytes.readUInt32LE(12);
const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));

const nodeNames = (gltf.nodes ?? []).map((n) => n.name).filter(Boolean);
const meshNames = (gltf.meshes ?? []).map((m) => m.name).filter(Boolean);
const primitives = (gltf.meshes ?? []).reduce((sum, m) => sum + (m.primitives?.length ?? 0), 0);

console.log('\nModel inventory');
console.log(`  ${(bytes.length / 1048576).toFixed(2)} MB`);
console.log(`  scenes ${gltf.scenes?.length ?? 0} | nodes ${nodeNames.length} | meshes ${meshNames.length} | primitives ${primitives}`);
console.log(`  materials ${(gltf.materials ?? []).length} | textures ${(gltf.textures ?? []).length} | animations ${(gltf.animations ?? []).length} | skins ${(gltf.skins ?? []).length}`);
if (meshNames.length) console.log(`  mesh names: ${meshNames.slice(0, 20).join(', ')}`);

// --- sanity-check that it is plausibly a human -------------------------------
const haystack = [...nodeNames, ...meshNames].join(' ').toLowerCase();
const signals = ['body', 'skin', 'head', 'hand', 'foot', 'leg', 'arm', 'torso', 'skeleton', 'bone', 'organ', 'muscle', 'human'];
const matched = signals.filter((s) => haystack.includes(s));
if (matched.length === 0) {
  console.warn(
    '\n  ⚠ No human-ish node or mesh names found. Check this is a full-body model\n' +
      '    before continuing — the layer classifier in src/lib/anatomy/manifest.ts\n' +
      '    matches on these names.',
  );
} else {
  console.log(`  recognised tokens: ${matched.join(', ')}`);
}

fs.mkdirSync(modelsDir, { recursive: true });
fs.writeFileSync(target, bytes);
console.log(`\nWrote ${path.relative(process.cwd(), target)}`);

// --- record provenance --------------------------------------------------------
const provenance = fs.existsSync(provenancePath)
  ? JSON.parse(fs.readFileSync(provenancePath, 'utf8'))
  : { assets: {} };

provenance.assets[id] = {
  file: path.relative(process.cwd(), target).replace(/\\/g, '/'),
  source,
  url,
  licence,
  attribution,
  commercialUse: commercial,
  bytes: bytes.length,
  installedAt: new Date().toISOString(),
  inventory: {
    nodes: nodeNames.length,
    meshes: meshNames.length,
    materials: (gltf.materials ?? []).length,
    animations: (gltf.animations ?? []).length,
  },
};

fs.writeFileSync(provenancePath, `${JSON.stringify(provenance, null, 2)}\n`);
console.log(`Recorded provenance in ${path.relative(process.cwd(), provenancePath)}`);

console.log(`
Next:
  1. Update src/lib/anatomy/manifest.ts — set source, sourceUrl, licence,
     attribution and commercialUse for "${id}".
  2. Update docs/anatomy-sources.md with the same row.
  3. Run: npm run dev  and open /twin
  4. Confirm it reads as a complete human, skull to toe tips, before any further work.
`);
