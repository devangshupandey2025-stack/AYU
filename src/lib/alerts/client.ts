/**
 * Alert-channel diagnostics client.
 *
 * Mirrors the Worker's `/api/alerts` surface. Every call is user-scoped and requires
 * a Clerk session token, because the responses disclose which providers are
 * configured and a test can place a real phone call.
 */

import { request } from '../api/client';

export type ChannelName = 'email' | 'sms' | 'call';
export type ChannelOutcome = 'sent' | 'skipped' | 'failed' | 'throttled' | 'unconfigured';

export interface ChannelConfig {
  channel: ChannelName;
  configured: boolean;
  /** Binding names present. Names only — values are never sent to the browser. */
  present: string[];
  missing: string[];
  destination: string | null;
}

export interface OwnedNumber {
  number: string;
  voice: boolean;
  sms: boolean;
}

export interface TwilioProbe {
  reachable: boolean;
  accountStatus: string | null;
  accountType: string | null;
  ownedNumbers: OwnedNumber[];
  verifiedCallers: string[];
  /** Plain-language reasons a Twilio channel will not deliver, as fixable actions. */
  blockers: string[];
  errorMessage?: string;
}

export interface ChannelReport {
  outcome: ChannelOutcome;
  providerId?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface ChannelDiagnostics {
  channels: ChannelConfig[];
  twilio: TwilioProbe;
  voice: {
    publicBaseUrlSet: boolean;
    /** False means calls ring and speak but cannot collect an acknowledgement. */
    interactive: boolean;
    baseUrl: string | null;
  };
}

export interface LogEntry {
  patientId: string;
  kind: string;
  severity: string;
  channel: string;
  outcome: string;
  providerId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  ts: number;
}

/** Configuration and the live Twilio verdict. `probe: false` skips the round trip. */
export async function getChannelDiagnostics(
  token: string | null,
  probe = true,
): Promise<ChannelDiagnostics> {
  return request<ChannelDiagnostics>(`/api/alerts/channels${probe ? '' : '?probe=0'}`, { token });
}

/** Send one real alert on one channel and return the provider's own answer. */
export async function sendTestAlert(
  token: string | null,
  channel: ChannelName,
  severity: 'info' | 'medium' | 'high' = 'high',
): Promise<ChannelReport> {
  const data = await request<{ report: ChannelReport }>('/api/alerts/test', {
    method: 'POST',
    token,
    // `request` forwards `body` to fetch unchanged, so it is serialised here rather
    // than relying on fetch to coerce an object.
    body: JSON.stringify({ channel, severity }),
  });
  return data.report;
}

export async function getNotificationLog(
  token: string | null,
  limit = 50,
): Promise<LogEntry[]> {
  const data = await request<{ entries: LogEntry[] }>(
    `/api/alerts/log?limit=${encodeURIComponent(limit)}`,
    { token },
  );
  return data.entries;
}
