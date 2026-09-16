/**
 * Simulation data for the blockage-region demo.
 *
 * The payloads are **real model output**, not mock-ups: three records from the
 * held-out dataset, each run through the twelve-lead territory model, with the
 * known culprit territory carried alongside so the demo can show whether the
 * model was right.
 *
 * Every case is also paired with the *single-lead* run of the same record, which
 * returns no region at all. That pairing is the point of the demo: it shows what
 * the twelve leads buy, and what one lead cannot do.
 *
 * This is simulation only. It is never merged into a live device session, and
 * nothing here is a finding about a patient.
 */

import payloads from '../../../model/reports/region_payloads.json';

export type Territory = 'LAD' | 'LCX' | 'RCA';

export interface RegionAlternative {
  territory: string;
  confidence: number;
  display: string;
  mesh_labels: string[];
  color: string;
}

export interface Region {
  primary: string;
  display: string;
  confidence: number;
  margin: number;
  probabilities: Record<string, number>;
  arteries: string[];
  anatomy: string[];
  leads: string[];
  mesh_labels: string[];
  color: string;
  alternatives: RegionAlternative[];
}

interface RawPayload {
  mode: string;
  detection: Record<string, number>;
  risk: number;
  region: Region | null;
  record: string;
  source_territory: string;
}

export interface DemoCase {
  /** Dataset record id, e.g. "03061.npy". */
  record: string;
  /** The territory the record is actually labelled with. */
  truth: Territory;
  /** Twelve leads in. Region present. */
  multilead: {
    risk: number;
    region: Region;
    detection: Array<{ label: string; score: number }>;
  };
  /** One lead in. No region, by design. */
  singleLead: {
    risk: number;
    region: null;
    detection: Array<{ label: string; score: number }>;
  };
  /** Whether the twelve-lead model named the right territory. */
  correct: boolean;
}

/** The labels this demo is allowed to show, in display order. */
const DETECTION_ORDER = ['STEMI', 'OMI', 'AMI', 'Paced', 'VF_VT'];

function toDetection(scores: Record<string, number>): Array<{ label: string; score: number }> {
  return DETECTION_ORDER.filter((label) => label in scores).map((label) => ({
    label,
    score: scores[label],
  }));
}

function buildCases(): DemoCase[] {
  const raw = payloads as RawPayload[];
  const byRecord = new Map<string, DemoCase>();

  for (const payload of raw) {
    const truth = payload.source_territory as Territory;
    const existing = byRecord.get(payload.record);

    if (payload.mode === 'multilead' && payload.region) {
      const entry = existing ?? { record: payload.record, truth, correct: false } as DemoCase;
      entry.multilead = {
        risk: payload.risk,
        region: payload.region,
        detection: toDetection(payload.detection),
      };
      entry.correct = payload.region.primary === truth;
      byRecord.set(payload.record, entry);
    } else if (payload.mode === 'single_lead') {
      const entry = existing ?? { record: payload.record, truth, correct: false } as DemoCase;
      entry.singleLead = {
        risk: payload.risk,
        region: null,
        detection: toDetection(payload.detection),
      };
      byRecord.set(payload.record, entry);
    }
  }

  return [...byRecord.values()].sort((a, b) => a.record.localeCompare(b.record));
}

export const DEMO_CASES: DemoCase[] = buildCases();

/** Display metadata for a territory, so the map and the legend agree. */
export const TERRITORY_META: Record<Territory, { display: string; color: string; leads: string }> = {
  LAD: { display: 'Anterior / septal', color: '#e5484d', leads: 'V1-V4' },
  LCX: { display: 'Lateral', color: '#0090ff', leads: 'I, aVL, V5, V6' },
  RCA: { display: 'Inferior', color: '#30a46c', leads: 'II, III, aVF' },
};

export const TERRITORIES: Territory[] = ['LAD', 'LCX', 'RCA'];

/**
 * Measured, out-of-fold, on 884 single-territory occlusion records.
 *
 * Read from `model/reports/territory_1lead.json`, `territory_12lead.json` and
 * `models/manifest.json` — not chosen to flatter the demo. The single-lead
 * confusion matrix is the reason this demo does not claim a single-lead region:
 *
 *            pred LAD  pred LCX  pred RCA
 *   LAD          208        20       107
 *   LCX           97        19        85
 *   RCA          102        18       228
 *
 * LCX is named correctly 19 times out of 201.
 */
export const MEASURED = {
  singleLead: {
    balancedAccuracy: 0.457,
    majorityBaseline: 0.394,
    auroc: { LAD: 0.681, LCX: 0.58, RCA: 0.694 },
    lcxCorrect: 19,
    lcxTotal: 201,
  },
  twelveLead: {
    balancedAccuracy: 0.659,
    majorityBaseline: 0.394,
    auroc: { LAD: 0.894, LCX: 0.759, RCA: 0.841 },
    recall: { LAD: 0.8, LCX: 0.413, RCA: 0.764 },
    coverageAtGate: 0.941,
    accuracyAtGate: 0.714,
    confidenceGate: 0.55,
  },
} as const;
