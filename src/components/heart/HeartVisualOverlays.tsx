import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { GeneratedNetworkData } from './HeartNetworkGenerator';
import type { ChamberId } from './types';

interface HeartVisualOverlaysProps {
  networkData: GeneratedNetworkData;
  mode?: 'global' | 'chamber';
  chamberId?: ChamberId; // If mode is 'chamber', render for specific chamber
  particleTexture: THREE.Texture;
  onRegisterMaterials?: (materials: {
    linesMaterial: THREE.LineBasicMaterial;
    nodesMaterial: THREE.PointsMaterial;
    group: THREE.Group;
  }) => void;
}

export function HeartVisualOverlays({
  networkData,
  mode = 'chamber',
  chamberId,
  particleTexture,
  onRegisterMaterials,
}: HeartVisualOverlaysProps) {
  // Shared materials for wireframe lines and glowing nodes
  const linesMaterial = useMemo(
    () =>
      new THREE.LineBasicMaterial({
        color: new THREE.Color(0xfda4af),
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        blending: THREE.NormalBlending,
      }),
    []
  );

  const nodesMaterial = useMemo(
    () =>
      new THREE.PointsMaterial({
        color: new THREE.Color(0xfce7f3),
        size: 0.036,
        map: particleTexture,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    [particleTexture]
  );

  // Clean up materials on unmount
  useEffect(() => {
    return () => {
      linesMaterial.dispose();
      nodesMaterial.dispose();
    };
  }, [linesMaterial, nodesMaterial]);

  // Determine geometry based on mode
  const { linesGeometry, nodesGeometry } = useMemo(() => {
    const lGeom = new THREE.BufferGeometry();
    const nGeom = new THREE.BufferGeometry();

    if (mode === 'global' || !chamberId) {
      // CP6A Global Mode
      lGeom.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(networkData.globalLinePositions, 3)
      );
      nGeom.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(networkData.globalNodePositions, 3)
      );
    } else {
      // CP6B Chamber-Partitioned Mode
      const linePos = networkData.chamberLines[chamberId];
      const nodePos = networkData.chamberNodes[chamberId];

      if (linePos && linePos.length > 0) {
        lGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
      }
      if (nodePos && nodePos.length > 0) {
        nGeom.setAttribute('position', new THREE.Float32BufferAttribute(nodePos, 3));
      }
    }

    return { linesGeometry: lGeom, nodesGeometry: nGeom };
  }, [networkData, mode, chamberId]);

  // Clean up geometries on change/unmount
  useEffect(() => {
    return () => {
      linesGeometry.dispose();
      nodesGeometry.dispose();
    };
  }, [linesGeometry, nodesGeometry]);

  const groupRef = useRef<THREE.Group>(null);

  useEffect(() => {
    if (onRegisterMaterials && groupRef.current) {
      onRegisterMaterials({
        linesMaterial,
        nodesMaterial,
        group: groupRef.current,
      });
    }
  }, [linesMaterial, nodesMaterial, onRegisterMaterials]);

  const hasLines = linesGeometry.attributes.position && linesGeometry.attributes.position.count > 0;
  const hasNodes = nodesGeometry.attributes.position && nodesGeometry.attributes.position.count > 0;

  return (
    <group ref={groupRef} name={chamberId ? `Overlays_${chamberId}` : 'Global_HeartOverlays'}>
      {hasLines && (
        <lineSegments
          geometry={linesGeometry}
          material={linesMaterial}
          raycast={() => null}
        />
      )}
      {hasNodes && (
        <points
          geometry={nodesGeometry}
          material={nodesMaterial}
          raycast={() => null}
        />
      )}
    </group>
  );
}
