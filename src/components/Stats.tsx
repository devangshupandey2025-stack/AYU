import { useEffect, useState } from "react";
import { formatElapsed } from "../lib/ecg";

interface StatsProps {
  startedAt: number | null;
  samplesSent: number;
  recording: boolean;
}

export function Stats({ startedAt, samplesSent, recording }: StatsProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, [recording]);

  const elapsed = startedAt != null ? Math.max(0, now - startedAt) : 0;

  return (
    <div className="stats">
      <div className="stat-card">
        <span className="card-label">Samples Received</span>
        <span className="stat-value">{samplesSent.toLocaleString()}</span>
        <span className="stat-hint">250 Hz · batched 1×/s</span>
      </div>
      <div className="stat-card">
        <span className="card-label">Elapsed</span>
        <span className="stat-value">{formatElapsed(elapsed)}</span>
        <span className="stat-hint">recording time</span>
      </div>
    </div>
  );
}
