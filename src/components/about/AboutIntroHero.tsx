import React from 'react';

export interface AboutIntroHeroProps {
  heartDockRef?: React.RefObject<HTMLDivElement | null>;
}

export function AboutIntroHero({ heartDockRef }: AboutIntroHeroProps) {
  const introContent = (
    <>
      <p className="about-eyebrow">ABOUT OCCLUSENSE</p>
      <h1 id="about-hero-title" className="about-hero-title">
        Understanding the patient,
        <br />
        <span className="about-hero-serif">not just the reading.</span>
      </h1>
      <div className="about-hero-content">
        <p className="about-hero-lead">
          OccluSense is a multimodal cardiac monitoring and early-warning prototype that
          combines physiological measurements with contextual analysis to identify meaningful
          changes in a patient&apos;s condition.
        </p>
        <p className="about-hero-sub">
          OccluSense is not simply an ECG monitor. Rather than interpreting a single stream in
          isolation, it continuously synthesizes multiple signals—evaluating real-time data
          quality, calibrating against the individual&apos;s own baseline, tracking longitudinal
          trajectories, correlating cross-sensor dynamics, assessing pattern persistence, and
          computing explicit confidence in the available physiological evidence.
        </p>
      </div>
    </>
  );

  return (
    <section className="about-section about-hero" aria-labelledby="about-hero-title">
      <div className={`about-container${heartDockRef ? ' about-hero-split-container' : ''}`}>
        {heartDockRef ? <div className="about-hero-copy">{introContent}</div> : introContent}
        {heartDockRef && (
          <div ref={heartDockRef} className="about-hero-heart-dock" aria-hidden="true" />
        )}
      </div>
    </section>
  );
}
