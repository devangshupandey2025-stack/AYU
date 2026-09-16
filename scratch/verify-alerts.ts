/**
 * Alert-channel verification against the live providers.
 *
 *   npx tsx scratch/verify-alerts.ts
 *
 * Runs the same diagnostic the `/api/alerts/channels` route runs, against real
 * credentials, and then attempts a real send on each Twilio channel. The point is to
 * confirm two things that a unit test cannot: that the probe reads the account
 * correctly, and that when a channel is dead the application says *why* rather than
 * returning a bare failure.
 *
 * Everything here is read-only except the sends at the end, which are the same sends
 * the test buttons make and which cannot succeed while the account owns no number.
 */

import { channelConfig, probeTwilioAccount, sendTest } from '../worker/notifications.js';
import type { Env } from '../worker/env.js';

// `probeTwilioAccount` and the senders only touch the notification bindings, so a
// partial env is enough and keeps this script free of D1/R2 stand-ins.
const env = {
  TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID,
  TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN,
  TWILIO_FROM_NUMBER: process.env.TWILIO_FROM_NUMBER,
  ALERT_SMS_TO: process.env.ALERT_SMS_TO,
  ALERT_CALL_TO: process.env.ALERT_CALL_TO,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  ALERT_EMAIL_TO: process.env.ALERT_EMAIL_TO,
} as unknown as Env;

let failures = 0;

function check(ok: boolean, label: string, detail?: string): void {
  if (!ok) failures += 1;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  — ${detail}` : ''}`);
}

console.log('=== 1. channel configuration ===');
for (const config of channelConfig(env)) {
  console.log(
    `  ${config.channel.padEnd(6)} configured=${String(config.configured).padEnd(5)}` +
      ` destination=${String(config.destination).padEnd(16)}` +
      ` missing=[${config.missing.join(', ')}]`,
  );
}

console.log('\n=== 2. live Twilio account probe ===');
const probe = await probeTwilioAccount(env);
console.log(`  reachable   ${probe.reachable}`);
console.log(`  status      ${probe.accountStatus}`);
console.log(`  type        ${probe.accountType}`);
console.log(`  numbers     ${probe.ownedNumbers.length}`);
console.log(`  verified    ${probe.verifiedCallers.length}`);
if (probe.errorMessage) console.log(`  error       ${probe.errorMessage}`);

console.log('\n  blockers reported:');
if (probe.blockers.length === 0) {
  console.log('    (none — both Twilio channels can deliver)');
} else {
  for (const blocker of probe.blockers) console.log(`    · ${blocker}`);
}

if (probe.notes.length > 0) {
  console.log('\n  notes (true, but not faults):');
  for (const note of probe.notes) console.log(`    · ${note}`);
}

console.log('\n=== 3. the probe must not block a channel that already works ===');
check(
  probe.reachable,
  'the Twilio API was reached',
  probe.errorMessage ?? `status ${probe.accountStatus}`,
);

// The regression this guards. The probe used to raise "the account owns no phone
// numbers" whenever `IncomingPhoneNumbers` came back empty — but a trial number is not
// listed there and sends fine, so the probe declared a working channel broken. The
// invariant is that a *configured* sender is never reported as missing.
check(
  !env.TWILIO_FROM_NUMBER || !probe.blockers.some((b) => /no phone numbers|not set/i.test(b)),
  'a configured sender is never reported as absent',
  env.TWILIO_FROM_NUMBER ? `TWILIO_FROM_NUMBER=${env.TWILIO_FROM_NUMBER}` : 'no sender configured',
);
check(
  env.TWILIO_FROM_NUMBER && probe.ownedNumbers.length === 0
    ? probe.notes.some((n) => n.includes('TWILIO_FROM_NUMBER'))
    : true,
  'an unlisted-but-configured sender is reported as a note, not a blocker',
  `${probe.notes.length} note(s)`,
);

console.log('\n=== 4. a real send reports the provider reason, not a bare failure ===');
for (const channel of ['sms', 'call'] as const) {
  const report = await sendTest(env, channel, 'high');
  console.log(
    `  ${channel.padEnd(5)} outcome=${report.outcome}` +
      `${report.errorCode ? ` code=${report.errorCode}` : ''}` +
      `${report.errorMessage ? `\n         ${report.errorMessage}` : ''}`,
  );
  check(
    report.outcome === 'sent' || Boolean(report.errorCode || report.errorMessage),
    `${channel} failure is explained rather than silent`,
    report.outcome,
  );
}

console.log(
  failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`,
);
process.exit(failures === 0 ? 0 : 1);
