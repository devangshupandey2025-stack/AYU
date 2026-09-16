import { BODY, ORGAN_BY_ID } from './organs';
import { VESSELS, type VesselDef, type VesselKind } from './vessels';
import { BEDS, type BedDef } from './beds';
import { registerToModel } from './landmarks';
import {
  BLOOD_DENSITY_KG_M3,
  BLOOD_VISCOSITY_PA_S,
  CENTRAL_VENOUS_PRESSURE_MMHG,
  MEAN_ARTERIAL_PRESSURE_MMHG,
  RESTING_CARDIAC_OUTPUT_ML_MIN,
  RESTING_HEART_RATE_BPM,
  RESTING_STROKE_VOLUME_ML,
  pulseWaveVelocityForAge,
} from './reference';
import {
  describeStenosis,
  stenosisResistanceFactor,
  type StenosisReading,
  type StenosisState,
} from './stenosis';

export type Point3 = [number, number, number];

/** Fraction of the total pressure gradient that is lost in the conduits. */
const CONDUIT_PRESSURE_SHARE = 0.1;

/**
 * Ratio of modelled peak systolic velocity to cycle-mean velocity, per vascular
 * bed. Pulsatility depends on the downstream resistance: a low-resistance bed
 * like the brain has near-continuous flow, so its peak barely exceeds its mean,
 * while a high-resistance bed like a resting limb has a sharp systolic spike and
 * little diastolic flow.
 *
 * These are what reconcile a Q/A mean velocity with the Doppler peak velocities
 * clinicians actually quote.
 */
const PEAK_TO_MEAN_BY_TERRITORY: Record<string, number> = {
  systemic: 3.1,
  cerebral: 2.4,
  cervical: 4,
  coronary: 3.4,
  renal: 4.2,
  splanchnic: 4,
  'upper-limb': 4,
  'lower-limb': 4,
  pelvic: 4.2,
  skeletal: 4.2,
  cutaneous: 5.2,
  muscular: 4.5,
  pulmonary: 3,
  'pulmonary-bronchial': 3.4,
};

function peakToMeanRatio(territory: string): number {
  return PEAK_TO_MEAN_BY_TERRITORY[territory] ?? 3.4;
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

function distance(a: Point3, b: Point3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function polylineLength(points: Point3[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i]);
  return total;
}

/** Nearest point on a polyline, as a fraction of its arc length. */
function closestFraction(points: Point3[], target: Point3): { fraction: number; point: Point3 } {
  const total = polylineLength(points) || 1;
  let best = { fraction: 0, point: points[0], distance: Infinity };
  let traversed = 0;

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const lengthSq = abx * abx + aby * aby + abz * abz;
    if (lengthSq === 0) continue;

    let t =
      ((target[0] - a[0]) * abx + (target[1] - a[1]) * aby + (target[2] - a[2]) * abz) / lengthSq;
    t = Math.min(1, Math.max(0, t));

    const point: Point3 = [a[0] + abx * t, a[1] + aby * t, a[2] + abz * t];
    const d = distance(point, target);
    if (d < best.distance) {
      const segment = Math.sqrt(lengthSq);
      best = { fraction: (traversed + segment * t) / total, point, distance: d };
    }
    traversed += Math.sqrt(lengthSq);
  }

  return { fraction: best.fraction, point: best.point };
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

export interface ResolvedVessel {
  id: string;
  name: string;
  abbr: string;
  kind: VesselKind;
  territory: string;
  serves?: string;
  parent: string | null;
  side: 'right' | 'left' | 'midline';
  points: Point3[];
  lengthCm: number;
  diameterMm: number;
  diameterEndMm: number;
  areaCm2: number;
  /**
   * Which end of `points` lies nearer the heart.
   *
   * Every vessel is authored in its own **flow order** — `points[0]` is where blood
   * enters, `points[n-1]` where it leaves — so flow always runs start to end, for
   * arteries and veins alike. That is the one fact every renderer should read
   * instead of re-deriving direction from `kind`.
   *
   * It is *not* the same as the proximal end. For an artery, start = proximal
   * (aorta → periphery). For a vein, start = distal, because venous blood is
   * authored flowing from the capillary bed back toward the heart. Both the flow
   * column and the lumen shader need this distinction to tint and taper correctly,
   * and both previously guessed it from `kind` — which is how venous flow ended up
   * running backwards.
   */
  heartEnd: 'start' | 'end';
  /** Unit vector along `points` in the direction blood travels. */
  flowDirection: Point3;
  /** Distance from the root along the parent chain, cm. */
  rootDistanceCm: number;
  /** Pulse arrival at the proximal end, ms after the R-peak. */
  onsetMs: number;
  /** Pulse transit across this vessel's own length, ms. */
  travelMs: number;
  /** Poiseuille resistance, used only for relative comparisons. */
  poiseuilleResistance: number;
  minor: boolean;
  note?: string;
}

function sideOf(id: string): ResolvedVessel['side'] {
  if (id.startsWith('right-')) return 'right';
  if (id.startsWith('left-')) return 'left';
  return 'midline';
}

function mirrorId(id: string): string {
  return id.startsWith('right-') ? `left-${id.slice(6)}` : id;
}

function mirrorDef(def: VesselDef): VesselDef {
  return {
    ...def,
    id: mirrorId(def.id),
    parent: def.parent ? mirrorId(def.parent) : null,
    serves: def.serves ? mirrorId(def.serves) : undefined,
    points: def.points.map(([x, y, z]) => [-x, y, z] as Point3),
    mirrored: false,
  };
}

function expandDefs(): VesselDef[] {
  const out: VesselDef[] = [];
  for (const def of VESSELS) {
    out.push(def);
    // Mirrors are appended after every original, so resolution walks parents
    // rather than relying on list order.
    if (def.mirrored) out.push(mirrorDef(def));
  }
  return out;
}

function resolveVessels(pwvMS: number): Map<string, ResolvedVessel> {
  const defs = expandDefs();
  const byId = new Map(defs.map((def) => [def.id, def]));
  const resolved = new Map<string, ResolvedVessel>();
  const visiting = new Set<string>();

  const cmPerSecond = pwvMS * 100;

  const resolve = (id: string): ResolvedVessel | null => {
    const existing = resolved.get(id);
    if (existing) return existing;

    const def = byId.get(id);
    if (!def) return null;
    if (visiting.has(id)) return null; // cycle guard
    visiting.add(id);

    const parent = def.parent ? resolve(def.parent) : null;
    // Authored centrelines live in an idealised 175 cm frame; register them to the
    // measured skeleton so the vessels sit in the model's actual tissue planes.
    // Vessels marked `frame: 'model'` are already in the drawn frame — they were
    // authored against measured bone bounds because proportion was not good enough
    // (the hand), and running them through the registration would move them back off
    // the geometry they were placed on.
    const points: Point3[] =
      def.frame === 'model'
        ? def.points.map((p) => [p[0], p[1], p[2]] as Point3)
        : def.points.map((p) => registerToModel([p[0], p[1], p[2]]));

    // Which end of the polyline is the heart end. Needed *before* the branch snap,
    // because that is the end which meets the parent.
    const heartEnd: 'start' | 'end' = def.kind === 'artery' ? 'start' : 'end';
    const heartIndex = heartEnd === 'start' ? 0 : points.length - 1;

    let rootDistanceCm = 0;
    let onsetMs = 0;

    if (parent) {
      // Snap the **proximal** end onto the parent's centreline. This both guarantees
      // the tree is visually connected and gives the branch fraction the pulse delay
      // needs.
      //
      // It must be the proximal end, not simply the first point. An artery is
      // authored proximal-first, so for it those coincide. A vein is not: its
      // polyline begins at the capillary bed, so snapping `points[0]` grabbed the
      // *distal* tip and dragged it onto the parent — a digital vein authored at the
      // fingertip was yanked 9 cm up into the forearm, which is why the hand veins
      // appeared to terminate in the wrong place and detached from their branches.
      const branch = closestFraction(parent.points, points[heartIndex]);
      points[heartIndex] = branch.point;
      rootDistanceCm = parent.rootDistanceCm + parent.lengthCm * branch.fraction;
      onsetMs = parent.onsetMs + parent.travelMs * branch.fraction;
    }

    const lengthCm = polylineLength(points);
    const radiusM = def.diameterMm / 2000;
    const poiseuille =
      (8 * BLOOD_VISCOSITY_PA_S * (lengthCm / 100)) / (Math.PI * Math.pow(radiusM, 4));

    // Flow runs start -> end by construction, so the direction vector is simply the
    // polyline's own axis. No per-kind special case is needed or correct.
    const first = points[0];
    const last = points[points.length - 1];
    const span = Math.hypot(last[0] - first[0], last[1] - first[1], last[2] - first[2]);
    const flowDirection: Point3 =
      span > 1e-6
        ? [
            (last[0] - first[0]) / span,
            (last[1] - first[1]) / span,
            (last[2] - first[2]) / span,
          ]
        : [0, -1, 0];

    const vessel: ResolvedVessel = {
      id: def.id,
      name: def.name,
      abbr: def.abbr,
      kind: def.kind,
      territory: def.territory,
      serves: def.serves,
      parent: def.parent,
      side: sideOf(def.id),
      points,
      lengthCm,
      diameterMm: def.diameterMm,
      diameterEndMm: def.diameterEndMm ?? def.diameterMm,
      areaCm2: Math.PI * Math.pow(def.diameterMm / 20, 2),
      heartEnd,
      flowDirection,
      rootDistanceCm,
      onsetMs,
      travelMs: (lengthCm / cmPerSecond) * 1000,
      poiseuilleResistance: poiseuille,
      minor: def.minor ?? false,
      note: def.note,
    };

    visiting.delete(id);
    resolved.set(id, vessel);
    return vessel;
  };

  for (const def of defs) resolve(def.id);
  return resolved;
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

export interface VascularNetwork {
  vessels: Map<string, ResolvedVessel>;
  /** Children by parent id, for tree walks. */
  children: Map<string, string[]>;
  /** Authored terminal beds, each carrying a share of cardiac output. */
  beds: BedDef[];
  pulseWaveVelocityMS: number;
  /** Total Poiseuille resistance across the arterial tree, for relative gradients. */
  totalArterialResistance: number;
}

let cachedNetwork: VascularNetwork | null = null;

export function getVascularNetwork(): VascularNetwork {
  if (cachedNetwork) return cachedNetwork;

  const pwv = pulseWaveVelocityForAge(BODY.ageYears);
  const vessels = resolveVessels(pwv);

  const children = new Map<string, string[]>();
  for (const vessel of vessels.values()) {
    if (!vessel.parent) continue;
    const list = children.get(vessel.parent) ?? [];
    list.push(vessel.id);
    children.set(vessel.parent, list);
  }

  // Beds are authored rather than inferred. A bed pointing at a vessel or organ
  // that does not exist is dropped and reported, instead of silently distorting
  // the whole flow distribution.
  const danglingBeds = BEDS.filter(
    (bed) => !vessels.has(bed.vesselId) || !ORGAN_BY_ID[bed.organId],
  );
  if (danglingBeds.length > 0) {
    console.warn(
      '[physiology] beds reference unknown vessels or organs:',
      danglingBeds.map((bed) => `${bed.key} -> ${bed.vesselId}/${bed.organId}`),
    );
  }
  const beds = BEDS.filter((bed) => vessels.has(bed.vesselId) && ORGAN_BY_ID[bed.organId]);

  let totalArterialResistance = 0;
  for (const vessel of vessels.values()) {
    if (vessel.kind === 'artery') totalArterialResistance += vessel.poiseuilleResistance;
  }

  cachedNetwork = { vessels, children, beds, pulseWaveVelocityMS: pwv, totalArterialResistance };
  return cachedNetwork;
}

/** Vessel ids from a vessel up to the root, inclusive. */
export function pathToRoot(network: VascularNetwork, vesselId: string): string[] {
  const path: string[] = [];
  let current = network.vessels.get(vesselId);
  const guard = new Set<string>();
  while (current && !guard.has(current.id)) {
    guard.add(current.id);
    path.push(current.id);
    current = current.parent ? network.vessels.get(current.parent) : undefined;
  }
  return path;
}

// ---------------------------------------------------------------------------
// Solve
// ---------------------------------------------------------------------------

export interface HaemodynamicInput {
  /** Measured or assumed heart rate, bpm. */
  heartRateBpm?: number;
  /** Measured or assumed stroke volume, mL. */
  strokeVolumeMl?: number;
  /** Cardiac output override, mL/min. */
  cardiacOutputMlMin?: number;
  /** Mean arterial pressure, mmHg. */
  meanArterialPressureMmHg?: number;
  /** Lesions keyed by vessel id. */
  stenoses?: Record<string, StenosisState>;
}

export interface VesselResult {
  id: string;
  name: string;
  abbr: string;
  kind: VesselKind;
  territory: string;
  side: ResolvedVessel['side'];
  lengthCm: number;
  diameterMm: number;
  areaCm2: number;
  flowMlMin: number;
  /** Mean velocity Q/A, cm/s. */
  meanVelocityCmS: number;
  /** Modelled peak systolic velocity, cm/s. */
  peakSystolicVelocityCmS: number;
  /** Pressure available at the vessel's distal end, mmHg. */
  pressureMmHg: number;
  reynolds: number;
  /** Fraction of the healthy baseline flow this vessel is carrying. */
  flowRatio: number;
  stenosis: StenosisReading | null;
  onsetMs: number;
  travelMs: number;
}

export interface OrganResult {
  organId: string;
  name: string;
  abbr: string;
  territory: string;
  flowMlMin: number;
  baselineFlowMlMin: number;
  perfusionMlPer100gMin: number;
  perfusionPressureMmHg: number;
  flowRatio: number;
  /** 1 = fully perfused, 0 = no flow. Drives the tissue tint. */
  viability: number;
  stenosedVessels: string[];
}

export interface HaemodynamicResult {
  heartRateBpm: number;
  strokeVolumeMl: number;
  cardiacOutputMlMin: number;
  meanArterialPressureMmHg: number;
  pulseWaveVelocityMS: number;
  vessels: Record<string, VesselResult>;
  organs: Record<string, OrganResult>;
  /** Total flow delivered to all beds, mL/min. */
  totalFlowMlMin: number;
  /** Lesions that materially reduce flow, worst first. */
  criticalFindings: Array<{ vesselId: string; name: string; deprivation: number; reading: StenosisReading }>;
}

/** Flow the model predicts for one lesion against an otherwise healthy tree. */
function branchResistance(
  network: VascularNetwork,
  bedVesselId: string,
  flowShare: number,
  stenoses: Record<string, StenosisState>,
): { resistance: number; stenosisFactor: number; stenosed: string[] } {
  const path = pathToRoot(network, bedVesselId);
  let factor = 0;
  const stenosed: string[] = [];

  for (const id of path) {
    const state = stenoses[id];
    if (!state || state.diameterReduction <= 0) continue;
    factor += stenosisResistanceFactor(state.diameterReduction);
    stenosed.push(id);
  }

  // Normal resistance is 1/share, so with no lesion the bed takes exactly its
  // share of cardiac output. The lesion adds a multiple of that resistance.
  return { resistance: (1 / Math.max(1e-4, flowShare)) * (1 + factor), stenosisFactor: factor, stenosed };
}

type SolveResult = Omit<HaemodynamicResult, 'heartRateBpm' | 'strokeVolumeMl'>;

function solveOnce(
  network: VascularNetwork,
  input: Required<Pick<HaemodynamicInput, 'cardiacOutputMlMin' | 'meanArterialPressureMmHg'>>,
  stenoses: Record<string, StenosisState>,
  baselineFlows?: Record<string, number>,
): SolveResult {
  const { cardiacOutputMlMin, meanArterialPressureMmHg } = input;

  // 1. Bed flows. Conductances in parallel, renormalised so the tree still
  //    delivers the cardiac output — a stenosis shifts flow away from its own
  //    bed and toward the others, which is what actually happens.
  const branches = network.beds.map((bed) => ({
    ...bed,
    ...branchResistance(network, bed.vesselId, bed.share, stenoses),
  }));
  const conductanceSum = branches.reduce((sum, branch) => sum + 1 / branch.resistance, 0);
  const scale = conductanceSum > 0 ? cardiacOutputMlMin / conductanceSum : 0;

  const bedFlow = new Map<string, number>();
  for (const branch of branches) bedFlow.set(branch.key, scale / branch.resistance);

  // 2. Vessel flows: a conduit carries the sum of every bed downstream of it.
  const vesselFlow = new Map<string, number>();
  for (const branch of branches) {
    const flow = bedFlow.get(branch.key) ?? 0;
    for (const id of pathToRoot(network, branch.vesselId)) {
      vesselFlow.set(id, (vesselFlow.get(id) ?? 0) + flow);
    }
  }

  // 3. Per-vessel haemodynamics.
  const pressureGradient = meanArterialPressureMmHg - CENTRAL_VENOUS_PRESSURE_MMHG;
  const vessels: Record<string, VesselResult> = {};

  for (const vessel of network.vessels.values()) {
    if (vessel.kind !== 'artery') continue;

    const flow = vesselFlow.get(vessel.id) ?? 0;
    const areaCm2 = Math.max(0.002, vessel.areaCm2);
    const meanVelocity = flow / 60 / areaCm2;
    const peak = meanVelocity * peakToMeanRatio(vessel.territory);

    // Conduits lose only ~10 % of the total gradient; the arterioles take the
    // rest. Distributed by Poiseuille share so the profile stays monotonic.
    const conduitDrop =
      network.totalArterialResistance > 0
        ? CONDUIT_PRESSURE_SHARE *
          pressureGradient *
          (vessel.poiseuilleResistance / network.totalArterialResistance)
        : 0;

    const baselineFlow = baselineFlows?.[vessel.id] ?? flow;
    const state = stenoses[vessel.id];

    vessels[vessel.id] = {
      id: vessel.id,
      name: vessel.name,
      abbr: vessel.abbr,
      kind: vessel.kind,
      territory: vessel.territory,
      side: vessel.side,
      lengthCm: vessel.lengthCm,
      diameterMm: vessel.diameterMm,
      areaCm2,
      flowMlMin: flow,
      meanVelocityCmS: meanVelocity,
      peakSystolicVelocityCmS: peak,
      pressureMmHg: meanArterialPressureMmHg - conduitDrop,
      reynolds:
        ((meanVelocity / 100) * (vessel.diameterMm / 1000)) / (BLOOD_VISCOSITY_PA_S / BLOOD_DENSITY_KG_M3),
      flowRatio: baselineFlow > 0 ? flow / baselineFlow : 1,
      stenosis: describeStenosis(state, flow, baselineFlow, vessel.diameterMm, meanVelocity),
      onsetMs: vessel.onsetMs,
      travelMs: vessel.travelMs,
    };
  }

  // 4. Organ-level perfusion. An organ can be fed by several beds (the brain has
  //    three feeders), so aggregate by organ and weight the lesion factor by the
  //    flow each bed actually carries.
  const accumulated = new Map<
    string,
    { flow: number; factorWeighted: number; weight: number; stenosed: Set<string> }
  >();

  for (const branch of branches) {
    const entry = accumulated.get(branch.organId) ?? {
      flow: 0,
      factorWeighted: 0,
      weight: 0,
      stenosed: new Set<string>(),
    };
    const flow = bedFlow.get(branch.key) ?? 0;
    entry.flow += flow;
    entry.factorWeighted += branch.stenosisFactor * flow;
    entry.weight += flow;
    for (const id of branch.stenosed) entry.stenosed.add(id);
    accumulated.set(branch.organId, entry);
  }

  const organs: Record<string, OrganResult> = {};

  for (const [organId, entry] of accumulated) {
    const organ = ORGAN_BY_ID[organId];
    if (!organ) continue;

    const factor = entry.weight > 0 ? entry.factorWeighted / entry.weight : 0;
    const baselineFlow = baselineFlows?.[`organ:${organId}`] ?? entry.flow;
    const perfusionPressure =
      CENTRAL_VENOUS_PRESSURE_MMHG + pressureGradient / (1 + factor);

    organs[organId] = {
      organId: organ.id,
      name: organ.name,
      abbr: organ.abbr,
      territory: organ.territory,
      flowMlMin: entry.flow,
      baselineFlowMlMin: baselineFlow,
      perfusionMlPer100gMin: (entry.flow / organ.massG) * 100,
      perfusionPressureMmHg: perfusionPressure,
      flowRatio: baselineFlow > 0 ? entry.flow / baselineFlow : 1,
      viability: baselineFlow > 0 ? Math.max(0, Math.min(1, entry.flow / baselineFlow)) : 1,
      stenosedVessels: [...entry.stenosed],
    };
  }

  /**
   * Material lesions, reported at the **vessel** level.
   *
   * Organ-level attribution alone understates a proximal lesion: a 65 % common
   * carotid stenosis barely changes total cerebral flow because the circle of
   * Willis compensates, yet the vessel itself is carrying far less blood. The
   * question a reader asks is "how much flow has this vessel lost", so that is
   * what is reported.
   */
  const criticalFindings: HaemodynamicResult['criticalFindings'] = [];
  for (const result of Object.values(vessels)) {
    if (!result.stenosis) continue;
    const deprivation = 1 - result.flowRatio;
    if (deprivation < 0.05) continue;
    criticalFindings.push({
      vesselId: result.id,
      name: result.name,
      deprivation,
      reading: result.stenosis,
    });
  }

  criticalFindings.sort((a, b) => b.deprivation - a.deprivation);

  return {
    cardiacOutputMlMin,
    meanArterialPressureMmHg,
    pulseWaveVelocityMS: network.pulseWaveVelocityMS,
    vessels,
    organs,
    totalFlowMlMin: [...bedFlow.values()].reduce((a, b) => a + b, 0),
    criticalFindings,
  };
}

/**
 * Solve the whole-body circulation.
 *
 * Runs a healthy reference pass first, then the requested pass, so every result
 * carries an honest flow deficit rather than a made-up comparison.
 */
export function solveHaemodynamics(input: HaemodynamicInput = {}): HaemodynamicResult {
  const network = getVascularNetwork();

  const heartRateBpm = input.heartRateBpm ?? RESTING_HEART_RATE_BPM;
  const strokeVolumeMl = input.strokeVolumeMl ?? RESTING_STROKE_VOLUME_ML;
  const cardiacOutputMlMin =
    input.cardiacOutputMlMin ?? Math.max(500, heartRateBpm * strokeVolumeMl);
  const meanArterialPressureMmHg = input.meanArterialPressureMmHg ?? MEAN_ARTERIAL_PRESSURE_MMHG;

  const baseline = solveOnce(
    network,
    { cardiacOutputMlMin: RESTING_CARDIAC_OUTPUT_ML_MIN, meanArterialPressureMmHg },
    {},
  );

  const baselineFlows: Record<string, number> = {};
  for (const [id, vessel] of Object.entries(baseline.vessels)) baselineFlows[id] = vessel.flowMlMin;
  for (const [id, organ] of Object.entries(baseline.organs)) {
    baselineFlows[`organ:${id}`] = organ.flowMlMin;
  }

  const result = solveOnce(
    network,
    { cardiacOutputMlMin, meanArterialPressureMmHg },
    input.stenoses ?? {},
    baselineFlows,
  );

  return {
    ...result,
    heartRateBpm,
    strokeVolumeMl,
    cardiacOutputMlMin,
  };
}
