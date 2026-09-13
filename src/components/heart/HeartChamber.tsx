import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import type { ChamberId, ChamberMetadata } from './types';
import { HeartVisualOverlays } from './HeartVisualOverlays';
import type { GeneratedNetworkData } from './HeartNetworkGenerator';

interface HeartChamberProps {
  chamberMesh: THREE.Mesh;
  metadata: ChamberMetadata;
  networkData: GeneratedNetworkData;
  particleTexture: THREE.Texture;
  isGlobalOverlayMode?: boolean;
  onSelectChamber?: (id: ChamberId) => void;
  onHoverChamber?: (id: ChamberId | null) => void;
  onPointerDownChamber?: (e: ThreeEvent<PointerEvent>, id: ChamberId) => void;
  onPointerUpChamber?: (e: ThreeEvent<PointerEvent>, id: ChamberId) => void;
  onRegisterChamberRefs?: (refs: {
    id: ChamberId;
    meshName: string;
    solidMesh: THREE.Mesh;
    chamberFadeUniform: { value: number };
    rimMesh: THREE.Mesh;
    rimMaterial: THREE.ShaderMaterial;
    linesMaterialRef: React.MutableRefObject<THREE.LineBasicMaterial | null>;
    nodesMaterialRef: React.MutableRefObject<THREE.PointsMaterial | null>;
    overlayGroupRef: React.MutableRefObject<THREE.Group | null>;
    scrollGroup: THREE.Group;
    hoverGroup: THREE.Group;
    baseGroup: THREE.Group;
    pivotGroup: THREE.Group;
    scaleGroup: THREE.Group;
    offsetGroup: THREE.Group;
    localGeometryCenter: THREE.Vector3;
    basePosition: THREE.Vector3;
    baseQuaternion: THREE.Quaternion;
    baseScale: THREE.Vector3;
    metadata: ChamberMetadata;
  }) => void;
}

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

export function HeartChamber({
  chamberMesh,
  metadata,
  networkData,
  particleTexture,
  isGlobalOverlayMode = false,
  onHoverChamber,
  onPointerDownChamber,
  onPointerUpChamber,
  onRegisterChamberRefs,
}: HeartChamberProps) {
  // Transform hierarchy group refs
  const scrollGroupRef = useRef<THREE.Group>(null);
  const hoverGroupRef = useRef<THREE.Group>(null);
  const baseGroupRef = useRef<THREE.Group>(null);
  const pivotGroupRef = useRef<THREE.Group>(null);
  const scaleGroupRef = useRef<THREE.Group>(null);
  const offsetGroupRef = useRef<THREE.Group>(null);

  // Overlay materials & group refs for direct-focus isolation fade
  const linesMaterialRef = useRef<THREE.LineBasicMaterial | null>(null);
  const nodesMaterialRef = useRef<THREE.PointsMaterial | null>(null);
  const overlayGroupRef = useRef<THREE.Group | null>(null);

  const handleRegisterOverlayMaterials = (materials: {
    linesMaterial: THREE.LineBasicMaterial;
    nodesMaterial: THREE.PointsMaterial;
    group: THREE.Group;
  }) => {
    linesMaterialRef.current = materials.linesMaterial;
    nodesMaterialRef.current = materials.nodesMaterial;
    overlayGroupRef.current = materials.group;
  };

  // Chamber dissolve uniform for direct-focus isolation
  const chamberFadeUniform = useRef<{ value: number }>({ value: 0.0 });

  // 1. Capture dynamic base transforms and local geometry center
  const { basePosition, baseQuaternion, baseScale, localGeometryCenter, negLocalGeometryCenter } =
    useMemo(() => {
      chamberMesh.geometry.computeBoundingBox();
      const center = new THREE.Vector3();
      if (chamberMesh.geometry.boundingBox) {
        chamberMesh.geometry.boundingBox.getCenter(center);
      }

      return {
        basePosition: chamberMesh.position.clone(),
        baseQuaternion: chamberMesh.quaternion.clone(),
        baseScale: chamberMesh.scale.clone(),
        localGeometryCenter: center.clone(),
        negLocalGeometryCenter: center.clone().negate(),
      };
    }, [chamberMesh]);

  // 2. Outer Chamber Surface Material (opaque glossy PBR surface, cloned per chamber)
  const chamberMaterial = useMemo(() => {
    const mat = new THREE.MeshPhysicalMaterial({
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

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.chamberFade = chamberFadeUniform.current;
      shader.fragmentShader = `
        uniform float chamberFade;
        ${shader.fragmentShader}
      `;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `
        #include <dithering_fragment>
        gl_FragColor.rgb *= (1.0 - clamp(chamberFade, 0.0, 1.0));
        `
      );
    };

    return mat;
  }, []);

  // 3. Smooth Rim Glow Material (Razor-thin silhouette edge contour)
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

  // 4. Create RimMesh using the same geometry as chamberMesh
  const rimMesh = useMemo(() => {
    const rm = new THREE.Mesh(chamberMesh.geometry, rimMaterial);
    rm.name = `Rim_${metadata.id}`;
    rm.raycast = () => null; // Rim never intercepts pointer interactions
    return rm;
  }, [chamberMesh.geometry, rimMaterial, metadata.id]);

  // Clean up materials on unmount
  useEffect(() => {
    return () => {
      chamberMaterial.dispose();
      rimMaterial.dispose();
    };
  }, [chamberMaterial, rimMaterial]);

  // Assign instance material to chamberMesh
  useEffect(() => {
    chamberMesh.material = chamberMaterial;
    chamberMesh.visible = true;
  }, [chamberMesh, chamberMaterial]);

  // 5. Register transform hierarchy refs with parent HeartModel
  useEffect(() => {
    if (
      scrollGroupRef.current &&
      hoverGroupRef.current &&
      baseGroupRef.current &&
      pivotGroupRef.current &&
      scaleGroupRef.current &&
      offsetGroupRef.current &&
      onRegisterChamberRefs
    ) {
      onRegisterChamberRefs({
        id: metadata.id,
        meshName: metadata.meshName,
        solidMesh: chamberMesh,
        chamberFadeUniform: chamberFadeUniform.current,
        rimMesh,
        rimMaterial,
        linesMaterialRef,
        nodesMaterialRef,
        overlayGroupRef,
        scrollGroup: scrollGroupRef.current,
        hoverGroup: hoverGroupRef.current,
        baseGroup: baseGroupRef.current,
        pivotGroup: pivotGroupRef.current,
        scaleGroup: scaleGroupRef.current,
        offsetGroup: offsetGroupRef.current,
        localGeometryCenter,
        basePosition,
        baseQuaternion,
        baseScale,
        metadata,
      });
    }
  }, [
    metadata,
    chamberMesh,
    rimMesh,
    rimMaterial,
    basePosition,
    baseQuaternion,
    baseScale,
    localGeometryCenter,
    onRegisterChamberRefs,
  ]);

  return (
    // 1. ChamberScrollGroup (Identity during parity; receives future scroll flight)
    <group ref={scrollGroupRef} name={`ScrollGroup_${metadata.id}`}>
      {/* CP6B: Chamber-owned Wireframe Lines & Glowing Node Points */}
      {!isGlobalOverlayMode && (
        <HeartVisualOverlays
          networkData={networkData}
          mode="chamber"
          chamberId={metadata.id}
          particleTexture={particleTexture}
          onRegisterMaterials={handleRegisterOverlayMaterials}
        />
      )}

      {/* 2. ChamberHoverGroup (Position = [0, 0, 0]; lerps strictly to d_local * emphasis) */}
      <group ref={hoverGroupRef} name={`HoverGroup_${metadata.id}`}>
        {/* 3. ChamberBaseTransformGroup (Encapsulates GLTF node's original transform) */}
        <group
          ref={baseGroupRef}
          name={`BaseTransformGroup_${metadata.id}`}
          position={basePosition}
          quaternion={baseQuaternion}
          scale={baseScale}
        >
          {/* 4. ChamberHeartbeatPivotGroup (Position = localGeometryCenter) */}
          <group
            ref={pivotGroupRef}
            name={`HeartbeatPivotGroup_${metadata.id}`}
            position={localGeometryCenter}
          >
            {/* 5. ChamberHeartbeatScaleGroup (Scale = [s_beat, s_beat, s_beat]) */}
            <group ref={scaleGroupRef} name={`HeartbeatScaleGroup_${metadata.id}`}>
              {/* 6. ChamberGeometryOffsetGroup (Position = -localGeometryCenter) */}
              <group
                ref={offsetGroupRef}
                name={`GeometryOffsetGroup_${metadata.id}`}
                position={negLocalGeometryCenter}
              >
                {/* Solid Chamber Mesh */}
                <primitive
                  object={chamberMesh}
                  dispose={null}
                  onPointerDown={(e: ThreeEvent<PointerEvent>) => {
                    e.stopPropagation();
                    onPointerDownChamber?.(e, metadata.id);
                  }}
                  onPointerUp={(e: ThreeEvent<PointerEvent>) => {
                    e.stopPropagation();
                    onPointerUpChamber?.(e, metadata.id);
                  }}
                  onPointerOver={(e: ThreeEvent<PointerEvent>) => {
                    e.stopPropagation();
                    onHoverChamber?.(metadata.id);
                  }}
                  onPointerOut={(e: ThreeEvent<PointerEvent>) => {
                    e.stopPropagation();
                    onHoverChamber?.(null);
                  }}
                />

                {/* Synchronously Scaled Smooth Outer Rim Glow */}
                <primitive object={rimMesh} dispose={null} />
              </group>
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}
