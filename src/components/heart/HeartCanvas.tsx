import { Suspense, useState } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { HeartErrorBoundary } from './HeartErrorBoundary';
import { HeartLoaderOverlay } from './HeartLoaderOverlay';

interface HeartCanvasProps {
  children?: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
}

export function HeartCanvas({
  children,
  style,
  className,
}: HeartCanvasProps) {
  const [contextLost, setContextLost] = useState(false);

  return (
    <div
      className={className || 'heart-canvas-container'}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        backgroundColor: '#000000',
        overflow: 'hidden',
        ...style,
      }}
    >
      <HeartErrorBoundary>
        {contextLost ? (
          <div
            className="heart-error-fallback"
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
              color: '#94a3b8',
              textAlign: 'center',
              padding: '2rem',
            }}
          >
            <p>Interactive 3D visualization temporarily unavailable. You can still explore the heart sections below.</p>
          </div>
        ) : (
          <>
            <Canvas
              style={{ width: '100%', height: '100%', touchAction: 'pan-y' }}
              dpr={[1, 1.5]}
              camera={{ position: [0.0, 0.1, 4.8], fov: 40, near: 0.1, far: 50.0 }}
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

                const canvas = gl.domElement;
                const onLost = (e: Event) => {
                  e.preventDefault();
                  if (import.meta.env.DEV) {
                    console.warn('WebGL context lost.');
                  }
                  setContextLost(true);
                };
                const onRestored = () => {
                  if (import.meta.env.DEV) {
                    console.info('WebGL context restored.');
                  }
                  setContextLost(false);
                };

                canvas.addEventListener('webglcontextlost', onLost, false);
                canvas.addEventListener('webglcontextrestored', onRestored, false);
              }}
            >
              <Suspense fallback={null}>
                {children}
              </Suspense>
            </Canvas>
            <HeartLoaderOverlay />
          </>
        )}
      </HeartErrorBoundary>
    </div>
  );
}
