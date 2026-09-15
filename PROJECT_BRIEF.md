# OccluSense — what we built and why

A plain-language brief on the problem, the approach, and the current state of the
build. Written for a judge or reviewer seeing the project for the first time.

---

## 1. The problem

Cardiovascular disease kills more people than anything else, and the failures that
matter are usually **silent**. A person can lose most of the flow through an artery
before they feel anything, because the body compensates — the heart pushes harder,
other vessels widen, and the numbers a clinic measures at rest look normal.

Two things make this hard to catch:

**Readings without context are not enough.** A resting heart rate of 74 means
nothing on its own. What matters is that it is 74 *for this person*, against their
own baseline, alongside their own oxygen saturation, perfusion and pulse timing. A
generic "normal range" misses exactly the patients who are drifting.

**Clinicians do not see the system.** An alert says "possible stenosis in the left
femoral artery". What does that actually *do* to the circulation? How much flow is
lost downstream? Which tissue suffers? That relationship — **where a blockage is,
and what it costs** — is the part that is hard to see, and the part that decides
what to do about it.

## 2. Our solution

**A cardiovascular digital twin: a whole-body circulatory model that you can watch
respond to both simulated obstructions and live sensor data.**

Three pieces:

### A body with a real circulatory system in it

The centre of the screen is an anatomical human body — skull to toe tips, with a
skeleton and a heart, built from the **BodyParts3D** dataset (Creative Commons,
attribution recorded). A vascular tree of arteries and veins runs through it from
the heart to the fingertips and the toe tips.

Vessels are **clickable**. Click the right femoral artery and it highlights, and a
detail panel opens with what you need to judge it: its parent vessel, what it feeds
downstream, flow direction, velocity, pressure, Reynolds number, oxygenation, and
any obstruction on it.

### A circulation that actually solves

This is the part that is not a drawing. `src/lib/physiology` contains a
lumped-parameter model of the whole circulation: 100+ vessels with real lengths and
calibres, 44 terminal beds, and a solver that computes flow and pressure through the
network.

It is **grounded in published physiology, and we checked it**. The model reproduces
kidney perfusion at ~393 mL/100 g/min (literature ~400), brain at 55 (~52), heart at
79 (~80) and resting muscle at 3.1 (~3). Every constant carries its source in code.

Set a blockage and the physics responds the way the body does. On the left renal
artery:

| Blockage | Flow remaining | Peak velocity |
|---|---|---|
| 50 % (moderate) | 94 % | 142 cm/s |
| 70 % (severe) | 69 % | 290 cm/s |
| 90 % (critical) | 3 % | collapse |

Note what that table shows: **the contralateral kidney compensates**, rising from
99 % to 110 % as the blocked one fails. That behaviour was not scripted — it falls
out of the solver, and it is what actually happens in a patient.

### Two modes, never blended

- **Simulation** — you set heart rate, pressure and blockages, and watch the
  circulation respond.
- **Live** — readings come from hardware.

The interface states which is active at all times. A simulated number and a measured
number are never presented as the same kind of thing.

## 3. How data gets in

```
ESP32 / sensor ──HTTPS──► Worker (/ingest/*) ──► database ──► live state ──► 3D model
```

Hardware posts a normalised frame with a device secret. Every field is validated;
nothing is trusted. Readings flow to a database for history and out to the browser
over a WebSocket, and the model's heart beats from the **patient's own R-peaks**
rather than a local timer, so the animation cannot drift from the rhythm.

Measurements the hardware does not provide stay missing. The model falls back to a
population default and **marks that output as modelled** — we never silently
substitute a number for a measurement.

## 4. What is real, what is modelled, what is approximate

We hold a hard line between these, because a medical-adjacent tool that blurs them
is worse than useless.

| Layer | Status |
|---|---|
| Anatomy (skeleton, heart) | **Real data** — BodyParts3D, CC BY-SA, credited. Not hand-made. |
| Vessel centrelines and calibres | **Authored** from published anatomy, calibrated to real diameters. Idealised anatomy, not a specific person. |
| Flow, pressure, resistance | **Computed** from a physiological model, validated against literature. |
| Capillary beds | **Abstraction.** Real beds are billions of vessels at ~5 µm. We render a perfusion *density field* and label it as such. |
| Obstructed-flow predictions | **Simulation.** The resistance model is calibrated to reproduce accepted severity bands; it is not a validated clinical tool. |

**This is not a diagnostic device.** It is a research and teaching platform. Detecting
a real blockage needs clinically validated measurement, imaging and a professional's
interpretation. Signal-derived findings in this system are labelled *possible*, carry
a confidence, and never claim to be a diagnosis.

## 5. Where it stands

**Working and verified**

- Cloudflare backend (Hono, D1, R2, Durable Objects, cron): authenticated ingest,
  validated input, live WebSocket streaming, retention and analysis. Verified with a
  live smoke test — 39 API checks and 5 scheduled-job checks passing, plus a
  deployment dry-run resolving every binding.
- Circulation solver: 100+ vessels, 44 beds, validated against published perfusion
  values and stenosis behaviour.
- Full-body model built from BodyParts3D by a reproducible pipeline
  (`scripts/`): select structures from the ontology, extract, convert to GLB.
- Interactive scene: layered anatomy, clickable vessels, detail panel, camera
  presets, animated flow.

**Known gaps, stated plainly**

- 3D vessel labels are not currently shown.
- Obstruction is reported in the panel and changes flow, but the vessel does not yet
  visibly narrow at the lesion.
- The heart is present as anatomy, not yet as a selectable object with its own
  chambers and valves.
- Scene performance needs instancing before the mesh count grows further.
- No user authentication yet — required before any real patient data.

## 6. Why it matters

The value is not the pretty model. It is that a blockage stops being an alert on a
list and becomes something you can **see the consequences of**: which tissue loses
flow, how much, and what the rest of the circulation does to compensate.

That is the gap between a reading and an understanding — and it is the gap this
platform is built to close.

---

*Team AYU · OccluSense. Anatomy: BodyParts3D (CC BY-SA 2.1 JP) — see
`docs/anatomy-sources.md` for the full register. Not a medical device.*
