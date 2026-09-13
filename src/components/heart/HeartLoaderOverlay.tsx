import { useProgress } from '@react-three/drei';

export function HeartLoaderOverlay() {
  const { active, progress } = useProgress();

  if (!active && progress === 100) return null;

  const percent = Math.round(progress);

  return (
    <div
      className="loading-overlay"
      role="status"
      aria-live="polite"
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#000000',
        zIndex: 10,
        transition: 'opacity 0.5s ease',
        pointerEvents: active ? 'all' : 'none',
      }}
    >
      <div
        className="loading-spinner"
        aria-hidden="true"
        style={{
          width: '36px',
          height: '36px',
          borderRadius: '50%',
          border: '2px solid rgba(255, 255, 255, 0.1)',
          borderTopColor: '#fda4af',
          animation: 'spin 1s linear infinite',
          marginBottom: '1rem',
        }}
      />
      <div
        className="loading-text"
        style={{
          color: '#94a3b8',
          fontSize: '0.875rem',
          letterSpacing: '0.05em',
        }}
      >
        {percent > 0 && percent < 100
          ? `Loading anatomical model... ${percent}%`
          : 'Loading anatomical model...'}
      </div>
    </div>
  );
}
