import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

const ARTIFACTS_DIR = '/Users/yojitarora/.gemini/antigravity-ide/brain/1ae931b6-439c-4bfa-ace0-c6892141c46c';
const PORT = 9245;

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
      '--user-data-dir=/tmp/chrome-diag-' + Date.now(),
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

  // Add anatomical diagnostic markers into the model group
  await send('Runtime.evaluate', {
    expression: `(() => {
      const THREE = window.__heartExperience.THREE || window.THREE;
      // Find meshes in modelMesh
      const exp = window.__heartExperience;
      const model = exp.heartModel;
      
      let aorticPos, pulmonaryPos, laPos, raPos, lvMesh;
      model.modelMesh.traverse(child => {
        if (child.isMesh) {
          if (child.name.includes('aortic_valve')) {
            const b = new exp.THREE.Box3().setFromObject(child);
            aorticPos = b.getCenter(new exp.THREE.Vector3());
          }
          if (child.name.includes('pulmonary_valve')) {
            const b = new exp.THREE.Box3().setFromObject(child);
            pulmonaryPos = b.getCenter(new exp.THREE.Vector3());
          }
          if (child.name.includes('left_cardiac_atrium')) {
            const b = new exp.THREE.Box3().setFromObject(child);
            laPos = b.getCenter(new exp.THREE.Vector3());
          }
          if (child.name.includes('right_cardiac_atrium')) {
            const b = new exp.THREE.Box3().setFromObject(child);
            raPos = b.getCenter(new exp.THREE.Vector3());
          }
          if (child.name === 'VH_M_heart_left_ventricle') {
            lvMesh = child;
          }
        }
      });

      // Find apex: vertex in lvMesh with largest distance from aortic valve in world/model coords
      let apex = new exp.THREE.Vector3();
      if (lvMesh && aorticPos) {
        const pos = lvMesh.geometry.attributes.position;
        let maxD = 0;
        const v = new exp.THREE.Vector3();
        for (let i = 0; i < pos.count; i++) {
          v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
          v.applyMatrix4(lvMesh.matrixWorld);
          const d = v.distanceTo(aorticPos);
          if (d > maxD) {
            maxD = d;
            apex.copy(v);
          }
        }
      }

      function addSphere(pos, color, name) {
        const geo = new exp.THREE.SphereGeometry(0.08, 16, 16);
        const mat = new exp.THREE.MeshBasicMaterial({ color, wireframe: false, depthTest: false });
        const m = new exp.THREE.Mesh(geo, mat);
        m.name = 'DIAG_' + name;
        m.renderOrder = 999;
        m.position.copy(pos);
        exp.scene.add(m);
        return m;
      }

      // We'll update sphere positions in render or parent them to root
      const markers = new exp.THREE.Group();
      markers.name = 'DIAG_MARKERS';
      model.root.add(markers);

      function addLocalSphere(worldPos, color, name) {
        const localPos = worldPos.clone();
        model.root.worldToLocal(localPos);
        const geo = new exp.THREE.SphereGeometry(0.12, 16, 16);
        const mat = new exp.THREE.MeshBasicMaterial({ color, depthTest: false });
        const m = new exp.THREE.Mesh(geo, mat);
        m.renderOrder = 9999;
        m.position.copy(localPos);
        markers.add(m);
      }

      if (apex) addLocalSphere(apex, 0xff0000, 'APEX_RED');
      if (aorticPos) addLocalSphere(aorticPos, 0x00ff00, 'AORTA_GREEN');
      if (pulmonaryPos) addLocalSphere(pulmonaryPos, 0x0088ff, 'PULMONARY_BLUE');
      if (laPos) addLocalSphere(laPos, 0xffff00, 'LEFT_ATRIUM_YELLOW');
      if (raPos) addLocalSphere(raPos, 0xff8800, 'RIGHT_ATRIUM_ORANGE');

      console.log('Added markers: RED=Apex, GREEN=Aorta, BLUE=Pulmonary, YELLOW=LA, ORANGE=RA');
    })()`,
    returnByValue: true
  });

  await sleep(400);

  // Capture diagnostic views at various rotations
  // Note: we also want to see the whole heart comfortably, so let's adjust camera distance to 5.0
  await send('Runtime.evaluate', {
    expression: `(() => {
      window.__heartExperience.camera.position.set(0, 0, 5.0);
      window.__heartExperience.controls.controls.minDistance = 1;
      window.__heartExperience.controls.controls.maxDistance = 10;
      window.__heartExperience.controls.controls.update();
    })()`,
    returnByValue: true
  });

  const tests = [
    { name: 'diag_rot_0_0_0', rot: [0, 0, 0] },
    { name: 'diag_rot_current', rot: [0.06, -0.15, 0.24] },
    { name: 'diag_rot_z_minus60', rot: [0, 0, -60 * Math.PI / 180] },
    { name: 'diag_rot_z_minus90', rot: [0, 0, -90 * Math.PI / 180] },
    { name: 'diag_rot_z_plus90', rot: [0, 0, 90 * Math.PI / 180] },
  ];

  for (const t of tests) {
    await send('Runtime.evaluate', {
      expression: `(() => {
        window.__heartExperience.heartModel.root.rotation.set(${t.rot[0]}, ${t.rot[1]}, ${t.rot[2]});
      })()`,
      returnByValue: true
    });
    await sleep(300);

    const r = await send('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(r.data, 'base64');
    fs.writeFileSync(path.join(ARTIFACTS_DIR, `${t.name}.png`), buffer);
    console.log(`Saved ${t.name}.png`);
  }

  ws.close();
  chromeProcess.kill();
  process.exit(0);
}

run().catch(e => {
  console.error(e);
  process.exit(1);
});
