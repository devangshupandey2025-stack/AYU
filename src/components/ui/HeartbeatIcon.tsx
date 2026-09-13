import { useEffect, useRef, useState } from 'react';

export interface HeartbeatIconProps {
  enabled: boolean;
  size?: number;
  className?: string;
}

export function HeartbeatIcon({
  enabled,
  size = 18,
  className = '',
}: HeartbeatIconProps) {
  const [pulseMode, setPulseMode] = useState<'idle' | 'pulse-on' | 'pulse-off'>('idle');
  const [pulseCount, setPulseCount] = useState(0);
  const isFirstRender = useRef(true);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    if (enabled) {
      // Switched ON: trigger cardiac double-pulse animation
      setPulseMode('pulse-on');
      setPulseCount((c) => c + 1);
      const timer = window.setTimeout(() => {
        setPulseMode('idle');
      }, 500);
      return () => window.clearTimeout(timer);
    } else {
      // Switched OFF: subtle final contraction settling into outline state
      setPulseMode('pulse-off');
      setPulseCount((c) => c + 1);
      const timer = window.setTimeout(() => {
        setPulseMode('idle');
      }, 320);
      return () => window.clearTimeout(timer);
    }
  }, [enabled]);

  return (
    <svg
      className={`heartbeat-icon ${enabled ? 'is-enabled' : 'is-disabled'} ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <g
        key={pulseCount}
        className={`heartbeat-pulse-group ${
          pulseMode === 'pulse-on'
            ? 'is-pulse-on'
            : pulseMode === 'pulse-off'
            ? 'is-pulse-off'
            : ''
        }`}
      >
        <path
          className="heartbeat-shape"
          d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"
        />
      </g>
    </svg>
  );
}
