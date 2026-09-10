import './LandingPage.css';

export function LandingPage() {
  return (
    <main id="main-content" className="landing-page" tabIndex={-1}>
      <h1 className="sr-only">Explore the anatomical heart</h1>
      {/* Temporary document boundary preserves the original renderer and styles
          until the dedicated R3F migration and parity phases. */}
      <iframe className="heart-experience" src="/legacy.html"
        title="Interactive anatomical heart and chamber information" />
      <p className="heart-caption">
        Educational anatomy · Simulated heartbeat
        <a href="/legacy.html">Open heart experience on its own</a>
      </p>
    </main>
  );
}
