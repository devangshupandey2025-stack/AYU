import type { Doc } from "../../convex/_generated/dataModel";
import { formatAgo } from "../lib/format";

interface BaselinePanelProps {
  baseline: Doc<"baselines"> | undefined | null;
  state: Doc<"liveDeviceState"> | undefined | null;
}

function deviation(value: number | undefined, mean: number, std: number) {
  if (value === undefined || std <= 0) return null;
  return (value - mean) / std;
}

function DeviationRow({
  label,
  current,
  mean,
  std,
  unit,
}: {
  label: string;
  current: number | undefined;
  mean: number;
  std: number;
  unit: string;
}) {
  const z = deviation(current, mean, std);
  const tone = z === null ? "neutral" : Math.abs(z) >= 3.5 ? "high" : Math.abs(z) >= 2.5 ? "medium" : "ok";

  return (
    <div className="deviation-row">
      <span className="deviation-label">{label}</span>
      <span className="deviation-values">
        <em>{current != null ? current.toFixed(1) : "--"}</em>
        <span className="deviation-sep">vs</span>
        {mean.toFixed(1)}
        {unit}
      </span>
      <span className={`deviation-z ${tone}`}>
        {z === null ? "—" : `${z >= 0 ? "+" : ""}${z.toFixed(1)}σ`}
      </span>
    </div>
  );
}

export function BaselinePanel({ baseline, state }: BaselinePanelProps) {
  if (baseline === undefined) {
    return (
      <div className="panel">
        <div className="panel-head">
          <div className="panel-title"><h2>Personal baseline</h2></div>
        </div>
        <p className="muted">Loading baseline data…</p>
      </div>
    );
  }

  if (baseline === null || baseline.sampleCount < 10) {
    return (
      <div className="panel">
        <div className="panel-head">
          <div className="panel-title"><h2>Personal baseline</h2></div>
        </div>
        <p className="muted">
          Learning this patient's baseline — needs a couple of minutes of vitals.
        </p>
      </div>
    );
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <div className="panel-title">
          <h2>Personal baseline</h2>
          <span className="panel-sub">{baseline.sampleCount} samples</span>
        </div>
        <span className="panel-meta">updated {formatAgo(baseline.updatedAt)}</span>
      </div>

      <DeviationRow
        label="Heart rate"
        current={state?.heartRate}
        mean={baseline.heartRateMean}
        std={baseline.heartRateStd}
        unit=" bpm"
      />
      <DeviationRow
        label="SpO₂"
        current={state?.spo2}
        mean={baseline.spo2Mean}
        std={baseline.spo2Std}
        unit=" %"
      />

      <p className="muted panel-footnote">
        Deviations are against this patient's own recent baseline, not population norms.
      </p>
    </div>
  );
}
