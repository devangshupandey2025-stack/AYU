import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import './LandingPage.css';
import './AboutPage.css';
import { AboutIntroHero } from '../components/about/AboutIntroHero';
import { AboutRemainingSections } from '../components/about/AboutRemainingSections';
import { HeartCanvas } from '../components/heart/HeartCanvas';
import { LandingHeartScene } from '../components/heart/LandingHeartScene';
import { HeartModel } from '../components/heart/HeartModel';
import { CHAMBER_BY_ID, type ChamberId } from '../components/heart/types';
import { useLandingHeartScroll } from '../components/heart/useLandingHeartScroll';
import { useChamberFocusNavigation } from '../components/heart/useChamberFocusNavigation';
import {
  CHAMBER_MOTION_CONFIG,
  DEFAULT_STORY_TIMING,
  HERO_TOP_EPSILON,
  isAtHeroTop,
} from '../components/heart/heartScrollConfig';
import { getTravelProgress, smoothstep } from '../components/heart/heartScrollMath';
import { ChamberStoryRow } from '../components/landing/ChamberStoryRow';
import { HeartbeatIcon } from '../components/ui/HeartbeatIcon';
import { useFeatureScheduler } from '../hooks/useFeatureScheduler';
import { Navbar } from '../components/navigation/Navbar';

// Simulated landing page BPM constant (owned by page, not graphics model)
const LANDING_BPM = 67.2;
export function LandingPage() {
  const location = useLocation();
  // Query parameter comparison toggle: ?heartRenderer=legacy vs default native R3F
  const isLegacy =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('heartRenderer') === 'legacy';

  const { cardFeatures, requestNextFeature } = useFeatureScheduler();
  const [selectedChamber, setSelectedChamber] = useState<ChamberId | null>(null);
  const [hoveredChamber, setHoveredChamber] = useState<ChamberId | null>(null);
  const [heartbeatEnabled, setHeartbeatEnabled] = useState(true);
  const [experienceProgress, setExperienceProgress] = useState(0);
  const [experienceStart, setExperienceStart] = useState(0);
  const [exitProgress, setExitProgress] = useState(0);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  // Hero section ref for story scroll range derivation
  const heroRef = useRef<HTMLElement>(null);
  const experienceRef = useRef<HTMLElement>(null);
  const introHeartDockRef = useRef<HTMLDivElement>(null);
  const exploreStoryRef = useRef<HTMLElement>(null);
  const exploreExitZoneRef = useRef<HTMLDivElement>(null);
  const exploreExitLayoutRef = useRef({ storyBottom: 0, distance: 0 });

  useLayoutEffect(() => {
    const experience = experienceRef.current;
    if (!experience || typeof window === 'undefined') return;

    const measureExperienceStart = () => {
      const rect = experience.getBoundingClientRect();
      setExperienceStart(rect.top + window.scrollY);
    };

    measureExperienceStart();
    const resizeObserver = new ResizeObserver(measureExperienceStart);
    resizeObserver.observe(experience);
    window.addEventListener('resize', measureExperienceStart, { passive: true });
    window.addEventListener('orientationchange', measureExperienceStart, { passive: true });
    void document.fonts?.ready.then(measureExperienceStart);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', measureExperienceStart);
      window.removeEventListener('orientationchange', measureExperienceStart);
    };
  }, []);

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

  useLayoutEffect(() => {
    const requestedBehavior = (location.state as {
      homeSectionScrollBehavior?: ScrollBehavior;
    } | null)?.homeSectionScrollBehavior;
    const navigationEntry = window.performance
      .getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const isPlainHomepageReload =
      location.hash === '' && navigationEntry?.type === 'reload';
    const destinationId =
      location.hash === '#explore'
        ? 'explore'
        : location.hash === '#about' ||
            location.hash === '#experience' ||
            (location.hash === '' && (isPlainHomepageReload || requestedBehavior))
          ? 'experience'
          : null;
    if (!destinationId) return;

    let secondFrameId = 0;
    const previousScrollRestoration = window.history.scrollRestoration;
    if (isPlainHomepageReload) {
      window.history.scrollRestoration = 'manual';
      window.scrollTo({ top: 0, behavior: 'auto' });
    }

    const firstFrameId = window.requestAnimationFrame(() => {
      secondFrameId = window.requestAnimationFrame(() => {
        const target = document.getElementById(destinationId);
        if (!target) return;

        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const targetDocumentTop = target.getBoundingClientRect().top + window.scrollY;
        window.scrollTo({
          top: Math.ceil(targetDocumentTop),
          behavior: requestedBehavior === 'smooth' && !reduceMotion ? 'smooth' : 'auto',
        });
        target.focus({ preventScroll: true });
      });
    });

    return () => {
      window.cancelAnimationFrame(firstFrameId);
      window.cancelAnimationFrame(secondFrameId);
      if (isPlainHomepageReload) {
        window.history.scrollRestoration = previousScrollRestoration;
      }
    };
  }, [location.hash, location.key, location.state]);

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;

    const measureExploreExit = () => {
      const story = exploreStoryRef.current;
      const exitZone = exploreExitZoneRef.current;
      if (!story || !exitZone) return;

      const storyRect = story.getBoundingClientRect();
      const exitRect = exitZone.getBoundingClientRect();
      exploreExitLayoutRef.current = {
        storyBottom: storyRect.bottom + window.scrollY,
        distance: exitRect.height,
      };
    };

    measureExploreExit();
    const resizeObserver = new ResizeObserver(measureExploreExit);
    if (exploreStoryRef.current) resizeObserver.observe(exploreStoryRef.current);
    if (exploreExitZoneRef.current) resizeObserver.observe(exploreExitZoneRef.current);
    window.addEventListener('resize', measureExploreExit, { passive: true });
    window.addEventListener('orientationchange', measureExploreExit, { passive: true });
    void document.fonts?.ready.then(measureExploreExit);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', measureExploreExit);
      window.removeEventListener('orientationchange', measureExploreExit);
    };
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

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
      const exploreOffset = isReady ? snap.hero.documentTop : 0;
      const experienceDistance = Math.max(1, exploreOffset - experienceStart);
      const rawExperienceProgress = isReady
        ? Math.min(1, Math.max(0, (scrollY - experienceStart) / experienceDistance))
        : 0;
      const nextExperienceProgress =
        rawExperienceProgress >= 0.999 || (isReady && scrollY >= exploreOffset - HERO_TOP_EPSILON)
          ? 1
          : smoothstep(0, 1, rawExperienceProgress);
      setExperienceProgress(nextExperienceProgress);

      const exitLayout = exploreExitLayoutRef.current;
      if (exitLayout.storyBottom > 0 && exitLayout.distance > 0) {
        const exitStart = exitLayout.storyBottom - viewportHeight;
        const rawExitProgress = Math.min(
          1,
          Math.max(0, (scrollY - exitStart) / exitLayout.distance)
        );
        setExitProgress(
          prefersReducedMotion
            ? rawExitProgress >= 0.5
              ? 1
              : 0
            : smoothstep(0, 1, rawExitProgress)
        );
      }

      if (!isReady || isAtHeroTop(scrollY, exploreOffset)) {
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
            const travelStartScroll = Math.max(
              exploreOffset + DEFAULT_STORY_TIMING.clearanceEndScroll,
              rawTravelStart
            );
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
  }, [experienceStart, prefersReducedMotion, scrollSnapshotRef]);

  useEffect(() => {
    if (experienceProgress >= 0.999 && exitProgress <= 0) return;
    setSelectedChamber(null);
    setHoveredChamber(null);
  }, [exitProgress, experienceProgress]);

  const handleExitDirectFocus = () => {
    setSelectedChamber(null);
    setHoveredChamber(null);
  };

  // Direct focus programmatic scroll controller
  const { beginFocusNavigation } = useChamberFocusNavigation({
    scrollSnapshotRef,
    onExitDirectFocus: handleExitDirectFocus,
  });

  const handleSelectChamber = (id: ChamberId) => {
    if (exitProgress > 0) return;
    setSelectedChamber(id);
    const elem = chamberSectionRefs[id]?.current;
    if (elem) {
      const sectionTop = elem.getBoundingClientRect().top + window.scrollY;
      const targetTop = Math.max(0, sectionTop - window.innerHeight * 0.22);

      const exploreOffset = scrollSnapshotRef.current.ready
        ? scrollSnapshotRef.current.hero.documentTop
        : 0;

      if (isAtHeroTop(window.scrollY, exploreOffset)) {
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
        <p className="legacy-caption">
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
  const isReady = scrollSnapshotRef.current.ready;
  const exploreOffset = isReady ? scrollSnapshotRef.current.hero.documentTop : 0;
  const currentScrollY = typeof window !== 'undefined' ? window.scrollY : 0;
  const presentationComplete =
    experienceProgress >= 0.999 ||
    (isReady && currentScrollY >= exploreOffset - HERO_TOP_EPSILON);
  const exitStarted = exitProgress > 0;
  const exitComplete = exitProgress >= 1;
  const exploreInteractive = presentationComplete && !exitStarted;
  const controlsOpacity = smoothstep(0.7, 1, experienceProgress) * (1 - exitProgress);

  return (
    <main id="main-content" className="landing-page" tabIndex={-1}>
      <Navbar />

      <section
        id="experience"
        ref={experienceRef}
        className="landing-experience"
        tabIndex={-1}
      >
        <div id="about" className="about-page landing-about-intro" tabIndex={-1}>
          <AboutIntroHero heartDockRef={introHeartDockRef} />
        </div>

        {/* Measured canonical anchor within the continuous OccluSense experience. */}
        <section
          id="explore"
          ref={heroRef}
          className="heart-stage"
          aria-labelledby="explore-title"
          tabIndex={-1}
        >
        <h2 id="explore-title" className="sr-only">Explore the anatomical heart</h2>

        {/* Fixed/Full 3D WebGL Canvas Stage */}
        <div
          className={`landing-webgl-container${exploreInteractive ? '' : ' is-presentation-locked'}${exitComplete ? ' is-exit-complete' : ''}`}
          style={{ opacity: 1 - exitProgress }}
        >
          <HeartCanvas>
            <LandingHeartScene
              scrollSnapshotRef={scrollSnapshotRef}
              introHeartDockRef={introHeartDockRef}
              experienceProgress={experienceProgress}
              experienceStart={experienceStart}
              exploreInteractive={exploreInteractive}
            >
              <HeartModel
                bpm={LANDING_BPM}
                heartbeatEnabled={heartbeatEnabled}
                selectedChamber={exploreInteractive ? selectedChamber : null}
                hoveredChamber={exploreInteractive ? hoveredChamber : null}
                onSelectChamber={exploreInteractive ? handleSelectChamber : undefined}
                onHoverChamber={exploreInteractive ? setHoveredChamber : undefined}
                scrollSnapshotRef={scrollSnapshotRef}
              />
            </LandingHeartScene>
          </HeartCanvas>
        </div>

        {/* Heart Controls Overlay */}
        <section
          className={`heart-controls${exploreInteractive ? '' : ' is-presentation-locked'}`}
          aria-label="Heart model controls"
          aria-hidden={!exploreInteractive}
          style={{ opacity: controlsOpacity }}
        >
          <h2 id="hero-title" className="sr-only">Heart Model Controls</h2>
          <div className="scene-controls">
            <button
              type="button"
              id="toggle-heartbeat"
              aria-pressed={heartbeatEnabled}
              disabled={!exploreInteractive}
              onClick={handleToggleHeartbeat}
            >
              <HeartbeatIcon enabled={heartbeatEnabled} />
              <span>Heartbeat</span>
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
        </section>
      </section>

      {/* Educational Infographic Story Rows Container */}
      <div className="landing-overlay-container">
        <section
          ref={exploreStoryRef}
          className="information"
          aria-label="CardioSentinel core capabilities"
        >
          <ChamberStoryRow
            chamberId="right-atrium"
            index={1}
            cardIndex={0}
            feature={cardFeatures[0]}
            onCycleComplete={() => requestNextFeature(0)}
            dockRef={chamberDockRefs['right-atrium']}
            cardRef={chamberSectionRefs['right-atrium']}
            onSelectChamber={handleSelectChamber}
            progress={chamberProgress['right-atrium']}
            side="left"
          />

          <ChamberStoryRow
            chamberId="right-ventricle"
            index={2}
            cardIndex={1}
            feature={cardFeatures[1]}
            onCycleComplete={() => requestNextFeature(1)}
            dockRef={chamberDockRefs['right-ventricle']}
            cardRef={chamberSectionRefs['right-ventricle']}
            onSelectChamber={handleSelectChamber}
            progress={chamberProgress['right-ventricle']}
            side="right"
          />

          <ChamberStoryRow
            chamberId="left-atrium"
            index={3}
            cardIndex={2}
            feature={cardFeatures[2]}
            onCycleComplete={() => requestNextFeature(2)}
            dockRef={chamberDockRefs['left-atrium']}
            cardRef={chamberSectionRefs['left-atrium']}
            onSelectChamber={handleSelectChamber}
            progress={chamberProgress['left-atrium']}
            side="left"
          />

          <ChamberStoryRow
            chamberId="left-ventricle"
            index={4}
            cardIndex={3}
            feature={cardFeatures[3]}
            onCycleComplete={() => requestNextFeature(3)}
            dockRef={chamberDockRefs['left-ventricle']}
            cardRef={chamberSectionRefs['left-ventricle']}
            onSelectChamber={handleSelectChamber}
            progress={chamberProgress['left-ventricle']}
            side="right"
          />
        </section>
      </div>

      <div ref={exploreExitZoneRef} className="explore-exit-zone" aria-hidden="true" />

      <div className="landing-about-remaining">
        <AboutRemainingSections />
      </div>
    </main>
  );
}
