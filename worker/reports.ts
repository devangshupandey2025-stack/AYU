import type { Env } from './env';

/**
 * Report generation.
 *
 * A report is a frozen snapshot, not a view. Everything the document shows is
 * copied into the row at generation time, so a report downloaded today still
 * reads the same after retention has pruned the underlying readings. The only
 * thing fetched back is the 3D capture, which lives in R2 because a base64 image
 * would blow past D1's statement size limit.
 *
 * Provenance is not decoration here. Every dataset carries its `source`, and the
 * document states plainly whether it was built from hardware or from simulation.
 * A report that quietly blurred those two would be worse than no report.
 */

const DEFAULT_PERIOD_DAYS = 7;
const MAX_READINGS = 20000;
const MAX_ALERTS = 100;

export type ReportKind = 'cardiac' | 'perfusion' | 'summary';

export interface VitalSummary {
  label: string;
  unit: string;
  count: number;
  mean: number | null;
  min: number | null;
  max: number | null;
  latest: number | null;
}

/**
 * One civil day of wearable aggregates.
 *
 * Daily figures are kept apart from the intraday `vitals` summaries on purpose: a
 * resting heart rate is a computed daily value, not a measurement at an instant,
 * and averaging it together with continuous readings would produce a number that
 * describes neither.
 */
export interface WearableDay {
  date: string;
  restingHr: number | null;
  hrvRmssdMs: number | null;
  spo2AvgPercent: number | null;
  respiratoryRateAvg: number | null;
  sleepMinutesAsleep: number | null;
  steps: number | null;
  activeMinutes: number | null;
}

export interface WearableSummary {
  connected: boolean;
  deviceLabel: string | null;
  lastSyncMs: number | null;
  /** How many days in the period carry at least one wearable metric. */
  days: number;
  daily: WearableDay[];
  vitals: VitalSummary[];
}

export interface ReportPayload {
  patient: {
    id: string;
    displayCode: string;
    label: string | null;
    birthYear: number | null;
    sex: string | null;
    heightCm: number | null;
    weightKg: number | null;
  };
  device: { deviceId: string; label: string | null; kind: string; lastSeenMs: number } | null;
  period: { start: number; end: number; days: number };
  vitals: VitalSummary[];
  /** How many readings came from each source, so provenance can be stated. */
  sources: Record<string, number>;
  coverage: { readings: number; spanHours: number | null };
  alerts: Array<{
    kind: string;
    severity: string;
    message: string;
    value: number | null;
    baseline: number | null;
    zScore: number | null;
    ts: number;
    resolved: boolean;
  }>;
  blockages: Array<{
    vesselId: string;
    vesselName: string;
    blockagePercent: number;
    severity: string | null;
    source: string;
    confidence: number | null;
    note: string | null;
  }>;
  perfusion: Array<{ territory: string; deficit: number; confidence: number | null; rationale: string | null; ts: number }>;
  /**
   * Synced wearable data, when the patient has a connection.
   *
   * Optional because a report is a frozen snapshot: rows generated before this
   * existed carry a payload with no `wearable` key, and are deliberately not
   * rewritten.
   */
  wearable?: WearableSummary;
  generatedAt: number;
  imageAttached: boolean;
}

/** Escape anything that came from the database before it enters the document. */
function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function round(value: number, places = 1): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function summarise(label: string, unit: string, values: Array<number | null>): VitalSummary {
  const present = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (present.length === 0) {
    return { label, unit, count: 0, mean: null, min: null, max: null, latest: null };
  }

  const total = present.reduce((sum, v) => sum + v, 0);
  return {
    label,
    unit,
    count: present.length,
    mean: round(total / present.length),
    min: round(Math.min(...present)),
    max: round(Math.max(...present)),
    latest: round(present[present.length - 1]),
  };
}

/** Human name for a vessel id, falling back to the id itself. */
function humaniseVessel(vesselId: string): string {
  return vesselId
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Build the report payload from D1.
 *
 * Every query is scoped to the patient and the period. Nothing is inferred here:
 * if a series has no rows, its summary reports `count: 0` rather than a zeroed
 * average that would read like a real measurement of nothing.
 */
export async function buildReportPayload(
  env: Env,
  patientId: string,
  periodDays = DEFAULT_PERIOD_DAYS,
): Promise<ReportPayload | null> {
  const patient = await env.DB.prepare(
    `SELECT id, display_code, label, birth_year, sex, height_cm, weight_kg
       FROM patients WHERE id = ?`,
  )
    .bind(patientId)
    .first<{
      id: string;
      display_code: string;
      label: string | null;
      birth_year: number | null;
      sex: string | null;
      height_cm: number | null;
      weight_kg: number | null;
    }>();

  if (!patient) return null;

  const end = Date.now();
  const start = end - periodDays * 24 * 60 * 60 * 1000;

  const readings = await env.DB.prepare(
    `SELECT ts, heart_rate_bpm, spo2_percent, perfusion_index, pulse_transit_ms, source
       FROM sensor_readings
      WHERE patient_id = ? AND ts >= ? AND ts <= ?
      ORDER BY ts ASC
      LIMIT ?`,
  )
    .bind(patientId, start, end, MAX_READINGS)
    .all<{
      ts: number;
      heart_rate_bpm: number | null;
      spo2_percent: number | null;
      perfusion_index: number | null;
      pulse_transit_ms: number | null;
      source: string;
    }>();

  const rows = readings.results ?? [];

  // The report's headline device is the continuous monitor. A synced wearable is
  // reported in its own section rather than displacing the device the readings in
  // the vitals table actually came from.
  const device = await env.DB.prepare(
    `SELECT d.device_id, d.label, d.kind, d.last_seen_ms
       FROM device_connections c
       JOIN devices d ON d.device_id = c.device_id
      WHERE c.patient_id = ? AND c.disconnected_at IS NULL AND d.kind != 'wearable'
      ORDER BY c.connected_at DESC
      LIMIT 1`,
  )
    .bind(patientId)
    .first<{ device_id: string; label: string | null; kind: string; last_seen_ms: number }>();

  const alerts = await env.DB.prepare(
    `SELECT kind, severity, message, value, baseline, z_score, ts, resolved
       FROM alerts
      WHERE patient_id = ? AND ts >= ?
      ORDER BY ts DESC
      LIMIT ?`,
  )
    .bind(patientId, start, MAX_ALERTS)
    .all<{
      kind: string;
      severity: string;
      message: string;
      value: number | null;
      baseline: number | null;
      z_score: number | null;
      ts: number;
      resolved: number;
    }>();

  const blockages = await env.DB.prepare(
    `SELECT vessel_id, blockage_percent, severity, source, confidence, note
       FROM blockages
      WHERE patient_id = ? AND resolved_at IS NULL
      ORDER BY blockage_percent DESC`,
  )
    .bind(patientId)
    .all<{
      vessel_id: string;
      blockage_percent: number;
      severity: string | null;
      source: string;
      confidence: number | null;
      note: string | null;
    }>();

  const perfusion = await env.DB.prepare(
    `SELECT territory, deficit, confidence, rationale, ts
       FROM perfusion_observations
      WHERE patient_id = ? AND ts >= ?
      ORDER BY ts DESC
      LIMIT 50`,
  )
    .bind(patientId, start)
    .all<{
      territory: string;
      deficit: number;
      confidence: number | null;
      rationale: string | null;
      ts: number;
    }>();

  const sources: Record<string, number> = {};
  for (const row of rows) sources[row.source] = (sources[row.source] ?? 0) + 1;

  const spanHours =
    rows.length > 1 ? round((rows[rows.length - 1].ts - rows[0].ts) / 3_600_000) : null;

  /**
   * Wearable data for the period.
   *
   * `metric_date` is a civil date, so the period bounds are compared as dates
   * rather than instants. The daily table is the long-lived record, which is what
   * makes a 30- or 90-day report meaningful once the intraday readings have been
   * pruned from `sensor_readings`.
   */
  const startDate = new Date(start).toISOString().slice(0, 10);
  const endDate = new Date(end).toISOString().slice(0, 10);

  const connection = await env.DB.prepare(
    `SELECT last_sync_ms FROM health_connections
      WHERE patient_id = ? AND provider = 'google_health' AND disconnected_at IS NULL`,
  )
    .bind(patientId)
    .first<{ last_sync_ms: number | null }>();

  const dailyRows = await env.DB.prepare(
    `SELECT metric_date, heart_rate_resting_bpm, hrv_rmssd_ms, spo2_avg_percent,
            respiratory_rate_avg, sleep_minutes_asleep, steps, active_minutes
       FROM health_daily_metrics
      WHERE patient_id = ? AND metric_date >= ? AND metric_date <= ?
      ORDER BY metric_date DESC
      LIMIT 400`,
  )
    .bind(patientId, startDate, endDate)
    .all<{
      metric_date: string;
      heart_rate_resting_bpm: number | null;
      hrv_rmssd_ms: number | null;
      spo2_avg_percent: number | null;
      respiratory_rate_avg: number | null;
      sleep_minutes_asleep: number | null;
      steps: number | null;
      active_minutes: number | null;
    }>();

  const daily = dailyRows.results ?? [];

  const wearableDevice = await env.DB.prepare(
    `SELECT d.label FROM device_connections c
       JOIN devices d ON d.device_id = c.device_id
      WHERE c.patient_id = ? AND c.disconnected_at IS NULL AND d.kind = 'wearable'
      ORDER BY c.connected_at DESC
      LIMIT 1`,
  )
    .bind(patientId)
    .first<{ label: string | null }>();

  const wearable: WearableSummary = {
    connected: connection !== null,
    deviceLabel: wearableDevice?.label ?? null,
    lastSyncMs: connection?.last_sync_ms ?? null,
    days: daily.length,
    daily: daily.map((row) => ({
      date: row.metric_date,
      restingHr: row.heart_rate_resting_bpm,
      hrvRmssdMs: row.hrv_rmssd_ms,
      spo2AvgPercent: row.spo2_avg_percent,
      respiratoryRateAvg: row.respiratory_rate_avg,
      sleepMinutesAsleep: row.sleep_minutes_asleep,
      steps: row.steps,
      activeMinutes: row.active_minutes,
    })),
    vitals: [
      summarise('Resting heart rate', 'bpm', daily.map((r) => r.heart_rate_resting_bpm)),
      summarise('Heart rate variability', 'ms', daily.map((r) => r.hrv_rmssd_ms)),
      summarise('Daily oxygen saturation', '%', daily.map((r) => r.spo2_avg_percent)),
      summarise('Respiratory rate', '/min', daily.map((r) => r.respiratory_rate_avg)),
      summarise('Sleep', 'min', daily.map((r) => r.sleep_minutes_asleep)),
      summarise('Steps', 'count', daily.map((r) => r.steps)),
      summarise('Active minutes', 'min', daily.map((r) => r.active_minutes)),
    ],
  };

  return {
    patient: {
      id: patient.id,
      displayCode: patient.display_code,
      label: patient.label,
      birthYear: patient.birth_year,
      sex: patient.sex,
      heightCm: patient.height_cm,
      weightKg: patient.weight_kg,
    },
    device: device
      ? {
          deviceId: device.device_id,
          label: device.label,
          kind: device.kind,
          lastSeenMs: device.last_seen_ms,
        }
      : null,
    period: { start, end, days: periodDays },
    vitals: [
      summarise('Heart rate', 'bpm', rows.map((r) => r.heart_rate_bpm)),
      summarise('Oxygen saturation', '%', rows.map((r) => r.spo2_percent)),
      summarise('Perfusion index', '%', rows.map((r) => r.perfusion_index)),
      summarise('Pulse transit time', 'ms', rows.map((r) => r.pulse_transit_ms)),
    ],
    sources,
    coverage: { readings: rows.length, spanHours },
    alerts: (alerts.results ?? []).map((a) => ({
      kind: a.kind,
      severity: a.severity,
      message: a.message,
      value: a.value,
      baseline: a.baseline,
      zScore: a.z_score,
      ts: a.ts,
      resolved: a.resolved === 1,
    })),
    blockages: (blockages.results ?? []).map((b) => ({
      vesselId: b.vessel_id,
      vesselName: humaniseVessel(b.vessel_id),
      blockagePercent: b.blockage_percent,
      severity: b.severity,
      source: b.source,
      confidence: b.confidence,
      note: b.note,
    })),
    perfusion: perfusion.results ?? [],
    wearable,
    generatedAt: end,
    imageAttached: false,
  };
}

/**
 * Decode a `data:image/...;base64,...` URL.
 *
 * Returns null for anything that is not a base64 image data URL, so a malformed
 * or hostile value cannot reach R2 or the rendered document.
 */
export function decodeImageDataUrl(dataUrl: string): { bytes: Uint8Array; contentType: string } | null {
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return null;

  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { bytes, contentType: match[1] };
}

export interface ReportRow {
  id: string;
  patient_id: string;
  kind: string;
  title: string;
  generated_at: number;
  period_start: number;
  period_end: number;
  payload: string;
  image_key: string | null;
  created_by: string | null;
}

/**
 * Render the printable document.
 *
 * `inlineImage` is a data URL baked straight into the markup. The download has to
 * stand on its own: a relative reference to a separate image endpoint would break
 * the moment the file left the server, and a report you cannot open offline is
 * not much of a report.
 */
export function renderReportHtml(report: ReportRow, inlineImage: string | null = null): string {
  const payload = JSON.parse(report.payload) as ReportPayload;
  const p = payload.patient;

  const now = new Date(payload.generatedAt);
  const periodStart = new Date(payload.period.start);

  const sourceEntries = Object.entries(payload.sources);
  const simulated = (payload.sources.simulation ?? 0) > 0;
  const wearable = payload.wearable;
  const hasWearable = (payload.sources.wearable ?? 0) > 0 || (wearable?.days ?? 0) > 0;

  /**
   * The badge states where the numbers came from. Simulation outranks everything:
   * a document containing modelled readings must never be mistaken for a record of
   * measurements, whatever else is in it.
   */
  const provenance = simulated
    ? 'CONTAINS SIMULATED DATA'
    : hasWearable
      ? 'HARDWARE + WEARABLE DATA'
      : 'HARDWARE DATA';
  const provenanceClass = simulated ? 'warn' : 'ok';

  /**
   * Provenance labels.
   *
   * 'wearable' is deliberately spelled out as synced rather than measured
   * continuously: the reader has to be able to tell a consumer device's bucket from
   * the platform's own trace.
   */
  const SOURCE_LABELS: Record<string, string> = {
    device: 'Sensor (continuous)',
    wearable: 'Wearable (synced)',
    manual: 'Manual entry',
    simulation: 'Simulation',
  };
  const sourceLabel = (source: string) => SOURCE_LABELS[source] ?? source;

  const vitalsRows = payload.vitals
    .map(
      (v) => `<tr>
        <td>${escapeHtml(v.label)}</td>
        <td class="num">${v.count === 0 ? '—' : escapeHtml(v.latest)} <span class="unit">${escapeHtml(v.unit)}</span></td>
        <td class="num">${v.mean === null ? '—' : escapeHtml(v.mean)}</td>
        <td class="num">${v.min === null ? '—' : escapeHtml(v.min)}</td>
        <td class="num">${v.max === null ? '—' : escapeHtml(v.max)}</td>
        <td class="num muted">${v.count}</td>
      </tr>`,
    )
    .join('');

  const alertRows = payload.alerts
    .map(
      (a) => `<tr>
        <td class="muted">${escapeHtml(new Date(a.ts).toISOString().replace('T', ' ').slice(0, 19))}</td>
        <td><span class="sev sev--${escapeHtml(a.severity)}">${escapeHtml(a.severity)}</span></td>
        <td>${escapeHtml(a.kind.replace(/_/g, ' '))}</td>
        <td>${escapeHtml(a.message)}</td>
        <td class="num">${a.zScore === null ? '—' : escapeHtml(round(a.zScore, 2))}</td>
        <td class="num">${a.resolved ? 'resolved' : 'open'}</td>
      </tr>`,
    )
    .join('');

  const blockageRows = payload.blockages
    .map(
      (b) => `<tr>
        <td>${escapeHtml(b.vesselName)}</td>
        <td class="num">${escapeHtml(round(b.blockagePercent))}%</td>
        <td>${escapeHtml(b.severity ?? '—')}</td>
        <td>${escapeHtml(b.source)}</td>
        <td class="num">${b.confidence === null ? '—' : escapeHtml(round(b.confidence * 100)) + '%'}</td>
        <td class="muted">${escapeHtml(b.note ?? '')}</td>
      </tr>`,
    )
    .join('');

  const perfusionRows = payload.perfusion
    .map(
      (f) => `<tr>
        <td>${escapeHtml(f.territory)}</td>
        <td class="num">${escapeHtml(round(f.deficit * 100))}%</td>
        <td class="num">${f.confidence === null ? '—' : escapeHtml(round(f.confidence * 100)) + '%'}</td>
        <td class="muted">${escapeHtml(f.rationale ?? '')}</td>
      </tr>`,
    )
    .join('');

  const imageBlock = inlineImage
    ? `<figure class="figure">
        <img src="${inlineImage}" alt="Vascular tree rendered from the digital twin" />
        <figcaption>Vascular tree as rendered in the digital twin at generation time.</figcaption>
      </figure>`
    : '';

  const empty = (text: string) => `<p class="empty">${escapeHtml(text)}</p>`;

  /**
   * Wearable section, rendered only when there is something to show.
   *
   * Daily aggregates are printed one row per civil date rather than summarised into
   * a single average, because the shape of a week (a bad night, a sedentary
   * stretch) is the information, and a mean erases exactly that.
   */
  const wearableVitalRows = (wearable?.vitals ?? [])
    .filter((vital) => vital.count > 0)
    .map(
      (vital) => `<tr>
        <td>${escapeHtml(vital.label)}</td>
        <td class="num">${escapeHtml(vital.mean)} <span class="unit">${escapeHtml(vital.unit)}</span></td>
        <td class="num">${escapeHtml(vital.min)}</td>
        <td class="num">${escapeHtml(vital.max)}</td>
        <td class="num muted">${vital.count}</td>
      </tr>`,
    )
    .join('');

  const cell = (value: number | null, unit = '') =>
    value === null ? '<span class="muted">—</span>' : `${escapeHtml(value)}<span class="unit">${unit}</span>`;

  const wearableDailyRows = (wearable?.daily ?? [])
    .map(
      (day) => `<tr>
        <td>${escapeHtml(day.date)}</td>
        <td class="num">${cell(day.restingHr, ' bpm')}</td>
        <td class="num">${cell(day.hrvRmssdMs, ' ms')}</td>
        <td class="num">${cell(day.spo2AvgPercent, ' %')}</td>
        <td class="num">${cell(day.respiratoryRateAvg)}</td>
        <td class="num">${cell(day.sleepMinutesAsleep, ' min')}</td>
        <td class="num">${cell(day.steps)}</td>
        <td class="num">${cell(day.activeMinutes, ' min')}</td>
      </tr>`,
    )
    .join('');

  const wearableSection = !wearable || (!wearable.connected && wearable.days === 0)
    ? empty('No wearable device is connected for this patient.')
    : `
  <p class="sub">
    Synced from ${escapeHtml(wearable.deviceLabel ?? 'a connected wearable')}${
      wearable.lastSyncMs === null
        ? ''
        : ` · last sync ${escapeHtml(new Date(wearable.lastSyncMs).toISOString().replace('T', ' ').slice(0, 19))} UTC`
    } · ${escapeHtml(wearable.days)} day${wearable.days === 1 ? '' : 's'} with data in this period
  </p>
  <p class="sub">
    These are device-computed daily aggregates, not continuous measurements. They are
    reported separately from the vital signs above and are not mixed into them.
  </p>
  ${
    wearableVitalRows
      ? `<table>
    <thead><tr><th>Daily measure</th><th class="num">Mean</th><th class="num">Min</th><th class="num">Max</th><th class="num">n</th></tr></thead>
    <tbody>${wearableVitalRows}</tbody>
  </table>`
      : empty('No daily wearable metrics in this period.')
  }
  ${
    wearableDailyRows
      ? `<table style="margin-top:14px">
    <thead><tr><th>Date</th><th class="num">Resting HR</th><th class="num">HRV</th><th class="num">SpO2</th><th class="num">Resp</th><th class="num">Sleep</th><th class="num">Steps</th><th class="num">Active</th></tr></thead>
    <tbody>${wearableDailyRows}</tbody>
  </table>`
      : ''
  }`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(report.title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 32px 36px; background: #f4f6f8; color: #16202a;
    font: 13px/1.55 ui-sans-serif, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  .sheet { max-width: 900px; margin: 0 auto; background: #fff; padding: 34px 38px 44px;
           border-radius: 10px; box-shadow: 0 1px 3px rgba(16,32,48,.14), 0 12px 32px rgba(16,32,48,.08); }
  h1 { margin: 0 0 2px; font-size: 22px; letter-spacing: -.2px; }
  h2 { margin: 30px 0 10px; font-size: 13px; text-transform: uppercase; letter-spacing: .09em;
       color: #5b6b7b; border-bottom: 1px solid #e3e8ee; padding-bottom: 6px; }
  .sub { color: #64748b; font-size: 12px; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px;
          border-bottom: 2px solid #16202a; padding-bottom: 14px; }
  .id { text-align: right; font-size: 11px; color: #64748b; line-height: 1.7; }
  .id strong { color: #16202a; font-size: 12px; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 10px;
           font-weight: 700; letter-spacing: .06em; }
  .badge.ok { background: #e2f5ec; color: #10633f; }
  .badge.warn { background: #fdeceb; color: #96271f; }
  .meta { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-top: 16px; }
  .meta div { background: #f7f9fb; border: 1px solid #e6ebf0; border-radius: 7px; padding: 9px 11px; }
  .meta dt { font-size: 10px; text-transform: uppercase; letter-spacing: .07em; color: #71808f; margin: 0 0 3px; }
  .meta dd { margin: 0; font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .meta dd span { font-size: 10px; font-weight: 400; color: #71808f; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { padding: 7px 9px; text-align: left; border-bottom: 1px solid #edf1f5; vertical-align: top; }
  th { font-size: 10px; text-transform: uppercase; letter-spacing: .07em; color: #71808f; background: #fafcfe; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .unit { color: #8b96a3; font-size: 10px; }
  .muted { color: #8b96a3; }
  .sev { padding: 1px 7px; border-radius: 4px; font-size: 10px; font-weight: 700; text-transform: uppercase; }
  .sev--high { background: #fdeceb; color: #96271f; }
  .sev--medium { background: #fdf3e3; color: #8a5300; }
  .sev--info { background: #eaf1fb; color: #1f4f8f; }
  .empty { color: #8b96a3; font-size: 12px; font-style: italic; margin: 4px 0 0; }
  .figure { margin: 0; text-align: center; background: #0b1017; border-radius: 8px; padding: 14px; }
  .figure img { max-width: 100%; border-radius: 5px; }
  .figure figcaption { color: #93a3b3; font-size: 10px; margin-top: 8px; }
  footer { margin-top: 34px; padding-top: 14px; border-top: 1px solid #e3e8ee;
           color: #8b96a3; font-size: 10px; line-height: 1.7; }
  @media print {
    body { background: #fff; padding: 0; }
    .sheet { box-shadow: none; border-radius: 0; max-width: none; padding: 0; }
    h2 { break-after: avoid; }
    tr { break-inside: avoid; }
  }
</style>
</head>
<body>
<div class="sheet">

  <div class="head">
    <div>
      <h1>${escapeHtml(report.title)}</h1>
      <p class="sub">CardioSentinel · digital twin report</p>
    </div>
    <div class="id">
      <strong>${escapeHtml(report.id)}</strong><br />
      Generated ${escapeHtml(now.toISOString().replace('T', ' ').slice(0, 19))} UTC<br />
      <span class="badge ${provenanceClass}">${escapeHtml(provenance)}</span>
    </div>
  </div>

  <dl class="meta">
    <div><dt>Patient</dt><dd>${escapeHtml(p.displayCode)}</dd></div>
    <div><dt>Age</dt><dd>${p.birthYear === null ? '—' : escapeHtml(now.getFullYear() - p.birthYear)} <span>years</span></dd></div>
    <div><dt>Sex</dt><dd>${escapeHtml(p.sex ?? '—')}</dd></div>
    <div><dt>Stature</dt><dd>${p.heightCm === null ? '—' : escapeHtml(p.heightCm)} <span>cm</span></dd></div>
    <div><dt>Period</dt><dd>${escapeHtml(payload.period.days)} <span>days</span></dd></div>
    <div><dt>From</dt><dd style="font-size:12px">${escapeHtml(periodStart.toISOString().slice(0, 10))}</dd></div>
    <div><dt>Readings</dt><dd>${escapeHtml(payload.coverage.readings)}</dd></div>
    <div><dt>Device</dt><dd style="font-size:12px">${payload.device ? escapeHtml(payload.device.deviceId) : '—'}</dd></div>
  </dl>

  <h2>Vital signs</h2>
  ${
    payload.vitals.some((v) => v.count > 0)
      ? `<table>
    <thead><tr><th>Measure</th><th class="num">Latest</th><th class="num">Mean</th><th class="num">Min</th><th class="num">Max</th><th class="num">n</th></tr></thead>
    <tbody>${vitalsRows}</tbody>
  </table>`
      : empty('No readings in this period.')
  }

  <h2>Wearable data</h2>
  ${wearableSection}

  <h2>Data provenance</h2>
  <p class="sub">Every reading records where it came from. This report is built from the following mix.</p>
  <table>
    <thead><tr><th>Source</th><th class="num">Readings</th><th class="num">Share</th></tr></thead>
    <tbody>
      ${sourceEntries
        .map(
          ([source, count]) => `<tr>
            <td>${escapeHtml(sourceLabel(source))}</td>
            <td class="num">${escapeHtml(count)}</td>
            <td class="num">${escapeHtml(round((count / payload.coverage.readings) * 100))}%</td>
          </tr>`,
        )
        .join('') || '<tr><td colspan="3" class="muted">No readings.</td></tr>'}
    </tbody>
  </table>

  ${imageBlock}

  <h2>Vascular findings</h2>
  ${
    payload.blockages.length > 0
      ? `<table>
    <thead><tr><th>Vessel</th><th class="num">Stenosis</th><th>Severity</th><th>Source</th><th class="num">Confidence</th><th>Note</th></tr></thead>
    <tbody>${blockageRows}</tbody>
  </table>`
      : empty('No active blockages recorded.')
  }

  <h2>Alerts</h2>
  ${
    payload.alerts.length > 0
      ? `<table>
    <thead><tr><th>Time (UTC)</th><th>Severity</th><th>Kind</th><th>Message</th><th class="num">z</th><th>Status</th></tr></thead>
    <tbody>${alertRows}</tbody>
  </table>`
      : empty('No alerts raised in this period.')
  }

  <h2>Perfusion observations</h2>
  ${
    payload.perfusion.length > 0
      ? `<table>
    <thead><tr><th>Territory</th><th class="num">Deficit</th><th class="num">Confidence</th><th>Rationale</th></tr></thead>
    <tbody>${perfusionRows}</tbody>
  </table>`
      : empty('No perfusion deficits inferred in this period.')
  }

  <footer>
    <strong>Interpretation.</strong> Findings are derived from non-invasive optical measurements and a
    haemodynamic model. Inferred blockages are model estimates, not imaging-confirmed stenoses.
    ${simulated ? '<strong>This report includes simulated readings and must not be read as a patient record.</strong>' : ''}
    <br />
    Body geometry derived from BodyParts3D (Database Center for Life Science, Japan), licensed
    CC BY-SA 2.1 JP. Vessel centrelines and haemodynamic parameters are authored idealisations
    grounded in published physiology.
    <br />
    Report ${escapeHtml(report.id)} · generated ${escapeHtml(now.toISOString().replace('T', ' ').slice(0, 19))} UTC
  </footer>

</div>
</body>
</html>`;
}

/** List generated reports for a patient, newest first. */
export async function listReports(env: Env, patientId: string, limit = 25): Promise<ReportRow[]> {
  const result = await env.DB.prepare(
    `SELECT id, patient_id, kind, title, generated_at, period_start, period_end, payload, image_key, created_by
       FROM reports WHERE patient_id = ? ORDER BY generated_at DESC LIMIT ?`,
  )
    .bind(patientId, limit)
    .all<ReportRow>();
  return result.results ?? [];
}

export async function getReport(env: Env, reportId: string): Promise<ReportRow | null> {
  return (
    (await env.DB.prepare(
      `SELECT id, patient_id, kind, title, generated_at, period_start, period_end, payload, image_key, created_by
         FROM reports WHERE id = ?`,
    )
      .bind(reportId)
      .first<ReportRow>()) ?? null
  );
}
