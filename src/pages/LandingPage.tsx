import { useEffect, useRef, useState } from 'react';
import './LandingPage.css';
import { HeartCanvas } from '../components/heart/HeartCanvas';
import { LandingHeartScene } from '../components/heart/LandingHeartScene';
import { HeartModel } from '../components/heart/HeartModel';
import { CHAMBER_BY_ID, type ChamberId } from '../components/heart/types';
import { useLandingHeartScroll } from '../components/heart/useLandingHeartScroll';
import { useChamberFocusNavigation } from '../components/heart/useChamberFocusNavigation';
import {
  CHAMBER_MOTION_CONFIG,
  DEFAULT_STORY_TIMING,
  isAtHeroTop,
} from '../components/heart/heartScrollConfig';
import { getTravelProgress, smoothstep } from '../components/heart/heartScrollMath';
import { ChamberStoryRow } from '../components/landing/ChamberStoryRow';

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

  // Hero section ref for story scroll range derivation
  const heroRef = useRef<HTMLDivElement>(null);

  // Section refs for header-compensated smooth scrolling and card bounds
  const chamberSectionRefs: Record<ChamberId, React.RefObject<HTMLElement | null>> = {
    'right-atrium': useRef<HTMLElement>(null),
    'right-ventricle': useRef<HTMLElement>(null),
    'left-atrium': useRef<HTMLElement>(null),
    'left-ventricle': useRef<HTMLElement>(null),
  };

  // Chamber 3D projection dock target refs for alternating layout
  const chamberDockRefs: Record<ChamberId, React.RefObject<HTMLDivElement | null>> = {
    'right-atrium': useRef<HTMLDivElement>(null),
    'right-ventricle': useRef<HTMLDivElement>(null),
    'left-atrium': useRef<HTMLDivElement>(null),
    'left-ventricle': useRef<HTMLDivElement>(null),
  };

  // Dedicated landing heart scroll controller snapshot
  const scrollSnapshotRef = useLandingHeartScroll({
    heroRef,
    cardRefs: chamberSectionRefs,
    dockRefs: chamberDockRefs,
  });

  // Chamber arrival progress state for connector lines and visual activation
  const [chamberProgress, setChamberProgress] = useState<Record<ChamberId, number>>({
    'right-atrium': 0,
    'right-ventricle': 0,
    'left-atrium': 0,
    'left-ventricle': 0,
  });

  // Synchronize chamber arrival progress with scroll position for DOM connector animation
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let rAFId = 0;
    const updateProgress = () => {
      const snap = scrollSnapshotRef.current;
      const scrollY = window.scrollY;
      const viewportHeight = window.innerHeight;
      const isReady = snap.ready;

      if (!isReady || isAtHeroTop(scrollY)) {
        setChamberProgress((prev) => {
          if (
            prev['right-atrium'] === 0 &&
            prev['right-ventricle'] === 0 &&
            prev['left-atrium'] === 0 &&
            prev['left-ventricle'] === 0
          ) {
            return prev;
          }
          return {
            'right-atrium': 0,
            'right-ventricle': 0,
            'left-atrium': 0,
            'left-ventricle': 0,
          };
        });
        return;
      }

      const navigationMode = snap.navigationMode;
      const focusedChamber = snap.focusedChamber;
      const focusStartScrollY = snap.focusStartScrollY;
      const focusTargetScrollY = snap.focusTargetScrollY;

      const chamberIds: ChamberId[] = [
        'right-atrium',
        'right-ventricle',
        'left-atrium',
        'left-ventricle',
      ];

      const next: Record<ChamberId, number> = {
        'right-atrium': 0,
        'right-ventricle': 0,
        'left-atrium': 0,
        'left-ventricle': 0,
      };

      for (const id of chamberIds) {
        if (navigationMode === 'direct-focus') {
          if (focusedChamber === id) {
            next[id] = smoothstep(focusStartScrollY, focusTargetScrollY, scrollY);
          } else {
            next[id] = 0;
          }
        } else {
          // Natural scroll mode
          const motionConfig = CHAMBER_MOTION_CONFIG[id];
          const dockSnapshot = snap.docks?.[id] ?? snap.cards?.[id];
          if (dockSnapshot && dockSnapshot.height > 0) {
            const dockDocTop = dockSnapshot.documentTop;
            const rawTravelStart = dockDocTop - viewportHeight * motionConfig.travelStartFactor;
            const travelStartScroll = Math.max(DEFAULT_STORY_TIMING.clearanceEndScroll, rawTravelStart);
            let travelEndScroll = dockDocTop - viewportHeight * motionConfig.travelEndFactor;
            if (travelEndScroll <= travelStartScroll + DEFAULT_STORY_TIMING.minTravelDistance) {
              travelEndScroll = travelStartScroll + DEFAULT_STORY_TIMING.minTravelDistance;
            }
            next[id] = getTravelProgress(scrollY, travelStartScroll, travelEndScroll);
          } else {
            next[id] = 0;
          }
        }
      }

      setChamberProgress((prev) => {
        let changed = false;
        for (const id of chamberIds) {
          if (
            Math.abs(prev[id] - next[id]) > 0.012 ||
            (next[id] === 0 && prev[id] !== 0) ||
            (next[id] >= 0.99 && prev[id] < 0.99)
          ) {
            changed = true;
            break;
          }
        }
        return changed ? next : prev;
      });
    };

    const handleScroll = () => {
      cancelAnimationFrame(rAFId);
      rAFId = requestAnimationFrame(updateProgress);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll, { passive: true });
    updateProgress();

    return () => {
      cancelAnimationFrame(rAFId);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
    };
  }, [scrollSnapshotRef]);

  const handleExitDirectFocus = () => {
    setSelectedChamber(null);
    setHoveredChamber(null);
  };

  // Direct focus programmatic scroll controller
  const {
    beginFocusNavigation,
    resetNavigation,
  } = useChamberFocusNavigation({
    scrollSnapshotRef,
    onExitDirectFocus: handleExitDirectFocus,
  });

  const handleSelectChamber = (id: ChamberId) => {
    setSelectedChamber(id);
    const elem = chamberSectionRefs[id]?.current;
    if (elem) {
      const sectionTop = elem.getBoundingClientRect().top + window.scrollY;
      const targetTop = Math.max(0, sectionTop - window.innerHeight * 0.22);

      if (isAtHeroTop(window.scrollY)) {
        // Direct Focus Mode initiated from hero
        beginFocusNavigation(id, targetTop, () => {
          elem.focus({ preventScroll: true });
        });
      } else {
        // Mid-page or info card button: semantic selection, standard smooth scroll
        window.scrollTo({ top: targetTop, behavior: 'smooth' });
        window.setTimeout(() => elem.focus({ preventScroll: true }), 500);
      }
    }
  };

  const handleReset = () => {
    setSelectedChamber(null);
    setHoveredChamber(null);
    resetNavigation();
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
      <div ref={heroRef} className="heart-stage">
        {/* Fixed/Full 3D WebGL Canvas Stage */}
        <div className="landing-webgl-container">
          <HeartCanvas>
            <LandingHeartScene
              autoRotate={autoRotate}
              resetToken={resetToken}
              scrollSnapshotRef={scrollSnapshotRef}
            >
              <HeartModel
                bpm={LANDING_BPM}
                heartbeatEnabled={heartbeatEnabled}
                selectedChamber={selectedChamber}
                hoveredChamber={hoveredChamber}
                onSelectChamber={handleSelectChamber}
                onHoverChamber={setHoveredChamber}
                scrollSnapshotRef={scrollSnapshotRef}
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

      {/* Educational Infographic Story Rows Container */}
      <div className="landing-overlay-container">
        <section className="information" aria-label="Heart chamber information">
          <ChamberStoryRow
            chamberId="right-atrium"
            index={1}
            eyebrow="01 · Right side"
            title="Right Atrium"
            description="Receives oxygen-poor blood from the body through the superior and inferior vena cava, then passes it through the tricuspid valve."
            dockRef={chamberDockRefs['right-atrium']}
            cardRef={chamberSectionRefs['right-atrium']}
            onSelectChamber={handleSelectChamber}
            progress={chamberProgress['right-atrium']}
            side="left"
          />

          <ChamberStoryRow
            chamberId="right-ventricle"
            index={2}
            eyebrow="02 · Pulmonary circuit"
            title="Right Ventricle"
            description="Pumps oxygen-poor blood through the pulmonary valve into the pulmonary arteries and toward the lungs."
            dockRef={chamberDockRefs['right-ventricle']}
            cardRef={chamberSectionRefs['right-ventricle']}
            onSelectChamber={handleSelectChamber}
            progress={chamberProgress['right-ventricle']}
            side="right"
          />

          <ChamberStoryRow
            chamberId="left-atrium"
            index={3}
            eyebrow="03 · Left side"
            title="Left Atrium"
            description="Receives oxygen-rich blood returning from the lungs through the pulmonary veins and directs it through the mitral valve."
            dockRef={chamberDockRefs['left-atrium']}
            cardRef={chamberSectionRefs['left-atrium']}
            onSelectChamber={handleSelectChamber}
            progress={chamberProgress['left-atrium']}
            side="left"
          />

          <ChamberStoryRow
            chamberId="left-ventricle"
            index={4}
            eyebrow="04 · Systemic circuit"
            title="Left Ventricle"
            description="The heart’s strongest pumping chamber sends oxygen-rich blood through the aortic valve to the entire body."
            dockRef={chamberDockRefs['left-ventricle']}
            cardRef={chamberSectionRefs['left-ventricle']}
            onSelectChamber={handleSelectChamber}
            progress={chamberProgress['left-ventricle']}
            side="right"
          />
        </section>
      </div>

      <footer className="heart-caption">
        <span>Educational anatomy · Simulated heartbeat (67.2 BPM)</span>
        <a href="/?heartRenderer=legacy">Compare with Legacy Three.js</a>
      </footer>
    </main>
  );
}
