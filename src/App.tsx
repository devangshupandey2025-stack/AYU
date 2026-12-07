import { useEffect, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { CardiacRhythmProvider, useCardiacRhythm } from "./hooks/useCardiacRhythm";
import { normalizeCardiacRate } from "./components/twin/cardiac";
import { AlertsPanel } from "./components/AlertsPanel";
import { BaselinePanel } from "./components/BaselinePanel";
import { DeviceBar } from "./components/DeviceBar";
import { EcgWaveform } from "./components/EcgWaveform";
import { HeartbeatHeart } from "./components/HeartbeatHeart";
import { LineChart } from "./components/LineChart";
import { VitalsCards } from "./components/VitalsCards";
import { formatAgo, isStale } from "./lib/format";

export default function App() {
  return (
    <CardiacRhythmProvider>
      <MonitoringDashboard />
    </CardiacRhythmProvider>
  );
}

function MonitoringDashboard() {
  const { deviceId: rhythmDeviceId, readout, selectDevice } = useCardiacRhythm();
  const devices = useQuery(api.monitor.listDevices);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const deviceId = selectedId ?? devices?.[0]?.deviceId ?? null;

  useEffect(() => {
    if (deviceId !== rhythmDeviceId) selectDevice(deviceId);
  }, [deviceId, rhythmDeviceId, selectDevice]);

  const stateArgs = useMemo(() => (deviceId ? { deviceId } : ("skip" as const)), [deviceId]);
  const listArgs = useMemo(
    () => (deviceId ? { deviceId, limit: 120 } : ("skip" as const)),
    [deviceId],
  );

  const state = useQuery(api.monitor.getLiveState, stateArgs);
  const heartbeats = useQuery(api.monitor.getRecentHeartbeats, listArgs);
  const vitals = useQuery(api.monitor.getRecentVitals, listArgs);
  const baseline = useQuery(api.monitor.getBaseline, stateArgs);
  const alerts = useQuery(api.monitor.getOpenAlerts, stateArgs);

  const sessionId = state?.sessionId ?? null;
  const ecgArgs = useMemo(
    () => (sessionId ? { sessionId, limit: 10 } : ("skip" as const)),
    [sessionId],
  );
  const ecg = useQuery(api.ecg.getRecentEcg, ecgArgs);

  const online = Boolean(state?.online) && !isStale(state?.lastSeenMs);
  const hrSeries = (vitals ?? [])
    .map((v) => normalizeCardiacRate(v.bpm, undefined).bpm)
    .filter((bpm): bpm is number => bpm !== null);
  const spo2Series = (vitals ?? [])
    .map((v) => v.spo2)
    .filter((v): v is number => typeof v === "number");
  const rrSeries = (heartbeats ?? []).map((h) => h.rrMs);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" />
          <div className="brand-text">
            <h1>CardioSentinel</h1>
            <p>Live physiological monitoring · Convex + HiveMQ</p>
          </div>
        </div>
        <div className={`status-pill ${online ? "recording" : ""}`}>
          <span className="status-dot" />
          {state ? (online ? "Receiving" : isStale(state.lastSeenMs) ? "Stale" : "Offline") : "No device"}
        </div>
      </header>

      <DeviceBar devices={devices} selectedId={deviceId} onSelect={setSelectedId} />

      <main className="dashboard">
        <section className="top-row">
          <HeartbeatHeart
            beatSeq={readout.source === "live" ? state?.beatSeq : undefined}
            rrMs={readout.rrMs}
            bpm={state ? readout.bpm : undefined}
            live={readout.source === "live"}
          />
          <VitalsCards
            state={state}
            heartRate={state ? readout.bpm : null}
            heartRateSource={readout.source}
          />
        </section>

        <section className="panel">
          <div className="panel-head">
            <div className="panel-title">
              <h2>ECG · Lead II</h2>
              <span className="panel-sub">raw chunks</span>
            </div>
            <span className="panel-meta">
              {ecg ? `${ecg.length} × ${ecg[0]?.samples.length ?? 0} samples` : "no data"}
            </span>
          </div>
          <EcgWaveform batches={ecg} />
        </section>

        <section className="trends">
          <div className="panel">
            <div className="panel-head">
              <div className="panel-title"><h2>Heart rate</h2></div>
              <span className="panel-meta">bpm</span>
            </div>
            <LineChart values={hrSeries} color="#3bf0c4" baseline={baseline?.heartRateMean} />
          </div>

          <div className="panel">
            <div className="panel-head">
              <div className="panel-title"><h2>SpO₂</h2></div>
              <span className="panel-meta">%</span>
            </div>
            <LineChart values={spo2Series} color="#4fb8ff" baseline={baseline?.spo2Mean} />
          </div>

          <div className="panel">
            <div className="panel-head">
              <div className="panel-title"><h2>RR interval</h2></div>
              <span className="panel-meta">ms</span>
            </div>
            <LineChart values={rrSeries} color="#ffb45c" />
          </div>
        </section>

        <section className="bottom-row">
          <BaselinePanel
            baseline={baseline}
            state={state}
            currentHeartRate={readout.source === "live" ? readout.bpm : null}
          />
          <AlertsPanel alerts={alerts} />
        </section>

        <footer className="footer">
          <span>
            Session <code>{sessionId ?? "—"}</code>
          </span>
          <span>Last seen {formatAgo(state?.lastSeenMs)}</span>
          <span className="muted">Prototype / decision support — not a diagnostic device.</span>
        </footer>
      </main>
    </div>
  );
}
