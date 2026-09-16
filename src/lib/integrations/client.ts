/**
 * Wearable integration client.
 *
 * Mirrors the Worker's `/api/me` and `/api/integrations` surface. Every call here
 * is user-scoped and requires a Clerk session token.
 */

import { request } from '../api/client';

export interface WearableConnection {
  provider: string;
  healthUserId: string | null;
  legacyUserId: string | null;
  scopes: string | null;
  connectedAt: number;
  lastSyncMs: number | null;
  lastSyncError: string | null;
  daysAvailable: number;
  latestDate: string | null;
}

export interface Me {
  userId: string;
  patientId: string | null;
  displayCode: string | null;
  connections: WearableConnection[];
}

export interface WearableDay {
  date: string;
  restingHr: number | null;
  hrvRmssdMs: number | null;
  spo2AvgPercent: number | null;
  respiratoryRateAvg: number | null;
  sleepMinutesAsleep: number | null;
  steps: number | null;
  activeMinutes: number | null;
}

export interface SyncOutcome {
  ok: boolean;
  readings: number;
  days: number;
  error: string | null;
}

export async function getMe(token: string | null): Promise<Me> {
  return request<Me>('/api/me', { token });
}

/**
 * Ask the Worker for a consent URL.
 *
 * The URL is returned rather than the Worker redirecting, so the browser navigates
 * from the page the user is already on and the eventual callback lands back on
 * `/integrations`.
 */
export async function startGoogleHealthConnect(token: string | null): Promise<string> {
  const data = await request<{ url: string }>('/api/integrations/google-health/connect', {
    token,
  });
  return data.url;
}

export async function syncNow(token: string | null): Promise<SyncOutcome> {
  return request<SyncOutcome>('/api/integrations/google-health/sync', {
    method: 'POST',
    token,
  });
}

export async function disconnect(token: string | null): Promise<void> {
  await request<{ ok: boolean }>('/api/integrations/google-health', {
    method: 'DELETE',
    token,
  });
}

/** Daily wearable metrics for the signed-in patient, newest first. */
export async function getWearableDays(
  token: string | null,
  days = 14,
): Promise<WearableDay[]> {
  const data = await request<{ days: WearableDay[] }>(
    `/api/integrations/google-health/daily?days=${encodeURIComponent(days)}`,
    { token },
  );
  return data.days;
}
