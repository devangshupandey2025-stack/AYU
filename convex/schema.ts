import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // ----- raw signals -----
  ecgData: defineTable({
    sessionId: v.string(),
    timestamp: v.number(),
    samples: v.array(v.number()),
  }).index("by_session", ["sessionId"]),

  heartRate: defineTable({
    sessionId: v.string(),
    timestamp: v.number(),
    bpm: v.number(),
    spo2: v.optional(v.number()),
    deviceId: v.optional(v.string()),
  })
    .index("by_session", ["sessionId"])
    .index("by_device_time", ["deviceId", "timestamp"]),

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
    .index("by_session", ["sessionId"]),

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
  })
    .index("by_device", ["deviceId"])
    .index("by_patient", ["patientId"]),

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
    .index("by_device_open", ["deviceId", "resolved"]),

  // ----- issued reports (frozen snapshots) -----
  //
  // A report is a *snapshot*, not a view. Everything it reports is copied in at
  // issue time, so retention pruning the readings it was drawn from cannot
  // silently change what an already-issued report says.
  //
  // `content` is spelled out rather than `v.any()` so a malformed report is
  // rejected at write time instead of surfacing as an undefined field in the
  // rendered document. Every statistic is nullable: a period with no readings
  // produces `null`, never a zero, because a mean of zero would render as a
  // flatline rather than as "no data".
  reports: defineTable({
    reportId: v.string(),
    patientId: v.string(),
    kind: v.string(),
    title: v.string(),
    periodStart: v.number(),
    periodEnd: v.number(),
    generatedAt: v.number(),
    content: v.object({
      coverage: v.object({
        devices: v.array(v.string()),
        readings: v.number(),
        beats: v.number(),
        firstReadingMs: v.union(v.number(), v.null()),
        lastReadingMs: v.union(v.number(), v.null()),
        truncated: v.boolean(),
      }),
      heartRate: v.union(
        v.object({
          mean: v.number(),
          min: v.number(),
          max: v.number(),
          std: v.number(),
          count: v.number(),
        }),
        v.null(),
      ),
      spo2: v.union(
        v.object({ mean: v.number(), min: v.number(), max: v.number(), count: v.number() }),
        v.null(),
      ),
      rhythm: v.union(
        v.object({
          meanRrMs: v.number(),
          minRrMs: v.number(),
          maxRrMs: v.number(),
          validFraction: v.number(),
          count: v.number(),
        }),
        v.null(),
      ),
      baseline: v.union(
        v.object({
          heartRateMean: v.number(),
          heartRateStd: v.number(),
          spo2Mean: v.number(),
          spo2Std: v.number(),
          sampleCount: v.number(),
          updatedAt: v.number(),
        }),
        v.null(),
      ),
      alerts: v.array(
        v.object({
          kind: v.string(),
          severity: v.string(),
          message: v.string(),
          value: v.number(),
          baseline: v.number(),
          timestamp: v.number(),
          resolved: v.boolean(),
        }),
      ),
      activeAlerts: v.number(),
      /** Plain-language caveats about data coverage. Rendered verbatim. */
      notes: v.array(v.string()),
    }),
    imageId: v.optional(v.id("_storage")),
  })
    .index("by_patient", ["patientId", "generatedAt"])
    .index("by_report_id", ["reportId"]),
});
