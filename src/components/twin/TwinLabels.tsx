import { useEffect, useRef } from 'react';
import * as THREE from 'three';

export interface TwinLabelAnchor {
  key: string;
  name: string;
  abbr: string;
  position: readonly [number, number, number];
}

interface TwinLabelsProps {
  cameraRef: React.RefObject<THREE.PerspectiveCamera | null>;
  containerRef: React.RefObject<HTMLElement | null>;
  anchors: TwinLabelAnchor[];
  visible: boolean;
}

const HIDDEN_FACING = -0.12;
const FULL_FACING = 0.38;

/**
 * Anatomy labels projected from 3D space.
 *
 * These are plain DOM nodes positioned from a `requestAnimationFrame` loop rather
 * than through any React state, so orbiting the model never triggers a render.
 * Labels on the far side of the subject fade out, which is what keeps a bilateral
 * tree legible instead of producing a wall of overlapping text.
 */
export function TwinLabels({ cameraRef, containerRef, anchors, visible }: TwinLabelsProps) {
  const labelRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    if (!visible) return;

    const projected = new THREE.Vector3();
    const world = new THREE.Vector3();
    const cameraPosition = new THREE.Vector3();
    let frame = 0;

    const tick = () => {
      frame = requestAnimationFrame(tick);

      const camera = cameraRef.current;
      const container = containerRef.current;
      if (!camera || !container) return;

      const rect = container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      camera.getWorldPosition(cameraPosition);
      const cameraAzimuth = Math.atan2(cameraPosition.x, cameraPosition.z);

      for (let i = 0; i < anchors.length; i++) {
        const element = labelRefs.current[i];
        if (!element) continue;

        const anchor = anchors[i];
        world.set(anchor.position[0], anchor.position[1], anchor.position[2]);
        projected.copy(world).project(camera);

        const inFront = projected.z > -1 && projected.z < 1;
        const x = (projected.x * 0.5 + 0.5) * rect.width;
        const y = (-projected.y * 0.5 + 0.5) * rect.height;
        const onScreen = x > -80 && x < rect.width + 80 && y > -40 && y < rect.height + 40;

        // Hide the far side of a bilateral pair so the two never collide. Vessels
        // near the midline are never culled — they stay readable from any angle.
        const lateral = Math.abs(world.x) > 0.3;
        const anchorAzimuth = Math.atan2(world.x, world.z);
        const facing = lateral ? Math.cos(anchorAzimuth - cameraAzimuth) : 1;
        const opacity = Math.min(
          1,
          Math.max(0, (facing - HIDDEN_FACING) / (FULL_FACING - HIDDEN_FACING)),
        );

        if (!inFront || !onScreen || opacity <= 0.02) {
          element.style.opacity = '0';
          element.style.pointerEvents = 'none';
          continue;
        }

        element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        element.style.opacity = String(opacity);
      }
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [anchors, cameraRef, containerRef, visible]);

  if (!visible) return null;

  return (
    <div className="twin-labels" aria-hidden="true">
      {anchors.map((anchor, index) => (
        <div
          key={anchor.key}
          className="twin-label"
          ref={(element) => {
            labelRefs.current[index] = element;
          }}
        >
          <span className="twin-label__dot" />
          <span className="twin-label__pill">
            <span className="twin-label__name">{anchor.name}</span>
            <span className="twin-label__abbr">{anchor.abbr}</span>
          </span>
        </div>
      ))}
    </div>
  );
}
