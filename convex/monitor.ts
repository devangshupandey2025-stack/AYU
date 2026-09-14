import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";

const HEARTBEAT_RETENTION_MS = 60 * 60 * 1000;
const ECG_RETENTION_MS = 30 * 60 * 1000;
const ALERT_RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * Every device has exactly one liveDeviceState document. Ingest paths patch it
 * instead of appending, so the hot document count stays at one per device.
 */
async function patchLiveState(
  ctx: MutationCtx,
  deviceId: string,
  patientId: string,
  patch: Partial<Doc<"liveDeviceState">>,
) {
  const now = Date.now();
  const merged = { ...patch, lastSeenMs: now };
  const existing = await ctx.db
    .query("liveDeviceState")
    .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
    .first();

  if (existing) {
    await ctx.db.patch(existing._id, merged);
    return existing._id;
  }
  return await ctx.db.insert("liveDeviceState", {
    deviceId,
    patientId,
    online: true,
    ...merged,
  });
}

/** One R-peak event from the edge. Appends to history and updates live state. */
export const ingestHeartbeat = internalMutation({
  args: {
    deviceId: v.string(),
    patientId: v.string(),
    sessionId: v.optional(v.string()),
    timestamp: v.optional(v.number()),
    seq: v.number(),
    rrMs: v.number(),
    heartRate: v.number(),
    sqi: v.number(),
    rrValid: v.boolean(),
  },
  handler: async (ctx, args) => {
    const timestamp = args.timestamp ?? Date.now();
    await ctx.db.insert("heartbeats", {
      deviceId: args.deviceId,
      patientId: args.patientId,
      timestamp,
      seq: args.seq,
      rrMs: args.rrMs,
      heartRate: args.heartRate,
      sqi: args.sqi,
      rrValid: args.rrValid,
      ...(args.sessionId !== undefined ? { sessionId: args.sessionId } : {}),
    });

    await patchLiveState(ctx, args.deviceId, args.patientId, {
      online: true,
      heartRate: args.heartRate,
      rrMs: args.rrMs,
      ecgSqi: args.sqi,
      beatSeq: args.seq,
      lastBeatMs: timestamp,
      ...(args.sessionId !== undefined ? { sessionId: args.sessionId } : {}),
    });
    return true;
  },
});

/** Periodic vitals (1 Hz) from the edge: HR + SpO2 + PPG quality. */
export const ingestVitals = internalMutation({
  args: {
    deviceId: v.string(),
    patientId: v.string(),
    sessionId: v.string(),
    timestamp: v.optional(v.number()),
    bpm: v.number(),
    spo2: v.optional(v.number()),
    pulseRate: v.optional(v.number()),
    perfusion: v.optional(v.number()),
    ecgSqi: v.optional(v.number()),
    ppgSqi: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const timestamp = args.timestamp ?? Date.now();
    await ctx.db.insert("heartRate", {
      sessionId: args.sessionId,
      timestamp,
      bpm: args.bpm,
      deviceId: args.deviceId,
      ...(args.spo2 !== undefined ? { spo2: args.spo2 } : {}),
    });

    await patchLiveState(ctx, args.deviceId, args.patientId, {
      online: true,
      sessionId: args.sessionId,
      heartRate: args.bpm,
      ...(args.spo2 !== undefined ? { spo2: args.spo2 } : {}),
      ...(args.pulseRate !== undefined ? { pulseRate: args.pulseRate } : {}),
      ...(args.perfusion !== undefined ? { perfusion: args.perfusion } : {}),
      ...(args.ecgSqi !== undefined ? { ecgSqi: args.ecgSqi } : {}),
      ...(args.ppgSqi !== undefined ? { ppgSqi: args.ppgSqi } : {}),
    });
    return true;
  },
});

/** Online/offline transitions (MQTT LWT + retained status). */
export const ingestStatus = internalMutation({
  args: {
    deviceId: v.string(),
    patientId: v.string(),
    online: v.boolean(),
    sessionId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await patchLiveState(ctx, args.deviceId, args.patientId, {
      online: args.online,
      ...(args.sessionId !== undefined ? { sessionId: args.sessionId } : {}),
    });
    return true;
  },
});

/** Analysis worker: persist the rolling personal baseline. */
export const upsertBaseline = internalMutation({
  args: {
    deviceId: v.string(),
    heartRateMean: v.number(),
    heartRateStd: v.number(),
    spo2Mean: v.number(),
    spo2Std: v.number(),
    sampleCount: v.number(),
    windowMs: v.number(),
  },
  handler: async (ctx, args) => {
    const doc = { ...args, updatedAt: Date.now() };
    const existing = await ctx.db
      .query("baselines")
      .withIndex("by_device", (q) => q.eq("deviceId", args.deviceId))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, doc);
      return existing._id;
    }
    return await ctx.db.insert("baselines", doc);
  },
});

/** Analysis worker: raise an alert, de-duplicated per (device, kind). */
export const raiseAlert = internalMutation({
  args: {
    deviceId: v.string(),
    patientId: v.string(),
    kind: v.string(),
    severity: v.string(),
    message: v.string(),
    value: v.number(),
    baseline: v.number(),
    zScore: v.number(),
  },
  handler: async (ctx, args) => {
    const open = await ctx.db
      .query("alerts")
      .withIndex("by_device_open", (q) => q.eq("deviceId", args.deviceId).eq("resolved", false))
      .collect();
    if (open.some((a) => a.kind === args.kind)) return null;

    return await ctx.db.insert("alerts", {
      ...args,
      timestamp: Date.now(),
      resolved: false,
    });
  },
});

/** Analysis worker: clear alerts of a kind once the metric is back in range. */
export const resolveAlerts = internalMutation({
  args: { deviceId: v.string(), kind: v.string() },
  handler: async (ctx, { deviceId, kind }) => {
    const open = await ctx.db
      .query("alerts")
      .withIndex("by_device_open", (q) => q.eq("deviceId", deviceId).eq("resolved", false))
      .collect();
    for (const alert of open) {
      if (alert.kind === kind) await ctx.db.patch(alert._id, { resolved: true });
    }
  },
});

// ---------------------------------------------------------------------------
// Queries for the site (all reactive)
// ---------------------------------------------------------------------------

export const getLiveState = query({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) =>
    await ctx.db
      .query("liveDeviceState")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .first(),
});

export const listDevices = query({
  args: {},
  handler: async (ctx) => await ctx.db.query("liveDeviceState").collect(),
});

export const getRecentHeartbeats = query({
  args: { deviceId: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { deviceId, limit }) => {
    const take = Math.min(Math.max(limit ?? 120, 1), 500);
    const rows = await ctx.db
      .query("heartbeats")
      .withIndex("by_device_time", (q) => q.eq("deviceId", deviceId))
      .order("desc")
      .take(take);
    return rows.reverse();
  },
});

export const getRecentVitals = query({
  args: { deviceId: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { deviceId, limit }) => {
    const take = Math.min(Math.max(limit ?? 120, 1), 500);
    const rows = await ctx.db
      .query("heartRate")
      .withIndex("by_device_time", (q) => q.eq("deviceId", deviceId))
      .order("desc")
      .take(take);
    return rows.reverse();
  },
});

export const getBaseline = query({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) =>
    await ctx.db
      .query("baselines")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .first(),
});

export const getOpenAlerts = query({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) =>
    await ctx.db
      .query("alerts")
      .withIndex("by_device_open", (q) => q.eq("deviceId", deviceId).eq("resolved", false))
      .order("desc")
      .collect(),
});

// ---------------------------------------------------------------------------
// Retention — Convex has no TTL, so a cron trims the append-only tables.
// ---------------------------------------------------------------------------

export const pruneOldData = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let removed = 0;

    const heartbeats = await ctx.db
      .query("heartbeats")
      .withIndex("by_timestamp", (q) => q.lt("timestamp", now - HEARTBEAT_RETENTION_MS))
      .take(200);
    for (const row of heartbeats) {
      await ctx.db.delete(row._id);
      removed++;
    }

    const chunks = await ctx.db
      .query("ecgData")
      .withIndex("by_timestamp", (q) => q.lt("timestamp", now - ECG_RETENTION_MS))
      .take(200);
    for (const row of chunks) {
      await ctx.db.delete(row._id);
      removed++;
    }

    const alerts = await ctx.db
      .query("alerts")
      .withIndex("by_timestamp", (q) => q.lt("timestamp", now - ALERT_RETENTION_MS))
      .take(200);
    for (const row of alerts) {
      if (row.resolved) {
        await ctx.db.delete(row._id);
        removed++;
      }
    }

    return removed;
  },
});
