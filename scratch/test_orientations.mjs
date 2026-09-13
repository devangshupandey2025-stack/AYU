import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

const ARTIFACTS_DIR = '/Users/yojitarora/.gemini/antigravity-ide/brain/1ae931b6-439c-4bfa-ace0-c6892141c46c';
const PORT = 9240;

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run() {
  console.log('Launching Chrome...');
  const chromeProcess = spawn(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      '--user-data-dir=/tmp/chrome-orient-' + Date.now(),
      '--window-size=1280,800',
      '--disable-gpu-shader-disk-cache',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  let wsUrl = null;
  for (let i = 0; i < 30; i++) {
    await sleep(250);
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const pageTarget = list.find((t) => t.type === 'page');
      if (pageTarget && pageTarget.webSocketDebuggerUrl) {
        wsUrl = pageTarget.webSocketDebuggerUrl;
        break;
      }
    } catch (e) {}
  }

  if (!wsUrl) {
    chromeProcess.kill();
    throw new Error('Failed to connect to Chrome remote debugging port');
  }
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.onopen = r);

  let msgId = 1;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = msgId++;
    const handler = (e) => {
      const d = JSON.parse(e.data);
      if (d.id === id) {
        ws.removeEventListener('message', handler);
        if (d.error) reject(d.error);
        else resolve(d.result);
      }
    };
    ws.addEventListener('message', handler);
    ws.send(JSON.stringify({ id, method, params }));
  });

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:3000/' });

  for (let i = 0; i < 40; i++) {
    await sleep(200);
    const chk = await send('Runtime.evaluate', {
      expression: '!!(window.__heartExperience && window.__heartExperience.controls && window.__heartExperience.heartModel && window.__heartExperience.heartModel.network)',
      returnByValue: true,
    });
    if (chk?.result?.value) break;
  }
  await sleep(600);

  const candidates = [
    { name: 'rot_z_minus60', rot: [0, 0, -60 * Math.PI / 180] },
    { name: 'rot_z_minus70', rot: [0, 0, -70 * Math.PI / 180] },
    { name: 'rot_z_minus80', rot: [0, 0, -80 * Math.PI / 180] },
    { name: 'rot_anatomical_1', rot: [10 * Math.PI / 180, -15 * Math.PI / 180, -65 * Math.PI / 180] },
    { name: 'rot_anatomical_2', rot: [15 * Math.PI / 180, -25 * Math.PI / 180, -70 * Math.PI / 180] },
    { name: 'rot_anatomical_3', rot: [10 * Math.PI / 180, 15 * Math.PI / 180, -65 * Math.PI / 180] },
  ];

  for (const c of candidates) {
    console.log(`Testing rotation ${c.name}: [${c.rot.map(v => (v * 180 / Math.PI).toFixed(1)).join(', ')} deg]`);
    await send('Runtime.evaluate', {
      expression: `(() => {
        window.__heartExperience.heartModel.root.rotation.set(${c.rot[0]}, ${c.rot[1]}, ${c.rot[2]});
        window.__heartExperience.controls.reset();
      })()`,
      returnByValue: true
    });
    await sleep(400);

    const r = await send('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(r.data, 'base64');
    fs.writeFileSync(path.join(ARTIFACTS_DIR, `${c.name}.png`), buffer);
    console.log(`Saved screenshot ${c.name}.png`);
  }

  ws.close();
  chromeProcess.kill();
  process.exit(0);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
