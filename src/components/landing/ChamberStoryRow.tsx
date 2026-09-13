import type { RefObject } from 'react';
import type { ChamberId } from '../heart/types';
import { CHAMBER_ACCENT_COLORS } from '../heart/types';
import { ChamberConnector } from './ChamberConnector';

interface ChamberStoryRowProps {
  chamberId: ChamberId;
  index: number;
  eyebrow: string;
  title: string;
  description: string;
  dockRef: RefObject<HTMLDivElement | null>;
  cardRef: RefObject<HTMLElement | null>;
  onSelectChamber: (id: ChamberId) => void;
  progress: number;
  side: 'left' | 'right';
}

export function ChamberStoryRow({
  chamberId,
  index,
  eyebrow,
  title,
  description,
  dockRef,
  cardRef,
  onSelectChamber,
  progress,
  side,
}: ChamberStoryRowProps) {
  const accent = CHAMBER_ACCENT_COLORS[chamberId];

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
        borderColor: cardActive ? accent.color : undefined,
        boxShadow: cardActive
          ? `0 1.5rem 5rem rgba(0, 0, 0, 0.6), 0 0 24px ${accent.glowColor}`
          : undefined,
      }}
    >
      <p className="eyebrow" style={{ color: accent.color }}>
        {eyebrow}
      </p>
      <h2>{title}</h2>
      <p>{description}</p>
      <button
        type="button"
        className="view-in-3d"
        style={{
          color: accent.color,
          borderColor: accent.color,
        }}
        onClick={() => onSelectChamber(chamberId)}
      >
        View in 3D
      </button>
    </article>
  );

  const dockElement = (
    <div
      ref={dockRef}
      className="chamber-dock"
      aria-hidden="true"
      data-chamber-dock={chamberId}
    >
      <div
        className="chamber-dock-marker"
        style={{ borderColor: accent.color }}
      />
    </div>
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
