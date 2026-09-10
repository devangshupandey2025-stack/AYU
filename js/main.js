/**
 * main.js
 * 
 * Application Entry Point.
 * Bootstraps the 3D Anatomical Heart Webpage.
 */

import { HeartExperience } from './scene/HeartExperience.js';
import { config } from './config.js';

function init() {
  const container = document.getElementById('webgl-container');
  const loadingOverlay = document.getElementById('loading-overlay');

  if (!container) {
    console.error('WebGL container element (#webgl-container) not found.');
    return;
  }

  // WebGL availability check
  try {
    const testCanvas = document.createElement('canvas');
    const gl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl');
    if (!gl) {
      if (loadingOverlay) {
        loadingOverlay.innerHTML = '<div class="loading-text">WebGL is not supported on this device/browser.</div>';
      }
      return;
    }
  } catch (e) {
    console.warn('WebGL support check failed:', e);
  }

  // Initialize Heart Experience
  const tooltip = document.getElementById('chamber-tooltip');
  const scrollToChamber = (chamber, shouldScroll = true) => {
    if (!chamber) return;
    if (tooltip) tooltip.textContent = chamber.label;
    const section = document.getElementById(`${chamber.id}-info`);
    if (shouldScroll && section) {
      // Let the WebGL click finish first. OrbitControls and Safari otherwise
      // occasionally swallow a same-frame smooth scroll from the fixed canvas.
      window.requestAnimationFrame(() => {
        const sectionTop = section.getBoundingClientRect().top + window.scrollY;
        const targetTop = Math.max(0, sectionTop - window.innerHeight * 0.22);
        window.scrollTo({ top: targetTop, behavior: 'smooth' });
        window.setTimeout(() => section.focus({ preventScroll: true }), 700);
      });
    }
  };

  const experience = new HeartExperience(container, {
    modelPath: config.modelPath,
    fallbackModelPath: config.fallbackModelPath,
    backgroundColor: config.backgroundColor,
    heart: config.heart,
    targetSize: config.heart?.targetSize ?? 2.6,
    autoRotate: config.heart?.autoRotate ?? false,
    camera: config.camera,
    controls: config.controls,
    onProgress: (percent) => {
      if (loadingOverlay) {
        const textElem = loadingOverlay.querySelector('.loading-text');
        if (textElem && percent > 0 && percent < 100) {
          textElem.textContent = `Loading anatomical model... ${percent}%`;
        }
      }
    },
    onLoad: () => {
      if (loadingOverlay) {
        loadingOverlay.classList.add('loaded');
      }
    },
    onError: (err) => {
      console.error('Model load error:', err);
      if (loadingOverlay) {
        loadingOverlay.classList.add('loaded');
      }
    },
    onHover: (chamber) => {
      if (tooltip) tooltip.textContent = chamber ? `${chamber.label} · select to explore` : '';
    },
    onSelect: (chamber) => scrollToChamber(chamber),
    onAutoRotateChange: (enabled) => {
      const button = document.getElementById('toggle-rotate');
      if (!button) return;
      button.setAttribute('aria-pressed', String(enabled));
      button.textContent = enabled ? 'Auto rotate on' : 'Auto rotate';
    },
  });

  document.getElementById('reset-view')?.addEventListener('click', () => {
    experience.resetView();
    if (tooltip) tooltip.textContent = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  const rotateButton = document.getElementById('toggle-rotate');
  rotateButton?.addEventListener('click', () => {
    const enabled = !experience.controls?.controls?.autoRotate;
    experience.setAutoRotate(enabled);
  });

  const heartbeatButton = document.getElementById('toggle-heartbeat');
  heartbeatButton?.addEventListener('click', () => {
    if (!experience.heartModel) return;
    experience.heartModel.heartbeatEnabled = !experience.heartModel.heartbeatEnabled;
    const active = experience.heartModel.heartbeatEnabled;
    heartbeatButton.setAttribute('aria-pressed', String(active));
    heartbeatButton.textContent = active ? 'Heartbeat on' : 'Heartbeat off';
  });

  document.querySelectorAll('.view-in-3d').forEach((button) => {
    button.addEventListener('click', () => {
      const mesh = experience.heartModel?.chambers.get(button.dataset.chamber);
      if (!mesh) return;
      const chamber = experience.heartModel.selectChamber(mesh.name);
      experience.focusChamber(mesh);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      scrollToChamber(chamber, false);
    });
  });

  // Global handle for developer inspection
  window.__heartExperience = experience;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
