import type { Doc } from "../../convex/_generated/dataModel";
import { clamp } from "../lib/format";

interface VitalsCardsProps {
  state: Doc<"liveDeviceState"> | undefined | null;
  heartRate?: number | null;
  heartRateSource?: "live" | "simulated";
}

function qualityLabel(sqi: number | undefined): string {
  if (sqi === undefined) return "unknown";
  if (sqi >= 0.75) return "good";
  if (sqi >= 0.5) return "fair";
  return "poor";
}

export function VitalsCards({ state, heartRate, heartRateSource }: VitalsCardsProps) {
  const hr = heartRate !== undefined ? heartRate : state?.heartRate;
  const spo2 = state?.spo2;
  const rr = state?.rrMs;
  const sqi = state?.ecgSqi;
  const pulse = state?.pulseRate;
  const perfusion = state?.perfusion;

  return (
    <div className="vitals-grid">
      <div className="vital-card">
        <span className="card-label">Heart rate</span>
        <span className="vital-value">{hr != null ? Math.round(hr) : "--"}<em>bpm</em></span>
        <span className="vital-hint">
          {heartRateSource === "simulated" ? "simulated · sensor rate unavailable" : "from ECG R-peaks"}
        </span>
      </div>

      <div className="vital-card">
        <span className="card-label">SpO₂</span>
        <span className="vital-value">{spo2 != null ? Math.round(spo2) : "--"}<em>%</em></span>
        <span className="vital-hint">MAX30102 · PPG</span>
      </div>

      <div className="vital-card">
        <span className="card-label">RR interval</span>
        <span className="vital-value">{rr != null ? Math.round(rr) : "--"}<em>ms</em></span>
        <span className="vital-hint">
          {pulse != null ? `PPG pulse ${Math.round(pulse)} bpm` : "PPG pulse —"}
        </span>
      </div>

      <div className="vital-card">
        <span className="card-label">ECG quality</span>
        <span className="vital-value">
          {sqi != null ? clamp(Math.round(sqi * 100), 0, 100) : "--"}<em>%</em>
        </span>
        <span className="vital-hint">
          {qualityLabel(sqi)}
          {perfusion != null ? ` · perfusion ${perfusion.toFixed(1)}%` : ""}
        </span>
      </div>
    </div>
  );
}
