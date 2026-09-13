import type { ChamberId } from '../heart/types';
import { smoothstep } from '../heart/heartScrollMath';

interface ChamberConnectorProps {
  chamberId?: ChamberId;
  side: 'left' | 'right';
  progress: number; // 0.0 to 1.0 (chamber arrival progress)
  className?: string;
}

export function ChamberConnector({
  side,
  progress,
  className = '',
}: ChamberConnectorProps) {
  // Line reveal: extends smoothly between progress 0.86 and 1.00
  const lineProgress = smoothstep(0.86, 1.00, progress);

  const isDockLeft = side === 'left';

  return (
    <div
      className={`chamber-connector ${isDockLeft ? 'dock-left' : 'dock-right'} ${className}`}
      aria-hidden="true"
      style={{
        opacity: progress < 0.75 ? 0 : 1,
        transition: 'opacity 0.2s ease',
      }}
    >
      {/* Desktop Horizontal Technical Line - Clean connection between Chamber and Card */}
      <svg
        className="connector-svg-desktop"
        viewBox="0 0 100 24"
        preserveAspectRatio="none"
      >
        <line
          x1={isDockLeft ? 0 : 100}
          y1={12}
          x2={isDockLeft ? 100 * lineProgress : 100 - 100 * lineProgress}
          y2={12}
          stroke="rgba(95, 111, 130, 0.55)"
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      </svg>

      {/* Mobile Vertical Connector */}
      <svg
        className="connector-svg-mobile"
        viewBox="0 0 24 48"
        preserveAspectRatio="xMidYMid meet"
      >
        <line
          x1={12}
          y1={0}
          x2={12}
          y2={48 * lineProgress}
          stroke="rgba(95, 111, 130, 0.55)"
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

