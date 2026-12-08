import { useEffect, useMemo, useState } from 'react';
import {
  anomalyMetrics,
  fetchDetections,
  type Detection,
  type DetectionHead,
  type DemoModelFlag,
  type EcgModelScore,
} from '../lib/detections/client';
import './detections.css';

/** Matches the Worker's pass cadence closely enough to feel live. */
const REFRESH_MS = 20_000;

/**
 * Labels the product is willing to surface. CTO and UA are scored but never
 * promoted: a chronic occlusion has no acute ECG signature, and a UA alert at
 * its measured AUPRC cannot be acted on.
 */
const SHIPPED = new Set(['STEMI', 'OMI', 'AMI', 'Paced', 'VF_VT']);

function tone(decision?: string | null, severity?: string | null): string {
  const d = (decision ?? '').toUpperCase();
  const s = (severity ?? '').toUpperCase();
  if (d === 'ESCALATE' || s === 'HIGH' || s === 'CRITICAL') return 'tag tag--high';
  if (d === 'SUPPRESS' || s === 'LOW') return 'tag tag--low';
  if (d === 'MONITOR' || s === 'MEDIUM') return 'tag tag--medium';
  return 'tag tag--muted';
}

/**
 * The label a detection should lead with: the strongest head's best *shipped*
 * label.
 *
 * Shipped-first, not highest-first. On this device the CNN's top score is
 * `NSTEMI 0.904`, and NSTEMI is not a target the product surfaces, so leading
 * with it would headline a detection with a label the system refuses to act on.
 * Falls back to the raw top score only when no shipped label was returned at all,
 * so a detection is never rendered blank.
 */
function headlineOf(heads: DetectionHead[] | null): [string, number] | null {
  if (!heads || heads.length === 0) return null;
  const strongest = heads.reduce((best, head) => (head.risk > best.risk ? head : best));
  const ranked = Object.entries(strongest.scores).sort((a, b) => b[1] - a[1]);
  return ranked.find(([label]) => SHIPPED.has(label)) ?? ranked[0] ?? null;
}

function timeOf(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** One model's full output: every label it returned, strongest first. */
function PredictionPanel({ head }: { head: DetectionHead }) {
  const ranked = useMemo(
    () => Object.entries(head.scores).sort((a, b) => b[1] - a[1]),
    [head.scores],
  );

  return (
    <div className="pred">
      <p className="pred-title">
        <strong>{head.head}</strong>
        <span className="muted">
          {head.model} v{head.modelVersion}
        </span>
        <span className="pred-risk">
          risk {head.risk.toFixed(3)}
          {head.flagged === true ? ' \u00b7 flagged' : ''}
        </span>
      </p>

      {ranked.length === 0 ? (
        <p className="muted small">No scores returned by this model.</p>
      ) : (
        <ul className="pred-list">
          {ranked.map(([label, score]) => (
            <li key={label} className={SHIPPED.has(label) ? '' : 'pred-row--muted'}>
              <span className="pred-label">{label}</span>
              <span className="pred-track">
                <span className="pred-fill" style={{ width: `${Math.max(1, score * 100)}%` }} />
              </span>
              <span className="pred-value">{score.toFixed(3)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Inspector({ detection }: { detection: Detection }) {
  const { anomaly, assessment, heads } = detection;
  const ruleMetrics = anomalyMetrics(anomaly).filter((metric) => !metric.fromEcgModels);

  const topLabel = useMemo(() => headlineOf(heads), [heads]);

  return (
    <div className="insp">
      <header className="insp-head">
        <div>
          <p className="eyebrow">{anomaly.type.replace(/_/g, ' ')}</p>
          <h2>
            {topLabel ? topLabel[0] : anomaly.model}
            {topLabel ? <span className="insp-score">{topLabel[1].toFixed(3)}</span> : null}
          </h2>
        </div>
        <span className={tone(assessment?.decision, assessment?.severity)}>
          {assessment?.decision ?? anomaly.status}
        </span>
      </header>

      <dl className="facts">
        <div>
          <dt>Device</dt>
          <dd>{anomaly.deviceId}</dd>
        </div>
        <div>
          <dt>Patient</dt>
          <dd>{anomaly.patientId}</dd>
        </div>
        <div>
          <dt>Detected</dt>
          <dd>{new Date(anomaly.timestamp).toLocaleString()}</dd>
        </div>
        <div>
          <dt>Duration</dt>
          <dd>{Math.round(anomaly.durationMs / 1000)}s</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{anomaly.status}</dd>
        </div>
        <div>
          <dt>Signal quality</dt>
          <dd>
            {anomaly.signalQuality !== undefined ? anomaly.signalQuality.toFixed(2) : 'not reported'}
          </dd>
        </div>
      </dl>

      <h3>Model predictions</h3>
      {heads && heads.length > 0 ? (
        <div className="preds">
          {heads.map((head) => (
            <PredictionPanel key={head.head} head={head} />
          ))}
        </div>
      ) : (
        <p className="muted small">
          No per-head scores recorded for this detection. The breakdown is stored by the analysis
          Worker, so only detections it raised have one.
        </p>
      )}
      {ruleMetrics.length > 0 ? (
        <>
          <h3 className="sub">Rule-engine scores</h3>
          <dl className="facts">
            {ruleMetrics.map((metric) => (
              <div key={metric.label}>
                <dt>{metric.label}</dt>
                <dd>{metric.value.toFixed(3)}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}

      <h3>Validator</h3>
      {assessment ? (
        <>
          <dl className="facts">
            <div>
              <dt>Decision</dt>
              <dd>{assessment.decision}</dd>
            </div>
            <div>
              <dt>Severity</dt>
              <dd>{assessment.severity}</dd>
            </div>
            <div>
              <dt>Confidence</dt>
              <dd>{assessment.confidence.toFixed(2)}</dd>
            </div>
            <div>
              <dt>Artifact likelihood</dt>
              <dd>{assessment.artifactLikelihood.toFixed(2)}</dd>
            </div>
            <div>
              <dt>Model</dt>
              <dd>
                {assessment.modelName} {assessment.modelVersion}
              </dd>
            </div>
            <div>
              <dt>Prompt</dt>
              <dd>{assessment.promptVersion}</dd>
            </div>
          </dl>

          <p className="insp-summary">{assessment.summary}</p>

          {assessment.evidence.length > 0 ? (
            <ul className="insp-evidence">
              {assessment.evidence.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          ) : null}

          <p className="muted small">
            {assessment.recommendedAction}
            {assessment.aiUnavailable ? ' \u00b7 deterministic fallback, the model was unavailable' : ''}
          </p>
        </>
      ) : (
        <p className="muted small">
          Validation pending. The Worker schedules it when the detection is ingested.
        </p>
      )}
    </div>
  );
}

export function DetectionsPage() {
  const [detections, setDetections] = useState<Detection[] | null>(null);
  const [modelScores, setModelScores] = useState<EcgModelScore[]>([]);
  const [modelFlags, setModelFlags] = useState<DemoModelFlag[]>([]);
  const [convexError, setConvexError] = useState<string | undefined>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [configured, setConfigured] = useState(true);
  const [demoMode, setDemoMode] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useMemo(
    () => async () => {
      setBusy(true);
      try {
        const body = await fetchDetections(60);
        setDetections(body.detections);
        setModelScores(body.modelScores);
        setModelFlags(body.modelFlags);
        setConvexError(body.convexError);
        setConfigured(body.convexConfigured);
        setDemoMode(body.demoMode);
        setUpdatedAt(Date.now());
        setError(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'request failed');
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const selected = useMemo(() => {
    if (!detections || detections.length === 0) return null;
    return detections.find((entry) => entry.anomaly._id === selectedId) ?? detections[0];
  }, [detections, selectedId]);

  const devices = useMemo(
    () =>
      new Set([
        ...(detections ?? []).map((entry) => entry.anomaly.deviceId),
        ...modelScores.map((entry) => entry.deviceId),
      ]).size,
    [detections, modelScores],
  );

  if (
    error ||
    (!configured && !demoMode && modelScores.length === 0) ||
    (detections?.length === 0 && modelScores.length === 0)
  ) {
    const title = error
      ? 'Detection service unavailable'
      : !configured && !demoMode
        ? 'Detection service is not configured'
        : 'No model detections received';
    const message = error
      ? error.startsWith('502')
        ? 'The detections API returned 502. In local development, start the Worker with npm run dev:worker and check its terminal for Convex errors.'
        : `Could not load detections: ${error}`
      : !configured && !demoMode
        ? 'The Worker has no Convex deployment configured. Set CONVEX_SITE_URL for the Worker and retry.'
        : demoMode
          ? 'The local anomaly model is enabled, but no complete contiguous ECG window has been scored yet. Confirm the ESP32 is publishing and allow at least 10 one-second ECG batches to arrive.'
        : 'The API is available, but no ML detections have been recorded. Check that the model pipeline has submitted data, then retry.';

    return (
      <main id="main-content" className="det-page" tabIndex={-1}>
        <section className="det-error" role="alert">
          <p className="eyebrow">Model output</p>
          <h1>{title}</h1>
          <p>{message}</p>
          <button type="button" className="btn" onClick={() => void load()} disabled={busy}>
            {busy ? 'Retrying…' : 'Retry'}
          </button>
        </section>
      </main>
    );
  }

  return (
    <main id="main-content" className="det-page" tabIndex={-1}>
      <header className="det-bar">
        <div>
          <p className="eyebrow">Model output</p>
          <h1>Detections</h1>
        </div>
        <div className="det-stats">
          <span>
            <strong>{detections?.length ?? 0}</strong> detections
          </span>
          <span>
            <strong>{devices}</strong> devices
          </span>
          <span className="muted small">
            {busy ? 'refreshing…' : updatedAt ? `updated ${timeOf(updatedAt)}` : 'loading…'}
          </span>
          <button type="button" className="btn" onClick={() => void load()}>
            Refresh
          </button>
        </div>
      </header>

      {convexError ? <p className="notice notice--bad">{convexError}</p> : null}

      {modelScores.length > 0 ? (
        <section className="demo-scores" aria-labelledby="demo-scores-title">
          <div className="demo-scores-head">
            <div>
              <p className="eyebrow">Local inference · demo only</p>
              <h2 id="demo-scores-title">Local ECG model scores</h2>
            </div>
            <span className="tag tag--medium">In-app flags only</span>
          </div>
          <p className="muted small">
            Experimental, non-diagnostic single-lead scores from the local tCNN and optional GBM.
            These models are not validated on this device’s recordings and cannot localize an artery
            from one lead. Only anomaly scores above 0.75 create an in-app demo flag; no external
            notifications are sent.
          </p>
          <div className="demo-scores-grid">
            {modelScores.map((score) => (
              <article className="demo-score-card" key={score.deviceId}>
                {modelFlags.some(
                  (flag) => flag.deviceId === score.deviceId && flag.patientId === score.patientId,
                ) ? (
                  <div className="demo-score-flag" role="status">
                    High model score — experimental in-app flag, not a clinical alert.
                  </div>
                ) : null}
                <dl className="facts">
                  <div>
                    <dt>Device</dt>
                    <dd>{score.deviceId}</dd>
                  </div>
                  <div>
                    <dt>Patient</dt>
                    <dd>{score.patientId}</dd>
                  </div>
                  <div>
                    <dt>Scored</dt>
                    <dd>{new Date(score.scoredAt).toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Signal quality</dt>
                    <dd>{score.signalQuality === null ? 'not reported' : score.signalQuality.toFixed(2)}</dd>
                  </div>
                  <div>
                    <dt>Window check</dt>
                    <dd>{score.verifiedBy}-verified</dd>
                  </div>
                </dl>
                <div className="preds">
                  {score.heads.map((head) => (
                    <PredictionPanel key={head.head} head={head} />
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {detections === null ? (
        <p className="muted">Loading detections…</p>
      ) : detections.length === 0 ? (
        <p className="notice">No alert-level detections have been recorded. Local model scores, when available, are shown above.</p>
      ) : (
        <div className="det-split">
          <ul className="feed">
            {detections.map((detection) => {
              const { anomaly, assessment, heads } = detection;
              const top = headlineOf(heads);
              const isSelected = selected?.anomaly._id === anomaly._id;

              return (
                <li key={anomaly._id}>
                  <button
                    type="button"
                    className={isSelected ? 'feed-row feed-row--active' : 'feed-row'}
                    aria-current={isSelected}
                    onClick={() => setSelectedId(anomaly._id)}
                  >
                    <span className="feed-time">{timeOf(anomaly.timestamp)}</span>
                    <span className="feed-dev">{anomaly.deviceId}</span>
                    <span className="feed-label">{top ? top[0] : anomaly.type}</span>
                    <span className="feed-score">{anomaly.score.toFixed(2)}</span>
                    <span className={tone(assessment?.decision, assessment?.severity)}>
                      {assessment?.decision ?? anomaly.status}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="detail">{selected ? <Inspector detection={selected} /> : null}</div>
        </div>
      )}
    </main>
  );
}
