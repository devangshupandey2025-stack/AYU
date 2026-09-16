# Cloudflare backend

Phase 1 of the roadmap: Wrangler + Hono + D1 + R2 + Durable Objects + Cron Triggers.

## Shape

```
                       ┌──────────────────────────── Cloudflare ────────────────────────────┐
  Browser ───HTTPS────►│  Worker (Hono)                                                      │
   │                   │   ├── /api/anatomy/*    → D1 registry + R2 objects                   │
   │                   │   ├── /api/patients/*   → D1, Durable Object, physiology solver     │
   │                   │   ├── /ingest/*         → D1 + Durable Object          ──► D1      │
   │                   │   └── *                 → ASSETS (built SPA)           ──► R2      │
   │                   └───────────────────────────────────────────────────────────────────┘
   └──WebSocket────────►  Durable Object  PatientSession  (hibernating)
                          cron */1 * * * *  → baselines, alerts, inference, retention
```

Everything is one Worker and one deploy. The API shares an origin with the SPA, so
there is no CORS in production and no second deployment to keep in sync.

## Bindings

| Binding | Type | Purpose |
|---|---|---|
| `DB` | D1 | Structured metadata and measurements |
| `ANATOMY` | R2 | Models, datasets, textures, simulation config |
| `ASSETS` | Assets | The built SPA in `./dist` |
| `PATIENT_SESSION` | Durable Object | Live state + WebSocket fan-out, one instance per patient |
| `ENVIRONMENT` | Var | Informational; surfaced on `/api/health` |
| `ANATOMY_VERSION` | Var | Version whose assets the API serves by default |
| `MAX_ECG_SAMPLES` | Var | Rejects oversized ECG batches |
| `ALLOWED_ORIGINS` | Var | CORS allow-list; empty in production |

**Durable Objects are used only where single-writer coordination is genuinely
required** — the live state and socket fan-out for one patient. Everything else is
stateless. Sockets use the hibernation API, so an idle patient costs nothing while a
browser stays connected.

## Secrets

Never in source, never in `wrangler.jsonc`:

```bash
wrangler secret put DEVICE_SECRET   # hardware ingest credential
wrangler secret put ADMIN_TOKEN     # anatomy asset upload credential
```

Locally they live in `.dev.vars` (git-ignored). Production values are set once per
Worker and are not readable back out.

Both comparisons are constant-time (`worker/auth.ts`).

## Local development

```bash
npm install
npm run db:migrate:local      # apply worker/migrations to the local D1
npm run dev:worker            # Hono API + assets on 127.0.0.1:8787
npm run dev                   # Vite SPA on 127.0.0.1:5173
```

`.dev.vars`:

```
DEVICE_SECRET=local-dev-secret
ADMIN_TOKEN=local-admin-token
ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173
```

Verification harnesses (they run against a live `wrangler dev`):

```bash
node scratch/smoke_backend.mjs http://127.0.0.1:8787 local-dev-secret local-admin-token
node scratch/cron_test.mjs     http://127.0.0.1:8787 local-dev-secret
```

The cron needs `wrangler dev --test-scheduled` and `GET /__scheduled?cron=*%2F1+*+*+*+*`.
The handler defers through `ctx.waitUntil`, so the endpoint returns *before* the pass
finishes — allow a moment before asserting.

**In practice that does not work with the pinned toolchain.** `wrangler dev
--test-scheduled` does not intercept `/__scheduled` (the request falls through to the
SPA fallback and returns `index.html`), and `/cdn-cgi/handler/scheduled` answers
`500 exception`. So use the admin route instead, which runs the same pass and awaits
it, so the response *is* the result:

```bash
curl -X POST "$BASE/api/admin/analysis-pass" -H "Authorization: Bearer $ADMIN_TOKEN"
# {"ok":true,"result":{"devices":7,"alerts":0,"inferred":0,"ecg":1,"pruned":0,"escalated":0}}
```

The `ecg` count is the number of ECG model detections raised on that pass.

## Production deployment

```bash
wrangler d1 create cardiosentinel          # once; paste the id into wrangler.jsonc
wrangler r2 bucket create cardiosentinel-anatomy   # once
npm run db:migrate                          # apply migrations to the remote D1
wrangler secret put DEVICE_SECRET           # once
wrangler secret put ADMIN_TOKEN             # once

npm run deploy:dry-run                      # verify it bundles with every binding
npm run deploy
```

`wrangler.jsonc` currently carries a placeholder `database_id`
(`00000000-...`). The deploy will not work until it is replaced with the id returned
by `wrangler d1 create`.

## Migrations

`worker/migrations/NNNN_name.sql`, applied in filename order. The migration files are
the single source of truth — there is deliberately no `schema.sql`, because two copies
of the same DDL always drift.

```
0001_core.sql     patients, devices, device_connections, sessions,
                  sensor_readings, heartbeats, ecg_batches,
                  baselines, alerts, blockages, perfusion_observations
0002_assets.sql   anatomy_versions, anatomy_assets, audit_log
```

## R2 layout

Objects are keyed by version so they can be cached immutably and replaced without
mutating history:

```
<anatomy-version>/<layer>/<region>/<name>.<ext>
e.g. authored-2026.09/arteries/thorax/aorta.glb
```

Upload and register in one call (the registry row is written *after* the object, so a
failed upload cannot leave a dangling reference):

```bash
curl -X PUT "$BASE/api/anatomy/assets/authored-2026.09/arteries/thorax/aorta.glb?layer=arteries&label=Aorta" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "content-type: model/gltf-binary" \
  --data-binary @aorta.glb
```

Served responses carry `cache-control: public, max-age=31536000, immutable`.

## Security posture

Implemented in Phase 1:

- Device secret on every `/ingest/*` route, compared in constant time.
- Admin bearer token on anatomy uploads.
- **Zod validation on every write path** — ranges, enums and cross-field rules; sensor
  input is never trusted.
- Identifier charset restricted, so ids cannot be used for path or key traversal.
- Security headers via Hono `secureHeaders`, with `X-Frame-Options: SAMEORIGIN`
  because the landing page frames `legacy.html` from the same origin.
- Audit log for privileged actions **and denials** — a run of denials is the signal.
- Error responses never include internals; detail goes to the Worker log.

Explicitly deferred, and required before real patient data:

- **User authentication and authorization.** Every `/api/patients/*` read is currently
  unauthenticated. This is the single largest gap and belongs to its own phase.
- Rate limiting.
- Per-patient access control.
- Encryption-at-rest policy and a PHI handling review — `patients` deliberately holds
  no direct identifiers today, and that constraint must be maintained or the
  compliance posture changes entirely.

## Two integration gotchas worth knowing

Both cost real debugging time; recording them so they are not rediscovered.

1. **Asset responses have immutable headers.** `env.ASSETS.fetch()` returns a response
   whose headers cannot be written to, and Hono's `secureHeaders` middleware writes to
   `c.res.headers` — so every asset path returned
   `500 Can't modify immutable headers`. Fixed by rebuilding the response over a
   `new Headers(response.headers)` in `app.notFound`.

2. **WebSocket upgrades bypass the middleware chain.** A `101` must not be
   header-post-processed, and the handshake requires exact headers. The stream path is
   matched in the top-level `fetch` and resolved straight to the Durable Object, before
   Hono is invoked.

## Bundle size

~941 KiB raw / ~161 KiB gzip, with Hono and Zod. Well inside the Workers limit. R2
keeps the 4 MB heart model out of the Worker and out of the critical path.
