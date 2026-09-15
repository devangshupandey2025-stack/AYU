#!/usr/bin/env node
/**
 * Assemble BodyParts3D OBJ meshes into a single layered GLB.
 *
 *   node scripts/build-body.mjs --in <dir-or-files...> --out models/human-body.glb [--classify]
 *
 * Writes glTF binary directly rather than depending on a converter: the format is
 * a JSON chunk plus a BIN chunk, and the only precision-sensitive part is the
 * POSITION accessor min/max, which the spec requires.
 *
 * Layer classification uses the same keyword table as the runtime
 * (src/lib/anatomy/manifest.ts); keep the two in step.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

// ---------------------------------------------------------------- OBJ parsing

/**
 * Parse the subset of OBJ we need: vertex positions and faces.
 *
 * Handles `v x y z`, `f a b c`, `f a/b/c ...` and the 1-based/negative index
 * conventions. Texture coordinates and explicit normals are ignored — normals are
 * recomputed, and no material textures are used.
 */
function parseObj(text) {
  const positions = [];
  const indices = [];
  let faceCount = 0;

  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (line.length === 0) continue;

    if (line.charCodeAt(0) === 118 /* v */) {
      if (line[1] !== ' ') continue; // skip 'vt' and 'vn'
      const parts = line.split(/\s+/);
      const x = Number(parts[1]);
      const y = Number(parts[2]);
      const z = Number(parts[3]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        positions.push(x, y, z);
      }
      continue;
    }

    if (line.charCodeAt(0) === 102 /* f */) {
      if (line[1] !== ' ') continue;
      const parts = line.trim().split(/\s+/).slice(1);
      const vertexCount = positions.length / 3;

      const face = parts.map((token) => {
        const first = Number.parseInt(token.split('/')[0], 10);
        // Negative indices are relative to the end of the vertex list; OBJ is 1-based.
        return first < 0 ? vertexCount + first : first - 1;
      });

      if (face.length < 3) continue;
      // Fan triangulation, in case a face has more than three vertices.
      for (let i = 1; i + 1 < face.length; i++) {
        indices.push(face[0], face[i], face[i + 1]);
        faceCount += 1;
      }
    }
  }

  return { positions, indices, faceCount };
}

/** Area-weighted vertex normals, so curved surfaces shade correctly. */
function computeNormals(positions, indices) {
  const normals = new Float32Array(positions.length);

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;

    const abx = positions[b] - positions[a];
    const aby = positions[b + 1] - positions[a + 1];
    const abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a];
    const acy = positions[c + 1] - positions[a + 1];
    const acz = positions[c + 2] - positions[a + 2];

    // Cross product is proportional to twice the triangle area, which is the
    // weighting we want.
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;

    for (const base of [a, b, c]) {
      normals[base] += nx;
      normals[base + 1] += ny;
      normals[base + 2] += nz;
    }
  }

  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= length;
    normals[i + 1] /= length;
    normals[i + 2] /= length;
  }

  return normals;
}

// ------------------------------------------------------------------ GLB writer

function pad4(n) {
  return (4 - (n % 4)) % 4;
}

/**
 * Write a GLB from prepared parts.
 *
 * `parts` is a list of { name, layer, positions, indices }.
 */
function writeGlb(parts, outPath) {
  const json = {
    asset: { version: '2.0', generator: 'cardiosentinel/scripts/build-body.mjs' },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: [],
    accessors: [],
    bufferViews: [],
    buffers: [],
  };

  const binaryChunks = [];
  let byteOffset = 0;

  const LAYER_COLOURS = {
    skin: [0.78, 0.66, 0.58, 1],
    muscles: [0.56, 0.23, 0.23, 1],
    skeleton: [0.9, 0.87, 0.81, 1],
    organs: [0.63, 0.38, 0.41, 1],
  };

  const layerMaterialIndex = new Map();

  for (const part of parts) {
    const positions = new Float32Array(part.positions);
    const normals = computeNormals(positions, part.indices);
    // Index width is chosen per mesh: Uint16 halves the file size for small meshes.
    const vertexCount = positions.length / 3;
    const IndexArray = vertexCount > 65535 ? Uint32Array : Uint16Array;
    const indices = new IndexArray(part.indices);

    const positionBytes = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
    const normalBytes = Buffer.from(normals.buffer, normals.byteOffset, normals.byteLength);
    const indexBytes = Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength);

    const align = (buffer) => {
      const padding = pad4(byteOffset + buffer.length);
      binaryChunks.push(buffer);
      byteOffset += buffer.length;
      if (padding) {
        binaryChunks.push(Buffer.alloc(padding));
        byteOffset += padding;
      }
    };

    // POSITION
    const positionView = json.bufferViews.length;
    json.bufferViews.push({ buffer: 0, byteOffset, byteLength: positionBytes.length, target: 34962 });
    align(positionBytes);

    // NORMAL
    const normalView = json.bufferViews.length;
    json.bufferViews.push({ buffer: 0, byteOffset, byteLength: normalBytes.length, target: 34962 });
    align(normalBytes);

    // indices
    const indexView = json.bufferViews.length;
    json.bufferViews.push({ buffer: 0, byteOffset, byteLength: indexBytes.length, target: 34963 });
    align(indexBytes);

    // POSITION accessor needs min/max — the spec requires it.
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        const value = positions[i + axis];
        if (value < min[axis]) min[axis] = value;
        if (value > max[axis]) max[axis] = value;
      }
    }

    const positionAccessor = json.accessors.length;
    json.accessors.push({
      bufferView: positionView, componentType: 5126, count: vertexCount, type: 'VEC3', min, max,
    });
    const normalAccessor = json.accessors.length;
    json.accessors.push({
      bufferView: normalView, componentType: 5126, count: vertexCount, type: 'VEC3',
    });
    const indexAccessor = json.accessors.length;
    json.accessors.push({
      bufferView: indexView,
      componentType: vertexCount > 65535 ? 5125 : 5123,
      count: indices.length,
      type: 'SCALAR',
    });

    if (!layerMaterialIndex.has(part.layer)) {
      const colour = LAYER_COLOURS[part.layer] ?? LAYER_COLOURS.organs;
      layerMaterialIndex.set(part.layer, json.materials.length);
      json.materials.push({
        name: part.layer,
        pbrMetallicRoughness: {
          baseColorFactor: colour,
          metallicFactor: 0,
          roughnessFactor: 0.72,
        },
      });
    }

    const meshIndex = json.meshes.length;
    json.meshes.push({
      name: part.name,
      primitives: [
        {
          attributes: { POSITION: positionAccessor, NORMAL: normalAccessor },
          indices: indexAccessor,
          material: layerMaterialIndex.get(part.layer),
        },
      ],
    });
    json.nodes.push({ name: part.name, mesh: meshIndex });
    json.scenes[0].nodes.push(json.nodes.length - 1);
  }

  const binary = Buffer.concat(binaryChunks);
  json.buffers.push({ byteLength: binary.length });

  const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPadding = Buffer.alloc(pad4(jsonBuffer.length), 0x20);
  const jsonChunk = Buffer.concat([jsonBuffer, jsonPadding]);
  const binaryPadding = Buffer.alloc(pad4(binary.length));
  const binaryChunk = Buffer.concat([binary, binaryPadding]);

  const total = 12 + 8 + jsonChunk.length + 8 + binaryChunk.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.write('JSON', 4, 'ascii');

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binaryChunk.length, 0);
  binHeader.write('BIN\0', 4, 'ascii');

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binaryChunk]));

  return { bytes: total, parts: parts.length, vertices: json.accessors.filter((a) => a.type === 'VEC3').reduce((s, a) => s + a.count, 0) };
}

// ---------------------------------------------------------------------- layer

const LAYER_KEYWORDS = [
  ['skin', /skin|integument|cutaneous|surface|epidermis|dermis/i],
  ['skeleton', /bone|skeleton|skull|cranium|vertebra|rib|sternum|pelvis|femur|tibia|fibula|humerus|radius|ulna|scapula|clavicle|patella|carpal|tarsal|phalan|mandible/i],
  ['muscles', /muscle|musculus/i],
];

function layerFor(name) {
  for (const [layer, pattern] of LAYER_KEYWORDS) {
    if (pattern.test(name)) return layer;
  }
  return 'organs';
}

// ----------------------------------------------------------------------- main

const args = process.argv.slice(2);
const inIndex = args.indexOf('--in');
const outIndex = args.indexOf('--out');
const inputs = inIndex > -1 ? args.slice(inIndex + 1, outIndex > -1 ? outIndex : undefined) : [];
const outPath = outIndex > -1 ? args[outIndex + 1] : 'models/human-body.glb';

if (inputs.length === 0) {
  console.error('Usage: node scripts/build-body.mjs --in <obj-or-dir...> --out models/human-body.glb');
  process.exit(1);
}

const files = [];
for (const input of inputs) {
  if (!fs.existsSync(input)) {
    console.warn(`  skipped (missing): ${input}`);
    continue;
  }
  if (fs.statSync(input).isDirectory()) {
    for (const entry of fs.readdirSync(input)) {
      if (/\.obj$/i.test(entry)) files.push(path.join(input, entry));
    }
  } else {
    files.push(input);
  }
}

console.log(`found ${files.length} OBJ files`);

const parts = [];
for (const file of files) {
  const name = path.basename(file, '.obj');
  const { positions, indices, faceCount } = parseObj(fs.readFileSync(file, 'utf8'));
  if (faceCount === 0) {
    console.warn(`  no faces in ${name}, skipping`);
    continue;
  }
  parts.push({ name, layer: layerFor(name), positions, indices });
}

if (parts.length === 0) {
  console.error('nothing to write');
  process.exit(1);
}

const byLayer = new Map();
for (const part of parts) byLayer.set(part.layer, (byLayer.get(part.layer) ?? 0) + 1);
console.log('layers:', [...byLayer.entries()].map(([l, n]) => `${l}=${n}`).join(', '));

const stats = writeGlb(parts, outPath);
console.log(
  `wrote ${outPath} — ${(stats.bytes / 1048576).toFixed(2)} MB, ${stats.parts} meshes, ${stats.vertices} vertices`,
);
