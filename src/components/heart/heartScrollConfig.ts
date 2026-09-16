import * as THREE from 'three';
import type { ChamberId, HeartNavigationMode } from './types';

export interface LayoutSnapshot {
  documentTop: number;
  documentLeft: number;
  width: number;
  height: number;
}

export interface LandingScrollSnapshot {
  ready: boolean;
  scrollY: number;
  scrollX: number;
  viewportWidth: number;
  viewportHeight: number;
  hero: LayoutSnapshot;
  cards: Record<ChamberId, LayoutSnapshot>;
  docks: Record<ChamberId, LayoutSnapshot>;
  navigationMode: HeartNavigationMode;
  focusedChamber: ChamberId | null;
  focusStartScrollY: number;
  focusTargetScrollY: number;
}

export const HERO_TOP_EPSILON = 6;

export function getExploreScrollY(scrollY: number, exploreOffset = 0): number {
  return Math.max(0, scrollY - exploreOffset);
}

export function isAtHeroTop(scrollY: number, exploreOffset = 0): boolean {
  return getExploreScrollY(scrollY, exploreOffset) <= HERO_TOP_EPSILON;
}

export interface CardAnchor {
  x: number; // 0.0 (left edge) to 1.0 (right edge)
  y: number; // 0.0 (top edge) to 1.0 (bottom edge)
}

export interface ChamberMotionConfig {
  /**
   * Anatomical pop-out offset at Stage 2 (in normalized heart units, where heart size is ~2.2).
   */
  detachOffset: THREE.Vector3;

  /**
   * Preserved original detach offset for Direct Focus (exact hero-click trajectory).
   */
  directFocusDetachOffset?: THREE.Vector3;

  /**
   * Preserved original clearance control offset for Direct Focus.
   */
  directFocusClearanceControlOffset?: THREE.Vector3;

  /**
   * Clearance waypoint offset positioning chamber into its dedicated safe corridor (Stage 3).
   */
  clearanceOffset: THREE.Vector3;

  /**
   * Dedicated Z-depth lane separation to prevent intersecting paths in 3D space.
   */
  laneDepth: number;

  /**
   * Control point offset for entering clearance corridor from detached position.
   */
  clearanceControlOffset: THREE.Vector3;

  /**
   * Exit trajectory control point offset relative to clearance position (normalized units).
   */
  exitControlOffset: THREE.Vector3;

  /**
   * Approach trajectory control point offset relative to target dock position (normalized units).
   */
  approachControlOffset: THREE.Vector3;

  /**
   * Anchor point within the DOM dock rectangle [0..1, 0..1].
   */
  dockAnchor: CardAnchor;

  /**
   * Backward-compatible anchor point within card rectangle.
   */
  cardAnchor?: CardAnchor;

  /**
   * Factor of viewportHeight before dock arrives when chamber begins travel.
   */
  travelStartFactor: number;

  /**
   * Factor of viewportHeight when travel finishes and dock tracking begins.
   */
  travelEndFactor: number;
}

export interface StoryTimingConfig {
  handoffStartScroll: number;
  handoffEndScroll: number;
  detachStartScroll: number;
  detachEndScroll: number;
  clearanceStartScroll: number;
  clearanceEndScroll: number;
  internalFadeStart: number;
  internalFadeEnd: number;
  minTravelDistance: number;
  cardTargetDepthOffset: number;
}

export const DEFAULT_STORY_TIMING: StoryTimingConfig = {
  handoffStartScroll: 0,
  handoffEndScroll: 180,
  detachStartScroll: 150,
  detachEndScroll: 380,
  clearanceStartScroll: 380,
  clearanceEndScroll: 640,
  internalFadeStart: 170,
  internalFadeEnd: 460,
  minTravelDistance: 220,
  cardTargetDepthOffset: 0.0,
};

export interface InternalDissolveConfig {
  /** Scroll position where internal anatomy begins to dissolve (chambers already popping out) */
  fadeStartScroll: number;
  /** Scroll position where internal anatomy is completely dissolved before long-distance travel */
  fadeEndScroll: number;
  /** Power exponent for color darkness curve (higher = stays burgundy longer, reaches black only at end) */
  colorDarknessExponent: number;
  /** Base roughness at rest (hero) */
  baseRoughness: number;
  /** Max roughness when dissolving to eliminate specular reflections */
  dissolvedRoughness: number;
  /** Subtle micro-recession scale factor at full dissolve (e.g. 0.985) */
  recessionEndScale: number;
}

export const INTERNAL_DISSOLVE_CONFIG: InternalDissolveConfig = {
  fadeStartScroll: 170,
  fadeEndScroll: 460,
  colorDarknessExponent: 1.6,
  baseRoughness: 0.40,
  dissolvedRoughness: 0.96,
  recessionEndScale: 0.985,
};

export interface DirectFocusVisualConfig {
  isolationStart: number;
  isolationEnd: number;
}

export const DIRECT_FOCUS_VISUAL_CONFIG: DirectFocusVisualConfig = {
  isolationStart: 0.08,
  isolationEnd: 0.40,
};

export const CHAMBER_MOTION_CONFIG: Record<ChamberId, ChamberMotionConfig> = {
  'right-atrium': {
    detachOffset: new THREE.Vector3(0.15, 0.275, 0.20), // 1.25x outward pop-out
    directFocusDetachOffset: new THREE.Vector3(0.12, 0.22, 0.16),
    clearanceOffset: new THREE.Vector3(0.36, 0.52, 0.32), // Upper-forward safe corridor
    laneDepth: 0.32,
    clearanceControlOffset: new THREE.Vector3(0.12, 0.16, 0.08), // Smooth monotonic continuation
    directFocusClearanceControlOffset: new THREE.Vector3(0.18, 0.38, 0.22),
    exitControlOffset: new THREE.Vector3(0.24, 0.36, 0.18),
    approachControlOffset: new THREE.Vector3(-0.30, 0.20, -0.06),
    dockAnchor: { x: 0.5, y: 0.5 },
    travelStartFactor: 1.15,
    travelEndFactor: 0.45,
  },
  'right-ventricle': {
    detachOffset: new THREE.Vector3(0.30, -0.075, 0.25), // 1.25x outward pop-out
    directFocusDetachOffset: new THREE.Vector3(0.24, -0.06, 0.20),
    clearanceOffset: new THREE.Vector3(0.52, -0.14, 0.22), // Lower-forward safe corridor
    laneDepth: 0.22,
    clearanceControlOffset: new THREE.Vector3(0.14, -0.04, 0.00), // Smooth monotonic continuation
    directFocusClearanceControlOffset: new THREE.Vector3(0.38, -0.08, 0.20),
    exitControlOffset: new THREE.Vector3(0.38, 0.10, 0.14),
    approachControlOffset: new THREE.Vector3(-0.28, -0.14, -0.06),
    dockAnchor: { x: 0.5, y: 0.5 },
    travelStartFactor: 1.10,
    travelEndFactor: 0.45,
  },
  'left-atrium': {
    detachOffset: new THREE.Vector3(-0.3125, 0.25, -0.1875), // 1.25x outward pop-out
    directFocusDetachOffset: new THREE.Vector3(-0.25, 0.20, -0.15),
    clearanceOffset: new THREE.Vector3(-0.52, 0.46, -0.28), // Upper-back safe corridor
    laneDepth: -0.28,
    clearanceControlOffset: new THREE.Vector3(-0.13, 0.13, -0.06), // Smooth monotonic continuation
    directFocusClearanceControlOffset: new THREE.Vector3(-0.38, 0.32, -0.20),
    exitControlOffset: new THREE.Vector3(-0.38, 0.24, -0.10),
    approachControlOffset: new THREE.Vector3(0.28, 0.14, 0.06),
    dockAnchor: { x: 0.5, y: 0.5 },
    travelStartFactor: 1.10,
    travelEndFactor: 0.45,
  },
  'left-ventricle': {
    detachOffset: new THREE.Vector3(-0.075, -0.325, -0.10), // 1.25x outward pop-out
    directFocusDetachOffset: new THREE.Vector3(-0.06, -0.26, -0.08),
    clearanceOffset: new THREE.Vector3(-0.24, -0.56, -0.32), // Lower-deep-back safe corridor
    laneDepth: -0.32,
    clearanceControlOffset: new THREE.Vector3(-0.10, -0.15, -0.14), // Smooth monotonic continuation
    directFocusClearanceControlOffset: new THREE.Vector3(-0.14, -0.42, -0.22),
    exitControlOffset: new THREE.Vector3(-0.16, -0.38, -0.10),
    approachControlOffset: new THREE.Vector3(0.26, -0.20, 0.08),
    dockAnchor: { x: 0.5, y: 0.5 },
    travelStartFactor: 1.10,
    travelEndFactor: 0.45,
  },
};
