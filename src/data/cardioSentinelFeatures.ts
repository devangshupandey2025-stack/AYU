export interface CardioSentinelFeature {
  id: string;
  index: string;
  title: string;
  tagline: string;
  description: string;
  shortSignal: string;
}

export const CARDIOSENTINEL_FEATURES: readonly CardioSentinelFeature[] = [
  {
    id: 'personalized-baseline',
    index: '01',
    title: 'Personalized Baseline Intelligence',
    tagline: 'Your normal matters more than a generic normal.',
    description:
      "CardioSentinel builds an individualized physiological baseline from a patient's historical heart rate, HRV, SpO₂ and related measurements. New readings are evaluated against the patient's own normal patterns to identify meaningful deviations that universal thresholds may miss.",
    shortSignal: 'PERSONALIZE',
  },
  {
    id: 'multimodal-fusion',
    index: '02',
    title: 'Multimodal Sensor Fusion',
    tagline: 'One signal can mislead. Multiple signals reveal the pattern.',
    description:
      'CardioSentinel analyzes ECG, pulse and oxygen-saturation signals together. Cross-sensor agreement strengthens confidence in a physiological change, while disagreement can reveal unreliable measurements before they become misleading alerts.',
    shortSignal: 'CORRELATE',
  },
  {
    id: 'longitudinal-warning',
    index: '03',
    title: 'Longitudinal Early-Warning',
    tagline: 'Detect the trend, not just the reading.',
    description:
      'CardioSentinel monitors how physiological indicators evolve over time, distinguishing short-lived fluctuations from persistent changes. Progressive shifts in heart rate, HRV and SpO₂ can therefore be recognized as emerging patient-state patterns rather than isolated measurements.',
    shortSignal: 'TRACK',
  },
  {
    id: 'confidence-aware',
    index: '04',
    title: 'Confidence-Aware Monitoring',
    tagline: 'Know when the data itself can be trusted.',
    description:
      'CardioSentinel evaluates signal quality, sensor availability, missing data and cross-sensor agreement before trusting a physiological alert. Patient risk and data confidence remain separate so unreliable measurements do not become false high-confidence warnings.',
    shortSignal: 'TRUST',
  },
  {
    id: 'patient-change',
    index: '05',
    title: 'Patient Change Intelligence',
    tagline: 'Turn raw vitals into an understandable patient-state story.',
    description:
      "CardioSentinel converts continuous measurements into a concise summary of what changed relative to the patient's normal state, including the direction, magnitude, persistence and reliability of the physiological deviation.",
    shortSignal: 'UNDERSTAND',
  },
  {
    id: 'explainable-alerts',
    index: '06',
    title: 'Explainable Alert Intelligence',
    tagline: 'Every alert should answer why.',
    description:
      'CardioSentinel explains the physiological evidence behind an alert and can also explain why an unusual measurement was not escalated, such as poor signal quality, short-lived variation or lack of support from other sensors.',
    shortSignal: 'EXPLAIN',
  },
  {
    id: 'clinical-prioritization',
    index: '07',
    title: 'Intelligent Clinical Prioritization',
    tagline: 'Surface the patients who need attention first.',
    description:
      'CardioSentinel converts patient-state changes into practical priority levels such as Stable, Watch and Review, helping clinicians focus on who needs attention, what changed, when it began, why it was flagged and how trustworthy the evidence is.',
    shortSignal: 'PRIORITIZE',
  },
  {
    id: 'event-recovery',
    index: '08',
    title: 'Physiological Event & Recovery Analysis',
    tagline: 'Understand what happened — and how the patient recovered.',
    description:
      'CardioSentinel converts continuous physiological streams into meaningful events and analyzes their duration, recovery time, return toward baseline and repeated recovery patterns instead of requiring clinicians to inspect thousands of raw samples.',
    shortSignal: 'RECOVER',
  },
] as const;

export const FEATURE_BY_ID: Record<string, CardioSentinelFeature> = Object.fromEntries(
  CARDIOSENTINEL_FEATURES.map((f) => [f.id, f])
);
