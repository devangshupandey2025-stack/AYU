/**
 * Controls.js
 * 
 * Interactive orbit camera controls wrapper around Three.js OrbitControls.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export class Controls {
  /**
   * @param {THREE.Camera} camera
   * @param {HTMLElement} domElement
   * @param {Object} [options={}]
   */
  constructor(camera, domElement, options = {}) {
    this.camera = camera;
    this.domElement = domElement;
    this.controls = new OrbitControls(camera, domElement);

    // Smooth inertia / damping
    this.controls.enableDamping = options.enableDamping ?? true;
    this.controls.dampingFactor = options.dampingFactor ?? 0.05;

    // Zoom limits (mouse wheel & pinch zoom)
    this.controls.enableZoom = options.enableZoom ?? true;
    this.controls.minDistance = options.minDistance ?? 1.6;
    this.controls.maxDistance = options.maxDistance ?? 7.0;

    // Pan strictly disabled — heart remains locked at origin (0, 0, 0)
    this.controls.enablePan = false;
    this.controls.autoRotate = options.autoRotate ?? false;
    this.controls.autoRotateSpeed = options.autoRotateSpeed ?? 0.8;

    // Lock polar angle to completely disable vertical tilt (X-axis rotation)
    // Both minPolarAngle and maxPolarAngle are fixed to the default front-facing elevation
    const initialPolarAngle = this.controls.getPolarAngle();
    const lockedPolar = options.polarAngle !== undefined ? options.polarAngle : initialPolarAngle;
    this.controls.minPolarAngle = lockedPolar;
    this.controls.maxPolarAngle = lockedPolar;

    // Horizontal Y-axis orbit. Defaults to an unrestricted 360° rotation.
    this.initialAzimuth = this.controls.getAzimuthalAngle();
    this.minYRotation = options.minYRotation ?? -45;
    this.maxYRotation = options.maxYRotation ?? 45;

    this.controls.minAzimuthAngle = Number.isFinite(this.minYRotation)
      ? this.initialAzimuth + THREE.MathUtils.degToRad(this.minYRotation)
      : -Infinity;
    this.controls.maxAzimuthAngle = Number.isFinite(this.maxYRotation)
      ? this.initialAzimuth + THREE.MathUtils.degToRad(this.maxYRotation)
      : Infinity;

    // Touch support for mobile: 1-finger horizontal rotation, 2-finger pinch zoom
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
  }

  /**
   * Update controls damping on each animation frame
   */
  update() {
    this.controls.update();
  }

  /**
   * Current horizontal Y-axis rotation in degrees relative to front-facing
   * @returns {number}
   */
  getYRotationDeg() {
    return THREE.MathUtils.radToDeg(this.controls.getAzimuthalAngle() - this.initialAzimuth);
  }

  /**
   * Current polar elevation angle in radians
   * @returns {number}
   */
  getPolarAngle() {
    return this.controls.getPolarAngle();
  }

  /**
   * Dynamically update horizontal Y-axis rotation limits
   * @param {number} minDeg Minimum angle in degrees (e.g. -45)
   * @param {number} maxDeg Maximum angle in degrees (e.g. 45)
   */
  setRotationLimits(minDeg, maxDeg) {
    this.minYRotation = minDeg;
    this.maxYRotation = maxDeg;
    this.controls.minAzimuthAngle = Number.isFinite(minDeg)
      ? this.initialAzimuth + THREE.MathUtils.degToRad(minDeg)
      : -Infinity;
    this.controls.maxAzimuthAngle = Number.isFinite(maxDeg)
      ? this.initialAzimuth + THREE.MathUtils.degToRad(maxDeg)
      : Infinity;
  }

  /**
   * Reset camera to front-facing default orientation
   */
  reset() {
    this.controls.reset();
    const lockedPolar = this.controls.getPolarAngle();
    this.controls.minPolarAngle = lockedPolar;
    this.controls.maxPolarAngle = lockedPolar;
    this.setRotationLimits(this.minYRotation, this.maxYRotation);
  }

  dispose() {
    this.controls.dispose();
  }
}
