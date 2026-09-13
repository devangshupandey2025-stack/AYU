import { useRef, useState } from 'react';
import './LandingPage.css';
import { HeartCanvas } from '../components/heart/HeartCanvas';
import { LandingHeartScene } from '../components/heart/LandingHeartScene';
import { HeartModel } from '../components/heart/HeartModel';
import { CHAMBER_BY_ID, type ChamberId } from '../components/heart/types';

// Simulated landing page BPM constant (owned by page, not graphics model)
const LANDING_BPM = 67.2;

export function LandingPage() {
  // Query parameter comparison toggle: ?heartRenderer=legacy vs default native R3F
  const isLegacy =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('heartRenderer') === 'legacy';

  const [selectedChamber, setSelectedChamber] = useState<ChamberId | null>(null);
  const [hoveredChamber, setHoveredChamber] = useState<ChamberId | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [heartbeatEnabled, setHeartbeatEnabled] = useState(true);
  const [resetToken, setResetToken] = useState(0);

  // Section refs for header-compensated smooth scrolling
  const chamberSectionRefs: Record<ChamberId, React.RefObject<HTMLElement | null>> = {
    'right-atrium': useRef<HTMLElement>(null),
    'right-ventricle': useRef<HTMLElement>(null),
    'left-atrium': useRef<HTMLElement>(null),
    'left-ventricle': useRef<HTMLElement>(null),
  };

  const handleSelectChamber = (id: ChamberId) => {
    setSelectedChamber(id);
    const elem = chamberSectionRefs[id]?.current;
    if (elem) {
      window.requestAnimationFrame(() => {
        const sectionTop = elem.getBoundingClientRect().top + window.scrollY;
        const targetTop = Math.max(0, sectionTop - window.innerHeight * 0.22);
        window.scrollTo({ top: targetTop, behavior: 'smooth' });
        window.setTimeout(() => elem.focus({ preventScroll: true }), 700);
      });
    }
  };

  const handleReset = () => {
    setSelectedChamber(null);
    setHoveredChamber(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setResetToken((prev) => prev + 1);
  };

  const handleToggleRotate = () => {
    setAutoRotate((prev) => !prev);
  };

  const handleToggleHeartbeat = () => {
    setHeartbeatEnabled((prev) => !prev);
  };

  if (isLegacy) {
    return (
      <main id="main-content" className="landing-page" tabIndex={-1}>
        <h1 className="sr-only">Explore the anatomical heart (Legacy Mode)</h1>
        <iframe
          className="heart-experience"
          src="/legacy.html"
          title="Interactive anatomical heart and chamber information (Legacy Mode)"
        />
        <p className="heart-caption">
          Educational anatomy · Simulated heartbeat (Legacy View)
          <a href="/?heartRenderer=r3f">Switch to Native R3F</a>
        </p>
      </main>
    );
  }

  // Tooltip display text
  const tooltipText = hoveredChamber
    ? `${CHAMBER_BY_ID[hoveredChamber].label} · select to explore`
    : selectedChamber
    ? CHAMBER_BY_ID[selectedChamber].label
    : '';

  return (
    <main id="main-content" className="landing-page" tabIndex={-1}>
      <h1 className="sr-only">Interactive anatomical heart</h1>

      {/* 3D Heart Stage establishing positioning context for Canvas and Controls */}
      <div className="heart-stage">
        {/* Fixed/Full 3D WebGL Canvas Stage */}
        <div className="landing-webgl-container">
          <HeartCanvas>
            <LandingHeartScene autoRotate={autoRotate} resetToken={resetToken}>
              <HeartModel
                bpm={LANDING_BPM}
                heartbeatEnabled={heartbeatEnabled}
                selectedChamber={selectedChamber}
                hoveredChamber={hoveredChamber}
                onSelectChamber={handleSelectChamber}
                onHoverChamber={setHoveredChamber}
              />
            </LandingHeartScene>
          </HeartCanvas>
        </div>

        {/* Heart Controls Overlay */}
        <section className="heart-controls" aria-label="Heart model controls">
          <h2 id="hero-title" className="sr-only">Heart Model Controls</h2>
          <div className="scene-controls">
            <button type="button" id="reset-view" onClick={handleReset}>
              Reset view
            </button>
            <button
              type="button"
              id="toggle-rotate"
              aria-pressed={autoRotate}
              onClick={handleToggleRotate}
            >
              {autoRotate ? 'Auto rotate on' : 'Auto rotate off'}
            </button>
            <button
              type="button"
              id="toggle-heartbeat"
              aria-pressed={heartbeatEnabled}
              onClick={handleToggleHeartbeat}
            >
              {heartbeatEnabled ? 'Heartbeat on' : 'Heartbeat off'}
            </button>
          </div>
          <div
            id="chamber-tooltip"
            className="chamber-tooltip"
            aria-live="polite"
          >
            {tooltipText}
          </div>
        </section>
      </div>

      {/* Educational Section Cards Overlay Container */}
      <div className="landing-overlay-container">
        <section className="information" aria-label="Heart chamber information">
          <article
            id="right-atrium-info"
            ref={chamberSectionRefs['right-atrium']}
            className="info-card"
            tabIndex={-1}
          >
            <p className="eyebrow">01 · Right side</p>
            <h2>Right Atrium</h2>
            <p>
              Receives oxygen-poor blood from the body through the superior and inferior vena cava, then passes it through the tricuspid valve.
            </p>
            <button
              type="button"
              className="view-in-3d"
              onClick={() => handleSelectChamber('right-atrium')}
            >
              View in 3D
            </button>
          </article>

          <article
            id="right-ventricle-info"
            ref={chamberSectionRefs['right-ventricle']}
            className="info-card"
            tabIndex={-1}
          >
            <p className="eyebrow">02 · Pulmonary circuit</p>
            <h2>Right Ventricle</h2>
            <p>
              Pumps oxygen-poor blood through the pulmonary valve into the pulmonary arteries and toward the lungs.
            </p>
            <button
              type="button"
              className="view-in-3d"
              onClick={() => handleSelectChamber('right-ventricle')}
            >
              View in 3D
            </button>
          </article>

          <article
            id="left-atrium-info"
            ref={chamberSectionRefs['left-atrium']}
            className="info-card"
            tabIndex={-1}
          >
            <p className="eyebrow">03 · Left side</p>
            <h2>Left Atrium</h2>
            <p>
              Receives oxygen-rich blood returning from the lungs through the pulmonary veins and directs it through the mitral valve.
            </p>
            <button
              type="button"
              className="view-in-3d"
              onClick={() => handleSelectChamber('left-atrium')}
            >
              View in 3D
            </button>
          </article>

          <article
            id="left-ventricle-info"
            ref={chamberSectionRefs['left-ventricle']}
            className="info-card"
            tabIndex={-1}
          >
            <p className="eyebrow">04 · Systemic circuit</p>
            <h2>Left Ventricle</h2>
            <p>
              The heart’s strongest pumping chamber sends oxygen-rich blood through the aortic valve to the entire body.
            </p>
            <button
              type="button"
              className="view-in-3d"
              onClick={() => handleSelectChamber('left-ventricle')}
            >
              View in 3D
            </button>
          </article>
        </section>
      </div>

      <footer className="heart-caption">
        <span>Educational anatomy · Simulated heartbeat (67.2 BPM)</span>
        <a href="/?heartRenderer=legacy">Compare with Legacy Three.js</a>
      </footer>
    </main>
  );
}
