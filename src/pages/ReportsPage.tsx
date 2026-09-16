import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, Loader2, RefreshCw } from 'lucide-react';
import { VesselPreview, type CaptureFn } from '../components/reports/VesselPreview';
import { useApiToken } from '../hooks/useApiToken';
import { getMe } from '../lib/integrations/client';
import {
  createReport,
  listReports,
  reportDownloadUrl,
  reportImageUrl,
  type ReportSummary,
} from '../lib/reports/client';
import './ReportsPage.css';

const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '');

const KINDS = [
  { value: 'cardiac', label: 'Cardiac monitoring' },
  { value: 'perfusion', label: 'Perfusion' },
  { value: 'summary', label: 'Patient summary' },
];

const PERIODS = [7, 30, 90];

type Tone = 'ok' | 'warn' | 'error';
interface Status {
  tone: Tone;
  message: string;
}

function formatStamp(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Reports.
 *
 * Generates and lists the reports the Worker builds from D1. The report is
 * assembled server-side from what is actually stored, so a patient with no
 * readings produces a report that says so rather than one padded with zeros —
 * and the button stays disabled until a patient is named, because a report for
 * nobody is not a useful thing to be able to produce.
 */
export function ReportsPage() {
  const [patients, setPatients] = useState<Array<{ id: string; displayCode: string }>>([]);
  const [patientId, setPatientId] = useState('');
  const [kind, setKind] = useState('cardiac');
  const [periodDays, setPeriodDays] = useState(7);
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  const captureRef = useRef<CaptureFn | null>(null);
  const getToken = useApiToken();

  /**
   * Default the picker to the signed-in user's own patient.
   *
   * Only a default: the field stays editable, because a clinician generating a
   * report for a hardware-backed patient has no account of their own for that
   * patient. A failure here is silent — the picker is a convenience, and the page
   * still works by typing an id.
   */
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const me = await getMe(await getToken());
        if (!cancelled && me.patientId) {
          setPatientId((current) => current || me.patientId || '');
        }
      } catch {
        /* Not signed in, or no account: fall back to manual entry. */
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [getToken]);

  // The list is only a convenience for the picker: a patient can still be typed
  // in by hand when the D1 backend has none registered.
  useEffect(() => {
    let cancelled = false;

    // No trailing slash: Hono treats `/api/patients` and `/api/patients/` as
    // different routes, and the mounted router only answers the former.
    fetch(`${API_BASE}/api/patients`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const rows = Array.isArray(data) ? data : (data.patients ?? []);
        setPatients(
          rows
            .map((row: { id?: string; patientId?: string; display_code?: string; displayCode?: string }) => ({
              id: row.id ?? row.patientId ?? '',
              displayCode: row.display_code ?? row.displayCode ?? row.id ?? '',
            }))
            .filter((row: { id: string }) => row.id),
        );
      })
      .catch(() => {
        /* The picker is optional; failure here must not break the page. */
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const refresh = useCallback(
    async (id: string) => {
      if (!id) {
        setReports([]);
        return;
      }
      setLoading(true);
      try {
        setReports(await listReports(id, await getToken()));
        setStatus(null);
      } catch (error) {
        setReports([]);
        setStatus({ tone: 'error', message: `Could not load reports: ${(error as Error).message}` });
      } finally {
        setLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    void refresh(patientId);
  }, [patientId, refresh]);

  const generate = useCallback(async () => {
    setBusy(true);
    setStatus(null);

    try {
      // Capture first: the 3D tree is rendered on this page, so the image is the
      // model as configured rather than a screenshot of whatever UI happened to
      // be open.
      let image: string | null = null;
      try {
        image = captureRef.current?.() ?? null;
      } catch {
        image = null;
      }

      const report = await createReport({
        patientId,
        kind,
        periodDays,
        image,
        token: await getToken(),
      });

      setStatus({
        tone: image ? 'ok' : 'warn',
        message: image
          ? `Report ${report.id} generated with the vascular capture attached.`
          : `Report ${report.id} generated, but the 3D capture was unavailable — it is stored without an image.`,
      });

      await refresh(patientId);
    } catch (error) {
      setStatus({ tone: 'error', message: `Could not generate the report: ${(error as Error).message}` });
    } finally {
      setBusy(false);
    }
  }, [patientId, kind, periodDays, refresh, getToken]);

  const canGenerate = patientId.trim().length > 0 && !busy;

  const preview = useMemo(
    () => (
      <VesselPreview
        autoRotate
        onCaptureReady={(capture) => {
          captureRef.current = capture;
        }}
      />
    ),
    [],
  );

  return (
    <div className="reports-page">
      <header className="reports-head">
        <div>
          <p className="reports-sub">
            Generated from the stored record. Each report is frozen at the moment it is issued, so it
            keeps reading the same after retention prunes the underlying readings.
          </p>
        </div>
      </header>

      <div className="reports-grid">
        <section className="reports-card">
          <h2>Generate</h2>

          <label className="reports-field">
            <span>Patient</span>
            <input
              list="reports-patients"
              value={patientId}
              placeholder="patient id"
              onChange={(event) => setPatientId(event.target.value)}
            />
            <datalist id="reports-patients">
              {patients.map((patient) => (
                <option key={patient.id} value={patient.id}>
                  {patient.displayCode}
                </option>
              ))}
            </datalist>
          </label>

          <label className="reports-field">
            <span>Report type</span>
            <select value={kind} onChange={(event) => setKind(event.target.value)}>
              {KINDS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <div className="reports-field">
            <span>Period</span>
            <div className="reports-segments">
              {PERIODS.map((days) => (
                <button
                  key={days}
                  type="button"
                  className={`reports-segment${periodDays === days ? ' is-active' : ''}`}
                  onClick={() => setPeriodDays(days)}
                >
                  {days} days
                </button>
              ))}
            </div>
          </div>

          <button type="button" className="reports-primary" onClick={generate} disabled={!canGenerate}>
            {busy ? <Loader2 size={15} className="reports-spin" /> : <FileText size={15} />}
            {busy ? 'Generating…' : 'Generate report'}
          </button>

          {status && <p className={`reports-status reports-status--${status.tone}`}>{status.message}</p>}

          <p className="reports-note">
            The 3D capture below is rendered from the same vessel geometry the digital twin uses and is
            embedded into the report.
          </p>
          {preview}
        </section>

        <section className="reports-card">
          <div className="reports-card-head">
            <h2>Issued</h2>
            <button
              type="button"
              className="reports-ghost"
              onClick={() => void refresh(patientId)}
              disabled={!patientId || loading}
            >
              <RefreshCw size={14} className={loading ? 'reports-spin' : undefined} />
              Refresh
            </button>
          </div>

          {!patientId && <p className="reports-empty">Name a patient to see their reports.</p>}

          {patientId && !loading && reports.length === 0 && (
            <p className="reports-empty">No reports issued for this patient yet.</p>
          )}

          <ul className="reports-list">
            {reports.map((report) => (
              <li key={report.id} className="reports-item">
                <div className="reports-item__thumb">
                  {report.hasImage ? (
                    <img src={reportImageUrl(report.id)} alt="" />
                  ) : (
                    <span className="reports-item__noimg">no capture</span>
                  )}
                </div>

                <div className="reports-item__body">
                  <p className="reports-item__title">{report.title}</p>
                  <p className="reports-item__meta">
                    {report.id} · {formatStamp(report.generatedAt)} ·{' '}
                    {Math.round((report.periodEnd - report.periodStart) / 86_400_000)} days
                  </p>
                </div>

                <a className="reports-download" href={reportDownloadUrl(report.id)} download>
                  <Download size={14} />
                  Download
                </a>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

export default ReportsPage;
