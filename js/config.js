/**
 * config.js
 * 
 * Central Configuration for the Futuristic Translucent Anatomical Heart Experience.
 * Tuned to match the reference image:
 * - Pure black background #000000
 * - Deep, glossy translucent anatomical volume with clearcoat and smooth depth
 * - Restrained, readable triangular wireframe (cellSize: 0.18, delicate lines)
 * - Distinct, glowing vertex nodes (size: 0.036, sparse ~500 hubs)
 * - Upright anatomical presentation
 * - Smooth, razor-thin white/silver rim silhouette
 */

export const config = {
  // Primary 3D Asset
  modelPath: 'models/VH_M_Heart.glb',
  fallbackModelPath: 'models/heart.glb',

  // Canvas & Background
  backgroundColor: 0x000000,

  // Heart Visualization Settings
  heart: {
    // 1. Smooth Translucent Anatomical Volume
    surface: {
      outerColor: 0x7a1724,       // Anatomical crimson, readable on black
      outerOpacity: 1,
      outerRoughness: 0.34,
      outerMetalness: 0.06,
      outerTransmission: 0,
      clearcoat: 0.58,
      clearcoatRoughness: 0.18,
      
      internalColor: 0x3d0b16,
      internalOpacity: 0.34,
      internalRoughness: 0.40,
      internalTransmission: 0.08,
      
      ior: 1.32,
      flatShading: false,         // Smooth anatomical depth
    },

    // 2. Delicate Triangular Wireframe Network
    wireframe: {
      cellSize: 0.32,             // Fewer, cleaner segments; avoids visual/performance chatter
      color: 0xfda4af,
      opacity: 0.14,
    },

    // 3. Sparse Glowing Vertex Nodes
    nodes: {
      enabled: true,
      color: 0xfce7f3,
      size: 0.036,                // Distinguishable, glowing circular points
      opacity: 0.78,
      sampleRate: 0.14,
    },

    // 4. Subtle Smooth Outer Silhouette / Rim Glow
    rimGlow: {
      enabled: true,
      color: 0xfb7185,
      opacity: 0.66,
      rimPower: 3.5,              // Tightly focused at grazing silhouette angles
    },

    // Global Settings
    targetSize: 2.2,
    // GLB is Y-up. This small calibration preserves its upright exported pose
    // while presenting the anterior surface cleanly to the camera.
    // Rotate the source's diagonal base-to-apex axis upright: base at top,
    // apex downward, like the heart's position in the body.
    // Default (reset) view: the requested 90° horizontal rotation while
    // preserving the upright base-to-apex presentation.
    initialRotation: [0.10, 1.39, -1.05],
    autoRotate: false,          // Interactive default
  },

  // Camera Settings
  camera: {
    fov: 38,
    near: 0.1,
    far: 50,
    position: [0.0, 0.1, 4.8],
    filmOffset: 0,
  },

  // Controls Settings
  controls: {
    enableDamping: true,
    dampingFactor: 0.05,
    minDistance: 2.0,
    maxDistance: 7.0,
    autoRotateSpeed: 2.1,
    // Full horizontal anatomical orbit. Polar angle remains locked in Controls.
    minYRotation: -Infinity,
    maxYRotation: Infinity,
  }
};
