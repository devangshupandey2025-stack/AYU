import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as THREE from 'three';
import './DigitalTwinPage.css';
import { HeartCanvas } from '../components/heart/HeartCanvas';
import {
  BodyScene,
  DEFAULT_LAYERS,
  type BodyLayer,
  type CameraPreset,
} from '../components/body/BodyScene';
import type { BodyAvailability } from '../components/body/AnatomicalBody';
import { ANATOMY_ASSET_BY_ID } from '../lib/anatomy/manifest';
import { VesselDetailPanel } from '../components/body/VesselDetailPanel';
import { TwinHud } from '../components/twin/TwinHud';
import { CardiacRhythmProvider, useCardiacRhythm } from '../hooks/useCardiacRhythm';
import { getVascularNetwork, type HaemodynamicResult, type StenosisState } from '../lib/physiology/index';

/**
 * Blockages are the one piece of state the backend owns: manual overrides are
 * persisted so they survive a reload, and inferred ones arrive from the analysis
 * pass. Local state is the source of truth for rendering so the scene stays
 * responsive; the network is written best-effort behind it.
 */
const API_BASE = '/api';

async function loadBlockages(patientId: string): Promise<Record<string, StenosisState>> {
  try {
    const response = await fetch(`${API_BASE}/patients/${patientId}/blockages`);
    if (!response.ok) return {};
    const body = (await response.json()) as {
      blockages?: Array<{ vessel_id: string; blockage_percent: number; source: string; confidence: number | null }>;
    };
    const result: Record<string, StenosisState> = {};
    for (const row of body.blockages ?? []) {
      result[row.vessel_id] = {
        diameterReduction: Math.min(0.95, row.blockage_percent / 100),
        source: row.source === 'manual' ? 'manual' : 'inferred',
        confidence: row.confidence ?? undefined,
      };
    }
    return result;
  } catch {
    // Offline or the Worker isn't running — the simulation still works locally.
    return {};
  }
}

async function persistBlockage(patientId: string, vesselId: string, percent: number) {
  try {
    if (percent <= 0) {
      await fetch(`${API_BASE}/patients/${patientId}/blockages/${vesselId}`, { method: 'DELETE' });
      return;
    }
    await fetch(`${API_BASE}/patients/${patientId}/blockages/${vesselId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ blockagePercent: percent }),
    });
  } catch {
    // Best effort: a failed write must not break the interaction.
  }
}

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
  const [expanded, setExpanded] = useState(false);
  const [stenoses, setStenoses] = useState<Record<string, StenosisState>>({});
  const [haemodynamics, setHaemodynamics] = useState<HaemodynamicResult | null>(null);

  const [bodyAvailability, setBodyAvailability] = useState<BodyAvailability>('checking');

  const patientId = readout.patientId ?? null;

  // Pull persisted blockages for the selected patient, if the backend is reachable.
  useEffect(() => {
    if (!patientId) return;
    let cancelled = false;
    loadBlockages(patientId).then((loaded) => {
      if (!cancelled && Object.keys(loaded).length > 0) setStenoses(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [patientId]);

  const handleToggleLayer = useCallback((layer: BodyLayer) => {
    setLayers((previous) => ({ ...previous, [layer]: !previous[layer] }));
  }, []);

  const handleTogglePulse = useCallback(() => setPulseEnabled((value) => !value), []);
  const handleToggleLabels = useCallback(() => setLabelsVisible((value) => !value), []);
  const handleResetView = useCallback(() => setResetToken((value) => value + 1), []);
  const handleSelectVessel = useCallback((vesselId: string | null) => {
    setSelectedVesselId(vesselId);
    setExpanded(false);
  }, []);

  // Stable identity: BodyScene calls this from an effect keyed on the solve result.
  const handleHaemodynamics = useCallback((result: HaemodynamicResult) => {
    setHaemodynamics(result);
  }, []);

  const handleBodyAvailability = useCallback((state: BodyAvailability) => {
    setBodyAvailability(state);
  }, []);

  const handleSetBlockage = useCallback(
    (vesselId: string, percent: number) => {
      setStenoses((previous) => {
        const next = { ...previous };
        if (percent <= 0) delete next[vesselId];
        else next[vesselId] = { diameterReduction: percent / 100, source: 'manual', confidence: 1 };
        return next;
      });
      if (patientId) void persistBlockage(patientId, vesselId, percent);
    },
    [patientId],
  );

  const selectedName = selectedVesselId ? network.vessels.get(selectedVesselId)?.name : null;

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
            stenoses={stenoses}
            pulseEnabled={pulseEnabled}
            onHaemodynamics={handleHaemodynamics}
            onBodyAvailability={handleBodyAvailability}
          />
        </HeartCanvas>

        <div className="twin-vignette" aria-hidden="true" />

        {/* No placeholder body is shown. A procedural humanoid cannot look like a
            real human, so the scene states what is missing instead of faking it. */}
        {bodyAvailability === 'missing' && (
          <div className="anatomy-missing" role="status">
            <p className="anatomy-missing__eyebrow">Anatomical model required</p>
            <h2>No full-body model installed</h2>
            <p>
              The scene loads <code>{ANATOMY_ASSET_BY_ID['human-body'].path}</code> and renders
              nothing until it exists. A body built from primitives would not look human and
              would misrepresent the anatomy, so it is deliberately not substituted.
            </p>
            <p className="anatomy-missing__source">
              Source and licence: <code>docs/anatomy-sources.md</code>. The vascular network is
              already authored in the same frame, so vessels register to the model as soon as it
              is present.
            </p>
          </div>
        )}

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
