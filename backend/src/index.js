// CardioSentinel backend entry point.
//
// Two independent jobs:
//   1. mqttBridge      — HiveMQ -> Convex (ingest)
//   2. analysisWorker  — Convex -> baselines/alerts -> Convex
//
// They are separate modules on purpose: each can be moved to its own process or
// container later without code changes.

import { startMqttBridge } from "./mqttBridge.js";
import { startAnalysisWorker } from "./analysisWorker.js";
import "./convex.js";

function startLocalModelAnalysis() {
  const workerUrl = process.env.WORKER_INGEST_URL?.replace(/\/+$/, "");
  const adminToken = process.env.WORKER_ADMIN_TOKEN;
  if (!workerUrl || !adminToken) {
    throw new Error("Local demo analysis requires WORKER_INGEST_URL and WORKER_ADMIN_TOKEN.");
  }

  const configuredInterval = Number(process.env.WORKER_ANALYSIS_INTERVAL_MS ?? 20000);
  const intervalMs =
    Number.isFinite(configuredInterval) && configuredInterval >= 5000 ? configuredInterval : 20000;
  let running = false;

  const run = async () => {
    if (running) return;
    running = true;
    try {
      const response = await fetch(`${workerUrl}/api/admin/analysis-pass`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": "application/json",
        },
        body: "{}",
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        console.error(`[analyze] local demo pass failed: HTTP ${response.status} ${detail.slice(0, 200)}`);
      }
    } catch (error) {
      console.error("[analyze] local demo pass failed:", error.message);
    } finally {
      running = false;
    }
  };

  void run();
  const timer = setInterval(run, intervalMs);
  console.log(`[analyze] local demo model enabled (every ${intervalMs} ms; alerts disabled)`);
  return () => clearInterval(timer);
}

const stopBridge = startMqttBridge();
const stopWorker =
  process.env.ECG_SCORE_DEMO_MODE === "true"
    ? startLocalModelAnalysis()
    : process.env.WORKER_INGEST_URL
      ? () => {}
      : startAnalysisWorker({
          intervalMs: Number(process.env.ANALYSIS_INTERVAL_MS ?? 5000),
        });

console.log("[cardiosentinel] backend running");
if (process.env.WORKER_INGEST_URL && process.env.ECG_SCORE_DEMO_MODE !== "true") {
  console.log("[analyze] legacy Convex analysis disabled while forwarding to the local Worker");
}

function shutdown() {
  console.log("\n[cardiosentinel] shutting down");
  stopBridge();
  stopWorker();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
