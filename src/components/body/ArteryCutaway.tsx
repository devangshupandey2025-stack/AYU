import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame } from '@react-three/fiber';
import { Html, Line, OrbitControls } from '@react-three/drei';
import { vesselWallFor } from '../../lib/anatomy/vesselWall';
import {
  LESION_SPAN,
  PLAQUE_ANGLE,
  bendOffset,
  compressionDepth,
  lumenRadiusAt,
  plaqueDepth,
  type VesselPathology,
} from '../../lib/anatomy/pathology';

/**
 * A length of vessel cut open lengthwise.
 *
 * The thing this must not do is put the disease in the wrong place. Two mechanisms
 * narrow a vessel and they look nothing alike, so the geometry keeps them distinct:
 *
 *   **Atherosclerosis** thickens the *intima*. The luminal surface moves inward; every
 *   other radius stays where it was. The deposit is therefore drawn as the inner part
 *   of the wall, capped by a bright endothelium — blood never touches the lipid, which
 *   is what separates a plaque from a thrombus. The vessel is also pushed off its axis,
 *   because the mass is off to one side.
 *
 *   **External compression** moves the *whole wall*. Every layer shifts inward together
 *   and keeps its thickness, and the compressing mass is drawn outside the adventitia,
 *   where it belongs. It never crosses into the lumen.
 *
 * Cells are confined to the solved lumen radius, so they are forced around a plaque and
 * pinched by a compression rather than passing through either.
 */

/** Frames the vessel body; the lumen radius is 1 in these units. */
const LUMEN_RADIUS = 1;
const WALL_THICKNESS = 0.52;
const SEGMENT_LENGTH = 9;
const RADIAL_SEGMENTS = 44;
const LENGTH_SEGMENTS = 56;
const CELL_COUNT = 220;

/** How far the external mass reaches beyond the adventitia, in lumen radii. */
const MASS_REACH = 1.15;

/** A point on a layer's cross-section: a radial station and an angle. */
interface LoopPoint {
  rf: number;
  theta: number;
}

/**
 * A closed half-annulus cross-section between two radial stations.
 *
 * Stations are fractions of the *healthy* lumen radius, so a layer's inner and outer
 * faces are named once and every station is resolved by the same radius function —
 * which is what lets one layer thicken while its neighbours stay put.
 */
function halfAnnulusLoop(innerRf: number, outerRf: number): LoopPoint[] {
  const loop: LoopPoint[] = [];

  for (let i = 0; i <= RADIAL_SEGMENTS; i++) {
    loop.push({ rf: outerRf, theta: (i / RADIAL_SEGMENTS) * Math.PI });
  }
  for (let i = RADIAL_SEGMENTS; i >= 0; i--) {
    loop.push({ rf: innerRf, theta: (i / RADIAL_SEGMENTS) * Math.PI });
  }

  return loop;
}

/** Resolves a radial station to an actual radius. */
type RadiusFn = (t: number, rf: number, theta: number) => number;

/**
 * Sweep a cross-section along Y, resolving each station through `radiusAt`.
 *
 * Everything a layer does — thickening, compressing, bending — arrives through that
 * one function, so the coats cannot drift out of step with the lumen they surround.
 */
function sweepLoop(loop: LoopPoint[], radiusAt: RadiusFn, bend: (t: number) => number): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const n = loop.length;
  const m = LENGTH_SEGMENTS + 1;

  for (let i = 0; i < m; i++) {
    const t = i / LENGTH_SEGMENTS;
    const shift = bend(t);
    const y = -SEGMENT_LENGTH / 2 + t * SEGMENT_LENGTH;
    for (const point of loop) {
      const r = radiusAt(t, point.rf, point.theta);
      positions.push(shift + r * Math.cos(point.theta), y, r * Math.sin(point.theta));
    }
  }

  for (let i = 0; i < m - 1; i++) {
    for (let j = 0; j < n; j++) {
      const next = (j + 1) % n;
      const a = i * n + j;
      const b = i * n + next;
      const c = (i + 1) * n + next;
      const d = (i + 1) * n + j;
      indices.push(a, b, c, a, c, d);
    }
  }

  // Cap both ends so the cut faces read as solid wall, not as paper.
  for (const i of [0, m - 1]) {
    const t = i / LENGTH_SEGMENTS;
    const shift = bend(t);
    const y = -SEGMENT_LENGTH / 2 + t * SEGMENT_LENGTH;
    const centre = positions.length / 3;
    let cx = 0;
    let cz = 0;
    for (const point of loop) {
      cx += radiusAt(t, point.rf, point.theta) * Math.cos(point.theta);
      cz += radiusAt(t, point.rf, point.theta) * Math.sin(point.theta);
    }
    positions.push(cx / n + shift, y, cz / n);

    for (let j = 0; j < n; j++) {
      const a = i * n + j;
      const b = i * n + ((j + 1) % n);
      if (i === 0) indices.push(centre, b, a);
      else indices.push(centre, a, b);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A solid swept between an inner and an outer surface, over an angular arc.
 *
 * Used for the depositable tissue: the lipid inside the intima, and the mass outside
 * the adventitia. Both are bodies with two surfaces, and prescribing both for the same
 * grid is what keeps them closed rather than shells.
 */
function arcSolid(
  innerR: (t: number, theta: number) => number,
  outerR: (t: number, theta: number) => number,
  bend: (t: number) => number,
  axialSteps = 34,
  angularSteps = 48,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];

  const thetaMin = PLAQUE_ANGLE - LESION_SPAN;
  const thetaMax = PLAQUE_ANGLE + LESION_SPAN;

  for (let i = 0; i <= axialSteps; i++) {
    const t = i / axialSteps;
    const shift = bend(t);
    const y = -SEGMENT_LENGTH / 2 + t * SEGMENT_LENGTH;

    for (let j = 0; j <= angularSteps; j++) {
      const theta = thetaMin + (thetaMax - thetaMin) * (j / angularSteps);
      // No floor on the thickness: between lesions the two surfaces meet and the body
      // vanishes, which is what makes the disease focal instead of a taper.
      const ri = Math.min(innerR(t, theta), outerR(t, theta));
      const ro = outerR(t, theta);

      positions.push(shift + ri * Math.cos(theta), y, ri * Math.sin(theta));
      positions.push(shift + ro * Math.cos(theta), y, ro * Math.sin(theta));
    }
  }

  const rowLength = (angularSteps + 1) * 2;

  for (let i = 0; i < axialSteps; i++) {
    for (let j = 0; j < angularSteps; j++) {
      const innerA = i * rowLength + j * 2;
      const outerA = innerA + 1;
      const innerB = innerA + 2;
      const outerB = innerB + 1;
      const innerC = (i + 1) * rowLength + j * 2;
      const outerC = innerC + 1;
      const innerD = innerC + 2;
      const outerD = innerD + 1;

      indices.push(innerA, innerB, innerD, innerA, innerD, innerC);
      indices.push(outerA, outerC, outerD, outerA, outerD, outerB);
      // Close the long edges so the body is watertight where it meets the tissue.
      if (j === 0) indices.push(innerA, innerC, outerC, innerA, outerC, outerA);
      if (j === angularSteps - 1) indices.push(innerB, outerB, outerD, innerB, outerD, innerD);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A red cell: the biconcave disc, not a sphere.
 *
 * The profile is the standard parametrisation of the cell's cross-section — a rim
 * thicker than the centre, dimpled on both faces. It matters at this scale, because the
 * excess membrane the dimple represents is exactly what lets a cell fold through a
 * narrowed vessel.
 */
function biconcaveDiscGeometry(segments = 20, profileSteps = 10): THREE.BufferGeometry {
  const shape = (rho: number): number => {
    const x = Math.min(1, rho);
    const t = Math.sqrt(Math.max(0, 1 - x * x));
    return 0.5 * t * (0.207 + 2.003 * x * x - 1.123 * x ** 4);
  };

  const points: THREE.Vector2[] = [];
  for (let i = 0; i <= profileSteps; i++) {
    const rho = 1 - i / profileSteps;
    points.push(new THREE.Vector2(Math.max(1e-3, rho), shape(rho)));
  }
  for (let i = 0; i <= profileSteps; i++) {
    const rho = i / profileSteps;
    points.push(new THREE.Vector2(Math.max(1e-3, rho), -shape(rho)));
  }

  return new THREE.LatheGeometry(points, segments);
}

/**
 * Cells tumbling through the lumen.
 *
 * Each cell is confined to the *solved* lumen — which a plaque pushes off-centre and a
 * compression pinches shut — so they bunch where it narrows instead of flowing through
 * unchanged. Cells elongate as they squeeze, which is deformation rather than a change
 * of scale. Flow stops at an occlusion, because a closed vessel has no flow to show.
 */
function BloodCells({
  stenosis,
  pathology,
  velocity,
}: {
  stenosis: number;
  pathology: VesselPathology;
  velocity: number;
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const geometry = useMemo(() => biconcaveDiscGeometry(), []);
  const flowing = pathology !== 'occlusion' && stenosis < 1;

  const seeds = useMemo(() => {
    const shades = [new THREE.Color('#b8252b'), new THREE.Color('#cf3a34'), new THREE.Color('#a81f26')];

    return Array.from({ length: CELL_COUNT }, (_, index) => ({
      t: Math.random(),
      angle: Math.random() * Math.PI,
      radial: Math.random() * 0.86,
      size: 0.075 + Math.random() * 0.045,
      speed: 0.65 + Math.random() * 0.7,
      tumbleX: (Math.random() - 0.5) * 2.6,
      tumbleZ: (Math.random() - 0.5) * 2.6,
      phase: Math.random() * Math.PI * 2,
      wobble: 0.04 + Math.random() * 0.05,
      colour: shades[index % shades.length],
    }));
  }, []);

  // Colour is a per-instance attribute, and must be written after the mesh exists —
  // so the flag defers it to the first frame rather than a render pass with a null ref.
  const coloured = useRef(false);
  const elapsed = useRef(0);

  useFrame((_, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;

    if (!coloured.current) {
      seeds.forEach((cell, index) => mesh.setColorAt(index, cell.colour));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      coloured.current = true;
    }

    const step = Math.min(delta, 0.05);
    elapsed.current += step;

    for (let i = 0; i < seeds.length; i++) {
      const cell = seeds[i];

      // At an occlusion the column stalls where it meets the closed segment.
      const local = flowing || cell.t < 0.35 ? 1 : 0;
      cell.t = (cell.t + (velocity * cell.speed * step * local) / SEGMENT_LENGTH) % 1;

      const radius = LUMEN_RADIUS * lumenRadiusAt(cell.t, cell.angle, stenosis, pathology);

      const wobble = Math.sin(elapsed.current * 3.1 * cell.speed + cell.phase) * cell.wobble;
      const radial = Math.max(0, Math.min(0.92, cell.radial + wobble));
      const r = radius * radial;

      const y = -SEGMENT_LENGTH / 2 + cell.t * SEGMENT_LENGTH;
      dummy.position.set(
        bendOffset(cell.t, stenosis, pathology) + r * Math.cos(cell.angle),
        y,
        r * Math.sin(cell.angle),
      );

      const spin = elapsed.current * cell.speed;
      dummy.rotation.set(Math.PI / 2 + spin * cell.tumbleX, cell.angle, spin * cell.tumbleZ);

      const crowding = Math.min(1, radius / LUMEN_RADIUS);
      const stretch = 1 + (1 - crowding) * 0.9;
      dummy.scale.set(cell.size * crowding, cell.size * crowding, cell.size * crowding * stretch);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[geometry, undefined, CELL_COUNT]} frustumCulled={false}>
      <meshStandardMaterial roughness={0.34} metalness={0.02} emissive="#7d1116" emissiveIntensity={0.42} />
    </instancedMesh>
  );
}

/**
 * A label tied to a structure by a leader line.
 *
 * Anchored to a point computed from the same radius functions that build the geometry,
 * so a callout points at the thing it names rather than at where that thing used to be
 * before the numbers changed.
 */
function Callout({
  from,
  to,
  label,
  tone,
}: {
  from: [number, number, number];
  to: [number, number, number];
  label: string;
  tone: string;
}) {
  return (
    <>
      <Line points={[from, to]} color={tone} lineWidth={1} transparent opacity={0.65} />
      <mesh position={from}>
        <sphereGeometry args={[0.024, 8, 8]} />
        <meshBasicMaterial color={tone} />
      </mesh>
      <Html position={to} center zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}>
        <span className="callout" style={{ color: tone, borderColor: tone }}>
          {label}
        </span>
      </Html>
    </>
  );
}

export interface ArteryCutawayProps {
  kind: 'artery' | 'vein' | 'portal';
  /** Narrowing as a fraction of diameter, matching the panel. */
  stenosis: number;
  pathology: VesselPathology;
  /** Mean velocity in cm/s, used to set how fast the cells travel. */
  velocityCmS: number;
  /** Where along the vessel the cross-section is being read, 0..1. */
  positionT?: number;
}

export function ArteryCutaway({
  kind,
  stenosis,
  pathology,
  velocityCmS,
  positionT = 0.5,
}: ArteryCutawayProps) {
  // Presentation speed only: a true 5 cm/s crawl is invisible at this scale, so the
  // rate is mapped into a legible range while keeping the ordering — a sluggish vessel
  // still clearly moves slower than a brisk one.
  const velocity = Math.min(4, Math.max(0.25, velocityCmS / 12));

  const layers = useMemo(() => vesselWallFor(kind), [kind]);
  const bend = useMemo(() => (t: number) => bendOffset(t, stenosis, pathology), [stenosis, pathology]);

  /**
   * Resolve a radial station to a radius.
   *
   * The distinction between the two pathologies lives here and nowhere else: an
   * external mass shifts *every* station inward, while a plaque moves only the luminal
   * face (rf ≤ 1), leaving the outer wall exactly where it was. That is what makes one
   * a thickening and the other a displacement.
   */
  const radiusAt = useMemo<RadiusFn>(() => {
    return (t, rf, theta) => {
      const nominal = LUMEN_RADIUS + (rf - 1) * WALL_THICKNESS;

      if (pathology === 'external_compression') {
        return Math.max(0.02, nominal - compressionDepth(t, theta, stenosis));
      }
      if (rf <= 1.0001) {
        return Math.max(0.02, nominal - plaqueDepth(t, theta, stenosis));
      }
      return nominal;
    };
  }, [pathology, stenosis]);

  /** The coats, innermost (intima) first, with their radial stations. */
  const coats = useMemo(() => {
    const ordered = [...layers].reverse();
    let inner = 1;
    const built: Array<{ geometry: THREE.BufferGeometry; color: string; name: string }> = [];

    for (const layer of ordered) {
      const outer = inner + layer.share * WALL_THICKNESS;
      built.push({
        geometry: sweepLoop(halfAnnulusLoop(inner, outer), radiusAt, bend),
        color: layer.color,
        name: layer.name,
      });
      inner = outer;
    }
    return { built, intimaOuterRf: 1 + ordered[0].share * WALL_THICKNESS };
  }, [layers, radiusAt, bend]);

  // The lipid, inside the thickened intima and capped by endothelium on its luminal
  // face — so blood never comes into contact with it.
  const plaqueGeometry = useMemo(() => {
    if (pathology !== 'atherosclerotic_plaque' && pathology !== 'occlusion') return null;
    return arcSolid(
      (t, theta) => LUMEN_RADIUS * lumenRadiusAt(t, theta, stenosis, pathology),
      () => coats.intimaOuterRf,
      bend,
    );
  }, [pathology, stenosis, coats.intimaOuterRf, bend]);

  // The compressing mass, outside the adventitia and never inside it.
  const massGeometry = useMemo(() => {
    if (pathology !== 'external_compression') return null;

    const adventitiaRf = LUMEN_RADIUS + layers.reduce((sum, l) => sum + l.share, 0) * WALL_THICKNESS;

    return arcSolid(
      (t, theta) => adventitiaRf - compressionDepth(t, theta, stenosis),
      (t, theta) => {
        const depth = compressionDepth(t, theta, stenosis);
        // Reaches further out on the compressing side, so the mass reads as a body
        // pressing on the vessel rather than a second coat.
        return adventitiaRf - depth + MASS_REACH * depth;
      },
      bend,
    );
  }, [pathology, stenosis, layers, bend]);

  // Endothelium: the lining blood actually touches, drawn on the luminal face of
  // whatever is narrowing the vessel.
  const endothelium = useMemo(
    () => sweepLoop(halfAnnulusLoop(1, 1.035), radiusAt, bend),
    [radiusAt, bend],
  );

  const wallOuter = LUMEN_RADIUS + layers.reduce((sum, layer) => sum + layer.share, 0) * WALL_THICKNESS;
  const yAt = (t: number) => -SEGMENT_LENGTH / 2 + t * SEGMENT_LENGTH;

  /**
   * Callout anchors, taken off the live geometry.
   *
   * The retained half of the cut spans theta 0..pi, so every anchor sits there — a leader
   * line reaching into the removed half would point at empty space.
   */
  const callouts = useMemo(() => {
    type V3 = [number, number, number];
    const lumenAt = (t: number, theta: number) =>
      LUMEN_RADIUS * lumenRadiusAt(t, theta, stenosis, pathology);
    const onLumen = (t: number, theta: number): V3 => [
      lumenAt(t, theta) * Math.cos(theta),
      yAt(t),
      lumenAt(t, theta) * Math.sin(theta),
    ];

    return [
      {
        label: 'Vessel wall',
        tone: '#c9a184',
        from: [-wallOuter, yAt(0.14), 0] as V3,
        to: [-wallOuter - 1.7, yAt(0.14) + 0.7, 0] as V3,
      },
      {
        label: 'Endothelium',
        tone: '#f4e2c4',
        from: onLumen(0.1, 0.4),
        to: [-0.4, yAt(0.06) - 1.0, 1.1] as V3,
      },
      {
        label: 'Lipid plaque',
        tone: '#e3c25c',
        from: onLumen(0.5, PLAQUE_ANGLE),
        to: [1.9, yAt(0.5) + 0.3, 0] as V3,
      },
      {
        label: 'Lumen',
        tone: '#8fd8ff',
        from: [0, yAt(0.86), -0.35] as V3,
        to: [-1.5, yAt(0.86) - 0.9, -1.3] as V3,
      },
      {
        label: 'Blood cells',
        tone: '#ff6b6b',
        from: [0, yAt(0.3), 0.35] as V3,
        to: [1.7, yAt(0.3) - 1.0, -1.0] as V3,
      },
    ];
  }, [wallOuter, stenosis, pathology]);

  return (
    <div className="cutaway">
      <Canvas
        // The half-annulus spans theta 0..pi, which leaves the cut facing -Z. The camera
        // therefore sits on the -Z side, looking into the opening; from +Z you see only
        // the closed outer surface and the whole thing reads as a flat wash of colour.
        camera={{ position: [-1.7, 1.2, -8.4], fov: 40 }}
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: true }}
      >
        <ambientLight intensity={0.85} />
        <directionalLight position={[-3, 5, -6]} intensity={3.2} />
        <directionalLight position={[4, -1, -2]} intensity={1.2} color="#7fb0ff" />
        <directionalLight position={[0, 2, 7]} intensity={1.1} color="#ffd9c0" />

        <group>
          {coats.built.map((coat) => (
            <mesh key={coat.name} geometry={coat.geometry}>
              {/* DoubleSide: the cut exposes both the luminal and abluminal surfaces. The
                  small emissive floor keeps each coat legible in a viewport this size,
                  where a surface angled away from every light would read as black. */}
              <meshStandardMaterial
                color={coat.color}
                roughness={0.66}
                metalness={0}
                emissive={coat.color}
                emissiveIntensity={0.16}
                side={THREE.DoubleSide}
              />
            </mesh>
          ))}

          {/* Lipid, unmistakably not muscle. Rough and matte, because a plaque is a
              soft mass rather than a second coat of the artery. */}
          {plaqueGeometry && (
            <mesh geometry={plaqueGeometry}>
              <meshStandardMaterial
                color="#e3c25c"
                roughness={0.86}
                metalness={0}
                emissive="#6b4f12"
                emissiveIntensity={0.26}
                side={THREE.DoubleSide}
              />
            </mesh>
          )}

          {/* The lining. Pale and slightly glossy — it is the only surface blood sees,
              and it is continuous over the plaque. */}
          <mesh geometry={endothelium}>
            <meshStandardMaterial
              color="#f4e2c4"
              roughness={0.36}
              metalness={0.04}
              emissive="#8a6a3a"
              emissiveIntensity={0.3}
              side={THREE.DoubleSide}
            />
          </mesh>

          {/* Compression: a pale mass outside the vessel, displacing the wall inward.
              Kept visually distinct from lipid so the two are never confused. */}
          {massGeometry && (
            <mesh geometry={massGeometry}>
              <meshStandardMaterial
                color="#cfc3d6"
                roughness={0.9}
                metalness={0}
                emissive="#3d3350"
                emissiveIntensity={0.22}
                side={THREE.DoubleSide}
              />
            </mesh>
          )}

          {/* Where along the vessel the cross-section is being read, so the two views
              are visibly the same place. */}
          <mesh position={[0, yAt(positionT), 0]} rotation={[Math.PI / 2, 0, 0]}>
            <ringGeometry args={[wallOuter + 0.02, wallOuter + 0.07, 72]} />
            <meshBasicMaterial color="#3bf0c4" side={THREE.DoubleSide} transparent opacity={0.85} />
          </mesh>

          {/* Flow direction, drawn in the opening rather than over the wall. */}
          <group position={[-2.1, 0, -1.0]}>
            <Line
              points={[
                [0, -1.3, 0],
                [0, 1.3, 0],
              ]}
              color="#3bf0c4"
              lineWidth={1.3}
              transparent
              opacity={0.8}
            />
            <mesh position={[0, 1.45, 0]}>
              <coneGeometry args={[0.1, 0.28, 12]} />
              <meshBasicMaterial color="#3bf0c4" />
            </mesh>
          </group>

          {callouts.map((callout) => (
            <Callout
              key={callout.label}
              from={callout.from}
              to={callout.to}
              label={callout.label}
              tone={callout.tone}
            />
          ))}

          <BloodCells stenosis={stenosis} pathology={pathology} velocity={velocity} />
        </group>

        {/* No auto-rotate: the cut has to stay facing the viewer, or the open half spins
            out of sight and the lumen is hidden behind the wall. */}
        <OrbitControls enablePan={false} minDistance={3} maxDistance={11} />
      </Canvas>
    </div>
  );
}
