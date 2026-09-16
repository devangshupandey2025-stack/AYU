import { useEffect, useMemo, useState } from 'react';
import { getVascularNetwork, type HaemodynamicResult, type StenosisState } from '../../lib/physiology/index';
import { ArteryCutaway } from './ArteryCutaway';
import { VesselCrossSection } from './VesselCrossSection';
import { PLAQUE_CELLS, vesselWallFor } from '../../lib/anatomy/vesselWall';
import {
  PATHOLOGY_LABELS,
  PATHOLOGY_ORDER,
  displacementMm,
  isWallThickening,
  pathologyOrigin,
  pathologyTerm,
  plaqueLayer,
  plaqueMorphology,
  plaqueThicknessMm,
  readSegment,
  residualLumenMm,
  type VesselPathology,
} from '../../lib/anatomy/pathology';

export type DataProvenance = 'live' | 'simulated';

interface VesselDetailPanelProps {
  vesselId: string | null;
  haemodynamics: HaemodynamicResult | null;
  stenoses: Record<string, StenosisState>;
  provenance: DataProvenance;
  onClose: () => void;
  onExpand: (vesselId: string) => void;
  onSetBlockage: (vesselId: string, percent: number) => void;
  onSetPathology: (vesselId: string, pathology: VesselPathology) => void;
  expanded: boolean;
}

function bar(value: number, max: number) {
  const filled = Math.max(0, Math.min(12, Math.round((value / max) * 12)));
  return '█'.repeat(filled) + '░'.repeat(12 - filled);
}

/**
 * Vessel detail.
 *
 * Every number here is either solved from the haemodynamic model or measured from
 * hardware — nothing is randomised. The badge states which, because the two must
 * never be presented as equivalent.
 */
export function VesselDetailPanel({
  vesselId,
  haemodynamics,
  stenoses,
  provenance,
  onClose,
  onExpand,
  onSetBlockage,
  onSetPathology,
  expanded,
}: VesselDetailPanelProps) {
  const network = useMemo(() => getVascularNetwork(), []);
  const vessel = vesselId ? network.vessels.get(vesselId) : null;
  const result = vesselId ? haemodynamics?.vessels[vesselId] : null;

  /**
   * Where along the vessel both views are read from.
   *
   * Moving it walks the cross-section through the disease — normal, building, peak,
   * resolving, normal — rather than showing one fixed slice and calling it the lesion.
   */
  const [positionT, setPositionT] = useState(0.5);
  useEffect(() => setPositionT(0.5), [vesselId]);

  if (!vesselId || !vessel) return null;

  const children = (network.children.get(vessel.id) ?? [])
    .map((id) => network.vessels.get(id))
    .filter(Boolean);
  const parent = vessel.parent ? network.vessels.get(vessel.parent) : null;
  const blockage = stenoses[vessel.id];
  const blockagePercent = blockage ? Math.round(blockage.diameterReduction * 100) : 0;
  const reading = result?.stenosis ?? null;
  const isVein = vessel.kind === 'vein';
  const wallLayers = vesselWallFor(vessel.kind);

  // Derived from the same functions the cutaway geometry uses, so the sections below
  // and the picture beside them cannot disagree about the size of the lesion.
  const diameterReduction = blockage ? blockage.diameterReduction : 0;
  const pathology: VesselPathology =
    blockage?.pathology ?? (diameterReduction > 0 ? 'atherosclerotic_plaque' : 'none');
  const term = pathologyTerm(pathology, diameterReduction);
  const origin = pathologyOrigin(pathology);
  const thickening = isWallThickening(pathology);
  const depositThicknessMm = plaqueThicknessMm(vessel.diameterMm, diameterReduction);
  const residualMm = residualLumenMm(vessel.diameterMm, diameterReduction);
  const displacement = displacementMm(vessel.diameterMm, diameterReduction, pathology);
  const morphology = plaqueMorphology(diameterReduction);
  const segment = readSegment(positionT, diameterReduction, pathology);

  // Flow in mL/min plus the vessel's share of cardiac output.
  const share = result && haemodynamics ? result.flowMlMin / haemodynamics.cardiacOutputMlMin : 0;
  const oxygenation = isVein || vessel.territory.startsWith('pulmonary') ? 75 : 98;
  const resistanceLabel = reading && reading.diameterReduction >= 0.5 ? 'Elevated' : 'Normal';

  return (
    <aside className="vessel-panel" aria-label="Vessel details">
      <header className="vessel-panel__head">
        <div>
          <p className="vessel-panel__eyebrow">Vessel details</p>
          <h2>{vessel.name}</h2>
          <p className="vessel-panel__sub">
            {vessel.side === 'midline' ? 'Midline' : vessel.side === 'right' ? 'Right' : 'Left'} ·{' '}
            {isVein ? 'Vein' : 'Artery'} · {vessel.territory.replace(/-/g, ' ')}
          </p>
        </div>
        <div className="vessel-panel__head-right">
          <span className={`vessel-badge vessel-badge--${provenance}`}>
            {provenance === 'live' ? 'Live data' : 'Simulated'}
          </span>
          <button type="button" className="vessel-panel__close" onClick={onClose} aria-label="Close vessel details">
            ✕
          </button>
        </div>
      </header>

      {/* The cutaway is the point of the panel: a vessel you can look inside,
          rather than a coloured line on a body. */}
      <section className="vessel-section">
        <h3>Inside the {isVein ? 'vein' : 'artery'}</h3>

        <ArteryCutaway
          kind={vessel.kind}
          stenosis={diameterReduction}
          pathology={pathology}
          velocityCmS={result?.meanVelocityCmS ?? 0}
          positionT={positionT}
        />

        <p className="cutaway-caption">
          Cut lengthwise. Cells advance at the solved mean velocity —{' '}
          <strong>{result ? `${result.meanVelocityCmS.toFixed(1)} cm/s` : 'not solved'}</strong>
          {diameterReduction > 0 ? `, past ${term.toLowerCase()} of ${blockagePercent}%` : ''}.
          {pathology === 'atherosclerotic_plaque' &&
            ' The lipid is inside the wall and the endothelium still lines it, so blood never touches it — that is what makes it a plaque rather than a thrombus. The wall has not moved; it has grown inward.'}
          {pathology === 'external_compression' &&
            ' The mass sits outside the adventitia and presses the whole wall inward. Every coat is intact and has kept its thickness — the vessel has been squeezed, not invaded.'}
          {pathology === 'occlusion' && ' The lumen has closed, and there is no channel left for blood to pass.'}
        </p>

        <ul className="cutaway-layers">
          {wallLayers.map((layer) => (
            <li key={layer.id} className="cutaway-layer">
              <span
                className="cutaway-layer__swatch"
                style={{ background: layer.color }}
                aria-hidden="true"
              />
              <div className="cutaway-layer__body">
                <p className="cutaway-layer__head">
                  <span className="cutaway-layer__name">{layer.name}</span>
                  <span className="cutaway-layer__share">
                    {Math.round(layer.share * 100)}% of wall
                  </span>
                </p>
                <p className="cutaway-layer__detail">{layer.detail}</p>
                <ul className="structure-cells">
                  {layer.cells.map((cell) => (
                    <li key={cell.name} className="structure-cell">
                      <span className="structure-cell__name">{cell.name}</span>
                      <span className="structure-cell__role">{cell.role}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ul>

        {/* The cross-section, so where the material sits *across* the vessel is as plain
            as where it sits along it — and it follows the marker in the view above. */}
        <div className="vessel-slider">
          <label htmlFor="section-position">Position along vessel</label>
          <input
            id="section-position"
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(positionT * 100)}
            onChange={(event) => setPositionT(Number(event.target.value) / 100)}
          />
          <span>{Math.round(positionT * 100)} %</span>
        </div>

        <p className="section-character" data-character={segment.character}>
          {segment.label}
          {diameterReduction > 0 && segment.character !== 'normal' && (
            <em> · {Math.round(segment.load * 100)} % of the peak narrowing</em>
          )}
        </p>

        <VesselCrossSection
          kind={vessel.kind}
          stenosis={diameterReduction}
          pathology={pathology}
          positionT={positionT}
        />

        <p className="cutaway-caption">
          Cut across at the marker in the view above, so both show the same place.
          {diameterReduction > 0
            ? thickening
              ? ' The yellow crescent is lipid inside the wall; the open bore beside it is what is left for blood.'
              : ' The pale mass is outside the vessel. The wall is indented and the bore reduced, but every coat is intact.'
            : ' Nothing is narrowing this vessel here.'}
        </p>

        {/* Shown only once the vessel is actually narrowed — there is nothing to
            describe on a healthy one. */}
        {diameterReduction > 0 && (
          <div className="cutaway-plaque">
            <h4 className="cutaway-plaque__title">{PATHOLOGY_LABELS[pathology]}</h4>

            <p className="cutaway-caption">
              {thickening
                ? 'Atherosclerosis is a disease of the arterial wall, not of the blood. Lipid and foam cells collect in the intima, the wall thickens inward, and the lumen is encroached on from within.'
                : 'Nothing has entered the vessel. A structure outside it — fat, a node, a tumour — is pressing the wall inward, and the lumen is reduced by that pressure.'}{' '}
              The offending material is <strong>{origin.toLowerCase()}</strong>.
            </p>

            <dl className="vessel-meta">
              <div>
                <dt>Mechanism</dt>
                <dd>{PATHOLOGY_LABELS[pathology]}</dd>
              </div>
              {thickening && (
                <>
                  <div>
                    <dt>Deposit</dt>
                    <dd>
                      {depositThicknessMm.toFixed(2)} mm<em> at its thickest</em>
                    </dd>
                  </div>
                  <div>
                    <dt>Develops in</dt>
                    <dd>
                      {plaqueLayer(pathology)}
                      <em> the layer where atherosclerosis begins</em>
                    </dd>
                  </div>
                  <div>
                    <dt>Distribution</dt>
                    <dd>
                      {morphology === 'eccentric' ? 'Eccentric' : 'Concentric'}
                      <em>
                        {morphology === 'eccentric'
                          ? ' builds on one side, leaving a channel past it'
                          : ' has grown around the lumen and closed the channel'}
                      </em>
                    </dd>
                  </div>
                </>
              )}
              <div>
                <dt>Residual lumen</dt>
                <dd>
                  {residualMm.toFixed(2)} mm<em> of {vessel.diameterMm.toFixed(1)} mm</em>
                </dd>
              </div>
              <div>
                <dt>Vessel displaced</dt>
                <dd>
                  {displacement.toFixed(2)} mm<em> off its original axis</em>
                </dd>
              </div>
            </dl>

            {thickening && (
              <>
                <p className="structure-label">What is in the deposit</p>
                <ul className="structure-cells">
                  {PLAQUE_CELLS.map((cell) => (
                    <li key={cell.name} className="structure-cell">
                      <span className="structure-cell__name">{cell.name}</span>
                      <span className="structure-cell__role">{cell.role}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </section>

      <dl className="vessel-meta">
        <div>
          <dt>Parent vessel</dt>
          <dd>{parent ? parent.name : '— (root)'}</dd>
        </div>
        <div>
          <dt>Connected to</dt>
          <dd>{children.length ? children.map((c) => c!.name).join(', ') : 'Terminal bed'}</dd>
        </div>
        <div>
          <dt>Length</dt>
          <dd>{(vessel.lengthCm / 100).toFixed(2)} m</dd>
        </div>
        <div>
          <dt>Calibre</dt>
          <dd>
            {vessel.diameterMm.toFixed(1)} mm
            <em> true luminal diameter</em>
          </dd>
        </div>
      </dl>

      <section className="vessel-section">
        <h3>Flow</h3>
        <dl className="vessel-meta">
          <div>
            <dt>Direction</dt>
            <dd>
              {isVein ? 'Peripheral tissue → heart' : 'Heart → peripheral tissue'}
            </dd>
          </div>
          <div>
            <dt>Flow</dt>
            <dd>
              {result ? `${result.flowMlMin.toFixed(0)} mL/min` : '—'}
              <em>{share > 0 ? ` ${(share * 100).toFixed(2)} % of cardiac output` : ''}</em>
            </dd>
          </div>
          <div>
            <dt>Mean velocity</dt>
            <dd>{result ? `${result.meanVelocityCmS.toFixed(1)} cm/s` : '—'}</dd>
          </div>
          <div>
            <dt>Modelled peak systolic</dt>
            <dd>{result ? `${result.peakSystolicVelocityCmS.toFixed(0)} cm/s` : '—'}</dd>
          </div>
          <div>
            <dt>Pressure</dt>
            <dd>{result ? `${result.pressureMmHg.toFixed(0)} mmHg` : '—'}</dd>
          </div>
          <div>
            <dt>Oxygenation</dt>
            <dd>
              {oxygenation} %<em> {isVein ? 'deoxygenated' : 'oxygenated'}</em>
            </dd>
          </div>
          <div>
            <dt>Reynolds</dt>
            <dd>
              {result ? result.reynolds.toFixed(0) : '—'}
              <em>{result && result.reynolds > 2000 ? ' turbulent' : ' laminar'}</em>
            </dd>
          </div>
        </dl>
      </section>

      <section className="vessel-section">
        <h3>Narrowing</h3>

        {/* The mechanism comes first, because choosing it is choosing the disease —
            and every number below reads differently depending on which one it is. */}
        <div className="pathology-picker" role="radiogroup" aria-label="Pathology type">
          {PATHOLOGY_ORDER.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={pathology === option}
              className={`pathology-option${pathology === option ? ' is-active' : ''}`}
              onClick={() => onSetPathology(vessel.id, option)}
            >
              {PATHOLOGY_LABELS[option]}
            </button>
          ))}
        </div>

        {pathology === 'none' ? (
          <p className="vessel-note">
            This vessel is patent. Choose a mechanism above to model a narrowing.
          </p>
        ) : (
          <dl className="vessel-meta">
            <div>
              <dt>{term}</dt>
              <dd>
                {blockagePercent} %<em> diameter reduction</em>
              </dd>
            </div>
            <div>
              <dt>Mechanism</dt>
              <dd>
                {PATHOLOGY_LABELS[pathology]}
                <em> {origin.toLowerCase()}</em>
              </dd>
            </div>
            <div>
              <dt>Severity</dt>
              <dd>
                {reading ? `${reading.bandLabel}${reading.source === 'inferred' ? ' (possible)' : ''}` : '—'}
              </dd>
            </div>
            <div>
              <dt>Location</dt>
              <dd>Mid-vessel (modelled at the segment midpoint)</dd>
            </div>
            {reading && (
              <div>
                <dt>Downstream flow deficit</dt>
                <dd>{(reading.flowDeficitFraction * 100).toFixed(0)} %</dd>
              </div>
            )}
            <div>
              <dt>Affected region</dt>
              <dd>{vessel.territory.replace(/-/g, ' ')}</dd>
            </div>
          </dl>
        )}

        <div className="vessel-slider">
          <label htmlFor="blockage-range">
            {term === 'Occlusion' ? 'Occlusion' : 'Stenosis'} severity
          </label>
          <input
            id="blockage-range"
            type="range"
            min={0}
            max={100}
            step={5}
            value={blockagePercent}
            onChange={(event) => onSetBlockage(vessel.id, Number(event.target.value))}
          />
          <span>{blockagePercent} %</span>
        </div>
      </section>

      <section className="vessel-section">
        <h3>Simulation</h3>
        <div className="vessel-bars">
          <div>
            <span>Blood flow</span>
            <code>{result ? bar(result.flowMlMin, 600) : '—'}</code>
          </div>
          <div>
            <span>Pressure</span>
            <code>{result ? bar(result.pressureMmHg, 100) : '—'}</code>
          </div>
          <div>
            <span>Resistance</span>
            <code>{resistanceLabel}</code>
          </div>
        </div>
        <button type="button" className="vessel-expand" onClick={() => onExpand(vessel.id)}>
          {expanded ? 'Hide vessel path' : 'Expand vessel'}
        </button>
      </section>

      {expanded && (
        <section className="vessel-section vessel-tree">
          <h3>Vascular path</h3>
          <ol>
            {[...pathToRoot(network, vessel.id)].reverse().map((id) => {
              const node = network.vessels.get(id);
              const onPath = id === vessel.id;
              return (
                <li key={id} className={onPath ? 'is-selected' : ''}>
                  {node?.name ?? id}
                </li>
              );
            })}
          </ol>
          {children.length > 0 && (
            <>
              <p className="vessel-note">Downstream</p>
              <ol>
                {children.map((child) => (
                  <li key={child!.id}>{child!.name}</li>
                ))}
              </ol>
            </>
          )}
        </section>
      )}

      <p className="vessel-disclaimer">
        Simulation and decision support only — not a diagnostic device. Blockage values are
        modelled, and any inferred finding is a suspicion carrying a confidence, not a diagnosis.
      </p>
    </aside>
  );
}

function pathToRoot(
  network: ReturnType<typeof getVascularNetwork>,
  vesselId: string,
): string[] {
  const path: string[] = [];
  let current = network.vessels.get(vesselId);
  const guard = new Set<string>();
  while (current && !guard.has(current.id)) {
    guard.add(current.id);
    path.push(current.id);
    current = current.parent ? network.vessels.get(current.parent) : undefined;
  }
  return path;
}
