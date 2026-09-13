import { useEffect, useRef, useState } from 'react';

export interface AutoRotateIconProps {
  enabled: boolean;
  size?: number;
  className?: string;
}

export function AutoRotateIcon({
  enabled,
  size = 18,
  className = '',
}: AutoRotateIconProps) {
  const [isSpinning, setIsSpinning] = useState(false);
  const [spinCount, setSpinCount] = useState(0);
  const isFirstRender = useRef(true);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    if (enabled) {
      // Switched ON: play brief rotation acknowledgement
      setIsSpinning(true);
      setSpinCount((c) => c + 1);
      const timer = window.setTimeout(() => {
        setIsSpinning(false);
      }, 420);
      return () => window.clearTimeout(timer);
    } else {
      setIsSpinning(false);
    }
  }, [enabled]);

  return (
    <svg
      className={`auto-rotate-icon ${enabled ? 'is-enabled' : 'is-disabled'} ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {/* Base circular arrow with opening near the top */}
      <g
        key={spinCount}
        className={`auto-rotate-arrow-group ${isSpinning ? 'is-spinning' : ''}`}
      >
        <path
          className="auto-rotate-track"
          d="M 16.5 7.5 A 7.5 7.5 0 1 1 12 4.5"
        />
        <polyline
          className="auto-rotate-head"
          points="8.5 1.5 12.5 4.5 8.5 7.5"
        />
      </g>

      {/* Diagonal slash for OFF state */}
      <line
        className="auto-rotate-slash"
        x1="4"
        y1="4"
        x2="20"
        y2="20"
      />
    </svg>
  );
}
