import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchDetections, type Detection } from '../lib/detections/client';
import '../pages/detections.css';

/**
 * In-app pop-ups for new model detections.
 *
 * Polls the same endpoint the detections page uses. The Worker's pass runs on a
 * cron and the validator adds a delay on top, so this is polling rather than
 * pushing — and 15 s is well inside the delay before a detection exists at all.
 *
 * The first successful fetch *seeds* the seen-set rather than notifying: opening
 * the console should not fire a wall of pop-ups for yesterday's history. Only
 * detections that appear after that are announced.
 *
 * These are notifications, not alarms. The validator decides whether a detection
 * deserves a clinician — many are suppressed as artifact — so the pop-up reports
 * the decision rather than second-guessing it.
 */
const POLL_MS = 15_000;
const MAX_VISIBLE = 4;

export function DetectionToaster() {
  const [toasts, setToasts] = useState<Detection[]>([]);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    let cancelled = false;

    const poll = async () => {
      try {
        const body = await fetchDetections(15);
        if (cancelled) return;

        const ids = body.detections.map((entry) => entry.anomaly._id);
        if (seen.current === null) {
          seen.current = new Set(ids);
          return;
        }

        const fresh = body.detections.filter((entry) => !seen.current?.has(entry.anomaly._id));
        for (const id of ids) seen.current.add(id);
        if (fresh.length > 0) {
          setToasts((current) => [...fresh, ...current].slice(0, MAX_VISIBLE));
        }
      } catch {
        // A failed poll is not worth surfacing: the page itself reports the
        // problem, and a pop-up about a failed fetch would be noise.
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div className="det-toasts" role="status" aria-live="polite">
      {toasts.map((detection) => {
        const { anomaly, assessment } = detection;
        const high =
          assessment?.severity === 'HIGH' ||
          assessment?.severity === 'CRITICAL' ||
          assessment?.decision === 'ESCALATE';

        return (
          <div
            key={anomaly._id}
            className={high ? 'det-toast det-toast--high' : 'det-toast'}
          >
            <div className="det-toast-head">
              <strong>
                {anomaly.type.replace(/_/g, ' ')} &middot; {anomaly.score.toFixed(2)}
              </strong>
              <span className="det-muted det-small">{anomaly.deviceId}</span>
            </div>

            <p className="det-toast-body">
              {anomaly.model} v{anomaly.modelVersion} detected{' '}
              {assessment ? `and the validator assessed it as ${assessment.decision}` : '; validation pending'}
              {assessment ? ` (${assessment.severity.toLowerCase()}).` : '.'}
            </p>

            <div className="det-toast-actions">
              <Link className="det-muted" to="/detections">
                View details
              </Link>
              <button
                type="button"
                onClick={() =>
                  setToasts((current) => current.filter((item) => item.anomaly._id !== anomaly._id))
                }
              >
                Dismiss
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
