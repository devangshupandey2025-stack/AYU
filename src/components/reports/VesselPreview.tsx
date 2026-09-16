import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { buildVascularGeometry } from '../body/bodyGeometry';

/**
 * The vascular tree on its own, for the report.
 *
 * Reports are generated from the reports screen, where the digital twin is not
 * mounted — so rather than reaching across pages for a canvas that may not exist,
 * this renders the tree from the same geometry the twin uses and captures itself.
 * The image in a report is therefore the model, not a screenshot of a UI.
 *
 * `preserveDrawingBuffer` is required: without it the drawing buffer is cleared
 * after compositing and `toDataURL` returns a blank image.
 */

export type CaptureFn = () => string | null;

interface VesselPreviewProps {
  /** Receives a capture function once the tree is on screen. */
  onCaptureReady?: (capture: CaptureFn) => void;
  /** Auto-fit runs once against the geometry's own bounds. */
  autoRotate?: boolean;
}

/** Frame the whole tree regardless of the viewport's aspect ratio. */
function FrameContents() {
  const { camera, scene } = useThree();

  useEffect(() => {
    const box = new THREE.Box3().setFromObject(scene);
    if (box.isEmpty()) return;

    const size = new THREE.Vector3();
    const centre = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(centre);

    const maxDimension = Math.max(size.x, size.y, size.z);
    const distance = (maxDimension / 2) / Math.tan((camera as THREE.PerspectiveCamera).fov * 0.5 * (Math.PI / 180));

    camera.position.set(centre.x + distance * 0.15, centre.y, centre.z + distance * 1.15);
    camera.lookAt(centre);
    camera.near = Math.max(0.01, distance / 100);
    camera.far = distance * 10;
    (camera as THREE.PerspectiveCamera).updateProjectionMatrix();
  }, [camera, scene]);

  return null;
}

function SpinningGroup({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const group = useRef<THREE.Group>(null);

  useFrame((_, delta) => {
    if (enabled && group.current) group.current.rotation.y += delta * 0.22;
  });

  return <group ref={group}>{children}</group>;
}

export function VesselPreview({ onCaptureReady, autoRotate = false }: VesselPreviewProps) {
  const vascular = useMemo(() => buildVascularGeometry(), []);

  const materials = useMemo(
    () => ({
      artery: new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.45, metalness: 0.05 }),
      vein: new THREE.MeshStandardMaterial({ color: 0x3465a4, roughness: 0.5, metalness: 0.05 }),
    }),
    [],
  );

  return (
    <div className="vessel-preview">
      <Canvas
        camera={{ position: [0, 0, 60], fov: 45 }}
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}
        onCreated={({ gl }) => {
          // Capture straight off the live canvas, downscaled and JPEG-encoded so
          // the result fits comfortably in a single R2 object.
          const canvas = gl.domElement;

          onCaptureReady?.(() => {
            try {
              const target = document.createElement('canvas');
              const width = 720;
              target.width = width;
              target.height = Math.round((canvas.height / canvas.width) * width);

              const context = target.getContext('2d');
              if (!context) return null;

              // The scene is transparent; paint the report's dark backing first so
              // the vessels are not composited onto nothing.
              context.fillStyle = '#0b1017';
              context.fillRect(0, 0, target.width, target.height);
              context.drawImage(canvas, 0, 0, target.width, target.height);

              return target.toDataURL('image/jpeg', 0.72);
            } catch {
              return null;
            }
          });
        }}
      >
        <ambientLight intensity={1.1} />
        <directionalLight position={[40, 60, 50]} intensity={2.4} />
        <directionalLight position={[-40, -20, -30]} intensity={1.1} color="#8fb6ff" />

        <SpinningGroup enabled={autoRotate}>
          {vascular.arteries && <mesh geometry={vascular.arteries} material={materials.artery} />}
          {vascular.veins && <mesh geometry={vascular.veins} material={materials.vein} />}
        </SpinningGroup>

        <FrameContents />
      </Canvas>
    </div>
  );
}
