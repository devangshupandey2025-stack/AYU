import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CHAMBER_DEFINITIONS } from '../heart/types';

const MODEL_URL = '/models/VH_M_Heart.glb';
const CANONICAL_ROTATION: [number, number, number] = [0.10, 1.39, -1.05];

// Preload the GLTF asset so it loads instantaneously
useGLTF.preload(MODEL_URL);

// Shader definitions for subtle rim / silhouette contour
const RIM_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewPosition;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vViewPosition = -mvPosition.xyz;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const RIM_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewPosition;
  uniform vec3 uSilhouetteColor;
  uniform float uSilhouetteOpacity;
  uniform float uRimPower;
  void main() {
    vec3 normal = normalize(vNormal);
    vec3 viewDir = normalize(vViewPosition);
    float NdotV = clamp(dot(normal, viewDir), 0.0, 1.0);
    float rim = pow(1.0 - NdotV, uRimPower);
    if (rim < 0.02) discard;
    gl_FragColor = vec4(uSilhouetteColor, rim * uSilhouetteOpacity);
  }
`;

interface AuthHeartModelProps {
  prefersReducedMotion: boolean;
}

function AuthHeartModel({ prefersReducedMotion }: AuthHeartModelProps) {
  const { scene: gltfScene } = useGLTF(MODEL_URL);
  const rotationGroupRef = useRef<THREE.Group>(null);
  const scaleGroupRef = useRef<THREE.Group>(null);
  const phaseRef = useRef<number>(0);

  // Exact Landing Page Outer Chamber Material (#7a1724, glossy clearcoat PBR)
  const chamberMaterial = useMemo(() => {
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x7a1724),
      roughness: 0.34,
      metalness: 0.06,
      transmission: 0.0,
      clearcoat: 0.58,
      clearcoatRoughness: 0.18,
      ior: 1.32,
      transparent: false,
      opacity: 1.0,
      depthWrite: true,
      side: THREE.FrontSide,
      flatShading: false,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.0,
    });
  }, []);

  // Subtle Rim Glow Material (#fb7185)
  const rimMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      uniforms: {
        uSilhouetteColor: { value: new THREE.Color(0xfb7185) },
        uSilhouetteOpacity: { value: 0.40 },
        uRimPower: { value: 4.8 },
      },
      vertexShader: RIM_VERTEX_SHADER,
      fragmentShader: RIM_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
  }, []);

  // Deep Internal Anatomy Material (#3d0b16)
  const internalMaterial = useMemo(() => {
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x3d0b16),
      roughness: 0.4,
      metalness: 0.02,
      transmission: 0.0,
      transparent: true,
      opacity: 1.0,
      depthWrite: true,
      depthTest: true,
      side: THREE.FrontSide,
    });
  }, []);

  // Clean up materials on unmount
  useEffect(() => {
    return () => {
      chamberMaterial.dispose();
      rimMaterial.dispose();
      internalMaterial.dispose();
    };
  }, [chamberMaterial, rimMaterial, internalMaterial]);

  // Deep clone scene, center/normalize bounds, and apply approved landing materials
  const { preparedScene, scaleFactor, positionOffset } = useMemo(() => {
    const cloned = gltfScene.clone(true);

    cloned.position.set(0, 0, 0);
    cloned.scale.set(1, 1, 1);
    cloned.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(cloned);
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    const maxDim = Math.max(size.x, size.y, size.z);
    const sFactor = maxDim > 0 ? 2.2 / maxDim : 1;
    const pOffset = center.clone().multiplyScalar(-sFactor);

    const chamberMeshes: THREE.Mesh[] = [];
    const internalMeshes: THREE.Mesh[] = [];

    cloned.traverse((child) => {
      if (child instanceof THREE.Mesh && child.geometry) {
        if (child.name in CHAMBER_DEFINITIONS) {
          chamberMeshes.push(child);
        } else {
          internalMeshes.push(child);
        }
      }
    });

    chamberMeshes.forEach((mesh) => {
      mesh.material = chamberMaterial;
      mesh.castShadow = false;
      mesh.receiveShadow = false;

      const rimMesh = new THREE.Mesh(mesh.geometry, rimMaterial);
      rimMesh.name = `Rim_${mesh.name}`;
      rimMesh.raycast = () => null;
      mesh.add(rimMesh);
    });

    internalMeshes.forEach((mesh) => {
      mesh.material = internalMaterial;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
    });

    return { preparedScene: cloned, scaleFactor: sFactor, positionOffset: pOffset };
  }, [gltfScene, chamberMaterial, rimMaterial, internalMaterial]);

  // Calm, ambient motion: slow Y-axis rotation and gentle organic heartbeat at 72 BPM
  useFrame((_, delta) => {
    if (prefersReducedMotion) return;

    const boundedDelta = Math.min(delta, 0.1);

    // Subtle 72 BPM organic contraction curve matching physiological systole
    phaseRef.current = (phaseRef.current + boundedDelta * (72 / 60)) % 1;
    const systole = Math.pow(Math.max(0, Math.sin(phaseRef.current * Math.PI)), 5);
    const beatScale = 1.0 - systole * 0.024;

    if (scaleGroupRef.current) {
      scaleGroupRef.current.scale.setScalar(beatScale);
    }

    // Slow ambient rotation around Y axis only
    if (rotationGroupRef.current) {
      rotationGroupRef.current.rotation.y += boundedDelta * 0.20;
    }
  });

  return (
    <group ref={rotationGroupRef}>
      <group rotation={CANONICAL_ROTATION}>
        <group ref={scaleGroupRef}>
          <primitive object={preparedScene} scale={scaleFactor} position={positionOffset} />
        </group>
      </group>
    </group>
  );
}

// Lighting Rig identical to LandingHeartScene / Lighting.js
function AuthLightingRig() {
  return (
    <group name="LightingRig">
      {/* 1. Ambient Baseline (Hemisphere Light) */}
      <hemisphereLight
        args={[0xffffff, 0x1e293b, 0.9]}
        position={[0, 6, 0]}
      />

      {/* 2. Key Light (Upper-Right Anterior) */}
      <directionalLight
        color={0xffffff}
        intensity={2.8}
        position={[3.2, 3.6, 3.6]}
      />

      {/* 3. Fill Light (Upper-Left Anterior) */}
      <directionalLight
        color={0xf1f5f9}
        intensity={1.4}
        position={[-3.2, 1.6, 2.6]}
      />

      {/* 4. Rim / Silhouette Light (Posterior Inferior) */}
      <directionalLight
        color={0xffffff}
        intensity={2.6}
        position={[0.0, 2.0, -3.8]}
      />

      {/* 5. Subtle Inferior Bounce Light */}
      <directionalLight
        color={0xe2e8f0}
        intensity={0.7}
        position={[0.0, -3.0, 1.0]}
      />
    </group>
  );
}

function SceneEnvironment() {
  const { gl, scene, camera, size } = useThree();

  // Responsive FOV adjustment
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    if (size.width < 480) {
      camera.fov = 50;
    } else if (size.width < 960) {
      camera.fov = 46;
    } else {
      camera.fov = 42;
    }
    camera.updateProjectionMatrix();
  }, [camera, size.width]);

  // ACES Filmic tone mapping and RoomEnvironment lighting matching LandingHeartScene
  useEffect(() => {
    let envMap: THREE.Texture | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(gl);
      pmrem.compileEquirectangularShader();
      const roomEnv = new RoomEnvironment();
      envMap = pmrem.fromScene(roomEnv, 0.04).texture;
      scene.environment = envMap;
      roomEnv.dispose();
      pmrem.dispose();
    } catch (e) {
      if (import.meta.env.DEV) {
        console.warn('[AuthHeartScene] PMREM generation failed:', e);
      }
    }

    return () => {
      scene.environment = null;
      if (envMap) envMap.dispose();
    };
  }, [gl, scene]);

  return null;
}

export function AuthHeartScene() {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, []);

  return (
    <div className="auth-heart-canvas-wrap" aria-hidden="true">
      <Canvas
        dpr={[1, 1.5]}
        camera={{ position: [0.0, 0.1, 4.8], fov: 42, near: 0.1, far: 50.0 }}
        gl={{
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance',
        }}
        onCreated={({ gl, scene }) => {
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.1;
          gl.outputColorSpace = THREE.SRGBColorSpace;
          gl.setClearColor(0x000000, 1);
          scene.background = new THREE.Color(0x000000);
        }}
      >
        <SceneEnvironment />
        <AuthLightingRig />
        <Suspense fallback={null}>
          <AuthHeartModel prefersReducedMotion={prefersReducedMotion} />
        </Suspense>
      </Canvas>
    </div>
  );
}
