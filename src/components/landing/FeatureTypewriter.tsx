import { useState, useEffect, useRef } from 'react';
import type { CardioSentinelFeature } from '../../data/cardioSentinelFeatures';

export interface FeatureTypewriterProps {
  feature: CardioSentinelFeature;
  cardIndex: number;
  onCycleComplete: () => void;
  cardElementRef?: React.RefObject<HTMLElement | null>;
}

export type TypewriterPhase =
  | 'idle'              // Dormant before scroll activation
  | 'typing-title'      // Title types character-by-character
  | 'tagline-in'        // Tagline fades in softly
  | 'desc-in'           // Description fades in shortly after tagline
  | 'holding'           // Full feature displayed, cursor blinks at end of title
  | 'support-out'       // Tagline and description fade out (title remains!)
  | 'deleting-title'    // Title deletes character-by-character
  | 'requesting-next';  // Blank title, brief beat, request next feature

// Authoritative 5-second total feature cycle budget & safety floor
export const FEATURE_TOTAL_DURATION = 5000;
export const MIN_HOLD_DURATION = 1000;

// Timing configuration
const TIMING = {
  // Pause after title completes before tagline fades in
  pauseAfterTitle: 100,

  // Stagger between tagline fade-in and description fade-in
  supportStagger: 100,

  // Time allowed for description fade-in to settle before hold begins
  descSettleTime: 250,

  // Duration for supporting content (tagline, desc) to fade out before title deletion
  supportFadeOutDuration: 250,

  // Average backspace deletion delay per character (used to budget exit phase)
  avgDeleteDelay: 18,

  // Pause after full title deletion before requesting next feature
  betweenFeatures: 100,

  // Hover leave grace period before resuming
  resumeGrace: 600,
};

/**
 * Natural human typing delay calculator for the italic serif display title
 */
function getTitleTypingDelay(char: string): number {
  if (char === ' ') return 25;
  if (char === '.' || char === '!' || char === '?') return 130;
  if (char === ',' || char === ':' || char === '-' || char === ';') return 85;
  // Base ~40ms with +/- 7ms jitter (33–47ms)
  return Math.floor(40 + (Math.random() * 14 - 7));
}

/**
 * Title backspace deletion speed (~18ms per character)
 */
function getTitleDeletingDelay(): number {
  return Math.floor(18 + (Math.random() * 4 - 2));
}

export function FeatureTypewriter({
  feature,
  cardIndex,
  onCycleComplete,
  cardElementRef,
}: FeatureTypewriterProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  // Prefers-reduced-motion detection
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mediaQuery.matches);
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, []);

  // Scroll visibility & activation state
  const [hasActivated, setHasActivated] = useState(false);
  const isVisibleRef = useRef(false);
  const hasActivatedRef = useRef(false);

  // State machine phase & title counter (ONLY title uses character index)
  const [phase, setPhase] = useState<TypewriterPhase>('idle');
  const [titleCount, setTitleCount] = useState(0);

  // Visibility states for supporting elements (simple fades)
  const [isTaglineVisible, setIsTaglineVisible] = useState(false);
  const [isDescVisible, setIsDescVisible] = useState(false);
  const [reducedMotionFadingOut, setReducedMotionFadingOut] = useState(false);

  // User interaction & pause state refs
  const isHoveredRef = useRef(false);
  const isFocusedRef = useRef(false);
  const isDocumentHiddenRef = useRef(false);
  const hoverResumeTimerRef = useRef<number | null>(null);

  // Active cycle timing instrumentation
  const cycleStartTimeRef = useRef<number>(0);
  const lastActiveTimestampRef = useRef<number>(performance.now());

  // Cycle completion callback ref to guard against stale closures
  const onCycleCompleteRef = useRef(onCycleComplete);
  onCycleCompleteRef.current = onCycleComplete;

  // Track current feature to detect feature assignment changes
  const activeFeatureIdRef = useRef(feature.id);

  // 1. IntersectionObserver for scroll activation (threshold: 0.35) and offscreen pausing
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      setHasActivated(true);
      hasActivatedRef.current = true;
      isVisibleRef.current = true;
      return;
    }

    const target = cardElementRef?.current || containerRef.current;
    if (!target) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
            if (!hasActivatedRef.current) {
              setHasActivated(true);
              hasActivatedRef.current = true;
            }
            isVisibleRef.current = true;
          } else if (!entry.isIntersecting || entry.intersectionRatio <= 0.05) {
            isVisibleRef.current = false;
          }
        }
      },
      {
        threshold: [0, 0.05, 0.35, 0.5],
      }
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [cardElementRef]);

  // 2. Tab visibility listener
  useEffect(() => {
    const handleVisibilityChange = () => {
      isDocumentHiddenRef.current = document.hidden;
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  // 3. Initial scroll activation trigger -> starts title typing directly
  useEffect(() => {
    if (hasActivated && phase === 'idle') {
      cycleStartTimeRef.current = performance.now();
      lastActiveTimestampRef.current = performance.now();
      setPhase('typing-title');
    }
  }, [hasActivated, phase]);

  // 4. Handle new feature assignment (feature.id change)
  useEffect(() => {
    if (activeFeatureIdRef.current !== feature.id) {
      activeFeatureIdRef.current = feature.id;
      // Reset buffers cleanly
      setTitleCount(0);
      setIsTaglineVisible(false);
      setIsDescVisible(false);
      setReducedMotionFadingOut(false);
      // If already activated, begin next cycle with title typing
      if (hasActivatedRef.current) {
        cycleStartTimeRef.current = performance.now();
        lastActiveTimestampRef.current = performance.now();
        setPhase('typing-title');
      }
    }
  }, [feature.id]);

  // 5. Reduced-motion lifecycle: instant display + crossfade rotation (5s total)
  useEffect(() => {
    if (!prefersReducedMotion || !hasActivated) return;

    setTitleCount(feature.title.length);
    setIsTaglineVisible(true);
    setIsDescVisible(true);
    setReducedMotionFadingOut(false);

    let timer: number | null = null;
    // In reduced motion, 300ms fade in, 4300ms hold, 300ms fade out, 100ms gap = 5000ms total
    const reducedMotionHold = FEATURE_TOTAL_DURATION - 700;

    timer = window.setTimeout(() => {
      if (!isVisibleRef.current || isHoveredRef.current || isFocusedRef.current || isDocumentHiddenRef.current) {
        return;
      }
      setReducedMotionFadingOut(true);
      window.setTimeout(() => {
        onCycleCompleteRef.current();
      }, 300);
    }, reducedMotionHold);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [feature.id, prefersReducedMotion, hasActivated]);

  // 6. Primary State Machine Driver for normal motion
  useEffect(() => {
    if (prefersReducedMotion || !hasActivated || phase === 'idle') return;

    let timer: number | null = null;

    const tick = () => {
      const now = performance.now();

      // Pause check: offscreen or tab hidden
      if (!isVisibleRef.current || isDocumentHiddenRef.current) {
        if (cycleStartTimeRef.current > 0) {
          cycleStartTimeRef.current += (now - lastActiveTimestampRef.current);
        }
        lastActiveTimestampRef.current = now;
        timer = window.setTimeout(tick, 150);
        return;
      }

      lastActiveTimestampRef.current = now;

      switch (phase) {
        case 'typing-title': {
          if (cycleStartTimeRef.current === 0) {
            cycleStartTimeRef.current = performance.now();
          }
          if (titleCount < feature.title.length) {
            const nextChar = feature.title[titleCount];
            const delay = getTitleTypingDelay(nextChar);
            timer = window.setTimeout(() => {
              setTitleCount((prev) => prev + 1);
            }, delay);
          } else {
            // Title complete: pause briefly before revealing tagline
            timer = window.setTimeout(() => {
              setPhase('tagline-in');
            }, TIMING.pauseAfterTitle);
          }
          break;
        }

        case 'tagline-in': {
          setIsTaglineVisible(true);
          timer = window.setTimeout(() => {
            setPhase('desc-in');
          }, TIMING.supportStagger);
          break;
        }

        case 'desc-in': {
          setIsDescVisible(true);
          timer = window.setTimeout(() => {
            setPhase('holding');
          }, TIMING.descSettleTime);
          break;
        }

        case 'holding': {
          // If hovered or focused, hold indefinitely (user intentional read override)
          if (isHoveredRef.current || isFocusedRef.current) {
            timer = window.setTimeout(tick, 200);
            return;
          }

          // Calculate dynamic hold duration from remaining 5-second budget
          const elapsed = cycleStartTimeRef.current > 0 ? now - cycleStartTimeRef.current : 0;
          const estimatedDeleteDuration = feature.title.length * TIMING.avgDeleteDelay;
          const exitBudget = TIMING.supportFadeOutDuration + estimatedDeleteDuration + TIMING.betweenFeatures;
          const remainingBudget = FEATURE_TOTAL_DURATION - elapsed;
          const targetHold = remainingBudget - exitBudget;
          const holdTime = Math.max(MIN_HOLD_DURATION, Math.round(targetHold));

          timer = window.setTimeout(() => {
            // Recheck hover before fading out support
            if (isHoveredRef.current || isFocusedRef.current) {
              timer = window.setTimeout(tick, 200);
              return;
            }
            setPhase('support-out');
          }, holdTime);
          break;
        }

        case 'support-out': {
          // Fade out supporting text; TITLE REMAINS FULLY VISIBLE!
          setIsTaglineVisible(false);
          setIsDescVisible(false);

          timer = window.setTimeout(() => {
            setPhase('deleting-title');
          }, TIMING.supportFadeOutDuration);
          break;
        }

        case 'deleting-title': {
          if (titleCount > 0) {
            const delay = getTitleDeletingDelay();
            timer = window.setTimeout(() => {
              setTitleCount((prev) => prev - 1);
            }, delay);
          } else {
            if (import.meta.env.DEV && cycleStartTimeRef.current > 0) {
              const totalDuration = Math.round(performance.now() - cycleStartTimeRef.current);
              console.log(
                `[CardioSentinel Typewriter] Card ${cardIndex + 1} | "${feature.title}" (${feature.title.length} chars) cycle: ${totalDuration}ms (target: ${FEATURE_TOTAL_DURATION}ms)`
              );
            }
            setPhase('requesting-next');
          }
          break;
        }

        case 'requesting-next': {
          // Title is now blank (""), cursor rests at title origin
          timer = window.setTimeout(() => {
            onCycleCompleteRef.current();
          }, TIMING.betweenFeatures);
          break;
        }
      }
    };

    tick();

    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [
    phase,
    titleCount,
    feature.title,
    cardIndex,
    hasActivated,
    prefersReducedMotion,
  ]);

  // Hover handlers with grace period
  const handleMouseEnter = () => {
    if (hoverResumeTimerRef.current !== null) {
      window.clearTimeout(hoverResumeTimerRef.current);
      hoverResumeTimerRef.current = null;
    }
    isHoveredRef.current = true;
  };

  const handleMouseLeave = () => {
    if (hoverResumeTimerRef.current !== null) {
      window.clearTimeout(hoverResumeTimerRef.current);
    }
    hoverResumeTimerRef.current = window.setTimeout(() => {
      isHoveredRef.current = false;
      hoverResumeTimerRef.current = null;
    }, TIMING.resumeGrace);
  };

  const handleFocus = () => {
    isFocusedRef.current = true;
  };

  const handleBlur = () => {
    isFocusedRef.current = false;
  };

  // Substring display for character-level typing and backspacing of TITLE ONLY
  const displayedTitle = prefersReducedMotion
    ? feature.title
    : feature.title.slice(0, titleCount);

  // Single dynamic cursor belongs strictly to the feature title
  const isHolding = phase === 'holding';
  const showCursorOnTitle =
    !prefersReducedMotion &&
    hasActivated &&
    (phase === 'typing-title' ||
      phase === 'tagline-in' ||
      phase === 'desc-in' ||
      phase === 'holding' ||
      phase === 'support-out' ||
      phase === 'deleting-title' ||
      phase === 'requesting-next');

  const cursorElement = (
    <span
      className={`typewriter-cursor ${isHolding ? 'is-blinking' : 'is-solid'}`}
      aria-hidden="true"
    />
  );

  return (
    <div
      ref={containerRef}
      className={`feature-typewriter-container ${
        reducedMotionFadingOut ? 'is-fading-out' : 'is-fading-in'
      }`}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      {/* Accessible screen reader live mirror */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        <h3>{feature.title}</h3>
        <p>{feature.tagline}</p>
        <p>{feature.description}</p>
      </div>

      {/* Visual presentation */}
      <div className="feature-content-area" aria-hidden="true">
        {/* Feature Title: Italic editorial serif display font + character typing/deleting */}
        <h2 className="feature-typewriter-title">
          {displayedTitle}
          {showCursorOnTitle && cursorElement}
        </h2>

        {/* Tagline: Modern clean sans-serif + soft fade in/out */}
        <p
          className={`feature-typewriter-tagline ${
            isTaglineVisible ? 'is-visible' : 'is-hidden'
          }`}
        >
          {feature.tagline}
        </p>

        {/* Description: Modern clean sans-serif + soft fade in/out */}
        <p
          className={`feature-typewriter-description ${
            isDescVisible ? 'is-visible' : 'is-hidden'
          }`}
        >
          {feature.description}
        </p>
      </div>
    </div>
  );
}
