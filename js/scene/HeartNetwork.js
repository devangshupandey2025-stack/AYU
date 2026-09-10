/**
 * HeartNetwork.js
 * 
 * Futuristic Translucent Triangular Anatomical Heart Network Engine.
 * 
 * Visual Hierarchy matching the reference image:
 * 1. Pure black background #000000
 * 2. Smooth translucent anatomical volume (original high-res VH_M_Heart.glb anatomy with internal visibility)
 * 3. Delicate, readable triangular wireframe (restrained density, thin silver-gray lines, open facets)
 * 4. Sparse glowing vertex nodes (distinct white circular points with soft radial glow at mesh intersections)
 * 5. Smooth, thin white/silver rim silhouette tracing the outer anatomical contours
 */

import * as THREE from 'three';

/**
 * External envelope meshes forming the outer anatomical chambers.
 * Only these 4 meshes should receive outer wireframe lines, node points,
 * and the outer silhouette rim glow.
 */
const OUTER_CHAMBER_NAMES = new Set([
  'VH_M_heart_left_ventricle',
  'VH_M_heart_right_ventricle',
  'VH_M_left_cardiac_atrium',
  'VH_M_right_cardiac_atrium',
]);

/**
 * Legitimate internal anatomical structures (valves, septum, papillary muscles).
 * These are preserved inside the translucent volume with subtle depth shading,
 * but NEVER receive outer rim glows or wireframe network nodes.
 */
const INTERNAL_MESH_NAMES = new Set([
  'VH_M_interventricular_septum',
  'VH_M_mitral_valve',
  'VH_M_tricuspid_valve',
  'VH_M_aortic_valve',
  'VH_M_pulmonary_valve',
  'VH_M_papillary_muscle_of_heart_anterior',
  'VH_M_papillary_muscle_of_heart_anterolateral',
  'VH_M_papillary_muscle_of_heart_medial',
  'VH_M_papillary_muscle_of_heart_posterior',
  'VH_M_papillary_muscle_of_heart_posteromedial',
]);

/**
 * Creates an anti-aliased soft circular particle texture using DataTexture.
 * Concentrated bright center with a smooth luminous radial glow falloff.
 */
function createCircleDataTexture(size = 64) {
  const data = new Uint8Array(size * size * 4);
  const center = size / 2;
  const maxRadius = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = x - center + 0.5;
      const dy = y - center + 0.5;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const norm = Math.min(1, dist / maxRadius);

      // Core: crisp bright center, outer: smooth luminous exponential/cosine glow
      const alpha = norm >= 1 ? 0 : Math.pow(Math.cos(norm * Math.PI * 0.5), 1.8);
      const val = Math.round(alpha * 255);

      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = val;
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

export class HeartNetwork {
  /**
   * @param {THREE.Object3D} sourceModel Centered & normalized VH_M_Heart hierarchy
   * @param {Object} [config={}] Configuration settings from config.heart
   */
  constructor(sourceModel, config = {}) {
    this.sourceModel = sourceModel;
    this.config = {
      surface: {
        outerColor: config.surface?.outerColor ?? 0x080f1e,
        outerOpacity: config.surface?.outerOpacity ?? 0.22,
        outerRoughness: config.surface?.outerRoughness ?? 0.22,
        outerMetalness: config.surface?.outerMetalness ?? 0.06,
        outerTransmission: config.surface?.outerTransmission ?? 0.62,
        clearcoat: config.surface?.clearcoat ?? 0.75,
        clearcoatRoughness: config.surface?.clearcoatRoughness ?? 0.18,
        internalColor: config.surface?.internalColor ?? 0x060b16,
        internalOpacity: config.surface?.internalOpacity ?? 0.12,
        internalRoughness: config.surface?.internalRoughness ?? 0.40,
        internalTransmission: config.surface?.internalTransmission ?? 0.45,
        ior: config.surface?.ior ?? 1.32,
        flatShading: config.surface?.flatShading ?? false,
      },
      wireframe: {
        cellSize: config.wireframe?.cellSize ?? 0.165,
        color: config.wireframe?.color ?? 0xcbd5e1,
        opacity: config.wireframe?.opacity ?? 0.20,
      },
      nodes: {
        enabled: config.nodes?.enabled ?? true,
        color: config.nodes?.color ?? 0xffffff,
        size: config.nodes?.size ?? 0.038,
        opacity: config.nodes?.opacity ?? 0.95,
        sampleRate: config.nodes?.sampleRate ?? 0.45,
      },
      rimGlow: {
        enabled: config.rimGlow?.enabled ?? true,
        color: config.rimGlow?.color ?? 0xffffff,
        opacity: config.rimGlow?.opacity ?? 0.55,
        rimPower: config.rimGlow?.rimPower ?? 3.5,
      },
    };

    this.group = new THREE.Group();
    this.group.name = 'FuturisticHeartNetwork';

    this.particleTexture = createCircleDataTexture(64);
    this.disposables = [];
    this.materials = [];
    this.silhouetteUniforms = null;

    this._buildVisualization();
  }

  _buildVisualization() {
    this.sourceModel.updateMatrixWorld(true);

    const outerMeshes = [];
    const internalMeshes = [];

    this.sourceModel.traverse((child) => {
      if (child.isMesh && child.geometry) {
        if (OUTER_CHAMBER_NAMES.has(child.name)) {
          outerMeshes.push(child);
        } else {
          internalMeshes.push(child);
        }
      }
    });
    if (outerMeshes.length === 0) return;

    // -------------------------------------------------------------------------
    // 1. Smooth Translucent Anatomical Volume Layer
    // Keep original high-res meshes intact for smooth anatomical contours & depth
    // -------------------------------------------------------------------------
    const outerSurfaceMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(this.config.surface.outerColor),
      roughness: this.config.surface.outerRoughness,
      metalness: this.config.surface.outerMetalness,
      transmission: this.config.surface.outerTransmission,
      clearcoat: this.config.surface.clearcoat,
      clearcoatRoughness: this.config.surface.clearcoatRoughness,
      thickness: 0.4,
      ior: this.config.surface.ior,
      // The source contains intersecting surfaces. Transparent double-sided
      // rendering causes Safari/WebGL to sort them per mesh, producing the
      // square, choppy-looking patches visible on the heart. A depth-writing
      // front surface produces a stable, clean anatomical silhouette.
      transparent: false,
      opacity: 1,
      depthWrite: true,
      side: THREE.FrontSide,
      vertexColors: false,
      flatShading: this.config.surface.flatShading,
    });
    this.materials.push(outerSurfaceMat);

    outerMeshes.forEach((mesh) => {
      mesh.material = outerSurfaceMat;
      mesh.visible = true;
    });

    // Internal anatomy: faint smoky depth
    const internalSurfaceMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(this.config.surface.internalColor),
      roughness: this.config.surface.internalRoughness,
      metalness: 0.02,
      transmission: 0,
      thickness: 0.3,
      transparent: false,
      opacity: 1,
      depthWrite: true,
      side: THREE.FrontSide,
      vertexColors: false,
      flatShading: false,
    });
    this.materials.push(internalSurfaceMat);

    internalMeshes.forEach((mesh) => {
      mesh.material = internalSurfaceMat;
      mesh.visible = true;
    });

    // -------------------------------------------------------------------------
    // 2. Smooth Outer Silhouette / Rim Glow Layer
    // Rendered on clones of the smooth original outer meshes for a razor-thin,
    // continuous luminous perimeter without facet artifacts
    // -------------------------------------------------------------------------
    if (this.config.rimGlow.enabled) {
      this.silhouetteUniforms = {
        uSilhouetteColor: { value: new THREE.Color(this.config.rimGlow.color) },
        uSilhouetteOpacity: { value: this.config.rimGlow.opacity },
        uRimPower: { value: this.config.rimGlow.rimPower },
      };

      const rimMat = new THREE.ShaderMaterial({
        uniforms: this.silhouetteUniforms,
        vertexShader: /* glsl */ `
          varying vec3 vNormal;
          varying vec3 vViewPosition;
          void main() {
            vNormal = normalize(normalMatrix * normal);
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            vViewPosition = -mvPosition.xyz;
            gl_Position = projectionMatrix * mvPosition;
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vNormal;
          varying vec3 vViewPosition;
          uniform vec3 uSilhouetteColor;
          uniform float uSilhouetteOpacity;
          uniform float uRimPower;
          void main() {
            vec3 normal = normalize(vNormal);
            vec3 viewDir = normalize(vViewPosition);
            float NdotV = abs(dot(normal, viewDir));
            // Concentrated strictly at grazing outer silhouette angles
            float rim = pow(1.0 - NdotV, uRimPower);
            if (rim < 0.015) discard;
            gl_FragColor = vec4(uSilhouetteColor, rim * uSilhouetteOpacity);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.FrontSide,
      });
      this.materials.push(rimMat);

      this.rimMeshes = [];
      outerMeshes.forEach((mesh) => {
        const rimMesh = new THREE.Mesh(mesh.geometry, rimMat);
        rimMesh.name = `SmoothRim_${mesh.name}`;
        mesh.add(rimMesh);
        this.rimMeshes.push(rimMesh);
      });
    }

    // -------------------------------------------------------------------------
    // 3. Derive Unified Triangular Network from Outer Surfaces
    // Using a shared global spatial key so adjacent chambers merge into one surface
    // -------------------------------------------------------------------------
    const cs = this.config.wireframe.cellSize;
    const v = new THREE.Vector3();
    const cellMap = new Map();
    const globalNodes = [];
    const linePositions = [];
    const edgeSet = new Set();

    outerMeshes.forEach((mesh) => {
      const geom = mesh.geometry;
      const posAttr = geom.attributes.position;
      if (!posAttr) return;

      const idxAttr = geom.index;
      const worldMatrix = mesh.matrixWorld;
      const localRemap = new Int32Array(posAttr.count);

      for (let i = 0; i < posAttr.count; i++) {
        v.fromBufferAttribute(posAttr, i).applyMatrix4(worldMatrix);

        const gx = Math.round(v.x / cs);
        const gy = Math.round(v.y / cs);
        const gz = Math.round(v.z / cs);
        // Unified global spatial cell key across all outer meshes
        const key = `${gx}_${gy}_${gz}`;

        if (!cellMap.has(key)) {
          const newIndex = globalNodes.length / 3;
          cellMap.set(key, newIndex);
          globalNodes.push(v.x, v.y, v.z);
          localRemap[i] = newIndex;
        } else {
          localRemap[i] = cellMap.get(key);
        }
      }

      const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;
      for (let t = 0; t < triCount; t++) {
        const a = localRemap[idxAttr ? idxAttr.getX(t * 3) : t * 3];
        const b = localRemap[idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1];
        const c = localRemap[idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2];

        if (a !== b && b !== c && c !== a) {
          const addEdge = (p1, p2) => {
            const edgeKey = p1 < p2 ? `${p1}_${p2}` : `${p2}_${p1}`;
            if (!edgeSet.has(edgeKey)) {
              edgeSet.add(edgeKey);
              linePositions.push(
                globalNodes[p1 * 3], globalNodes[p1 * 3 + 1], globalNodes[p1 * 3 + 2],
                globalNodes[p2 * 3], globalNodes[p2 * 3 + 1], globalNodes[p2 * 3 + 2]
              );
            }
          };
          addEdge(a, b);
          addEdge(b, c);
          addEdge(c, a);
        }
      }
    });

    // -------------------------------------------------------------------------
    // 4. Delicate Triangular Wireframe LineSegments (Low Opacity, Non-blinding)
    // -------------------------------------------------------------------------
    if (linePositions.length > 0) {
      const linesGeom = new THREE.BufferGeometry();
      linesGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
      this.disposables.push(linesGeom);

      const linesMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(this.config.wireframe.color),
        transparent: true,
        opacity: this.config.wireframe.opacity,
        depthWrite: false,
        blending: THREE.NormalBlending,
      });
      this.materials.push(linesMat);

      this.wireframeLines = new THREE.LineSegments(linesGeom, linesMat);
      this.wireframeLines.name = 'Delicate_WireframeLines';
      this.group.add(this.wireframeLines);
    }

    // -------------------------------------------------------------------------
    // 5. Sparse Glowing Vertex Nodes (Distinct, Distinguishable Circular Hubs)
    // -------------------------------------------------------------------------
    if (this.config.nodes.enabled && globalNodes.length > 0) {
      const totalVerts = globalNodes.length / 3;
      const sampledNodes = [];
      const sampleRate = this.config.nodes.sampleRate;

      for (let i = 0; i < totalVerts; i++) {
        const h = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
        const rand = h - Math.floor(h);

        if (rand < sampleRate) {
          sampledNodes.push(
            globalNodes[i * 3],
            globalNodes[i * 3 + 1],
            globalNodes[i * 3 + 2]
          );
        }
      }

      if (sampledNodes.length > 0) {
        const nodesGeom = new THREE.BufferGeometry();
        nodesGeom.setAttribute('position', new THREE.Float32BufferAttribute(sampledNodes, 3));
        this.disposables.push(nodesGeom);

        const nodesMat = new THREE.PointsMaterial({
          color: new THREE.Color(this.config.nodes.color),
          size: this.config.nodes.size,
          map: this.particleTexture,
          transparent: true,
          opacity: this.config.nodes.opacity,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          sizeAttenuation: true,
        });
        this.materials.push(nodesMat);

        this.nodePoints = new THREE.Points(nodesGeom, nodesMat);
        this.nodePoints.name = 'Sparse_GlowingNodes';
        this.group.add(this.nodePoints);
      }
    }
  }

  /**
   * Subtle ambient pulse / respiration
   * @param {number} time Elapsed time in seconds
   */
  update(time) {
    const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
    if (prefersReducedMotion) return;

    const breath = Math.sin(time * 1.0) * 0.5 + 0.5;

    if (this.silhouetteUniforms) {
      this.silhouetteUniforms.uSilhouetteOpacity.value =
        this.config.rimGlow.opacity * (0.92 + breath * 0.16);
    }

    if (this.nodePoints && this.nodePoints.material) {
      this.nodePoints.material.opacity = this.config.nodes.opacity * (0.92 + breath * 0.12);
    }
  }

  dispose() {
    this.disposables.forEach((g) => {
      if (g && typeof g.dispose === 'function') g.dispose();
    });
    this.disposables = [];

    this.materials.forEach((m) => {
      if (m && typeof m.dispose === 'function') m.dispose();
    });
    this.materials = [];

    if (this.rimMeshes) {
      this.rimMeshes.forEach((rm) => {
        if (rm.parent) rm.parent.remove(rm);
      });
      this.rimMeshes = [];
    }

    if (this.particleTexture) {
      this.particleTexture.dispose();
      this.particleTexture = null;
    }

    this.group.clear();
  }
}
