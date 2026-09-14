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
const MAX_SESSIONS = 5000;

// The edge sends sessionId only on status/ecg, so remember it per device.
const sessionByDevice = new Map();

function setSession(deviceId, sessionId) {
  if (sessionByDevice.size >= MAX_SESSIONS) {
    const firstKey = sessionByDevice.keys().next().value;
    if (firstKey) sessionByDevice.delete(firstKey);
  }
  sessionByDevice.set(deviceId, sessionId);
}

const numOrUndefined = (value) =>
  typeof value === "number" && isFinite(value) ? value : undefined;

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
    setSession(deviceId, msg.sessionId);
  }
  const sessionId = msg.sessionId ?? sessionByDevice.get(deviceId) ?? "";

  switch (kind) {
    case "heartbeat":
      if (typeof msg.heartRate !== "number" || typeof msg.rrMs !== "number") return;
      await ingest("/ingest/heartbeat", {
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
      await ingest("/ingest/vitals", {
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
      await ingest("/ingest/ecg", {
        sessionId: sessionId || deviceId,
        timestamp: Date.now(),
        samples: msg.samples,
      });
      break;

    case "status":
      await ingest("/ingest/status", {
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
