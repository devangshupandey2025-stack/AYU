// Convex -> Convex analysis.
//
// Reads recent vitals from Convex, maintains a rolling personal baseline per
// device, and raises/resolves rule-based alerts when a live value deviates from
// that patient's own baseline. Deliberately not ML yet: the pipeline has to be
// boring and reliable before anything smarter sits on top of it.

import { ingest, runQuery } from "./convex.js";

const INTERVAL_MS = Number(process.env.ANALYSIS_INTERVAL_MS ?? 5000);
const WINDOW_MS = Number(process.env.ANALYSIS_WINDOW_MS ?? 120000);
const Z_THRESHOLD = Number(process.env.ALERT_Z_THRESHOLD ?? 2.5);
const OFFLINE_AFTER_MS = Number(process.env.OFFLINE_AFTER_MS ?? 10000);
const MIN_SAMPLES = 10;

const HR_KIND = "heart_rate_deviation";
const SPO2_KIND = "spo2_deviation";
const OFFLINE_KIND = "device_offline";

function stats(values) {
  const xs = values.filter((v) => typeof v === "number" && isFinite(v));
  if (xs.length === 0) return { mean: 0, std: 0, n: 0 };
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const variance = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length;
  return { mean, std: Math.sqrt(variance), n: xs.length };
}

export function startAnalysisWorker({ intervalMs = INTERVAL_MS } = {}) {
  let timerId = null;
  let active = true;

  async function loop() {
    if (!active) return;
    try {
      await runOnce();
    } catch (err) {
      console.error("[analyze] pass failed:", err.message);
    } finally {
      if (active) {
        timerId = setTimeout(loop, intervalMs);
      }
    }
  }

  loop();
  console.log(`[analyze] worker started (every ${intervalMs} ms, window ${WINDOW_MS} ms)`);
  return () => {
    active = false;
    if (timerId) clearTimeout(timerId);
  };
}

async function runOnce() {
  const devices = await runQuery("monitor:listDevices", {});
  if (!Array.isArray(devices) || devices.length === 0) return;

  await Promise.allSettled(
    devices.map(async (device) => {
      try {
        await analyzeDevice(device);
      } catch (err) {
        console.error(`[analyze] ${device.deviceId}:`, err.message);
      }
    }),
  );
}

async function analyzeDevice(device) {
  const now = Date.now();
  const staleFor = now - (device.lastSeenMs ?? 0);

  if (staleFor > OFFLINE_AFTER_MS) {
    await ingest("/analyze", {
      op: "alert",
      deviceId: device.deviceId,
      patientId: device.patientId,
      kind: OFFLINE_KIND,
      severity: "medium",
      message: `No data for ${Math.round(staleFor / 1000)} s`,
      value: Math.round(staleFor / 1000),
      baseline: 0,
      zScore: 0,
    });
    return;
  }
  await ingest("/analyze", { op: "resolve", deviceId: device.deviceId, kind: OFFLINE_KIND });

  const vitals = await runQuery("monitor:getRecentVitals", {
    deviceId: device.deviceId,
    limit: 240,
  });
  const window = vitals.filter((v) => now - v.timestamp <= WINDOW_MS);
  if (window.length < MIN_SAMPLES) return;

  const hr = stats(window.map((v) => v.bpm));
  const spo2 = stats(window.map((v) => v.spo2));

  await ingest("/analyze", {
    op: "baseline",
    deviceId: device.deviceId,
    heartRateMean: hr.mean,
    heartRateStd: hr.std,
    spo2Mean: spo2.n > 0 ? spo2.mean : 0,
    spo2Std: spo2.n > 0 ? spo2.std : 0,
    sampleCount: window.length,
    windowMs: WINDOW_MS,
  });

  await checkMetric(device, {
    kind: HR_KIND,
    label: "Heart rate",
    value: device.heartRate,
    mean: hr.mean,
    std: hr.std,
  });

  await checkMetric(device, {
    kind: SPO2_KIND,
    label: "SpO2",
    value: device.spo2,
    mean: spo2.mean,
    std: spo2.std,
  });
}

async function checkMetric(device, { kind, label, value, mean, std }) {
  if (typeof value !== "number" || !isFinite(value) || std <= 0) return;

  const z = (value - mean) / std;
  const absZ = Math.abs(z);
  const RESOLVE_THRESHOLD = Z_THRESHOLD * 0.8; // Hysteresis band to prevent alert flapping

  if (absZ >= Z_THRESHOLD) {
    await ingest("/analyze", {
      op: "alert",
      deviceId: device.deviceId,
      patientId: device.patientId,
      kind,
      severity: absZ >= 3.5 ? "high" : "medium",
      message: `${label} ${value.toFixed(1)} vs personal baseline ${mean.toFixed(1)} (z=${z.toFixed(1)})`,
      value,
      baseline: mean,
      zScore: z,
    });
  } else if (absZ < RESOLVE_THRESHOLD) {
    await ingest("/analyze", { op: "resolve", deviceId: device.deviceId, kind });
  }
}
