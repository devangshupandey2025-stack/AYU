import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Navbar } from '../components/navigation/Navbar';
import './AboutPage.css';

export function AboutPage() {
  const navigate = useNavigate();

  const handleExploreClick = useCallback(() => {
    navigate('/');
  }, [navigate]);

  const handleMonitoringClick = useCallback(() => {
    navigate('/dashboard');
  }, [navigate]);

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
              <div className="about-pipeline-step" role="listitem">
                <span className="about-step-number">01</span>
                <h3 className="about-step-title">Measure</h3>
                <p className="about-step-desc">Synchronized continuous acquisition from multimodal sensors.</p>
              </div>

              <div className="about-pipeline-connector" aria-hidden="true">
                <span className="about-connector-line" />
              </div>

              <div className="about-pipeline-step" role="listitem">
                <span className="about-step-number">02</span>
                <h3 className="about-step-title">Understand</h3>
                <p className="about-step-desc">Signal quality validation and morphological artifact rejection.</p>
              </div>

              <div className="about-pipeline-connector" aria-hidden="true">
                <span className="about-connector-line" />
              </div>

              <div className="about-pipeline-step" role="listitem">
                <span className="about-step-number">03</span>
                <h3 className="about-step-title">Personalize</h3>
                <p className="about-step-desc">Dynamic calibration against the patient&apos;s individual baseline.</p>
              </div>

              <div className="about-pipeline-connector" aria-hidden="true">
                <span className="about-connector-line" />
              </div>

              <div className="about-pipeline-step" role="listitem">
                <span className="about-step-number">04</span>
                <h3 className="about-step-title">Correlate</h3>
                <p className="about-step-desc">Cross-sensor fusion between electrical and hemodynamic channels.</p>
              </div>

              <div className="about-pipeline-connector" aria-hidden="true">
                <span className="about-connector-line" />
              </div>

              <div className="about-pipeline-step" role="listitem">
                <span className="about-step-number">05</span>
                <h3 className="about-step-title">Detect Change</h3>
                <p className="about-step-desc">Differentiating transient fluctuations from persistent shifts.</p>
              </div>

              <div className="about-pipeline-connector" aria-hidden="true">
                <span className="about-connector-line" />
              </div>

              <div className="about-pipeline-step" role="listitem">
                <span className="about-step-number">06</span>
                <h3 className="about-step-title">Explain</h3>
                <p className="about-step-desc">Transparent reasoning for every alert and every non-alert.</p>
              </div>

              <div className="about-pipeline-connector" aria-hidden="true">
                <span className="about-connector-line" />
              </div>

              <div className="about-pipeline-step" role="listitem">
                <span className="about-step-number">07</span>
                <h3 className="about-step-title">Prioritize</h3>
                <p className="about-step-desc">Acuity ranking to surface patients requiring immediate review.</p>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================
            SECTION 4: PHYSICAL MONITORING LAYER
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

              <div className="about-hw-connector-row" aria-hidden="true">
                <div className="about-hw-line" />
                <span className="about-hw-arrow">↓</span>
                <span className="about-hw-label">Synchronous Serial Bus (I²C / ADC)</span>
              </div>

              <div className="about-microcontroller-card">
                <div className="about-mcu-badge">MICROCONTROLLER &amp; EDGE ACQUISITION</div>
                <h3 className="about-mcu-title">ESP32 Processing Node</h3>
                <p className="about-mcu-desc">
                  High-efficiency embedded microcontroller executing analog-to-digital conversion,
                  low-latency edge filtering, microsecond-accurate timestamp synchronization, and
                  secure wireless telemetry transmission to the cloud analytics pipeline.
                </p>
              </div>

              <div className="about-hw-connector-row" aria-hidden="true">
                <div className="about-hw-line" />
                <span className="about-hw-arrow">↓</span>
                <span className="about-hw-label">Encrypted Telemetry Stream</span>
              </div>

              <div className="about-mcu-target">
                <span className="about-target-pill">OccluSense Processing Engine</span>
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
            SECTION 6: SYSTEM ARCHITECTURE
            ============================================================ */}
        <section className="about-section about-architecture" aria-labelledby="about-arch-title">
          <div className="about-container">
            <p className="about-section-tag">END-TO-END FLOW</p>
            <h2 id="about-arch-title" className="about-section-heading">
              From Sensor to Insight
            </h2>
            <p className="about-section-lead">
              A robust architectural pipeline connects physical biometric sensors to actionable
              decision-support interfaces.
            </p>

            <div className="about-arch-stepper" role="list">
              <div className="about-arch-stage" role="listitem">
                <span className="about-arch-index">STAGE 01</span>
                <h3 className="about-arch-name">Physiological Signals</h3>
                <p className="about-arch-detail">Continuous biopotential and optical micro-signals from the patient.</p>
              </div>

              <div className="about-arch-flow-indicator" aria-hidden="true">→</div>

              <div className="about-arch-stage" role="listitem">
                <span className="about-arch-index">STAGE 02</span>
                <h3 className="about-arch-name">ESP32 Acquisition</h3>
                <p className="about-arch-detail">Edge digitization, analog filtering, and millisecond synchronization.</p>
              </div>

              <div className="about-arch-flow-indicator" aria-hidden="true">→</div>

              <div className="about-arch-stage" role="listitem">
                <span className="about-arch-index">STAGE 03</span>
                <h3 className="about-arch-name">Data Transmission</h3>
                <p className="about-arch-detail">Encrypted, low-latency telemetry transport to secure cloud endpoints.</p>
              </div>

              <div className="about-arch-flow-indicator" aria-hidden="true">→</div>

              <div className="about-arch-stage" role="listitem">
                <span className="about-arch-index">STAGE 04</span>
                <h3 className="about-arch-name">Processing &amp; Storage</h3>
                <p className="about-arch-detail">High-throughput time-series indexing, buffering, and baseline modeling.</p>
              </div>

              <div className="about-arch-flow-indicator" aria-hidden="true">→</div>

              <div className="about-arch-stage" role="listitem">
                <span className="about-arch-index">STAGE 05</span>
                <h3 className="about-arch-name">Signal Quality (SQA)</h3>
                <p className="about-arch-detail">Artifact rejection, noise estimation, and confidence scoring.</p>
              </div>

              <div className="about-arch-flow-indicator" aria-hidden="true">→</div>

              <div className="about-arch-stage" role="listitem">
                <span className="about-arch-index">STAGE 06</span>
                <h3 className="about-arch-name">Baseline &amp; Trend</h3>
                <p className="about-arch-detail">Longitudinal statistical modeling against personal history.</p>
              </div>

              <div className="about-arch-flow-indicator" aria-hidden="true">→</div>

              <div className="about-arch-stage" role="listitem">
                <span className="about-arch-index">STAGE 07</span>
                <h3 className="about-arch-name">Multimodal Correlation</h3>
                <p className="about-arch-detail">Cross-sensor validation between ECG and optical pulse dynamics.</p>
              </div>

              <div className="about-arch-flow-indicator" aria-hidden="true">→</div>

              <div className="about-arch-stage" role="listitem">
                <span className="about-arch-index">STAGE 08</span>
                <h3 className="about-arch-name">Event Detection</h3>
                <p className="about-arch-detail">Cluster persistent deviations into discrete physiological events.</p>
              </div>

              <div className="about-arch-flow-indicator" aria-hidden="true">→</div>

              <div className="about-arch-stage" role="listitem">
                <span className="about-arch-index">STAGE 09</span>
                <h3 className="about-arch-name">Explainable Insights</h3>
                <p className="about-arch-detail">Synthesize structured clinical rationale and confidence metrics.</p>
              </div>

              <div className="about-arch-flow-indicator" aria-hidden="true">→</div>

              <div className="about-arch-stage" role="listitem">
                <span className="about-arch-index">STAGE 10</span>
                <h3 className="about-arch-name">Monitoring &amp; Reports</h3>
                <p className="about-arch-detail">Deliver prioritized visual dashboards and longitudinal case reports.</p>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================
            SECTION 7: WHAT MAKES OCCLUSENSE DIFFERENT
            ============================================================ */}
        <section className="about-section about-different" aria-labelledby="about-different-title">
          <div className="about-container">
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

            <div className="about-five-questions">
              <h3 className="about-questions-title">The Five Core Inquiries</h3>
              <div className="about-questions-grid">
                <div className="about-question-item">
                  <span className="about-q-num">1</span>
                  <div className="about-q-content">
                    <h4 className="about-q-text">Is the signal trustworthy?</h4>
                    <p className="about-q-desc">
                      Evaluates electrode impedance, motion artifacts, and signal-to-noise ratio before
                      interpreting telemetry.
                    </p>
                  </div>
                </div>

                <div className="about-question-item">
                  <span className="about-q-num">2</span>
                  <div className="about-q-content">
                    <h4 className="about-q-text">Is this unusual for this patient?</h4>
                    <p className="about-q-desc">
                      References the patient&apos;s own circadian baseline rather than a static, one-size-fits-all
                      population standard.
                    </p>
                  </div>
                </div>

                <div className="about-question-item">
                  <span className="about-q-num">3</span>
                  <div className="about-q-content">
                    <h4 className="about-q-text">Is the change persistent?</h4>
                    <p className="about-q-desc">
                      Tracks temporal progression to separate momentary physiologic fluctuations from sustained
                      clinical decline.
                    </p>
                  </div>
                </div>

                <div className="about-question-item">
                  <span className="about-q-num">4</span>
                  <div className="about-q-content">
                    <h4 className="about-q-text">Do other signals support it?</h4>
                    <p className="about-q-desc">
                      Demands multimodal concordance between electrical conduction and mechanical peripheral
                      perfusion.
                    </p>
                  </div>
                </div>

                <div className="about-question-item">
                  <span className="about-q-num">5</span>
                  <div className="about-q-content">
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
            SECTION 8: FROM RAW DATA TO CLINICAL CONTEXT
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

            <div className="about-transformation-flow">
              {/* Step 1: Raw Data */}
              <div className="about-flow-card about-card-raw">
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

              <div className="about-flow-divider" aria-hidden="true">
                <span className="about-divider-arrow">↓</span>
              </div>

              {/* Step 2: Contextual Analysis */}
              <div className="about-flow-card about-card-context">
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

              <div className="about-flow-divider" aria-hidden="true">
                <span className="about-divider-arrow">↓</span>
              </div>

              {/* Step 3: Actionable Insight */}
              <div className="about-flow-card about-card-insight">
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

            <p className="about-demo-disclaimer">
              * The example above illustrates the system&apos;s contextual reasoning logic and does not represent an actual patient diagnostic record.
            </p>
          </div>
        </section>

        {/* ============================================================
            SECTION 9: PROJECT SCOPE & CLINICAL POSITIONING
            ============================================================ */}
        <section className="about-section about-scope" aria-labelledby="about-scope-title">
          <div className="about-container">
            <div className="about-scope-box">
              <p className="about-section-tag">PROJECT SCOPE &amp; ETHICS</p>
              <h2 id="about-scope-title" className="about-scope-title">
                Designed for Early Warning, Not Diagnosis
              </h2>
              <div className="about-scope-prose">
                <p>
                  OccluSense is currently a prototype and research-oriented clinical decision-support
                  framework. It is engineered to augment clinical awareness by continuously collecting,
                  correlating, contextualizing, explaining, and prioritizing physiological telemetry.
                </p>
                <div className="about-scope-callout">
                  <h3 className="about-callout-heading">What OccluSense Is Not</h3>
                  <ul className="about-scope-exclusions">
                    <li>It is <strong>not</strong> a certified diagnostic medical device.</li>
                    <li>It is <strong>not</strong> a replacement for trained medical professionals or clinical judgment.</li>
                    <li>It <strong>never</strong> autonomously diagnoses disease or prescribes therapeutic interventions.</li>
                  </ul>
                </div>
                <p className="about-scope-summary">
                  Its sole mission is to serve as an intelligent early-warning assistant—highlighting
                  patients who appear to be departing from their stable baseline so care teams can
                  intervene before decompensation occurs.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================
            SECTION 10: CLOSING STATEMENT & NAVIGATION ACTIONS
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
      </main>
    </div>
  );
}
