import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Navbar } from '../components/navigation/Navbar';
import './LegalPages.css';

export function TermsPage() {
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, []);

  return (
    <div className="legal-page-wrapper">
      <Navbar />

      <main id="main-content" className="legal-page" tabIndex={-1}>
        <div className="legal-container">
          <header className="legal-header">
            <div className="legal-back-nav">
              <Link to="/signup" className="legal-back-link">
                <span aria-hidden="true">←</span> Back to sign up
              </Link>
            </div>
            <p className="legal-eyebrow">OCCLUSENSE / LEGAL</p>
            <h1 className="legal-title">TERMS OF SERVICE</h1>
            <div className="legal-meta-bar">
              <div className="legal-meta-item">
                <span>Last updated:</span>
                <strong>September 15, 2026</strong>
              </div>
              <div className="legal-meta-badge">
                Research Prototype
              </div>
            </div>
          </header>

          <article className="legal-article">
            {/* Section 1 */}
            <section className="legal-section" aria-labelledby="terms-section-1">
              <h2 id="terms-section-1" className="legal-section-title">1. Introduction</h2>
              <p className="legal-paragraph">
                These Terms of Service (&ldquo;Terms&rdquo;) govern your access to and use of the OccluSense
                website, experimental applications, and interactive demonstrations (collectively, the &ldquo;Service&rdquo;
                or &ldquo;Prototype&rdquo;). By accessing, registering for, or using OccluSense, you acknowledge that you
                have read, understood, and agreed to be bound by these Terms.
              </p>
            </section>

            {/* Section 2 */}
            <section className="legal-section" aria-labelledby="terms-section-2">
              <h2 id="terms-section-2" className="legal-section-title">2. Nature of the Service</h2>
              <p className="legal-paragraph">
                OccluSense is an exploratory research and engineering prototype focused on multimodal cardiovascular
                visualization, anatomical modeling, and sensor-assisted decision-support concepts. The Service is developed
                and operated for educational, academic, and technical demonstration purposes.
              </p>
            </section>

            {/* Section 3 */}
            <section className="legal-section" aria-labelledby="terms-section-3">
              <h2 id="terms-section-3" className="legal-section-title">3. Not Medical Advice</h2>
              <div className="legal-callout-box">
                <div className="legal-callout-title">Important Medical Notice</div>
                <p className="legal-callout-text">
                  OccluSense is not a medical device, diagnostic instrument, or clinical decision tool. Information,
                  visualizations, and data presented by the system do not constitute medical advice and must never be
                  used as a substitute for the judgment of a qualified healthcare professional.
                </p>
              </div>
              <p className="legal-paragraph">
                The representations, simulated waveforms, and physiological estimations provided through this website
                are for exploratory and illustrative purposes only. Nothing contained in OccluSense is intended to be used
                for medical diagnosis, prognosis, treatment selection, or patient triage. If you are experiencing a medical
                emergency or have health-related concerns, promptly consult a licensed physician or emergency medical services.
              </p>
            </section>

            {/* Section 4 */}
            <section className="legal-section" aria-labelledby="terms-section-4">
              <h2 id="terms-section-4" className="legal-section-title">4. Prototype Status</h2>
              <p className="legal-paragraph">
                You acknowledge that OccluSense is an evolving prototype. Consequently, features, interfaces, algorithms,
                and technical pipelines may:
              </p>
              <ul className="legal-list">
                <li>Change, be refined, or be removed at any time without prior notice;</li>
                <li>Contain software defects, numerical inaccuracies, or rendering anomalies;</li>
                <li>Experience temporary or prolonged interruptions in availability; and</li>
                <li>Operate in conjunction with experimental software, algorithms, or hardware sensors.</li>
              </ul>
            </section>

            {/* Section 5 */}
            <section className="legal-section" aria-labelledby="terms-section-5">
              <h2 id="terms-section-5" className="legal-section-title">5. User Accounts and Credentials</h2>
              <p className="legal-paragraph">
                When you create an account to access prototype features, you agree to provide truthful and accurate
                information. You are responsible for:
              </p>
              <ul className="legal-list">
                <li>Maintaining the confidentiality and security of your account credentials;</li>
                <li>All activities that occur under your registered account;</li>
                <li>Refraining from sharing your credentials with unauthorized third parties; and</li>
                <li>Notifying the project team through official project channels if you suspect unauthorized access to your account.</li>
              </ul>
            </section>

            {/* Section 6 */}
            <section className="legal-section" aria-labelledby="terms-section-6">
              <h2 id="terms-section-6" className="legal-section-title">6. Acceptable Use</h2>
              <p className="legal-paragraph">
                You agree to use OccluSense strictly in a lawful, ethical, and responsible manner. You agree not to:
              </p>
              <ul className="legal-list">
                <li>Attempt to gain unauthorized access to any part of the Service, servers, or underlying networks;</li>
                <li>Interfere with, disrupt, or place an unreasonable load on the prototype infrastructure;</li>
                <li>Misuse, mischaracterize, or falsify monitoring data or research outputs;</li>
                <li>Reverse-engineer or decompile proprietary software components where prohibited by applicable law; or</li>
                <li>Utilize the Service for any unlawful, fraudulent, or harmful objective.</li>
              </ul>
            </section>

            {/* Section 7 */}
            <section className="legal-section" aria-labelledby="terms-section-7">
              <h2 id="terms-section-7" className="legal-section-title">7. Health and Physiological Information</h2>
              <p className="legal-paragraph">
                Any physiological measurements, simulated cardiac cycles, or sensor readings processed by or displayed
                within the prototype may be incomplete, subject to experimental hardware noise, motion artifacts, or sensor
                limitations. The project team makes no representation regarding the clinical sensitivity, specificity, or
                predictive accuracy of any computed metrics.
              </p>
            </section>

            {/* Section 8 */}
            <section className="legal-section" aria-labelledby="terms-section-8">
              <h2 id="terms-section-8" className="legal-section-title">8. Availability and Continuity</h2>
              <p className="legal-paragraph">
                The prototype is hosted on development and research infrastructure. Continuous, uninterrupted, or
                error-free operation is neither promised nor guaranteed. Access may be suspended, restricted, or terminated
                at any time for maintenance, testing, or project conclusion.
              </p>
            </section>

            {/* Section 9 */}
            <section className="legal-section" aria-labelledby="terms-section-9">
              <h2 id="terms-section-9" className="legal-section-title">9. Intellectual Property</h2>
              <p className="legal-paragraph">
                All original software code, user interface designs, 3D anatomical assets, text, illustrations, and
                branding associated with OccluSense remain the intellectual property of their respective project authors
                and contributors. Third-party libraries, 3D base meshes, and open-source packages remain subject to their
                respective licenses.
              </p>
            </section>

            {/* Section 10 */}
            <section className="legal-section" aria-labelledby="terms-section-10">
              <h2 id="terms-section-10" className="legal-section-title">10. Third-Party Services</h2>
              <p className="legal-paragraph">
                OccluSense relies on third-party infrastructure providers to support authentication, database synchronization,
                and application hosting. Your interaction with third-party components (such as user account authentication)
                may also be subject to the policies of those service providers.
              </p>
            </section>

            {/* Section 11 */}
            <section className="legal-section" aria-labelledby="terms-section-11">
              <h2 id="terms-section-11" className="legal-section-title">11. Limitation of Prototype Use</h2>
              <p className="legal-paragraph">
                The prototype is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis for demonstration
                and research exploration. To the maximum extent permitted by law, the contributors and associated researchers
                disclaim all warranties, express or implied, regarding reliability, accuracy, fitness for a particular purpose,
                or non-infringement.
              </p>
            </section>

            {/* Section 12 */}
            <section className="legal-section" aria-labelledby="terms-section-12">
              <h2 id="terms-section-12" className="legal-section-title">12. Changes to These Terms</h2>
              <p className="legal-paragraph">
                As the OccluSense project progresses and new features are integrated, these Terms may be updated. Revised
                versions will be posted directly to this page with an updated revision date. Continued use of the prototype
                following changes constitutes acceptance of the revised Terms.
              </p>
            </section>

            {/* Section 13 */}
            <section className="legal-section" aria-labelledby="terms-section-13">
              <h2 id="terms-section-13" className="legal-section-title">13. Project Contact</h2>
              <p className="legal-paragraph">
                Project contact information will be provided through the official OccluSense project channel.
              </p>
            </section>
          </article>

          <footer className="legal-footer-nav">
            <div>&copy; 2026 OccluSense Research Prototype</div>
            <nav className="legal-nav-links" aria-label="Legal document links">
              <Link to="/privacy" className="legal-nav-link">Privacy Policy</Link>
              <Link to="/about" className="legal-nav-link">About Project</Link>
              <Link to="/" className="legal-nav-link">Home</Link>
            </nav>
          </footer>
        </div>
      </main>
    </div>
  );
}
