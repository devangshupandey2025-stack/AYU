import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Navbar } from '../components/navigation/Navbar';
import './LegalPages.css';

export function PrivacyPage() {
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
            <h1 className="legal-title">PRIVACY POLICY</h1>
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
            <section className="legal-section" aria-labelledby="privacy-section-1">
              <h2 id="privacy-section-1" className="legal-section-title">1. Overview</h2>
              <p className="legal-paragraph">
                This Privacy Policy describes how OccluSense (&ldquo;we,&rdquo; &ldquo;our,&rdquo; or the &ldquo;Prototype&rdquo;)
                handles information collected, transmitted, and processed through our research website and experimental
                cardiac monitoring applications. As a student and research engineering prototype, our data practices are
                strictly oriented around developing, demonstrating, and evaluating technical capabilities.
              </p>
            </section>

            {/* Section 2 */}
            <section className="legal-section" aria-labelledby="privacy-section-2">
              <h2 id="privacy-section-2" className="legal-section-title">2. Information Users Provide</h2>
              <p className="legal-paragraph">
                When you create an account to access prototype features, we collect information you voluntarily provide,
                including:
              </p>
              <ul className="legal-list">
                <li>Your full name (or preferred display name);</li>
                <li>Your email address; and</li>
                <li>Account profile preferences associated with prototype testing.</li>
              </ul>
              <p className="legal-paragraph">
                We do not request or require government-issued identification numbers, financial account details, or formal
                health insurance information.
              </p>
            </section>

            {/* Section 3 */}
            <section className="legal-section" aria-labelledby="privacy-section-3">
              <h2 id="privacy-section-3" className="legal-section-title">3. Authentication Information</h2>
              <p className="legal-paragraph">
                Account creation and authentication services are provided using Clerk (Clerk Inc.). When you register or
                log in:
              </p>
              <ul className="legal-list">
                <li>Authentication credentials and verification codes are handled securely through Clerk;</li>
                <li>Passwords are never received, inspected, or stored directly on the OccluSense application frontend servers; and</li>
                <li>Session tokens are managed by Clerk client libraries to keep you signed in during active prototype sessions.</li>
              </ul>
            </section>

            {/* Section 4 */}
            <section className="legal-section" aria-labelledby="privacy-section-4">
              <h2 id="privacy-section-4" className="legal-section-title">4. Physiological and Monitoring Information</h2>
              <p className="legal-paragraph">
                The OccluSense prototype is designed to visualize and process physiological sensor streams and simulated
                cardiovascular models. The prototype may process categories of information such as:
              </p>
              <ul className="legal-list">
                <li>Estimated heart rate and pulse interval sequences;</li>
                <li>Simulated or sensor-streamed electrocardiogram (ECG) waveform segments;</li>
                <li>Blood oxygen saturation (SpO2) readings; and</li>
                <li>Derived hemodynamic approximations and baseline trend indicators.</li>
              </ul>
              <p className="legal-paragraph">
                This information is processed to demonstrate interactive 3D synchronization, real-time waveform plotting,
                and hemodynamic state inference. OccluSense does not operate as an electronic health record (EHR) repository
                and does not maintain commercial-scale patient archives.
              </p>
            </section>

            {/* Section 5 */}
            <section className="legal-section" aria-labelledby="privacy-section-5">
              <h2 id="privacy-section-5" className="legal-section-title">5. How Information Is Used</h2>
              <p className="legal-paragraph">
                Information processed within OccluSense is used solely for research and technical operations:
              </p>
              <ul className="legal-list">
                <li>To authenticate registered users and maintain prototype sessions;</li>
                <li>To display live or simulated physiological telemetry within the monitoring dashboard;</li>
                <li>To power interactive 3D heart model animations and chamber focus calculations;</li>
                <li>To diagnose technical errors, evaluate algorithm latency, and improve system performance; and</li>
                <li>To safeguard the prototype against misuse, spam, or unauthorized access.</li>
              </ul>
              <p className="legal-paragraph">
                We do not sell personal data. We do not use your information for targeted commercial advertising, marketing
                campaigns, or data-broker profiling.
              </p>
            </section>

            {/* Section 6 */}
            <section className="legal-section" aria-labelledby="privacy-section-6">
              <h2 id="privacy-section-6" className="legal-section-title">6. Third-Party Infrastructure Services</h2>
              <p className="legal-paragraph">
                To support core application functionality, the prototype utilizes select third-party service providers:
              </p>
              <ul className="legal-list">
                <li><strong>Clerk:</strong> Provides user identity authentication, email verification, and session management; and</li>
                <li><strong>Convex:</strong> Provides reactive database and state synchronization for device telemetry and monitoring panels.</li>
              </ul>
              <p className="legal-paragraph">
                Each third-party infrastructure provider processes data in accordance with their respective privacy policies
                and technical security measures.
              </p>
            </section>

            {/* Section 7 */}
            <section className="legal-section" aria-labelledby="privacy-section-7">
              <h2 id="privacy-section-7" className="legal-section-title">7. Data Sharing and Disclosure</h2>
              <p className="legal-paragraph">
                We do not share your personal information with external parties except in the following limited circumstances:
              </p>
              <ul className="legal-list">
                <li>With infrastructure providers strictly necessary to deliver prototype functionality as described in this policy;</li>
                <li>If required by applicable law, regulation, subpoena, or lawful governmental inquiry; or</li>
                <li>To investigate and protect against security breaches or technical threats to the prototype.</li>
              </ul>
            </section>

            {/* Section 8 */}
            <section className="legal-section" aria-labelledby="privacy-section-8">
              <h2 id="privacy-section-8" className="legal-section-title">8. Data Security Measures</h2>
              <p className="legal-paragraph">
                We implement reasonable administrative and technical safeguards designed to protect prototype data against
                accidental loss, alteration, or unauthorized disclosure. These include transport encryption (HTTPS/TLS) for
                web traffic and delegated authentication architecture.
              </p>
              <p className="legal-paragraph">
                However, no digital system or internet transmission is infallible. Because this is an evolving research
                prototype, we encourage users to avoid transmitting sensitive, production, or strictly confidential medical
                records through this platform.
              </p>
            </section>

            {/* Section 9 */}
            <section className="legal-section" aria-labelledby="privacy-section-9">
              <h2 id="privacy-section-9" className="legal-section-title">9. Data Retention</h2>
              <p className="legal-paragraph">
                Account information and prototype session data may be retained only for as long as necessary to conduct
                research evaluations, maintain active testing accounts, and satisfy project documentation requirements.
                Because retention procedures for this prototype remain subject to active research iterations, data may be
                periodically purged during database migrations or project milestone conclusions.
              </p>
            </section>

            {/* Section 10 */}
            <section className="legal-section" aria-labelledby="privacy-section-10">
              <h2 id="privacy-section-10" className="legal-section-title">10. User Choices and Account Control</h2>
              <p className="legal-paragraph">
                Registered users may view their profile details and sign out of their active sessions at any time using the
                navigation profile menu. If you wish to discontinue participation in prototype testing or request the removal
                of your account registration, please reach out via official project channels.
              </p>
            </section>

            {/* Section 11 */}
            <section className="legal-section" aria-labelledby="privacy-section-11">
              <h2 id="privacy-section-11" className="legal-section-title">11. Children's Privacy</h2>
              <p className="legal-paragraph">
                OccluSense is a technical research prototype intended for adult students, researchers, engineers, and healthcare
                professionals. The Service is not directed toward children, and we do not knowingly solicit or collect personal
                information from individuals under 18 years of age.
              </p>
            </section>

            {/* Section 12 */}
            <section className="legal-section" aria-labelledby="privacy-section-12">
              <h2 id="privacy-section-12" className="legal-section-title">12. Changes to This Privacy Policy</h2>
              <p className="legal-paragraph">
                We may revise this Privacy Policy periodically as the prototype evolves or as new technical integrations
                are introduced. Any revisions will be reflected on this page with an updated &ldquo;Last updated&rdquo; date.
              </p>
            </section>

            {/* Section 13 */}
            <section className="legal-section" aria-labelledby="privacy-section-13">
              <h2 id="privacy-section-13" className="legal-section-title">13. Project Contact</h2>
              <p className="legal-paragraph">
                Project contact information will be provided through the official OccluSense project channel.
              </p>
            </section>
          </article>

          <footer className="legal-footer-nav">
            <div>&copy; 2026 OccluSense Research Prototype</div>
            <nav className="legal-nav-links" aria-label="Legal document links">
              <Link to="/terms" className="legal-nav-link">Terms of Service</Link>
              <Link to="/about" className="legal-nav-link">About Project</Link>
              <Link to="/" className="legal-nav-link">Home</Link>
            </nav>
          </footer>
        </div>
      </main>
    </div>
  );
}
