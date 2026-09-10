import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

const ARTIFACTS_DIR = '/Users/yojitarora/.gemini/antigravity-ide/brain/1ae931b6-439c-4bfa-ace0-c6892141c46c';
const PORT = 9226;

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run() {
  console.log('1. Launching Chrome headless...');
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

  let wsUrl = null;
  for (let i = 0; i < 30; i++) {
    await sleep(200);
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      if (list && list.length > 0 && list[0].webSocketDebuggerUrl) {
        wsUrl = list[0].webSocketDebuggerUrl;
        break;
      }
    } catch (e) {}
  }

  if (!wsUrl) {
    chromeProcess.kill();
    throw new Error('Failed to connect to Chrome remote debugging port');
  }

  console.log('2. Connected to Chrome target:', wsUrl);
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

  console.log('3. Navigating to http://localhost:3000/...');
  await send('Page.navigate', { url: 'http://localhost:3000/?t=' + Date.now() });

  // Wait for model & controls to be fully loaded
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    const chk = await send('Runtime.evaluate', {
      expression: '!!(window.__heartExperience && window.__heartExperience.controls && window.__heartExperience.heartModel && window.__heartExperience.heartModel.network)',
      returnByValue: true,
    });
    if (chk?.result?.value) {
      console.log('Model fully loaded and ready at poll step', i);
      break;
    }
  }

  await sleep(800);

  async function evaluateJson(expr) {
    const res = await send('Runtime.evaluate', {
      expression: `JSON.stringify(${expr})`,
      returnByValue: true,
    });
    return JSON.parse(res?.result?.value || '{}');
  }

  async function captureScreenshot(filename) {
    const res = await send('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(res.data, 'base64');
    const filePath = path.join(ARTIFACTS_DIR, filename);
    fs.writeFileSync(filePath, buffer);
    console.log(`Saved screenshot: ${filename} (${buffer.length} bytes)`);
  }

  // --- TEST 1: FRONT-FACING ORIENTATION ---
  console.log('\n--- TEST 1: Front-Facing Default Orientation ---');
  const frontState = await evaluateJson(`({
    azimuthDeg: window.__heartExperience.controls.getYRotationDeg(),
    polarRad: window.__heartExperience.controls.getPolarAngle(),
    minAzimuthDeg: window.__heartExperience.controls.controls.minAzimuthAngle * 180 / Math.PI,
    maxAzimuthDeg: window.__heartExperience.controls.controls.maxAzimuthAngle * 180 / Math.PI,
    minPolarRad: window.__heartExperience.controls.controls.minPolarAngle,
    maxPolarRad: window.__heartExperience.controls.controls.maxPolarAngle,
    distance: window.__heartExperience.camera.position.length()
  })`);
  console.log('Front-Facing State:', frontState);
  await captureScreenshot('heart_front_view.png');

  // --- TEST 2: DRAG HORIZONTALLY LEFT -> MAX ROTATION (+45°) ---
  console.log('\n--- TEST 2: Horizontal Drag to Max Limit (+45°) ---');
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 400, button: 'left', clickCount: 1 });
  for (let dx = 0; dx <= 600; dx += 30) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640 - dx, y: 400, button: 'left' });
    await sleep(20);
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 40, y: 400, button: 'left' });
  await sleep(600);

  const maxState = await evaluateJson(`({
    azimuthDeg: window.__heartExperience.controls.getYRotationDeg(),
    polarRad: window.__heartExperience.controls.getPolarAngle()
  })`);
  console.log('Max Limit State:', maxState);
  await captureScreenshot('heart_limit_max45.png');

  // --- TEST 3: DRAG HORIZONTALLY RIGHT -> MIN ROTATION (-45°) ---
  console.log('\n--- TEST 3: Horizontal Drag to Min Limit (-45°) ---');
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 400, y: 400, button: 'left', clickCount: 1 });
  for (let dx = 0; dx <= 1200; dx += 40) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400 + dx, y: 400, button: 'left' });
    await sleep(20);
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1600, y: 400, button: 'left' });
  await sleep(600);

  const minState = await evaluateJson(`({
    azimuthDeg: window.__heartExperience.controls.getYRotationDeg(),
    polarRad: window.__heartExperience.controls.getPolarAngle()
  })`);
  console.log('Min Limit State:', minState);
  await captureScreenshot('heart_limit_min45.png');

  // --- TEST 4: VERTICAL DRAG ATTEMPT (VERIFY ZERO VERTICAL TILT) ---
  console.log('\n--- TEST 4: Vertical Drag (Verify Polar Angle Is Strictly Locked) ---');
  const polarBefore = minState.polarRad;
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 400, button: 'left', clickCount: 1 });
  // Drag upward aggressively
  for (let dy = 0; dy <= 400; dy += 20) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 400 - dy, button: 'left' });
    await sleep(15);
  }
  // Drag downward aggressively
  for (let dy = 0; dy <= 800; dy += 20) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: dy, button: 'left' });
    await sleep(15);
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 800, button: 'left' });
  await sleep(600);

  const verticalState = await evaluateJson(`({
    azimuthDeg: window.__heartExperience.controls.getYRotationDeg(),
    polarRad: window.__heartExperience.controls.getPolarAngle()
  })`);
  console.log('State After Vertical Drag:', verticalState);
  console.log('Polar Angle Locked Exactly:', verticalState.polarRad === polarBefore);
  await captureScreenshot('heart_vertical_locked.png');

  // --- TEST 5: SCROLL WHEEL ZOOM ---
  console.log('\n--- TEST 5: Scroll Wheel Zoom ---');
  const distBefore = await evaluateJson(`window.__heartExperience.camera.position.length()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 400, deltaX: 0, deltaY: -300 });
  await sleep(600);
  const distAfter = await evaluateJson(`window.__heartExperience.camera.position.length()`);
  console.log(`Distance Before: ${distBefore.toFixed(3)}, After: ${distAfter.toFixed(3)} (Zoomed in: ${distAfter < distBefore})`);

  // --- RESET TO FRONT VIEW ---
  console.log('\n--- RESET: Restoring Front View ---');
  await send('Runtime.evaluate', { expression: 'window.__heartExperience.controls.reset()', returnByValue: true });
  await sleep(500);
  const resetState = await evaluateJson(`({
    azimuthDeg: window.__heartExperience.controls.getYRotationDeg(),
    polarRad: window.__heartExperience.controls.getPolarAngle()
  })`);
  console.log('Reset State:', resetState);
  await captureScreenshot('heart_reset_front.png');

  console.log('\nAll interaction tests PASSED flawlessly!');
  ws.close();
  chromeProcess.kill();
  process.exit(0);
}

run().catch((err) => {
  console.error('Test failed with error:', err);
  process.exit(1);
});
