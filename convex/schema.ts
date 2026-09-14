import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // ----- raw signals -----
  ecgData: defineTable({
    sessionId: v.string(),
    timestamp: v.number(),
    samples: v.array(v.number()),
  })
    .index("by_session", ["sessionId"])
    .index("by_timestamp", ["timestamp"]),

  heartRate: defineTable({
    sessionId: v.string(),
    timestamp: v.number(),
    bpm: v.number(),
    spo2: v.optional(v.number()),
    deviceId: v.string(),
  })
    .index("by_session", ["sessionId"])
    .index("by_device_time", ["deviceId", "timestamp"])
    .index("by_timestamp", ["timestamp"]),

  // ----- per-beat events (low cardinality: ~1-1.5/s per device) -----
  heartbeats: defineTable({
    deviceId: v.string(),
    patientId: v.string(),
    sessionId: v.optional(v.string()),
    timestamp: v.number(),
    seq: v.number(),
    rrMs: v.number(),
    heartRate: v.number(),
    sqi: v.number(),
    rrValid: v.boolean(),
  })
    .index("by_device_time", ["deviceId", "timestamp"])
    .index("by_session", ["sessionId"])
    .index("by_timestamp", ["timestamp"]),

  // ----- one hot document per device: what the dashboard subscribes to -----
  liveDeviceState: defineTable({
    deviceId: v.string(),
    patientId: v.string(),
    sessionId: v.optional(v.string()),
    online: v.boolean(),
    lastSeenMs: v.number(),
    heartRate: v.optional(v.number()),
    rrMs: v.optional(v.number()),
    spo2: v.optional(v.number()),
    pulseRate: v.optional(v.number()),
    perfusion: v.optional(v.number()),
    ecgSqi: v.optional(v.number()),
    ppgSqi: v.optional(v.number()),
    beatSeq: v.optional(v.number()),
    lastBeatMs: v.optional(v.number()),
  }).index("by_device", ["deviceId"]),

  // ----- personalized baselines (analysis worker output) -----
  baselines: defineTable({
    deviceId: v.string(),
    heartRateMean: v.number(),
    heartRateStd: v.number(),
    spo2Mean: v.number(),
    spo2Std: v.number(),
    sampleCount: v.number(),
    windowMs: v.number(),
    updatedAt: v.number(),
  }).index("by_device", ["deviceId"]),

  // ----- alerts (analysis worker output) -----
  alerts: defineTable({
    deviceId: v.string(),
    patientId: v.string(),
    kind: v.string(),
    severity: v.string(),
    message: v.string(),
    value: v.number(),
    baseline: v.number(),
    zScore: v.number(),
    timestamp: v.number(),
    resolved: v.boolean(),
  })
    .index("by_device_time", ["deviceId", "timestamp"])
    .index("by_device_open", ["deviceId", "resolved", "timestamp"])
    .index("by_timestamp", ["timestamp"]),
});
