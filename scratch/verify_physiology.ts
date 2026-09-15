import {
  solveHaemodynamics,
  getVascularNetwork,
  ORGAN_BY_ID,
  organPerfusion,
} from '../src/lib/physiology/index';

const network = getVascularNetwork();

console.log('vessels resolved:', network.vessels.size);
console.log('beds:', network.beds.length, '| pwv m/s:', network.pulseWaveVelocityMS.toFixed(2));

const show = (id: string) => {
  const v = network.vessels.get(id);
  if (!v) return console.log('  MISSING', id);
  console.log(
    `  ${id.padEnd(34)} len ${v.lengthCm.toFixed(1).padStart(6)} cm  d ${String(v.diameterMm).padStart(5)} mm  onset ${v.onsetMs.toFixed(0).padStart(4)} ms  parent ${v.parent ?? '-'}`,
  );
};
console.log('\n-- key vessels --');
[
  'aorta',
  'right-common-carotid-artery',
  'right-internal-carotid',
  'basilar-artery',
  'right-renal-artery',
  'left-renal-artery',
  'right-superficial-femoral-artery',
  'right-dorsalis-pedis-artery',
  'right-brachial-artery',
].forEach(show);

console.log('\n-- baseline solve --');
const base = solveHaemodynamics({ heartRateBpm: 70, strokeVolumeMl: 71 });
console.log('CO', base.cardiacOutputMlMin.toFixed(0), 'mL/min');

const organRows = Object.values(base.organs)
  .map((o) => ({
    name: o.name,
    flow: o.flowMlMin,
    perfusion: o.perfusionMlPer100gMin,
    pressure: o.perfusionPressureMmHg,
  }))
  .sort((a, b) => b.perfusion - a.perfusion);

for (const row of organRows) {
  console.log(
    `  ${row.name.padEnd(18)} ${row.flow.toFixed(0).padStart(6)} mL/min  ${row.perfusion.toFixed(1).padStart(7)} mL/100g/min  ${row.pressure.toFixed(1)} mmHg`,
  );
}

console.log('\n-- conduit velocities (mean / modelled peak), cm/s --');
for (const id of [
  'aorta',
  'right-common-carotid-artery',
  'right-internal-carotid',
  'right-renal-artery',
  'right-brachial-artery',
  'right-superficial-femoral-artery',
  'right-dorsalis-pedis-artery',
]) {
  const v = base.vessels[id];
  if (!v) continue;
  console.log(
    `  ${id.padEnd(36)} ${v.meanVelocityCmS.toFixed(1).padStart(6)} / ${v.peakSystolicVelocityCmS.toFixed(1).padStart(6)}   Re ${v.reynolds.toFixed(0)}`,
  );
}

console.log('\n-- stenosis response: left renal artery --');
for (const reduction of [0, 0.3, 0.5, 0.6, 0.7, 0.8, 0.9]) {
  const result = solveHaemodynamics({
    heartRateBpm: 70,
    strokeVolumeMl: 71,
    stenoses: { 'left-renal-artery': { diameterReduction: reduction, source: 'manual' } },
  });
  const left = result.organs['left-kidney'];
  const right = result.organs['right-kidney'];
  const vessel = result.vessels['left-renal-artery'];
  const reading = vessel?.stenosis;
  console.log(
    `  s=${reduction.toFixed(2)}  L-kidney ${left.flowMlMin.toFixed(0).padStart(4)} mL/min (${(left.flowRatio * 100).toFixed(0).padStart(3)}%)  R-kidney ${(right.flowRatio * 100).toFixed(0).padStart(3)}%  PSV ${reading?.peakSystolicVelocityCmS?.toFixed(0).padStart(4) ?? '  --'} cm/s  band ${reading?.band ?? 'none'}  P_bed ${left.perfusionPressureMmHg.toFixed(0)} mmHg`,
  );
}

console.log('\n-- total flow conservation --');
const steno = solveHaemodynamics({
  heartRateBpm: 70,
  strokeVolumeMl: 71,
  stenoses: { 'left-renal-artery': { diameterReduction: 0.8, source: 'manual' } },
});
console.log('  total delivered', steno.totalFlowMlMin.toFixed(0), 'of CO', steno.cardiacOutputMlMin.toFixed(0));
console.log(
  '  critical findings:',
  steno.criticalFindings.map((f) => `${f.name} ${(f.deprivation * 100).toFixed(0)}%`).join(', '),
);

console.log('\n-- perfusion sanity (published ranges) --');
const kidney = ORGAN_BY_ID['left-kidney'];
console.log('  left kidney mL/100g/min:', organPerfusion(kidney, 5000).toFixed(0), '(published ~400)');
