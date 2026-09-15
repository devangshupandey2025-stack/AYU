import { useEffect, useMemo, useRef } from 'react';
import { getVascularNetwork } from '../../lib/physiology/index';
import {
  BODY_LAYER_LABELS,
  CAMERA_PRESETS,
  PRESET_LABELS,
  type BodyLayer,
  type CameraPreset,
} from '../body/BodyScene';
import { arterialPulse, wrapPhase, type CardiacClockState } from './cardiac';
import { SAMPLE_RATE, ecgWaveform } from '../../lib/ecg';
import { formatAgo, isStale } from '../../lib/format';
import { useCardiacRhythm } from '../../hooks/useCardiacRhythm';

const ECG_WINDOW_SECONDS = 6;
const ECG_CAPACITY = SAMPLE_RATE * ECG_WINDOW_SECONDS;

/** Where the pressure wave has reached, in the order it actually travels. */
const TRANSIT_STATIONS = [
  { key: 'aorta', label: 'Ascending aorta', delayMs: 18 },
  { key: 'carotid', label: 'Carotid bifurcation', delayMs: 74 },
  { key: 'willis', label: 'Circle of Willis', delayMs: 116 },
  { key: 'cortex', label: 'Cerebral cortex', delayMs: 154 },
];

interface EcgStripProps {
  clockRef: React.RefObject<CardiacClockState>;
  live: boolean;
}

/** Lead II trace synthesised from the same cardiac clock that drives the model. */
function EcgStrip({ clockRef, live }: EcgStripProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bufferRef = useRef<number[]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    let frame = 0;
    let lastSampleAt = performance.now();
    const sampleInterval = 1000 / SAMPLE_RATE;
    const size = { width: 0, height: 0 };

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      size.width = Math.max(1, Math.floor(rect.width));
      size.height = Math.max(1, Math.floor(rect.height));
      canvas.width = Math.floor(size.width * dpr);
      canvas.height = Math.floor(size.height * dpr);
      canvas.style.width = `${size.width}px`;
      canvas.style.height = `${size.height}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const observer = new ResizeObserver(resize);
    if (canvas.parentElement) observer.observe(canvas.parentElement);

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const clock = clockRef.current;

      const due = Math.min(60, Math.floor((now - lastSampleAt) / sampleInterval));
      if (due > 0) {
        const buffer = bufferRef.current;
        for (let i = 0; i < due; i++) buffer.push(ecgWaveform(clock.phase));
        if (buffer.length > ECG_CAPACITY) buffer.splice(0, buffer.length - ECG_CAPACITY);
        lastSampleAt += due * sampleInterval;
      }

      const { width, height } = size;
      if (width === 0 || height === 0) return;
      context.clearRect(0, 0, width, height);

      context.strokeStyle = 'rgba(120, 220, 205, 0.09)';
      context.lineWidth = 1;
      context.beginPath();
      for (let i = 1; i < 8; i++) {
        const x = (i / 8) * width;
        context.moveTo(x, 0);
        context.lineTo(x, height);
      }
      for (let i = 1; i < 4; i++) {
        const y = (i / 4) * height;
        context.moveTo(0, y);
        context.lineTo(width, y);
      }
      context.stroke();

      const data = bufferRef.current;
      if (data.length < 2) return;

      const scale = height * 0.72;
      const baseline = height * 0.68;
      context.beginPath();
      for (let i = 0; i < data.length; i++) {
        const x = (i / (ECG_CAPACITY - 1)) * width;
        const y = baseline - data[i] * scale;
        if (i === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.strokeStyle = live ? '#3bf0c4' : '#8fb8c9';
      context.lineWidth = 1.5;
      context.lineJoin = 'round';
      context.shadowColor = live ? 'rgba(59, 240, 196, 0.7)' : 'rgba(143, 184, 201, 0.5)';
      context.shadowBlur = 9;
      context.stroke();
      context.shadowBlur = 0;
    };

    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [clockRef, live]);

  return (
    <div className="twin-ecg">
      <canvas ref={canvasRef} />
    </div>
  );
}

/** Four bars showing where along the arterial tree the pressure wave currently is. */
function TransitTracker({ clockRef }: { clockRef: React.RefObject<CardiacClockState> }) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const stationRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const clock = clockRef.current;
      let bestIndex = 0;
      let bestValue = -1;

      for (let i = 0; i < TRANSIT_STATIONS.length; i++) {
        const station = TRANSIT_STATIONS[i];
        const pulse = arterialPulse(wrapPhase(clock.phase - station.delayMs / clock.rrMs));
        if (pulse > bestValue) {
          bestValue = pulse;
          bestIndex = i;
        }
        const bar = barRefs.current[i];
        if (bar) bar.style.transform = `scaleX(${Math.max(0.02, pulse)})`;
      }

      for (let i = 0; i < stationRefs.current.length; i++) {
        const station = stationRefs.current[i];
        if (station) station.dataset.active = String(i === bestIndex && bestValue > 0.25);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [clockRef]);

  return (
    <ul className="twin-transit">
      {TRANSIT_STATIONS.map((station, index) => (
        <li key={station.key} data-active="false" ref={(el) => { stationRefs.current[index] = el; }}>
          <span className="twin-transit__label">{station.label}</span>
          <span className="twin-transit__track">
            <span
              className="twin-transit__fill"
              ref={(el) => { barRefs.current[index] = el; }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

export type { BodyLayer, CameraPreset };

interface TwinHudProps {
  layers: Record<BodyLayer, boolean>;
  onToggleLayer: (layer: BodyLayer) => void;
  pulseEnabled: boolean;
  onTogglePulse: () => void;
  preset: CameraPreset;
  onSelectPreset: (preset: CameraPreset) => void;
  labelsVisible: boolean;
  onToggleLabels: () => void;
  onResetView: () => void;
}

export function TwinHud({
  layers,
  onToggleLayer,
  pulseEnabled,
  onTogglePulse,
  preset,
  onSelectPreset,
  labelsVisible,
  onToggleLabels,
  onResetView,
}: TwinHudProps) {
  const {
    clockRef,
    readout,
    devices,
    deviceId,
    selectDevice,
    simulationForced,
    setSimulationForced,
  } = useCardiacRhythm();

  const live = readout.source === 'live';
  const legible = readout.variabilityMs !== null && readout.variabilityMs >= 10;

  // Legend over the full-body vascular graph, grouped by perfused territory.
  const legend = useMemo(() => {
    const network = getVascularNetwork();
    const byTerritory = new Map<string, Array<{ key: string; name: string; abbr: string; deoxygenated: boolean }>>();

    for (const vessel of network.vessels.values()) {
      if (vessel.minor) continue;
      const list = byTerritory.get(vessel.territory) ?? [];
      list.push({
        key: vessel.id,
        name: vessel.name,
        abbr: vessel.abbr,
        deoxygenated: vessel.kind === 'vein' || vessel.territory.startsWith('pulmonary'),
      });
      byTerritory.set(vessel.territory, list);
    }

    return [...byTerritory.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 6)
      .map(([territory, vessels]) => ({
        tier: territory,
        label: territory.replace(/-/g, ' '),
        vessels: vessels.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 7),
        total: vessels.length,
      }));
  }, []);

  const presets = Object.keys(CAMERA_PRESETS) as CameraPreset[];

  return (
    <div
      className="twin-hud"
      // Feeds the measured interval into CSS so the HUD's own pulse animation
      // runs at the patient's rate rather than a decorative fixed tempo.
      style={{ '--beat-ms': `${Math.round(readout.rrMs)}ms` } as React.CSSProperties}
    >
      <header className="twin-hud__top">
        <div className="twin-hud__identity">
          <p className="twin-hud__eyebrow">Digital twin</p>
          <h1>Cardiovascular simulation</h1>
        </div>
        <div className={`twin-status ${live ? 'is-live' : ''}`}>
          <span className="twin-status__dot" />
          <span>{live ? 'Locked to live R-peaks' : 'Simulated rhythm'}</span>
        </div>
      </header>

      <aside className="twin-hud__left" aria-label="Live haemodynamics">
        <section className="twin-panel twin-panel--hero">
          <div className="twin-panel__head">
            <span className="twin-panel__title">Heart rate</span>
            <span className="twin-panel__meta">{live ? 'measured' : 'modelled'}</span>
          </div>
          <div className="twin-bpm">
            <span className={`twin-bpm__value ${live ? 'is-live' : ''}`}>
              {Math.round(readout.bpm)}
            </span>
            <span className="twin-bpm__unit">bpm</span>
          </div>
          <dl className="twin-metrics">
            <div>
              <dt>R–R interval</dt>
              <dd>{Math.round(readout.rrMs)} <em>ms</em></dd>
            </div>
            <div>
              <dt>Beat-to-beat</dt>
              <dd>
                {readout.variabilityMs !== null ? Math.round(readout.variabilityMs) : '—'} <em>ms</em>
              </dd>
            </div>
            <div>
              <dt>Beats observed</dt>
              <dd>{readout.beats.toLocaleString()}</dd>
            </div>
          </dl>
        </section>

        <section className="twin-panel">
          <div className="twin-panel__head">
            <span className="twin-panel__title">ECG · Lead II</span>
            <span className="twin-panel__meta">derived from shared clock</span>
          </div>
          <EcgStrip clockRef={clockRef} live={live} />
          <p className="twin-panel__note">
            {readout.sinceBeatMs < 120
              ? 'R-peak — ventricular systole'
              : 'Diastolic filling'}
          </p>
        </section>

        <section className="twin-panel">
          <div className="twin-panel__head">
            <span className="twin-panel__title">Pulse transit</span>
          </div>
          <TransitTracker clockRef={clockRef} />
        </section>

        <section className="twin-panel">
          <div className="twin-panel__head">
            <span className="twin-panel__title">Source</span>
          </div>
          <dl className="twin-metrics twin-metrics--compact">
            <div>
              <dt>Patient</dt>
              <dd>{readout.patientId ?? '—'}</dd>
            </div>
            <div>
              <dt>SpO₂</dt>
              <dd>{readout.spo2 !== null ? `${readout.spo2.toFixed(1)} %` : '—'}</dd>
            </div>
            <div>
              <dt>Perfusion</dt>
              <dd>{readout.perfusion !== null ? readout.perfusion.toFixed(2) : '—'}</dd>
            </div>
            <div>
              <dt>Signal quality</dt>
              <dd>
                {readout.signalQuality !== null
                  ? `${Math.round(readout.signalQuality * 100)} %`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>Last packet</dt>
              <dd>{readout.lastSeenMs ? formatAgo(readout.lastSeenMs) : '—'}</dd>
            </div>
            <div>
              <dt>Beats legible</dt>
              <dd>{legible ? 'yes' : 'low variability'}</dd>
            </div>
          </dl>

          {devices.length > 0 && (
            <label className="twin-select">
              <span>Device</span>
              <select
                value={deviceId ?? ''}
                onChange={(event) => selectDevice(event.target.value || null)}
              >
                {devices.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.deviceId}
                    {device.online && !isStale(readout.lastSeenMs ?? undefined) ? ' · online' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}

          <button
            type="button"
            className="twin-toggle twin-toggle--wide"
            aria-pressed={simulationForced}
            onClick={() => setSimulationForced(!simulationForced)}
          >
            <span className="twin-toggle__dot" />
            {simulationForced ? 'Simulation forced on' : 'Follow live device'}
          </button>
        </section>
      </aside>

      <aside className="twin-hud__right" aria-label="Anatomy and layers">
        <section className="twin-panel">
          <div className="twin-panel__head">
            <span className="twin-panel__title">Structures</span>
          </div>
          <div className="twin-layers">
            {(
              Object.keys(BODY_LAYER_LABELS) as BodyLayer[]
            ).map((key) => (
              <button
                key={key}
                type="button"
                className="twin-toggle"
                aria-pressed={layers[key]}
                onClick={() => onToggleLayer(key)}
              >
                <span className="twin-toggle__dot" />
                {BODY_LAYER_LABELS[key]}
              </button>
            ))}
            <button
              type="button"
              className="twin-toggle"
              aria-pressed={pulseEnabled}
              onClick={onTogglePulse}
            >
              <span className="twin-toggle__dot" />
              Cardiac motion
            </button>
          </div>

          <p className="twin-panel__note twin-panel__note--spaced">Camera</p>
          <div className="twin-presets">
            {presets.map((option) => (
              <button
                key={option}
                type="button"
                className="twin-preset"
                aria-pressed={preset === option}
                onClick={() => onSelectPreset(option)}
              >
                {PRESET_LABELS[option]}
              </button>
            ))}
          </div>
        </section>

        <section className="twin-panel twin-panel--legend">
          <div className="twin-panel__head">
            <span className="twin-panel__title">Vascular territories</span>
          </div>
          {legend.map((group) => (
            <div key={group.tier} className="twin-legend__group">
              <h2>{group.label}</h2>
              <ul>
                {group.vessels.map((vessel) => (
                  <li key={vessel.key}>
                    <span
                      className={`twin-legend__swatch is-${vessel.deoxygenated ? 'deoxygenated' : 'oxygenated'}`}
                    />
                    <span className="twin-legend__name">{vessel.name}</span>
                    <span className="twin-legend__abbr">{vessel.abbr}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      </aside>

      <footer className="twin-hud__bottom">
        <div className="twin-controls">
          <button type="button" aria-pressed={labelsVisible} onClick={onToggleLabels}>
            {labelsVisible ? 'Labels: on' : 'Labels: off'}
          </button>
          <button type="button" onClick={onResetView}>
            Reset view
          </button>
          <p className="twin-controls__hint">Drag to orbit · scroll to zoom · drag with right button to pan</p>
        </div>
      </footer>
    </div>
  );
}
