import * as THREE from 'three';

console.log('\n======================================================');
console.log('3D HEART ROTATION PROJECTION & CLEARANCE AUDIT');
console.log('======================================================\n');

// 1. Setup Camera and Canonical Target
const CANONICAL_ROTATION = new THREE.Euler(0.10, 1.39, -1.05, 'XYZ');
const CAMERA_DEFAULT_POS = new THREE.Vector3(0.0, 0.1, 4.8);
const TARGET = new THREE.Vector3(0, 0, 0);

// Approximate heart geometry bounds normalized to 2.2 max dimension (from HeartModel.tsx)
// Model center is at (0, 0, 0), with local bounds roughly [-0.85, 0.85] in X, [-1.0, 1.0] in Y, [-0.85, 0.85] in Z
const vertices = [];
// Generate a dense sample of surface points representing the heart envelope
const rX = 0.90;
const rY = 1.05;
const rZ = 0.90;
for (let theta = 0; theta < Math.PI * 2; theta += 0.15) {
  for (let phi = -Math.PI / 2; phi <= Math.PI / 2; phi += 0.15) {
    vertices.push(new THREE.Vector3(
      rX * Math.cos(phi) * Math.cos(theta),
      rY * Math.sin(phi),
      rZ * Math.cos(phi) * Math.sin(theta)
    ));
  }
}

function getFov(width, height) {
  if (height < 500 && width > height) {
    return 60; // Landscape phone
  } else if (width < 360) {
    return 63; // Small phone (< 360px, e.g. 320x568)
  } else if (width < 390) {
    return 62; // Standard phone (360px–389px, e.g. 368x899, 375x812, 360x800)
  } else if (width < 430) {
    return 59; // Mid phone (390px–429px, e.g. 390x844, 412x915)
  } else if (width <= 480) {
    return 56; // Large phone (430px–480px, e.g. 430x932)
  } else if (width < 640) {
    return 48; // Phablet / small tablet (481px–639px)
  } else if (width < 1024) {
    return 44; // Tablet (640px–1023px)
  } else {
    return 40; // Desktop (>= 1024px)
  }
}

const testViewports = [
  { name: 'iPhone 14 Pro Max', width: 430, height: 932 },
  { name: 'Google Pixel 7', width: 412, height: 915 },
  { name: 'iPhone 12/13/14 Pro', width: 390, height: 844 },
  { name: 'Target Test Viewport', width: 368, height: 899 },
  { name: 'iPhone X/XS/11 Pro', width: 375, height: 812 },
  { name: 'Android Standard', width: 360, height: 800 },
  { name: 'iPhone SE (1st gen)', width: 320, height: 568 },
  { name: 'iPhone 14 Pro Landscape', width: 844, height: 390 },
  { name: 'iPhone X Landscape', width: 812, height: 375 },
];

for (const vp of testViewports) {
  const fov = getFov(vp.width, vp.height);
  const camera = new THREE.PerspectiveCamera(fov, vp.width / vp.height, 0.1, 100);
  camera.position.copy(CAMERA_DEFAULT_POS);
  camera.lookAt(TARGET);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();

  let minLeftMargin = Infinity;
  let minRightMargin = Infinity;
  let maxScreenX = -Infinity;
  let minScreenX = Infinity;

  // Test full 360 degree rotation in 5 degree increments
  for (let rotY = 0; rotY < Math.PI * 2; rotY += 0.08) {
    const rotEuler = new THREE.Euler(
      CANONICAL_ROTATION.x,
      CANONICAL_ROTATION.y + rotY,
      CANONICAL_ROTATION.z,
      'XYZ'
    );
    const rotQuat = new THREE.Quaternion().setFromEuler(rotEuler);

    for (const v of vertices) {
      const p = v.clone().applyQuaternion(rotQuat);
      p.project(camera); // Normalized Device Coordinates: [-1, 1]

      const screenX = ((p.x + 1) / 2) * vp.width;
      if (screenX < minScreenX) minScreenX = screenX;
      if (screenX > maxScreenX) maxScreenX = screenX;

      const leftMargin = screenX;
      const rightMargin = vp.width - screenX;

      if (leftMargin < minLeftMargin) minLeftMargin = leftMargin;
      if (rightMargin < minRightMargin) minRightMargin = rightMargin;
    }
  }

  const minClearance = Math.min(minLeftMargin, minRightMargin);
  const status = minClearance >= 20 ? 'PASS' : 'WARN';
  console.log(
    `[${status}] ${vp.name.padEnd(24)} (${vp.width}x${vp.height}): FOV=${fov}° | Min Clearance: ${minClearance.toFixed(1)}px (left=${minLeftMargin.toFixed(1)}px, right=${minRightMargin.toFixed(1)}px)`
  );
}
console.log('\n======================================================\n');
