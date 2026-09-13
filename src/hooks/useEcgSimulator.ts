import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { SAMPLE_RATE, clampBpm, createEcgGenerator } from "../lib/ecg";

export type SimStatus = "idle" | "starting" | "recording";

const BATCH_INTERVAL_MS = 1000;

export interface EcgSimulator {
  status: SimStatus;
  sessionId: string | null;
  samplesSent: number;
  startedAt: number | null;
  error: string | null;
  start: () => Promise<void>;
  stop: () => void;
}

const DEPLOY_HINT =
  "Couldn't reach the Convex functions. Run `npx convex dev` to deploy convex/ecg.ts to your deployment.";

/**
 * Drives the ECG simulation: mints a session id in Convex, generates samples
 * locally at SAMPLE_RATE, buffers them, and flushes one batch (~1s of signal)
 * plus one heart-rate reading to Convex every second.
 */
export function useEcgSimulator(): EcgSimulator {
  const startSession = useMutation(api.ecg.startSession);
  const insertEcgBatch = useMutation(api.ecg.insertEcgBatch);
  const insertHeartRate = useMutation(api.ecg.insertHeartRate);

  const [status, setStatus] = useState<SimStatus>("idle");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [samplesSent, setSamplesSent] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const generatorRef = useRef(createEcgGenerator());
  const bpmRef = useRef(72);
  const timerRef = useRef<number | null>(null);
  const lastTickRef = useRef(0);
  const runningRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const fail = useCallback(
    (message: string, cause: unknown) => {
      console.error(message, cause);
      runningRef.current = false;
      clearTimer();
      setStatus("idle");
      setError(message);
    },
    [clearTimer],
  );

  const stop = useCallback(() => {
    runningRef.current = false;
    clearTimer();
    setStatus("idle");
    setError(null);
  }, [clearTimer]);

  const start = useCallback(async () => {
    if (runningRef.current) return;
    setError(null);
    setStatus("starting");

    let id: string;
    try {
      id = await startSession();
    } catch (cause) {
      fail(DEPLOY_HINT, cause);
      return;
    }

    setSessionId(id);
    setSamplesSent(0);
    setStartedAt(Date.now());

    generatorRef.current.reset();
    bpmRef.current = clampBpm(68 + Math.random() * 14);
    lastTickRef.current = performance.now();
    runningRef.current = true;
    setStatus("recording");

    timerRef.current = window.setInterval(() => {
      if (!runningRef.current) return;

      const now = performance.now();
      const elapsedSeconds = Math.max(0.05, (now - lastTickRef.current) / 1000);
      lastTickRef.current = now;
      const sampleCount = Math.max(1, Math.round(SAMPLE_RATE * elapsedSeconds));

      // Smooth random walk of the simulated heart rate within 60-90 BPM.
      const target = 60 + Math.random() * 30;
      bpmRef.current = clampBpm(
        bpmRef.current + (target - bpmRef.current) * 0.25 + (Math.random() - 0.5) * 2.5,
      );
      const currentBpm = Math.round(bpmRef.current * 10) / 10;

      const samples = generatorRef.current.next(sampleCount, currentBpm);
      const timestamp = Date.now();

      insertEcgBatch({ sessionId: id, timestamp, samples })
        .then(() => setSamplesSent((n) => n + samples.length))
        .catch((cause) => fail(DEPLOY_HINT, cause));

      insertHeartRate({ sessionId: id, timestamp, bpm: currentBpm }).catch((cause) =>
        fail(DEPLOY_HINT, cause),
      );
    }, BATCH_INTERVAL_MS);
  }, [startSession, insertEcgBatch, insertHeartRate, fail]);

  useEffect(() => clearTimer, [clearTimer]);

  return { status, sessionId, samplesSent, startedAt, error, start, stop };
}
