import { useCallback, useMemo, useRef, useState } from 'react';
import type * as THREE from 'three';
import './DigitalTwinPage.css';
import { HeartCanvas } from '../components/heart/HeartCanvas';
import {
  BodyScene,
  DEFAULT_LAYERS,
  type BodyLayer,
  type CameraPreset,
} from '../components/body/BodyScene';
import { VesselDetailPanel } from '../components/body/VesselDetailPanel';
import { StructureDetailPanel } from '../components/body/StructureDetailPanel';
import { structureLabel } from '../lib/anatomy/skeletalRegions';
import { TwinHud } from '../components/twin/TwinHud';
import { CardiacRhythmProvider, useCardiacRhythm } from '../hooks/useCardiacRhythm';
import { getVascularNetwork, type HaemodynamicResult, type StenosisState, type VesselPathology } from '../lib/physiology/index';

/**
 * Blockages are page-local.
 *
 * They used to be fetched from the Cloudflare Worker's `/api` while `patientId`
 * came from Convex — two backends that share no rows, so the read could only
 * ever come back empty and the write could only ever be lost. Worse, both paths
 * failed silently, so a persisted blockage looked identical to a fresh one.
 * The simulation below is correct and local; persistence comes back when a
 * single backend owns it.
 */

export function DigitalTwinPage() {
  return (
    <CardiacRhythmProvider>
      <TwinExperience />
    </CardiacRhythmProvider>
  );
}

function TwinExperience() {
  const { readout, clockRef } = useCardiacRhythm();
  const network = useMemo(() => getVascularNetwork(), []);

  const containerRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);

  const [layers, setLayers] = useState<Record<BodyLayer, boolean>>({ ...DEFAULT_LAYERS });
  const [pulseEnabled, setPulseEnabled] = useState(true);
  const [preset, setPreset] = useState<CameraPreset>('full-body');
  const [resetToken, setResetToken] = useState(0);
  const [labelsVisible, setLabelsVisible] = useState(true);
  const [selectedVesselId, setSelectedVesselId] = useState<string | null>(null);
  /** Mesh name of the picked bone, e.g. `"Left femur [FJ3259]"`. */
  const [selectedStructure, setSelectedStructure] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [stenoses, setStenoses] = useState<Record<string, StenosisState>>({});
  const [haemodynamics, setHaemodynamics] = useState<HaemodynamicResult | null>(null);

  const handleToggleLayer = useCallback((layer: BodyLayer) => {
    setLayers((previous) => ({ ...previous, [layer]: !previous[layer] }));
  }, []);

  const handleTogglePulse = useCallback(() => setPulseEnabled((value) => !value), []);
  const handleToggleLabels = useCallback(() => setLabelsVisible((value) => !value), []);
  const handleResetView = useCallback(() => setResetToken((value) => value + 1), []);
  const handleSelectVessel = useCallback((vesselId: string | null) => {
    setSelectedVesselId(vesselId);
    setExpanded(false);
    // One detail panel at a time: picking a vessel dismisses a picked bone.
    if (vesselId) setSelectedStructure(null);
  }, []);

  const handleSelectStructure = useCallback((meshName: string | null) => {
    setSelectedStructure(meshName);
    if (meshName) {
      setSelectedVesselId(null);
      setExpanded(false);
    }
  }, []);

  // Stable identity: BodyScene calls this from an effect keyed on the solve result.
  const handleHaemodynamics = useCallback((result: HaemodynamicResult) => {
    setHaemodynamics(result);
  }, []);

  const handleSetBlockage = useCallback((vesselId: string, percent: number) => {
    setStenoses((previous) => {
      const next = { ...previous };
      if (percent <= 0) delete next[vesselId];
      else {
        // Keep the mechanism: changing how narrow the vessel is does not change what
        // is narrowing it.
        next[vesselId] = {
          ...(previous[vesselId] ?? { source: 'manual' as const }),
          diameterReduction: percent / 100,
          source: 'manual',
          confidence: 1,
        };
      }
      return next;
    });
  }, []);

  /**
   * Selecting a mechanism is selecting a disease, so it also has to give the vessel a
   * severity to show — otherwise choosing "external compression" on a healthy vessel
   * would select a pathology that renders nothing. Occlusion is total by definition.
   */
  const handleSetPathology = useCallback((vesselId: string, pathology: VesselPathology) => {
    setStenoses((previous) => {
      const next = { ...previous };
      if (pathology === 'none') {
        delete next[vesselId];
        return next;
      }

      const existing = previous[vesselId];
      next[vesselId] = {
        ...(existing ?? { source: 'manual' as const }),
        diameterReduction: pathology === 'occlusion' ? 1 : (existing?.diameterReduction || 0.4),
        pathology,
        source: 'manual',
        confidence: 1,
      };
      return next;
    });
  }, []);

  const selectedName = selectedVesselId
    ? network.vessels.get(selectedVesselId)?.name
    : selectedStructure
      ? structureLabel(selectedStructure)
      : null;

  return (
    <main id="main-content" className="twin-page" tabIndex={-1}>
      <h1 className="sr-only">Interactive human cardiovascular digital twin</h1>

      <div className="twin-stage" ref={containerRef}>
        <HeartCanvas className="twin-canvas">
          <BodyScene
            cameraRef={cameraRef}
            clockRef={clockRef}
            layers={layers}
            preset={preset}
            resetToken={resetToken}
            selectedVesselId={selectedVesselId}
            onSelectVessel={handleSelectVessel}
            selectedStructure={selectedStructure}
            onSelectStructure={handleSelectStructure}
            stenoses={stenoses}
            // Rounded so the solver re-runs when the rate actually moves, not on
            // every readout tick. From live hardware this is the patient's own rate.
            heartRateBpm={Math.round(readout.bpm)}
            pulseEnabled={pulseEnabled}
            onHaemodynamics={handleHaemodynamics}
          />
        </HeartCanvas>

        <div className="twin-vignette" aria-hidden="true" />


        {selectedVesselId && (
          <VesselDetailPanel
            vesselId={selectedVesselId}
            haemodynamics={haemodynamics}
            stenoses={stenoses}
            provenance={readout.source === 'live' ? 'live' : 'simulated'}
            expanded={expanded}
            onClose={() => handleSelectVessel(null)}
            onExpand={() => setExpanded((value) => !value)}
            onSetBlockage={handleSetBlockage}
            onSetPathology={handleSetPathology}
          />
        )}

        {selectedStructure && (
          <StructureDetailPanel
            meshName={selectedStructure}
            onClose={() => handleSelectStructure(null)}
            onSelectVessel={handleSelectVessel}
          />
        )}

        {selectedName && (
          <p className="twin-selection-hint" aria-live="polite">
            Selected: <strong>{selectedName}</strong>
          </p>
        )}
      </div>

      <TwinHud
        layers={layers}
        onToggleLayer={handleToggleLayer}
        pulseEnabled={pulseEnabled}
        onTogglePulse={handleTogglePulse}
        preset={preset}
        onSelectPreset={setPreset}
        labelsVisible={labelsVisible}
        onToggleLabels={handleToggleLabels}
        onResetView={handleResetView}
      />
    </main>
  );
}
