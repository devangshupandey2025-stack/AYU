# Architecture assessment

Produced during Phase 0 inspection, before any restructuring. Everything below was
**verified against the working tree**, not assumed.

> **Update (wearable integration).** Three rows below are now out of date, and one
> finding has been partly closed. Authentication is no longer absent: Clerk is wired
> into the frontend, and `worker/clerk.ts` now verifies session JWTs locally against
> Clerk's JWKS. That new gate covers `/api/me` and `/api/integrations/*` only — the
> caveat in §4.4 still stands for every other read route. See
> `docs/health-integration.md` for the wearable integration and its schema.

---

## 1. Current architecture

Two frontends, two backends, one shared codebase — the result of a prototype that
grew rather than one that was designed.

```
                         ┌───────────────────────────────────────────┐
  index.html  ──────────►│  src/  React 19 + R3F SPA (Vite)          │
                         │    /            landing, heart explorer   │
                         │    /twin        cardiovascular twin       │
                         │    /dashboard   live monitoring           │
                         └───────────────┬───────────────────────────┘
                                         │ convex/react useQuery
                         ┌───────────────▼───────────────────────────┐
                         │  convex/   schema + queries + http ingest │
                         └───────────────▲───────────────────────────┘
                                         │ HTTP (secret header)
                         ┌───────────────┴───────────────────────────┐
                         │  backend/  Node: MQTT bridge + analysis   │
                         └───────────────▲───────────────────────────┘
                                         │ MQTT/TLS
                                    ESP32 / HiveMQ

  legacy.html ──────────► js/  imperative three.js heart (pre-React)  → models/*.glb
```

Plus a Cloudflare Worker (`worker/`) added in the previous session that serves the
SPA assets and a REST/WebSocket API for hardware ingest, with D1 and a Durable Object.

**Verified facts**

| Area | State |
|---|---|
| Frontend framework | React 19.2, React Router 7, Vite 8 (not Next.js) |
| 3D engine | three 0.185 + `@react-three/fiber` 9 + `@react-three/drei` 10 |
| Build tool | Vite 8 (rolldown), two HTML entries (`index.html`, `legacy.html`) |
| Package manager | npm, `package-lock.json`, `engines.node >= 22.12` |
| Backend A | Convex 1.45 — schema, queries, mutations, HTTP actions, cron |
| Backend B | `backend/` Node 22 — HiveMQ MQTT bridge + rule-based analysis |
| Backend C | `worker/` Cloudflare Worker — REST + WebSocket, D1, Durable Object |
| Database | Convex tables **and** D1 — two stores, no synchronisation |
| R2 | **present** — anatomy assets, report captures, synthesised alert audio |
| Authentication | Clerk on the frontend; **`worker/clerk.ts`** verifies session JWTs against Clerk's JWKS for `/api/me` and `/api/integrations/*`. No Clerk token reaches the hardware or report routes |
| Authorization | shared device secret on `/ingest/*`; admin bearer token on anatomy uploads; Clerk session on the per-user integration routes |
| Deployment | `wrangler.jsonc` — Worker + `./dist` assets, D1, DO, cron |
| Env strategy | `VITE_CONVEX_URL` hardcoded fallback in `src/main.tsx`; `.dev.vars` (git-ignored); `backend/.env` |
| Tests | none. Verification is ad-hoc scripts in `scratch/` |
| CI | none |
| Docs | `README.md` is a single line. `docs/audit/` holds asset inventories. |

---

## 2. Technology stack

**Keep:** React 19, React Router, Vite, three.js, R3F, drei, TypeScript 7, Cloudflare
Workers/D1/Durable Objects, Wrangler 4.95, Convex (for the existing dashboard).

**Add:** Hono (API framework), Zod (input validation), R2 (large assets).

**Migrate to R2:** the 4 MB GLB currently ships inside `dist/` as a static asset, so
every page load pulls it through the same path as the HTML. R2 + cache headers is the
right home for it (brief §Phase 1, §Phase 14).

---

## 3. What can be reused

| Asset | Verdict |
|---|---|
| `src/components/heart/**` | **Reuse.** Production-quality R3F heart: 4 chambers, kinematic hierarchy, rim shader, scroll choreography, phase-locked beating. |
| `src/components/twin/**` | **Reuse as the vascular rendering core.** Per-vertex baked pulse timing means 113 vessels render in 4 draw calls. Directly extensible to the full body. |
| `src/lib/physiology/**` | **Reuse and extend.** 113 vessels, 44 authored beds, 27 organs, lumped-parameter solver with a cited reference set. Framework-free, so Worker and browser share one implementation. |
| `src/hooks/useCardiacRhythm.tsx` | **Reuse.** Phase-locks animation to real R-peaks with a physiological fallback. |
| `worker/` | **Reuse, restructure onto Hono.** |
| `convex/` | **Reuse, freeze.** Keeps `/dashboard` alive; no new features. |
| `js/`, `legacy.html` | **Keep.** Referenced by `vite.config.ts` build inputs and `?heartRenderer=legacy`. |
| `scratch/*.mjs` | **Keep as the test harness seed.** |

---

## 4. What needs to change

1. **Router → Hono.** `worker/router.ts` is a hand-rolled 80-line router. The brief
   specifies Hono; it brings middleware, typed context and validation integration.
2. **No R2.** Add the binding and an asset API.
3. **No validation.** Ingest currently does manual coercion. Switch to Zod schemas.
4. **Auth.** Clerk is now wired into the frontend and verified server-side for
   `/api/me` and `/api/integrations/*` (`worker/clerk.ts`). **Every other `/api/*` read
   endpoint is still public, including patient vitals.** That gap is unchanged and must
   be closed before real patient data exists (brief §Phase 16); the wearable
   integration raises its urgency because D1 now holds measurements tied to a real
   person's Google account.
5. **No rate limiting.** A device — or an attacker — can write unbounded rows.
6. **Schema is measurement-only.** No `patients`, `sessions`, `device_connections`,
   `blockages` history or asset registry.
7. **No CI, no tests, no lint.** Only `tsc`.
8. **`main.tsx` hardcodes a Convex URL fallback** rather than failing loudly.

---

## 5. Proposed Cloudflare architecture

```
                    ┌───────────── Cloudflare ──────────────┐
  Browser ──HTTPS──►│  Worker (Hono)                        │
   │                │   ├─ /api/anatomy     → R2 (via cache)│
   │                │   ├─ /api/simulation  → D1             │
   │                │   ├─ /api/sensors     → D1             │
   │                │   ├─ /api/stream      → Durable Object │
   │                │   ├─ /api/me          → D1 (Clerk)     │
   │                │   ├─ /api/integrations→ D1 (Clerk)     │
   │                │   ├─ /ingest/*        → D1 + DO        │──► D1
   │                │   └─ *                → ASSETS (SPA)   │
   │                └───────────────────────────────────────┘──► R2
   └──WS────────────►  Durable Object  PatientSession (hibernating)
                       cron */1 * * * *  → baselines, alerts, retention, wearable sync

  Google Health API ──OAuth 2.0──► /api/integrations/google-health/callback ──► D1
```

Durable Objects stay scoped to what genuinely needs single-writer coordination: the
live state and WebSocket fan-out for one patient. Everything else is stateless.

R2 holds models, processed anatomical datasets, textures and simulation config
(brief: "Do not put huge 3D assets directly inside D1").

---

## 6. Proposed database schema

Designed relationally. **Not** one table per noun in the brief — `organs`,
`blood_vessels` and `vessel_segments` are deliberately *not* D1 tables; see §8.

```
patients ──┬─< device_connections >── devices
           ├─< sessions ──┬─< sensor_readings   (source: device|manual|simulation|wearable)
           │              ├─< heartbeats
           │              └─< ecg_batches
           ├─< baselines                 (derived, 1 row/device)
           ├─< alerts                    (derived)
           ├─< blockages                 (per patient × vessel, manual|inferred)
           ├─< perfusion_observations    (derived)
           ├─< reports                   (frozen JSON snapshot)
           ├─< health_connections        (encrypted OAuth tokens, per provider)
           └─< health_daily_metrics      (one row per civil day, from a wearable)

user_identities                          (Clerk user → opaque patient subject)
oauth_states                             (single-use OAuth handshake state)
notification_log                         (cross-isolate delivery dedupe + audit)
anatomy_versions ──< anatomy_assets      (R2 object registry + licence metadata)
audit_log                                (security-relevant events)
```

Design choices worth stating:

- **`sessions` is the spine.** Every measurement hangs off a session, so a patient's
  history is a time series of sessions and the model can be replayed. This is the
  `patient → session → readings → state → simulation` chain the brief asks for.
- **`device_connections` is separate from `devices`.** A device is an asset; a
  connection is an interval. One device can serve several patients over time, and that
  history must survive reassignment.
- **Measurements are typed columns, not key/value.** `sensor_readings` carries
  nullable columns per measurement. A `metric_name/value` EAV table looks flexible but
  destroys query plans and type safety; adding a column is a migration either way.
- **`blockages` keeps `source`.** A clinician's override and a signal-derived
  suspicion are different claims about the world and must never be conflated.
- **Retention is per table** (`heartbeats` 1 h, `ecg_batches` 30 min, `sensor_readings`
  6 h, resolved alerts 24 h) because their write volumes differ by orders of magnitude.
  Synced wearable rows are the exception within `sensor_readings`: they are held for
  **30 days**, because they are the only copy of a watch's history and a 30-day report
  has to be able to read them.
- **Wearable data is a second tier, not a second source.** Intraday samples join
  `sensor_readings` under `source = 'wearable'`; device-computed daily aggregates get
  their own table. A daily resting heart rate is not a measurement at an instant and
  must not be averaged into a rolling baseline as though it were. It also never reaches
  the live socket and never raises an acute alert — see `docs/health-integration.md`.

---

## 7. Proposed 3D architecture

Four concerns, kept apart so they can advance independently:

```
  anatomy data (versioned, R2)      ← reference geometry + graph, no rendering concerns
        ↓
  physiology model (pure TS)        ← flow, pressure, resistance, stenoses; no three.js
        ↓
  scene graph (R3F)                 ← LOD, instancing, layers, picking
        ↓
  presentation (React DOM)          ← HUD, inspector, timeline, controls
```

The physiology layer is already framework-free and shared by Worker and browser, which
is what keeps the numbers on screen identical to the numbers the API returns.

**Layer stack** (brief §Phase 5): skin → muscle → skeleton → organs → arteries → veins
→ microvasculature, each independently toggleable, with isolate, isolate-and-clip,
transparency and peel-away.

**Multiscale vessel representation** (brief §Phase 7) — and the honesty constraint:

| Scale | Method | Claim |
|---|---|---|
| Large vessels (aorta → named branches) | Real tube geometry from authored centrelines | Anatomically *shaped*, not scan-derived |
| Medium vessels | Same, lower tessellation | Same |
| Small vessels / arterioles | Procedural branching from seeded skeletons | **Explicitly schematic** |
| Capillary beds | Density / flow-field volume, GPU points | **Explicitly schematic** — "not to scale" |

Capillaries are ~5–10 µm and number in the billions. Rendering them individually is
both impossible and misleading, so they are represented as a perfused *volume* with a
density field. This will be labelled in the UI, not just in docs.

---

## 8. Anatomy / data strategy

### Findings that need a decision

**(a) `models/VH_M_Heart.glb` has no provenance and no licence.** Verified: the glTF
`asset` block contains only `version` and `generator`; there is no `copyright` field,
no licence string anywhere in the binary, and no attribution record in the repository.
The mesh names carry a `VH_M_` prefix (Visible Human, Male) and the extras carry
UBERON ontology IDs, which points at a Visible Human–derived dataset — but *which* one,
and under what terms, is unrecorded.

The NLM Visible Human Project data is public domain. That does **not** make this file
public domain: a third party's mesh extraction and retopology is a derivative work with
its own authorship. **Until the source is traced or the asset is replaced, this file
should not be shipped in anything public.** Flagged, not silently carried forward.

**(b) The viable open sources are share-alike.** BodyParts3D (5 000+ structures, FMA
concepts) is **CC BY-SA 2.1 Japan**. Z-Anatomy is a modern TA2-organised derivative of
it, inheriting the same licence. Share-alike is *viral*: derivatives must carry the same
licence. If the project is intended to be closed-source or commercially licensed, this
is a blocking constraint that needs a decision now rather than after the geometry is
embedded.

**Recommendation:** trace or replace `VH_M_Heart.glb`; adopt BodyParts3D/Z-Anatomy for
whole-body anatomy with the licence consequence accepted explicitly; keep authored
centrelines for the *vascular graph* (they come from published anatomy references, which
is legitimate and independently checkable) and keep them distinguishable in the data
model from imported scan-derived geometry.

Full source/licence/attribution table: `docs/anatomy-sources.md`.

### Authoring versus importing

The current vascular graph is authored centrelines in anatomical space, calibrated
against published calibres and flow distributions. That is a defensible, inspectable
approach with a real limitation: it is *idealised* anatomy, not a specific human. It
will be labelled as such. Scan-derived geometry from an open dataset is the upgrade
path, and the data model must be able to hold both without a rewrite — hence
`anatomy_versions` with a `kind` of `authored` | `derived`.

---

## 9. Hardware ingestion architecture

Current state is a device secret plus manual coercion — i.e. a device *contract*, not
an abstraction. The brief asks for adapters, so:

```
ESP32 ─┐
BLE ───┼─► adapter (normalise + validate + units) ─► POST /ingest/:profile
Serial ┘                                              │
                                                      ▼
                              Zod schema per profile ─► D1 (sensor_readings)
                                                      └► Durable Object ─► WS
```

An adapter is a declarative descriptor: measurement names, units, expected ranges and
sample rates. Adding BLE or serial means adding a descriptor, not editing the
simulator. **Missing readings stay missing** — the simulator falls back to a
population default and *marks that output as modelled*, never silently substituting a
number for a measurement.

---

## 10. Implementation roadmap

The brief's ordering, with the dependency that actually gates each phase.

| # | Phase | Gate / note |
|---|---|---|
| 1 | Cloudflare backend: Wrangler + Hono + D1 + R2 | **← current** |
| 2 | Backend data model | Needs (a)/(b) above only for the asset registry |
| 3 | 3D scene architecture (LOD, layers, picking) | Independent of anatomy source |
| 4 | Human model | **Blocked** on the licence decision |
| 5 | Heart | Reuses existing heart; needs vessel graph in R2 |
| 6–7 | Vessels, organs, flow | Reuses `src/lib/physiology` + twin renderer |
| 8–9 | Physiological + blockage simulation | Solver already exists and is verified |
| 10–11 | Hardware adapter, live ingest | Adapter layer, then wire to `/twin` |
| 12 | Performance | Instancing/LOD/Draco before anatomy detail increases |
| 13 | Tests + docs | `scratch/` harnesses become real tests |

**Two blockers to resolve before Phase 4**, neither of them technical: the licence of
the existing heart asset, and whether share-alike is acceptable for the whole-body
anatomy.

---

## Verification performed in this inspection

- Tracked-file inventory and dirty-tree state via `git ls-files` / `git status`.
- GLB header parsed: 1 scene, 18 nodes, 14 meshes, 1 material, **0 images, 0 textures,
  0 animations** — the heart is untextured flat-shaded geometry, which matters for the
  "realistic" goal.
- No licence/copyright string present in the GLB binary.
- Grep for authentication primitives across `src/`, `worker/`, `convex/`: **no matches**.
- Licence research on NLM VHP, BodyParts3D and Z-Anatomy (sources in
  `docs/anatomy-sources.md`).
