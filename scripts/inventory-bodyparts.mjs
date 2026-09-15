#!/usr/bin/env node
/**
 * Inventory a BodyParts3D archive before building anything from it.
 *
 * Answers the question that gates the whole pipeline: does this dataset contain a
 * skin surface, hands and feet — i.e. can it produce a body that reads as human —
 * or is it organs, skeleton and vessels only?
 *
 *   node scripts/inventory-bodyparts.mjs <archive.zip> [--extract <dir>]
 *
 * Structures are named by FMA id in the mesh filenames, so the human-readable
 * names come from the accompanying ontology files (`*_element_parts.txt`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import process from 'node:process';

const archive = process.argv[2];
if (!archive || !fs.existsSync(archive)) {
  console.error('Usage: node scripts/inventory-bodyparts.mjs <archive.zip> [--extract <dir>]');
  process.exit(1);
}

const extractIndex = process.argv.indexOf('--extract');
const extractDir = extractIndex > -1 ? process.argv[extractIndex + 1] : null;

console.log(`archive: ${archive}`);
console.log(`size: ${(fs.statSync(archive).size / 1048576).toFixed(1)} MB\n`);

// List entries via the zip central directory (works on Windows without unzip).
function listEntries(zipPath) {
  const script = `
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $z = [System.IO.Compression.ZipFile]::OpenRead('${zipPath.replace(/'/g, "''")}')
    $z.Entries | ForEach-Object { "{0}|{1}" -f $_.FullName, $_.Length }
    $z.Dispose()
  `;
  const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      // '|' is not legal in a Windows filename, so it is a safe separator.
      const [name, size] = line.split('|');
      return { name, size: Number(size) || 0 };
    });
}

const entries = listEntries(archive);
console.log(`entries: ${entries.length}`);

const byExtension = new Map();
for (const entry of entries) {
  const ext = path.extname(entry.name).toLowerCase() || '(none)';
  byExtension.set(ext, (byExtension.get(ext) ?? 0) + 1);
}
console.log('\nby extension:');
for (const [ext, count] of [...byExtension.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
  console.log(`  ${ext}  x${count}`);
}

console.log('\nsample entries:');
for (const entry of entries.slice(0, 8)) console.log(`  ${entry.name}  ${(entry.size / 1024).toFixed(0)}KB`);

// --- the gating question ------------------------------------------------------
const meshEntries = entries.filter((e) => /\.obj$/i.test(e.name));
const haystack = meshEntries.map((e) => e.name.toLowerCase()).join(' ');

const CHECKS = [
  ['skin surface', /skin|integument|cutaneous|surface|epidermis|dermis|body_surface/i],
  ['hands', /hand|manus|carpal|metacarpal|palmar|digit/i],
  ['feet', /foot|pes|tarsal|metatarsal|plantar|toe|hallux/i],
  ['fingers', /finger|phalan|pollex|index|digiti/i],
  ['head / face', /head|skull|cranium|face|facial|mandible|maxilla|orbit/i],
  ['skeleton', /bone|skeleton|femur|tibia|humerus|vertebra|rib|pelvis|sternum/i],
  ['muscles', /muscle|musculus/i],
  ['major vessels', /artery|arteria|vein|vena|aorta|carotid|femoral|vena_cava/i],
  ['organs', /heart|lung|liver|kidney|brain|stomach|intestine|spleen|pancreas/i],
];

console.log('\n=== coverage check (mesh filenames) ===');
const verdict = [];
for (const [label, pattern] of CHECKS) {
  const hits = meshEntries.filter((e) => pattern.test(e.name)).length;
  verdict.push({ label, hits });
  console.log(`  ${label.padEnd(16)} ${hits === 0 ? 'NONE' : `${hits} meshes`}`);
}

const hasSkin = verdict.find((v) => v.label === 'skin surface').hits > 0;
console.log(
  `\n${hasSkin
    ? 'VERDICT: a skin surface appears to be present — this dataset can produce a body that reads as human.'
    : 'VERDICT: NO skin surface mesh found. This dataset is organs, skeleton, muscles and vessels.\n         It gives excellent anatomy for the vascular work but will NOT produce a human\n         silhouette. It needs pairing with a body surface from elsewhere to pass the\n         "looks like a complete human being" gate.'}`,
);

// BodyParts3D names meshes by FMA id; without the ontology file the filenames above
// are the only signal. Note whether the ontology shipped with the archive.
const ontology = entries.filter((e) => /element_parts\.txt$/i.test(e.name));
console.log(
  ontology.length
    ? `\nontology files present: ${ontology.map((e) => e.name).join(', ')} — use these to map FMA ids to readable names.`
    : '\nno *_element_parts.txt in the archive — fetch it separately to resolve FMA ids to names.',
);

if (extractDir) {
  fs.mkdirSync(extractDir, { recursive: true });
  console.log(`\nextracting to ${extractDir} ...`);
  execFileSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command',
      `Expand-Archive -LiteralPath '${archive.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`],
    { stdio: 'inherit' },
  );
  console.log('extracted.');
}
