# Alert notification requirements

How OccluSense turns a physiological alert into a message that reaches a human, and
what has to be true before that is safe to switch on.

Implementation: `worker/notifications.ts`, invoked from the analysis pass in
`worker/analysis.ts`.

---

## 1. Why this exists

An alert that nobody sees is not an alert. The analysis pass already detects
deviations from a patient's own baseline (`worker/analysis.ts`); this layer is
responsible for delivering them, and for doing so in proportion — an informational
deviation must not ring a phone at 3am.

## 2. Channels

| Channel | Provider | Urgency | Contains |
|---|---|---|---|
| Email | **Resend** | The record | Full detail: value, baseline, z-score, patient, device |
| SMS | **Twilio** | Time-sensitive | Severity, patient, one-line message. Fits a lock screen |
| Voice call | **Twilio** | Escalation | Spoken alert with the deviation and an explicit disclaimer |

Three channels because they fail differently. Email is durable but ignorable; SMS
reaches a locked phone but is easy to swipe away; a call is disruptive and hard to
ignore, which is exactly why it is reserved.

## 3. Severity routing

| Severity | Email | SMS | Call |
|---|---|---|---|
| `info` | yes | no | no |
| `medium` | yes | yes | no |
| `high` | yes | yes | yes |

A call is the only operation here that can wake someone, so it is reachable only
from `high`. Widening this is a product decision, not a configuration one.

## 4. Delivery rules

**Cooldown.** Notifications are suppressed per `(patient, kind)` for **10 minutes**.
Without it, an alert that stays open re-notifies on every cron tick — a patient above
threshold for ten minutes would produce ten SMS and, at high severity, ten phone
calls.

*Current limitation:* the cooldown is an in-memory map, so it is per-isolate and
therefore a courtesy, not a guarantee. Two concurrent isolates can each notify once.
Durable dedupe belongs in D1 keyed on `(patient, kind, notified_at)`.

**No notification on resolve.** Clearing an alert is silent. A "back to normal"
message is nice to have and is deliberately not implemented — muting is preferable
to noise while the system is young.

**Failure isolation.** Each channel is attempted independently and its failure is
recorded, not thrown. One provider being down degrades the notification; it does not
lose it, and it does not fail the analysis pass that raised the alert.

**Cooldown only starts on success.** If every provider failed, the alert is not
marked as notified, so the next pass retries rather than silently dropping it.

## 5. The call script

The alert is spoken by Twilio's built-in text-to-speech — a bare `<Say>`, no `voice`
attribute, because a trial account refuses that attribute.

A generated-voice path existed here and was removed: ElevenLabs synthesised an MP3,
stored it in R2, and Twilio played it with `<Play>`. It was dropped because it cost
three dependencies — an API key, an R2 bucket, and a public origin to serve the audio
from — for a marginally warmer voice, and it degraded **silently** to `<Say>` whenever
any of the three was missing. An operator who had set `ELEVENLABS_API_KEY` and heard a
robotic voice had no signal that anything was wrong.

**The spoken message** is written to be heard, not read: it repeats the patient
identifier, states the kind of alert in words rather than a code, gives the deviation
in standard deviations, and ends with the non-diagnostic disclaimer. It never asks
the listener to interpret a raw number.

## 6. Configuration

Set as Worker secrets — never in `wrangler.jsonc`:

```bash
wrangler secret put RESEND_API_KEY
wrangler secret put TWILIO_ACCOUNT_SID
wrangler secret put TWILIO_AUTH_TOKEN
```

Non-secret, in `vars` or the environment: `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO`,
`TWILIO_FROM_NUMBER`, `ALERT_SMS_TO`, `ALERT_CALL_TO`, `PUBLIC_BASE_URL`.

Every one is optional. An unconfigured channel is **skipped**, not treated as an
error, so the pipeline runs before the accounts exist and each channel can be brought
up independently.

`PUBLIC_BASE_URL` must be the Worker's real public origin — without it the generated
audio cannot be handed to Twilio and the call falls back to `<Say>`.

## 7. What is implemented, and what is not

**Implemented and typechecked**

- Three channels behind a single `dispatchAlert` entry point
- Severity routing, cooldown, per-channel failure isolation
- Acknowledgement by keypress, and escalation when nobody presses it
- Wired into the analysis pass, so any raised alert fans out automatically

**Not implemented — these are requirements, not oversights**

- **Durable cooldown.** In-memory only; needs a D1 table.
- **Quiet hours.** No time-of-day policy. A high-severity alert currently calls at
  any hour, which may or may not be what you want.
- **Consent and opt-out.** See below — this is a blocker, not a nice-to-have.
- **Live provider testing.** Twilio and Resend have both been exercised against the
  real APIs. Email delivers. **SMS and voice cannot deliver on the current account** —
  see section 10, which is an account-provisioning task, not a code one.

## 7a. Acknowledgement and escalation

Added because the gap was starkest one level up: an alert call was a one-shot
broadcast, so **nothing recorded whether a human heard it, and nothing could escalate
on silence.** Implementation: `worker/routes/voice.ts`, `worker/voiceToken.ts`,
`escalateUnacknowledged()` in `worker/analysis.ts`.

```
placeCall ──► Twilio dials ──► GET /api/voice/<signed token>          (TwiML)
                                   │  <Play> the recording
                                   │  <Gather numDigits="1" actionOnEmptyResult="true">
                                   │      "Press 1 to acknowledge"
                                   ▼
                              POST /api/voice/<token>/ack
                                   │  "1"  → acknowledged_at set, caller recorded
                                   │  else → repeat once, then give up
                                   ▼
                       cron ──► escalateUnacknowledged()
                                   open + high + unacknowledged + past the window
                                   → claim → re-notify
```

- **`alerts.acknowledged_at` is the field that matters.** It is the only record that a
  *person*, not a system, took responsibility for an alert. `acknowledged_by` stores
  the number that pressed the key.
- **Silence escalates; acknowledgement stops it.** Both verified in
  `scratch/smoke_voice.mjs`.
- **The alert is claimed with a conditional `UPDATE` before anything is sent.** The
  pass runs every minute and a provider call takes seconds, so without the claim two
  overlapping passes would ring the same person twice. Verified: running the pass
  twice dispatches once.
- **`ESCALATE_AFTER_MS`** defaults to five minutes, with a one-minute floor so the
  setting cannot be used to make escalation instant. **`ALERT_ESCALATE_TO`** is the
  second contact; unset, escalation goes to the primary destinations — worse than a
  distinct contact, better than silence.
- **It degrades rather than fails.** With no public origin there is no URL for Twilio
  to fetch, so the call falls back to the previous one-shot behaviour. Local
  development keeps working with no tunnel.

**Token security.** The voice webhooks are the only routes with neither a Clerk
session nor a device secret, because Twilio can present neither — the signed token in
the path *is* the credential. It names one alert and expires after an hour, and is
signed with a key *derived* from `TOKEN_ENCRYPTION_KEY` under a fixed label rather
than reusing that key directly: one secret serving two primitives looks fine until
one of them is weakened. Without a signature, guessing an alert id would let someone
acknowledge — and thereby silence — an alert nobody had seen.

**Trial constraints shaped the design.** `<Play>`, `<Gather>` and `<Redirect>` work on
a trial account; `<Record>` and `<Stream>` do not, so call transcription must wait for
an upgrade. `<Say>` carries no attributes, because `voice="alice"` is documented as
allowed but was refused in practice against the live account.

**Still not implemented**

- **Escalation chains.** One re-notification, not "unacknowledged → next of kin →
  clinician".
- **Call transcription.** Blocked by `<Record>` on trial.
- **Answering-machine detection.** `MachineDetection` is supported on trial but is not
  wired up, so a voicemail gets the full human script.

## 8. Consent and compliance — read before enabling

Automated SMS and voice calls are regulated in most jurisdictions. In the US, the
TCPA requires **prior express consent** for automated calls and texts, mandates
honouring **STOP** opt-outs immediately, and restricts calling hours. Comparable
regimes exist elsewhere (GDPR/PECR in the EU and UK).

Before this is pointed at a real person:

1. **Obtain and record consent** per recipient, with a timestamp and the form it was
   given in.
2. **Honour STOP/opt-out** on the first request, across every channel.
3. **Respect calling hours**, with a documented emergency exception if one is intended.
4. **Identify the sender** in every message.
5. **Never put clinical detail in an SMS.** The current SMS carries the patient id and
   the alert message; on a shared or lost handset that is a disclosure. Redact to a
   reference number and put detail behind the authenticated app.

None of this is legal advice, and it is not optional for a system aimed at patients.

## 9. Non-diagnostic framing

Every outbound message carries the disclaimer, including the spoken one. Alerts here
are signals to look, not conclusions: an inferred finding is a suspicion with a
confidence, and the system is not a diagnostic device.

## 10. Diagnosing a dead channel

`dispatchAlert` is only reachable from the cron pass, and the pass only runs when a
real device with a real patient crosses a real threshold. That made a dead channel
indistinguishable from a quiet patient, and left the reason a channel was dead —
usually an account that owns no sender number — visible only in the Worker's console.

Two routes close that gap, both behind a verified Clerk session and both audited
because they disclose configuration and can place a phone call:

| Route | Purpose |
| --- | --- |
| `GET /api/alerts/channels` | Binding status per channel, plus a live Twilio probe. `?probe=0` skips the round trip. |
| `POST /api/alerts/test` | Sends one real alert on one channel and returns the provider's own response. |
| `GET /api/alerts/log` | Recent attempts with provider codes, readable after the fact. |

The UI is `/alerts`. The probe is the part worth understanding: it asks Twilio what
the account can do rather than assuming the code is wrong, because **a channel can be
dead while every line of this implementation is correct.**

### Why the Twilio channels are dead, and what actually fixes them

Verified against the live API and Twilio's own trial documentation. Three separate
things are wrong, in increasing order of how hard they are to fix.

1. **No sender number.** Twilio will not send from a number the account does not own
   (error 21606), and the account owns none. Nothing in this codebase can acquire one.
   Voice additionally needs a **voice-capable** number; SMS-capable alone is not
   sufficient for the call channel.

2. **Trial accounts may only message verified numbers** (error 21608), up to 5, and
   only within the country the account signed up in. Add destinations under
   Phone Numbers → Verified Caller IDs. *Caveat:* the number used at sign-up is
   verified automatically and is not always listed by `OutgoingCallerIds`, so the probe
   reports this as a likely blocker rather than a certain one — it cannot be confirmed
   without a sender number to attempt a send from.

3. **Trial SMS cannot carry a custom body.** A trial may only send Twilio's
   *pre-defined* templates (error 572006). The alert SMS is composed at runtime from the
   patient id, severity and message, so **this channel cannot work on a trial account at
   all** — not a configuration gap, a product restriction. Trial voice has a related
   limitation: every call opens with a spoken notice that cannot be removed and
   interrupts the greeting.

So: buying a number and verifying the recipient gets **calls** working on a trial, subject
to the trial preamble and the geographic restriction. Getting the **SMS this application
writes** delivered requires upgrading the account, which removes the recipient
restriction, the template restriction, the geographic restriction and the preamble, and
grants a fresh set of free units (100 SMS, 75 voice minutes).

Run `npx tsx scratch/verify-alerts.ts` to re-check; it prints the same verdict the
`/alerts` page shows.

**A trial expires 30 days after sign-up.** For a monitoring system that is an operational
landmine rather than an inconvenience: when the trial lapses, alerts stop silently. Check
the expiry before pointing this at anyone.

A quieter dependency: an *interactive* call needs a `PUBLIC_BASE_URL` Twilio can reach, so
it can fetch the call script and post the keypad result back. Without it the call is
one-shot — it rings and speaks, but nothing can be acknowledged and silence cannot
escalate. Locally that means a tunnel, and this network blocks cloudflared's port.

### India

SMS to `+91` additionally requires DLT registration of both the entity and the message
template, and carriers only deliver allowlisted templates. That is a regulatory step in
the Twilio console and cannot be worked around in code. It applies on top of the trial
restriction above, not instead of it.
