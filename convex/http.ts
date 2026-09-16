import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { api } from "./_generated/api";
import { renderReport } from "./reportDocument";

const http = httpRouter();

const MAX_BATCH = 2000;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function authorized(request: Request): boolean {
  const expected = process.env.INGEST_SECRET;
  if (!expected) return false;
  return request.headers.get("x-device-secret") === expected;
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    if (body === null || typeof body !== "object") return null;
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : undefined);

/** Raw ECG chunk -> ecgData */
http.route({
  path: "/ingest/ecg",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!authorized(request)) return json({ error: "unauthorized" }, 401);
    const body = await readBody(request);
    if (!body) return json({ error: "invalid json" }, 400);

    const sessionId = str(body.sessionId);
    const timestamp = num(body.timestamp);
    const raw = body.samples;
    if (!sessionId || timestamp === undefined || !Array.isArray(raw)) {
      return json({ error: "sessionId, timestamp and samples[] required" }, 400);
    }

    const samples = raw.filter((n): n is number => typeof n === "number" && isFinite(n));
    if (samples.length === 0) return json({ error: "samples is empty" }, 400);
    if (samples.length > MAX_BATCH) return json({ error: `batch too large (max ${MAX_BATCH})` }, 413);

    const stored = await ctx.runMutation(api.ecg.insertEcgBatch, { sessionId, timestamp, samples });
    return json({ ok: true, samples: stored });
  }),
});

/** 1 Hz vitals -> heartRate + liveDeviceState */
http.route({
  path: "/ingest/vitals",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!authorized(request)) return json({ error: "unauthorized" }, 401);
    const body = await readBody(request);
    if (!body) return json({ error: "invalid json" }, 400);

    const deviceId = str(body.deviceId);
    const patientId = str(body.patientId) ?? "unknown";
    const sessionId = str(body.sessionId) ?? "";
    const bpm = num(body.bpm);
    if (!deviceId || bpm === undefined) {
      return json({ error: "deviceId and bpm required" }, 400);
    }

    await ctx.runMutation(api.monitor.ingestVitals, {
      deviceId,
      patientId,
      sessionId,
      bpm,
      timestamp: num(body.timestamp),
      spo2: num(body.spo2),
      pulseRate: num(body.pulseRate),
      perfusion: num(body.perfusion),
      ecgSqi: num(body.ecgSqi),
      ppgSqi: num(body.ppgSqi),
    });
    return json({ ok: true });
  }),
});

/** Per-R-peak heartbeat -> heartbeats + liveDeviceState */
http.route({
  path: "/ingest/heartbeat",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!authorized(request)) return json({ error: "unauthorized" }, 401);
    const body = await readBody(request);
    if (!body) return json({ error: "invalid json" }, 400);

    const deviceId = str(body.deviceId);
    const patientId = str(body.patientId) ?? "unknown";
    const seq = num(body.seq);
    const rrMs = num(body.rrMs);
    const heartRate = num(body.heartRate);
    if (!deviceId || seq === undefined || rrMs === undefined || heartRate === undefined) {
      return json({ error: "deviceId, seq, rrMs and heartRate required" }, 400);
    }

    await ctx.runMutation(api.monitor.ingestHeartbeat, {
      deviceId,
      patientId,
      sessionId: str(body.sessionId),
      timestamp: num(body.timestamp),
      seq,
      rrMs,
      heartRate,
      sqi: num(body.sqi) ?? 0,
      rrValid: body.rrValid === true,
    });
    return json({ ok: true });
  }),
});

/** Online/offline -> liveDeviceState */
http.route({
  path: "/ingest/status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!authorized(request)) return json({ error: "unauthorized" }, 401);
    const body = await readBody(request);
    if (!body) return json({ error: "invalid json" }, 400);

    const deviceId = str(body.deviceId);
    if (!deviceId) return json({ error: "deviceId required" }, 400);

    await ctx.runMutation(api.monitor.ingestStatus, {
      deviceId,
      patientId: str(body.patientId) ?? "unknown",
      online: body.online === true,
      sessionId: str(body.sessionId),
    });
    return json({ ok: true });
  }),
});


/** Analysis worker output -> baselines + alerts */
http.route({
  path: "/analyze",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!authorized(request)) return json({ error: "unauthorized" }, 401);
    const body = await readBody(request);
    if (!body) return json({ error: "invalid json" }, 400);

    const op = str(body.op);
    const deviceId = str(body.deviceId);
    if (!deviceId) return json({ error: "deviceId required" }, 400);

    if (op === "baseline") {
      const heartRateMean = num(body.heartRateMean);
      const heartRateStd = num(body.heartRateStd);
      const spo2Mean = num(body.spo2Mean);
      const spo2Std = num(body.spo2Std);
      const sampleCount = num(body.sampleCount);
      const windowMs = num(body.windowMs);
      if (
        heartRateMean === undefined ||
        heartRateStd === undefined ||
        spo2Mean === undefined ||
        spo2Std === undefined ||
        sampleCount === undefined ||
        windowMs === undefined
      ) {
        return json({ error: "baseline fields required" }, 400);
      }
      await ctx.runMutation(api.monitor.upsertBaseline, {
        deviceId,
        heartRateMean,
        heartRateStd,
        spo2Mean,
        spo2Std,
        sampleCount,
        windowMs,
      });
      return json({ ok: true });
    }

    if (op === "alert") {
      const kind = str(body.kind);
      const value = num(body.value);
      const baseline = num(body.baseline);
      const zScore = num(body.zScore);
      if (!kind || value === undefined || baseline === undefined || zScore === undefined) {
        return json({ error: "kind, value, baseline and zScore required" }, 400);
      }
      const id = await ctx.runMutation(api.monitor.raiseAlert, {
        deviceId,
        patientId: str(body.patientId) ?? "unknown",
        kind,
        severity: str(body.severity) ?? "info",
        message: str(body.message) ?? "",
        value,
        baseline,
        zScore,
      });
      return json({ ok: true, raised: id !== null });
    }

    if (op === "resolve") {
      const kind = str(body.kind);
      if (!kind) return json({ error: "kind required" }, 400);
      await ctx.runMutation(api.monitor.resolveAlerts, { deviceId, kind });
      return json({ ok: true });
    }

    return json({ error: "unknown op" }, 400);
  }),
});

/**
 * Reports.
 *
 * Convex's router matches literal paths and prefixes only â€” there are no path
 * parameters â€” so these routes hang off a single `/api/` prefix and dispatch on
 * the parsed pathname. That keeps the URLs the SPA already calls exactly as they
 * were, which means the reports page needed no change at all when the backend
 * moved from D1 to Convex.
 *
 * These are deliberately *not* behind `x-device-secret`: that secret authenticates
 * hardware, and a report is requested by a person. Access control for patient
 * reports belongs on the session, which is not wired here yet â€” see the note in
 * `docs/reports.md`.
 */

/** Ceiling on an attached capture. A 3D render is tens of KB; a huge body is a bug. */
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

function decodeDataUrl(dataUrl: string): { bytes: Uint8Array<ArrayBuffer>; contentType: string } | null {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match) return null;
  try {
    const binary = atob(match[2].replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return { bytes, contentType: match[1] };
  } catch {
    return null;
  }
}

http.route({
  pathPrefix: "/api/",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const segments = new URL(request.url).pathname.split("/").filter(Boolean);
    // ["api", "patients", ":id", "reports"]
    // ["api", "reports", ":id", "download" | "image"]
    if (segments[0] !== "api") return json({ error: "not found" }, 404);

    if (segments[1] === "patients" && segments[3] === "reports" && segments.length === 4) {
      const patientId = decodeURIComponent(segments[2]);
      const reports = await ctx.runQuery(api.reports.listForPatient, { patientId });
      return json({ reports });
    }

    if (segments[1] === "reports" && segments.length === 4) {
      const reportId = decodeURIComponent(segments[2]);
      const action = segments[3];
      const report = await ctx.runQuery(api.reports.getByReportId, { reportId });
      if (!report) return json({ error: "report not found" }, 404);

      if (action === "image") {
        if (!report.imageId) return json({ error: "this report has no capture" }, 404);
        const blob = await ctx.storage.get(report.imageId);
        if (!blob) return json({ error: "capture has been pruned" }, 410);
        return new Response(blob, {
          headers: {
            "content-type": blob.type || "image/png",
            "cache-control": "private, max-age=3600",
          },
        });
      }

      if (action === "download") {
        const imageUrl = report.imageId ? await ctx.storage.getUrl(report.imageId) : null;
        const html = renderReport(
          report as unknown as Parameters<typeof renderReport>[0],
          imageUrl,
        );
        return new Response(html, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-disposition": `attachment; filename="${reportId}.html"`,
            "cache-control": "private, no-store",
          },
        });
      }
    }

    return json({ error: "not found" }, 404);
  }),
});

http.route({
  pathPrefix: "/api/",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const segments = new URL(request.url).pathname.split("/").filter(Boolean);
    if (segments[0] !== "api") return json({ error: "not found" }, 404);
    if (segments[1] !== "patients" || segments[3] !== "reports" || segments.length !== 4) {
      return json({ error: "not found" }, 404);
    }

    const patientId = decodeURIComponent(segments[2]);
    if (!patientId.trim()) return json({ error: "patientId required" }, 400);

    const body = await readBody(request);
    if (!body) return json({ error: "invalid json" }, 400);

    /**
     * The capture is stored before the report so a failed upload cannot leave a
     * report that claims to have an image it does not have. An unusable capture
     * is dropped rather than failing the request: the numbers are the report,
     * and losing them because a render failed would be the worse outcome.
     */
    let imageId: Awaited<ReturnType<typeof ctx.storage.store>> | undefined;
    let imageNote: string | null = null;
    const image = str(body.image);
    if (image) {
      const decoded = decodeDataUrl(image);
      if (!decoded) {
        imageNote = "the capture was not a valid base64 data URL and was not stored";
      } else if (decoded.bytes.byteLength > MAX_IMAGE_BYTES) {
        imageNote = `the capture exceeded ${MAX_IMAGE_BYTES} bytes and was not stored`;
      } else {
        imageId = await ctx.storage.store(
          new Blob([decoded.bytes], { type: decoded.contentType }),
        );
      }
    }

    const kind = str(body.kind) ?? "cardiac";
    const periodDays = num(body.periodDays) ?? 7;

    const reportId = await ctx.runMutation(api.reports.create, {
      patientId,
      kind,
      periodDays,
      imageId,
    });

    const report = await ctx.runQuery(api.reports.getByReportId, { reportId });
    if (imageNote) console.warn(`[reports] ${reportId}: ${imageNote}`);

    return json({
      report: {
        id: reportId,
        kind: report?.kind ?? kind,
        title: report?.title ?? "Clinical report",
        generatedAt: report?.generatedAt ?? Date.now(),
        periodStart: report?.periodStart ?? 0,
        periodEnd: report?.periodEnd ?? 0,
        hasImage: report?.imageId !== undefined,
      },
    });
  }),
});

export default http;
