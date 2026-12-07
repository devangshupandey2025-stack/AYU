# OccluSense

A cardiovascular digital twin: a whole-body circulatory model that responds to both simulated
obstructions and live sensor data.

OccluSense exists to close one specific gap. A resting heart rate of 74 means nothing on its own —
what matters is that it is 74 *for this person*, against their own baseline, alongside their own
oxygen saturation, perfusion and pulse timing. And an alert reading "possible stenosis in the left
femoral artery" tells a clinician nothing about what that blockage actually *does* to the
circulation: how much flow is lost downstream, which tissue suffers, and what the rest of the body
does to compensate. This platform makes that relationship visible.

**This is not a diagnostic device.** It is a research and teaching platform. See
[Limitations and compliance](#14-limitations-and-compliance).

---

## Table of contents

1. [Overview](#1-overview)
2. [What is real, modelled and simulated](#2-what-is-real-modelled-and-simulated)
3. [Architecture](#3-architecture)
4. [Repository layout](#4-repository-layout)
5. [Getting started](#5-getting-started)
6. [Configuration](#6-configuration)
7. [Data model](#7-data-model)
8. [The physiological model](#8-the-physiological-model)
9. [Data ingest](#9-data-ingest)
10. [Alerting](#10-alerting)
11. [Wearable integration](#11-wearable-integration)
12. [ECG analysis](#12-ecg-analysis)
13. [Reports](#13-reports)
14. [Limitations and compliance](#14-limitations-and-compliance)
15. [Verification](#15-verification)
16. [Deployment](#16-deployment)
17. [Documentation index](#17-documentation-index)

---

## 1. Overview

The platform has four surfaces:

| Surface | Purpose |
| --- | --- |
| **Digital twin** (`/twin`) | An anatomical body with a full vascular tree. Vessels are selectable; a detail panel reports what each one feeds, its flow, velocity, pressure, Reynolds number and any obstruction on it. |
| **Simulation** (`/simulation`) | Set heart rate, pressure and blockages, and watch the circulation respond. |
| **Monitoring** (`/dashboard`) | Live state streamed from hardware over a WebSocket, with the model's heart phase-locked to the patient's own R-peaks. |
| **Console** (`/alerts`, `/detections`, `/reports`, `/integrations`) | Operational surfaces: alert delivery and diagnostics, ECG detections, generated reports, and connected wearables. |

Two modes are never blended. **Simulation** is driven by the model; **live** is driven by hardware.
A simulated number and a measured number are never presented as the same kind of thing, and the
interface states which is active at all times.

---

## 2. What is real, modelled and simulated

This distinction is load-bearing. A medical-adjacent tool that blurs it is worse than useless, so
every layer declares its status.

| Layer | Status |
| --- | --- |
| Anatomy (skeleton, heart, organs) | **Real data** — BodyParts3D (CC BY-SA 2.1 JP), credited. Not hand-made. |
| Vessel centrelines and calibres | **Authored** from published anatomy, calibrated to real diameters. Idealised anatomy, not a specific person. |
| Flow, pressure, resistance | **Computed** from a lumped-parameter model, validated against literature. |
| Capillary beds | **Abstraction.** Real beds are billions of vessels at ~5 µm. Rendered as a perfusion *density field*, and labelled as such. |
| Obstructed-flow predictions | **Simulation.** Calibrated to reproduce accepted severity bands; not a validated clinical tool. |
| Signal-derived findings | **Heuristic.** Labelled *possible*, carry a confidence, and never claim to be a diagnosis. |

The rule that follows from this: **a missing measurement stays missing.** Where hardware does not
report a value, the model falls back to a population default and marks that output as *modelled*.
It never silently substitutes a number for a measurement.

---

## 3. Architecture

```
                                  Browser (React 19 + Vite + three.js)
                                                 │
                    ┌────────────────────────────┼────────────────────────────┐
                    │                            │                            │
              SPA assets                   REST /api/*                 WebSocket
                    │                            │                    /api/patients/:id/stream
                    ▼                            ▼                            │
        ┌─────────────────────────────────────────────────────────┐            │
        │  Cloudflare Worker  (Hono)                              │            │
        │                                                         │            │
        │   /ingest/*          device secret     ──► D1           │            │
        │   /api/patients/*    public reads      ──► D1           │            │
        │   /api/reports/*     public reads      ──► D1 + R2      │            │
        │   /api/anatomy/*     admin bearer      ──► R2           │            │
        │   /api/me            Clerk session     ──► D1           │            │
        │   /api/integrations  Clerk session     ──► D1           │            │
        │   /api/alerts        Clerk session     ──► providers    │            │
        │   /api/voice/*       signed token      ──► TwiML        │            │
        │   *                  SPA fallback      ──► ASSETS       │            │
        └───────────────┬─────────────────────────┬───────────────┘            │
                        │                         │                            ▼
                   cron */1 * * * *          ┌─────┴─────┐          ┌────────────────────┐
                        │                   │           │          │  Durable Object    │
                        ▼                   ▼           ▼          │  PatientSession    │
             baselines, alerts,       D1 (SQLite)   R2 (objects)    │  one per patient   │
             retention, escalation,                                 │  hibernating WS    │
             wearable sync                                          └────────────────────┘

  ┌──────────────────────────┐        ┌──────────────────────────┐
  │  Google Health API       │        │  Twilio / Resend         │
  │  OAuth 2.0, pull sync    │        │  SMS, voice, email       │
  └──────────────────────────┘        └──────────────────────────┘
```

### Backends

The repository carries three backends. Only the first is the integration target.

| | Role | Status |
| --- | --- | --- |
| `worker/` | Cloudflare Worker: REST, WebSocket, D1, R2, Durable Objects, cron | **Primary.** All new work belongs here. |
| `convex/` | Convex: schema, queries, HTTP actions | **Frozen.** Keeps `/dashboard` alive; no new features. |
| `backend/` | Node: HiveMQ MQTT bridge | **Legacy.** Optional; nothing depends on it. |

### Design decisions worth stating

- **`sessions` is the spine.** Every measurement hangs off a session, so a patient's history is a
  time series of replayable sessions.
- **`device_connections` is separate from `devices`.** A device is an asset; a connection is an
  interval. One device may serve several patients over time, and that history must survive
  reassignment.
- **Measurements are typed nullable columns, not key/value.** An EAV table looks flexible but
  destroys query plans and type safety, and adding a measurement is a migration either way.
- **`blockages.source` is load-bearing.** A clinician's manual entry and a signal-derived suspicion
  are different claims about the world. Manual always wins for the same vessel.
- **Provenance is enforced.** Every reading carries a `source` of `device`, `wearable`, `manual` or
  `simulation`. Reports state the mix, and a report containing simulated data is badged as such.
- **Wearable data is a second tier, not a second source.** Intraday samples join `sensor_readings`;
  device-computed daily aggregates get their own table. A daily resting heart rate is not a
  measurement at an instant and must not be averaged into a rolling baseline. Wearable data never
  reaches the live socket and never raises an acute alert — a bucket is not a trace.
- **Compute stays on the client where it can.** The haemodynamic solver runs in the browser and in
  the Worker from the same framework-free source, so the numbers on screen are the numbers the API
  returns, and solving costs no server time.

---

## 4. Repository layout

```
src/                    React SPA
  app/                  router and application shell
  components/           body/ heart/ twin/ reports/ console/ navigation/ auth/ + widgets
  hooks/                cardiac rhythm phase-lock, ECG simulator, API token
  lib/
    physiology/         lumped-parameter solver (framework-free, shared with the Worker)
    anatomy/            pathology, supply maps, skeletal regions, vessel wall histology
    api/                shared fetch client
    reports/            reports client
    integrations/       wearable client
    alerts/             alert diagnostics client
    detections/         ECG detection client
  pages/                twin, simulation, dashboard, reports, integrations, alerts, detections
  styles/               design tokens and globals

worker/                 Cloudflare Worker
  index.ts              Hono app, routing, cron entry, WebSocket interception
  analysis.ts           baselines, deviation alerts, perfusion inference, retention, escalation
  notifications.ts      Resend, Twilio, rate limits, call acknowledgement
  reports.ts            report generation and the standalone HTML document
  db.ts                 data-access helpers and audit
  auth.ts               device-secret and admin-bearer credentials
  clerk.ts              Clerk session verification against JWKS
  voiceToken.ts         signed, expiring tokens for the call webhook
  patientSession.ts     per-patient Durable Object
  routes/               ingest, anatomy, patients, reports, alerts, integrations, voice
  health/               Google Health client, token crypto, sync pass
  ecg/                  window stitching and model client
  migrations/           D1 schema, 0001-0008

convex/                 Frozen second backend (keeps /dashboard alive)
backend/                Legacy MQTT bridge (optional)

model/                  Python: ECG and territory model training, evaluation and export
models/                 GLB assets served to the client
scripts/                Two pipelines: anatomy (BodyParts3D -> GLB, Node) and ECG
                        dataset preprocessing (Python)
data/                   Processed dataset artifacts
output/                 Generated figures and dataset statistics
scratch/                Verification harnesses
docs/                   Architecture, ingest, notifications, health, reports, anatomy sources
```

---

## 5. Getting started

### Prerequisites

- **Node.js >= 22.12**
- **npm**
- A Cloudflare account (only for deployment; local development needs none)

### Install

```bash
npm install
```

### Configure

Create `.dev.vars` (git-ignored) with at least the two local credentials:

```ini
DEVICE_SECRET=local-dev-secret
ADMIN_TOKEN=local-admin-token
ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173
```

Create `.env.local` (git-ignored) for the frontend:

```ini
VITE_CLERK_PUBLISHABLE_KEY=pk_test_...
VITE_CONVEX_URL=https://<deployment>.convex.cloud
```

Every provider credential is optional. An unconfigured channel is **skipped**, not treated as an
error, so the pipeline runs before the accounts exist.

### Run

The Worker and the SPA run as separate processes. Start the Worker first: Vite proxies `/api` to
`127.0.0.1:8787`, so a frontend running alone returns `502` on every API call.

```bash
npm run db:migrate:local   # apply the schema to the local D1
npm run dev:worker         # terminal 1  — Worker on :8787
npm run dev                # terminal 2  — frontend on :5173
```

Open <http://127.0.0.1:5173>.

### Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Vite frontend |
| `npm run dev:worker` | Wrangler dev server for the Worker |
| `npm run dev:convex` | Convex dev server (frozen backend) |
| `npm run build` | Typecheck both projects, then build the SPA |
| `npm run typecheck` | `tsc --noEmit` for the app and the Worker |
| `npm run db:migrate:local` | Apply D1 migrations locally |
| `npm run db:migrate` | Apply D1 migrations to the deployed database |
| `npm run deploy` | Build and deploy the Worker |
| `npm run deploy:dry-run` | Build and validate bindings without deploying |

---

## 6. Configuration

### Secrets

Set as Worker secrets — never in `wrangler.jsonc`:

| Secret | Purpose |
| --- | --- |
| `DEVICE_SECRET` | Shared credential for hardware ingest |
| `ADMIN_TOKEN` | Bearer token for anatomy asset writes |
| `TOKEN_ENCRYPTION_KEY` | base64, 32 bytes. Seals provider tokens at rest and derives the call-token signing key |
| `RESEND_API_KEY` | Email alerts |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | SMS and voice alerts |
| `GOOGLE_HEALTH_CLIENT_SECRET` | Wearable OAuth |

### Non-secret variables

`ENVIRONMENT`, `ANATOMY_VERSION`, `MAX_ECG_SAMPLES`, `ALLOWED_ORIGINS`, `PUBLIC_BASE_URL`,
`CLERK_ISSUER`, `CLERK_JWKS_URL`, `GOOGLE_HEALTH_CLIENT_ID`, `GOOGLE_HEALTH_REDIRECT_URI`,
`ESCALATE_AFTER_MS`, and the per-channel caps `ALERT_EMAIL_HOURLY_CAP` / `ALERT_SMS_HOURLY_CAP` /
`ALERT_CALL_HOURLY_CAP`.

`PUBLIC_BASE_URL` is what makes an alert call interactive: Twilio fetches the call script from it
and posts the keypad result back. Without it, calls are one-shot.

Channel destinations and phone numbers are best set as **secrets** rather than variables, so they
do not enter version control.

---

## 7. Data model

D1 is the system of record. Migrations live in `worker/migrations/` and are applied in order.

```
patients ──┬─< device_connections >── devices
           ├─< sessions ──┬─< sensor_readings     (source: device|manual|simulation|wearable)
           │              ├─< heartbeats
           │              └─< ecg_batches
           ├─< baselines                  rolling per-device statistics
           ├─< alerts                     deviation alerts + acknowledgement state
           ├─< blockages                  per patient × vessel, manual|inferred
           ├─< perfusion_observations     signal-derived territory deficits
           ├─< reports                    frozen JSON snapshots
           ├─< health_connections         encrypted provider OAuth tokens
           └─< health_daily_metrics       one row per civil day, from a wearable

user_identities                            Clerk user -> opaque patient subject
oauth_states                               single-use OAuth handshake state
notification_log                           delivery audit, dedupe and rate limiting
anatomy_versions ──< anatomy_assets        R2 object registry + licence metadata
audit_log                                  security-relevant events
```

`patients` holds **no direct identifiers** — no name, no date of birth. A real deployment needs a
separate identity store joined by an opaque id. `user_identities` is the one row that joins a
pseudonym to an identity, and it is deliberately isolated.

### Retention

Retention is per table, because write volumes differ by orders of magnitude and because a report
must still read what it promised.

| Data | Window |
| --- | --- |
| `sensor_readings` (continuous) | 6 hours |
| `sensor_readings` (`source = 'wearable'`) | 30 days |
| `heartbeats` | 1 hour |
| `ecg_batches` | 30 minutes |
| `perfusion_observations` | 6 hours |
| Resolved alerts | 24 hours |
| `audit_log` | 7 days |
| `health_daily_metrics` | not pruned |
| `reports` | not pruned — a report is a frozen snapshot |

---

## 8. The physiological model

`src/lib/physiology` is a framework-free lumped-parameter model of the whole circulation. It may
not import React, three.js or any DOM API, which is what allows the Worker and the browser to share
one implementation and agree by construction.

- **100+ vessels** with authored lengths and calibres, and **44 terminal beds** across 27 organs.
- A solver that computes flow and pressure through the network for a given heart rate, stroke
  volume and set of stenoses.
- Lesion haemodynamics: resistance scaling, residual area, peak systolic velocity, velocity ratio
  and Reynolds number, calibrated to reproduce accepted severity bands.

The model is checked against published perfusion values. Representative agreement:

| Territory | Model | Literature |
| --- | --- | --- |
| Kidney | ~393 mL/100 g/min | ~400 |
| Brain | ~55 mL/100 g/min | ~52 |
| Heart | ~79 mL/100 g/min | ~80 |
| Resting muscle | ~3.1 mL/100 g/min | ~3 |

Stenosis behaviour on the left renal artery:

| Blockage | Flow remaining | Peak velocity |
| --- | --- | --- |
| 50 % (moderate) | 94 % | 142 cm/s |
| 70 % (severe) | 69 % | 290 cm/s |
| 90 % (critical) | 3 % | collapse |

The contralateral kidney compensates, rising from 99 % to 110 % as the blocked one fails. That
behaviour is not scripted; it falls out of the solver, and it is what happens in a patient.

Every constant carries its source in code. Constants live in `src/lib/physiology/reference.ts`.

---

## 9. Data ingest

```
ESP32 / sensor ──HTTPS──► Worker /ingest/* ──► D1 ──► Durable Object ──► WebSocket ──► 3D model
```

Hardware posts a normalised frame authenticated by `x-device-secret`. Every field is validated by
a Zod schema before it touches the database; nothing is trusted.

| Endpoint | Frame |
| --- | --- |
| `POST /ingest/vitals` | The normalised measurement frame (heart rate, SpO2, pressure, temperature, respiratory rate, perfusion index, PPG amplitude, pulse transit time, probe site, signal quality) |
| `POST /ingest/heartbeat` | One R-peak. This is what phase-locks the animation |
| `POST /ingest/ecg` | A batched raw trace |
| `POST /ingest/status` | Online/offline transitions |

Readings flow to D1 for history and out to the browser over a WebSocket held by a Durable Object
scoped to one patient. The model's heart beats from the patient's own R-peaks rather than a local
timer, so the animation cannot drift from the rhythm.

See [`docs/hardware-ingest.md`](docs/hardware-ingest.md).

---

## 10. Alerting

Three channels, chosen because each fails differently.

| Channel | Provider | Urgency | Contains |
| --- | --- | --- | --- |
| Email | Resend | The record | Full detail: value, baseline, z-score, patient, device |
| SMS | Twilio | Time-sensitive | Severity, patient, one-line message |
| Voice call | Twilio | Escalation | Spoken alert with the deviation and an explicit disclaimer |

**Severity routing.** `info` emails only. `medium` adds SMS. Only `high` places a call — a phone
that rings repeatedly stops reading as an alarm and becomes something the recipient silences.

**The call is a closed loop.** Twilio fetches the call script from a signed, expiring URL, plays the
alert, and collects a keypress through `<Gather>`:

```
placeCall ──► dial ──► GET /api/voice/<signed token>     (TwiML)
                          │  speaks the alert
                          │  <Gather numDigits="1"> "Press 1 to acknowledge"
                          ▼
                     POST /api/voice/<token>/ack
                          │  "1"  -> acknowledged_at set, caller recorded
                          │  else -> repeat once, then give up
                          ▼
              cron ──► escalateUnacknowledged()
                          claim, then re-notify
```

`alerts.acknowledged_at` is the only record that a *person*, not a system, took responsibility for
an alert. Silence escalates; acknowledgement stops it.

**Rate limits, three layers.** A 10-minute cooldown per `(patient, kind)`; an in-memory per-channel
window as a runaway-loop guard; and a durable per-channel hourly ceiling counted from
`notification_log` and shared by every isolate. The ceiling counts failed attempts too — the point
is to bound outbound provider calls, and a provider refusing everything still costs a request each
time.

The voice webhooks are the only routes with neither a Clerk session nor a device secret, because
Twilio can present neither. The signed token in the path *is* the credential; it names one alert
and expires. Its signing key is derived from `TOKEN_ENCRYPTION_KEY` under a fixed label rather than
reusing that key directly.

See [`docs/notifications.md`](docs/notifications.md).

---

## 11. Wearable integration

Fitbit and Pixel Watch data is pulled from the **Google Health API** — the modernised Fitbit Web
API, reached over Google OAuth 2.0. Health Connect is not usable here: it is an on-device Android
store with no server endpoint.

Read-only scopes only: activity and fitness, health metrics and measurements, sleep, and profile.

- Intraday samples (heart rate, SpO2) join `sensor_readings` under `source = 'wearable'`.
- Daily aggregates (resting heart rate, HRV, daily SpO2, respiratory rate, sleep stages, steps,
  active minutes) go to `health_daily_metrics`, one row per civil day, with the provider's exact
  payload retained so a mapping change can be replayed rather than re-queried.
- A cron pull runs at most once per connection per 15 minutes, and every write is idempotent.

Provider tokens are sealed together as a single AES-GCM blob under one IV — two columns would need
two IVs, and pairing one IV with two ciphertexts is a nonce reuse.

**Blood pressure is not yet exposed by the API**, so it stays null on wearable rows.

See [`docs/health-integration.md`](docs/health-integration.md).

---

## 12. ECG analysis

`worker/ecg/` stitches batched ECG windows and submits them for scoring; detections surface to the
console.

The offline pipeline is separate and does not run in production:

```
scripts/preprocess*.py ──► data/processed/ ──► model/ ──► model/models/ ──► worker/ecg/
  dataset preparation        tensors          training     exported           runtime scoring
                                                            artifacts
```

- **Dataset preparation** (`scripts/preprocess.py`, `scripts/preprocess_omi.py`) exports processed
  windows under `data/processed/`, with `scripts/eda.py` for exploratory analysis and
  `scripts/visualize_omi.py` for figures.
- **Training** (`model/cardio_ml/`) produces gradient-boosted trees, a 1-D CNN and a territory
  model, exported to checkpoints and ONNX under `model/models/`.
- **The runtime talks only to exported artifacts**, never to the training code. That boundary is
  what keeps a Python training environment out of the Worker's dependency graph.

`model/data/` and `model/models/` are git-ignored: the first is the MIT-BIH Arrhythmia Database,
third-party clinical data from PhysioNet, and the second is ~140 MB of checkpoints. Both are
reproducible from the pipeline; neither belongs in a clone.

---

## 13. Reports

A report is a **frozen snapshot**, not a live query. Everything the document shows is copied into
the row at generation time, so a report downloaded today still reads the same after retention has
pruned the underlying readings.

- Generated per patient over a 7, 30 or 90-day period.
- The 3D vascular capture is stored in R2 and inlined as a data URL on download, so the file opens
  standalone with no network.
- Every dataset carries its `source`, and the document states plainly whether it was built from
  hardware, from a wearable, or from simulation. A report containing simulated data is badged
  **CONTAINS SIMULATED DATA**, not **HARDWARE DATA**.
- Series with no rows report a count of zero rather than a zeroed average that would read like a
  measurement of nothing.

See [`docs/reports.md`](docs/reports.md).

---

## 14. Limitations and compliance

**OccluSense is not a diagnostic device.** It is a research and teaching platform. Detecting a real
blockage requires clinically validated measurement, imaging, and a professional's interpretation.
Signal-derived findings in this system are labelled *possible*, carry a confidence, and never claim
to be a diagnosis.

Known gaps, stated plainly:

- **`/api/patients/*` and `/api/reports/*` reads are not authenticated.** The Clerk middleware now
  exists, so closing this is applying it rather than building new machinery, but it is not done.
- **No user authentication on the hardware ingest path.** Ingest is authenticated by a single shared
  device secret, not per-device credentials.
- **No rate limiting on ingest.** A device — or an attacker — can write unbounded rows.
- **Vessel labels are not rendered in the 3D view.**
- **Obstruction is reported and changes flow, but the vessel does not yet visibly narrow.**
- **The heart is present as anatomy, not yet as a selectable object** with its own chambers and
  valves.
- **Scene performance needs instancing** before the mesh count grows further.
- **Alerting has not been exercised end to end against live providers** in this environment.

Compliance notes that matter before pointing this at a real person:

- Automated SMS and voice calls are regulated in most jurisdictions. In the US the TCPA requires
  prior express consent for automated calls and texts and mandates honouring STOP opt-outs
  immediately. Comparable regimes exist under GDPR and PECR.
- Never place clinical detail in an SMS, which is read on a lock screen.
- SMS into India additionally requires DLT registration of both the entity and the message template.

Anatomy attribution and licensing are recorded in
[`docs/anatomy-sources.md`](docs/anatomy-sources.md).

---

## 15. Verification

There is no unit-test framework. Verification is a set of runnable harnesses under `scratch/` that
exercise the deployed surface over HTTP.

| Harness | Covers |
| --- | --- |
| `scratch/smoke_backend.mjs` | Ingest, validation, reads, flow solving, blockages, sessions, anatomy/R2, WebSocket fan-out, security headers |
| `scratch/smoke_wearable.mjs` | Auth gating, OAuth state single-use, retention, the alert exemption, and the report's wearable section |
| `scratch/smoke_voice.mjs` | The call webhook, keypress acknowledgement, escalation, and call-token security |
| `scratch/smoke_limits.mjs` | The durable per-channel hourly ceiling |
| `scratch/cron_test.mjs` | The scheduled analysis pass |

Suites that drive the cron or the alert path must run against a Worker started with the providers
**blanked**, so a test cannot contact a real person:

```bash
npx wrangler dev --test-scheduled \
  --var ENVIRONMENT:development --var DEV_AUTH_BYPASS:true \
  --var RESEND_API_KEY: --var TWILIO_ACCOUNT_SID: --var TWILIO_AUTH_TOKEN: \
  --var TWILIO_FROM_NUMBER:

node scratch/smoke_backend.mjs
```

Static checks:

```bash
npm run typecheck    # both projects
npm run build        # typecheck, then build
```

---

## 16. Deployment

```bash
npx wrangler d1 create cardiosentinel          # then paste the id into wrangler.jsonc
npx wrangler r2 bucket create cardiosentinel-anatomy
npm run db:migrate
npx wrangler secret bulk secrets.json
npm run deploy
```

Set `PUBLIC_BASE_URL` to the deployment's origin and redeploy — that is what enables the
interactive call path.

`wrangler.jsonc` binds D1 (`DB`), R2 (`ANATOMY`), the static assets (`ASSETS`) and the
`PatientSession` Durable Object, and schedules the cron.

Notes:

- `wrangler dev` leaves a `workerd.exe` child behind when the parent is killed. If a port stays
  bound, find the PID with `netstat -ano | findstr :8787` and terminate it.
- The Worker and the SPA share an origin in production, so `ALLOWED_ORIGINS` stays empty. It exists
  only for the split local-dev setup.

See [`docs/cloudflare.md`](docs/cloudflare.md).

---

## 17. Documentation index

| Document | Contents |
| --- | --- |
| [`docs/architecture.md`](docs/architecture.md) | Full architecture assessment, technology inventory, and the roadmap's blockers |
| [`docs/hardware-ingest.md`](docs/hardware-ingest.md) | The device contract and the ingest surface |
| [`docs/notifications.md`](docs/notifications.md) | Alert channels, severity routing, acknowledgement, escalation, consent requirements |
| [`docs/health-integration.md`](docs/health-integration.md) | The wearable integration: scopes, storage tiers, provenance rules, compliance |
| [`docs/reports.md`](docs/reports.md) | Report generation, the frozen-snapshot model, and the document format |
| [`docs/anatomy-sources.md`](docs/anatomy-sources.md) | Every anatomical asset, its source, its licence and its attribution |
| [`docs/cloudflare.md`](docs/cloudflare.md) | Cloudflare bindings, local development and deployment |
| [`docs/local-demo.md`](docs/local-demo.md) | Starting and stopping the local ESP32, MQTT, Worker, model and web-app demo |
| `PROJECT_BRIEF.md` | The problem statement, the approach, and the state of the build |

---

## Licence and attribution

Anatomy derives from **BodyParts3D** (Database Center for Life Science, Japan), licensed
**CC BY-SA 2.1 JP**. Attribution is recorded in the assets themselves and in
[`docs/anatomy-sources.md`](docs/anatomy-sources.md). Share-alike is viral: derivatives carry the
same licence.
