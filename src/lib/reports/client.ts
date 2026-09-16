/**
 * Reports API client.
 *
 * These are Convex HTTP actions, not Worker routes. Convex splits its origins:
 * queries and mutations are served from `.convex.cloud`, HTTP actions from
 * `.convex.site`. The site origin is derived from `VITE_CONVEX_URL` unless
 * `VITE_CONVEX_SITE_URL` overrides it, so a deployment only has to configure the
 * one URL it already has.
 *
 * The paths are unchanged from the D1-backed Worker routes these replaced, so the
 * reports page itself did not change when the backend moved to Convex.
 */

export interface ReportSummary {
  id: string;
  kind: string;
  title: string;
  generatedAt: number;
  periodStart: number;
  periodEnd: number;
  hasImage: boolean;
}

const CONVEX_URL = (import.meta.env.VITE_CONVEX_URL ?? '').replace(/\/$/, '');

export const REPORTS_BASE =
  (import.meta.env.VITE_CONVEX_SITE_URL ?? '').replace(/\/$/, '') ||
  CONVEX_URL.replace(/\.convex\.cloud$/, '.convex.site');

async function send<T>(path: string, init?: RequestInit & { token?: string | null }): Promise<T> {
  const { token, headers, ...rest } = init ?? {};

  const response = await fetch(`${REPORTS_BASE}${path}`, {
    ...rest,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(headers ?? {}),
    },
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      `${response.status} ${response.statusText}${detail ? ` — ${detail.slice(0, 200)}` : ''}`,
    );
  }

  return (await response.json()) as T;
}

export async function listReports(
  patientId: string,
  token?: string | null,
): Promise<ReportSummary[]> {
  const data = await send<{ reports: ReportSummary[] }>(
    `/api/patients/${encodeURIComponent(patientId)}/reports`,
    { token },
  );
  return data.reports;
}

export interface CreateReportOptions {
  patientId: string;
  kind?: string;
  periodDays?: number;
  /** JPEG or PNG data URL for the 3D capture. Omitted when nothing was rendered. */
  image?: string | null;
  token?: string | null;
}

export async function createReport(options: CreateReportOptions): Promise<ReportSummary> {
  const { patientId, kind = 'cardiac', periodDays = 7, image = null, token = null } = options;

  const data = await send<{ report: ReportSummary }>(
    `/api/patients/${encodeURIComponent(patientId)}/reports`,
    {
      method: 'POST',
      body: JSON.stringify(image ? { kind, periodDays, image } : { kind, periodDays }),
      token,
    },
  );

  return data.report;
}

/**
 * Absolute URL for the downloadable document.
 *
 * It is an HTML file, not a PDF: the document is self-contained and the browser's
 * own print-to-PDF turns it into one, which avoids a rendering dependency in the
 * Worker. The `download` attribute on the link names it `.html` accordingly.
 */
export function reportDownloadUrl(reportId: string): string {
  return `${REPORTS_BASE}/api/reports/${encodeURIComponent(reportId)}/download`;
}

export function reportImageUrl(reportId: string): string {
  return `${REPORTS_BASE}/api/reports/${encodeURIComponent(reportId)}/image`;
}
