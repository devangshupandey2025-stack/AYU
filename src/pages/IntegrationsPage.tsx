import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@clerk/react';
import { Activity, Loader2, Moon, RefreshCw, Unlink, Watch } from 'lucide-react';
import { useApiToken } from '../hooks/useApiToken';
import {
  disconnect,
  getMe,
  getWearableDays,
  syncNow,
  startGoogleHealthConnect,
  type Me,
  type WearableDay,
} from '../lib/integrations/client';
import './IntegrationsPage.css';

const WINDOW_DAYS = 14;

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

function formatMinutes(minutes: number | null): string {
  if (minutes === null) return '—';
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return hours > 0 ? `${hours}h ${rest}m` : `${rest}m`;
}

function number(value: number | null, unit: string): string {
  return value === null ? '—' : `${Math.round(value * 10) / 10}${unit}`;
}

/** Latest day that actually carries a metric, so the panel is not blank by accident. */
function latestWithData(days: WearableDay[]): WearableDay | null {
  for (const day of days) {
    const hasAny =
      day.restingHr !== null ||
      day.hrvRmssdMs !== null ||
      day.spo2AvgPercent !== null ||
      day.respiratoryRateAvg !== null ||
      day.sleepMinutesAsleep !== null ||
      day.steps !== null ||
      day.activeMinutes !== null;
    if (hasAny) return day;
  }
  return null;
}

/**
 * Wearable.
 *
 * Shows what a connected smartwatch reports, and is explicit that it is synced
 * data rather than a live reading — the monitoring page streams from hardware, and
 * the two are never presented as the same kind of thing.
 */
export function IntegrationsPage() {
  const { isLoaded, isSignedIn } = useAuth();
  const getToken = useApiToken();
  const [searchParams, setSearchParams] = useSearchParams();

  const [me, setMe] = useState<Me | null>(null);
  const [days, setDays] = useState<WearableDay[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const connection = me?.connections[0] ?? null;

  const load = useCallback(
    async (quiet = false) => {
      if (!isSignedIn) {
        setMe(null);
        setDays([]);
        setLoading(false);
        return;
      }

      if (!quiet) setLoading(true);
      try {
        const token = await getToken();
        const profile = await getMe(token);
        setMe(profile);
        setDays(profile.connections.length > 0 ? await getWearableDays(token, WINDOW_DAYS) : []);
      } catch (error) {
        setStatus({ tone: 'error', message: `Could not load integrations: ${(error as Error).message}` });
      } finally {
        setLoading(false);
      }
    },
    [getToken, isSignedIn],
  );

  useEffect(() => {
    if (!isLoaded) return;
    void load();
  }, [isLoaded, load]);

  /**
   * Report the outcome of the OAuth return trip.
   *
   * The callback redirects here with a status, and the parameter is cleared
   * immediately so a refresh does not re-announce a connection that finished
   * minutes ago.
   */
  useEffect(() => {
    const outcome = searchParams.get('connected');
    if (!outcome) return;

    const messages: Record<string, Status> = {
      ok: { tone: 'ok', message: 'Watch connected. Data will sync automatically every few minutes.' },
      denied: { tone: 'warn', message: 'The connection was cancelled — no access was granted.' },
      failed: { tone: 'error', message: 'The connection could not be completed. Please try again.' },
    };

    setStatus(messages[outcome] ?? null);
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  const connect = useCallback(async () => {
    setBusy(true);
    setStatus(null);
    try {
      const url = await startGoogleHealthConnect(await getToken());
      window.location.assign(url);
    } catch (error) {
      setStatus({ tone: 'error', message: `Could not start the connection: ${(error as Error).message}` });
      setBusy(false);
    }
  }, [getToken]);

  const sync = useCallback(async () => {
    setBusy(true);
    setStatus(null);
    try {
      const outcome = await syncNow(await getToken());
      if (outcome.ok) {
        setStatus({
          tone: 'ok',
          message: `Synced ${outcome.readings} readings and ${outcome.days} days of daily metrics.`,
        });
      } else {
        setStatus({ tone: 'warn', message: `Sync completed with a problem: ${outcome.error}.` });
      }
      await load(true);
    } catch (error) {
      setStatus({ tone: 'error', message: `Sync failed: ${(error as Error).message}` });
    } finally {
      setBusy(false);
    }
  }, [getToken, load]);

  const remove = useCallback(async () => {
    const confirmed = window.confirm(
      'Disconnect the wearable? Synced history already stored stays available, but no new data will be pulled.',
    );
    if (!confirmed) return;

    setBusy(true);
    setStatus(null);
    try {
      await disconnect(await getToken());
      setStatus({ tone: 'ok', message: 'Watch disconnected.' });
      await load(true);
    } catch (error) {
      setStatus({ tone: 'error', message: `Could not disconnect: ${(error as Error).message}` });
    } finally {
      setBusy(false);
    }
  }, [getToken, load]);

  const latest = useMemo(() => latestWithData(days), [days]);

  if (!isLoaded || loading) {
    return (
      <div className="wearable-page">
        <p className="wearable-loading">
          <Loader2 size={16} className="wearable-spin" /> Loading…
        </p>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="wearable-page">
        <header className="wearable-head">
          <p className="wearable-sub">
            Connecting a watch needs an account, so that the data is tied to you and to nobody else.
          </p>
        </header>
        <section className="wearable-card">
          <p className="wearable-empty">
            <Link className="wearable-link" to="/login">
              Sign in
            </Link>{' '}
            to connect a Fitbit or Pixel Watch.
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className="wearable-page">
      <header className="wearable-head">
        <p className="wearable-sub">
          Data is pulled from the Google Health API, which covers Fitbit and Pixel Watch devices. It
          is device-computed data, synced periodically — it is not a live stream and does not drive
          the heart animation or the deviation alerts, which stay with the continuous sensor.
        </p>
      </header>

      {status && <p className={`wearable-status wearable-status--${status.tone}`}>{status.message}</p>}

      {!connection ? (
        <section className="wearable-card">
          <h2>Connect a watch</h2>
          <p className="wearable-note">
            Granting access lets OccluSense read heart rate, heart rate variability, oxygen
            saturation, respiratory rate, sleep and activity. Access is read-only and can be revoked
            at any time, here or from your Google account.
          </p>
          <button type="button" className="wearable-primary" onClick={connect} disabled={busy}>
            {busy ? <Loader2 size={15} className="wearable-spin" /> : <Watch size={15} />}
            {busy ? 'Opening Google…' : 'Connect your watch'}
          </button>
        </section>
      ) : (
        <>
          <section className="wearable-card">
            <div className="wearable-card-head">
              <h2>Connection</h2>
              <div className="wearable-actions">
                <button type="button" className="wearable-ghost" onClick={sync} disabled={busy}>
                  <RefreshCw size={14} className={busy ? 'wearable-spin' : undefined} />
                  Sync now
                </button>
                <button type="button" className="wearable-danger" onClick={remove} disabled={busy}>
                  <Unlink size={14} />
                  Disconnect
                </button>
              </div>
            </div>

            <dl className="wearable-meta">
              <div>
                <dt>Patient</dt>
                <dd>{me?.displayCode ?? '—'}</dd>
              </div>
              <div>
                <dt>Last sync</dt>
                <dd>{connection.lastSyncMs === null ? 'not yet' : formatStamp(connection.lastSyncMs)}</dd>
              </div>
              <div>
                <dt>Days available</dt>
                <dd>{connection.daysAvailable}</dd>
              </div>
              <div>
                <dt>Latest day</dt>
                <dd>{connection.latestDate ?? '—'}</dd>
              </div>
            </dl>

            {connection.lastSyncError && (
              <p className="wearable-status wearable-status--warn">
                Last sync reported: {connection.lastSyncError}
              </p>
            )}
          </section>

          <section className="wearable-card">
            <h2>Latest daily measures</h2>
            {latest === null ? (
              <p className="wearable-empty">
                No wearable metrics stored yet. Try <strong>Sync now</strong> — a watch that has not
                been worn recently has nothing to report.
              </p>
            ) : (
              <>
                <p className="wearable-stamp">Recorded {latest.date} · device-computed, not a live reading</p>
                <div className="wearable-metrics">
                  <div className="wearable-metric">
                    <Activity size={14} />
                    <span className="wearable-metric__label">Resting heart rate</span>
                    <span className="wearable-metric__value">{number(latest.restingHr, ' bpm')}</span>
                  </div>
                  <div className="wearable-metric">
                    <Activity size={14} />
                    <span className="wearable-metric__label">Heart rate variability</span>
                    <span className="wearable-metric__value">{number(latest.hrvRmssdMs, ' ms')}</span>
                  </div>
                  <div className="wearable-metric">
                    <Activity size={14} />
                    <span className="wearable-metric__label">Oxygen saturation</span>
                    <span className="wearable-metric__value">{number(latest.spo2AvgPercent, ' %')}</span>
                  </div>
                  <div className="wearable-metric">
                    <Activity size={14} />
                    <span className="wearable-metric__label">Respiratory rate</span>
                    <span className="wearable-metric__value">{number(latest.respiratoryRateAvg, ' /min')}</span>
                  </div>
                  <div className="wearable-metric">
                    <Moon size={14} />
                    <span className="wearable-metric__label">Sleep</span>
                    <span className="wearable-metric__value">{formatMinutes(latest.sleepMinutesAsleep)}</span>
                  </div>
                  <div className="wearable-metric">
                    <Activity size={14} />
                    <span className="wearable-metric__label">Steps</span>
                    <span className="wearable-metric__value">
                      {latest.steps === null ? '—' : latest.steps.toLocaleString()}
                    </span>
                  </div>
                  <div className="wearable-metric">
                    <Activity size={14} />
                    <span className="wearable-metric__label">Active minutes</span>
                    <span className="wearable-metric__value">
                      {latest.activeMinutes === null ? '—' : `${latest.activeMinutes} min`}
                    </span>
                  </div>
                </div>
              </>
            )}
          </section>

          {days.length > 0 && (
            <section className="wearable-card">
              <h2>Recent days</h2>
              <div className="wearable-table-wrap">
                <table className="wearable-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Resting HR</th>
                      <th>HRV</th>
                      <th>SpO2</th>
                      <th>Resp</th>
                      <th>Sleep</th>
                      <th>Steps</th>
                      <th>Active</th>
                    </tr>
                  </thead>
                  <tbody>
                    {days.map((day) => (
                      <tr key={day.date}>
                        <td>{day.date}</td>
                        <td>{day.restingHr === null ? '—' : Math.round(day.restingHr)}</td>
                        <td>{day.hrvRmssdMs === null ? '—' : Math.round(day.hrvRmssdMs)}</td>
                        <td>{day.spo2AvgPercent === null ? '—' : `${Math.round(day.spo2AvgPercent)}%`}</td>
                        <td>{day.respiratoryRateAvg === null ? '—' : Math.round(day.respiratoryRateAvg)}</td>
                        <td>{formatMinutes(day.sleepMinutesAsleep)}</td>
                        <td>{day.steps === null ? '—' : day.steps.toLocaleString()}</td>
                        <td>{day.activeMinutes === null ? '—' : day.activeMinutes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

export default IntegrationsPage;
