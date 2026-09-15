import { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Navbar } from '../components/navigation/Navbar';
import './AboutPage.css';

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max);
}

function smoothstep(min: number, max: number, value: number): number {
  const x = clamp((value - min) / (max - min), 0, 1);
  return x * x * (3 - 2 * x);
}

export function AboutPage() {
  const navigate = useNavigate();

  const handleExploreClick = useCallback(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    navigate('/');
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    });
  }, [navigate]);

  const handleMonitoringClick = useCallback(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    navigate('/dashboard');
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    });
  }, [navigate]);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, []);

  // Architecture Section Scroll-Driven Progressive Reveal Refs
  const archSectionRef = useRef<HTMLElement>(null);
  const archStageContainerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);

  // Smooth, frame-rate independent damped scroll animation for architecture reveal
  useEffect(() => {
    const section = archSectionRef.current;
    if (!section || typeof window === 'undefined') return;

    // Check prefers-reduced-motion
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    let rafId: number | null = null;
    let targetProgress = 0;
    let displayProgress = 0;
    let lastTime = performance.now();

    const getTargetProgress = (): number => {
      const container = archStageContainerRef.current;
      const targetEl = container || section;
      if (!targetEl) return 0;
      const rect = targetEl.getBoundingClientRect();
      const h = window.innerHeight;
      const start = h * 0.70;
      const end = h * 0.08;
      const travelDist = start - end;
      return clamp((start - rect.top) / travelDist, 0, 1);
    };

    const applyTransforms = (progress: number) => {
      const isWide = window.innerWidth >= 1024;
      if (!isWide) return;

      const container = archStageContainerRef.current;
      const width = container ? container.clientWidth : 1200;
      const colStep = width / 5;
      const yTop = -115;
      const yBottom = 115;

      // Exact approved 10-stage choreography timeline in natural continuous scroll:
      // 0.00-0.07: Stage 1 only (centered)
      // 0.07-0.17: Stage 2 separates
      // 0.17-0.27: Stage 3 separates
      // 0.27-0.37: Stage 4 separates
      // 0.37-0.47: Stage 5 separates
      // 0.47-0.53: brief top-row hold
      // 0.53-0.62: Stage 6 descends from Stage 1
      // 0.62-0.71: Stage 7 descends from Stage 2
      // 0.71-0.80: Stage 8 descends from Stage 3
      // 0.80-0.89: Stage 9 descends from Stage 4
      // 0.89-0.97: Stage 10 descends from Stage 5
      // 0.97-1.00: Completed 5x2 state hold

      let k = 1;
      let s2Op = 0, s3Op = 0, s4Op = 0, s5Op = 0;
      let s2Sc = 0.94, s3Sc = 0.94, s4Sc = 0.94, s5Sc = 0.94;

      if (progress < 0.07) {
        k = 1;
      } else if (progress < 0.17) {
        const t = smoothstep(0.07, 0.17, progress);
        k = 1 + t;
        s2Op = t;
        s2Sc = 0.94 + 0.06 * t;
      } else if (progress < 0.27) {
        const t = smoothstep(0.17, 0.27, progress);
        k = 2 + t;
        s2Op = 1;
        s2Sc = 1;
        s3Op = t;
        s3Sc = 0.94 + 0.06 * t;
      } else if (progress < 0.37) {
        const t = smoothstep(0.27, 0.37, progress);
        k = 3 + t;
        s2Op = 1; s2Sc = 1;
        s3Op = 1; s3Sc = 1;
        s4Op = t;
        s4Sc = 0.94 + 0.06 * t;
      } else if (progress < 0.47) {
        const t = smoothstep(0.37, 0.47, progress);
        k = 4 + t;
        s2Op = 1; s2Sc = 1;
        s3Op = 1; s3Sc = 1;
        s4Op = 1; s4Sc = 1;
        s5Op = t;
        s5Sc = 0.94 + 0.06 * t;
      } else {
        k = 5;
        s2Op = 1; s2Sc = 1;
        s3Op = 1; s3Sc = 1;
        s4Op = 1; s4Sc = 1;
        s5Op = 1; s5Sc = 1;
      }

      const topOpacities = [1, s2Op, s3Op, s4Op, s5Op];
      const topScales = [1, s2Sc, s3Sc, s4Sc, s5Sc];

      // Update top row cards (0..4)
      for (let i = 0; i < 5; i++) {
        const card = cardRefs.current[i];
        if (!card) continue;
        const targetX = (i - (k - 1) / 2) * colStep;
        card.style.transform = `translate3d(${targetX.toFixed(2)}px, ${yTop}px, 0) scale(${topScales[i].toFixed(4)})`;
        card.style.opacity = `${topOpacities[i].toFixed(4)}`;
      }

      // Phase 2: Vertical splits for bottom row cards (5..9)
      const verticalBands = [
        [0.53, 0.62], // Stage 6 from Stage 1 (col 0)
        [0.62, 0.71], // Stage 7 from Stage 2 (col 1)
        [0.71, 0.80], // Stage 8 from Stage 3 (col 2)
        [0.80, 0.89], // Stage 9 from Stage 4 (col 3)
        [0.89, 0.97], // Stage 10 from Stage 5 (col 4)
      ];

      for (let c = 0; c < 5; c++) {
        const card = cardRefs.current[5 + c];
        if (!card) continue;
        const [bStart, bEnd] = verticalBands[c];
        const targetX = (c - 2) * colStep;

        let tVal = 0;
        if (progress >= bEnd) {
          tVal = 1;
        } else if (progress > bStart) {
          tVal = smoothstep(bStart, bEnd, progress);
        }

        const currentY = yTop + (yBottom - yTop) * tVal;
        const scaleVal = 0.94 + 0.06 * tVal;

        card.style.transform = `translate3d(${targetX.toFixed(2)}px, ${currentY.toFixed(2)}px, 0) scale(${scaleVal.toFixed(4)})`;
        card.style.opacity = `${tVal.toFixed(4)}`;
      }
    };

    const updateFrame = (now: number) => {
      const deltaTime = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      // Frame-rate independent exponential smoothing (damping ~16 for responsive, smooth tracking)
      const alpha = 1 - Math.exp(-16 * deltaTime);
      displayProgress += (targetProgress - displayProgress) * alpha;

      if (Math.abs(targetProgress - displayProgress) < 0.0003) {
        displayProgress = targetProgress;
      }

      applyTransforms(displayProgress);

      if (displayProgress !== targetProgress) {
        rafId = window.requestAnimationFrame(updateFrame);
      } else {
        rafId = null;
      }
    };

    const handleScroll = () => {
      targetProgress = getTargetProgress();
      if (rafId === null) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(updateFrame);
      }
    };

    // Initial positioning
    targetProgress = getTargetProgress();
    displayProgress = targetProgress;
    applyTransforms(displayProgress);

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll, { passive: true });

    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, []);

  return (
    <div className="about-page-wrapper">
      <Navbar />

      <main id="main-content" className="about-page" tabIndex={-1}>
        {/* ============================================================
            SECTION 1: HERO / INTRODUCTION
            ============================================================ */}
        <section className="about-section about-hero" aria-labelledby="about-hero-title">
          <div className="about-container">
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
          </div>
        </section>

        {/* ============================================================
            SECTION 2: WHY OCCLUSENSE EXISTS
            ============================================================ */}
        <section className="about-section about-why" aria-labelledby="about-why-title">
          <div className="about-container">
            <div className="about-split-grid">
              <div className="about-split-statement">
                <p className="about-section-tag">THE PROBLEM</p>
                <h2 id="about-why-title" className="about-section-heading">
                  Why OccluSense Exists
                </h2>
                <div className="about-callout-quote">
                  <span className="about-quote-mark">&ldquo;</span>
                  Normal is personal.
                </div>
              </div>
              <div className="about-split-body">
                <p>
                  Traditional hospital and ambulatory monitoring frequently evaluates telemetry
                  through isolated measurements, rigid single-sensor thresholds, and generalized
                  population ranges. Under this paradigm, a momentary motion artifact or brief benign
                  spike triggers an alert without clinical context, directly contributing to alarm
                  fatigue across care units.
                </p>
                <p>
                  Conversely, a subtle physiological deterioration may progress silently because each
                  individual measurement remains technically inside the textbook &ldquo;normal&rdquo;
                  boundary—even though it represents a profound and hazardous departure for that
                  specific patient.
                </p>
                <p className="about-highlight-copy">
                  OccluSense is designed around a different fundamental question:
                  <br />
                  <strong className="about-emphasis">
                    Is this patient meaningfully changing from their own normal state?
                  </strong>
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================
            SECTION 3: HOW OCCLUSENSE THINKS (PROCESSING PIPELINE)
            ============================================================ */}
        <section className="about-section about-pipeline-section" aria-labelledby="about-pipeline-title">
          <div className="about-container">
            <p className="about-section-tag">PROCESSING PHILOSOPHY</p>
            <h2 id="about-pipeline-title" className="about-section-heading">
              How OccluSense Thinks
            </h2>
            <p className="about-section-lead">
              A continuous cognitive telemetry pipeline transforms raw electrical and optical pulses
              into contextualized, explainable clinical intelligence.
            </p>

            <div className="about-pipeline" role="list">
              {/* TOP ROW: 4 stages */}
              <div className="about-pipeline-row about-pipeline-row-top">
                <div className="about-pipeline-step" role="listitem">
                  <span className="about-step-number">01</span>
                  <h3 className="about-step-title">Measure</h3>
                  <p className="about-step-desc">Synchronized continuous acquisition from multimodal sensors.</p>
                </div>

                <div className="about-pipeline-step" role="listitem">
                  <span className="about-step-number">02</span>
                  <h3 className="about-step-title">Understand</h3>
                  <p className="about-step-desc">Signal quality validation and morphological artifact rejection.</p>
                </div>

                <div className="about-pipeline-step" role="listitem">
                  <span className="about-step-number">03</span>
                  <h3 className="about-step-title">Personalize</h3>
                  <p className="about-step-desc">Dynamic calibration against the patient&apos;s individual baseline.</p>
                </div>

                <div className="about-pipeline-step" role="listitem">
                  <span className="about-step-number">04</span>
                  <h3 className="about-step-title">Correlate</h3>
                  <p className="about-step-desc">Cross-sensor fusion between electrical and hemodynamic channels.</p>
                </div>
              </div>

              {/* BOTTOM ROW: 3 stages (centered relative to top row) */}
              <div className="about-pipeline-row about-pipeline-row-bottom">
                <div className="about-pipeline-step" role="listitem">
                  <span className="about-step-number">05</span>
                  <h3 className="about-step-title">Detect Change</h3>
                  <p className="about-step-desc">Differentiating transient fluctuations from persistent shifts.</p>
                </div>

                <div className="about-pipeline-step" role="listitem">
                  <span className="about-step-number">06</span>
                  <h3 className="about-step-title">Explain</h3>
                  <p className="about-step-desc">Transparent reasoning for every alert and every non-alert.</p>
                </div>

                <div className="about-pipeline-step" role="listitem">
                  <span className="about-step-number">07</span>
                  <h3 className="about-step-title">Prioritize</h3>
                  <p className="about-step-desc">Acuity ranking to surface patients requiring immediate review.</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================
            SECTION 4: PHYSICAL MONITORING LAYER (ENHANCED FLOWCHART)
            ============================================================ */}
        <section className="about-section about-hardware" aria-labelledby="about-hardware-title">
          <div className="about-container">
            <p className="about-section-tag">HARDWARE SPECIFICATION</p>
            <h2 id="about-hardware-title" className="about-section-heading">
              The Physical Monitoring Layer
            </h2>
            <p className="about-section-lead">
              The current OccluSense prototype relies on a targeted, highly responsive physical
              sensing architecture focused on cardiac electrophysiology and peripheral hemodynamics.
            </p>

            <div className="about-hardware-layout">
              {/* Sensor Nodes */}
              <div className="about-sensor-group">
                <div className="about-node-card">
                  <div className="about-node-header">
                    <span className="about-node-badge">ELECTRICAL</span>
                    <h3 className="about-node-title">ECG Sensor</h3>
                  </div>
                  <p className="about-node-desc">
                    Captures biopotential cardiac waveforms, ST segment dynamics, conduction intervals,
                    and electrical rhythm morphology.
                  </p>
                </div>

                <div className="about-node-card">
                  <div className="about-node-header">
                    <span className="about-node-badge">HEMODYNAMIC</span>
                    <h3 className="about-node-title">Pulse / Heartbeat</h3>
                  </div>
                  <p className="about-node-desc">
                    Measures peripheral arterial pulse waves, mechanical beat intervals, and heart rate
                    variability dynamics.
                  </p>
                </div>

                <div className="about-node-card">
                  <div className="about-node-header">
                    <span className="about-node-badge">OPTICAL</span>
                    <h3 className="about-node-title">SpO₂ Sensor</h3>
                  </div>
                  <p className="about-node-desc">
                    Continuous photoplethysmography monitoring peripheral capillary oxygen saturation and
                    perfusion index.
                  </p>
                </div>
              </div>

              {/* Enhanced 3-Stem Converging Flowchart Connector */}
              <div className="about-hw-converging-connector" aria-hidden="true">
                <svg viewBox="0 0 600 65" className="about-converging-svg" preserveAspectRatio="none">
                  {/* Stem from ECG (left) */}
                  <path d="M 100 0 V 30 H 300" fill="none" stroke="rgba(255,255,255,0.60)" strokeWidth="1.75" />
                  {/* Stem from Pulse (center) */}
                  <path d="M 300 0 V 30" fill="none" stroke="rgba(255,255,255,0.60)" strokeWidth="1.75" />
                  {/* Stem from SpO2 (right) */}
                  <path d="M 500 0 V 30 H 300" fill="none" stroke="rgba(255,255,255,0.60)" strokeWidth="1.75" />
                  {/* Central Trunk down to ESP32 */}
                  <line x1="300" y1="30" x2="300" y2="52" stroke="rgba(255,255,255,0.85)" strokeWidth="2" />
                  <polygon points="293,50 300,62 307,50" fill="rgba(255,255,255,0.85)" />
                </svg>
                <div className="about-hw-mobile-arrow-wrap" aria-hidden="true">
                  <svg viewBox="0 0 24 55" className="about-hw-mobile-svg">
                    <line x1="12" y1="0" x2="12" y2="42" stroke="rgba(255,255,255,0.75)" strokeWidth="2" />
                    <polygon points="6,40 12,52 18,40" fill="rgba(255,255,255,0.75)" />
                  </svg>
                </div>
                <span className="about-hw-bus-label">Synchronous Serial Telemetry Bus (I²C / High-Speed ADC)</span>
              </div>

              {/* ESP32 Processing Node */}
              <div className="about-microcontroller-card">
                <div className="about-mcu-badge">MICROCONTROLLER &amp; EDGE ACQUISITION</div>
                <h3 className="about-mcu-title">ESP32 Processing Node</h3>
                <p className="about-mcu-desc">
                  High-efficiency embedded microcontroller executing analog-to-digital conversion,
                  low-latency edge filtering, microsecond-accurate timestamp synchronization, and
                  secure wireless telemetry transmission to the cloud analytics pipeline.
                </p>
              </div>

              {/* Vertical Connector: ESP32 to Engine */}
              <div className="about-hw-stream-connector" aria-hidden="true">
                <div className="about-stream-line-wrap">
                  <svg viewBox="0 0 24 55" className="about-stream-svg">
                    <line x1="12" y1="0" x2="12" y2="42" stroke="rgba(255,255,255,0.75)" strokeWidth="2" />
                    <polygon points="6,40 12,52 18,40" fill="rgba(255,255,255,0.75)" />
                  </svg>
                </div>
                <span className="about-stream-label">Encrypted Telemetry Stream</span>
              </div>

              {/* OccluSense Processing Engine — Rectangular Architecture Node (NOT a button) */}
              <div className="about-processing-engine-node">
                <div className="about-engine-node-inner">
                  <div className="about-engine-badge">CENTRAL ANALYTICS ENGINE</div>
                  <h3 className="about-engine-title">OccluSense Processing Engine</h3>
                  <p className="about-engine-desc">
                    Cloud analytics layer coordinating multi-sensor cross-correlation, longitudinal baseline
                    modeling, and explainable decision-support synthesis.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================
            SECTION 5: INTELLIGENCE LAYER (BEYOND MEASUREMENT)
            ============================================================ */}
        <section className="about-section about-intelligence" aria-labelledby="about-intelligence-title">
          <div className="about-container">
            <p className="about-section-tag">ANALYTIC CAPABILITIES</p>
            <h2 id="about-intelligence-title" className="about-section-heading">
              Beyond Measurement
            </h2>
            <p className="about-section-lead">
              Raw sensor streams are insufficient for clinical decision-making. OccluSense implements
              deep analytical intelligence across five structured domains.
            </p>

            <div className="about-categories-list">
              {/* Category 01 */}
              <div className="about-category-row">
                <div className="about-category-header">
                  <span className="about-category-num">01</span>
                  <div className="about-category-meta">
                    <h3 className="about-category-title">Personalization</h3>
                    <p className="about-category-subtitle">Calibrated to the individual rather than the crowd</p>
                  </div>
                </div>
                <div className="about-category-items">
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Personalized Baseline</h4>
                    <p className="about-intel-desc">
                      Instead of relying solely on population averages, OccluSense continuously
                      establishes an evolving picture of what is normal for the specific patient
                      across resting periods, activity, and circadian cycles.
                    </p>
                  </div>
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Deviation from Own Normal</h4>
                    <p className="about-intel-desc">
                      Detects subtle physiological drifts that remain technically within generic
                      normal ranges but represent a significant and meaningful departure for this
                      particular patient.
                    </p>
                  </div>
                </div>
              </div>

              {/* Category 02 */}
              <div className="about-category-row">
                <div className="about-category-header">
                  <span className="about-category-num">02</span>
                  <div className="about-category-meta">
                    <h3 className="about-category-title">Multimodal Understanding</h3>
                    <p className="about-category-subtitle">Cross-sensor fusion across electrical and optical signals</p>
                  </div>
                </div>
                <div className="about-category-items">
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Multimodal Sensor Fusion</h4>
                    <p className="about-intel-desc">
                      Evaluates ECG, pulse rate, and peripheral oxygen saturation (SpO₂) together
                      rather than interpreting each telemetry channel as an isolated silo.
                    </p>
                  </div>
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Cross-Sensor Correlation</h4>
                    <p className="about-intel-desc">
                      Checks whether changes observed in one physiological signal are supported or
                      refuted by accompanying signals, separating systemic shifts from localized
                      artifacts.
                    </p>
                  </div>
                </div>
              </div>

              {/* Category 03 */}
              <div className="about-category-row">
                <div className="about-category-header">
                  <span className="about-category-num">03</span>
                  <div className="about-category-meta">
                    <h3 className="about-category-title">Temporal Intelligence</h3>
                    <p className="about-category-subtitle">Understanding dynamics, persistence, and recovery over time</p>
                  </div>
                </div>
                <div className="about-category-items">
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Longitudinal Trend Analysis</h4>
                    <p className="about-intel-desc">
                      Looks beyond isolated instantaneous readings to evaluate how the patient&apos;s
                      physiological state evolves over hours and days.
                    </p>
                  </div>
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Persistence Analysis</h4>
                    <p className="about-intel-desc">
                      Distinguishes short-lived physiological spikes from sustained patterns that
                      indicate genuine patient deterioration.
                    </p>
                  </div>
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Physiological Event Detection</h4>
                    <p className="about-intel-desc">
                      Recognizes meaningful periods of collective change, grouping related variations
                      into coherent clinical episodes rather than sporadic notifications.
                    </p>
                  </div>
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Recovery Analysis</h4>
                    <p className="about-intel-desc">
                      Monitors how effectively physiological parameters return toward baseline
                      following an event, providing crucial diagnostic clues regarding cardiac
                      reserve.
                    </p>
                  </div>
                </div>
              </div>

              {/* Category 04 */}
              <div className="about-category-row">
                <div className="about-category-header">
                  <span className="about-category-num">04</span>
                  <div className="about-category-meta">
                    <h3 className="about-category-title">Trust &amp; Explainability</h3>
                    <p className="about-category-subtitle">Confidence estimation and transparent decision-making</p>
                  </div>
                </div>
                <div className="about-category-items">
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Signal Quality Assessment</h4>
                    <p className="about-intel-desc">
                      Determines whether incoming sensor data is sufficiently reliable to support
                      clinical interpretation. Degraded signals suppress alarms rather than producing
                      false positives.
                    </p>
                  </div>
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Data Confidence Metrics</h4>
                    <p className="about-intel-desc">
                      Associates every system conclusion with a clear confidence score derived from
                      signal fidelity, sensor agreement, and historical stability.
                    </p>
                  </div>
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Explainable Alerts</h4>
                    <p className="about-intel-desc">
                      Alerts explicitly communicate why they were triggered—including contributing
                      channels, baseline delta, and duration.
                    </p>
                  </div>
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Explainable Non-Alerts</h4>
                    <p className="about-intel-desc">
                      Transparently logs why an unusual measurement was not escalated—citing poor
                      signal quality, transient duration, or lack of corroboration from other sensors.
                    </p>
                  </div>
                </div>
              </div>

              {/* Category 05 */}
              <div className="about-category-row">
                <div className="about-category-header">
                  <span className="about-category-num">05</span>
                  <div className="about-category-meta">
                    <h3 className="about-category-title">Clinical Interpretation</h3>
                    <p className="about-category-subtitle">Contextual narrative and decision support</p>
                  </div>
                </div>
                <div className="about-category-items">
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Patient-State Change Intelligence</h4>
                    <p className="about-intel-desc">
                      Translates complex multidimensional sensor streams into a coherent clinical
                      narrative describing how the patient&apos;s condition is trending.
                    </p>
                  </div>
                  <div className="about-intel-item">
                    <h4 className="about-intel-title">Clinical Prioritization</h4>
                    <p className="about-intel-desc">
                      Helps care teams triage attention by surfacing patients exhibiting persistent,
                      corroborated, and statistically meaningful deterioration.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================
            SECTION 6: SYSTEM ARCHITECTURE (NATURAL CONTINUOUS SCROLL)
            ============================================================ */}
        <section
          ref={archSectionRef}
          className="about-section about-architecture-scroll"
          aria-labelledby="about-arch-title"
        >
          <div className="about-container about-container-wide">
              <div className="about-arch-header-wrap">
                <p className="about-section-tag">END-TO-END FLOW</p>
                <h2 id="about-arch-title" className="about-section-heading">
                  From Sensor to Insight
                </h2>
                <p className="about-section-lead">
                  A robust architectural pipeline connects physical biometric sensors to actionable
                  decision-support interfaces.
                </p>
              </div>

              {/* Animated 5x2 Spatial Stage (Zero arrows - spatial motion communicates flow) */}
              <div ref={archStageContainerRef} className="about-arch-spatial-viewport" role="list">
                {/* 10 Architectural Stages */}
                {[
                  {
                    idx: 'STAGE 01',
                    name: 'Physiological Signals',
                    detail: 'Continuous biopotential and optical micro-signals from the patient.',
                  },
                  {
                    idx: 'STAGE 02',
                    name: 'ESP32 Acquisition',
                    detail: 'Edge digitization, analog filtering, and millisecond synchronization.',
                  },
                  {
                    idx: 'STAGE 03',
                    name: 'Data Transmission',
                    detail: 'Encrypted, low-latency telemetry transport to secure cloud endpoints.',
                  },
                  {
                    idx: 'STAGE 04',
                    name: 'Processing & Storage',
                    detail: 'High-throughput time-series indexing, buffering, and baseline modeling.',
                  },
                  {
                    idx: 'STAGE 05',
                    name: 'Signal Quality (SQA)',
                    detail: 'Artifact rejection, noise estimation, and confidence scoring.',
                  },
                  {
                    idx: 'STAGE 06',
                    name: 'Baseline & Trend',
                    detail: 'Longitudinal statistical modeling against personal history.',
                  },
                  {
                    idx: 'STAGE 07',
                    name: 'Multimodal Correlation',
                    detail: 'Cross-sensor validation between ECG and optical pulse dynamics.',
                  },
                  {
                    idx: 'STAGE 08',
                    name: 'Event Detection',
                    detail: 'Cluster persistent deviations into discrete physiological events.',
                  },
                  {
                    idx: 'STAGE 09',
                    name: 'Explainable Insights',
                    detail: 'Synthesize structured clinical rationale and confidence metrics.',
                  },
                  {
                    idx: 'STAGE 10',
                    name: 'Monitoring & Reports',
                    detail: 'Deliver prioritized visual dashboards and longitudinal case reports.',
                  },
                ].map((stg, i) => (
                  <div
                    key={stg.idx}
                    ref={(el) => { cardRefs.current[i] = el; }}
                    className={`about-arch-dynamic-card about-arch-card-${i < 5 ? 'top' : 'bottom'}`}
                    role="listitem"
                  >
                    <span className="about-arch-index">{stg.idx}</span>
                    <h3 className="about-arch-name">{stg.name}</h3>
                    <p className="about-arch-detail">{stg.detail}</p>
                  </div>
                ))}
              </div>
            </div>
        </section>

        {/* ============================================================
            SECTION 7: WHAT MAKES OCCLUSENSE DIFFERENT (WAVE CONNECTORS)
            ============================================================ */}
        <section className="about-section about-different" aria-labelledby="about-different-title">
          <div className="about-container about-container-wide">
            <p className="about-section-tag">CORE DIFFERENTIATOR</p>
            <h2 id="about-different-title" className="about-section-heading">
              What Makes OccluSense Different
            </h2>

            <div className="about-core-statement">
              <p className="about-statement-premise">
                OccluSense does not ask only: <span className="about-text-dim">Is this reading abnormal?</span>
              </p>
              <p className="about-statement-core">
                It asks: <span className="about-statement-highlight">Is this patient changing?</span>
              </p>
            </div>

            {/* Five Core Questions with Clean Alternating Stepped Connectors */}
            <div className="about-five-questions-flow">
              <h3 className="about-questions-title">The Five Core Inquiries</h3>

              <div className="about-questions-interactive-container">
                {/* Responsive SVG Stepped / Orthogonal Connectors Layer */}
                <svg
                  className="about-questions-stepped-svg"
                  viewBox="0 0 1000 320"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <defs>
                    <marker
                      id="arrow-stepped"
                      viewBox="0 0 10 10"
                      refX="7"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto"
                    >
                      <path d="M 0 2 L 7 5 L 0 8 z" fill="rgba(255,255,255,0.78)" />
                    </marker>
                  </defs>

                  {/* 1 -> 2: TOP connector (UP -> RIGHT -> DOWN into Card 2) */}
                  <path
                    d="M 160 70 V 42 A 12 12 0 0 1 172 30 H 228 A 12 12 0 0 1 240 42 V 66"
                    fill="none"
                    stroke="rgba(255,255,255,0.72)"
                    strokeWidth="1.75"
                    markerEnd="url(#arrow-stepped)"
                  />

                  {/* 2 -> 3: BOTTOM connector (DOWN -> RIGHT -> UP into Card 3) */}
                  <path
                    d="M 360 250 V 278 A 12 12 0 0 0 372 290 H 428 A 12 12 0 0 0 440 278 V 254"
                    fill="none"
                    stroke="rgba(255,255,255,0.72)"
                    strokeWidth="1.75"
                    markerEnd="url(#arrow-stepped)"
                  />

                  {/* 3 -> 4: TOP connector (UP -> RIGHT -> DOWN into Card 4) */}
                  <path
                    d="M 560 70 V 42 A 12 12 0 0 1 572 30 H 628 A 12 12 0 0 1 640 42 V 66"
                    fill="none"
                    stroke="rgba(255,255,255,0.72)"
                    strokeWidth="1.75"
                    markerEnd="url(#arrow-stepped)"
                  />

                  {/* 4 -> 5: BOTTOM connector (DOWN -> RIGHT -> UP into Card 5) */}
                  <path
                    d="M 760 250 V 278 A 12 12 0 0 0 772 290 H 828 A 12 12 0 0 0 840 278 V 254"
                    fill="none"
                    stroke="rgba(255,255,255,0.72)"
                    strokeWidth="1.75"
                    markerEnd="url(#arrow-stepped)"
                  />
                </svg>

                {/* 5 Cards Row */}
                <div className="about-questions-row">
                  <div className="about-question-card">
                    <span className="about-q-num">1</span>
                    <h4 className="about-q-text">Is the signal trustworthy?</h4>
                    <p className="about-q-desc">
                      Evaluates electrode impedance, motion artifacts, and signal-to-noise ratio before
                      interpreting telemetry.
                    </p>
                  </div>

                  <div className="about-question-card">
                    <span className="about-q-num">2</span>
                    <h4 className="about-q-text">Is this unusual for this patient?</h4>
                    <p className="about-q-desc">
                      References the patient&apos;s own circadian baseline rather than a static, one-size-fits-all
                      population standard.
                    </p>
                  </div>

                  <div className="about-question-card">
                    <span className="about-q-num">3</span>
                    <h4 className="about-q-text">Is the change persistent?</h4>
                    <p className="about-q-desc">
                      Tracks temporal progression to separate momentary physiologic fluctuations from sustained
                      clinical decline.
                    </p>
                  </div>

                  <div className="about-question-card">
                    <span className="about-q-num">4</span>
                    <h4 className="about-q-text">Do other signals support it?</h4>
                    <p className="about-q-desc">
                      Demands multimodal concordance between electrical conduction and mechanical peripheral
                      perfusion.
                    </p>
                  </div>

                  <div className="about-question-card">
                    <span className="about-q-num">5</span>
                    <h4 className="about-q-text">Does the pattern justify escalation?</h4>
                    <p className="about-q-desc">
                      Weighs severity, persistence, and confidence to protect clinicians from alarm fatigue.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================
            SECTION 8: FROM RAW DATA TO CLINICAL CONTEXT (STAGGERED TRIAD)
            ============================================================ */}
        <section className="about-section about-context-demo" aria-labelledby="about-context-title">
          <div className="about-container">
            <p className="about-section-tag">COGNITIVE DEMONSTRATION</p>
            <h2 id="about-context-title" className="about-section-heading">
              From Raw Data to Clinical Context
            </h2>
            <p className="about-section-lead">
              A concrete comparison between typical telemetry alerting and OccluSense contextualization.
            </p>

            {/* Staggered Triad Layout: Center card sits higher, lateral diagonal curves connect them */}
            <div className="about-triad-wrapper">
              <div className="about-triad-grid">
                {/* Step 1: Raw Readings (Left / Lower) */}
                <div className="about-triad-card about-triad-left">
                  <div className="about-card-badge">STEP 1 · RAW READINGS</div>
                  <h3 className="about-card-title">Isolated Telemetry</h3>
                  <div className="about-data-box">
                    <div className="about-data-line">
                      <span className="about-data-label">Heart Rate</span>
                      <span className="about-data-value">108 BPM</span>
                    </div>
                    <div className="about-data-line">
                      <span className="about-data-label">SpO₂</span>
                      <span className="about-data-value">93%</span>
                    </div>
                    <div className="about-data-line">
                      <span className="about-data-label">ECG Channel</span>
                      <span className="about-data-value">Morphology variation detected</span>
                    </div>
                  </div>
                  <p className="about-flow-note">
                    Standard monitors trigger fragmented alarms on single threshold breaches without context.
                  </p>
                </div>

                {/* Diagonal Connector 1: Left to Elevated Center */}
                <div className="about-triad-connector about-triad-connector-left" aria-hidden="true">
                  <svg viewBox="0 0 100 80" className="about-triad-svg">
                    <defs>
                      <marker id="arrow-triad-1" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto">
                        <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="rgba(255,255,255,0.65)" />
                      </marker>
                    </defs>
                    <path
                      d="M 0 70 C 40 70, 50 15, 95 15"
                      fill="none"
                      stroke="rgba(255,255,255,0.50)"
                      strokeWidth="1.75"
                      markerEnd="url(#arrow-triad-1)"
                    />
                  </svg>
                </div>

                {/* Step 2: Contextual Analysis (Center / Higher / Elevated) */}
                <div className="about-triad-card about-triad-center">
                  <div className="about-card-badge">STEP 2 · CONTEXTUAL ANALYSIS</div>
                  <h3 className="about-card-title">Multimodal Evaluation</h3>
                  <ul className="about-context-list">
                    <li>
                      <strong>Baseline Deviation:</strong> Heart rate is elevated +24 BPM above patient&apos;s resting baseline (84 BPM).
                    </li>
                    <li>
                      <strong>Cross-Sensor Corroboration:</strong> SpO₂ declined 4% concurrently with the heart rate acceleration.
                    </li>
                    <li>
                      <strong>Temporal Persistence:</strong> The altered state has persisted continuously for 14 minutes.
                    </li>
                    <li>
                      <strong>Data Confidence:</strong> Signal quality index is 94% with valid electrode impedance.
                    </li>
                  </ul>
                </div>

                {/* Diagonal Connector 2: Elevated Center to Right */}
                <div className="about-triad-connector about-triad-connector-right" aria-hidden="true">
                  <svg viewBox="0 0 100 80" className="about-triad-svg">
                    <defs>
                      <marker id="arrow-triad-2" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto">
                        <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="rgba(255,255,255,0.65)" />
                      </marker>
                    </defs>
                    <path
                      d="M 5 15 C 50 15, 60 70, 100 70"
                      fill="none"
                      stroke="rgba(255,255,255,0.50)"
                      strokeWidth="1.75"
                      markerEnd="url(#arrow-triad-2)"
                    />
                  </svg>
                </div>

                {/* Step 3: Actionable Insight (Right / Lower) */}
                <div className="about-triad-card about-triad-right">
                  <div className="about-card-badge">STEP 3 · ACTIONABLE INSIGHT</div>
                  <h3 className="about-card-title">Clinical Decision Support</h3>
                  <div className="about-insight-body">
                    <p className="about-insight-statement">
                      <strong>Persistent Hemodynamic &amp; Electrical Shift:</strong> Meaningful physiological
                      deterioration detected with high confidence (92%).
                    </p>
                    <div className="about-insight-meta">
                      <span className="about-priority-badge">ELEVATED REVIEW PRIORITY</span>
                      <span className="about-rationale">Rationale: Multi-sensor concordance &middot; 14 min sustained deviation</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Required Demonstration Disclaimer directly under the 3 panels */}
              <p className="about-demo-disclaimer">
                * The example above illustrates the system&apos;s contextual reasoning logic and does not represent an actual patient diagnostic record.
              </p>
            </div>
          </div>
        </section>

        {/* ============================================================
            SECTION 9: CLOSING STATEMENT & NAVIGATION ACTIONS
            (Now comes BEFORE the legal project disclaimer)
            ============================================================ */}
        <section className="about-section about-closing" aria-labelledby="about-closing-statement">
          <div className="about-container">
            <div className="about-closing-content">
              <blockquote id="about-closing-statement" className="about-closing-quote">
                &ldquo;The goal is not more data.
                <br />
                The goal is understanding what changed,
                <br />
                <span className="about-quote-serif">why it matters,</span>
                <br />
                and who needs attention.&rdquo;
              </blockquote>

              <div className="about-action-group">
                <button
                  type="button"
                  className="about-action-btn about-action-primary"
                  onClick={handleExploreClick}
                >
                  Explore the Heart
                </button>
                <button
                  type="button"
                  className="about-action-btn about-action-secondary"
                  onClick={handleMonitoringClick}
                >
                  Open Monitoring
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================
            SECTION 10: PROJECT SCOPE & LEGAL DISCLAIMER
            (Subtle, Understated Footer Notice at Very Bottom of Page)
            ============================================================ */}
        <footer className="about-scope-footer" aria-labelledby="about-scope-notice-title">
          <div className="about-container about-container-narrow">
            <div className="about-scope-footer-content">
              <p id="about-scope-notice-title" className="about-scope-footer-tag">
                RESEARCH PROTOTYPE NOTICE &amp; CLINICAL SCOPE
              </p>
              <p className="about-scope-footer-text">
                OccluSense is currently a prototype and research-oriented clinical decision-support
                framework engineered to augment clinical awareness by collecting, correlating,
                contextualizing, explaining, and prioritizing physiological telemetry. It is not a
                certified diagnostic medical device, is not a replacement for trained medical
                professionals or clinical judgment, and never autonomously diagnoses disease or prescribes
                therapeutic interventions. All telemetry interpretations serve solely as assistive
                decision-support information to be evaluated by licensed medical personnel.
              </p>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
