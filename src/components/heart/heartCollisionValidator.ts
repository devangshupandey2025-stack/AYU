import * as THREE from 'three';
import type { ChamberId } from './types';
import { CHAMBER_MOTION_CONFIG } from './heartScrollConfig';
import { cubicBezierVector } from './heartScrollMath';

interface CollisionCheckResult {
  hasCollisions: boolean;
  warnings: string[];
}

/**
 * Development-only static trajectory collision validator.
 * Samples piecewise 3D chamber trajectories across 60 steps and checks
 * pairwise bounding sphere separations.
 */
export function validateChamberTrajectories(scaleFactor: number = 1.0): CollisionCheckResult {
  if (!import.meta.env.DEV) {
    return { hasCollisions: false, warnings: [] };
  }

  const chamberIds: ChamberId[] = [
    'right-atrium',
    'right-ventricle',
    'left-atrium',
    'left-ventricle',
  ];

  const APPROX_CHAMBER_RADIUS = 0.28 / scaleFactor;
  const SAFETY_MARGIN = 0.04 / scaleFactor;
  const MIN_SAFE_DIST = APPROX_CHAMBER_RADIUS * 2 + SAFETY_MARGIN;

  const SAMPLES = 60;
  const warnings: string[] = [];

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const p3 = new THREE.Vector3();
  const posA = new THREE.Vector3();
  const posB = new THREE.Vector3();

  // Helper to evaluate chamber position at progress t in [0, 1]
  const evaluateChamberPos = (id: ChamberId, t: number, out: THREE.Vector3) => {
    const config = CHAMBER_MOTION_CONFIG[id];
    const detach = config.detachOffset.clone().divideScalar(scaleFactor);
    const clearance = config.clearanceOffset.clone().divideScalar(scaleFactor);

    if (t <= 0.3) {
      // Detach phase
      const popT = t / 0.3;
      out.copy(detach).multiplyScalar(popT);
    } else if (t <= 0.6) {
      // Clearance lane transition phase
      const clearT = (t - 0.3) / 0.3;
      p0.copy(detach);
      p1.copy(detach).add(config.clearanceControlOffset.clone().divideScalar(scaleFactor));
      p2.copy(clearance).add(new THREE.Vector3(0, 0, config.laneDepth).divideScalar(scaleFactor));
      p3.copy(clearance);
      cubicBezierVector(out, p0, p1, p2, p3, clearT);
    } else {
      // Dock travel phase
      const travelT = (t - 0.6) / 0.4;
      p0.copy(clearance);
      p1.copy(clearance).add(config.exitControlOffset.clone().divideScalar(scaleFactor));
      // Approximate dock position for validation
      p3.copy(clearance).multiplyScalar(1.8);
      p2.copy(p3).add(config.approachControlOffset.clone().divideScalar(scaleFactor));
      cubicBezierVector(out, p0, p1, p2, p3, travelT);
    }
  };

  for (let i = 0; i < chamberIds.length; i++) {
    for (let j = i + 1; j < chamberIds.length; j++) {
      const idA = chamberIds[i];
      const idB = chamberIds[j];

      for (let s = 0; s <= SAMPLES; s++) {
        const t = s / SAMPLES;
        evaluateChamberPos(idA, t, posA);
        evaluateChamberPos(idB, t, posB);

        const dist = posA.distanceTo(posB);
        if (dist < MIN_SAFE_DIST && t > 0.15) {
          warnings.push(
            `Collision risk: ${idA} and ${idB} at progress ${t.toFixed(2)} (distance: ${dist.toFixed(3)}, min safe: ${MIN_SAFE_DIST.toFixed(3)})`
          );
        }
      }
    }
  }

  if (warnings.length > 0 && typeof console !== 'undefined') {
    console.warn(`[CardioSentinel Collision Validator] ${warnings.length} trajectory risks detected:`, warnings);
  }

  return {
    hasCollisions: warnings.length > 0,
    warnings,
  };
}
