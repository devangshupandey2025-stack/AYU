/**
 * HeartExperience.js
 * 
 * Main 3D Scene Orchestrator for the Anatomical Heart Experience.
 */

import * as THREE from 'three';
import { Controls } from './Controls.js';
import { Lighting } from './Lighting.js';
import { HeartModel } from './HeartModel.js';

export class HeartExperience {
  /**
   * @param {HTMLElement} container
   * @param {Object} [options={}]
   */
  constructor(container, options = {}) {
    this.container = container;
    this.options = options;

    this.width = container.clientWidth || window.innerWidth;
    this.height = container.clientHeight || window.innerHeight;

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.lighting = null;
    this.heartModel = null;

    this.animationId = null;
    this.clock = new THREE.Clock();
    this.isDestroyed = false;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.focusTarget = null;
    this.focusCameraPosition = null;
    this.defaultCameraPosition = null;
    this.defaultTarget = new THREE.Vector3();
    this._lastFrameTime = 0;
    this._pointerDown = null;

    this._onResize = this._onResize.bind(this);
    this._renderLoop = this._renderLoop.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);

    this._init();
  }

  _init() {
    // 1. Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(this.options.backgroundColor ?? 0x000000);

    // 2. Camera
    const camCfg = this.options.camera || {};
    const aspect = this.width / (this.height || 1);
    this.camera = new THREE.PerspectiveCamera(
      camCfg.fov ?? 40,
      aspect,
      camCfg.near ?? 0.1,
      camCfg.far ?? 50
    );
    const pos = camCfg.position || [0.15, 0.2, 4.2];
    this.camera.position.set(pos[0], pos[1], pos[2]);
    // Off-axis framing preserves the model's own pivot while making room for
    // the editorial copy on the left.
    this.camera.filmOffset = camCfg.filmOffset ?? 0;
    this.camera.updateProjectionMatrix();

    // 3. WebGL Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setSize(this.width, this.height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

    // PBR Tonemapping & sRGB output
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.container.appendChild(this.renderer.domElement);

    // 4. Controls
    const ctrlCfg = this.options.controls || {};
    this.controls = new Controls(this.camera, this.renderer.domElement, {
      enableDamping: ctrlCfg.enableDamping ?? true,
      dampingFactor: ctrlCfg.dampingFactor ?? 0.05,
      minDistance: ctrlCfg.minDistance ?? 1.6,
      maxDistance: ctrlCfg.maxDistance ?? 7.0,
      autoRotate: this.options.autoRotate ?? false,
      autoRotateSpeed: ctrlCfg.autoRotateSpeed ?? 0.8,
      minYRotation: ctrlCfg.minYRotation ?? -45,
      maxYRotation: ctrlCfg.maxYRotation ?? 45,
      polarAngle: ctrlCfg.polarAngle,
    });
    this.controls.controls.saveState();
    this.defaultCameraPosition = this.camera.position.clone();

    // 5. Lighting
    this.lighting = new Lighting(this.scene, this.renderer);

    // 6. Heart Model
    this.heartModel = new HeartModel({
      modelPath: this.options.modelPath || 'VH_M_Heart.glb',
      fallbackModelPath: this.options.fallbackModelPath || 'models/heart.glb',
      heartConfig: this.options.heart || {},
      targetSize: this.options.targetSize || 2.6,
      onProgress: this.options.onProgress,
      onLoad: this.options.onLoad,
      onError: this.options.onError,
    });

    this.scene.add(this.heartModel.root);
    this.heartModel.load();

    // 7. Event Listeners
    window.addEventListener('resize', this._onResize, { passive: true });
    window.addEventListener('orientationchange', this._onResize, { passive: true });
    this.renderer.domElement.addEventListener('pointermove', this._onPointerMove, { passive: true });
    this.renderer.domElement.addEventListener('pointerdown', this._onPointerDown, { passive: true });
    this.renderer.domElement.addEventListener('pointerup', this._onPointerUp, { passive: true });
    this.renderer.domElement.addEventListener('pointerleave', () => this._setHovered(null));

    // 8. Start Loop
    this.clock.start();
    this._renderLoop();
  }

  _renderLoop() {
    if (this.isDestroyed) return;

    this.animationId = requestAnimationFrame(this._renderLoop);

    const delta = Math.min(this.clock.getDelta(), 0.1);
    const elapsedTime = this.clock.elapsedTime;

    if (this.controls) {
      this.controls.update();
    }

    const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;

    if (this.heartModel && !prefersReducedMotion) {
      this.heartModel.updatePulse(elapsedTime, 65);
    }
    if (this.heartModel) {
      this.heartModel.updateInteraction(this.camera, prefersReducedMotion ? 1 : delta, prefersReducedMotion ? 0 : elapsedTime);
    }
    this._updateCameraFocus(prefersReducedMotion ? 1 : delta);

    this.renderer.render(this.scene, this.camera);
  }

  _onResize() {
    if (!this.container || !this.renderer || !this.camera) return;

    this.width = this.container.clientWidth || window.innerWidth;
    this.height = this.container.clientHeight || window.innerHeight;

    this.camera.aspect = this.width / (this.height || 1);

    // Dynamic responsive FOV
    if (this.width < 640) {
      this.camera.fov = 48; // Mobile
    } else if (this.width < 1024) {
      this.camera.fov = 44; // Tablet
    } else {
      this.camera.fov = 40; // Desktop
    }

    this.camera.updateProjectionMatrix();

    this.renderer.setSize(this.width, this.height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  }

  _getIntersection(event) {
    if (!this.heartModel?.isLoaded) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.heartModel.modelMesh, true);
    return hits.length ? this.heartModel.getChamberFromObject(hits[0].object) : null;
  }

  _setHovered(mesh) {
    const nextName = mesh?.name || null;
    if (nextName === this._hoveredName) return;
    this._hoveredName = nextName;
    this.heartModel?.setHovered(nextName);
    this.renderer.domElement.style.cursor = nextName ? 'pointer' : 'grab';
    if (typeof this.options.onHover === 'function') {
      this.options.onHover(mesh?.userData.chamber || null);
    }
  }

  _onPointerMove(event) {
    this._setHovered(this._getIntersection(event));
  }

  _onPointerDown(event) {
    this._pointerDown = { x: event.clientX, y: event.clientY };
  }

  _onPointerUp(event) {
    const pointerDown = this._pointerDown;
    this._pointerDown = null;
    // OrbitControls owns drag gestures. Treat only a near-stationary release
    // as a chamber selection, keeping horizontal 360° rotation predictable.
    if (!pointerDown || Math.hypot(
      event.clientX - pointerDown.x,
      event.clientY - pointerDown.y,
    ) > 6) return;
    const mesh = this._getIntersection(event);
    if (!mesh) return;
    const chamber = this.heartModel.selectChamber(mesh.name);
    this.focusChamber(mesh);
    if (typeof this.options.onSelect === 'function') this.options.onSelect(chamber);
  }

  focusChamber(mesh) {
    if (!mesh) return;
    // Keep the camera's fixed world-Y pivot intact. Selection moves only the
    // chamber; changing OrbitControls' target here made drag and auto-rotate
    // appear to wander after a click.
    this.focusTarget = null;
    this.focusCameraPosition = null;
    this.setAutoRotate(false);
  }

  setAutoRotate(enabled) {
    if (!this.controls?.controls) return;
    this.controls.controls.autoRotate = Boolean(enabled);
    if (typeof this.options.onAutoRotateChange === 'function') {
      this.options.onAutoRotateChange(this.controls.controls.autoRotate);
    }
  }

  resetView() {
    this.heartModel?.clearSelection();
    this.focusTarget = null;
    this.focusCameraPosition = null;
    this.controls?.reset();
    if (typeof this.options.onHover === 'function') this.options.onHover(null);
  }

  _updateCameraFocus(delta) {
    if (!this.focusTarget || !this.focusCameraPosition) return;
    const smoothing = 1 - Math.exp(-delta * 4.5);
    this.controls.controls.target.lerp(this.focusTarget, smoothing);
    this.camera.position.lerp(this.focusCameraPosition, smoothing);
    if (this.camera.position.distanceTo(this.focusCameraPosition) < 0.002) {
      this.camera.position.copy(this.focusCameraPosition);
      this.controls.controls.target.copy(this.focusTarget);
    }
  }

  dispose() {
    this.isDestroyed = true;

    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
    }

    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('orientationchange', this._onResize);
    this.renderer.domElement.removeEventListener('pointermove', this._onPointerMove);
    this.renderer.domElement.removeEventListener('click', this._onClick);

    if (this.controls) {
      this.controls.dispose();
      this.controls = null;
    }

    if (this.lighting) {
      this.lighting.dispose();
      this.lighting = null;
    }

    if (this.heartModel) {
      this.heartModel.dispose();
      this.heartModel = null;
    }

    if (this.renderer) {
      this.renderer.dispose();
      if (this.renderer.domElement && this.renderer.domElement.parentNode) {
        this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
      }
      this.renderer = null;
    }

    this.scene = null;
    this.camera = null;
  }
}
