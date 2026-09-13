import { useMemo } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";

interface BpmDisplayProps {
  sessionId: string | null;
  recording: boolean;
}

export function BpmDisplay({ sessionId, recording }: BpmDisplayProps) {
  const args = useMemo(
    () => (sessionId ? { sessionId } : ("skip" as const)),
    [sessionId],
  );
  const latest = useQuery(api.ecg.getLatestHeartRate, args);
  const bpm = latest?.bpm;
  const display = bpm != null ? Math.round(bpm) : null;
  const scaleWidth =
    display != null ? Math.min(100, Math.max(0, ((display - 40) / 80) * 100)) : 0;

  return (
    <div className="bpm-card">
      <div className="card-head">
        <span className="card-label">Heart Rate</span>
        <span className={`pulse-dot ${recording ? "live" : ""}`} />
      </div>
      <div className="bpm-value">
        <span className={`bpm-number ${recording ? "live" : ""}`}>{display ?? "--"}</span>
        <span className="bpm-unit">BPM</span>
      </div>
      <div className="bpm-scale">
        <div className="bpm-scale-track">
          <div className="bpm-scale-fill" style={{ width: `${scaleWidth}%` }} />
        </div>
        <div className="bpm-scale-labels">
          <span>40</span>
          <span>80</span>
          <span>120</span>
        </div>
      </div>
    </div>
  );
}
