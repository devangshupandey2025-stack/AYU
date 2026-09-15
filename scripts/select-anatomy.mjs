#!/usr/bin/env node
/**
 * Select and extract anatomical structures from a BodyParts3D archive.
 *
 *   node scripts/select-anatomy.mjs --zip <archive> --ontology <txt> --out <dir> [--report]
 *
 * Selection is driven by the ontology (concept name), never by filename, because
 * BodyParts3D names every mesh by an opaque element id.
 *
 * The skin surface and the reproductive organs are **excluded by design**: the
 * brief requires a cardiovascular view with neither, so they are filtered here
 * rather than hidden at render time.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import process from 'node:process';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i > -1 ? args[i + 1] : undefined;
};

const zipPath = flag('--zip');
const ontologyPath = flag('--ontology');
const outDir = flag('--out');
const reportOnly = args.includes('--report');

if (!zipPath || !ontologyPath || !outDir) {
  console.error('Usage: node scripts/select-anatomy.mjs --zip <a.zip> --ontology <t.txt> --out <dir> [--report]');
  process.exit(1);
}

// --- ontology: element id -> most specific concept name -----------------------
const names = new Map();
for (const line of fs.readFileSync(ontologyPath, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(FMA\d+)\s+(.+?)\s+(FJ\d+)\s*$/);
  if (m && !names.has(m[3])) names.set(m[3], m[2].trim()); // first wins = most specific
}

// --- selection rules ---------------------------------------------------------

/**
 * Vessels are excluded outright.
 *
 * The scene's vascular system is the authored, clickable network in
 * `src/lib/physiology` — it has flow, pressure and blockage state. Importing a
 * second set of vessel meshes would duplicate it visually and add ~2 300 meshes
 * that cannot be selected or solved.
 */
const VESSEL_EXCLUDE =
  /\bartery\b|\barteries\b|\barterial\b|\barteria\b|\bvein\b|\bveins\b|\bvenous\b|\bvena\b|tributary|\bcapillar|\bplexus\b|\blymph|\bvasa\b|\bvas\b/i;

/**
 * Word boundaries matter: matching on raw substrings put "ulnar artery" and
 * "tibial artery" into the skeleton layer, because `ulna` is a prefix of "ulnar"
 * and `tibia` of "tibial".
 */
const INCLUDE = [
  [
    'skeleton',
    /\bbone\b|\bbones\b|\bskeleton\b|\bskull\b|\bcranium\b|\bvertebra\b|\brib\b|\bsternum\b|\bsacrum\b|\bcoccyx\b|\bfemur\b|\btibia\b|\bfibula\b|\bpatella\b|\bhumerus\b|\bradius\b|\bulna\b|\bscapula\b|\bclavicle\b|\bcarpal\b|\bmetacarpal\b|\btarsal\b|\bmetatarsal\b|\bphalan|\bmandible\b|\bmaxilla\b|\bilium\b|\bischium\b|\bpubis\b|\bcalcaneus\b|\bhyoid\b|intervertebral disk/i,
  ],
  [
    // Heart only. The other viscera are not required: the scene's subject is the
    // myocardium and the vascular tree, and every extra organ is more geometry to
    // load, draw and keep out of the way of the vessels.
    'organs',
    /\bheart\b|\bcardiac\b|\batrium\b|\bventricle\b|\bmyocard|\bpericard|\bvalve\b/i,
  ],
];

/**
 * Excluded on purpose.
 *
 * Skin: the brief asks for no skin layer.
 * Reproductive system: the brief asks for no reproductive anatomy. The pelvic
 * bones (`pubis`, `ischium`, `ilium`) are deliberately NOT matched here — they are
 * skeletal landmarks needed for anatomical orientation.
 */
const EXCLUDE = /skin|integument|epidermis|dermis|testis|testicul|ovary|ovarian|uterus|uterine|prostate|penis|scrotum|vagina|vulva|clitoris|epididymis|seminal|fallopian|spermatic|gonad|mammary|nipple|placenta|breast/i;

const EXTRA_EXCLUDE_PELVIS = /spermatic cord|broad ligament of uterus|round ligament of uterus/i;

const buckets = new Map();
let vesselSkips = 0;
for (const [id, name] of names) {
  if (EXCLUDE.test(name) || EXTRA_EXCLUDE_PELVIS.test(name)) continue;
  if (VESSEL_EXCLUDE.test(name)) {
    vesselSkips += 1;
    continue;
  }
  for (const [layer, pattern] of INCLUDE) {
    if (pattern.test(name)) {
      if (!buckets.has(layer)) buckets.set(layer, []);
      buckets.get(layer).push({ id, name });
      break;
    }
  }
}
console.log(`vessel concepts skipped (authored network covers these): ${vesselSkips}`);

// One mesh can match several concepts; keep the first (most specific) per id.
const selected = new Map();
for (const [layer, entries] of buckets) {
  for (const entry of entries) if (!selected.has(entry.id)) selected.set(entry.id, { ...entry, layer });
}

const byLayer = new Map();
for (const entry of selected.values()) {
  const list = byLayer.get(entry.layer) ?? [];
  list.push(entry);
  byLayer.set(entry.layer, list);
}

console.log('selected structures:');
for (const [layer, entries] of byLayer) {
  console.log(`  ${layer.padEnd(10)} ${entries.length}`);
}
console.log(`  TOTAL      ${selected.size}`);

const excludedHits = [...names.values()].filter((n) => EXCLUDE.test(n)).length;
console.log(`\nexcluded by rule (skin + reproductive concepts): ${excludedHits} entries`);
const skin = [...names.entries()].filter(([, n]) => /skin|integument/i.test(n));
console.log(`skin concepts dropped: ${skin.map(([id, n]) => `${id}=${n}`).join(', ') || 'none'}`);
const repro = [...names.values()].filter((n) => /testis|ovary|uterus|prostate|penis/i.test(n));
console.log(`reproductive concepts dropped: ${repro.length > 0 ? [...new Set(repro)].slice(0, 8).join(', ') : 'none'}`);

if (reportOnly) process.exit(0);

// --- extract -----------------------------------------------------------------
fs.mkdirSync(outDir, { recursive: true });

// PowerShell handles the zip; pass the id list via a temp file to avoid a huge argument.
const listFile = path.join(outDir, '..', '_extract_ids.txt');
fs.writeFileSync(listFile, [...selected.keys()].join('\n'));

const script = `
  $ProgressPreference = 'SilentlyContinue'
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::OpenRead('${zipPath.replace(/'/g, "''")}')
  $ids = Get-Content '${listFile.replace(/'/g, "''")}'
  $index = @{}
  foreach ($e in $zip.Entries) { $index[[System.IO.Path]::GetFileNameWithoutExtension($e.Name)] = $e }
  $written = 0; $bytes = 0
  foreach ($id in $ids) {
    $e = $index[$id]
    if ($e) {
      $dest = Join-Path '${outDir.replace(/'/g, "''")}' ($id + '.obj')
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $dest, $true)
      $written++; $bytes += $e.Length
    }
  }
  Write-Output "extracted $written meshes, $([math]::Round($bytes/1MB,1)) MB"
  $zip.Dispose()
`;

execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'inherit' });
console.log(`extracted to ${outDir}`);
