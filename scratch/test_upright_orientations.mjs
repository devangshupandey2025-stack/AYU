import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

const ARTIFACTS_DIR = '/Users/yojitarora/.gemini/antigravity-ide/brain/1ae931b6-439c-4bfa-ace0-c6892141c46c';
const PORT = 9250;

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
      '--user-data-dir=/tmp/chrome-test-upright-' + Date.now(),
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
    throw new Error('Failed to connect to Chrome');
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

  // Set camera comfortably so entire vertical heart is framed
  await send('Runtime.evaluate', {
    expression: `(() => {
      const exp = window.__heartExperience;
      exp.camera.position.set(0, 0, 4.6);
      exp.controls.controls.minDistance = 1.6;
      exp.controls.controls.maxDistance = 8.0;
      exp.controls.controls.target.set(0, 0, 0);
      exp.controls.controls.update();
    })()`,
    returnByValue: true
  });

  // Let's test a set of candidate orientations:
  // In the raw GLB:
  // Base -> Apex vector is (0.061, -0.070, 0.046).
  // Notice that in raw GLB, Apex is towards +X, -Y, +Z.
  // Base is towards -X, +Y, -Z.
  //
  // To make Base -> Apex point purely straight DOWN along -Y:
  // We need to rotate around Z by about -41° to -60°.
  // Let's test different rotations in degrees [x, y, z]:
  const candidates = [
    { name: 'orient_z_minus45', rotDeg: [0, 0, -45] },
    { name: 'orient_z_minus55', rotDeg: [0, 0, -55] },
    { name: 'orient_z_minus65', rotDeg: [0, 0, -65] },
    { name: 'orient_z_minus75', rotDeg: [0, 0, -75] },
    { name: 'orient_anat_1', rotDeg: [5, -10, -55] },
    { name: 'orient_anat_2', rotDeg: [10, -15, -60] },
    { name: 'orient_anat_3', rotDeg: [0, -20, -60] },
    { name: 'orient_anat_4', rotDeg: [15, -10, -65] },
    { name: 'orient_anat_5', rotDeg: [-5, 10, -55] },
    { name: 'orient_anat_6', rotDeg: [0, 15, -60] },
  ];

  for (const c of candidates) {
    const rx = c.rotDeg[0] * Math.PI / 180;
    const ry = c.rotDeg[1] * Math.PI / 180;
    const rz = c.rotDeg[2] * Math.PI / 180;

    await send('Runtime.evaluate', {
      expression: `(() => {
        const exp = window.__heartExperience;
        const root = exp.heartModel.root;
        root.rotation.set(${rx}, ${ry}, ${rz});
        
        // Compute bounding box of root in world space
        const box = new exp.THREE.Box3().setFromObject(root);
        const center = new exp.THREE.Vector3();
        box.getCenter(center);
        
        // Offset root so the visible heart is centered at (0, 0, 0)
        root.position.sub(center);
        
        exp.controls.reset();
      })()`,
      returnByValue: true
    });
    await sleep(350);

    const r = await send('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(r.data, 'base64');
    fs.writeFileSync(path.join(ARTIFACTS_DIR, `${c.name}.png`), buffer);
    console.log(`Saved ${c.name}.png`);
  }

  ws.close();
  chromeProcess.kill();
  process.exit(0);
}

run().catch(e => {
  console.error(e);
  process.exit(1);
});
