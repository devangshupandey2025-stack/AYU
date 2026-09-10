/**
 * Lighting.js
 * 
 * Clinical studio lighting rig for anatomical human heart visualization.
 * Designed to accentuate cardiac sulci, chambers, valves, and silhouette.
 */

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export class Lighting {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.WebGLRenderer} renderer
   */
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;

    this.group = new THREE.Group();
    this.group.name = 'LightingRig';
    this.scene.add(this.group);

    this.lights = {};
    this.pmremGenerator = null;
    this.envMap = null;

    this._setupLights();
    this._setupEnvironment();
  }

  _setupLights() {
    // 1. Ambient Baseline (Hemisphere Light: crisp sky, gentle floor)
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x1e293b, 0.9);
    hemiLight.position.set(0, 6, 0);
    this.group.add(hemiLight);
    this.lights.hemi = hemiLight;

    // 2. Key Light (Upper-Right Anterior)
    // Casts crisp highlights over anterior surface and sulci
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.8);
    keyLight.position.set(3.2, 3.6, 3.6);
    this.group.add(keyLight);
    this.lights.key = keyLight;

    // 3. Fill Light (Upper-Left Anterior)
    // Softens shadows and illuminates left ventricle and pulmonary trunk
    const fillLight = new THREE.DirectionalLight(0xf1f5f9, 1.4);
    fillLight.position.set(-3.2, 1.6, 2.6);
    this.group.add(fillLight);
    this.lights.fill = fillLight;

    // 4. Rim / Silhouette Light (Posterior Inferior)
    // Outlines the cardiac silhouette crisply against the pitch-black #000000 background
    const rimLight = new THREE.DirectionalLight(0xffffff, 2.6);
    rimLight.position.set(0.0, 2.0, -3.8);
    this.group.add(rimLight);
    this.lights.rim = rimLight;

    // 5. Subtle Inferior Bounce Light
    // Prevents apex and diaphragmatic surface from disappearing into black
    const bounceLight = new THREE.DirectionalLight(0xe2e8f0, 0.7);
    bounceLight.position.set(0.0, -3.0, 1.0);
    this.group.add(bounceLight);
    this.lights.bounce = bounceLight;
  }

  _setupEnvironment() {
    if (!this.renderer) return;

    try {
      this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
      this.pmremGenerator.compileEquirectangularShader();

      const roomEnv = new RoomEnvironment();
      this.envMap = this.pmremGenerator.fromScene(roomEnv, 0.04).texture;
      this.scene.environment = this.envMap;
      roomEnv.dispose();
    } catch (e) {
      console.warn('PMREM environment generation skipped:', e);
    }
  }

  dispose() {
    if (this.envMap) {
      this.envMap.dispose();
      this.scene.environment = null;
    }
    if (this.pmremGenerator) {
      this.pmremGenerator.dispose();
    }
    this.group.clear();
    this.scene.remove(this.group);
  }
}
