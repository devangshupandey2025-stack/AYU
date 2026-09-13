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

const stopBridge = startMqttBridge();
const stopWorker = startAnalysisWorker({
  intervalMs: Number(process.env.ANALYSIS_INTERVAL_MS ?? 5000),
});

console.log("[cardiosentinel] backend running");

function shutdown() {
  console.log("\n[cardiosentinel] shutting down");
  stopBridge();
  stopWorker();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
