# Reports

Reports are generated and stored in **Convex**. There is no D1 involvement: the
report tables, the aggregation, the document, and the capture storage all live in
the Convex deployment alongside the device data they are drawn from.

## Why Convex rather than D1

Reports aggregate over readings that already live in Convex — `heartRate`,
`heartbeats`, `alerts`, `baselines`, `liveDeviceState`. Building them in D1 would
mean either duplicating ingestion into a second store or querying Convex from the
Worker and reassembling the result there. Keeping the aggregation next to the data
means one query path and no second copy to drift.

## Origins

Convex serves two origins and reports touch both:

| Origin | Serves | Used for |
|---|---|---|
| `<deployment>.convex.cloud` | queries, mutations, realtime | the app's `ConvexReactClient` |
| `<deployment>.convex.site` | HTTP actions | report create / list / download / image |

The client derives the site origin from `VITE_CONVEX_URL` by swapping
`.convex.cloud` → `.convex.site`, and `VITE_CONVEX_SITE_URL` overrides that if a
deployment ever needs them separate.

## Routes

All four are Convex HTTP actions, registered on a `/api/` prefix in
`convex/http.ts`. Convex's router matches literal paths and prefixes only — it has
**no path parameters** — so the handler parses the pathname itself. The URLs are
byte-identical to the D1 Worker routes they replaced, which is why the reports page
needed no change when the backend moved.

| Method | Path | Result |
|---|---|---|
| `GET` | `/api/patients/:patientId/reports` | `{ reports: ReportSummary[] }` |
| `POST` | `/api/patients/:patientId/reports` | `{ report: ReportSummary }` |
| `GET` | `/api/reports/:reportId/download` | the document, as HTML |
| `GET` | `/api/reports/:reportId/image` | the stored capture |

## A report is a snapshot, not a view

Everything a report states is copied into the `reports` row at issue time. This is
deliberate: a report is a record of what was known when it was issued, so pruning
the readings it was drawn from must not silently change what it says. Re-deriving
a past report from current data would make it a different document that happens to
share an id.

Consequently the `content` field is a fully spelled-out validator rather than
`v.any()`. A malformed report is rejected at write time instead of surfacing as an
`undefined` field halfway down a rendered document.

## Absent data is reported as absent

Every statistic is nullable, and a period with no readings yields `null` — never
`0`. A mean heart rate of `0` would render as a flatline, which is a fabricated
clinical finding. "No readings were recorded in this period" is true, useful, and
what the document prints instead.

The same reasoning covers the rest:

- Readings that the firmware flagged as an invalid R–R interval are excluded from
  rhythm statistics. An invalid interval is a missed or spurious R-peak, not a
  slightly-wrong measurement, and averaging it in would invent a rhythm.
- Periods with fewer than 30 readings say so, because an average over a handful of
  samples is not a representative average.
- A last reading older than 24 hours is called out as possibly-offline.
- Per-device read ceilings (`MAX_READINGS_PER_DEVICE` et al.) exist because a
  mutation reads in a single transaction; when a ceiling is hit, `coverage.truncated`
  is set and the document states that the statistics cover only the most recent
  samples.

These appear verbatim in the document's **Data-quality notes** section.

## The document

`convex/reportDocument.ts` renders a self-contained HTML file — no scripts, no
external assets beyond the capture — so a saved copy renders identically offline.
It is HTML rather than PDF so there is no rendering dependency in the runtime; the
browser's print-to-PDF produces a PDF from exactly this markup, and the print
stylesheet is set up for it.

The document carries a fixed banner stating that it summarises recorded device data
and is not a diagnosis, and a footer stating the values were fixed at issue time.

## Captures

The 3D vascular capture is posted as a data URL, decoded, and stored in Convex file
storage; only the storage id is kept on the report row. Captures above 4 MB are
rejected, and an unusable capture is dropped rather than failing the request — the
numbers are the report, and losing them because a render failed would be worse.

## Known gap: authorisation

The report endpoints are **not** behind `x-device-secret`, because that secret
authenticates hardware and a report is requested by a person. They are also not yet
behind a session check, so **any caller who knows a patient id can read that
patient's reports.** Ingest endpoints are unaffected.

This needs to be closed before any real patient data is loaded. The options are a
Clerk JWT verified in the HTTP action, or moving report reads behind authenticated
Convex queries called from the client, which would let Convex's own auth handle it.
The second is the better fit and is the intended direction.

## Deploying

The schema and functions must be pushed, which also regenerates
`convex/_generated/api.d.ts`:

```bash
npx convex dev
```

`convex/_generated/api.d.ts` is committed, so if it is not regenerated the
`api.reports` reference in `convex/http.ts` will not typecheck. It was hand-updated
to include the `reports` module for exactly that reason; `npx convex dev` will
produce the same entry.
