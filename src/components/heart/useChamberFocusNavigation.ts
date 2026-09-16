import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChamberId, HeartNavigationMode } from './types';
import { HERO_TOP_EPSILON, isAtHeroTop, type LandingScrollSnapshot } from './heartScrollConfig';
import { easeInOutCubic } from './heartScrollMath';

interface UseChamberFocusNavigationProps {
  scrollSnapshotRef: React.RefObject<LandingScrollSnapshot>;
  onExitDirectFocus?: () => void;
}

export function useChamberFocusNavigation({
  scrollSnapshotRef,
  onExitDirectFocus,
}: UseChamberFocusNavigationProps) {
  const [navigationMode, setNavigationMode] = useState<HeartNavigationMode>('natural-scroll');
  const [focusedChamber, setFocusedChamber] = useState<ChamberId | null>(null);

  const focusStartScrollY = useRef<number>(0);
  const focusTargetScrollY = useRef<number>(0);
  const programmaticScrollActive = useRef<boolean>(false);
  const rafId = useRef<number | null>(null);
  const interruptionListenersAttached = useRef<boolean>(false);

  // Sync snapshot ref synchronously
  const syncSnapshot = useCallback(
    (mode: HeartNavigationMode, chamber: ChamberId | null, startY: number, targetY: number) => {
      if (scrollSnapshotRef.current) {
        scrollSnapshotRef.current.navigationMode = mode;
        scrollSnapshotRef.current.focusedChamber = chamber;
        scrollSnapshotRef.current.focusStartScrollY = startY;
        scrollSnapshotRef.current.focusTargetScrollY = targetY;
      }
    },
    [scrollSnapshotRef]
  );

  const removeInterruptionListeners = useCallback(() => {
    if (!interruptionListenersAttached.current) return;
    window.removeEventListener('wheel', handleInterruption);
    window.removeEventListener('touchmove', handleInterruption);
    window.removeEventListener('keydown', handleKeyInterruption);
    interruptionListenersAttached.current = false;
  }, []);

  const handleInterruption = useCallback(() => {
    if (programmaticScrollActive.current) {
      programmaticScrollActive.current = false;
      if (rafId.current !== null) {
        cancelAnimationFrame(rafId.current);
        rafId.current = null;
      }
      removeInterruptionListeners();
    }
  }, [removeInterruptionListeners]);

  const handleKeyInterruption = useCallback(
    (e: KeyboardEvent) => {
      const scrollKeys = [
        'ArrowDown',
        'ArrowUp',
        'PageDown',
        'PageUp',
        'Space',
        'Home',
        'End',
      ];
      if (scrollKeys.includes(e.code) || scrollKeys.includes(e.key)) {
        handleInterruption();
      }
    },
    [handleInterruption]
  );

  const attachInterruptionListeners = useCallback(() => {
    if (interruptionListenersAttached.current) return;
    // Delay attaching slightly so initiating click/key does not cancel scroll
    window.setTimeout(() => {
      if (programmaticScrollActive.current) {
        window.addEventListener('wheel', handleInterruption, { passive: true });
        window.addEventListener('touchmove', handleInterruption, { passive: true });
        window.addEventListener('keydown', handleKeyInterruption, { passive: true });
        interruptionListenersAttached.current = true;
      }
    }, 50);
  }, [handleInterruption, handleKeyInterruption]);

  const cancelFocusNavigation = useCallback(() => {
    programmaticScrollActive.current = false;
    if (rafId.current !== null) {
      cancelAnimationFrame(rafId.current);
      rafId.current = null;
    }
    removeInterruptionListeners();
  }, [removeInterruptionListeners]);

  const beginFocusNavigation = useCallback(
    (chamberId: ChamberId, targetScrollY: number, onComplete?: () => void) => {
      cancelFocusNavigation();

      const startY = window.scrollY;
      const distance = Math.abs(targetScrollY - startY);

      // Duration: scaled by distance, clamped between 1200ms and 2200ms
      const duration = Math.min(2200, Math.max(1200, 1000 + distance * 0.45));
      const startTime = performance.now();

      // Reduced motion: jump immediately
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      if (prefersReducedMotion) {
        window.scrollTo(0, targetScrollY);
        syncSnapshot('direct-focus', chamberId, startY, targetScrollY);
        setNavigationMode('direct-focus');
        setFocusedChamber(chamberId);
        onComplete?.();
        return;
      }

      focusStartScrollY.current = startY;
      focusTargetScrollY.current = targetScrollY;
      programmaticScrollActive.current = true;

      syncSnapshot('direct-focus', chamberId, startY, targetScrollY);
      setNavigationMode('direct-focus');
      setFocusedChamber(chamberId);

      attachInterruptionListeners();

      const step = (now: number) => {
        if (!programmaticScrollActive.current) return;

        const elapsed = now - startTime;
        const progress = Math.min(1.0, elapsed / duration);
        const easedProgress = easeInOutCubic(progress);
        const currentY = startY + (targetScrollY - startY) * easedProgress;

        window.scrollTo(0, currentY);

        if (progress < 1.0) {
          rafId.current = requestAnimationFrame(step);
        } else {
          programmaticScrollActive.current = false;
          rafId.current = null;
          removeInterruptionListeners();
          onComplete?.();
        }
      };

      rafId.current = requestAnimationFrame(step);
    },
    [cancelFocusNavigation, syncSnapshot, attachInterruptionListeners, removeInterruptionListeners]
  );

  const resetNavigation = useCallback(
    (onComplete?: () => void) => {
      cancelFocusNavigation();

      const currentMode = scrollSnapshotRef.current?.navigationMode ?? navigationMode;
      const currentChamber = scrollSnapshotRef.current?.focusedChamber ?? focusedChamber;
      const exploreOffset = scrollSnapshotRef.current?.ready
        ? scrollSnapshotRef.current.hero.documentTop
        : 0;

      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      if (prefersReducedMotion) {
        window.scrollTo(0, exploreOffset);
        syncSnapshot('natural-scroll', null, exploreOffset, exploreOffset);
        setNavigationMode('natural-scroll');
        setFocusedChamber(null);
        onExitDirectFocus?.();
        onComplete?.();
        return;
      }

      if (currentMode === 'direct-focus' && currentChamber) {
        // Direct-focus reset: keep direct-focus active while returning to the Explore hero
        const startY = window.scrollY;
        const targetScrollY = exploreOffset;
        const distance = Math.abs(targetScrollY - startY);
        const duration = Math.min(1800, Math.max(900, 800 + distance * 0.35));
        const startTime = performance.now();

        focusStartScrollY.current = startY;
        focusTargetScrollY.current = targetScrollY;
        programmaticScrollActive.current = true;

        syncSnapshot('direct-focus', currentChamber, startY, targetScrollY);
        attachInterruptionListeners();

        const step = (now: number) => {
          if (!programmaticScrollActive.current) return;

          const elapsed = now - startTime;
          const progress = Math.min(1.0, elapsed / duration);
          const easedProgress = easeInOutCubic(progress);
          const currentY = startY + (targetScrollY - startY) * easedProgress;

          window.scrollTo(0, currentY);

          if (progress < 1.0 && currentY > exploreOffset + HERO_TOP_EPSILON) {
            rafId.current = requestAnimationFrame(step);
          } else {
            window.scrollTo(0, exploreOffset);
            programmaticScrollActive.current = false;
            rafId.current = null;
            removeInterruptionListeners();
            syncSnapshot('natural-scroll', null, exploreOffset, exploreOffset);
            setNavigationMode('natural-scroll');
            setFocusedChamber(null);
            onExitDirectFocus?.();
            onComplete?.();
          }
        };

        rafId.current = requestAnimationFrame(step);
      } else {
        // Natural-scroll reset: standard smooth scroll to the Explore hero
        window.scrollTo({ top: exploreOffset, behavior: 'smooth' });
        syncSnapshot('natural-scroll', null, exploreOffset, exploreOffset);
        setNavigationMode('natural-scroll');
        setFocusedChamber(null);
        onComplete?.();
      }
    },
    [
      cancelFocusNavigation,
      navigationMode,
      focusedChamber,
      scrollSnapshotRef,
      syncSnapshot,
      attachInterruptionListeners,
      removeInterruptionListeners,
      onExitDirectFocus,
    ]
  );

  // Monitor return to hero top via passive scroll to reset direct-focus mode
  useEffect(() => {
    const handlePassiveScroll = () => {
      const scrollY = window.scrollY;
      const exploreOffset = scrollSnapshotRef.current?.ready
        ? scrollSnapshotRef.current.hero.documentTop
        : 0;
      if (isAtHeroTop(scrollY, exploreOffset)) {
        if (!programmaticScrollActive.current) {
          if (scrollSnapshotRef.current?.navigationMode === 'direct-focus') {
            const startY = scrollSnapshotRef.current.focusStartScrollY;
            const targetY = scrollSnapshotRef.current.focusTargetScrollY;
            const progress =
              targetY > startY ? Math.max(0, (scrollY - startY) / (targetY - startY)) : 0;
            // Only exit direct-focus mode once scroll is at hero and direct-focus progress has returned to 0
            if (progress <= 0.01) {
              syncSnapshot('natural-scroll', null, 0, 0);
              setNavigationMode('natural-scroll');
              setFocusedChamber(null);
              onExitDirectFocus?.();
            }
          }
        }
      }
    };

    window.addEventListener('scroll', handlePassiveScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handlePassiveScroll);
    };
  }, [scrollSnapshotRef, syncSnapshot, onExitDirectFocus]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cancelFocusNavigation();
    };
  }, [cancelFocusNavigation]);

  return {
    navigationMode,
    focusedChamber,
    focusStartScrollY,
    focusTargetScrollY,
    beginFocusNavigation,
    cancelFocusNavigation,
    resetNavigation,
  };
}
