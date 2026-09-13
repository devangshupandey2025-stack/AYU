import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

const ARTIFACTS_DIR = '/Users/yojitarora/.gemini/antigravity-ide/brain/1ae931b6-439c-4bfa-ace0-c6892141c46c';
const PORT = 9235;

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run() {
  console.log('1. Launching Chrome...');
  const chromeProcess = spawn(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      '--user-data-dir=/tmp/chrome-cdp-profile-' + Date.now(),
      '--window-size=1280,800',
      '--disable-gpu-shader-disk-cache',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  await sleep(1000);
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const list = await res.json();
  const pageTarget = list.find((t) => t.type === 'page');
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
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
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });

  console.log('2. Navigating to application...');
  await send('Page.navigate', { url: 'http://localhost:3000/?v=' + Date.now() });

  for (let i = 0; i < 40; i++) {
    await sleep(200);
    const chk = await send('Runtime.evaluate', {
      expression: '!!(window.__heartExperience && window.__heartExperience.controls && window.__heartExperience.heartModel && window.__heartExperience.heartModel.network)',
      returnByValue: true,
    });
    if (chk?.result?.value) {
      console.log('App ready at', (i + 1) * 200, 'ms');
      break;
    }
  }

  // Allow one second for initial render
  await sleep(1000);

  async function evaluateJson(expr) {
    const r = await send('Runtime.evaluate', {
      expression: `JSON.stringify(${expr})`,
      returnByValue: true,
    });
    return JSON.parse(r?.result?.value || '{}');
  }

  async function takeScreenshot(filename) {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(r.data, 'base64');
    const filePath = path.join(ARTIFACTS_DIR, filename);
    fs.writeFileSync(filePath, buffer);
    console.log(`Saved screenshot ${filename} (${buffer.length} bytes)`);
  }

  // 1. Front View (0°)
  console.log('\n--- State 1: Front-Facing (0°) ---');
  const front = await evaluateJson(`({
    azimuthDeg: window.__heartExperience.controls.getYRotationDeg(),
    polarAngleRad: window.__heartExperience.controls.getPolarAngle(),
    minAzimuthDeg: window.__heartExperience.controls.controls.minAzimuthAngle * 180 / Math.PI,
    maxAzimuthDeg: window.__heartExperience.controls.controls.maxAzimuthAngle * 180 / Math.PI,
    distance: window.__heartExperience.camera.position.length()
  })`);
  console.log('Front State:', front);
  await takeScreenshot('heart_front_view.png');

  // 2. Minimum Limit (-45°)
  console.log('\n--- State 2: Minimum Limit (-45°) ---');
  await send('Runtime.evaluate', { expression: 'window.__heartExperience.controls.controls.rotateLeft(5.0)' });
  await sleep(900);
  const minState = await evaluateJson(`({
    azimuthDeg: window.__heartExperience.controls.getYRotationDeg(),
    polarAngleRad: window.__heartExperience.controls.getPolarAngle()
  })`);
  console.log('Min Limit State:', minState);
  await takeScreenshot('heart_limit_min45.png');

  // 3. Maximum Limit (+45°)
  console.log('\n--- State 3: Maximum Limit (+45°) ---');
  await send('Runtime.evaluate', { expression: 'window.__heartExperience.controls.controls.rotateLeft(-10.0)' });
  await sleep(900);
  const maxState = await evaluateJson(`({
    azimuthDeg: window.__heartExperience.controls.getYRotationDeg(),
    polarAngleRad: window.__heartExperience.controls.getPolarAngle()
  })`);
  console.log('Max Limit State:', maxState);
  await takeScreenshot('heart_limit_max45.png');

  // 4. Vertical Drag Attempt (Verify Polar Angle Remains Strictly Locked)
  console.log('\n--- State 4: Vertical Tilt Test ---');
  const polarBefore = maxState.polarAngleRad;
  await send('Runtime.evaluate', { expression: 'window.__heartExperience.controls.controls.rotateUp(3.0)' });
  await sleep(500);
  await send('Runtime.evaluate', { expression: 'window.__heartExperience.controls.controls.rotateUp(-6.0)' });
  await sleep(500);
  const vertState = await evaluateJson(`({
    azimuthDeg: window.__heartExperience.controls.getYRotationDeg(),
    polarAngleRad: window.__heartExperience.controls.getPolarAngle(),
    polarLocked: window.__heartExperience.controls.getPolarAngle() === ${polarBefore}
  })`);
  console.log('After Aggressive Vertical Tilt Attempt:', vertState);
  await takeScreenshot('heart_vertical_locked.png');

  // 5. Zoom In
  console.log('\n--- State 5: Zoom Test ---');
  const distBefore = await evaluateJson(`window.__heartExperience.camera.position.length()`);
  await send('Runtime.evaluate', { expression: 'window.__heartExperience.controls.controls.dollyIn(1.5)' });
  await sleep(500);
  const distAfter = await evaluateJson(`window.__heartExperience.camera.position.length()`);
  console.log(`Zoom in: distance changed from ${distBefore.toFixed(3)} to ${distAfter.toFixed(3)}`);
  await takeScreenshot('heart_zoom_in.png');

  // Reset to front view
  await send('Runtime.evaluate', { expression: 'window.__heartExperience.controls.reset()' });
  await sleep(600);
  await takeScreenshot('heart_reset_front.png');

  console.log('\nAll tests and screenshots generated successfully!');
  ws.close();
  chromeProcess.kill();
  process.exit(0);
}

run().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
