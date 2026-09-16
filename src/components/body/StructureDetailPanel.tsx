import { useMemo } from 'react';
import { resolveSupply } from '../../lib/anatomy/supply';
import { structureLabel } from '../../lib/anatomy/skeletalRegions';
import type { ResolvedVessel } from '../../lib/physiology/index';

/**
 * What is inside the bone you just clicked.
 *
 * Answers the two questions a bone raises: which artery runs deep to it, and
 * which cells live there. The supply is resolved from the model's own vessel
 * tree, so every vessel listed is one that exists on screen and can be selected
 * in turn — clicking through from the femur to the femoral artery is the point.
 *
 * Cartilage has no vessel to show. When that is the case the panel says so
 * plainly rather than substituting a nearby artery, because "avascular, fed by
 * diffusion" is the clinically useful answer and a plausible-looking wrong vessel
 * is worse than none.
 */

interface StructureDetailPanelProps {
  /** Mesh name of the selected structure, e.g. `"Left femur [FJ3259]"`. */
  meshName: string;
  onClose: () => void;
  /** Select a vessel in the main scene, e.g. to jump to its haemodynamics. */
  onSelectVessel: (vesselId: string) => void;
}

function VesselButton({
  vessel,
  onSelect,
}: {
  vessel: ResolvedVessel;
  onSelect: (id: string) => void;
}) {
  return (
    <button type="button" className="structure-vessel" onClick={() => onSelect(vessel.id)}>
      <span className="structure-vessel__name">{vessel.name}</span>
      <span className="structure-vessel__meta">
        {vessel.diameterMm.toFixed(1)} mm
        {vessel.side !== 'midline' ? ` · ${vessel.side}` : ''}
      </span>
    </button>
  );
}

export function StructureDetailPanel({
  meshName,
  onClose,
  onSelectVessel,
}: StructureDetailPanelProps) {
  const supply = useMemo(() => resolveSupply(meshName), [meshName]);

  if (!supply) {
    return (
      <aside className="vessel-panel structure-panel">
        <header className="vessel-panel__head">
          <div>
            <h2 className="vessel-panel__title">{structureLabel(meshName)}</h2>
            <p className="vessel-panel__sub">No anatomical detail mapped for this structure.</p>
          </div>
          <button type="button" className="vessel-panel__close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
      </aside>
    );
  }

  const { region, arteries, veins, beds } = supply;
  const cellCount = region.tissues.reduce((total, tissue) => total + tissue.cells.length, 0);

  return (
    <aside className="vessel-panel structure-panel">
      <header className="vessel-panel__head">
        <div>
          <h2 className="vessel-panel__title">{supply.label}</h2>
          <p className="vessel-panel__sub">
            {region.region}
            {supply.side ? ` · ${supply.side}` : ''} · {region.territory.replace(/-/g, ' ')}
          </p>
        </div>
        <button type="button" className="vessel-panel__close" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </header>

      <section className="vessel-section">
        <h3 className="vessel-section__title">Blood supply</h3>
        {region.avascular ? (
          <p className="structure-avascular">
            Avascular. No artery penetrates this tissue — it is fed by diffusion from the
            surrounding bone, which is why it heals so poorly.
          </p>
        ) : (
          <>
            <p className="structure-label">Arterial supply</p>
            <div className="structure-vessels">
              {arteries.length > 0 ? (
                arteries.map((vessel) => (
                  <VesselButton key={vessel.id} vessel={vessel} onSelect={onSelectVessel} />
                ))
              ) : (
                <p className="structure-empty">No named artery reaches this region in the model.</p>
              )}
            </div>

            <p className="structure-label">Venous drainage</p>
            <div className="structure-vessels">
              {veins.length > 0 ? (
                veins.map((vessel) => (
                  <VesselButton key={vessel.id} vessel={vessel} onSelect={onSelectVessel} />
                ))
              ) : (
                <p className="structure-empty">No named vein for this region in the model.</p>
              )}
            </div>
          </>
        )}

        {beds.length > 0 && (
          <>
            <p className="structure-label">Share of cardiac output</p>
            <dl className="vessel-meta">
              {beds.map((bed) => (
                <div key={bed.id} className="vessel-meta__row">
                  <dt>{bed.label}</dt>
                  <dd>{(bed.share * 100).toFixed(1)}%</dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </section>

      <section className="vessel-section">
        <h3 className="vessel-section__title">
          Tissue and cells <span className="structure-count">{cellCount}</span>
        </h3>
        {region.tissues.map((tissue) => (
          <details key={tissue.name} className="structure-tissue" open>
            <summary className="structure-tissue__summary">{tissue.name}</summary>
            <p className="structure-tissue__detail">{tissue.detail}</p>
            <ul className="structure-cells">
              {tissue.cells.map((cell) => (
                <li key={cell.name} className="structure-cell">
                  <span className="structure-cell__name">{cell.name}</span>
                  <span className="structure-cell__role">{cell.role}</span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </section>

      <section className="vessel-section">
        <h3 className="vessel-section__title">Why it matters</h3>
        <p className="structure-note">{region.note}</p>
      </section>

      <p className="vessel-disclaimer">
        Anatomical reference from BodyParts3D (CC BY-SA 2.1 Japan). Vessel calibre is
        exaggerated for visibility. Simulation and decision support only — not a diagnostic
        device.
      </p>
    </aside>
  );
}
