import { VESSELS } from '../src/lib/physiology/vessels';
import { BEDS } from '../src/lib/physiology/beds';

const arteries = VESSELS.filter((v) => v.kind === 'artery');
const veins = VESSELS.filter((v) => v.kind === 'vein');

console.log(`total ${VESSELS.length}  arteries ${arteries.length}  veins ${veins.length}`);

const HEAD = /carotid|vertebral|basilar|cerebral|cerebell|communicating|ophthalm|facial|temporal|meningeal|brain|circle/i;
const headArt = arteries.filter((v) => HEAD.test(v.id) || HEAD.test(v.name ?? ''));
const headVein = veins.filter((v) => HEAD.test(v.id) || HEAD.test(v.name ?? ''));

console.log(`\nhead/brain arteries: ${headArt.length}`);
for (const v of headArt) console.log(`  ${v.id.padEnd(34)} ${v.name ?? ''}`);
console.log(`\nhead/brain veins: ${headVein.length}`);
for (const v of headVein) console.log(`  ${v.id.padEnd(34)} ${v.name ?? ''}`);

console.log('\n=== organ beds: arterial supply vs venous return ===');
console.log('(a bed with an artery but no vein is an incomplete loop)');
for (const bed of BEDS) {
  const supplying = arteries.filter((v) => v.bed === bed.id);
  const draining = veins.filter((v) => v.bed === bed.id);
  if (supplying.length && !draining.length) {
    console.log(`  GAP  ${bed.id.padEnd(24)} ${supplying.length} artery/ies, 0 veins`);
  }
}

const arterialBeds = new Set(arteries.map((v) => v.bed).filter(Boolean));
const venousBeds = new Set(veins.map((v) => v.bed).filter(Boolean));
console.log(`\nbeds with arterial supply: ${arterialBeds.size}`);
console.log(`beds with venous return:   ${venousBeds.size}`);

console.log('\n=== veins: terminal destinations ===');
console.log('(a vein that never reaches a heart chamber is a dead end)');
const veinIds = new Set(veins.map((v) => v.id));
const deadEnds = veins.filter((v) => {
  const hasChild = veins.some((c) => c.parent === v.id);
  const entersHeart = /(atrium|heart|sinus|vena_cava|cava)/i.test(v.parent ?? '');
  return !hasChild && !entersHeart;
});
console.log(`dead-end veins (no child, not entering heart): ${deadEnds.length}`);
for (const v of deadEnds.slice(0, 15)) console.log(`  ${v.id.padEnd(34)} parent=${v.parent}`);
