# Wearable integration (Google Health API)

How a smartwatch's data gets into OccluSense, what it is allowed to influence, and
what has to be true before it is pointed at a real person.

Implementation: `worker/health/*`, `worker/routes/integrations.ts`, `worker/clerk.ts`.
UI: `src/pages/IntegrationsPage.tsx`. Schema: `worker/migrations/0004_google_health.sql`.

---

## 1. Which Google API, and why

Three candidates, two of them dead ends:

| Option | Verdict |
|---|---|
| **Health Connect** | **Ruled out.** An on-device Android store with no server endpoint. A web app cannot read it; it would need a native Android companion app shipped first. |
| **Fitbit Web API** | **Ruled out.** Turned down in September 2026. Building on it now buys a migration. |
| **Google Health API** | **Target.** The Fitbit Web API rebuilt on Google's infrastructure: cloud REST over Google OAuth 2.0, `health.googleapis.com/v4`, reconciled multi-device streams, webhooks. |

It covers Fitbit trackers and Pixel Watch — the devices whose data Google actually
serves. It is **not** a general wearable platform: a Samsung or Garmin watch does not
appear here unless its data has been synced into Google's ecosystem.

The provider boundary is `worker/health/googleHealth.ts`. Every Google-specific path,
scope string and field name lives in that one file, because Google states the API is
actively evolving.

## 2. What is read

Read-only scopes, and only what is displayed:

| Scope | Used for |
|---|---|
| `...googlehealth.health_metrics_and_measurements.readonly` | Heart rate, heart rate variability, oxygen saturation, respiratory rate, resting heart rate |
| `...googlehealth.activity_and_fitness.readonly` | Steps, active minutes |
| `...googlehealth.sleep.readonly` | Sleep sessions and stages |
| `...googlehealth.profile.readonly` | Resolving the account through `getIdentity` |

No write scope is requested. This integration only reads.

**Blood pressure is not available.** Google lists it under its Q3 2026 roadmap, so
`systolic_mmhg` and `diastolic_mmhg` stay NULL for wearable rows. That is the one
cardiovascular measurement the platform's model would most like and cannot yet have.

## 3. How the data flows

```
  /integrations  ──► GET /api/integrations/google-health/connect
                          │  mints a single-use state row
                          ▼
  Google consent screen ──► GET /api/integrations/google-health/callback?code&state
                          │  exchange → encrypt → getIdentity → link → patient
                          ▼
  cron */1 * * * *  ──► runHealthSyncPass   (each connection at most every 15 min)
                          │
        ┌─────────────────┴──────────────────┐
        ▼                                    ▼
  sensor_readings                       health_daily_metrics
  source = 'wearable'                   one row per civil day
  (intraday heart rate)                 (resting HR, HRV, SpO2, sleep, steps…)
        │                                    │
        └─────────────────┬──────────────────┘
                          ▼
             /integrations panel + report document
```

The sync is a **pull on a cron**, not a webhook. Webhooks would be fresher, but they
need a public subscriber endpoint and lifecycle management for a benefit that a
15-minute pull already covers. This is the first thing to change if freshness matters.

## 4. Two storage tiers, deliberately

**Intraday samples** join `sensor_readings` as one more `source` value. They inherit
the patient/time keying, the history endpoint and the provenance tallies for free.

**Daily aggregates** get their own table, `health_daily_metrics`, one row per patient
per civil day. They are a different kind of fact: a resting heart rate is a value the
device *computed over a day*, not a measurement taken at an instant. Folding them into
`sensor_readings` would make the baseline maths treat a daily resting rate as one more
sample in a rolling window, which it is not.

The table uses typed nullable columns rather than `metric_name`/`metric_value`, for
the reason `0001_core.sql` already gives: an EAV table wrecks query plans and type
safety, and adding a measurement is a migration either way.

Every daily row also stores `raw` — the exact provider payload it was derived from.
The mapping in `DAILY_TYPES` reads documented key names where they are known, and the
raw copy means a mismatch is visible immediately and can be corrected without a
schema change or a re-query.

## 5. Provenance rules — the part that matters

The platform's central discipline is that measured, modelled and simulated numbers are
never blurred. Wearable data enters under three constraints:

1. **`source = 'wearable'`**, a distinct value from `device`, `manual` and
   `simulation`. The report's provenance table spells it "Wearable (synced)" and the
   badge becomes `HARDWARE + WEARABLE DATA`.
2. **It never reaches the live view.** Wearable data is not written to `LiveState` and
   is not published to the patient Durable Object. A watch's bucketed interval cannot
   phase-lock the heart animation the way an R-peak stream does, and mixing the two in
   one socket would erase the distinction the monitoring page is built around.
3. **It never raises an acute alert.** `analyseDevice` returns early for a device whose
   `kind` is `wearable`, before the 20-second liveness check. A watch syncing every few
   minutes would otherwise be "offline" on every pass — emailing, texting and phoning
   about a device that is working exactly as designed. The 120-second window with its
   ten-sample floor would never fill for a watch anyway, so no deviation alert or
   perfusion inference is lost by this.

The consequence, stated plainly: **wearable data is reported and retained, but it does
not drive alerting or the live model.** Only the continuous first-party trace does. A
bucket is not a trace.

## 6. Identity and authorisation

`worker/auth.ts` knows only shared secrets, which cannot express "this request belongs
to this user". So:

- **`worker/clerk.ts`** verifies Clerk session JWTs locally against Clerk's JWKS with
  WebCrypto RS256. No per-request round trip, and no Clerk secret key in the Worker.
  The key set is cached per isolate for an hour, with a refetch when an unknown `kid`
  appears so a rotation does not lock everyone out.
- **`user_identities`** maps a Clerk user to an opaque patient subject, minted on first
  connection as `sub_<uuid>`. The patient id is not derived from the Clerk id, so the
  health record is not addressable by an identity-provider identifier.
- **`requireClerk()`** gates every integration route. Denials are written to
  `audit_log` with `actor: 'user:<id>'` — a shape the schema has always declared and
  nothing previously wrote.

**The OAuth callback is the one unauthenticated route.** It is a browser redirect from
Google and carries no Clerk token, so its authorisation is the `oauth_states` row:
single-use, consumed with a conditional `UPDATE ... WHERE used_at IS NULL` so two
racing redirects cannot both win, and rejected after ten minutes.

## 7. Token storage

Access and refresh tokens are sealed together as one AES-GCM blob under a single IV,
encrypted with `TOKEN_ENCRYPTION_KEY`.

They are sealed *together* rather than as two columns for a specific reason: two
columns need two IVs, and pairing one IV with two ciphertexts is a nonce reuse, which
breaks GCM outright. Sealing them as one blob also means a refresh that returns no new
refresh token cannot orphan the existing one.

A rotated key surfaces as `unsealTokens` returning null, which marks the connection as
needing reconnection. It does not throw, because a key rotation must not take down the
cron pass that every other connection shares.

## 8. Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/me` | Clerk | caller's user id, patient, connections |
| GET | `/api/integrations` | Clerk | list connections |
| GET | `/api/integrations/google-health/connect` | Clerk | mint state, return the consent URL |
| GET | `/api/integrations/google-health/callback` | state row | complete the flow, redirect back |
| POST | `/api/integrations/google-health/sync` | Clerk | force a sync |
| GET | `/api/integrations/google-health/daily` | Clerk | daily metrics for the panel |
| DELETE | `/api/integrations/google-health` | Clerk | revoke upstream, close the interval |

## 9. Retention

| Data | Window | Why |
|---|---|---|
| `sensor_readings` where `source = 'wearable'` | **30 days** | The only copy of a watch's intraday history |
| `sensor_readings` otherwise | 6 hours | Unchanged: an acute trace, high volume |
| `health_daily_metrics` | **not pruned** | Small, aggregate, and the long-lived record that makes a 90-day report meaningful |

The prune statement in `worker/analysis.ts` is split by provenance for this reason. The
original single 6-hour delete would have removed everything a watch syncs, and the
report UI's 7/30/90-day periods would have read `count: 0` almost everywhere.

## 10. Configuration

Non-secret, in `wrangler.jsonc` vars or `.dev.vars`: `GOOGLE_HEALTH_CLIENT_ID`,
`GOOGLE_HEALTH_REDIRECT_URI`, `GOOGLE_HEALTH_BASE_URL`, `CLERK_ISSUER`,
`CLERK_JWKS_URL`, `DEV_AUTH_BYPASS`.

Secrets — never in `wrangler.jsonc`:

```bash
wrangler secret put GOOGLE_HEALTH_CLIENT_SECRET
wrangler secret put TOKEN_ENCRYPTION_KEY     # openssl rand -base64 32
```

`DEV_AUTH_BYPASS` trusts an `x-dev-user` header instead of a signed token. It requires
`ENVIRONMENT === 'development'` **as well as** the flag, and the flag ships as `false`,
so production cannot enable it by omission. It exists so the smoke test can exercise
the authenticated routes.

`GOOGLE_HEALTH_BASE_URL` exists so the smoke test can point the provider module at a
local stub; it defaults to `https://health.googleapis.com`.

## 11. What is implemented, and what is not

**Implemented and typechecked**

- OAuth 2.0 consent, callback, single-use state, token encryption and refresh
- Clerk JWT verification with JWKS caching and rotation handling
- Cron pull with a per-connection interval gate and idempotent rewrites
- Out-of-band revoke on disconnect

**Not implemented — these are requirements, not oversights**

- **Never run against the real API.** No Google Cloud project or credentials were
  supplied, so no request has been made to `health.googleapis.com`. The response
  mapping is written against the published documentation; the `raw` column exists
  precisely so a mismatch is diagnosable. **This is the one thing that proves the
  integration works, and it has not been done.**
- **Webhooks.** Pull only.
- **Historical backfill.** The first sync pulls 24 hours of intraday and 7 days of
  daily metrics. Google's advice (hot 7–14 day load, deferred cold backfill) is
  followed in spirit but there is no background backfill queue.
- **The existing public read routes.** `/api/patients/*` and `/api/reports/*` still
  have no auth middleware, as `docs/architecture.md` has flagged since Phase 0. This
  integration adds per-user data without closing that, which raises the urgency rather
  than changing the problem. Closing it needs a decision about the ESP32 flow.
- **A user-visible "reconnect required" state.** A rotated key or a revoked grant is
  recorded in `last_sync_error` and shown on the panel, but there is no proactive
  nudge.

## 12. Compliance — read before enabling

- **Every Google Health scope is Restricted.** Public launch requires Google's OAuth
  verification with a third-party security review, and a published privacy policy and
  terms of service. Until that clears, the app is capped at 100 allowlisted test users
  in "Testing" mode.
- **This is health data.** The database now holds measurements tied to a real person's
  Google account. `patients` was designed to hold no direct identifiers, and that
  still holds — but `user_identities` is the row that joins a pseudonym to an
  identity, and it changes the compliance posture of the database as a whole.
- **Retention is a promise, not just a bound.** The 30-day intraday window and the
  unbounded daily table should be reflected in whatever the privacy policy states.
- **Revocation must actually work.** Disconnect revokes upstream at Google *and*
  closes the row locally, so a provider outage cannot leave a connection the user
  believes they removed.

## 13. Non-diagnostic framing

Wearable figures are consumer-device estimates. A resting heart rate from a wrist
optical sensor is not a clinical measurement, and it is labelled as synced wearable
data everywhere it appears — including in the report document, in its own section,
with the note that these are device-computed daily aggregates rather than continuous
measurements.

Nothing here is a diagnosis, and the integration does not change that.
