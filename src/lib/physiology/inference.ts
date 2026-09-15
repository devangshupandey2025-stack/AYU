import { PEAK_SYSTOLIC_VELOCITY_CM_S } from './reference';

/**
 * Signal-based perfusion inference.
 *
 * This is a **heuristic**, not a measurement. A photoplethysmograph on a finger
 * cannot localise an arterial lesion; what it can show is that the pulse arriving
 * at that site is damped, delayed or poorly perfused relative to that patient's
 * own baseline. The model turns that into a *suspicion* with an explicit
 * confidence, names the conduits that could explain it, and leaves the actual
 * diagnosis to a human. Every finding is labelled "possible" in the UI.
 *
 * Amplitude and perfusion index are the primary evidence; pulse transit time is
 * used as a supporting, largely systemic marker because it is dominated by aortic
 * stiffness rather than by any single peripheral lesion.
 */

export interface PerfusionSignals {
  heartRateBpm?: number;
  spo2Percent?: number;
  /** PPG peak-to-peak amplitude in device units. */
  ppgAmplitude?: number;
  /** Perfusion index, %, as reported by most pulse oximeters. */
  perfusionIndex?: number;
  /** ECG R-peak to PPG foot, ms. */
  pulseTransitMs?: number;
  probeSite?: ProbeSite;
}

export type ProbeSite = 'ear' | 'finger' | 'wrist' | 'toe';

export interface PerfusionBaseline {
  ppgAmplitude?: number;
  perfusionIndex?: number;
  pulseTransitMs?: number;
  spo2Percent?: number;
  sampleCount: number;
}

export interface TerritoryFinding {
  territory: string;
  label: string;
  /** 0 = normal, 1 = no perfusion. */
  deficit: number;
  confidence: number;
  rationale: string[];
  /** Conduits that could explain a deficit in this territory. */
  candidateVessels: string[];
  suggestedDiameterReduction: number | null;
}

const TERRITORY_LABELS: Record<string, string> = {
  'upper-limb': 'Right and left upper limbs',
  'lower-limb': 'Right and left lower limbs',
  cerebral: 'Cerebral circulation',
  cervical: 'Head and neck',
  renal: 'Renal circulation',
  splanchnic: 'Splanchnic circulation',
  coronary: 'Coronary circulation',
  cutaneous: 'Cutaneous circulation',
  systemic: 'Systemic circulation',
};

/** Territories reachable from each probing site. */
const SITE_TERRITORY: Record<ProbeSite, string> = {
  ear: 'cervical',
  finger: 'upper-limb',
  wrist: 'upper-limb',
  toe: 'lower-limb',
};

/**
 * Expected R-peak-to-PPG delay by site. Peripheral sites sit further from the
 * heart so the pulse takes longer to arrive.
 */
const EXPECTED_TRANSIT_MS: Record<ProbeSite, number> = {
  ear: 130,
  finger: 210,
  wrist: 180,
  toe: 320,
};

/** Conduits that could produce a deficit in a territory, most proximal first. */
const TERRITORY_VESSELS: Record<string, string[]> = {
  'upper-limb': [
    'right-subclavian-artery',
    'left-subclavian-artery',
    'right-axillary-artery',
    'right-brachial-artery',
    'left-brachial-artery',
  ],
  'lower-limb': [
    'right-common-iliac-artery',
    'left-common-iliac-artery',
    'right-external-iliac-artery',
    'left-external-iliac-artery',
    'right-superficial-femoral-artery',
    'left-superficial-femoral-artery',
    'right-popliteal-artery',
    'left-popliteal-artery',
  ],
  cervical: [
    'right-common-carotid-artery',
    'left-common-carotid-artery',
    'right-internal-carotid',
    'left-internal-carotid',
  ],
  cerebral: ['right-internal-carotid', 'left-internal-carotid', 'basilar-artery'],
  renal: ['right-renal-artery', 'left-renal-artery'],
  splanchnic: [
    'celiac-trunk',
    'superior-mesenteric-artery',
    'inferior-mesenteric-artery',
  ],
  coronary: ['left-coronary-artery', 'left-anterior-descending', 'right-coronary-artery'],
};

/** Amplitude below this fraction of baseline is treated as a damped pulse. */
const DAMPED_AMPLITUDE_RATIO = 0.65;
/** Perfusion index below this fraction of baseline is treated as hypoperfusion. */
const LOW_PERFUSION_RATIO = 0.7;
/** Transit time this much longer than expected is treated as abnormal. */
const PROLONGED_TRANSIT_RATIO = 1.25;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Population fallbacks so the model can still speak before a baseline exists. */
const FALLBACK_AMPLITUDE = 1;
const FALLBACK_PERFUSION_INDEX = 1.4;

/**
 * Turn a live signal frame plus the patient's own baseline into per-territory
 * suspicions. Returns one finding per territory that has any evidence.
 */
export function inferPerfusion(
  signals: PerfusionSignals,
  baseline: PerfusionBaseline | null,
): TerritoryFinding[] {
  const findings: TerritoryFinding[] = [];
  const hasBaseline = Boolean(baseline && baseline.sampleCount >= 10);

  const amplitudeBaseline = baseline?.ppgAmplitude ?? FALLBACK_AMPLITUDE;
  const perfusionBaseline = baseline?.perfusionIndex ?? FALLBACK_PERFUSION_INDEX;

  let amplitudeDeficit = 0;
  let perfusionDeficit = 0;
  const rationale: string[] = [];
  let evidenceCount = 0;

  if (typeof signals.ppgAmplitude === 'number' && amplitudeBaseline > 0) {
    const ratio = signals.ppgAmplitude / amplitudeBaseline;
    if (hasBaseline && ratio < DAMPED_AMPLITUDE_RATIO) {
      amplitudeDeficit = clamp01((DAMPED_AMPLITUDE_RATIO - ratio) / DAMPED_AMPLITUDE_RATIO);
      rationale.push(
        `Pulse amplitude is ${Math.round(ratio * 100)} % of this patient's baseline — a damped distal pulse.`,
      );
      evidenceCount += 1;
    }
  }

  if (typeof signals.perfusionIndex === 'number' && perfusionBaseline > 0) {
    const ratio = signals.perfusionIndex / perfusionBaseline;
    if (hasBaseline && ratio < LOW_PERFUSION_RATIO) {
      perfusionDeficit = clamp01((LOW_PERFUSION_RATIO - ratio) / LOW_PERFUSION_RATIO);
      rationale.push(
        `Perfusion index is ${Math.round(ratio * 100)} % of baseline, suggesting reduced flow at the probe site.`,
      );
      evidenceCount += 1;
    }
  }

  let transitDeficit = 0;
  if (typeof signals.pulseTransitMs === 'number' && signals.probeSite) {
    const expected = EXPECTED_TRANSIT_MS[signals.probeSite];
    const ratio = signals.pulseTransitMs / expected;
    if (ratio > PROLONGED_TRANSIT_RATIO) {
      transitDeficit = clamp01((ratio - PROLONGED_TRANSIT_RATIO) / (1.6 - PROLONGED_TRANSIT_RATIO));
      rationale.push(
        `Pulse transit time is ${Math.round(signals.pulseTransitMs)} ms against ~${expected} ms expected for this site, consistent with increased arterial stiffness or a proximal obstruction.`,
      );
      evidenceCount += 1;
    }
  }

  const site = signals.probeSite;
  if (!site) return findings;

  const primaryTerritory = SITE_TERRITORY[site];
  // Amplitude and perfusion are site-local; transit is systemic, so it only gets
  // a supporting weight and also lifts the more proximal territories.
  const localDeficit = clamp01(amplitudeDeficit * 0.6 + perfusionDeficit * 0.4);
  const systemicDeficit = clamp01(transitDeficit * 0.5);

  if (localDeficit > 0.08 || systemicDeficit > 0.08) {
    findings.push({
      territory: primaryTerritory,
      label: TERRITORY_LABELS[primaryTerritory] ?? primaryTerritory,
      deficit: clamp01(localDeficit + systemicDeficit * 0.5),
      confidence: clamp01(0.25 + evidenceCount * 0.2),
      rationale,
      candidateVessels: TERRITORY_VESSELS[primaryTerritory] ?? [],
      suggestedDiameterReduction: suggestReduction(localDeficit),
    });
  }

  // A clearly prolonged transit time also raises suspicion upstream of the probe,
  // because it is not a local finding.
  if (systemicDeficit > 0.3) {
    for (const territory of ['cervical', 'coronary'] as const) {
      if (findings.some((finding) => finding.territory === territory)) continue;
      findings.push({
        territory,
        label: TERRITORY_LABELS[territory] ?? territory,
        deficit: systemicDeficit * 0.5,
        confidence: clamp01(0.2 + evidenceCount * 0.15),
        rationale: [
          ...rationale.filter((line) => line.includes('transit')),
          'Reported as a proximal suspicion only — transit time cannot localise a lesion.',
        ],
        candidateVessels: TERRITORY_VESSELS[territory] ?? [],
        suggestedDiameterReduction: suggestReduction(systemicDeficit * 0.5),
      });
    }
  }

  return findings.sort((a, b) => b.deficit - a.deficit);
}

/**
 * Map a deficit magnitude onto a diameter reduction the operator can start from.
 * Deliberately conservative — the manual override is the authority.
 */
function suggestReduction(deficit: number): number | null {
  if (deficit <= 0.1) return null;
  if (deficit >= 0.75) return 0.75;
  if (deficit >= 0.5) return 0.65;
  if (deficit >= 0.3) return 0.55;
  return 0.45;
}

/** Expected mean velocity band for a territory, cm/s, for flagging outliers. */
export function expectedVelocityBand(territory: string): { min: number; max: number } | null {
  switch (territory) {
    case 'systemic':
      return PEAK_SYSTOLIC_VELOCITY_CM_S.ascendingAorta;
    case 'lower-limb':
      return PEAK_SYSTOLIC_VELOCITY_CM_S.superficialFemoral;
    case 'cervical':
    case 'upper-limb':
      return PEAK_SYSTOLIC_VELOCITY_CM_S.carotid;
    case 'cerebral':
      return PEAK_SYSTOLIC_VELOCITY_CM_S.intracranial;
    default:
      return null;
  }
}
