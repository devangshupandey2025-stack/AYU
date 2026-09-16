import { Hono } from 'hono';
import type { Env } from '../env';
import { audit } from '../db';
import { verifyVoiceToken } from '../voiceToken';

/**
 * Voice webhooks — the TwiML Twilio fetches while a call is live.
 *
 * These are the only routes in the application that are neither Clerk-authenticated
 * nor device-secret authenticated, because Twilio cannot present either. The signed
 * token in the path is the credential: it identifies one alert and expires.
 *
 * This exists because an alert call used to be a one-shot broadcast. Twilio dialled,
 * played a recording, and hung up — so nothing recorded whether a human heard it, and
 * nothing could escalate on silence. Serving TwiML from a URL is what allows a
 * `<Gather>` to collect a keypress mid-call and hand it back here.
 *
 * Verb constraints worth knowing, because they shaped the design:
 *   - `<Say>`, `<Gather>` and `<Redirect>` are available on Twilio trial accounts;
 *     `<Record>` and `<Stream>` are not.
 *   - Every `<Say>` here is bare. The `voice` attribute is documented as allowed but
 *     is refused in practice on a trial account — verified against the live account,
 *     where `<Say voice="alice">` returned "Invalid or disallowed parameters" while a
 *     bare `<Say>` rang. The default voice is intelligible, and using it is what makes
 *     the call work on trial and paid accounts alike.
 *   - Trial accounts allow 10 TwiML hops per call, so the repeat prompt is capped
 *     rather than looped.
 */

const app = new Hono<{ Bindings: Env }>();

/** How many times the caller is asked before the call gives up. */
const MAX_PROMPTS = 2;

/** Seconds to wait for a keypress. */
const GATHER_TIMEOUT_SECONDS = 8;

type AlertRow = {
  id: number;
  patient_id: string;
  kind: string;
  severity: string;
  message: string;
  call_attempts: number;
  acknowledged_at: number | null;
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function twiml(body: string, status = 200): Response {
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<Response>${body}</Response>`,
    { status, headers: { 'content-type': 'text/xml; charset=utf-8', 'cache-control': 'no-store' } },
  );
}

function baseUrl(env: Env, request: Request): string {
  return (env.PUBLIC_BASE_URL || new URL(request.url).origin).replace(/\/$/, '');
}

async function loadAlert(env: Env, alertId: number): Promise<AlertRow | null> {
  return await env.DB.prepare(
    `SELECT id, patient_id, kind, severity, message, call_attempts, acknowledged_at
       FROM alerts WHERE id = ?1`,
  )
    .bind(alertId)
    .first<AlertRow>();
}

/**
 * The call script.
 *
 * The generated audio plays first, then a keypad prompt. `actionOnEmptyResult`
 * makes Twilio post to the action URL even when nothing was pressed, which is what
 * lets one endpoint handle both "acknowledged" and "silence" without a second
 * redirect hop.
 */
app.get('/:token', async (c) => {
  const payload = await verifyVoiceToken(c.env, c.req.param('token'));
  if (!payload) return twiml('<Say>This alert link is no longer valid. Goodbye.</Say><Hangup/>');

  const alert = await loadAlert(c.env, payload.alertId);
  if (!alert) return twiml('<Say>This alert is no longer available. Goodbye.</Say><Hangup/>');

  const base = baseUrl(c.env, c.req.raw);
  const action = `${base}/api/voice/${c.req.param('token')}/ack`;

  // Already acknowledged — do not ask again.
  if (alert.acknowledged_at !== null) {
    return twiml('<Say>This alert has already been acknowledged. Goodbye.</Say><Hangup/>');
  }

  const repeat = c.req.query('again') === '1';

  // Spoken directly by Twilio. There is deliberately no recorded-audio path: it needed
  // an API key, an R2 bucket and a public origin, and fell back to this whenever any of
  // the three was missing.
  const audio = `<Say>${escapeXml(alert.message)}</Say>`;

  const prompt = repeat
    ? 'No response received. Press 1 to acknowledge this alert.'
    : 'Press 1 to acknowledge this alert.';

  return twiml(
    `${audio}<Gather numDigits="1" timeout="${GATHER_TIMEOUT_SECONDS}" action="${escapeXml(action)}" method="POST" actionOnEmptyResult="true"><Say>${escapeXml(prompt)}</Say></Gather>`,
  );
});

/**
 * The keypad result.
 *
 * Twilio posts `Digits` when a key was pressed and nothing when the timeout elapsed,
 * so both outcomes arrive here. Silence is not treated as acknowledgement — it
 * repeats once, then gives up and leaves the alert open for the escalation pass.
 */
app.post('/:token/ack', async (c) => {
  const payload = await verifyVoiceToken(c.env, c.req.param('token'));
  if (!payload) return twiml('<Say>This alert link is no longer valid. Goodbye.</Say><Hangup/>');

  const alert = await loadAlert(c.env, payload.alertId);
  if (!alert) return twiml('<Say>This alert is no longer available. Goodbye.</Say><Hangup/>');

  const form = await c.req.formData().catch(() => null);
  const digits = String(form?.get('Digits') ?? '').trim();
  const from = String(form?.get('From') ?? '').slice(0, 32);
  const now = Date.now();

  if (digits === '1') {
    await c.env.DB.prepare(
      `UPDATE alerts SET acknowledged_at = ?1, acknowledged_by = ?2
        WHERE id = ?3 AND acknowledged_at IS NULL`,
    )
      .bind(now, from || 'unknown', alert.id)
      .run();

    c.executionCtx.waitUntil(
      audit(c.env, `caller:${from || 'unknown'}`, 'alert:acknowledge', String(alert.id), 'allowed'),
    );

    return twiml(
      '<Say>Thank you. This alert has been acknowledged and escalation has stopped. Goodbye.</Say><Hangup/>',
    );
  }

  const attempts = alert.call_attempts + 1;
  await c.env.DB.prepare(`UPDATE alerts SET call_attempts = ?1 WHERE id = ?2`)
    .bind(attempts, alert.id)
    .run();

  if (attempts < MAX_PROMPTS) {
    const base = baseUrl(c.env, c.req.raw);
    // A redirect is one hop; Twilio allows ten per call on a trial account.
    return twiml(`<Redirect method="GET">${escapeXml(`${base}/api/voice/${c.req.param('token')}?again=1`)}</Redirect>`);
  }

  return twiml(
    '<Say>This alert has not been acknowledged. Escalation will continue. Goodbye.</Say><Hangup/>',
  );
});

/**
 * Call progress, from Twilio's `statusCallback`.
 *
 * Without this there is no way to tell "nobody picked up" from "picked up and
 * ignored", and those warrant different responses — the first is a coverage
 * problem, the second a clinical one.
 */
app.post('/status/:token', async (c) => {
  const payload = await verifyVoiceToken(c.env, c.req.param('token'));
  if (!payload) return c.json({ error: 'invalid_token' }, 400);

  const form = await c.req.formData().catch(() => null);
  const status = String(form?.get('CallStatus') ?? '').slice(0, 32);
  const sid = String(form?.get('CallSid') ?? '').slice(0, 64);

  if (status) {
    await c.env.DB.prepare(`UPDATE alerts SET call_status = ?1 WHERE id = ?2`)
      .bind(status, payload.alertId)
      .run();
  }

  if (sid) {
    await c.env.DB.prepare(`UPDATE alerts SET call_sid = ?1 WHERE id = ?2`)
      .bind(sid, payload.alertId)
      .run();
  }

  return c.json({ ok: true });
});

export default app;
