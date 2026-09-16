import { Hono } from 'hono';
import type { Env } from '../env';
import {
  buildReportPayload,
  decodeImageDataUrl,
  getReport,
  listReports,
  renderReportHtml,
  type ReportKind,
  type ReportRow,
} from '../reports';

/**
 * Report endpoints.
 *
 * Mounted at `/api` rather than `/api/patients` because the resource spans both
 * shapes: reports are generated per patient, then addressed on their own once
 * they exist. A report is immutable, so there is deliberately no update or delete
 * verb — regenerating produces a new one, and the old one stays as it was issued.
 */

const KIND_TITLE: Record<ReportKind, string> = {
  cardiac: 'Cardiac monitoring report',
  perfusion: 'Perfusion report',
  summary: 'Patient summary',
};

const KINDS = Object.keys(KIND_TITLE) as ReportKind[];

/** Base64-encode in chunks: a single spread over a large array overflows the stack. */
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** Strip the frozen payload: the list view only needs the header fields. */
function summariseRow(row: ReportRow) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    generatedAt: row.generated_at,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    hasImage: row.image_key !== null,
  };
}

const reports = new Hono<{ Bindings: Env }>();

reports.get('/patients/:id/reports', async (c) => {
  const rows = await listReports(c.env, c.req.param('id'));
  return c.json({ reports: rows.map(summariseRow) });
});

reports.post('/patients/:id/reports', async (c) => {
  const patientId = c.req.param('id');

  let body: { kind?: string; periodDays?: number; image?: string } = {};
  try {
    body = await c.req.json();
  } catch {
    // An empty body is a valid request: fall back to the defaults below.
  }

  const kind: ReportKind = KINDS.includes(body.kind as ReportKind)
    ? (body.kind as ReportKind)
    : 'cardiac';

  const periodDays =
    typeof body.periodDays === 'number' && body.periodDays > 0 && body.periodDays <= 365
      ? Math.round(body.periodDays)
      : 7;

  const payload = await buildReportPayload(c.env, patientId, periodDays);
  if (!payload) return c.json({ error: 'unknown_patient' }, 404);

  const id = `rpt_${crypto.randomUUID().slice(0, 8)}`;
  let imageKey: string | null = null;

  if (typeof body.image === 'string' && body.image.length > 0) {
    const decoded = decodeImageDataUrl(body.image);
    if (decoded) {
      const extension = decoded.contentType === 'image/png' ? 'png' : 'jpg';
      imageKey = `reports/${id}.${extension}`;
      await c.env.ANATOMY.put(imageKey, decoded.bytes, {
        httpMetadata: { contentType: decoded.contentType },
      });
    }
  }

  payload.imageAttached = imageKey !== null;

  const title = `${KIND_TITLE[kind]} — ${payload.patient.displayCode}`;
  const row: ReportRow = {
    id,
    patient_id: patientId,
    kind,
    title,
    generated_at: payload.generatedAt,
    period_start: payload.period.start,
    period_end: payload.period.end,
    payload: JSON.stringify(payload),
    image_key: imageKey,
    created_by: null,
  };

  await c.env.DB.prepare(
    `INSERT INTO reports (id, patient_id, kind, title, generated_at, period_start, period_end, payload, image_key, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      row.id,
      row.patient_id,
      row.kind,
      row.title,
      row.generated_at,
      row.period_start,
      row.period_end,
      row.payload,
      row.image_key,
      row.created_by,
    )
    .run();

  return c.json({ report: summariseRow(row) }, 201);
});

reports.get('/reports/:reportId', async (c) => {
  const row = await getReport(c.env, c.req.param('reportId'));
  if (!row) return c.json({ error: 'unknown_report' }, 404);

  return c.json({
    report: summariseRow(row),
    payload: JSON.parse(row.payload),
  });
});

/**
 * The download.
 *
 * Served as an attachment with the image inlined, so the file opens straight from
 * disk with no network and nothing to resolve.
 */
reports.get('/reports/:reportId/download', async (c) => {
  const row = await getReport(c.env, c.req.param('reportId'));
  if (!row) return c.json({ error: 'unknown_report' }, 404);

  let inlineImage: string | null = null;
  if (row.image_key) {
    const object = await c.env.ANATOMY.get(row.image_key);
    if (object) {
      const bytes = new Uint8Array(await object.arrayBuffer());
      const contentType = object.httpMetadata?.contentType ?? 'image/jpeg';
      inlineImage = `data:${contentType};base64,${toBase64(bytes)}`;
    }
  }

  const filename = `${row.id}.html`;
  return new Response(renderReportHtml(row, inlineImage), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
});

reports.get('/reports/:reportId/image', async (c) => {
  const row = await getReport(c.env, c.req.param('reportId'));
  if (!row || !row.image_key) return c.json({ error: 'no_image' }, 404);

  const object = await c.env.ANATOMY.get(row.image_key);
  if (!object) return c.json({ error: 'no_image' }, 404);

  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType ?? 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
    },
  });
});

export default reports;
