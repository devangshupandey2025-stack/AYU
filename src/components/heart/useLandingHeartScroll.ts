import { useLayoutEffect, useRef } from 'react';
import type { ChamberId } from './types';
import type { LandingScrollSnapshot } from './heartScrollConfig';

interface UseLandingHeartScrollProps {
  heroRef: React.RefObject<HTMLElement | null>;
  cardRefs: Record<ChamberId, React.RefObject<HTMLElement | null>>;
  dockRefs?: Record<ChamberId, React.RefObject<HTMLElement | null>>;
}

export function useLandingHeartScroll({
  heroRef,
  cardRefs,
  dockRefs,
}: UseLandingHeartScrollProps) {
  const snapshotRef = useRef<LandingScrollSnapshot>({
    ready: false,
    scrollY: 0,
    scrollX: 0,
    viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1280,
    viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 800,
    hero: { documentTop: 0, documentLeft: 0, width: 0, height: 0 },
    cards: {
      'right-atrium': { documentTop: 0, documentLeft: 0, width: 0, height: 0 },
      'right-ventricle': { documentTop: 0, documentLeft: 0, width: 0, height: 0 },
      'left-atrium': { documentTop: 0, documentLeft: 0, width: 0, height: 0 },
      'left-ventricle': { documentTop: 0, documentLeft: 0, width: 0, height: 0 },
    },
    docks: {
      'right-atrium': { documentTop: 0, documentLeft: 0, width: 0, height: 0 },
      'right-ventricle': { documentTop: 0, documentLeft: 0, width: 0, height: 0 },
      'left-atrium': { documentTop: 0, documentLeft: 0, width: 0, height: 0 },
      'left-ventricle': { documentTop: 0, documentLeft: 0, width: 0, height: 0 },
    },
    navigationMode: 'natural-scroll',
    focusedChamber: null,
    focusStartScrollY: 0,
    focusTargetScrollY: 0,
  });

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;

    const measureLayout = () => {
      const currentScrollY = window.scrollY;
      const currentScrollX = window.scrollX;
      const snap = snapshotRef.current;

      snap.scrollY = currentScrollY;
      snap.scrollX = currentScrollX;
      snap.viewportWidth = window.innerWidth;
      snap.viewportHeight = window.innerHeight;

      if (heroRef.current) {
        const rect = heroRef.current.getBoundingClientRect();
        snap.hero.documentTop = rect.top + currentScrollY;
        snap.hero.documentLeft = rect.left + currentScrollX;
        snap.hero.width = rect.width;
        snap.hero.height = rect.height;
      }

      const chamberIds: ChamberId[] = [
        'right-atrium',
        'right-ventricle',
        'left-atrium',
        'left-ventricle',
      ];

      for (const id of chamberIds) {
        // Measure info card
        const cardEl = cardRefs[id]?.current;
        if (cardEl) {
          const rect = cardEl.getBoundingClientRect();
          snap.cards[id].documentTop = rect.top + currentScrollY;
          snap.cards[id].documentLeft = rect.left + currentScrollX;
          snap.cards[id].width = rect.width;
          snap.cards[id].height = rect.height;
        }

        // Measure chamber dock (fallback to card if dock not mounted yet)
        const dockEl = dockRefs?.[id]?.current;
        if (dockEl) {
          const rect = dockEl.getBoundingClientRect();
          snap.docks[id].documentTop = rect.top + currentScrollY;
          snap.docks[id].documentLeft = rect.left + currentScrollX;
          snap.docks[id].width = rect.width;
          snap.docks[id].height = rect.height;
        } else if (cardEl) {
          snap.docks[id] = { ...snap.cards[id] };
        }
      }

      snap.ready = true;
    };

    // Initial synchronous measurement before paint
    measureLayout();

    // Fast-follow measurement on next tick and font load to guarantee accuracy
    const rAFId = window.requestAnimationFrame(measureLayout);
    if ('fonts' in document && document.fonts?.ready) {
      document.fonts.ready.then(measureLayout).catch(() => {});
    }

    // ResizeObserver for element-level changes
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        measureLayout();
      });

      if (heroRef.current) {
        resizeObserver.observe(heroRef.current);
      }
      for (const ref of Object.values(cardRefs)) {
        if (ref.current) {
          resizeObserver.observe(ref.current);
        }
      }
      if (dockRefs) {
        for (const ref of Object.values(dockRefs)) {
          if (ref.current) {
            resizeObserver.observe(ref.current);
          }
        }
      }
    }

    // Window event listeners
    const handleWindowResize = () => {
      measureLayout();
    };

    const handlePassiveScroll = () => {
      snapshotRef.current.scrollY = window.scrollY;
      snapshotRef.current.scrollX = window.scrollX;
    };

    window.addEventListener('resize', handleWindowResize, { passive: true });
    window.addEventListener('orientationchange', handleWindowResize, { passive: true });
    window.addEventListener('scroll', handlePassiveScroll, { passive: true });

    return () => {
      window.cancelAnimationFrame(rAFId);
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      window.removeEventListener('resize', handleWindowResize);
      window.removeEventListener('orientationchange', handleWindowResize);
      window.removeEventListener('scroll', handlePassiveScroll);
    };
  }, [heroRef, cardRefs, dockRefs]);

  return snapshotRef;
}
