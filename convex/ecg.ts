import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server";

const MAX_BATCHES = 30;

/**
 * "Starting a session" — mints a unique session id on the server. The id is
 * returned to the frontend and reused for every ECG batch and heart-rate
 * reading in that recording run.
 */
export const startSession = internalMutation({
  args: {},
  handler: async () => {
    const time = Date.now().toString(36);
    const rand = Math.random().toString(36).slice(2, 10);
    return `${time}-${rand}`;
  },
});

/** Insert one buffered batch of ECG samples into `ecgData`. */
export const insertEcgBatch = internalMutation({
  args: {
    sessionId: v.string(),
    timestamp: v.number(),
    samples: v.array(v.number()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("ecgData", {
      sessionId: args.sessionId,
      timestamp: args.timestamp,
      samples: args.samples,
    });
    return args.samples.length;
  },
});

/** Insert one heart-rate reading into `heartRate`. */
export const insertHeartRate = internalMutation({
  args: {
    sessionId: v.string(),
    timestamp: v.number(),
    bpm: v.number(),
    spo2: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("heartRate", {
      sessionId: args.sessionId,
      timestamp: args.timestamp,
      bpm: args.bpm,
      ...(args.spo2 !== undefined ? { spo2: args.spo2 } : {}),
      deviceId: "unknown",
    });
  },
});

/**
 * Reactive query: the most recent `limit` ECG batches for a session, returned
 * oldest-first so the frontend can append them to its rolling window.
 */
export const getRecentEcg = query({
  args: {
    sessionId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { sessionId, limit }) => {
    const take = Math.min(Math.max(limit ?? 10, 1), MAX_BATCHES);
    const rows = await ctx.db
      .query("ecgData")
      .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
      .order("desc")
      .take(take);
    return rows.reverse();
  },
});

/** Reactive query: the latest heart-rate reading for a session. */
export const getLatestHeartRate = query({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    return await ctx.db
      .query("heartRate")
      .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
      .order("desc")
      .first();
  },
});
