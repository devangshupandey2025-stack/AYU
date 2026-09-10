/**
 * HeartModel.js
 * 
 * Model loader and manager for the 3D Anatomical Human Heart.
 * Primary asset: VH_M_Heart.glb / models/heart.glb
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HeartNetwork } from './HeartNetwork.js';

export const CHAMBERS = {
  VH_M_right_cardiac_atrium: { id: 'right-atrium', label: 'Right Atrium' },
  VH_M_heart_right_ventricle: { id: 'right-ventricle', label: 'Right Ventricle' },
  VH_M_left_cardiac_atrium: { id: 'left-atrium', label: 'Left Atrium' },
  VH_M_heart_left_ventricle: { id: 'left-ventricle', label: 'Left Ventricle' },
};

export class HeartModel {
  /**
   * @param {Object} options
   * @param {string} [options.modelPath='VH_M_Heart.glb'] Path to the primary GLB asset
   * @param {string} [options.fallbackModelPath='models/heart.glb'] Fallback asset path
   * @param {Object} [options.heartConfig={}] Visual configuration from config.heart
   * @param {number} [options.targetSize=2.6] Target normalized dimension in scene units
   * @param {Function} [options.onProgress] Loading progress callback
   * @param {Function} [options.onLoad] Model ready callback
   * @param {Function} [options.onError] Error callback
   */
  constructor(options = {}) {
    this.options = options;
    this.modelPath = options.modelPath || 'VH_M_Heart.glb';
    this.fallbackModelPath = options.fallbackModelPath || 'models/heart.glb';
    this.heartConfig = options.heartConfig || {};
    this.targetSize = options.targetSize || 2.6;
    this.onProgress = options.onProgress || null;
    this.onLoad = options.onLoad || null;
    this.onError = options.onError || null;

    this.root = new THREE.Group();
    this.root.name = 'HeartModelRoot';

    this.isLoaded = false;
    this.modelMesh = null;
    this.network = null;
    this.baseScale = 1.0;
    this.chambers = new Map();
    this.hoveredChamber = null;
    this.selectedChamber = null;
    this.selectionMode = false;
    this.heartbeatEnabled = true;

    this.bounds = {
      box: new THREE.Box3(),
      sphere: new THREE.Sphere(),
      center: new THREE.Vector3(),
      size: new THREE.Vector3(),
    };
  }

  /**
   * Load the 3D heart asset with automatic fallback
   * @returns {Promise<THREE.Group>}
   */
  async load() {
    const loader = new GLTFLoader();

    // Try primary path first
    try {
      const gltf = await this._loadGltf(loader, this.modelPath);
      this._setupLoadedModel(gltf.scene);
      this.isLoaded = true;

      if (typeof this.onLoad === 'function') {
        this.onLoad(this);
      }
      return this.root;
    } catch (primaryErr) {
      console.warn(`Could not load primary model from '${this.modelPath}'. Trying fallback...`, primaryErr);

      // Try fallback path if different
      if (this.fallbackModelPath && this.fallbackModelPath !== this.modelPath) {
        try {
          const gltf = await this._loadGltf(loader, this.fallbackModelPath);
          this._setupLoadedModel(gltf.scene);
          this.isLoaded = true;

          if (typeof this.onLoad === 'function') {
            this.onLoad(this);
          }
          return this.root;
        } catch (fallbackErr) {
          console.error(`Fallback model '${this.fallbackModelPath}' also failed:`, fallbackErr);
        }
      }

      if (typeof this.onError === 'function') {
        this.onError(primaryErr);
      }
      return this.root;
    }
  }

  /**
   * Promise wrapper around GLTFLoader
   * @private
   */
  _loadGltf(loader, url) {
    const targetUrl = typeof window !== 'undefined' && window.location
      ? new URL(url, window.location.href).href
      : url;

    return new Promise((resolve, reject) => {
      loader.load(
        targetUrl,
        (gltf) => resolve(gltf),
        (xhr) => {
          if (xhr.lengthComputable && typeof this.onProgress === 'function') {
            const percent = Math.round((xhr.loaded / xhr.total) * 100);
            this.onProgress(percent);
          }
        },
        (err) => reject(err)
      );
    });
  }

  /**
   * Setup materials, center, and scale the loaded scene
   * @private
   */
  _setupLoadedModel(modelScene) {
    this.modelMesh = modelScene;
    this.root.add(modelScene);

    // Normalize and center at origin
    this._normalizeAndCenter(modelScene);

    // Construct the 4-layer translucent triangular network
    this.network = new HeartNetwork(modelScene, this.heartConfig);
    this.root.add(this.network.group);

    this._registerChambers(modelScene);

    // Apply upright anatomical presentation rotation
    if (this.heartConfig.initialRotation) {
      const rot = this.heartConfig.initialRotation;
      this.root.rotation.set(rot[0], rot[1], rot[2]);
    }
  }

  _registerChambers(modelScene) {
    modelScene.traverse((mesh) => {
      if (!mesh.isMesh || !CHAMBERS[mesh.name]) return;

      // HeartNetwork assigns a shared translucent material. Each interactive
      // chamber gets its own copy so its emphasis never changes its neighbours.
      mesh.material = mesh.material.clone();
      mesh.material.emissive = new THREE.Color(0x000000);
      mesh.material.emissiveIntensity = 0;
      mesh.userData.basePosition = mesh.position.clone();
      mesh.userData.baseScale = mesh.scale.clone();
      mesh.userData.baseOpacity = mesh.material.opacity;
      mesh.geometry.computeBoundingBox();
      mesh.userData.geometryCenter = mesh.geometry.boundingBox.getCenter(new THREE.Vector3());
      mesh.userData.chamber = CHAMBERS[mesh.name];
      this.chambers.set(mesh.name, mesh);
    });
  }

  getChamberFromObject(object) {
    let candidate = object;
    while (candidate && candidate !== this.root) {
      if (this.chambers.has(candidate.name)) return candidate;
      candidate = candidate.parent;
    }
    return null;
  }

  getChamberData(name) {
    return this.chambers.get(name)?.userData.chamber || null;
  }

  getChamberWorldCenter(mesh) {
    if (!mesh?.userData.geometryCenter) return new THREE.Vector3();
    mesh.updateWorldMatrix(true, false);
    return mesh.userData.geometryCenter.clone().applyMatrix4(mesh.matrixWorld);
  }

  setHovered(name) {
    this.hoveredChamber = this.chambers.has(name) ? name : null;
  }

  selectChamber(name) {
    this.selectedChamber = this.chambers.has(name) ? name : null;
    this.hoveredChamber = null;
    this.selectionMode = Boolean(this.selectedChamber);
    this._applySelectionVisibility();
    return this.getChamberData(name);
  }

  clearSelection() {
    this.selectedChamber = null;
    this.hoveredChamber = null;
    this.selectionMode = false;
    this._applySelectionVisibility();
  }

  _applySelectionVisibility() {
    if (!this.modelMesh) return;
    // Keep the complete heart anchored in the scene. The information cards
    // sit above the fixed canvas, so the selected chamber naturally remains
    // behind its card while the surrounding heart never disappears.
    this.modelMesh.traverse((child) => {
      if (child.isMesh) child.visible = true;
    });
    if (this.network?.group) this.network.group.visible = true;
  }

  /**
   * Animate only independently-addressable chambers. The supplied GLB has no
   * rig or morph targets, so this deliberately does not pretend to deform the
   * myocardium; it provides interaction emphasis without a fake whole-heart
   * bounce.
   */
  updateInteraction(camera, delta, time = 0) {
    if (!camera) return;
    const smoothing = 1 - Math.exp(-delta * 10);
    const cameraPosition = new THREE.Vector3();
    const chamberPosition = new THREE.Vector3();
    const worldDirection = new THREE.Vector3();
    const localDirection = new THREE.Vector3();

    camera.getWorldPosition(cameraPosition);
    this.chambers.forEach((mesh, name) => {
      const isSelected = name === this.selectedChamber;
      const isHovered = name === this.hoveredChamber;
      // Hover is deliberately restrained; selection is more pronounced but
      // remains close enough that the anatomical assembly stays coherent.
      const emphasis = isSelected ? 0.24 : (isHovered ? 0.035 : 0);
      const dimmed = this.selectedChamber && !isSelected;

      mesh.getWorldPosition(chamberPosition);
      worldDirection.copy(cameraPosition).sub(chamberPosition).normalize();
      localDirection.copy(worldDirection).transformDirection(
        new THREE.Matrix4().extractRotation(mesh.parent.matrixWorld).invert()
      );

      const targetPosition = mesh.userData.basePosition.clone()
        .addScaledVector(localDirection, emphasis);

      // A short systolic contraction, sequenced slightly between the atria
      // and ventricles. Each mesh contracts around its own geometry centre so
      // the heart reads as alive without moving or bouncing as one object.
      const phaseOffset = name.includes('atrium') ? 0 : 0.16;
      const phase = (time * 1.12 + phaseOffset) % 1;
      const systole = this.heartbeatEnabled
        ? Math.pow(Math.max(0, Math.sin(phase * Math.PI)), 5)
        : 0;
      const contraction = name.includes('ventricle') ? 0.030 : 0.017;
      const beatScale = 1 - systole * contraction;
      targetPosition.addScaledVector(mesh.userData.geometryCenter, 1 - beatScale);
      mesh.position.lerp(targetPosition, smoothing);
      const targetScale = mesh.userData.baseScale.clone().multiplyScalar(beatScale);
      mesh.scale.lerp(targetScale, smoothing);

      mesh.material.emissive.setHex((isSelected || isHovered) ? 0x2dd4bf : 0x000000);
      mesh.material.emissiveIntensity = THREE.MathUtils.lerp(
        mesh.material.emissiveIntensity || 0,
        isSelected ? 0.65 : (isHovered ? 0.28 : 0),
        smoothing
      );
      // Do not pull the rest of the heart into the content view. It remains in
      // place while the selected chamber alone moves beneath its information.
      const opacity = dimmed ? mesh.userData.baseOpacity * 0.78 : mesh.userData.baseOpacity;
      mesh.material.opacity = THREE.MathUtils.lerp(mesh.material.opacity, opacity, smoothing);
    });
  }

  /**
   * Centers the model at origin (0, 0, 0) and scales it to fit targetSize
   * @private
   */
  _normalizeAndCenter(object) {
    object.position.set(0, 0, 0);
    object.scale.set(1, 1, 1);
    object.updateMatrixWorld(true);

    this.bounds.box.setFromObject(object);
    this.bounds.box.getCenter(this.bounds.center);
    this.bounds.box.getSize(this.bounds.size);

    const maxDim = Math.max(this.bounds.size.x, this.bounds.size.y, this.bounds.size.z);
    const scaleFactor = maxDim > 0 ? this.targetSize / maxDim : 1;
    this.baseScale = scaleFactor;

    // Offset position to center at (0, 0, 0)
    object.position.x = -this.bounds.center.x * scaleFactor;
    object.position.y = -this.bounds.center.y * scaleFactor;
    object.position.z = -this.bounds.center.z * scaleFactor;
    object.scale.setScalar(scaleFactor);

    object.updateMatrixWorld(true);

    // Refresh bounds
    this.bounds.box.setFromObject(this.root);
    this.bounds.box.getCenter(this.bounds.center);
    this.bounds.box.getSize(this.bounds.size);
    this.bounds.box.getBoundingSphere(this.bounds.sphere);
  }

  /**
   * Ambient pulse and network updates
   * @param {number} time Elapsed time in seconds
   */
  updatePulse(time) {
    if (this.network) {
      this.network.update(this.heartbeatEnabled ? time : 0);
    }
  }

  /**
   * Resource disposal
   */
  dispose() {
    if (this.network) {
      this.network.dispose();
      this.network = null;
    }

    this.root.traverse((child) => {
      if (child.isMesh) {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          if (Array.isArray(child.material)) {
            child.material.forEach((m) => m.dispose());
          } else {
            child.material.dispose();
          }
        }
      }
    });

    this.root.clear();
    this.modelMesh = null;
  }
}
