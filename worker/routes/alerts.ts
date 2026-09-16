import { Hono } from 'hono';
import { requireClerk, type AuthenticatedEnv } from '../clerk';
import { audit } from '../db';
import {
  channelConfig,
  probeTwilioAccount,
  sendTest,
  type Severity,
} from '../notifications';

/**
 * Alert-channel diagnostics and test sends.
 *
 * The alerting pipeline had no way to be exercised on demand: `dispatchAlert` is only
 * reachable from the cron pass, and the pass only fires when a real device crosses a
 * real threshold. That left a dead channel indistinguishable from a quiet patient,
 * and the reason a channel was dead — an account that owns no sender number — was
 * only ever written to the Worker's console.
 *
 * These routes close that gap. `GET /channels` reports configuration and asks Twilio
 * what the account can actually do; `POST /test` performs one real send and returns
 * the provider's own response.
 *
 * Both are gated behind a verified Clerk session and audited, because they disclose
 * which integrations are configured and can place a phone call.
 */

export const alertRoutes = new Hono<AuthenticatedEnv>();

alertRoutes.use('*', requireClerk());

const VALID_CHANNELS = ['email', 'sms', 'call'] as const;
type Channel = (typeof VALID_CHANNELS)[number];

const VALID_SEVERITIES: Severity[] = ['info', 'medium', 'high'];

/**
 * Channel configuration and the live Twilio verdict.
 *
 * `?probe=0` skips the Twilio round trip, which is useful for a cheap poll: the
 * account state changes only when someone visits the console, so it does not need
 * re-reading on every page load.
 */
alertRoutes.get('/channels', async (c) => {
  const withProbe = c.req.query('probe') !== '0';

  const twilio = withProbe
    ? await probeTwilioAccount(c.env)
    : {
        reachable: false,
        accountStatus: null,
        accountType: null,
        ownedNumbers: [],
        verifiedCallers: [],
        blockers: [],
        errorMessage: 'probe skipped',
      };

  /**
   * Whether the call channel can be reached by Twilio.
   *
   * `PUBLIC_BASE_URL` is what Twilio fetches the call script from, and where it posts
   * the keypad result back. Without it the call is one-shot: it rings and speaks, but
   * cannot collect an acknowledgement or escalate on silence. Reported because that
   * degrades quietly — the call still succeeds, so nothing else signals it.
   */
  const publicBaseUrlSet = Boolean(c.env.PUBLIC_BASE_URL);

  return c.json({
    channels: channelConfig(c.env),
    twilio,
    voice: {
      publicBaseUrlSet,
      /** True when a call can collect an acknowledgement rather than only speaking. */
      interactive: publicBaseUrlSet,
      baseUrl: publicBaseUrlSet ? c.env.PUBLIC_BASE_URL : null,
    },
  });
});

/**
 * Send one alert on one channel, right now.
 *
 * Severity defaults to `high` so a test exercises the widest path — including the call
 * channel — rather than quietly testing the easiest one.
 */
alertRoutes.post('/test', async (c) => {
  const { userId } = c.get('principal');

  // A malformed or absent body must not read as an unknown channel, so the parse
  // failure collapses to an empty object and the validation below rejects it.
  type TestBody = { channel?: string; severity?: string };
  const body = await c.req.json<TestBody>().catch((): TestBody => ({}));
  const channel = String(body.channel ?? '');

  if (!VALID_CHANNELS.includes(channel as Channel)) {
    return c.json({ error: 'invalid_channel', allowed: VALID_CHANNELS }, 400);
  }

  const severity = (VALID_SEVERITIES as string[]).includes(String(body.severity))
    ? (body.severity as Severity)
    : 'high';

  const report = await sendTest(c.env, channel as Channel, severity);

  // A test send is a real outbound message to a real phone, so it is attributed.
  await audit(
    c.env,
    `user:${userId}`,
    'alert:test',
    channel,
    report.outcome === 'sent' ? 'allowed' : 'denied',
    report.errorCode ? `${report.errorCode}: ${report.errorMessage ?? ''}` : report.errorMessage,
  );

  // 200 even on a failed send: the request succeeded, and the provider's refusal is
  // the payload the caller wants to read. A non-2xx here would make the UI treat a
  // diagnosable provider error as a transport failure.
  return c.json({ channel, severity, report });
});

/**
 * Recent notification attempts, newest first.
 *
 * This is the record that was previously only visible in logs, so a channel that
 * failed ten minutes ago is still diagnosable after the fact.
 */
alertRoutes.get('/log', async (c) => {
  const requested = Number(c.req.query('limit') ?? 50);
  const limit = Number.isFinite(requested) ? Math.min(Math.max(Math.round(requested), 1), 200) : 50;

  const rows = await c.env.DB.prepare(
    `SELECT patient_id, kind, severity, channel, outcome, provider_id,
            error_code, error_message, ts
       FROM notification_log
      ORDER BY ts DESC
      LIMIT ?1`,
  )
    .bind(limit)
    .all<{
      patient_id: string;
      kind: string;
      severity: string;
      channel: string;
      outcome: string;
      provider_id: string | null;
      error_code: string | null;
      error_message: string | null;
      ts: number;
    }>();

  return c.json({
    entries: (rows.results ?? []).map((row) => ({
      patientId: row.patient_id,
      kind: row.kind,
      severity: row.severity,
      channel: row.channel,
      outcome: row.outcome,
      providerId: row.provider_id,
      errorCode: row.error_code,
      errorMessage: row.error_message,
      ts: row.ts,
    })),
  });
});
