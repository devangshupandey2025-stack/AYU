import type { SimStatus } from "../hooks/useEcgSimulator";

interface ControlsProps {
  status: SimStatus;
  onStart: () => void;
  onStop: () => void;
}

export function Controls({ status, onStart, onStop }: ControlsProps) {
  const recording = status === "recording";

  if (recording) {
    return (
      <button className="btn btn-stop" onClick={onStop} type="button">
        <span className="btn-icon" />
        Stop ECG Simulation
      </button>
    );
  }

  return (
    <button
      className="btn btn-start"
      onClick={onStart}
      disabled={status === "starting"}
      type="button"
    >
      <span className="btn-icon btn-icon-play" />
      {status === "starting" ? "Connecting…" : "Start ECG Simulation"}
    </button>
  );
}

export function StatusPill({ status }: { status: SimStatus }) {
  const label =
    status === "recording" ? "Recording" : status === "starting" ? "Connecting" : "Idle";
  return (
    <div className={`status-pill ${status === "recording" ? "recording" : ""}`}>
      <span className="status-dot" />
      {label}
    </div>
  );
}
