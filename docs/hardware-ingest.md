# Hardware ingest contract

The device POSTs JSON over HTTPS to the Cloudflare Worker. There is no broker and
no SDK: any board that can do a TLS `POST` with a header can feed the digital twin.

## Authentication

Every `/ingest/*` request must carry the shared device secret:

```
x-device-secret: <DEVICE_SECRET>
```

Requests without it get `401`. The comparison is constant-time.

Set the secret in production with:

```bash
wrangler secret put DEVICE_SECRET
```

…and locally in `.dev.vars` (git-ignored):

```
DEVICE_SECRET=local-dev-secret
```

## Base URL

| Environment | Base URL |
|---|---|
| Local (`wrangler dev`) | `http://127.0.0.1:8787` |
| Production | `https://<worker-name>.<subdomain>.workers.dev` |

## Endpoints

### `POST /ingest/vitals` — the 1 Hz frame

This is the frame the whole-body simulator runs on. Everything except `bpm` is
optional, and each optional field unlocks something specific.

```jsonc
{
  "deviceId":  "esp32_001",
  "patientId": "patient_001",   // defaults to deviceId
  "timestamp": 1789453794995,   // ms since epoch; server stamps if omitted
  "bpm":       74,              // REQUIRED — heart rate
  "spo2":      97.8,            // oxygen saturation, %
  "perfusion": 1.42,            // perfusion index, %
  "ppgAmplitude": 1.1,          // PPG peak-to-peak, device units
  "pulseTransitMs": 232,        // ECG R-peak to PPG foot, ms
  "ecgSqi":    0.93,            // ECG signal quality, 0..1
  "ppgSqi":    0.88,            // PPG signal quality, 0..1
  "probeSite": "finger"         // "ear" | "finger" | "wrist" | "toe"
}
```

| Field | What it changes |
|---|---|
| `bpm` | Drives cardiac output (`HR × stroke volume`), so it scales every flow in the model. |
| `spo2` | Baseline tracking and the SpO₂ deviation alert. Does **not** localise anything. |
| `ppgAmplitude` | The primary evidence for a **damped distal pulse** — the main perfusion-deficit signal. |
| `perfusion` | Second perfusion-deficit signal; combined with amplitude. |
| `pulseTransitMs` | Supporting systemic marker. Raised transit time lifts suspicion proximally and is also a stiffness index. |
| `probeSite` | **Required for any inference to run.** It decides which territory the PPG is actually sampling and supplies the expected transit time for that site. |
| `ecgSqi` / `ppgSqi` | Stored for confidence; low quality suppresses escalation. |

Without `probeSite` the model can still compute haemodynamics from `bpm`, but it
will not raise a perfusion suspicion — a finger probe cannot speak for the leg.

### `POST /ingest/heartbeat` — one R-peak

This is what phase-locks the animation to the patient's real rhythm rather than a
local timer that drifts off it.

```jsonc
{
  "deviceId": "esp32_001",
  "patientId": "patient_001",
  "seq": 412,            // monotonic beat counter
  "rrMs": 812,           // interval since the previous R-peak
  "heartRate": 74,       // instantaneous
  "sqi": 0.93,
  "rrValid": true,       // false when the detector is unsure
  "timestamp": 1789453794995
}
```

### `POST /ingest/ecg` — batched raw trace

```jsonc
{
  "deviceId": "esp32_001",
  "patientId": "patient_001",
  "samples": [0.012, 0.008, 0.91, -0.22, 0.004],
  "timestamp": 1789453794995
}
```

Batch roughly one second at a time. Maximum 5000 samples per request. Samples
should be in millivolts or normalised units — the viewer auto-scales.

### `POST /ingest/status` — online/offline

```jsonc
{ "deviceId": "esp32_001", "patientId": "patient_001", "online": true }
```

Send `online: false` from a Last Will if your MQTT/broker stack supports it, or
before a planned shutdown. The cron also marks a device offline when it has been
silent for 20 s, so a hard power loss is handled either way.

## Sample rates

| Stream | Rate | Notes |
|---|---|---|
| `heartbeat` | ~1 Hz | One request per detected R-peak. |
| `vitals` | 1 Hz | One request per second. |
| `ecg` | 250 Hz | Batched into ~1 s requests. |
| `status` | On change | Connect, disconnect, planned shutdown. |

## Reference ESP32 fragment

```cpp
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

const char* INGEST_URL = "https://<worker>.<subdomain>.workers.dev/ingest/vitals";
const char* DEVICE_SECRET = "…";

void postVitals(float bpm, float spo2, float perfusionIndex, float ppgAmplitude, float pttMs) {
  WiFiClientSecure client;
  client.setInsecure();               // pin the CA in production
  HTTPClient http;
  http.begin(client, INGEST_URL);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-device-secret", DEVICE_SECRET);

  char body[320];
  snprintf(body, sizeof(body),
    "{\"deviceId\":\"esp32_001\",\"patientId\":\"patient_001\","
    "\"bpm\":%.1f,\"spo2\":%.1f,\"perfusion\":%.2f,"
    "\"ppgAmplitude\":%.3f,\"pulseTransitMs\":%.0f,\"probeSite\":\"finger\"}",
    bpm, spo2, perfusionIndex, ppgAmplitude, pttMs);

  int status = http.POST((uint8_t*)body, strlen(body));
  if (status != 200) Serial.printf("ingest failed: %d\n", status);
  http.end();
}
```

## Reading data back

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/patients` | Devices with last-seen and latest values |
| `GET` | `/api/patients/:id/live` | Latest live state from the Durable Object |
| `GET` | `/api/patients/:id/history?minutes=30` | Vitals series |
| `GET` | `/api/patients/:id/flow?bpm=` | Solved whole-body haemodynamics |
| `GET` | `/api/patients/:id/stenoses` | Manual and inferred lesions |
| `PUT` | `/api/patients/:id/stenoses/:vesselId` | Set a manual stenosis |
| `DELETE` | `/api/patients/:id/stenoses/:vesselId` | Clear the manual stenosis |
| `WS` | `/api/patients/:id/stream` | Live push; send `"snapshot"` for the current state |

## Local development

```bash
npm run db:migrate:local     # create the local D1 schema
npm run dev:worker           # wrangler dev on 127.0.0.1:8787
node scratch/smoke_backend.mjs http://127.0.0.1:8787 local-dev-secret
node scratch/ws_test.mjs     http://127.0.0.1:8787 local-dev-secret
```

## Deploying

```bash
wrangler d1 create cardiosentinel     # once; paste the id into wrangler.jsonc
npm run db:migrate                    # apply migrations to the remote D1
wrangler secret put DEVICE_SECRET     # once
npm run deploy:dry-run                # verify it bundles
npm run deploy
```

> Simulation and decision support only — **not a diagnostic device**. Signal-derived
> perfusion findings are heuristics carrying an explicit confidence, never a diagnosis.
