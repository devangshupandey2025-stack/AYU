import type { Env } from './env';
import { signVoiceToken } from './voiceToken';

/**
 * Outbound alert notifications.
 *
 * Three channels, chosen because each covers a different urgency:
 *
 *   email (Resend)   — the record. Full detail, links, no urgency implied.
 *   SMS   (Twilio)   — time-sensitive. Short, actionable, survives a locked phone.
 *   call  (Twilio)   — the escalation. Reserved for high severity, because a phone
 *                      call is disruptive and cannot be ignored.
 *
 * Everything here is best-effort and isolated per channel: one provider being down
 * must never stop the others, and must never fail the analysis pass that raised
 * the alert. Failures are logged, not thrown.
 *
 * No SDKs. All three providers are plain HTTPS with an auth header, so these are
 * `fetch` calls rather than three more dependencies in a Worker bundle.
 */

export type Severity = 'info' | 'medium' | 'high';

export interface AlertNotification {
  patientId: string;
  deviceId: string;
  kind: string;
  severity: Severity;
  message: string;
  value: number;
  baseline: number;
  zScore: number;
  /**
   * The `alerts` row this notification came from.
   *
   * Needed to build the signed call token and to write acknowledgement state back.
   * Absent for ad-hoc sends (the diagnostics page), which fall back to a one-shot
   * call with inline TwiML.
   */
  alertId?: number;
  /** Overrides the configured destination — used when escalating to a second person. */
  to?: string;
}

/**
 * What happened on one channel.
 *
 * `unconfigured` is separate from `failed` on purpose. They look identical to a
 * caller that only sees a boolean, but they need opposite responses: a failure means
 * the provider rejected the message and someone should look at it, while
 * `unconfigured` means no send was attempted because a binding is empty. Collapsing
 * them is what let an empty `TWILIO_FROM_NUMBER` read as a transient Twilio outage
 * rather than as "you have not bought a number".
 */
export type ChannelOutcome = 'sent' | 'skipped' | 'failed' | 'throttled' | 'unconfigured';

/** One channel's outcome, carrying the provider's own words when it refused. */
export interface ChannelReport {
  outcome: ChannelOutcome;
  /** Resend message id or Twilio SID, when the provider accepted the request. */
  providerId?: string;
  /** Twilio error code (e.g. 21606) or Resend error name. */
  errorCode?: string;
  errorMessage?: string;
}

export interface DispatchResult {
  email: ChannelReport;
  sms: ChannelReport;
  call: ChannelReport;
  reason?: string;
}

/** A channel that was never attempted is a skip, not a failure. */
const SKIPPED: ChannelReport = { outcome: 'skipped' };
const UNCONFIGURED = (detail: string): ChannelReport => ({
  outcome: 'unconfigured',
  errorMessage: detail,
});

/**
 * Read a provider's error body.
 *
 * Both Twilio and Resend return JSON with different key names, and a non-JSON body
 * (an HTML error page from an edge proxy) is still worth surfacing rather than
 * swallowing — an empty error message is what makes these failures undiagnosable.
 */
async function readProviderError(response: Response): Promise<{
  errorCode?: string;
  errorMessage?: string;
}> {
  const text = await response.text().catch(() => '');
  try {
    const body = JSON.parse(text) as {
      code?: number | string;
      message?: string;
      name?: string;
      error?: string;
    };
    return {
      errorCode: body.code !== undefined ? String(body.code) : body.name,
      errorMessage: body.message ?? body.error ?? text.slice(0, 300),
    };
  } catch {
    return { errorMessage: text.slice(0, 300) || `HTTP ${response.status}` };
  }
}

// ---------------------------------------------------------------------------
// Channel configuration
// ---------------------------------------------------------------------------

/**
 * Severity routing.
 *
 * `info` never pages anyone — it is recorded and emailed only if email is on.
 * `high` is the only severity that places a call, and a call is the operation that
 * can wake someone up, so it stays narrow.
 */
const ROUTING: Record<Severity, { email: boolean; sms: boolean; call: boolean }> = {
  info: { email: true, sms: false, call: false },
  medium: { email: true, sms: true, call: false },
  high: { email: true, sms: true, call: true },
};

/**
 * Cooldown per (patient, kind).
 *
 * An alert that stays open would otherwise re-notify on every cron tick — a
 * patient sitting above threshold for ten minutes would generate ten SMS and, at
 * high severity, ten phone calls. Ten minutes is long enough to be useful and
 * short enough that an unresolved high-severity alert is repeated.
 */
const COOLDOWN_MS = 10 * 60 * 1000;

/**
 * In-isolate cooldown, kept as a fast path.
 *
 * On its own this is not a guarantee — it is per-isolate, so two concurrent
 * isolates can each notify once. `claimNotification` below consults D1 for the
 * cross-isolate truth; this map just avoids a query on the common path.
 */
const recentNotifications = new Map<string, number>();

function withinCooldown(key: string, now: number): boolean {
  const last = recentNotifications.get(key);
  return last !== undefined && now - last < COOLDOWN_MS;
}

function markNotified(key: string, now: number): void {
  recentNotifications.set(key, now);
  // Keep the map from growing without bound in a long-lived isolate.
  if (recentNotifications.size > 500) {
    for (const [existing, at] of recentNotifications) {
      if (now - at > COOLDOWN_MS) recentNotifications.delete(existing);
    }
  }
}

/**
 * Claim the right to notify, or decline because someone already did.
 *
 * The in-memory map is free, so it is checked first, but the decision that counts
 * is made against `notification_log` in D1 — the one record every isolate shares.
 * Without this, scaling past a single isolate silently multiplies every alert, and
 * at high severity that multiplier applies to the phone call channel.
 */
export async function claimNotification(
  env: Env,
  patientId: string,
  kind: string,
  now: number,
): Promise<boolean> {
  const key = `${patientId}:${kind}`;
  if (withinCooldown(key, now)) return false;

  try {
    const last = await env.DB.prepare(
      `SELECT ts FROM notification_log
        WHERE patient_id = ? AND kind = ? AND outcome = 'sent'
        ORDER BY ts DESC LIMIT 1`,
    )
      .bind(patientId, kind)
      .first<{ ts: number }>();

    if (last && now - last.ts < COOLDOWN_MS) {
      // Adopt the other isolate's timestamp so the next tick is a cheap hit.
      markNotified(key, last.ts);
      return false;
    }
  } catch (error) {
    // Fail open. A failed dedupe lookup risks a duplicate alert; failing closed
    // would risk silence, which is the worse of the two.
    console.error('[notify] dedupe lookup failed, proceeding', error);
  }

  return true;
}

/** Record what each channel actually did — the audit trail, and the next dedupe. */
export async function logNotification(
  env: Env,
  alert: AlertNotification,
  channel: string,
  report: ChannelReport,
  now: number,
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO notification_log
         (patient_id, kind, severity, channel, outcome, provider_id, error_code, error_message, ts)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    )
      .bind(
        alert.patientId,
        alert.kind,
        alert.severity,
        channel,
        report.outcome,
        report.providerId ?? null,
        report.errorCode ?? null,
        report.errorMessage ?? null,
        now,
      )
      .run();
  } catch (error) {
    console.error('[notify] failed to record notification', error);
  }
}

// ---------------------------------------------------------------------------
// Rate limits
// ---------------------------------------------------------------------------

/**
 * Per-channel ceilings, enforced over a sliding window.
 *
 * The cooldown above dedupes a single alert *kind*, but it says nothing about
 * volume. A patient who is genuinely deteriorating raises several distinct kinds
 * at once, and each one clears its own cooldown independently. Ten sensors
 * crossing threshold in the same minute would otherwise mean ten SMS and, at high
 * severity, ten phone calls.
 *
 * So these are the backstop: a hard ceiling on what one channel can emit per
 * window, no matter how many alerts fire or how serious they are. Calls are capped
 * hardest and given the widest gap, because a phone that rings repeatedly stops
 * reading as an alarm and becomes something the recipient silences — which defeats
 * the point of having a call channel at all.
 */
const RATE_LIMITS: Record<string, { max: number; windowMs: number; minGapMs: number }> = {
  email: { max: 12, windowMs: 60_000, minGapMs: 0 },
  sms: { max: 5, windowMs: 60_000, minGapMs: 3_000 },
  call: { max: 2, windowMs: 60_000, minGapMs: 30_000 },
};

/** Send timestamps per channel, pruned to the widest window in use. */
const channelHistory = new Map<string, number[]>();

/**
 * Consume one slot on a channel, or refuse.
 *
 * `minGapMs` is checked before the budget so two calls can never start back to
 * back even when the window has room. Same per-isolate caveat as the cooldown:
 * this is a strong guard against a runaway loop, not a distributed guarantee.
 */
function allow(channel: string, now: number): boolean {
  const limit = RATE_LIMITS[channel];
  if (!limit) return true;

  const history = (channelHistory.get(channel) ?? []).filter((at) => now - at < limit.windowMs);
  channelHistory.set(channel, history);

  const last = history[history.length - 1];
  if (limit.minGapMs > 0 && last !== undefined && now - last < limit.minGapMs) {
    return false;
  }
  if (history.length >= limit.max) {
    return false;
  }

  history.push(now);
  return true;
}

/**
 * Durable ceiling per channel, per hour.
 *
 * The two limits above are both too narrow to catch the failure that actually happened:
 * a test harness created a dozen synthetic patients, and because the cooldown is keyed
 * per `(patient, kind)`, every one of them cleared it independently. The per-isolate
 * window did not help either — it is counted in memory, so it resets on every isolate
 * change and allows a fresh 12 emails each minute it starts over.
 *
 * This is the backstop those two miss: a hard ceiling on outbound provider calls for a
 * channel, counted from `notification_log`, which every isolate shares. It bounds
 * traffic regardless of how many patients exist or how many isolates are running.
 *
 * Deliberately counts `failed` attempts as well as `sent` ones. The point is to bound
 * outbound API calls, and a provider that is refusing everything still costs a request
 * per attempt — counting only successes would let a broken integration be retried without
 * limit, which is the opposite of a limit.
 */
const HOURLY_CAP: Record<string, number> = { email: 20, sms: 10, call: 4 };

function hourlyCap(env: Env, channel: string): number {
  const override = {
    email: env.ALERT_EMAIL_HOURLY_CAP,
    sms: env.ALERT_SMS_HOURLY_CAP,
    call: env.ALERT_CALL_HOURLY_CAP,
  }[channel];

  const parsed = Number(override ?? '');
  // A missing or nonsensical override falls back to the code default; an explicit `0`
  // is honoured, because "never send this channel" is a legitimate thing to want.
  return override !== undefined && Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : (HOURLY_CAP[channel] ?? Infinity);
}

async function withinHourlyCap(env: Env, channel: string, now: number): Promise<boolean> {
  const cap = hourlyCap(env, channel);
  if (cap === 0) return false;

  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM notification_log
      WHERE channel = ?1 AND outcome IN ('sent', 'failed') AND ts >= ?2`,
  )
    .bind(channel, now - 3_600_000)
    .first<{ n: number }>();

  return (row?.n ?? 0) < cap;
}

// ---------------------------------------------------------------------------
// Resend — email
// ---------------------------------------------------------------------------

function renderEmail(alert: AlertNotification): { subject: string; html: string } {
  const direction = alert.value >= alert.baseline ? 'above' : 'below';
  const severityLabel = alert.severity.toUpperCase();

  return {
    subject: `[${severityLabel}] ${alert.patientId} — ${alert.kind.replace(/_/g, ' ')}`,
    html: `
      <h2 style="margin:0 0 8px">${alert.kind.replace(/_/g, ' ')}</h2>
      <p style="margin:0 0 16px;color:#555">${alert.message}</p>
      <table cellpadding="6" style="border-collapse:collapse;font-family:system-ui,sans-serif;font-size:14px">
        <tr><td><b>Patient</b></td><td>${alert.patientId}</td></tr>
        <tr><td><b>Device</b></td><td>${alert.deviceId}</td></tr>
        <tr><td><b>Value</b></td><td>${alert.value.toFixed(1)}</td></tr>
        <tr><td><b>Personal baseline</b></td><td>${alert.baseline.toFixed(1)}</td></tr>
        <tr><td><b>Deviation</b></td><td>${alert.zScore.toFixed(2)} SD ${direction}</td></tr>
      </table>
      <p style="margin-top:20px;color:#888;font-size:12px">
        Simulation and decision support only — not a diagnostic device.
      </p>
    `,
  };
}

export async function sendEmail(env: Env, alert: AlertNotification): Promise<ChannelReport> {
  const key = env.RESEND_API_KEY;
  const to = env.ALERT_EMAIL_TO;
  if (!key) return UNCONFIGURED('RESEND_API_KEY is not set');
  if (!to) return UNCONFIGURED('ALERT_EMAIL_TO is not set');

  const { subject, html } = renderEmail(alert);

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      // `onboarding@resend.dev` is the only sender Resend accepts without a
      // verified domain. `alerts@resend.dev` is not a real address and returns 403.
      // `||`, not `??`: these vars are written as `ALERT_EMAIL_FROM=` in .dev.vars,
      // and an empty string is not nullish, so `??` keeps the empty value and Resend
      // rejects the send. The channel then reads as configured while every message
      // fails, which is the least diagnosable version of this bug.
      from: env.ALERT_EMAIL_FROM || 'OccluSense <onboarding@resend.dev>',
      to: to.split(',').map((address) => address.trim()).filter(Boolean),
      subject,
      html,
    }),
  });

  if (!response.ok) {
    const error = await readProviderError(response);
    console.error('[notify] resend failed:', response.status, error);
    return { outcome: 'failed', ...error };
  }

  const body = (await response.json().catch(() => ({}))) as { id?: string };
  return { outcome: 'sent', providerId: body.id };
}

// ---------------------------------------------------------------------------
// Twilio — SMS and voice
// ---------------------------------------------------------------------------

function twilioAuth(env: Env): { url: string; headers: Record<string, string> } | null {
  const sid = env.TWILIO_ACCOUNT_SID;
  const token = env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) return null;

  return {
    url: `https://api.twilio.com/2010-04-01/Accounts/${sid}`,
    headers: {
      // Twilio uses HTTP Basic with the account SID as the username.
      authorization: `Basic ${btoa(`${sid}:${token}`)}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
  };
}

/** SMS is deliberately terse — it is read on a lock screen. */
export async function sendSms(env: Env, alert: AlertNotification): Promise<ChannelReport> {
  const auth = twilioAuth(env);
  const to = alert.to || env.ALERT_SMS_TO;
  const from = env.TWILIO_FROM_NUMBER;
  if (!auth) return UNCONFIGURED('TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN is not set');
  if (!from) {
    // The single most common reason this channel is dead, so it says so outright.
    return UNCONFIGURED(
      'TWILIO_FROM_NUMBER is not set — a Trial or paid account must own a number before it can send SMS',
    );
  }
  if (!to) return UNCONFIGURED('ALERT_SMS_TO is not set');

  const body = [
    `${alert.severity.toUpperCase()} · ${alert.patientId}`,
    alert.message.slice(0, 140),
  ].join('\n');

  const response = await fetch(`${auth.url}/Messages.json`, {
    method: 'POST',
    headers: auth.headers,
    body: new URLSearchParams({ From: from, To: to, Body: body }).toString(),
  });

  if (!response.ok) {
    const error = await readProviderError(response);
    console.error('[notify] twilio sms failed:', response.status, error);
    return { outcome: 'failed', ...error };
  }

  const sent = (await response.json().catch(() => ({}))) as { sid?: string };
  return { outcome: 'sent', providerId: sent.sid };
}

/**
 * Place a voice call.
 *
 * The alert is spoken by Twilio's own text-to-speech. That is deliberately the only
 * option: a generated-voice path used to exist here — ElevenLabs synthesised to an MP3
 * in R2, played with `<Play>` — and was removed. It bought a slightly warmer voice at
 * the cost of an API key, an R2 bucket to store the audio in, and a public origin to
 * serve it from, and it failed silently to `<Say>` whenever any of the three was
 * missing. `buildSpokenMessage` produces the same words either way.
 */
export async function placeCall(env: Env, alert: AlertNotification): Promise<ChannelReport> {
  const auth = twilioAuth(env);
  const to = alert.to || env.ALERT_CALL_TO;
  const from = env.TWILIO_FROM_NUMBER;
  if (!auth) return UNCONFIGURED('TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN is not set');
  if (!from) {
    // Voice needs a number that is voice-capable; SMS-capable alone will not do.
    return UNCONFIGURED(
      'TWILIO_FROM_NUMBER is not set — the call channel needs a voice-capable number',
    );
  }
  if (!to) return UNCONFIGURED('ALERT_CALL_TO is not set');

  const spoken = buildSpokenMessage(alert);

  /**
   * Interactive when we can be reached, one-shot when we cannot.
   *
   * With a public origin, Twilio fetches TwiML from `/api/voice/<signed token>` and the
   * call can collect a keypress — which is the only way an alert is ever acknowledged
   * and the only way silence can be escalated. Without one, there is no URL for Twilio
   * to fetch, so the call falls back to a one-shot `<Say>` rather than failing outright.
   * That keeps local development working with no tunnel.
   */
  const base = env.PUBLIC_BASE_URL?.replace(/\/+$/, '');
  const token = base && alert.alertId ? await signVoiceToken(env, alert.alertId) : null;

  const fields: Record<string, string> = { From: from, To: to };

  if (base && token) {
    fields.Url = `${base}/api/voice/${token}`;
    fields.StatusCallback = `${base}/api/voice/status/${token}`;
    // No `StatusCallbackEvent`. A trial account is documented as allowing `to`, the call
    // instructions, and `statusCallback` — and nothing else — and it rejects the request
    // with "Invalid or disallowed parameters" otherwise. The event variant is not in that
    // list, and its default is `completed`, which is the only event this Worker handles.
    // Sending it added a second reason for the request to be refused, which made a
    // failure impossible to attribute to the one parameter that actually matters.
  } else {
    /**
     * No public origin, so the call cannot be interactive: there is no URL for Twilio
     * to fetch and no address to post a keypress back to.
     *
     * This is also the path that **does not work on a trial account.** A trial rejects
     * the inline `Twiml` parameter outright with 400 "Invalid or disallowed parameters
     * provided - trial accounts have limited parameter access" — measured with a bare
     * `<Say>` carrying no attributes, so it is the parameter itself and not its
     * contents. Twilio's own Try out Voice page shows the permitted shape, and it uses
     * `Url=`. So the branch above is the one that matters on trial; this one is for paid
     * accounts and local development.
     */
    fields.Twiml = `<Response><Say>${escapeXml(spoken)}</Say></Response>`;
  }

  const response = await fetch(`${auth.url}/Calls.json`, {
    method: 'POST',
    headers: auth.headers,
    body: new URLSearchParams(fields).toString(),
  });

  if (!response.ok) {
    const error = await readProviderError(response);
    // Log the request that was rejected. Twilio's 400 says only that *some* parameter is
    // disallowed, and the body is the parameter that varies — without it there is
    // nothing to compare a failure against.
    console.error('[notify] twilio call failed:', response.status, error, fields);
    return { outcome: 'failed', ...error };
  }

  const placed = (await response.json().catch(() => ({}))) as { sid?: string };

  if (alert.alertId && placed.sid) {
    await env.DB.prepare(`UPDATE alerts SET call_sid = ?1 WHERE id = ?2`)
      .bind(placed.sid, alert.alertId)
      .run()
      .catch((error) => console.error('[notify] could not record call state:', error));
  }

  return {
    outcome: 'sent',
    providerId: placed.sid,
    errorMessage: token
      ? undefined
      : 'one-shot call — set PUBLIC_BASE_URL on a public origin to collect acknowledgements',
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Written to be understood over a phone speaker, not read. */
function buildSpokenMessage(alert: AlertNotification): string {
  const direction = alert.value >= alert.baseline ? 'above' : 'below';
  const kind = alert.kind.replace(/_/g, ' ');

  return [
    `Alert for patient ${alert.patientId}.`,
    `A ${kind} has been detected.`,
    `${alert.message}.`,
    `This reading is ${Math.abs(alert.zScore).toFixed(1)} standard deviations ${direction} this patient's own baseline.`,
    'This is a simulated decision-support alert, not a diagnosis.',
  ].join(' ');
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * Fan an alert out to the channels its severity allows.
 *
 * Each channel is awaited independently and its failure recorded rather than
 * propagated, so one provider outage degrades the notification instead of losing it.
 */
export async function dispatchAlert(env: Env, alert: AlertNotification): Promise<DispatchResult> {
  const now = Date.now();

  if (!(await claimNotification(env, alert.patientId, alert.kind, now))) {
    return { email: SKIPPED, sms: SKIPPED, call: SKIPPED, reason: 'cooldown' };
  }

  const route = ROUTING[alert.severity];
  const result: DispatchResult = { email: SKIPPED, sms: SKIPPED, call: SKIPPED };

  /**
   * One channel, subject to its limits. A provider error is a 'failed' report, and an
   * unconfigured channel keeps its own outcome rather than being flattened into a
   * failure — the two need different responses from whoever reads this.
   *
   * The in-memory window is checked first because it is free; the durable ceiling costs
   * a query, so it only runs for sends that already passed the cheap gate.
   */
  const attempt = async (
    channel: string,
    send: () => Promise<ChannelReport>,
  ): Promise<ChannelReport> => {
    if (!allow(channel, now)) {
      console.warn(`[notify] ${channel} throttled — in-memory window reached`);
      return { outcome: 'throttled', errorMessage: 'in-memory rate limit reached' };
    }

    if (!(await withinHourlyCap(env, channel, now))) {
      console.warn(`[notify] ${channel} throttled — hourly ceiling of ${hourlyCap(env, channel)} reached`);
      return {
        outcome: 'throttled',
        errorMessage: `hourly ceiling of ${hourlyCap(env, channel)} reached`,
      };
    }

    try {
      return await send();
    } catch (error) {
      return { outcome: 'failed', errorMessage: error instanceof Error ? error.message : String(error) };
    }
  };

  if (route.email) {
    result.email = await attempt('email', () => sendEmail(env, alert));
    await logNotification(env, alert, 'email', result.email, now);
  }

  if (route.sms) {
    result.sms = await attempt('sms', () => sendSms(env, alert));
    await logNotification(env, alert, 'sms', result.sms, now);
  }

  if (route.call) {
    result.call = await attempt('call', () => placeCall(env, alert));
    await logNotification(env, alert, 'call', result.call, now);
  }

  // Only start the cooldown once something actually went out; a total provider
  // outage should not silence the next attempt.
  const sent = [result.email, result.sms, result.call].some((r) => r.outcome === 'sent');
  if (sent) markNotified(`${alert.patientId}:${alert.kind}`, now);

  console.log('[notify] dispatched', {
    patient: alert.patientId,
    kind: alert.kind,
    severity: alert.severity,
    result,
  });

  return result;
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

/** Whether each channel has the bindings it needs, and where it would send. */
export interface ChannelConfig {
  channel: 'email' | 'sms' | 'call';
  configured: boolean;
  /** Binding names present. Names only — values are never returned. */
  present: string[];
  /** Binding names absent. */
  missing: string[];
  /** Where a message on this channel would go. */
  destination: string | null;
}

export function channelConfig(env: Env): ChannelConfig[] {
  const check = (
    channel: 'email' | 'sms' | 'call',
    required: Array<[string, string | undefined]>,
    destination: string | null,
  ): ChannelConfig => {
    const present = required.filter(([, value]) => Boolean(value)).map(([name]) => name);
    const missing = required.filter(([, value]) => !value).map(([name]) => name);
    return { channel, configured: missing.length === 0, present, missing, destination };
  };

  return [
    check(
      'email',
      [
        ['RESEND_API_KEY', env.RESEND_API_KEY],
        ['ALERT_EMAIL_TO', env.ALERT_EMAIL_TO],
      ],
      env.ALERT_EMAIL_TO ?? null,
    ),
    check(
      'sms',
      [
        ['TWILIO_ACCOUNT_SID', env.TWILIO_ACCOUNT_SID],
        ['TWILIO_AUTH_TOKEN', env.TWILIO_AUTH_TOKEN],
        ['TWILIO_FROM_NUMBER', env.TWILIO_FROM_NUMBER],
        ['ALERT_SMS_TO', env.ALERT_SMS_TO],
      ],
      env.ALERT_SMS_TO ?? null,
    ),
    check(
      'call',
      [
        ['TWILIO_ACCOUNT_SID', env.TWILIO_ACCOUNT_SID],
        ['TWILIO_AUTH_TOKEN', env.TWILIO_AUTH_TOKEN],
        ['TWILIO_FROM_NUMBER', env.TWILIO_FROM_NUMBER],
        ['ALERT_CALL_TO', env.ALERT_CALL_TO],
      ],
      env.ALERT_CALL_TO ?? null,
    ),
  ];
}

/** What the Twilio account is actually able to do, read from the API. */
export interface TwilioProbe {
  reachable: boolean;
  accountStatus: string | null;
  accountType: string | null;
  ownedNumbers: Array<{ number: string; voice: boolean; sms: boolean }>;
  verifiedCallers: string[];
  /**
   * Plain-language reasons a Twilio channel will not deliver, phrased as the action
   * that fixes them. Empty means both Twilio channels have what they need.
   *
   * Only conditions that actually stop delivery belong here. The API cannot see a trial
   * number and rarely lists trial recipients, so those absences go in `notes` — a
   * blocker that fires on a working channel teaches people to ignore blockers.
   */
  blockers: string[];
  /**
   * True observations that are not faults, such as a trial number the number listing
   * does not expose. Useful for explaining an odd-looking console without claiming
   * something is broken.
   */
  notes: string[];
  errorMessage?: string;
}

/**
 * Ask Twilio what it can do, rather than assuming the code is the problem.
 *
 * Both Twilio channels can be dead while every line in this file is correct, because
 * sending requires account state the API cannot conjure: the account must own a
 * number to send *from*, and a Trial account may only send *to* numbers verified in
 * the console. Neither is a code defect and neither raises a code-level error — they
 * surface as a provider rejection at the moment of sending, which is exactly when it
 * is least useful to discover them.
 *
 * So this is checked ahead of time and phrased as the console action that fixes it.
 */
export async function probeTwilioAccount(env: Env): Promise<TwilioProbe> {
  const auth = twilioAuth(env);
  const blank: TwilioProbe = {
    reachable: false,
    accountStatus: null,
    accountType: null,
    ownedNumbers: [],
    verifiedCallers: [],
    blockers: [],
    notes: [],
  };

  if (!auth) {
    return {
      ...blank,
      blockers: ['TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN is not set'],
    };
  }

  const get = async (path: string): Promise<Record<string, unknown>> => {
    const response = await fetch(`${auth.url}${path}`, {
      headers: { authorization: auth.headers.authorization, accept: 'application/json' },
    });
    if (!response.ok) {
      const error = await readProviderError(response);
      throw new Error(`Twilio ${path} returned ${response.status}: ${error.errorMessage ?? ''}`);
    }
    return (await response.json()) as Record<string, unknown>;
  };

  try {
    const account = await get('.json');
    const numbers = await get('/IncomingPhoneNumbers.json');
    const callers = await get('/OutgoingCallerIds.json');

    const ownedNumbers = (
      (numbers.incoming_phone_numbers ?? []) as Array<{
        phone_number?: string;
        capabilities?: { voice?: boolean; sms?: boolean };
      }>
    ).map((row) => ({
      number: row.phone_number ?? 'unknown',
      voice: Boolean(row.capabilities?.voice),
      sms: Boolean(row.capabilities?.sms),
    }));

    const verifiedCallers = (
      (callers.outgoing_caller_ids ?? []) as Array<{ phone_number?: string }>
    ).map((row) => row.phone_number ?? 'unknown');

    const accountType = typeof account.type === 'string' ? account.type : null;
    const isTrial = accountType?.toLowerCase() === 'trial';
    const blockers: string[] = [];
    /** True statements that are not faults. Kept apart from blockers so a working
     *  channel is never reported as broken. */
    const notes: string[] = [];

    /**
     * The configured sender is the source of truth, not this listing.
     *
     * A trial number assigned through the trial flow is **not returned by
     * `IncomingPhoneNumbers`** — calling it by SID 404s — yet it sends perfectly well.
     * Verified live: a trial number that placed two completed calls appeared in this
     * list as absent. So treating "not listed" as "no sender" produced a blocker for a
     * channel that was already working, which is the worst kind of false alarm: it
     * sends someone to the console to fix a thing that is not broken.
     *
     * Only an unset `TWILIO_FROM_NUMBER` blocks. A set-but-unlisted number is reported
     * as an observation, and the real verdict comes from attempting a send.
     */
    if (!env.TWILIO_FROM_NUMBER) {
      blockers.push(
        'TWILIO_FROM_NUMBER is not set, so neither Twilio channel has a sender. Buy a number ' +
          'or claim the trial number (Console → Phone Numbers), then set TWILIO_FROM_NUMBER ' +
          'to it. Neither SMS nor calls can be delivered until this is done.',
      );
    } else if (ownedNumbers.length === 0) {
      notes.push(
        `TWILIO_FROM_NUMBER is ${env.TWILIO_FROM_NUMBER}, but the account lists no owned ` +
          'numbers. This is normal for a trial number, which the API does not expose — it is ' +
          'not evidence of a problem. Call capability cannot be confirmed from the listing; ' +
          'only a real send proves it.',
      );
    } else {
      if (!ownedNumbers.some((row) => row.sms)) {
        blockers.push('No owned number is SMS-capable.');
      }
      if (!ownedNumbers.some((row) => row.voice)) {
        blockers.push('No owned number is voice-capable, so the call channel cannot place a call.');
      }
    }

    if (isTrial) {
      /**
       * Trial restrictions, from Twilio's own docs.
       *
       * The decisive one for this application is the SMS template rule: a trial may
       * only send *pre-defined* message bodies, and the alert SMS here is composed at
       * runtime. So the SMS channel cannot work on a trial account even once a sender
       * number exists and the recipient is verified — it is not a configuration gap
       * that can be closed, it is a product restriction that only an upgrade lifts.
       */
      blockers.push(
        'Trial SMS may only use Twilio pre-defined templates — custom message bodies are ' +
          'not supported. The alert SMS is composed at runtime, so it will be rejected ' +
          '(error 572006) even after a sender number exists and the recipient is verified. ' +
          'Upgrading is required to send the SMS this application writes.',
      );
      blockers.push(
        'Trial voice calls and SMS are restricted to the country the account signed up in, ' +
          'and every trial call begins with a spoken notice that cannot be removed and ' +
          'interrupts the greeting. Upgrade to remove both.',
      );

      /**
       * Trial voice is closed in both shapes. This was measured, not inferred.
       *
       * Inline `Twiml` is refused, and so is TwiML served from our own URL — tested against
       * the live account with `PUBLIC_BASE_URL` set and only permitted parameters in the
       * request (`From`, `To`, `Url`, `StatusCallback`), which still returned "Invalid or
       * disallowed parameters". Twilio's docs say a trial's call instructions must name one
       * of its four hosted template URLs, and the API enforces exactly that.
       *
       * So there is no workaround for the call channel on a trial. An upgrade lifts it;
       * nothing else does. Recorded here because the obvious next idea — "serve the TwiML
       * from somewhere Twilio can reach" — is the one that does not work, and is worth not
       * rediscovering.
       */
      blockers.push(
        'Trial accounts refuse this application\u2019s call TwiML in both forms: the inline ' +
          'Twiml parameter and TwiML served from our own URL' +
          (env.PUBLIC_BASE_URL ? ` (${env.PUBLIC_BASE_URL})` : '') +
          '. Twilio permits only its own hosted template URLs for a trial call, so the spoken ' +
          'alert cannot be delivered until the account is upgraded. SMS is blocked by the same ' +
          'class of restriction, so one upgrade fixes both channels.',
      );

      for (const [label, destination] of [
        ['ALERT_SMS_TO', env.ALERT_SMS_TO],
        ['ALERT_CALL_TO', env.ALERT_CALL_TO],
      ] as const) {
        if (destination && !verifiedCallers.includes(destination)) {
          /**
           * Reported as an observation, not a blocker. `OutgoingCallerIds` is the
           * caller-ID resource and is consistently empty on accounts where calls to the
           * destination demonstrably connect — verified live by two completed calls to a
           * number this list does not contain. Treating its absence as a fault contradicts
           * working evidence, so the console is named as something worth checking rather
           * than something known to be wrong.
           */
          notes.push(
            `${label} (${destination}) is not listed by OutgoingCallerIds. This is expected for ` +
              'a trial recipient — calls can and do connect anyway. A trial may still only ' +
              'reach verified numbers (error 21608), so if delivery ever fails, confirm the ' +
              'number under Console → Phone Numbers → Verified Caller IDs.',
          );
        }
      }
    }

    /**
     * No "not owned" blocker.
     *
     * An earlier version raised one here, and it fired against a sender that had already
     * completed two calls. A sender the account cannot list is not a sender it cannot
     * use, and a false blocker on a working channel is worse than no check at all — it
     * costs trust and sends someone to fix nothing. Whether a number works is settled by
     * sending, which `verify-alerts.ts` and the `/alerts` page both do.
     */
    if (env.TWILIO_FROM_NUMBER && !ownedNumbers.some((row) => row.number === env.TWILIO_FROM_NUMBER)) {
      notes.push(
        `TWILIO_FROM_NUMBER (${env.TWILIO_FROM_NUMBER}) is not returned by the account's number ` +
          'listing. Trial numbers are not exposed there, so this is not by itself a fault — but ' +
          'if sends fail with 21606, the number is genuinely not usable and must be replaced.',
      );
    }

    return {
      reachable: true,
      accountStatus: typeof account.status === 'string' ? account.status : null,
      accountType,
      ownedNumbers,
      verifiedCallers,
      blockers,
      notes,
    };
  } catch (error) {
    return {
      ...blank,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * A synthetic alert used by the test endpoint.
 *
 * Deliberately unmistakable as a test: the kind and message both say so, so anyone
 * who receives it during setup does not read it as a real clinical alert.
 */
export function testAlert(severity: Severity): AlertNotification {
  return {
    patientId: 'test-alert',
    deviceId: 'test-alert',
    kind: 'delivery_test',
    severity,
    message: 'Delivery test from OccluSense. No patient is involved and no reading was taken.',
    value: 100,
    baseline: 70,
    zScore: 3.8,
  };
}

/**
 * Send one alert on one channel, bypassing severity routing and the cooldown.
 *
 * This is the manual override a setup flow needs: routing and cooldown exist to stop an
 * *automated* pass from spamming, and both would otherwise silently swallow the very test
 * used to find out whether a channel works.
 *
 * The delays are a deliberate exemption; the **ceiling is not**. An earlier version of
 * this checked only the in-memory window, which meant setting a channel's hourly cap to 0
 * silenced the automated path while the button kept sending — so "this channel is off"
 * was true of one code path and false of another, which is the kind of half-truth this
 * file exists to avoid. Rate limiting is still applied on top, so a stuck retry loop
 * cannot become a stuck dial loop.
 *
 * The outcome is recorded, so a manual test appears in the same log the Alerts page
 * renders. Without that, you press a button, watch it fail, and the page's "recent
 * attempts" table still insists nothing was attempted.
 */
export async function sendTest(
  env: Env,
  channel: 'email' | 'sms' | 'call',
  severity: Severity,
): Promise<ChannelReport> {
  const now = Date.now();

  const report = await (async (): Promise<ChannelReport> => {
    if (!allow(channel, now)) {
      return { outcome: 'throttled', errorMessage: 'in-memory rate limit reached' };
    }

    if (!(await withinHourlyCap(env, channel, now))) {
      const cap = hourlyCap(env, channel);
      return {
        outcome: 'throttled',
        // A cap of 0 is a deliberate "off", so say that rather than making someone
        // infer it from a limit of zero.
        errorMessage:
          cap === 0
            ? `${channel} channel is disabled (hourly cap set to 0)`
            : `hourly ceiling of ${cap} reached`,
      };
    }

    const alert = testAlert(severity);
    try {
      if (channel === 'email') return await sendEmail(env, alert);
      if (channel === 'sms') return await sendSms(env, alert);
      return await placeCall(env, alert);
    } catch (error) {
      return {
        outcome: 'failed',
        errorMessage: error instanceof Error ? error.message : String(error),
      };
    }
  })();

  await logNotification(env, testAlert(severity), channel, report, now);
  return report;
}
