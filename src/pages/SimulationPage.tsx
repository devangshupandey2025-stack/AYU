import { useMemo, useState } from 'react';
import {
  DEMO_CASES,
  MEASURED,
  TERRITORIES,
  TERRITORY_META,
  type DemoCase,
  type Territory,
} from '../lib/region/simulation';
import './SimulationPage.css';

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const fixed = (value: number, digits = 3) => value.toFixed(digits);

/**
 * Schematic coronary territory map.
 *
 * Deliberately a diagram rather than the 3D heart: the mesh the twin renders has
 * no coronary territory labels, and shading a real model with regions it does
 * not have would be inventing anatomy twice over. The highlight's opacity tracks
 * the model's own confidence, so a weak call looks weak.
 */
function TerritoryMap({ region }: { region: DemoCase['multilead']['region'] }) {
  const primary = region.primary as Territory;
  const alternatives = new Map(region.alternatives.map((alt) => [alt.territory, alt]));

  const fillFor = (territory: Territory) => {
    if (territory === primary) return region.color;
    return alternatives.get(territory)?.color ?? TERRITORY_META[territory].color;
  };

  const opacityFor = (territory: Territory) => {
    if (territory === primary) return Math.min(0.9, Math.max(0.3, region.confidence));
    const alt = alternatives.get(territory);
    // An alternative that scored 0.06 should look like nothing, because it is.
    return alt ? Math.min(0.45, Math.max(0.06, alt.confidence)) : 0.06;
  };

  const shapes: Array<{ territory: Territory; cx: number; cy: number; rx: number; ry: number }> = [
    { territory: 'LCX', cx: 88, cy: 152, rx: 54, ry: 74 },
    { territory: 'RCA', cx: 234, cy: 158, rx: 58, ry: 74 },
    { territory: 'LAD', cx: 160, cy: 118, rx: 64, ry: 82 },
  ];

  return (
    <figure className="sim-map">
      <svg viewBox="0 0 320 320" role="img" aria-label={`Schematic territory map, primary ${region.display}`}>
        <defs>
          <clipPath id="sim-heart-clip">
            <path d="M160 300 C 60 240 18 170 40 115 C 58 62 120 46 160 96 C 200 46 262 62 280 115 C 300 170 260 240 160 300 Z" />
          </clipPath>
        </defs>

        <g clipPath="url(#sim-heart-clip)">
          <rect x="0" y="0" width="320" height="320" className="sim-map-void" />
          {shapes.map((shape) => (
            <ellipse
              key={shape.territory}
              cx={shape.cx}
              cy={shape.cy}
              rx={shape.rx}
              ry={shape.ry}
              fill={fillFor(shape.territory)}
              opacity={opacityFor(shape.territory)}
            />
          ))}
        </g>

        <path
          d="M160 300 C 60 240 18 170 40 115 C 58 62 120 46 160 96 C 200 46 262 62 280 115 C 300 170 260 240 160 300 Z"
          className="sim-map-outline"
        />

        {shapes.map((shape) => (
          <text
            key={`label-${shape.territory}`}
            x={shape.cx}
            y={shape.cy}
            textAnchor="middle"
            className={
              shape.territory === primary ? 'sim-map-label sim-map-label--primary' : 'sim-map-label'
            }
          >
            {shape.territory}
          </text>
        ))}
      </svg>

      <figcaption>
        Schematic, not the twin's mesh. Opacity is the model's own confidence.
      </figcaption>
    </figure>
  );
}

function DetectionBars({ detection }: { detection: DemoCase['multilead']['detection'] }) {
  return (
    <ul className="sim-bars">
      {detection.map((entry) => (
        <li key={entry.label}>
          <span className="sim-bars-label">{entry.label}</span>
          <span className="sim-bars-track">
            <span className="sim-bars-fill" style={{ width: `${Math.max(1, entry.score * 100)}%` }} />
          </span>
          <span className="sim-bars-value">{fixed(entry.score)}</span>
        </li>
      ))}
    </ul>
  );
}

function CaseDetails({ item }: { item: DemoCase }) {
  const { region, risk } = item.multilead;
  const ranked = TERRITORIES.map((territory) => ({
    territory,
    probability: region.probabilities[territory] ?? 0,
  })).sort((a, b) => b.probability - a.probability);

  return (
    <div className="sim-detail">
      <div className="sim-detail-head">
        <span className="sim-swatch" style={{ background: region.color }} aria-hidden="true" />
        <div>
          <p className="sim-detail-eyebrow">Predicted territory</p>
          <h3>
            {region.primary} — {region.display}
          </h3>
        </div>
      </div>

      <dl className="sim-rows">
        <div>
          <dt>Confidence</dt>
          <dd>{pct(region.confidence)}</dd>
        </div>
        <div>
          <dt>Margin over runner-up</dt>
          <dd>{pct(region.margin)}</dd>
        </div>
        <div>
          <dt>Detection risk</dt>
          <dd>{fixed(risk)}</dd>
        </div>
      </dl>

      <div className="sim-block">
        <h4>Territory probabilities</h4>
        <DetectionBars
          detection={ranked.map((entry) => ({ label: entry.territory, score: entry.probability }))}
        />
      </div>

      <div className="sim-block">
        <h4>Detection scores</h4>
        <DetectionBars detection={item.multilead.detection} />
      </div>

      <div className="sim-block">
        <h4>What the model points at</h4>
        <p className="sim-line">
          <span>Arteries</span>
          {region.arteries.join(', ')}
        </p>
        <p className="sim-line">
          <span>Anatomy</span>
          {region.anatomy.join(', ')}
        </p>
        <p className="sim-line">
          <span>Leads relied on</span>
          {region.leads.join(', ')}
        </p>
        <p className="sim-line">
          <span>Mesh labels</span>
          {region.mesh_labels.join(', ')}
        </p>
      </div>

      <div className="sim-block">
        <h4>Alternatives</h4>
        <ul className="sim-alts">
          {region.alternatives.map((alt) => (
            <li key={alt.territory}>
              <span className="sim-swatch sim-swatch--small" style={{ background: alt.color }} aria-hidden="true" />
              <strong>{alt.territory}</strong>
              <span className="sim-muted">{alt.display}</span>
              <span className="sim-alt-score">{pct(alt.confidence)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function SimulationPage() {
  const [selected, setSelected] = useState(0);
  const item = DEMO_CASES[selected];

  const scored = useMemo(
    () => DEMO_CASES.filter((entry) => entry.multilead).length,
    [],
  );
  const correct = useMemo(
    () => DEMO_CASES.filter((entry) => entry.multilead && entry.correct).length,
    [],
  );

  if (!item || !item.multilead) {
    return (
      <main id="main-content" className="page-container" tabIndex={-1}>
        <p className="eyebrow">Simulation</p>
        <h1>No demo payloads available.</h1>
      </main>
    );
  }

  return (
    <main id="main-content" className="sim-page" tabIndex={-1}>
      <header className="sim-head">
        <p className="sim-eyebrow">Simulation</p>
        <h1>Blockage region, from twelve leads</h1>
        <p className="sim-sub">
          Real model output on held-out records. Twelve leads in, which is what makes a region
          possible.
        </p>
      </header>

      <p className="sim-simulated" role="note">
        <strong>Simulated.</strong> Not a live device session and not a finding about any patient.
      </p>

      <div className="sim-cases" role="tablist" aria-label="Demo records">
        {DEMO_CASES.map((entry, index) => (
          <button
            key={entry.record}
            type="button"
            role="tab"
            aria-selected={index === selected}
            className={index === selected ? 'sim-case sim-case--active' : 'sim-case'}
            onClick={() => setSelected(index)}
          >
            <span className="sim-case-record">{entry.record}</span>
            <span className="sim-case-truth">true: {entry.truth}</span>
            <span className={entry.correct ? 'sim-pill sim-pill--ok' : 'sim-pill sim-pill--bad'}>
              {entry.correct ? 'matched' : 'missed'}
            </span>
          </button>
        ))}
      </div>

      <div className="sim-grid">
        <section className="sim-card">
          <h2>Territory map</h2>
          <TerritoryMap region={item.multilead.region} />

          <div className="sim-verdict">
            <p>
              <span className="sim-muted">Record labelled</span> <strong>{item.truth}</strong>
            </p>
            <p>
              <span className="sim-muted">Model answered</span>{' '}
              <strong>{item.multilead.region.primary}</strong> at{' '}
              {pct(item.multilead.region.confidence)} confidence
            </p>
            <p className={item.correct ? 'sim-verdict-ok' : 'sim-verdict-bad'}>
              {item.correct
                ? 'Correct on this record.'
                : 'Wrong on this record — and confident about it. This is why a region is a hint, never a finding.'}
            </p>
            <p className="sim-muted sim-small">
              {correct} of {scored} demo records matched their label. That is a sample, not an
              accuracy; the measured figures are below.
            </p>
          </div>
        </section>

        <section className="sim-card">
          <h2>Twelve-lead output</h2>
          <CaseDetails item={item} />
        </section>
      </div>

      <section className="sim-card sim-card--wide">
        <h2>The same record, on one lead</h2>
        <p className="sim-sub">
          The single-lead run of {item.record} returns <strong>no region at all</strong>. There is no
          region to hide: on one lead the viewer shades the whole heart by risk.
        </p>
        <div className="sim-contrast">
          <div>
            <h3>Twelve leads</h3>
            <ul className="sim-facts">
              <li>balanced accuracy {fixed(MEASURED.twelveLead.balancedAccuracy)}</li>
              <li>majority baseline {fixed(MEASURED.twelveLead.majorityBaseline)}</li>
              <li>
                AUROC LAD {fixed(MEASURED.twelveLead.auroc.LAD)} · LCX{' '}
                {fixed(MEASURED.twelveLead.auroc.LCX)} · RCA {fixed(MEASURED.twelveLead.auroc.RCA)}
              </li>
              <li>
                covers {pct(MEASURED.twelveLead.coverageAtGate)} of cases at{' '}
                {fixed(MEASURED.twelveLead.accuracyAtGate)} accuracy, gated at confidence{' '}
                {MEASURED.twelveLead.confidenceGate}
              </li>
            </ul>
          </div>
          <div>
            <h3>One lead</h3>
            <ul className="sim-facts sim-facts--bad">
              <li>
                balanced accuracy {fixed(MEASURED.singleLead.balancedAccuracy)} vs{' '}
                {fixed(MEASURED.singleLead.majorityBaseline)} for always answering “RCA”
              </li>
              <li>
                AUROC LCX {fixed(MEASURED.singleLead.auroc.LCX)} — that is chance
              </li>
              <li>
                LCX named correctly {MEASURED.singleLead.lcxCorrect} times out of{' '}
                {MEASURED.singleLead.lcxTotal}
              </li>
              <li>the failures are high-confidence, so no threshold catches them</li>
            </ul>
          </div>
        </div>
      </section>

      <p className="sim-foot">
        Models are trained on the public dataset and have never been evaluated on this device's own
        recordings. Nothing on this page is a diagnosis.
      </p>
    </main>
  );
}
