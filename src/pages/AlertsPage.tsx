import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Mail, Phone, PhoneCall, RefreshCw } from 'lucide-react';
import { useApiToken } from '../hooks/useApiToken';
import {
  getChannelDiagnostics,
  getNotificationLog,
  sendTestAlert,
  type ChannelName,
  type ChannelReport,
  type ChannelDiagnostics,
  type LogEntry,
} from '../lib/alerts/client';
import { fetchDetections, type DemoModelFlag } from '../lib/detections/client';
import './AlertsPage.css';

const CHANNEL_META: Record<ChannelName, { label: string; icon: typeof Mail; blurb: string }> = {
  email: {
    label: 'Email',
    icon: Mail,
    blurb: 'The record. Full detail and links, no urgency implied.',
  },
  sms: {
    label: 'SMS',
    icon: Phone,
    blurb: 'Time-sensitive. Short enough to read on a lock screen.',
  },
  call: {
    label: 'Phone call',
    icon: PhoneCall,
    blurb: 'The escalation. High severity only, because a call cannot be ignored.',
  },
};

type Tone = 'ok' | 'warn' | 'error';

function formatStamp(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function outcomeTone(outcome: string): Tone {
  if (outcome === 'sent') return 'ok';
  if (outcome === 'throttled' || outcome === 'skipped') return 'warn';
  return 'error';
}

export function AlertsPage() {
  const isLoaded = true;
  const isSignedIn = false;
  const getToken = useApiToken();

  const [diagnostics, setDiagnostics] = useState<ChannelDiagnostics | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<ChannelName | null>(null);
  const [results, setResults] = useState<Partial<Record<ChannelName, ChannelReport>>>({});
  const [error, setError] = useState<string | null>(null);
  const [demoFlags, setDemoFlags] = useState<DemoModelFlag[]>([]);
  const [demoFlagsLoading, setDemoFlagsLoading] = useState(true);
  const [demoFlagsError, setDemoFlagsError] = useState<string | null>(null);

  const load = useCallback(
    async (quiet = false) => {
      if (!isSignedIn) {
        setDiagnostics(null);
        setLog([]);
        setLoading(false);
        return;
      }

      if (!quiet) setLoading(true);
      setError(null);
      try {
        const token = await getToken();
        const [diag, entries] = await Promise.all([
          getChannelDiagnostics(token),
          getNotificationLog(token),
        ]);
        setDiagnostics(diag);
        setLog(entries);
      } catch (caught) {
        setError(`Could not load alert diagnostics: ${(caught as Error).message}`);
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

  useEffect(() => {
    let active = true;
    const refreshDemoFlags = async () => {
      try {
        const response = await fetchDetections(60);
        if (active) {
          setDemoFlags(response.demoMode ? response.modelFlags : []);
          setDemoFlagsError(null);
        }
      } catch (caught) {
        if (active) {
          setDemoFlagsError(caught instanceof Error ? caught.message : 'Could not load model flags.');
        }
      } finally {
        if (active) setDemoFlagsLoading(false);
      }
    };

    void refreshDemoFlags();
    const timer = window.setInterval(() => void refreshDemoFlags(), 20_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const test = useCallback(
    async (channel: ChannelName) => {
      setBusy(channel);
      setError(null);
      try {
        const report = await sendTestAlert(await getToken(), channel, 'high');
        setResults((previous) => ({ ...previous, [channel]: report }));
        // Refresh the log so the attempt just made appears in it.
        setLog(await getNotificationLog(await getToken()));
      } catch (caught) {
        setError(`The test request itself failed: ${(caught as Error).message}`);
      } finally {
        setBusy(null);
      }
    },
    [getToken],
  );

  if (!isLoaded || loading) {
    return (
      <div className="alerts-page">
        <p className="alerts-loading">
          <Loader2 size={16} className="alerts-spin" /> Loading…
        </p>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="alerts-page">
        <header className="alerts-head">
          <p className="alerts-sub">
            External alert channels are disabled in demo mode. High local anomaly scores appear here
            as experimental in-app flags only.
          </p>
        </header>
        <section className="alerts-card">
          <div className="alerts-card-head">
            <h2><AlertTriangle size={16} /> Experimental model flags</h2>
            <span className="alerts-pill alerts-pill--warn">In-app only</span>
          </div>
          <p className="alerts-note">
            A local anomaly score above 0.75 creates an in-app flag. The model is not validated on
            this device; this is not a diagnosis and does not send SMS, email, or calls.
          </p>
          {demoFlagsError ? (
            <p className="alerts-status alerts-status--error">{demoFlagsError}</p>
          ) : demoFlagsLoading ? (
            <p className="alerts-note">Checking for a current model flag…</p>
          ) : demoFlags.length > 0 ? (
            <div className="alerts-channels">
              {demoFlags.map((flag) => (
                <article className="alerts-channel" key={flag.deviceId}>
                  <div className="alerts-channel-head">
                    <AlertTriangle size={15} />
                    <h3>High anomaly score</h3>
                    <span className="alerts-pill alerts-pill--warn">Experimental</span>
                  </div>
                  <dl className="alerts-meta">
                    <div><dt>Patient</dt><dd>{flag.patientId}</dd></div>
                    <div><dt>Device</dt><dd>{flag.deviceId}</dd></div>
                    <div><dt>Model score</dt><dd>{flag.risk.toFixed(3)}</dd></div>
                    <div><dt>Raised</dt><dd>{formatStamp(flag.raisedAt)}</dd></div>
                    <div><dt>Last high score</dt><dd>{formatStamp(flag.lastSeenAt)}</dd></div>
                    <div>
                      <dt>Signal quality</dt>
                      <dd>{flag.signalQuality === null ? 'not reported' : flag.signalQuality.toFixed(2)}</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
          ) : (
            <p className="alerts-note">No current in-app model flags (score &gt; 0.75).</p>
          )}
        </section>
      </div>
    );
  }

  const twilio = diagnostics?.twilio;
  const hasBlockers = (twilio?.blockers.length ?? 0) > 0;

  return (
    <div className="alerts-page">
      <header className="alerts-head">
        <p className="alerts-sub">
          The pipeline raises an alert when a patient deviates from their own rolling baseline, then
          routes it by severity: email always, SMS from medium, and a phone call only at high. This
          page reports whether each channel can actually deliver, and sends a real message on demand.
        </p>
      </header>

      {error && <p className="alerts-status alerts-status--error">{error}</p>}

      {hasBlockers && (
        <section className="alerts-card alerts-card--blocked">
          <div className="alerts-card-head">
            <h2>
              <AlertTriangle size={16} /> Twilio cannot deliver yet
            </h2>
            <span className="alerts-pill alerts-pill--error">Action required</span>
          </div>
          <p className="alerts-note">
            These are account-level requirements, not code problems: on a Trial account Twilio only
            carries content it already holds, so the message this application composes is rejected
            before it is sent. The specific restrictions are listed below.
          </p>
          <ul className="alerts-blockers">
            {twilio?.blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="alerts-card">
        <div className="alerts-card-head">
          <h2>Channels</h2>
          <button type="button" className="alerts-ghost" onClick={() => load()} disabled={busy !== null}>
            <RefreshCw size={14} /> Re-check
          </button>
        </div>

        <div className="alerts-channels">
          {diagnostics?.channels.map((config) => {
            const meta = CHANNEL_META[config.channel];
            const Icon = meta.icon;
            const report = results[config.channel];

            return (
              <article key={config.channel} className="alerts-channel">
                <div className="alerts-channel-head">
                  <Icon size={15} />
                  <h3>{meta.label}</h3>
                  <span
                    className={`alerts-pill alerts-pill--${config.configured ? 'ok' : 'warn'}`}
                  >
                    {config.configured ? 'configured' : 'incomplete'}
                  </span>
                </div>

                <p className="alerts-channel-blurb">{meta.blurb}</p>

                <dl className="alerts-meta">
                  <div>
                    <dt>Destination</dt>
                    <dd>{config.destination ?? '—'}</dd>
                  </div>
                  <div>
                    <dt>Present</dt>
                    <dd>{config.present.length > 0 ? config.present.join(', ') : '—'}</dd>
                  </div>
                  {config.missing.length > 0 && (
                    <div>
                      <dt>Missing</dt>
                      <dd className="alerts-missing">{config.missing.join(', ')}</dd>
                    </div>
                  )}
                </dl>

                <button
                  type="button"
                  className="alerts-primary"
                  onClick={() => test(config.channel)}
                  disabled={busy !== null}
                >
                  {busy === config.channel ? (
                    <Loader2 size={14} className="alerts-spin" />
                  ) : (
                    <Icon size={14} />
                  )}
                  {busy === config.channel ? 'Sending…' : `Send test ${meta.label.toLowerCase()}`}
                </button>

                {report && (
                  <div className={`alerts-result alerts-result--${outcomeTone(report.outcome)}`}>
                    <strong>{report.outcome}</strong>
                    {report.providerId && <span> · {report.providerId}</span>}
                    {report.errorCode && <span> · code {report.errorCode}</span>}
                    {report.errorMessage && <p>{report.errorMessage}</p>}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {twilio && (
        <section className="alerts-card">
          <div className="alerts-card-head">
            <h2>Twilio account</h2>
            <span
              className={`alerts-pill alerts-pill--${twilio.reachable ? 'ok' : 'error'}`}
            >
              {twilio.reachable ? 'reachable' : 'unreachable'}
            </span>
          </div>

          {twilio.errorMessage && (
            <p className="alerts-status alerts-status--error">{twilio.errorMessage}</p>
          )}

          <dl className="alerts-meta">
            <div>
              <dt>Account status</dt>
              <dd>{twilio.accountStatus ?? '—'}</dd>
            </div>
            <div>
              <dt>Account type</dt>
              <dd>{twilio.accountType ?? '—'}</dd>
            </div>
            <div>
              <dt>Owned numbers</dt>
              <dd className={twilio.ownedNumbers.length === 0 ? 'alerts-missing' : undefined}>
                {twilio.ownedNumbers.length === 0
                  ? 'none'
                  : twilio.ownedNumbers
                      .map(
                        (row) =>
                          `${row.number} (${[row.sms && 'sms', row.voice && 'voice']
                            .filter(Boolean)
                            .join('/') || 'no capability'})`,
                      )
                      .join(', ')}
              </dd>
            </div>
            <div>
              <dt>Verified callers</dt>
              <dd className={twilio.verifiedCallers.length === 0 ? 'alerts-missing' : undefined}>
                {twilio.verifiedCallers.length === 0
                  ? 'none'
                  : twilio.verifiedCallers.join(', ')}
              </dd>
            </div>
          </dl>

          <p className="alerts-note">
            A Trial account can only message numbers verified in the console. Verified callers:{' '}
            {twilio.verifiedCallers.length}. Owned numbers: {twilio.ownedNumbers.length}.
          </p>
          <p className="alerts-note">
            Both reading zero is expected and is not the problem it looks like: a trial number is
            provisioned separately and appears in neither list, yet it does send — the call log shows
            completed calls from it. The counts are shown for completeness, not as a verdict.
          </p>
        </section>
      )}

      {diagnostics && (
        <section className="alerts-card">
          <h2>Call script</h2>
          <p className="alerts-note">
            The alert is spoken by Twilio&apos;s built-in text-to-speech. With a public origin,
            Twilio fetches the script from this Worker and posts the keypad result back, so the
            call can ask for an acknowledgement; without one it rings, speaks, and hangs up.
          </p>
          <dl className="alerts-meta">
            <div>
              <dt>Public origin</dt>
              <dd>{diagnostics.voice.publicBaseUrlSet ? 'set' : 'not set'}</dd>
            </div>
            <div>
              <dt>Call behaviour</dt>
              <dd>{diagnostics.voice.interactive ? 'speaks and gathers' : 'one-shot'}</dd>
            </div>
          </dl>
        </section>
      )}

      <section className="alerts-card">
        <h2>Recent attempts</h2>
        {log.length === 0 ? (
          <p className="alerts-note">
            No notification has been attempted yet. The pipeline only fires when a device that has a
            patient attached deviates from its own baseline — use the test buttons above to exercise
            a channel directly.
          </p>
        ) : (
          <div className="alerts-table-wrap">
            <table className="alerts-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Channel</th>
                  <th>Outcome</th>
                  <th>Kind</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {log.map((entry, index) => (
                  <tr key={`${entry.ts}-${entry.channel}-${index}`}>
                    <td>{formatStamp(entry.ts)}</td>
                    <td>{entry.channel}</td>
                    <td>
                      <span className={`alerts-pill alerts-pill--${outcomeTone(entry.outcome)}`}>
                        {entry.outcome}
                      </span>
                    </td>
                    <td>{entry.kind.replace(/_/g, ' ')}</td>
                    <td className="alerts-detail">
                      {entry.errorCode ? `code ${entry.errorCode} — ` : ''}
                      {entry.errorMessage ?? entry.providerId ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default AlertsPage;
