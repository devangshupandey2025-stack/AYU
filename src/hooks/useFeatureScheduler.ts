import { useCallback, useRef, useState } from 'react';
import {
  CARDIOSENTINEL_FEATURES,
  FEATURE_BY_ID,
  type CardioSentinelFeature,
} from '../data/cardioSentinelFeatures';

// Deterministic initial assignments for the 4 story cards
const INITIAL_FEATURES: [
  CardioSentinelFeature,
  CardioSentinelFeature,
  CardioSentinelFeature,
  CardioSentinelFeature,
] = [
  CARDIOSENTINEL_FEATURES[0], // 01 Personalized Baseline
  CARDIOSENTINEL_FEATURES[1], // 02 Multimodal Sensor Fusion
  CARDIOSENTINEL_FEATURES[2], // 03 Longitudinal Early-Warning
  CARDIOSENTINEL_FEATURES[3], // 04 Confidence-Aware Monitoring
];

/**
 * Fisher-Yates array shuffle
 */
function shuffleArray<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = result[i];
    result[i] = result[j];
    result[j] = temp;
  }
  return result;
}

export interface UseFeatureSchedulerReturn {
  cardFeatures: [
    CardioSentinelFeature,
    CardioSentinelFeature,
    CardioSentinelFeature,
    CardioSentinelFeature,
  ];
  requestNextFeature: (cardIndex: number) => void;
  activeFeatureIds: string[];
}

export function useFeatureScheduler(): UseFeatureSchedulerReturn {
  const [cardFeatures, setCardFeatures] = useState<[
    CardioSentinelFeature,
    CardioSentinelFeature,
    CardioSentinelFeature,
    CardioSentinelFeature,
  ]>(INITIAL_FEATURES);

  // Track immediately previous feature per card to prevent immediate oscillation (e.g. 01 -> 05 -> 01)
  const prevFeatureIdsRef = useRef<(string | null)[]>([null, null, null, null]);

  // Keep a mutable ref of currently active feature IDs for instantaneous synchronous collision checks
  const activeIdsRef = useRef<string[]>([
    INITIAL_FEATURES[0].id,
    INITIAL_FEATURES[1].id,
    INITIAL_FEATURES[2].id,
    INITIAL_FEATURES[3].id,
  ]);

  // Refillable shuffle-bag to ensure fair coverage across all 8 features over time
  const shuffleBagRef = useRef<string[]>([]);

  const refillBag = useCallback(() => {
    const allIds = CARDIOSENTINEL_FEATURES.map((f) => f.id);
    shuffleBagRef.current = shuffleArray(allIds);
  }, []);

  const requestNextFeature = useCallback((cardIndex: number) => {
    if (cardIndex < 0 || cardIndex > 3) return;

    const currentId = activeIdsRef.current[cardIndex];
    const prevId = prevFeatureIdsRef.current[cardIndex];
    const otherActiveIds = new Set(
      activeIdsRef.current.filter((_, idx) => idx !== cardIndex)
    );

    // Helper to find a valid non-colliding candidate index in a list
    const findCandidate = (pool: string[], avoidPrev: boolean) => {
      return pool.findIndex((id) => {
        if (otherActiveIds.has(id)) return false; // Strictly no duplicate on other cards
        if (id === currentId) return false; // No immediate repeat of current feature
        if (avoidPrev && prevId && id === prevId) return false; // Avoid immediate oscillation
        return true;
      });
    };

    let bag = shuffleBagRef.current;
    let candidateIndex = findCandidate(bag, true);

    // If avoiding previous yields nothing in current bag, try without avoiding previous
    if (candidateIndex === -1) {
      candidateIndex = findCandidate(bag, false);
    }

    let nextId: string;

    if (candidateIndex !== -1) {
      nextId = bag.splice(candidateIndex, 1)[0];
    } else {
      // Refill the shuffle bag with all 8 features and search again
      refillBag();
      bag = shuffleBagRef.current;
      candidateIndex = findCandidate(bag, true);

      if (candidateIndex === -1) {
        candidateIndex = findCandidate(bag, false);
      }

      if (candidateIndex !== -1) {
        nextId = bag.splice(candidateIndex, 1)[0];
      } else {
        // Fallback: any feature not currently active on another card and not current
        const fallback = CARDIOSENTINEL_FEATURES.map((f) => f.id).filter(
          (id) => !otherActiveIds.has(id) && id !== currentId
        );
        nextId = fallback[Math.floor(Math.random() * fallback.length)] || currentId;
      }
    }

    const nextFeature = FEATURE_BY_ID[nextId];
    if (!nextFeature) return;

    // Strict invariant assertion in dev
    if (import.meta.env.DEV) {
      if (otherActiveIds.has(nextId)) {
        console.warn(
          `[FeatureScheduler] Duplicate active feature assignment prevented: ${nextId} was already active.`
        );
        return;
      }
    }

    // Update history and synchronous active IDs
    prevFeatureIdsRef.current[cardIndex] = currentId;
    activeIdsRef.current[cardIndex] = nextId;

    // Update React state
    setCardFeatures((prev) => {
      const updated: [
        CardioSentinelFeature,
        CardioSentinelFeature,
        CardioSentinelFeature,
        CardioSentinelFeature,
      ] = [prev[0], prev[1], prev[2], prev[3]];
      updated[cardIndex] = nextFeature;
      return updated;
    });
  }, [refillBag]);

  return {
    cardFeatures,
    requestNextFeature,
    activeFeatureIds: activeIdsRef.current,
  };
}
