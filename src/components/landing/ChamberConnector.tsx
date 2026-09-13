import type { ChamberId } from '../heart/types';
import { CHAMBER_ACCENT_COLORS } from '../heart/types';
import { smoothstep } from '../heart/heartScrollMath';

interface ChamberConnectorProps {
  chamberId: ChamberId;
  side: 'left' | 'right';
  progress: number; // 0.0 to 1.0 (chamber arrival progress)
  className?: string;
}

export function ChamberConnector({
  chamberId,
  side,
  progress,
  className = '',
}: ChamberConnectorProps) {
  const accent = CHAMBER_ACCENT_COLORS[chamberId];

  // Node reveal: fades in between progress 0.78 and 0.88
  const nodeOpacity = smoothstep(0.78, 0.88, progress);

  // Line reveal: extends between progress 0.86 and 1.00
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
      <svg
        className="connector-svg-desktop"
        viewBox="0 0 100 24"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient
            id={`connector-grad-${chamberId}`}
            x1={isDockLeft ? '0%' : '100%'}
            y1="0%"
            x2={isDockLeft ? '100%' : '0%'}
            y2="0%"
          >
            <stop offset="0%" stopColor={accent.color} stopOpacity={0.9} />
            <stop offset="100%" stopColor={accent.color} stopOpacity={0.3} />
          </linearGradient>
          <filter
            id={`glow-${chamberId}`}
            x="-20%"
            y="-20%"
            width="140%"
            height="140%"
          >
            <feGaussianBlur stdDeviation="2" result="blur" />
            <feComposite in="SourceGraphic" in2="blur" operator="over" />
          </filter>
        </defs>

        {/* Technical connector line with reveal stroke dash */}
        <line
          x1={isDockLeft ? 6 : 100}
          y1={12}
          x2={isDockLeft ? 6 + 94 * lineProgress : 100 - 94 * lineProgress}
          y2={12}
          stroke={`url(#connector-grad-${chamberId})`}
          strokeWidth={1.5}
          strokeLinecap="round"
        />

        {/* Circular anchor node with soft glow */}
        {nodeOpacity > 0 && (
          <g
            style={{
              opacity: nodeOpacity,
              transform: `scale(${0.6 + 0.4 * nodeOpacity})`,
              transformOrigin: isDockLeft ? '6px 12px' : '94px 12px',
            }}
          >
            {/* Outer halo */}
            <circle
              cx={isDockLeft ? 6 : 94}
              cy={12}
              r={7}
              fill={accent.color}
              fillOpacity={0.2}
              filter={`url(#glow-${chamberId})`}
            />
            {/* Core dot */}
            <circle
              cx={isDockLeft ? 6 : 94}
              cy={12}
              r={3.5}
              fill="#ffffff"
              stroke={accent.color}
              strokeWidth={1.5}
            />
          </g>
        )}
      </svg>

      {/* Mobile Vertical Connector */}
      <svg
        className="connector-svg-mobile"
        viewBox="0 0 24 48"
        preserveAspectRatio="xMidYMid meet"
      >
        <line
          x1={12}
          y1={6}
          x2={12}
          y2={6 + 36 * lineProgress}
          stroke={accent.color}
          strokeWidth={1.5}
          strokeLinecap="round"
        />
        {nodeOpacity > 0 && (
          <g style={{ opacity: nodeOpacity }}>
            <circle
              cx={12}
              cy={6}
              r={6}
              fill={accent.color}
              fillOpacity={0.2}
            />
            <circle
              cx={12}
              cy={6}
              r={3}
              fill="#ffffff"
              stroke={accent.color}
              strokeWidth={1.5}
            />
          </g>
        )}
      </svg>
    </div>
  );
}
