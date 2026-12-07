// HiveMQ -> Convex.
//
// Subscribes to cardiosentinel/<patientId>/<kind> and normalises each MQTT
// payload into the matching Convex ingest endpoint. The broker is transport
// only; all persistence decisions (validation, timestamps, table choice) live
// here.

import mqtt from "mqtt";
import { ingest } from "./convex.js";

const PREFIX = process.env.MQTT_TOPIC_PREFIX || "cardiosentinel";
const KINDS = ["heartbeat", "vitals", "ecg", "status"];

// The edge sends sessionId only on status/ecg, so remember it per device.
const sessionByDevice = new Map();
const lastWorkerSkipAt = new Map();

const numOrUndefined = (value) =>
  typeof value === "number" && isFinite(value) ? value : undefined;

async function ingestWorker(path, payload) {
  const base = process.env.WORKER_INGEST_URL?.replace(/\/+$/, "");
  const secret = process.env.WORKER_DEVICE_SECRET;
  if (!base || !secret) return;

  let workerPayload = payload;
  if (path === "/ingest/vitals") {
    const bpm = payload.bpm ?? payload.heartRate;
    if (typeof bpm !== "number" || bpm < 20 || bpm > 260) {
      warnWorkerSkip(path, "skipped out-of-range heart-rate sample");
      return;
    }
  }
  if (path === "/ingest/heartbeat") {
    if (typeof payload.rrMs !== "number" || payload.rrMs < 200 || payload.rrMs > 3000) {
      warnWorkerSkip(path, "skipped out-of-range RR interval");
      return;
    }

    const bpm = payload.heartRate ?? payload.bpm;
    if (typeof bpm !== "number" || bpm < 20 || bpm > 260) {
      const { heartRate, bpm: pulseRate, ...validPayload } = payload;
      workerPayload = validPayload;
      warnWorkerSkip(path, "ignored out-of-range reported heart rate; using RR interval");
    }
  }

  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-device-secret": secret,
    },
    body: JSON.stringify(workerPayload),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`${path} -> Worker HTTP ${response.status} ${detail.slice(0, 200)}`);
  }
}

function warnWorkerSkip(path, message) {
  const now = Date.now();
  if (now - (lastWorkerSkipAt.get(path) ?? 0) < 60_000) return;
  lastWorkerSkipAt.set(path, now);
  console.warn(`[bridge] Worker ${path}: ${message}`);
}

async function ingestBoth(path, payload) {
  const destinations = [
    ["Convex", () => ingest(path, payload)],
    ...(process.env.WORKER_INGEST_URL
      ? [["Worker", () => ingestWorker(path, payload)]]
      : []),
  ];

  await Promise.all(
    destinations.map(async ([name, write]) => {
      try {
        await write();
      } catch (err) {
        console.error(`[bridge] ${name} ${path}:`, err.message);
      }
    }),
  );
}

export function startMqttBridge() {
  if (!process.env.MQTT_URL) {
    throw new Error("Missing MQTT_URL. Copy .env.example to .env.");
  }

  const client = mqtt.connect(process.env.MQTT_URL, {
    username: process.env.MQTT_USERNAME,
    password: process.env.MQTT_PASSWORD,
    clientId: `cardiosentinel-bridge-${Math.random().toString(16).slice(2, 8)}`,
    reconnectPeriod: 2000,
    clean: true,
  });

  client.on("connect", () => {
    const topics = KINDS.map((kind) => `${PREFIX}/+/${kind}`);
    client.subscribe(topics, { qos: 1 }, (err) => {
      if (err) console.error("[mqtt] subscribe failed:", err.message);
      else console.log("[mqtt] subscribed:", topics.join(", "));
    });
  });

  client.on("reconnect", () => console.log("[mqtt] reconnecting..."));
  client.on("close", () => console.log("[mqtt] connection closed"));
  client.on("error", (err) => console.error("[mqtt] error:", err.message));
  client.on("message", (topic, payload) => {
    handleMessage(topic, payload).catch((err) =>
      console.error(`[bridge] ${topic}:`, err.message),
    );
  });

  return () => client.end(true);
}

async function handleMessage(topic, payload) {
  const parts = topic.split("/");
  if (parts.length < 3) return;

  const kind = parts[parts.length - 1];
  const patientIdFromTopic = parts[parts.length - 2];

  let msg;
  try {
    msg = JSON.parse(payload.toString());
  } catch {
    console.warn(`[bridge] dropping non-JSON payload on ${topic}`);
    return;
  }
  if (msg === null || typeof msg !== "object") return;

  const deviceId = typeof msg.deviceId === "string" ? msg.deviceId : patientIdFromTopic;
  const patientId = typeof msg.patientId === "string" ? msg.patientId : patientIdFromTopic;

  if (typeof msg.sessionId === "string" && msg.sessionId) {
    sessionByDevice.set(deviceId, msg.sessionId);
  }
  const sessionId = msg.sessionId ?? sessionByDevice.get(deviceId) ?? "";

  switch (kind) {
    case "heartbeat":
      if (typeof msg.heartRate !== "number" || typeof msg.rrMs !== "number") return;
      await ingestBoth("/ingest/heartbeat", {
        deviceId,
        patientId,
        sessionId: sessionId || undefined,
        seq: typeof msg.seq === "number" ? msg.seq : 0,
        rrMs: msg.rrMs,
        heartRate: msg.heartRate,
        sqi: numOrUndefined(msg.sqi) ?? 0,
        rrValid: msg.rrValid === true,
      });
      break;

    case "vitals":
      if (typeof msg.heartRate !== "number") return;
      await ingestBoth("/ingest/vitals", {
        deviceId,
        patientId,
        sessionId,
        bpm: msg.heartRate,
        spo2: numOrUndefined(msg.spo2),
        pulseRate: numOrUndefined(msg.pulseRate),
        perfusion: numOrUndefined(msg.perfusion),
        ecgSqi: numOrUndefined(msg.ecgSqi),
        ppgSqi: numOrUndefined(msg.ppgSqi),
      });
      break;

    case "ecg":
      if (!Array.isArray(msg.samples) || msg.samples.length === 0) return;
      // The edge sends t0 (millis since boot); the server stamps real time.
      await ingestBoth("/ingest/ecg", {
        deviceId,
        patientId,
        sessionId: sessionId || deviceId,
        timestamp: Date.now(),
        sampleRateHz: numOrUndefined(msg.fs),
        seq: typeof msg.seq === "number" ? msg.seq : undefined,
        samples: msg.samples,
      });
      break;

    case "status":
      await ingestBoth("/ingest/status", {
        deviceId,
        patientId,
        online: msg.online === true,
        sessionId: sessionId || undefined,
      });
      break;

    default:
      break;
  }
}
