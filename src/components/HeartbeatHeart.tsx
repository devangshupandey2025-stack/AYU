import { useEffect, useId, useRef } from "react";

interface HeartbeatHeartProps {
  beatSeq?: number;
  rrMs?: number;
  bpm?: number;
  live: boolean;
}

/**
 * Contracts on every real R-peak. The *trigger* comes from Convex
 * (liveDeviceState.beatSeq) and the *timing* comes from the measured RR
 * interval, so the animation follows the patient's actual rhythm instead of a
 * fixed timer — and network jitter doesn't make it look irregular.
 */
export function HeartbeatHeart({ beatSeq, rrMs, bpm, live }: HeartbeatHeartProps) {
  const groupRef = useRef<SVGGElement | null>(null);
  const fillId = useId();
  const glowId = useId();

  useEffect(() => {
    const el = groupRef.current;
    if (!el || beatSeq === undefined) return;

    const rr = rrMs && rrMs > 200 ? rrMs : 800;
    const duration = Math.min(Math.max(rr * 0.8, 260), 1400);

    const animation = el.animate(
      [
        { transform: "scale(1)" },
        { transform: "scale(1.13)", offset: 0.14 },
        { transform: "scale(0.96)", offset: 0.38 },
        { transform: "scale(1.04)", offset: 0.55 },
        { transform: "scale(1)" },
      ],
      { duration, easing: "ease-out" },
    );

    return () => animation.cancel();
  }, [beatSeq, rrMs]);

  return (
    <div className={`heart-card ${live ? "live" : ""}`}>
      <svg viewBox="0 0 120 120" className="heart-svg" role="img" aria-label="Beating heart">
        <defs>
          <radialGradient id={fillId} cx="35%" cy="30%" r="80%">
            <stop offset="0%" stopColor="#ff8a9c" />
            <stop offset="100%" stopColor="#d92b4b" />
          </radialGradient>
          <filter id={glowId} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <g ref={groupRef} className="heart-group" filter={`url(#${glowId})`}>
          <path
            d="M60 104 C60 104 14 74 14 44 C14 26 27 14 42 14 C51 14 57 20 60 26 C63 20 69 14 78 14 C93 14 106 26 106 44 C106 74 60 104 60 104 Z"
            fill={`url(#${fillId})`}
          />
        </g>
      </svg>
      <div className="heart-readout">
        <span className="heart-bpm">{bpm != null ? Math.round(bpm) : "--"}</span>
        <span className="heart-unit">BPM</span>
      </div>
      <div className="heart-hint">{live ? "beating from live R-peaks" : "no signal"}</div>
    </div>
  );
}
