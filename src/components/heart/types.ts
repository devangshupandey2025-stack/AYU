import type * as THREE from 'three';
import type { LandingScrollSnapshot } from './heartScrollConfig';

export type ChamberMeshName =
  | 'VH_M_right_cardiac_atrium'
  | 'VH_M_heart_right_ventricle'
  | 'VH_M_left_cardiac_atrium'
  | 'VH_M_heart_left_ventricle';

export type ChamberId =
  | 'right-atrium'
  | 'right-ventricle'
  | 'left-atrium'
  | 'left-ventricle';

export type HeartNavigationMode = 'natural-scroll' | 'direct-focus';

export interface ChamberMetadata {
  meshName: ChamberMeshName;
  id: ChamberId;
  label: string;
  isAtrium: boolean;
  contractionFactor: number;
  phaseOffset: number;
}

export const CHAMBER_DEFINITIONS: Record<ChamberMeshName, ChamberMetadata> = {
  VH_M_right_cardiac_atrium: {
    meshName: 'VH_M_right_cardiac_atrium',
    id: 'right-atrium',
    label: 'Right Atrium',
    isAtrium: true,
    contractionFactor: 0.017,
    phaseOffset: 0.0,
  },
  VH_M_heart_right_ventricle: {
    meshName: 'VH_M_heart_right_ventricle',
    id: 'right-ventricle',
    label: 'Right Ventricle',
    isAtrium: false,
    contractionFactor: 0.030,
    phaseOffset: 0.16,
  },
  VH_M_left_cardiac_atrium: {
    meshName: 'VH_M_left_cardiac_atrium',
    id: 'left-atrium',
    label: 'Left Atrium',
    isAtrium: true,
    contractionFactor: 0.017,
    phaseOffset: 0.0,
  },
  VH_M_heart_left_ventricle: {
    meshName: 'VH_M_heart_left_ventricle',
    id: 'left-ventricle',
    label: 'Left Ventricle',
    isAtrium: false,
    contractionFactor: 0.030,
    phaseOffset: 0.16,
  },
};

export const CHAMBER_BY_ID: Record<ChamberId, ChamberMetadata> = {
  'right-atrium': CHAMBER_DEFINITIONS.VH_M_right_cardiac_atrium,
  'right-ventricle': CHAMBER_DEFINITIONS.VH_M_heart_right_ventricle,
  'left-atrium': CHAMBER_DEFINITIONS.VH_M_left_cardiac_atrium,
  'left-ventricle': CHAMBER_DEFINITIONS.VH_M_heart_left_ventricle,
};

export interface ChamberAccentStyle {
  color: string;
  glowColor: string;
  rgb: [number, number, number];
}

export const CHAMBER_ACCENT_COLORS: Record<ChamberId, ChamberAccentStyle> = {
  'right-atrium': {
    color: '#5F6F82', // Muted steel blue / slate
    glowColor: 'rgba(20, 28, 38, 0.25)',
    rgb: [95, 111, 130],
  },
  'right-ventricle': {
    color: '#5F6F82',
    glowColor: 'rgba(20, 28, 38, 0.25)',
    rgb: [95, 111, 130],
  },
  'left-atrium': {
    color: '#5F6F82',
    glowColor: 'rgba(20, 28, 38, 0.25)',
    rgb: [95, 111, 130],
  },
  'left-ventricle': {
    color: '#5F6F82',
    glowColor: 'rgba(20, 28, 38, 0.25)',
    rgb: [95, 111, 130],
  },
};

export interface ChamberBaseTransform {
  basePosition: THREE.Vector3;
  baseQuaternion: THREE.Quaternion;
  baseScale: THREE.Vector3;
  localGeometryCenter: THREE.Vector3;
}

export interface ChamberRegistryEntry {
  id: ChamberId;
  meshName: ChamberMeshName;
  solidMesh: THREE.Mesh;
  scrollGroup: THREE.Group;
  hoverGroup: THREE.Group;
  baseGroup: THREE.Group;
  pivotGroup: THREE.Group;
  scaleGroup: THREE.Group;
  offsetGroup: THREE.Group;
  baseTransform: ChamberBaseTransform;
  metadata: ChamberMetadata;
}

export interface HeartModelProps {
  /**
   * Heartbeat rate in BPM.
   * If undefined or invalid (<= 0, NaN), heartbeat relaxes to neutral diastole.
   */
  bpm?: number;
  /**
   * Enables/disables contraction animation. Phase continues advancing. Default true.
   */
  heartbeatEnabled?: boolean;
  /**
   * Optional external cardiac phase in [0, 1). When supplied, the local phase
   * integrator is bypassed and the myocardium is driven by this clock instead,
   * keeping contraction locked to an outside source (e.g. a shared rhythm
   * engine or measured R-peaks). Omit to keep the internal bpm-driven clock.
   */
  phaseRefOverride?: React.RefObject<number>;
  /** Active selected chamber identifier, if any. */
  selectedChamber?: ChamberId | null;
  /** Active hovered chamber identifier, if any. */
  hoveredChamber?: ChamberId | null;
  /** Callback fired when a chamber is clicked without dragging. */
  onSelectChamber?: (id: ChamberId) => void;
  /** Callback fired when hover state changes. */
  onHoverChamber?: (id: ChamberId | null) => void;
  /** Mutable layout and scroll snapshot for scroll-driven chamber choreography. */
  scrollSnapshotRef?: React.RefObject<LandingScrollSnapshot>;
}
