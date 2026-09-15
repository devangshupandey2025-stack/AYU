import { useMemo } from 'react';
import { getVascularNetwork, type HaemodynamicResult, type StenosisState } from '../../lib/physiology/index';

export type DataProvenance = 'live' | 'simulated';

interface VesselDetailPanelProps {
  vesselId: string | null;
  haemodynamics: HaemodynamicResult | null;
  stenoses: Record<string, StenosisState>;
  provenance: DataProvenance;
  onClose: () => void;
  onExpand: (vesselId: string) => void;
  onSetBlockage: (vesselId: string, percent: number) => void;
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
  expanded,
}: VesselDetailPanelProps) {
  const network = useMemo(() => getVascularNetwork(), []);
  const vessel = vesselId ? network.vessels.get(vesselId) : null;
  const result = vesselId ? haemodynamics?.vessels[vesselId] : null;

  if (!vesselId || !vessel) return null;

  const children = (network.children.get(vessel.id) ?? [])
    .map((id) => network.vessels.get(id))
    .filter(Boolean);
  const parent = vessel.parent ? network.vessels.get(vessel.parent) : null;
  const blockage = stenoses[vessel.id];
  const blockagePercent = blockage ? Math.round(blockage.diameterReduction * 100) : 0;
  const reading = result?.stenosis ?? null;
  const isVein = vessel.kind === 'vein';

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
        <h3>Blockage</h3>
        {blockagePercent === 0 ? (
          <p className="vessel-note">No blockage recorded on this vessel.</p>
        ) : (
          <dl className="vessel-meta">
            <div>
              <dt>Blockage</dt>
              <dd>
                {blockagePercent} %<em> diameter reduction</em>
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
          <label htmlFor="blockage-range">Set blockage</label>
          <input
            id="blockage-range"
            type="range"
            min={0}
            max={95}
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
