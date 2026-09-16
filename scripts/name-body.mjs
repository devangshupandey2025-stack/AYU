#!/usr/bin/env node
/**
 * Give the body model's meshes their real anatomical names.
 *
 * The meshes in `human-body.glb` come out of BodyParts3D named only by element
 * id — every bone is literally `bone organ [FJ3152]`. That is fine for rendering
 * and useless for anything that has to reason about a specific bone: you cannot
 * offer "show me the artery supplying this" when you cannot tell a femur from a
 * vertebra.
 *
 * This rewrites each node name to `<Anatomical name> [FJxxxx]` and records the
 * source ids in `extras`, using the IS-A ontology that ships with the archive.
 *
 *   node scripts/name-body.mjs models/human-body.glb <isa_element_parts.txt>
 *
 * The rewrite is name-only: no geometry, transform or material is touched, and
 * running it twice produces the same result, because every name is regenerated
 * from the element id rather than from whatever name is currently present.
 *
 * BodyParts3D — BodyParts3D, (c) The Database Center for Life Science, licensed
 * under CC BY-SA 2.1 Japan. See docs/anatomy-sources.md.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const [glbPath, ontologyPath] = process.argv.slice(2);

if (!glbPath || !ontologyPath) {
  console.error('Usage: node scripts/name-body.mjs <human-body.glb> <isa_element_parts.txt>');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Ontology
// ---------------------------------------------------------------------------

/**
 * The ontology lists every ancestor of a concept, so one element id yields many
 * rows — "bone organ", "flat bone", "hip bone", "right hip bone", "organ". Pick
 * the wrong one and a bone is silently mislabelled, which is worse than leaving
 * it unnamed, so the rule is explicit.
 */
const CLASS_TERMS = [
  /^organ$/i,
  /\borgan\b/i,
  /anatomical (entity|structure)/i,
  /physical anatomical entity/i,
  /material anatomical entity/i,
  /^bone organ$/i,
  /^(flat|long|short|irregular|sesamoid|cartilaginous|membranous|pneumatized) bone$/i,
  /cardinal organ part/i,
  /organ (region|zone)/i,
  /^structure$/i,
  /^region$/i,
  /^zone$/i,
  /^segment/i,
  /^part of/i,
  /^set of/i,
];

function loadOntology(file) {
  const byElement = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('concept id')) continue;
    const [fma, name, element] = line.split('\t');
    if (!fma || !name || !element) continue;
    if (!byElement.has(element)) byElement.set(element, []);
    byElement.get(element).push({ fma, name });
  }
  return byElement;
}

function resolveName(rows) {
  if (!rows) return null;
  const specific = rows.filter((row) => !CLASS_TERMS.some((re) => re.test(row.name)));
  if (specific.length === 0) return null;

  // Most words wins, then longest: "right hip bone" over "hip bone".
  const best = specific.sort(
    (a, b) =>
      b.name.split(/\s+/).length - a.name.split(/\s+/).length ||
      b.name.length - a.name.length ||
      a.fma.localeCompare(b.fma),
  )[0];

  return { name: best.name, fma: best.fma };
}

// ---------------------------------------------------------------------------
// GLB
// ---------------------------------------------------------------------------

function readGlb(file) {
  const buffer = fs.readFileSync(file);
  if (buffer.toString('ascii', 0, 4) !== 'glTF') throw new Error('not a binary glTF');

  const chunks = [];
  let offset = 12;
  while (offset < buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    chunks.push({ type, data: buffer.subarray(offset + 8, offset + 8 + length) });
    offset += 8 + length;
  }

  const jsonChunk = chunks.find((chunk) => chunk.type === 'JSON');
  const binChunk = chunks.find((chunk) => chunk.type === 'BIN\0');
  return { json: JSON.parse(jsonChunk.data.toString('utf8')), bin: binChunk?.data ?? null };
}

function writeGlb(file, json, bin) {
  const jsonData = Buffer.from(JSON.stringify(json), 'utf8');
  // The spec requires each chunk to be padded to a 4-byte boundary: JSON with
  // spaces, BIN with zeros.
  const jsonPad = (4 - (jsonData.length % 4)) % 4;
  const paddedJson = Buffer.concat([jsonData, Buffer.alloc(jsonPad, 0x20)]);

  const chunks = [];
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(paddedJson.length, 0);
  jsonHeader.write('JSON', 4, 'ascii');
  chunks.push(jsonHeader, paddedJson);

  if (bin) {
    const binPad = (4 - (bin.length % 4)) % 4;
    const paddedBin = Buffer.concat([bin, Buffer.alloc(binPad, 0)]);
    const binHeader = Buffer.alloc(8);
    binHeader.writeUInt32LE(paddedBin.length, 0);
    binHeader.write('BIN\0', 4, 'ascii');
    chunks.push(binHeader, paddedBin);
  }

  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + body.length, 8);

  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, Buffer.concat([header, body]));
  fs.renameSync(temp, file);

  return 12 + body.length;
}

// ---------------------------------------------------------------------------

const byElement = loadOntology(ontologyPath);
const { json, bin } = readGlb(glbPath);

let renamed = 0;
let unresolved = 0;
const names = new Map();

for (const node of json.nodes ?? []) {
  const match = /\[(FJ\d+)\]/.exec(node.name ?? '');
  if (!match) continue;

  const hit = resolveName(byElement.get(match[1]));
  if (!hit) {
    unresolved += 1;
    continue;
  }

  // Capitalise the first letter so it reads as a label in the UI.
  const label = hit.name.charAt(0).toUpperCase() + hit.name.slice(1);
  node.name = `${label} [${match[1]}]`;
  node.extras = { ...(node.extras ?? {}), fj: match[1], fma: hit.fma, anatomicalName: label };
  renamed += 1;
  names.set(label, (names.get(label) ?? 0) + 1);
}

const bytes = writeGlb(glbPath, json, bin);

console.log(`ontology elements: ${byElement.size}`);
console.log(`nodes renamed:     ${renamed}`);
console.log(`unresolved:        ${unresolved}`);
console.log(`unique names:      ${names.size}`);
console.log(`written:           ${glbPath} (${(bytes / 1048576).toFixed(1)} MB)`);

console.log('\nsample:');
for (const [name, count] of [...names.entries()].slice(0, 10)) {
  console.log(`  ${name}${count > 1 ? ` x${count}` : ''}`);
}
