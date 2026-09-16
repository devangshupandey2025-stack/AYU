import { useMemo } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { vesselWallFor } from '../../lib/anatomy/vesselWall';
import {
  LESION_SPAN,
  PLAQUE_ANGLE,
  compressionDepth,
  lumenRadiusAt,
  plaqueDepth,
  type VesselPathology,
} from '../../lib/anatomy/pathology';

/**
 * The vessel seen down its own axis, at the lesion.
 *
 * The longitudinal cutaway shows *where* the material sits along the vessel; this shows
 * *where it sits across it*, and the two mechanisms are unmistakable side by side. An
 * atherosclerotic plaque is a crescent of lipid inside the wall with the lumen pushed
 * to one side. An external compression is a mass sitting outside a wall that has been
 * indented, with the lumen reduced but concentric and every coat still present.
 *
 * Drawn flat and face-on, because a cross-section is a plane and pretending otherwise
 * would only obscure which side the material is on.
 */

const LUMEN_RADIUS = 1;
const WALL_THICKNESS = 0.52;
const SEGMENTS = 128;

/** Small backward steps so the coats stack instead of z-fighting. */
const Z_INTIMA = 0;
const Z_MEDIA = -0.003;
const Z_ADVENTITIA = -0.006;
const Z_PLAQUE = 0.004;
const Z_MASS = -0.012;

function ringGeometry(
  innerRadius: (theta: number) => number,
  outerRadius: (theta: number) => number,
  z: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= SEGMENTS; i++) {
    const theta = (i / SEGMENTS) * Math.PI * 2;
    const ri = Math.max(0, innerRadius(theta));
    const ro = Math.max(ri, outerRadius(theta));
    positions.push(ri * Math.cos(theta), ri * Math.sin(theta), z);
    positions.push(ro * Math.cos(theta), ro * Math.sin(theta), z);
  }

  for (let i = 0; i < SEGMENTS; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, d, a, d, b);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** A filled disc with a θ-dependent edge, for the patent lumen. */
function discGeometry(radius: (theta: number) => number, z: number): THREE.BufferGeometry {
  const positions: number[] = [0, 0, z];
  const indices: number[] = [];

  for (let i = 0; i <= SEGMENTS; i++) {
    const theta = (i / SEGMENTS) * Math.PI * 2;
    const r = Math.max(0, radius(theta));
    positions.push(r * Math.cos(theta), r * Math.sin(theta), z);
  }

  for (let i = 0; i < SEGMENTS; i++) {
    indices.push(0, i + 2, i + 1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A crescent of tissue between two radii, only over the arc the lesion occupies.
 *
 * `LIMIT` trims the arc to where the deposit actually exists, so the lipid stops at the
 * edge of the plaque instead of wrapping the whole circumference.
 */
function crescentGeometry(
  innerRadius: (theta: number) => number,
  outerRadius: (theta: number) => number,
  z: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];

  const thetaMin = PLAQUE_ANGLE - LESION_SPAN;
  const thetaMax = PLAQUE_ANGLE + LESION_SPAN;
  const steps = 96;

  for (let i = 0; i <= steps; i++) {
    const theta = thetaMin + (thetaMax - thetaMin) * (i / steps);
    const ri = Math.max(0, innerRadius(theta));
    const ro = Math.max(ri, outerRadius(theta));
    positions.push(ri * Math.cos(theta), ri * Math.sin(theta), z);
    positions.push(ro * Math.cos(theta), ro * Math.sin(theta), z);
  }

  for (let i = 0; i < steps; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, d, a, d, b);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export interface VesselCrossSectionProps {
  kind: 'artery' | 'vein' | 'portal';
  stenosis: number;
  pathology: VesselPathology;
  /** Where along the vessel to cut, 0..1. The same value the longitudinal view marks. */
  positionT: number;
}

export function VesselCrossSection({ kind, stenosis, pathology, positionT }: VesselCrossSectionProps) {
  const layers = useMemo(() => vesselWallFor(kind), [kind]);

  /** Coat boundaries as radial stations, innermost first. */
  const stations = useMemo(() => {
    const ordered = [...layers].reverse();
    let inner = 1;
    return ordered.map((layer) => {
      const outer = inner + layer.share * WALL_THICKNESS;
      const entry = { ...layer, inner, outer };
      inner = outer;
      return entry;
    });
  }, [layers]);

  const lumen = (theta: number) =>
    LUMEN_RADIUS * lumenRadiusAt(positionT, theta, stenosis, pathology);

  const geometry = useMemo(() => {
    const intima = stations[0];
    const media = stations[1];
    const adventitia = stations[2] ?? stations[stations.length - 1];

    // Every station moves together under compression; only the luminal face moves under
    // a plaque — the same rule the longitudinal cutaway uses.
    const at = (rf: number, theta: number): number => {
      const nominal = LUMEN_RADIUS + (rf - 1) * WALL_THICKNESS;
      if (pathology === 'external_compression') {
        return Math.max(0.02, nominal - compressionDepth(positionT, theta, stenosis));
      }
      if (rf <= 1.0001) {
        return Math.max(0.02, nominal - plaqueDepth(positionT, theta, stenosis));
      }
      return nominal;
    };

    const outerRf = adventitia.outer;

    return {
      lumen: discGeometry(lumen, Z_INTIMA - 0.001),
      intima: ringGeometry((theta) => at(1, theta), (theta) => at(intima.outer, theta), Z_INTIMA),
      media: ringGeometry((theta) => at(intima.outer, theta), (theta) => at(media.outer, theta), Z_MEDIA),
      adventitia: ringGeometry((theta) => at(media.outer, theta), (theta) => at(outerRf, theta), Z_ADVENTITIA),
      plaque:
        pathology === 'atherosclerotic_plaque' || pathology === 'occlusion'
          ? crescentGeometry((theta) => at(1, theta), () => at(intima.outer, 0), Z_PLAQUE)
          : null,
      mass:
        pathology === 'external_compression'
          ? crescentGeometry(
              (theta) => at(outerRf, theta),
              (theta) => at(outerRf, theta) + 0.85 * compressionDepth(positionT, theta, stenosis),
              Z_MASS,
            )
          : null,
    };
  }, [stations, stenosis, pathology, positionT, lumen]);

  const cells = useMemo(() => {
    const out: Array<{ x: number; y: number; r: number; spin: number }> = [];
    for (let i = 0; i < 40; i++) {
      const theta = Math.random() * Math.PI * 2;
      const edge = lumen(theta);
      // Weighted outward so the cells read as filling the bore rather than clustering.
      const radial = Math.pow(Math.random(), 0.55);
      const r = edge * radial;
      out.push({ x: r * Math.cos(theta), y: r * Math.sin(theta), r: 0.05, spin: Math.random() * Math.PI });
    }
    return out;
  }, [lumen]);

  /**
   * Labels, anchored to the drawn geometry.
   *
   * The cross-section is a plane facing the camera, so the anchors are just points in
   * that plane — a callout cannot drift off the structure it names.
   */
  const labels = useMemo(() => {
    type P = [number, number, number];
    const outerRf = stations[stations.length - 1].outer;
    const outer = LUMEN_RADIUS + (outerRf - 1) * WALL_THICKNESS;
    const plaqueApex = LUMEN_RADIUS * lumenRadiusAt(positionT, PLAQUE_ANGLE, stenosis, pathology);
    const has = pathology !== 'none' && stenosis > 0;

    const list: Array<{ label: string; tone: string; from: P; to: P }> = [
      {
        label: 'Vessel wall',
        tone: '#c9a184',
        from: [-outer, 0, 0],
        to: [-outer - 0.55, 0.3, 0],
      },
      {
        label: 'Lumen',
        tone: '#8fd8ff',
        from: [0.18, -0.3, 0],
        to: [1.45, -1.05, 0],
      },
      {
        label: 'Blood cells',
        tone: '#ff6b6b',
        from: [0.1, 0.22, 0],
        to: [1.6, 0.75, 0],
      },
    ];

    if (has) {
      list.push({
        label: pathology === 'external_compression' ? 'Compressing mass' : 'Lipid plaque',
        tone: pathology === 'external_compression' ? '#cfc3d6' : '#e3c25c',
        from: [0, plaqueApex + 0.12, 0],
        to: [0.35, outer + 0.75, 0],
      });
      list.push({
        label: 'Endothelium',
        tone: '#f4e2c4',
        from: [
          lumenRadiusAt(positionT, 2.35, stenosis, pathology) * Math.cos(2.35),
          lumenRadiusAt(positionT, 2.35, stenosis, pathology) * Math.sin(2.35),
          0,
        ],
        to: [-outer - 0.5, 1.0, 0],
      });
    }

    return list;
  }, [stations, stenosis, pathology, positionT]);

  return (
    <div className="cross-section">
      <Canvas camera={{ position: [0, 0, 5.6], fov: 40 }} dpr={[1, 2]} gl={{ antialias: true, alpha: true }}>
        <ambientLight intensity={0.9} />
        <directionalLight position={[-3, 4, 6]} intensity={2.6} />
        <directionalLight position={[3, -2, 5]} intensity={0.9} color="#7fb0ff" />

        {/* Facing the camera: a cross-section is a plane, and it has to be seen squarely
            for the crescent to read as being on one side. */}
        <group>
          <mesh geometry={geometry.adventitia}>
            <meshStandardMaterial color="#8a6a52" roughness={0.7} side={THREE.DoubleSide} />
          </mesh>
          <mesh geometry={geometry.media}>
            <meshStandardMaterial color="#b5544e" roughness={0.62} side={THREE.DoubleSide} />
          </mesh>
          <mesh geometry={geometry.intima}>
            <meshStandardMaterial color="#e8c9a0" roughness={0.58} side={THREE.DoubleSide} />
          </mesh>

          {geometry.plaque && (
            <mesh geometry={geometry.plaque}>
              <meshStandardMaterial
                color="#e3c25c"
                roughness={0.86}
                emissive="#6b4f12"
                emissiveIntensity={0.28}
                side={THREE.DoubleSide}
              />
            </mesh>
          )}

          {geometry.mass && (
            <mesh geometry={geometry.mass}>
              <meshStandardMaterial
                color="#cfc3d6"
                roughness={0.9}
                emissive="#3d3350"
                emissiveIntensity={0.22}
                side={THREE.DoubleSide}
              />
            </mesh>
          )}

          {/* The bore itself, dark, because what matters here is its *shape*. */}
          <mesh geometry={geometry.lumen}>
            <meshStandardMaterial color="#1b0d10" roughness={0.9} side={THREE.DoubleSide} />
          </mesh>

          {cells.map((cell, index) => (
            <mesh
              key={index}
              position={[cell.x, cell.y, Z_INTIMA + 0.01]}
              scale={[1, 0.55, 1]}
              rotation={[0, 0, cell.spin]}
            >
              <circleGeometry args={[cell.r, 12]} />
              <meshStandardMaterial color="#c62b2b" roughness={0.4} emissive="#7d1116" emissiveIntensity={0.4} />
            </mesh>
          ))}

          {labels.map((item) => (
            <Html key={item.label} position={item.to} center zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}>
              <span className="callout" style={{ color: item.tone, borderColor: item.tone }}>
                {item.label}
              </span>
            </Html>
          ))}
        </group>
      </Canvas>
    </div>
  );
}
