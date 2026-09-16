import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { isStale } from '../lib/format';
import {
  bpmToRrMs,
  clamp,
  interBeatVariability,
  rrMsToBpm,
  wrapPhase,
  type CardiacClockState,
} from '../components/twin/cardiac';

/** How often the numeric readout is allowed to re-render the HUD. */
const READOUT_INTERVAL_MS = 200;
const RR_HISTORY_LENGTH = 24;

/**
 * Physiological bounds for a cardiac interval, in milliseconds: 240 bpm down to
 * 30 bpm. Anything outside these is a sensor fault, not a rhythm.
 */
const MIN_RR_MS = 250;
const MAX_RR_MS = 2000;
const BPM_FROM_MIN_RR = 60_000 / MAX_RR_MS;
const BPM_FROM_MAX_RR = 60_000 / MIN_RR_MS;

export type RhythmSource = 'live' | 'simulated';

export interface DeviceOption {
  deviceId: string;
  patientId: string;
  online: boolean;
  heartRate: number | null;
}

export interface CardiacReadout {
  bpm: number;
  rrMs: number;
  /** Successive-difference RMS of recent RR intervals — short-term variability. */
  variabilityMs: number | null;
  source: RhythmSource;
  beats: number;
  spo2: number | null;
  perfusion: number | null;
  signalQuality: number | null;
  deviceId: string | null;
  patientId: string | null;
  lastSeenMs: number | null;
  /** Milliseconds since the last R-peak, sampled at readout cadence. */
  sinceBeatMs: number;
}

interface CardiacRhythmValue {
  clockRef: React.RefObject<CardiacClockState>;
  readout: CardiacReadout;
  devices: DeviceOption[];
  deviceId: string | null;
  selectDevice: (deviceId: string | null) => void;
  simulationForced: boolean;
  setSimulationForced: (forced: boolean) => void;
}

const CardiacRhythmContext = createContext<CardiacRhythmValue | null>(null);

const INITIAL_READOUT: CardiacReadout = {
  bpm: 68,
  rrMs: bpmToRrMs(68),
  variabilityMs: null,
  source: 'simulated',
  beats: 0,
  spo2: null,
  perfusion: null,
  signalQuality: null,
  deviceId: null,
  patientId: null,
  lastSeenMs: null,
  sinceBeatMs: 0,
};

interface LiveSnapshot {
  active: boolean;
  bpm: number;
  rrMs: number;
  lastBeatMs: number;
}

/**
 * The single clock the whole twin runs on.
 *
 * When a live device is publishing, the phase is derived straight from its
 * reported R-peak timestamps (`lastBeatMs` + `rrMs`), so the myocardium, the
 * arterial pulse wave and the ECG strip are all locked to the patient's actual
 * rhythm rather than to a local timer that gradually drifts off it.
 *
 * With no device connected we fall back to a physiological simulator — a slow
 * set-point drift with respiratory sinus arrhythmia — so the twin still behaves
 * like a heart instead of freezing.
 */
export function CardiacRhythmProvider({ children }: { children: React.ReactNode }) {
  const deviceList = useQuery(api.monitor.listDevices);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [simulationForced, setSimulationForced] = useState(false);

  const devices = useMemo<DeviceOption[]>(
    () =>
      (deviceList ?? []).map((device) => ({
        deviceId: device.deviceId,
        patientId: device.patientId,
        online: device.online,
        heartRate: device.heartRate ?? null,
      })),
    [deviceList],
  );

  const deviceId = selectedId ?? devices[0]?.deviceId ?? null;
  const liveArgs = useMemo(() => (deviceId ? { deviceId } : ('skip' as const)), [deviceId]);
  const liveState = useQuery(api.monitor.getLiveState, liveArgs);

  /**
   * A device is live when it is online, fresh, and reporting *something* we can
   * time a beat from.
   *
   * Requiring `lastBeatMs` here was too strict: a device publishing vitals but
   * not the heartbeat topic has a real heart rate and no R-peak timestamp, so it
   * was treated as absent and the twin fell through to the simulator. Showing a
   * made-up rhythm while a real device is connected is worse than showing a real
   * rate with a locally-derived phase.
   */
  const liveAvailable =
    !simulationForced &&
    Boolean(liveState?.online) &&
    !isStale(liveState?.lastSeenMs) &&
    (liveState?.lastBeatMs !== undefined || liveState?.heartRate !== undefined);

  const clockRef = useRef<CardiacClockState>({
    phase: 0,
    msIntoBeat: 0,
    rrMs: bpmToRrMs(68),
    bpm: 68,
    beatIndex: 0,
    measured: false,
  });

  // Mirrored into refs so the animation loop never depends on render-time values.
  const liveRef = useRef<LiveSnapshot>({ active: false, bpm: 0, rrMs: 0, lastBeatMs: 0 });
  const metaRef = useRef({
    spo2: null as number | null,
    perfusion: null as number | null,
    signalQuality: null as number | null,
    deviceId: null as string | null,
    patientId: null as string | null,
    lastSeenMs: null as number | null,
  });

  useEffect(() => {
    if (!liveAvailable || !liveState) {
      liveRef.current = { active: false, bpm: 0, rrMs: 0, lastBeatMs: 0 };
      metaRef.current = {
        spo2: null,
        perfusion: null,
        signalQuality: null,
        deviceId: deviceId,
        patientId: null,
        lastSeenMs: null,
      };
      return;
    }

    const bpm = liveState.heartRate ?? 0;

    /**
     * A rate has to be physiologically possible before it drives anything.
     *
     * The live device reports `rrMs: 203.999`, about 294 bpm, and the deployment
     * itself marks it `signalState: "poor"`. Rendering that is worse than
     * rendering nothing: it turns a measurement error into a rhythm, and a
     * clinician has no way to tell the difference. Out-of-range values are
     * discarded rather than clamped, so a broken beat detector cannot quietly
     * become a plausible-looking number.
     */
    const reportedRr = liveState.rrMs;
    const reportedRrUsable =
      typeof reportedRr === 'number' && reportedRr >= MIN_RR_MS && reportedRr <= MAX_RR_MS;
    const bpmUsable = bpm >= BPM_FROM_MAX_RR && bpm <= BPM_FROM_MIN_RR;

    const rrMs = reportedRrUsable ? reportedRr : bpmUsable ? bpmToRrMs(bpm) : 0;

    liveRef.current = {
      // Nothing plausible means no beat. A heart that keeps time from a broken
      // sensor is a lie the animation tells convincingly.
      active: rrMs > 0,
      bpm: bpmUsable ? bpm : rrMs > 0 ? rrMsToBpm(rrMs) : 0,
      rrMs,
      lastBeatMs: liveState.lastBeatMs ?? 0,
    };
    metaRef.current = {
      spo2: liveState.spo2 ?? null,
      perfusion: liveState.perfusion ?? null,
      signalQuality: liveState.ecgSqi ?? null,
      deviceId: liveState.deviceId,
      patientId: liveState.patientId,
      lastSeenMs: liveState.lastSeenMs,
    };
  }, [liveAvailable, liveState, deviceId]);

  const simulationRef = useRef({
    targetBpm: 68,
    bpm: 68,
    respirationPhase: 0,
    nextDriftAt: 0,
  });
  const rrHistoryRef = useRef<number[]>([]);
  const [readout, setReadout] = useState<CardiacReadout>(INITIAL_READOUT);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    // `lastBeatMs` is a server epoch timestamp, so the browser's monotonic clock
    // is continuously re-aligned to the wall clock rather than assumed equal.
    let epochSkew = Date.now() - performance.now();
    let lastReadout = 0;

    const step = (now: number) => {
      frame = requestAnimationFrame(step);

      const dtMs = clamp(now - last, 0, 100);
      last = now;

      const clock = clockRef.current;
      const live = liveRef.current;
      const previousMsIntoBeat = clock.msIntoBeat;

      if (live.active) {
        epochSkew += (Date.now() - performance.now() - epochSkew) * 0.05;
        const elapsed = now + epochSkew - live.lastBeatMs;
        const rrMs = live.rrMs;

        let msIntoBeat = elapsed % rrMs;
        if (!Number.isFinite(msIntoBeat) || msIntoBeat < 0) msIntoBeat += rrMs;

        clock.rrMs = rrMs;
        clock.bpm = live.bpm > 0 ? live.bpm : rrMsToBpm(rrMs);
        clock.msIntoBeat = msIntoBeat;
        clock.measured = true;

        if (msIntoBeat < previousMsIntoBeat - 1) {
          clock.beatIndex += 1;
          rrHistoryRef.current.push(rrMs);
          if (rrHistoryRef.current.length > RR_HISTORY_LENGTH) rrHistoryRef.current.shift();
        }
      } else {
        const simulation = simulationRef.current;
        simulation.respirationPhase = (simulation.respirationPhase + (dtMs / 1000) * 0.24) % 1;

        if (now > simulation.nextDriftAt) {
          simulation.targetBpm = clamp(simulation.targetBpm + (Math.random() - 0.5) * 7, 56, 96);
          simulation.nextDriftAt = now + 4000 + Math.random() * 7000;
        }
        simulation.bpm += (simulation.targetBpm - simulation.bpm) * Math.min(1, dtMs / 5000);

        // Respiratory sinus arrhythmia: the rate rises on inspiration.
        const sinusArrhythmia = 1 + 0.05 * Math.sin(2 * Math.PI * simulation.respirationPhase);
        const rrMs = clamp(bpmToRrMs(simulation.bpm) * sinusArrhythmia, 330, 1600);

        clock.rrMs = rrMs;
        clock.bpm = rrMsToBpm(rrMs);
        clock.msIntoBeat += dtMs;
        clock.measured = false;

        if (clock.msIntoBeat >= rrMs) {
          clock.msIntoBeat -= rrMs;
          clock.beatIndex += 1;
          rrHistoryRef.current.push(rrMs);
          if (rrHistoryRef.current.length > RR_HISTORY_LENGTH) rrHistoryRef.current.shift();
        }
      }

      clock.phase = wrapPhase(clock.msIntoBeat / clock.rrMs);

      if (now - lastReadout >= READOUT_INTERVAL_MS) {
        lastReadout = now;
        const meta = metaRef.current;

        /**
         * Placeholder numbers are for the no-device case only.
         *
         * With a device selected, anything the database does not report shows as
         * blank rather than as a plausible value. Inventing a SpO2 of 97.6 beside
         * a real patient's id is the worst kind of demo data: it is
         * indistinguishable from a measurement.
         */
        const noDevice = meta.deviceId === null;

        /**
         * Two separate questions, and conflating them mislabels the rhythm.
         *
         * `noDevice` decides whether placeholders may appear. `simulated` says
         * where the rhythm on screen came from: `clock.measured` is set only when
         * a device's own rate drove the clock. Tying `simulated` to `noDevice`
         * meant that a device reporting an unusable rate - as this one does, at
         * 204 ms - fell back to the simulator while still being labelled live.
         */
        const simulated = !clock.measured;

        setReadout({
          bpm: clock.bpm,
          rrMs: clock.rrMs,
          variabilityMs: interBeatVariability(rrHistoryRef.current),
          source: simulated ? 'simulated' : 'live',
          beats: clock.beatIndex,
          spo2: noDevice ? 97.6 + 0.9 * Math.sin(clock.beatIndex * 0.7) : meta.spo2,
          perfusion: noDevice ? 1.18 + 0.16 * Math.sin(clock.beatIndex * 0.41) : meta.perfusion,
          signalQuality: noDevice
            ? 0.91 + 0.05 * Math.sin(clock.beatIndex * 1.3)
            : meta.signalQuality,
          deviceId: meta.deviceId,
          patientId: meta.patientId,
          lastSeenMs: meta.lastSeenMs,
          sinceBeatMs: clock.msIntoBeat,
        });
      }
    };

    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, []);

  const selectDevice = useCallback((next: string | null) => {
    setSelectedId(next);
  }, []);

  const value = useMemo<CardiacRhythmValue>(
    () => ({
      clockRef,
      readout,
      devices,
      deviceId,
      selectDevice,
      simulationForced,
      setSimulationForced,
    }),
    [readout, devices, deviceId, selectDevice, simulationForced],
  );

  return (
    <CardiacRhythmContext.Provider value={value}>{children}</CardiacRhythmContext.Provider>
  );
}

export function useCardiacRhythm(): CardiacRhythmValue {
  const value = useContext(CardiacRhythmContext);
  if (!value) throw new Error('useCardiacRhythm must be used within a CardiacRhythmProvider.');
  return value;
}
