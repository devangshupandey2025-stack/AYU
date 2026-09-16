import { z } from 'zod';

/**
 * Input validation for everything that crosses the trust boundary.
 *
 * Sensor input is never trusted. Ranges are deliberately wide — they exist to
 * reject nonsense (a heart rate of 4 or 900, a negative pressure), not to make
 * clinical judgements, which is not this system's role.
 */

const identifier = z
  .string()
  .min(1)
  .max(64)
  // Keep identifiers URL-safe so they can appear in paths and R2 keys.
  .regex(/^[A-Za-z0-9._:-]+$/, 'may only contain letters, digits, dot, underscore, colon, hyphen');

const bounded = (min: number, max: number) => z.number().finite().min(min).max(max);

export const deviceIdSchema = identifier;
export const patientIdSchema = identifier;

/**
 * The normalised sensor frame (hardware abstraction layer output).
 *
 * Every measurement is optional except a heart rate, because different devices
 * report different subsets and the simulator must distinguish "not measured"
 * from "measured as zero".
 */
export const readingPayload = z
  .object({
    deviceId: identifier,
    patientId: identifier.optional(),
    sessionId: identifier.optional(),
    timestamp: z.number().int().positive().optional(),

    bpm: bounded(20, 260).optional(),
    heartRate: bounded(20, 260).optional(),

    spo2: bounded(50, 100).optional(),
    systolic: bounded(40, 300).optional(),
    diastolic: bounded(20, 200).optional(),
    temperature: bounded(20, 45).optional(),
    respiratoryRate: bounded(4, 80).optional(),

    perfusion: bounded(0, 30).optional(),
    perfusionIndex: bounded(0, 30).optional(),
    ppgAmplitude: bounded(0, 100_000).optional(),
    pulseTransitMs: bounded(20, 800).optional(),
    pttMs: bounded(20, 800).optional(),
    bloodFlowMlMin: bounded(0, 20_000).optional(),

    probeSite: z.enum(['ear', 'finger', 'wrist', 'toe']).optional(),
    ecgSqi: bounded(0, 1).optional(),
    ppgSqi: bounded(0, 1).optional(),
  })
  .refine((value) => value.bpm !== undefined || value.heartRate !== undefined, {
    message: 'bpm or heartRate is required',
    path: ['bpm'],
  })
  .refine(
    (value) =>
      value.systolic === undefined ||
      value.diastolic === undefined ||
      value.systolic > value.diastolic,
    { message: 'systolic must exceed diastolic', path: ['systolic'] },
  );

export const heartbeatPayload = z.object({
  deviceId: identifier,
  patientId: identifier.optional(),
  sessionId: identifier.optional(),
  timestamp: z.number().int().positive().optional(),
  seq: z.number().int().min(0).optional(),
  rrMs: bounded(200, 3000),
  heartRate: bounded(20, 260).optional(),
  bpm: bounded(20, 260).optional(),
  sqi: bounded(0, 1).optional(),
  rrValid: z.boolean().optional(),
});

export const ecgPayload = z.object({
  deviceId: identifier,
  patientId: identifier.optional(),
  sessionId: identifier.optional(),
  timestamp: z.number().int().positive().optional(),
  sampleRateHz: bounded(1, 2000).optional(),
  /**
   * Batch sequence number. Optional because not every firmware build sends one;
   * when present it is the only proof that ten batches are genuinely adjacent
   * rather than merely close in arrival time.
   */
  seq: z.number().int().min(0).optional(),
  samples: z
    .array(z.number().finite())
    .min(1, 'samples must not be empty')
    .max(20_000, 'batch too large'),
});

export const statusPayload = z.object({
  deviceId: identifier,
  patientId: identifier.optional(),
  sessionId: identifier.optional(),
  online: z.boolean(),
});

/**
 * A vessel obstruction body.
 *
 * `vesselId` is carried in the path, not the body, so it is validated separately
 * by the `:vesselId` route parameter. Percentage is a *diameter* reduction, which
 * is the convention clinical stenosis grading uses.
 */
export const blockagePayload = z.object({
  blockagePercent: bounded(0, 100),
  segmentFraction: bounded(0, 1).optional(),
  note: z.string().max(500).optional(),
});

export const sessionCreatePayload = z.object({
  patientId: identifier,
  deviceId: identifier.optional(),
  mode: z.enum(['live', 'simulation']).default('live'),
  note: z.string().max(500).optional(),
});

/** Declarative hardware adapter profile. */
export const deviceProfileSchema = z.object({
  name: identifier,
  kind: z.enum(['esp32', 'ble', 'serial', 'manual']),
  /** Measurement keys this profile is expected to report. */
  measurements: z.array(z.string().min(1).max(64)).default([]),
  sampleRateHz: bounded(0.01, 2000).optional(),
  notes: z.string().max(1000).optional(),
});

export const historyQuery = z.object({
  minutes: z.coerce.number().int().min(1).max(1440).default(30),
});

export const flowQuery = z.object({
  bpm: z.coerce.number().min(20).max(260).optional(),
  cardiacOutputMlMin: z.coerce.number().min(500).max(20_000).optional(),
});

export type ReadingPayload = z.infer<typeof readingPayload>;
export type HeartbeatPayload = z.infer<typeof heartbeatPayload>;
export type EcgPayload = z.infer<typeof ecgPayload>;
export type StatusPayload = z.infer<typeof statusPayload>;
export type BlockagePayload = z.infer<typeof blockagePayload>;
export type SessionCreatePayload = z.infer<typeof sessionCreatePayload>;
export type DeviceProfile = z.infer<typeof deviceProfileSchema>;
