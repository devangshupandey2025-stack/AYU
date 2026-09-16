/**
 * Clinical reports, built and stored in Convex.
 *
 * A report is a frozen snapshot, not a view. Everything it states is copied in
 * at issue time, so pruning the readings it was drawn from cannot silently
 * change what an already-issued report says — which matters because the whole
 * point of a report is that it is a record of what was known when it was issued.
 *
 * The rule that shapes everything here: **absent data is reported as absent.**
 * A period with no readings yields `null` statistics and an explanatory note,
 * never zeros. A heart-rate mean of 0 would render as a flatline — a fabricated
 * clinical finding — whereas "no readings in this period" is true and useful.
 */

import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";

/**
 * Per-device read ceilings.
 *
 * A Convex mutation reads inside a single transaction, and reports aggregate a
 * whole period, so an unbounded collect would eventually fail the whole
 * generation once a device accumulated enough history. Taking a bounded sample
 * and *saying so* in `coverage.truncated` is honest; failing outright, or
 * silently reporting a partial period as complete, is not.
 */
const MAX_READINGS_PER_DEVICE = 4000;
const MAX_BEATS_PER_DEVICE = 4000;
const MAX_ALERTS_PER_DEVICE = 500;

const KIND_TITLES: Record<string, string> = {
  cardiac: "Cardiac monitoring",
  perfusion: "Perfusion",
  summary: "Patient summary",
};

export function titleForKind(kind: string): string {
  return KIND_TITLES[kind] ?? "Clinical report";
}

interface Stats {
  mean: number;
  min: number;
  max: number;
  std: number;
  count: number;
}

function describe(values: number[]): Stats | null {
  if (values.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
    sum += value;
  }
  const mean = sum / values.length;
  let variance = 0;
  for (const value of values) variance += (value - mean) ** 2;
  return {
    mean: round(mean),
    min: round(min),
    max: round(max),
    std: round(Math.sqrt(variance / values.length)),
    count: values.length,
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function reportIdFor(now: number): string {
  const stamp = new Date(now).toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = Math.random().toString(16).slice(2, 8).toUpperCase();
  return `RPT-${stamp}-${suffix}`;
}

/**
 * Gather every reading attributable to a patient within a window.
 *
 * Readings are keyed by device, not by patient, so the devices have to be
 * resolved first. `liveDeviceState` is the only table that maps a device to a
 * patient, which means a device that has *never* reported status is invisible
 * here — noted in the report rather than guessed around.
 */
async function gather(ctx: any, patientId: string, periodStart: number, periodEnd: number) {
  const devices = await ctx.db
    .query("liveDeviceState")
    .withIndex("by_patient", (q: any) => q.eq("patientId", patientId))
    .collect();

  const deviceIds: string[] = devices.map((device: Doc<"liveDeviceState">) => device.deviceId);

  const readings: Array<Doc<"heartRate">> = [];
  const beats: Array<Doc<"heartbeats">> = [];
  const alerts: Array<Doc<"alerts">> = [];
  let truncated = false;

  for (const deviceId of deviceIds) {
    const deviceReadings = await ctx.db
      .query("heartRate")
      .withIndex("by_device_time", (q: any) =>
        q.eq("deviceId", deviceId).gte("timestamp", periodStart).lte("timestamp", periodEnd),
      )
      .take(MAX_READINGS_PER_DEVICE);
    if (deviceReadings.length === MAX_READINGS_PER_DEVICE) truncated = true;
    readings.push(...deviceReadings);

    const deviceBeats = await ctx.db
      .query("heartbeats")
      .withIndex("by_device_time", (q: any) =>
        q.eq("deviceId", deviceId).gte("timestamp", periodStart).lte("timestamp", periodEnd),
      )
      .take(MAX_BEATS_PER_DEVICE);
    if (deviceBeats.length === MAX_BEATS_PER_DEVICE) truncated = true;
    beats.push(...deviceBeats);

    const deviceAlerts = await ctx.db
      .query("alerts")
      .withIndex("by_device_time", (q: any) =>
        q.eq("deviceId", deviceId).gte("timestamp", periodStart).lte("timestamp", periodEnd),
      )
      .take(MAX_ALERTS_PER_DEVICE);
    if (deviceAlerts.length === MAX_ALERTS_PER_DEVICE) truncated = true;
    alerts.push(...deviceAlerts);
  }

  return { devices, deviceIds, readings, beats, alerts, truncated };
}

export const create = mutation({
  args: {
    patientId: v.string(),
    kind: v.optional(v.string()),
    periodDays: v.optional(v.number()),
    imageId: v.optional(v.id("_storage")),
  },
  handler: async (ctx, args) => {
    const kind = args.kind ?? "cardiac";
    const periodDays = Math.min(Math.max(args.periodDays ?? 7, 1), 365);
    const now = Date.now();
    const periodEnd = now;
    const periodStart = now - periodDays * 86_400_000;

    const { deviceIds, readings, beats, alerts, truncated } = await gather(
      ctx,
      args.patientId,
      periodStart,
      periodEnd,
    );

    const notes: string[] = [];

    if (deviceIds.length === 0) {
      notes.push(
        "No device is registered to this patient, so no readings could be attributed. " +
          "A device appears here once it has reported its status at least once.",
      );
    }

    const bpm = readings
      .map((reading: Doc<"heartRate">) => reading.bpm)
      .filter((value: number) => Number.isFinite(value));
    const spo2 = readings
      .map((reading: Doc<"heartRate">) => reading.spo2)
      .filter((value: number | undefined): value is number => typeof value === "number" && Number.isFinite(value));

    const heartRate = describe(bpm);
    const oxygen = describe(spo2);

    /**
     * Rhythm comes from per-beat events rather than the 1 Hz vitals, because
     * R–R intervals are the only thing here that can actually express rhythm —
     * averaging a heart rate tells you nothing about regularity.
     *
     * Only intervals the firmware flagged as valid are used for the mean. An
     * invalid interval is not a slightly-wrong measurement, it is a missed or
     * spurious R-peak, and averaging it in would invent a rhythm.
     */
    const validRr = beats
      .filter((beat: Doc<"heartbeats">) => beat.rrValid)
      .map((beat: Doc<"heartbeats">) => beat.rrMs)
      .filter((value: number) => Number.isFinite(value) && value > 0);

    const rhythm =
      validRr.length > 0
        ? {
            meanRrMs: round(validRr.reduce((sum, value) => sum + value, 0) / validRr.length),
            minRrMs: round(Math.min(...validRr)),
            maxRrMs: round(Math.max(...validRr)),
            validFraction: round(validRr.length / beats.length),
            count: validRr.length,
          }
        : null;

    if (beats.length > 0 && rhythm === null) {
      notes.push(
        `${beats.length} beat events were recorded but none carried a valid R–R interval, so no ` +
          "rhythm statistics are reported. This usually means the signal quality was too poor for " +
          "R-peak detection rather than that the rhythm was abnormal.",
      );
    }

    if (readings.length > 0 && readings.length < 30) {
      notes.push(
        `Only ${readings.length} reading${readings.length === 1 ? "" : "s"} fall within this ` +
          "period. Averages over such a short window should not be read as representative.",
      );
    }

    if (readings.length === 0 && deviceIds.length > 0) {
      notes.push(
        `No readings were recorded between ${new Date(periodStart).toISOString().slice(0, 10)} and ` +
          `${new Date(periodEnd).toISOString().slice(0, 10)}. Statistics are omitted rather than ` +
          "reported as zero.",
      );
    }

    if (truncated) {
      notes.push(
        "This period exceeded the number of samples a single report can aggregate. The statistics " +
          "reflect the most recent samples up to that ceiling, not the full period.",
      );
    }

    const baselineRow = deviceIds.length
      ? await ctx.db
          .query("baselines")
          .withIndex("by_device", (q: any) => q.eq("deviceId", deviceIds[0]))
          .first()
      : null;

    const firstReadingMs =
      readings.length > 0
        ? Math.min(...readings.map((reading: Doc<"heartRate">) => reading.timestamp))
        : null;
    const lastReadingMs =
      readings.length > 0
        ? Math.max(...readings.map((reading: Doc<"heartRate">) => reading.timestamp))
        : null;

    if (lastReadingMs !== null) {
      const ageMs = now - lastReadingMs;
      if (ageMs > 86_400_000) {
        notes.push(
          `The most recent reading in this period is ${Math.floor(ageMs / 3_600_000)} hours old. ` +
            "The device may be offline.",
        );
      }
    }

    const reportId = reportIdFor(now);

    await ctx.db.insert("reports", {
      reportId,
      patientId: args.patientId,
      kind,
      title: titleForKind(kind),
      periodStart,
      periodEnd,
      generatedAt: now,
      content: {
        coverage: {
          devices: deviceIds,
          readings: readings.length,
          beats: beats.length,
          firstReadingMs,
          lastReadingMs,
          truncated,
        },
        heartRate,
        spo2: oxygen,
        rhythm,
        baseline: baselineRow
          ? {
              heartRateMean: baselineRow.heartRateMean,
              heartRateStd: baselineRow.heartRateStd,
              spo2Mean: baselineRow.spo2Mean,
              spo2Std: baselineRow.spo2Std,
              sampleCount: baselineRow.sampleCount,
              updatedAt: baselineRow.updatedAt,
            }
          : null,
        alerts: alerts
          .sort((a: Doc<"alerts">, b: Doc<"alerts">) => a.timestamp - b.timestamp)
          .map((alert: Doc<"alerts">) => ({
            kind: alert.kind,
            severity: alert.severity,
            message: alert.message,
            value: alert.value,
            baseline: alert.baseline,
            timestamp: alert.timestamp,
            resolved: alert.resolved,
          })),
        activeAlerts: alerts.filter((alert: Doc<"alerts">) => !alert.resolved).length,
        notes,
      },
      imageId: args.imageId,
    });

    return reportId;
  },
});

export const listForPatient = query({
  args: { patientId: v.string() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("reports")
      .withIndex("by_patient", (q) => q.eq("patientId", args.patientId))
      .order("desc")
      .take(100);

    return rows.map((row) => ({
      id: row.reportId,
      kind: row.kind,
      title: row.title,
      generatedAt: row.generatedAt,
      periodStart: row.periodStart,
      periodEnd: row.periodEnd,
      hasImage: row.imageId !== undefined,
    }));
  },
});

export const getByReportId = query({
  args: { reportId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("reports")
      .withIndex("by_report_id", (q) => q.eq("reportId", args.reportId))
      .first();
  },
});

export const imageUrl = query({
  args: { reportId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("reports")
      .withIndex("by_report_id", (q) => q.eq("reportId", args.reportId))
      .first();
    if (!row?.imageId) return null;
    return await ctx.storage.getUrl(row.imageId);
  },
});
