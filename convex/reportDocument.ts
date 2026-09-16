/**
 * Renders an issued report as a standalone HTML document.
 *
 * HTML rather than PDF deliberately: a PDF would mean either a rendering
 * dependency in the Worker runtime or a hand-written PDF serialiser, and the
 * browser already prints to PDF from exactly this markup. The document is
 * self-contained — no scripts, no external assets beyond the capture — so a
 * saved copy renders identically offline, which is what a clinical record needs.
 *
 * Two things this refuses to do: imply a diagnosis, and fill a gap with a number.
 * Every statistic that could not be computed prints "not recorded" instead.
 */

interface RenderedAlert {
  kind: string;
  severity: string;
  message: string;
  value: number;
  baseline: number;
  timestamp: number;
  resolved: boolean;
}

export interface ReportDocument {
  reportId: string;
  patientId: string;
  kind: string;
  title: string;
  periodStart: number;
  periodEnd: number;
  generatedAt: number;
  content: {
    coverage: {
      devices: string[];
      readings: number;
      beats: number;
      firstReadingMs: number | null;
      lastReadingMs: number | null;
      truncated: boolean;
    };
    heartRate: { mean: number; min: number; max: number; std: number; count: number } | null;
    spo2: { mean: number; min: number; max: number; count: number } | null;
    rhythm: {
      meanRrMs: number;
      minRrMs: number;
      maxRrMs: number;
      validFraction: number;
      count: number;
    } | null;
    baseline: {
      heartRateMean: number;
      heartRateStd: number;
      spo2Mean: number;
      spo2Std: number;
      sampleCount: number;
      updatedAt: number;
    } | null;
    alerts: RenderedAlert[];
    activeAlerts: number;
    notes: string[];
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stamp(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`
  );
}

const ABSENT = '<span class="absent">not recorded</span>';

function metric(value: number | null | undefined, unit: string, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return ABSENT;
  return `${value.toFixed(digits)}${unit ? ` <span class="unit">${unit}</span>` : ""}`;
}

function row(label: string, value: string): string {
  return `<tr><th>${escapeHtml(label)}</th><td>${value}</td></tr>`;
}

export function renderReport(doc: ReportDocument, imageUrl: string | null): string {
  const { content } = doc;
  const coverage = content.coverage;
  const periodDays = Math.round((doc.periodEnd - doc.periodStart) / 86_400_000);

  const coverageRows = [
    row("Period", `${escapeHtml(stamp(doc.periodStart))} → ${escapeHtml(stamp(doc.periodEnd))} (${periodDays} days)`),
    row("Devices attributed", coverage.devices.length ? coverage.devices.map(escapeHtml).join(", ") : ABSENT),
    row("Vital-sign readings", String(coverage.readings)),
    row("Beat events", String(coverage.beats)),
    row("First reading in period", coverage.firstReadingMs === null ? ABSENT : escapeHtml(stamp(coverage.firstReadingMs))),
    row("Last reading in period", coverage.lastReadingMs === null ? ABSENT : escapeHtml(stamp(coverage.lastReadingMs))),
  ].join("");

  const vitalsRows = [
    row("Mean heart rate", metric(content.heartRate?.mean, "bpm", 1)),
    row("Minimum heart rate", metric(content.heartRate?.min, "bpm", 1)),
    row("Maximum heart rate", metric(content.heartRate?.max, "bpm", 1)),
    row("Standard deviation", metric(content.heartRate?.std, "bpm", 1)),
    row("Mean SpO₂", metric(content.spo2?.mean, "%", 1)),
    row("Minimum SpO₂", metric(content.spo2?.min, "%", 1)),
    row("Readings used", content.heartRate ? String(content.heartRate.count) : ABSENT),
  ].join("");

  const rhythmRows = [
    row("Mean R–R interval", metric(content.rhythm?.meanRrMs, "ms", 0)),
    row("Shortest R–R interval", metric(content.rhythm?.minRrMs, "ms", 0)),
    row("Longest R–R interval", metric(content.rhythm?.maxRrMs, "ms", 0)),
    row(
      "Valid interval proportion",
      content.rhythm ? `${(content.rhythm.validFraction * 100).toFixed(1)}%` : ABSENT,
    ),
    row("Valid intervals used", content.rhythm ? String(content.rhythm.count) : ABSENT),
  ].join("");

  const baselineRows = [
    row("Baseline heart rate", metric(content.baseline?.heartRateMean, "bpm", 1)),
    row("Baseline heart-rate σ", metric(content.baseline?.heartRateStd, "bpm", 1)),
    row("Baseline SpO₂", metric(content.baseline?.spo2Mean, "%", 1)),
    row("Samples in baseline", content.baseline ? String(content.baseline.sampleCount) : ABSENT),
    row("Baseline updated", content.baseline ? escapeHtml(stamp(content.baseline.updatedAt)) : ABSENT),
  ].join("");

  const alertRows = content.alerts.length
    ? content.alerts
        .map(
          (alert) => `<tr>
        <td>${escapeHtml(stamp(alert.timestamp))}</td>
        <td><code>${escapeHtml(alert.kind)}</code></td>
        <td><span class="sev sev--${escapeHtml(alert.severity)}">${escapeHtml(alert.severity)}</span></td>
        <td>${escapeHtml(alert.message)}</td>
        <td>${Number.isFinite(alert.value) ? alert.value.toFixed(1) : ABSENT}</td>
        <td>${Number.isFinite(alert.baseline) ? alert.baseline.toFixed(1) : ABSENT}</td>
        <td>${alert.resolved ? "resolved" : "open"}</td>
      </tr>`,
        )
        .join("")
    : `<tr><td colspan="7" class="absent">No alerts were raised in this period.</td></tr>`;

  const notes = content.notes.length
    ? `<ul class="notes">${content.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul>`
    : `<p class="absent">No data-coverage caveats apply to this period.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(doc.title)} — ${escapeHtml(doc.patientId)} — ${escapeHtml(doc.reportId)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 48px 40px; background: #fff; color: #17202b;
    font: 14px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    max-width: 940px;
  }
  h1 { font-size: 22px; margin: 0 0 4px; letter-spacing: -0.01em; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: #5b6b7d; margin: 34px 0 10px; }
  .doc-head { border-bottom: 2px solid #17202b; padding-bottom: 16px; margin-bottom: 8px; }
  .doc-meta { color: #5b6b7d; font-size: 12.5px; margin: 2px 0; }
  .ids { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
  table { width: 100%; border-collapse: collapse; margin: 0 0 4px; }
  th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid #e4e9ef; vertical-align: top; }
  th { font-weight: 500; color: #5b6b7d; width: 34%; }
  thead th { font-weight: 600; color: #17202b; border-bottom: 1.5px solid #c3ccd6; }
  td.num, .unit { color: #5b6b7d; }
  .unit { font-size: 11.5px; }
  .absent { color: #97a4b2; font-style: italic; }
  .sev { text-transform: uppercase; font-size: 11px; letter-spacing: 0.05em; font-weight: 600; }
  .sev--critical, .sev--high { color: #b42318; }
  .sev--warning, .sev--medium { color: #b54708; }
  .sev--info { color: #175cd3; }
  .notes { margin: 0; padding-left: 20px; color: #3f4d5c; }
  .notes li { margin-bottom: 6px; }
  .banner {
    border: 1px solid #f0c2b8; background: #fef3f0; color: #7a271a;
    padding: 12px 14px; border-radius: 6px; margin: 18px 0 0; font-size: 12.5px;
  }
  .capture { margin-top: 12px; border: 1px solid #e4e9ef; border-radius: 6px; overflow: hidden; }
  .capture img { display: block; width: 100%; height: auto; }
  footer { margin-top: 40px; padding-top: 14px; border-top: 1px solid #e4e9ef; color: #5b6b7d; font-size: 11.5px; }
  @media print {
    body { padding: 0; font-size: 12px; }
    h2 { margin-top: 22px; }
    .capture { break-inside: avoid; }
    tr { break-inside: avoid; }
  }
</style>
</head>
<body>
  <header class="doc-head">
    <h1>${escapeHtml(doc.title)}</h1>
    <p class="doc-meta">Patient <span class="ids">${escapeHtml(doc.patientId)}</span></p>
    <p class="doc-meta">Report <span class="ids">${escapeHtml(doc.reportId)}</span> · issued ${escapeHtml(stamp(doc.generatedAt))}</p>
  </header>

  <div class="banner">
    <strong>This document is a summary of recorded device data, not a diagnosis.</strong>
    It reports what sensors recorded over the stated period. It does not interpret those
    recordings, and it is not a substitute for review by a qualified clinician.
    ${content.activeAlerts > 0
      ? `<br>${content.activeAlerts} alert${content.activeAlerts === 1 ? "" : "s"} raised in this period remain unresolved.`
      : ""}
  </div>

  <h2>Data coverage</h2>
  <table>${coverageRows}</table>

  <h2>Vital signs</h2>
  <table>${vitalsRows}</table>

  <h2>Rhythm (from R–R intervals)</h2>
  <table>${rhythmRows}</table>

  <h2>Personal baseline</h2>
  <table>${baselineRows}</table>

  <h2>Alerts in period (${content.alerts.length})</h2>
  <table>
    <thead><tr><th>Raised</th><th>Kind</th><th>Severity</th><th>Message</th><th>Value</th><th>Baseline</th><th>State</th></tr></thead>
    <tbody>${alertRows}</tbody>
  </table>

  <h2>Data-quality notes</h2>
  ${notes}

  ${imageUrl ? `<h2>Vascular capture</h2><div class="capture"><img src="${escapeHtml(imageUrl)}" alt="Vascular network as configured when this report was issued"></div>` : ""}

  <footer>
    Generated ${escapeHtml(stamp(doc.generatedAt))} from stored device readings.
    Every value above was fixed at issue time; later readings do not alter this document.
    ${coverage.truncated
      ? "This period exceeded the aggregation ceiling — statistics cover the most recent samples only."
      : ""}
  </footer>
</body>
</html>`;
}
