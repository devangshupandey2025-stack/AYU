import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import fs from 'fs';
import { spawn } from 'child_process';
import path from 'path';

const ARTIFACTS_DIR = '/Users/yojitarora/.gemini/antigravity-ide/brain/1ae931b6-439c-4bfa-ace0-c6892141c46c';

// We can run a headless Chrome screenshot directly against localhost:3000
// But to quickly test multiple candidate rotations with exact camera and sizing,
// we can inject a script via Chrome command line or CDP.

const angles = [
  { name: 'orient_z_minus35', rot: [0, 0, -35 * Math.PI / 180] },
  { name: 'orient_z_minus42', rot: [0, 0, -42 * Math.PI / 180] },
  { name: 'orient_z_minus48', rot: [0, 0, -48 * Math.PI / 180] },
  { name: 'orient_z_minus55', rot: [0, 0, -55 * Math.PI / 180] },
  { name: 'orient_anat_3d_1', rot: [8 * Math.PI / 180, -10 * Math.PI / 180, -42 * Math.PI / 180] },
  { name: 'orient_anat_3d_2', rot: [10 * Math.PI / 180, -15 * Math.PI / 180, -48 * Math.PI / 180] },
  { name: 'orient_anat_3d_3', rot: [5 * Math.PI / 180, 10 * Math.PI / 180, -45 * Math.PI / 180] },
];

console.log('Angles to evaluate:', angles);
