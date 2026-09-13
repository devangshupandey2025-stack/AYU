import type { RefObject } from 'react';
import type { ChamberId } from '../heart/types';
import type { CardioSentinelFeature } from '../../data/cardioSentinelFeatures';
import { ChamberConnector } from './ChamberConnector';
import { FeatureTypewriter } from './FeatureTypewriter';

interface ChamberStoryRowProps {
  chamberId: ChamberId;
  index: number;
  feature: CardioSentinelFeature;
  cardIndex: number;
  onCycleComplete: () => void;
  dockRef: RefObject<HTMLDivElement | null>;
  cardRef: RefObject<HTMLElement | null>;
  onSelectChamber?: (id: ChamberId) => void;
  progress: number;
  side: 'left' | 'right';
}

export function ChamberStoryRow({
  chamberId,
  index,
  feature,
  cardIndex,
  onCycleComplete,
  dockRef,
  cardRef,
  progress,
  side,
}: ChamberStoryRowProps) {
  // Card entrance subtlety: subtle opacity and translation as chamber arrives
  const cardActive = progress >= 0.7;
  const cardOpacity = Math.min(1.0, Math.max(0.65, 0.65 + 0.35 * progress));
  const cardTranslateY = Math.max(0, (1.0 - progress) * 12);

  const cardElement = (
    <article
      id={`${chamberId}-info`}
      ref={cardRef}
      className={`info-card ${cardActive ? 'is-active' : ''}`}
      tabIndex={-1}
      style={{
        opacity: cardOpacity,
        transform: `translateY(${cardTranslateY}px)`,
      }}
    >
      <FeatureTypewriter
        feature={feature}
        cardIndex={cardIndex}
        cardElementRef={cardRef}
        onCycleComplete={onCycleComplete}
      />
    </article>
  );

  // Logical dock container: retains layout dimensions and DOM rect measurement without any decorative circle
  const dockElement = (
    <div
      ref={dockRef}
      className="chamber-dock"
      aria-hidden="true"
      data-chamber-dock={chamberId}
    />
  );

  const connectorElement = (
    <div className="chamber-connector-wrapper">
      <ChamberConnector
        chamberId={chamberId}
        side={side}
        progress={progress}
      />
    </div>
  );

  return (
    <section
      id={`story-row-${chamberId}`}
      className={`chamber-story-row side-${side}`}
      data-row-index={index}
    >
      {side === 'left' ? (
        <>
          {dockElement}
          {connectorElement}
          {cardElement}
        </>
      ) : (
        <>
          {cardElement}
          {connectorElement}
          {dockElement}
        </>
      )}
    </section>
  );
}

