# CardioSentinel backend

> **Legacy / optional.** Device ingress now runs on Cloudflare — hardware POSTs
> directly to the Worker's `/ingest/*` routes (see `docs/hardware-ingest.md`).
> This Node process is kept because it still works and because the MQTT path may
> suit firmware that is already deployed, but it is no longer the primary route
> and nothing in the app depends on it.
>
> The rule-based analysis it performs (rolling personal baselines, z-score alerts)
> has been ported to the Worker's cron trigger in `worker/analysis.ts`, which is
> the version that should be extended.

Two independent jobs, one entry point:

```
ESP32 ──MQTT/TLS──> HiveMQ ──┐
                             │  src/mqttBridge.js       (ingest)
                             └─> Convex  ──┐
                                           │  src/analysisWorker.js  (read + analyse)
                             Convex  <─────┘
                               │
                               └── reactive queries ──> React site
```

- **`src/mqttBridge.js`** — subscribes to HiveMQ and POSTs normalised payloads to
  the secret-protected Convex HTTP actions. HiveMQ is transport only; all
  validation and table routing happens here.
- **`src/analysisWorker.js`** — reads recent vitals back out of Convex, keeps a
  rolling **personal baseline** per device, and raises/resolves rule-based alerts
  when a live value deviates from *that patient's own* baseline. No ML yet.

## Run

```bash
cd backend
cp .env.example .env        # then fill it in
npm install
npm start
```

Requires Node 20.6+ (uses `--env-file`). No build step.

## What the bridge writes

| MQTT topic suffix | Convex target |
|---|---|
| `heartbeat` | `heartbeats` (one row per R-peak) + `liveDeviceState` |
| `vitals` | `heartRate` (time-series) + `liveDeviceState` |
| `ecg` | `ecgData` (one row per ~1 s chunk) |
| `status` | `liveDeviceState.online` (incl. MQTT Last Will) |

The edge does not send wall-clock timestamps, so the bridge stamps
`Date.now()`. `sessionId` is only present on `status`/`ecg`, so the bridge
remembers the current session per device.

## What the worker writes

| Output | Convex target |
|---|---|
| rolling baseline (HR mean/std, SpO2 mean/std) | `baselines` |
| deviations, offline events | `alerts` |

Thresholds live in `.env`: `ANALYSIS_WINDOW_MS`, `ALERT_Z_THRESHOLD`,
`OFFLINE_AFTER_MS`.

## Convex prerequisites

```bash
cd ..                                   # project root
npx convex env set INGEST_SECRET "some-long-random-string"   # same value as .env
npx convex dev                          # pushes schema, http routes and crons
```

The cron in `convex/crons.ts` trims `heartbeats` (1 h), `ecgData` (30 min) and
resolved `alerts` (24 h) every 5 minutes.

## Verify

```bash
# HTTP actions live on the .site domain, not .cloud
curl -X POST $CONVEX_SITE_URL/ingest/heartbeat \
  -H "content-type: application/json" \
  -H "x-device-secret: $INGEST_SECRET" \
  -d '{"deviceId":"esp32_001","patientId":"patient_001","seq":1,"rrMs":812,"heartRate":74,"sqi":0.9,"rrValid":true}'
```

Then check `liveDeviceState`, `heartbeats` and (after a worker pass) `baselines`
in the Convex dashboard. A 401 means `INGEST_SECRET` does not match the Convex
env var.

> Prototype / decision-support only, not a diagnostic device.
