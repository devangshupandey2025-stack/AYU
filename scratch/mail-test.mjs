const KEY = process.env.RESEND_API_KEY;
if (!KEY) throw new Error('RESEND_API_KEY not set');

const payload = {
  from: process.env.MAIL_FROM || 'OccluSense <onboarding@resend.dev>',
  to: ['lrkevindaniel@gmail.com'],
  subject: 'OccluSense — alert email channel test',
  html: `
    <h2 style="margin:0 0 8px">Alert email channel is live</h2>
    <p style="margin:0 0 16px;color:#555">
      This message was delivered by the same code path the platform uses for
      cardiac alerts: Resend &rarr; <code>worker/notifications.ts</code> &rarr; <code>sendEmail()</code>.
    </p>
    <table cellpadding="6" style="border-collapse:collapse;font-family:system-ui,sans-serif;font-size:14px">
      <tr><td><b>Patient</b></td><td>demo-patient</td></tr>
      <tr><td><b>Device</b></td><td>esp32-ward-01</td></tr>
      <tr><td><b>Value</b></td><td>148.0</td></tr>
      <tr><td><b>Personal baseline</b></td><td>72.0</td></tr>
      <tr><td><b>Deviation</b></td><td>3.40 SD above</td></tr>
    </table>
    <p style="margin-top:20px;color:#888;font-size:12px">
      Simulation and decision support only — not a diagnostic device.
    </p>
  `,
};

const res = await fetch('https://api.resend.com/emails', {
  method: 'POST',
  headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
  body: JSON.stringify(payload),
});

console.log('status:', res.status);
console.log('body:', await res.text());
