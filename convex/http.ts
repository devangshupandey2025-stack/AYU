import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";

const http = httpRouter();

const MAX_BATCH = 2000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 600; // 10 req/s average per client
const clientRequestCounts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(clientId: string): boolean {
  const now = Date.now();
  const entry = clientRequestCounts.get(clientId);
  if (!entry || now > entry.resetAt) {
    clientRequestCounts.set(clientId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }
  entry.count++;
  return true;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "x-content-type-options": "nosniff",
    },
  });
}

function authorized(request: Request): boolean {
  const expected = process.env.INGEST_SECRET;
  if (!expected) return false;
  const provided = request.headers.get("x-device-secret");
  if (!provided || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  }
  return diff === 0;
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
    const clientIp = request.headers.get("x-forwarded-for") ?? "unknown";
    if (!checkRateLimit(clientIp)) return json({ error: "rate limit exceeded" }, 429);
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

    const stored = await ctx.runMutation(internal.ecg.insertEcgBatch, { sessionId, timestamp, samples });
    return json({ ok: true, samples: stored });
  }),
});

/** 1 Hz vitals -> heartRate + liveDeviceState */
http.route({
  path: "/ingest/vitals",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const clientIp = request.headers.get("x-forwarded-for") ?? "unknown";
    if (!checkRateLimit(clientIp)) return json({ error: "rate limit exceeded" }, 429);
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

    await ctx.runMutation(internal.monitor.ingestVitals, {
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
    const clientIp = request.headers.get("x-forwarded-for") ?? "unknown";
    if (!checkRateLimit(clientIp)) return json({ error: "rate limit exceeded" }, 429);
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

    await ctx.runMutation(internal.monitor.ingestHeartbeat, {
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
    const clientIp = request.headers.get("x-forwarded-for") ?? "unknown";
    if (!checkRateLimit(clientIp)) return json({ error: "rate limit exceeded" }, 429);
    if (!authorized(request)) return json({ error: "unauthorized" }, 401);
    const body = await readBody(request);
    if (!body) return json({ error: "invalid json" }, 400);

    const deviceId = str(body.deviceId);
    if (!deviceId) return json({ error: "deviceId required" }, 400);

    await ctx.runMutation(internal.monitor.ingestStatus, {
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
    const clientIp = request.headers.get("x-forwarded-for") ?? "unknown";
    if (!checkRateLimit(clientIp)) return json({ error: "rate limit exceeded" }, 429);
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
      await ctx.runMutation(internal.monitor.upsertBaseline, {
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
      const id = await ctx.runMutation(internal.monitor.raiseAlert, {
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
      await ctx.runMutation(internal.monitor.resolveAlerts, { deviceId, kind });
      return json({ ok: true });
    }

    return json({ error: "unknown op" }, 400);
  }),
});

export default http;
