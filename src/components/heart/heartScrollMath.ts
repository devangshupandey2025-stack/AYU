import * as THREE from 'three';
import type { CardAnchor, LayoutSnapshot } from './heartScrollConfig';

/**
 * Clamps a number to the [0, 1] range.
 */
export function clamp01(value: number): number {
  return Math.min(1.0, Math.max(0.0, value));
}

/**
 * Linearly interpolates value between min and max into a normalized [0, 1] range.
 */
export function inverseLerp(min: number, max: number, value: number): number {
  if (Math.abs(max - min) < 1e-6) {
    return value >= min ? 1.0 : 0.0;
  }
  return clamp01((value - min) / (max - min));
}

/**
 * Safely interpolates current between start and target, supporting both
 * scroll directions (target > start or target < start) and guarding against division by zero.
 */
export function inverseLerpSafe(start: number, target: number, current: number): number {
  const diff = target - start;
  if (Math.abs(diff) < 1e-6) return 1.0;
  return clamp01((current - start) / diff);
}

/**
 * Standard cubic easeInOut easing function for smooth programmatic scrolling.
 */
export function easeInOutCubic(p: number): number {
  const clamped = clamp01(p);
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

/**
 * Smoothstep monotonic easing t^2 * (3 - 2t) clamped to [0, 1].
 * Completely deterministic and reversible.
 */
export function smoothstep(min: number, max: number, value: number): number {
  const t = inverseLerp(min, max, value);
  return t * t * (3.0 - 2.0 * t);
}

/**
 * Evaluates a cubic Bézier curve at parameter t in [0, 1] without heap allocations.
 * B(t) = (1-t)^3 * P0 + 3(1-t)^2 * t * P1 + 3(1-t) * t^2 * P2 + t^3 * P3
 */
export function cubicBezierVector(
  out: THREE.Vector3,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  p3: THREE.Vector3,
  t: number
): THREE.Vector3 {
  const clampedT = clamp01(t);
  const oneMinusT = 1.0 - clampedT;
  const oneMinusT2 = oneMinusT * oneMinusT;
  const oneMinusT3 = oneMinusT2 * oneMinusT;
  const t2 = clampedT * clampedT;
  const t3 = t2 * clampedT;

  const c0 = oneMinusT3;
  const c1 = 3.0 * oneMinusT2 * clampedT;
  const c2 = 3.0 * oneMinusT * t2;
  const c3 = t3;

  out.x = c0 * p0.x + c1 * p1.x + c2 * p2.x + c3 * p3.x;
  out.y = c0 * p0.y + c1 * p1.y + c2 * p2.y + c3 * p3.y;
  out.z = c0 * p0.z + c1 * p1.z + c2 * p2.z + c3 * p3.z;

  return out;
}

/**
 * Calculates current screen pixel coordinates of a card's anchor point
 * given cached document layout and current scroll offsets.
 * Does not read DOM or cause reflows.
 */
export function calculateCardScreenAnchor(
  card: LayoutSnapshot,
  anchor: CardAnchor,
  scrollY: number,
  scrollX: number,
  outScreen: { x: number; y: number }
): void {
  const viewportLeft = card.documentLeft - scrollX;
  const viewportTop = card.documentTop - scrollY;
  outScreen.x = viewportLeft + card.width * anchor.x;
  outScreen.y = viewportTop + card.height * anchor.y;
}

/**
 * Projects a screen pixel coordinate into Three.js world coordinates
 * by casting a ray from the camera and intersecting with the camera-facing story plane.
 * Mutates outWorldTarget and returns true on valid intersection.
 */
const ndcScratch = new THREE.Vector2();

export function screenToWorldTarget(
  screenX: number,
  screenY: number,
  viewportWidth: number,
  viewportHeight: number,
  camera: THREE.Camera,
  storyPlane: THREE.Plane,
  raycaster: THREE.Raycaster,
  outWorldTarget: THREE.Vector3
): boolean {
  if (viewportWidth <= 0 || viewportHeight <= 0) return false;

  const ndcX = (screenX / viewportWidth) * 2.0 - 1.0;
  const ndcY = -(screenY / viewportHeight) * 2.0 + 1.0;

  ndcScratch.set(ndcX, ndcY);
  raycaster.setFromCamera(ndcScratch, camera);
  const intersection = raycaster.ray.intersectPlane(storyPlane, outWorldTarget);
  return intersection !== null;
}

/**
 * Computes deterministic detach progress [0, 1] for a chamber.
 */
export function getDetachProgress(
  scrollY: number,
  detachStartScroll: number,
  detachEndScroll: number
): number {
  return smoothstep(detachStartScroll, detachEndScroll, scrollY);
}

/**
 * Computes deterministic travel progress [0, 1] for a chamber toward its card.
 */
export function getTravelProgress(
  scrollY: number,
  travelStartScroll: number,
  travelEndScroll: number
): number {
  return smoothstep(travelStartScroll, travelEndScroll, scrollY);
}

/**
 * Calculates the shortest signed angular difference (to - from) normalized to [-PI, +PI].
 * Takes the shortest arc on the circle, avoiding unnecessary >= 180 degree rotations.
 */
export function shortestAngleDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) {
    delta -= Math.PI * 2;
  } else if (delta < -Math.PI) {
    delta += Math.PI * 2;
  }
  return delta;
}

/**
 * Interpolates from angle 'from' toward angle 'to' along the shortest arc on the circle
 * by parameter t in [0, 1].
 */
export function interpolateShortestAngle(from: number, to: number, t: number): number {
  return from + shortestAngleDelta(from, to) * t;
}

