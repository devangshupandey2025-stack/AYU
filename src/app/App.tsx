import { useEffect } from 'react';
import { Link, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { LandingPage } from '../pages/LandingPage';
import { PatientDashboard } from '../pages/PatientDashboard';
import { DigitalTwinPage } from '../pages/DigitalTwinPage';

function AppLayout() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = pathname.startsWith('/dashboard')
      ? 'Monitoring | CardioSentinel'
      : pathname.startsWith('/twin')
        ? 'Digital twin | CardioSentinel'
        : 'CardioSentinel | Anatomical heart';
    // Place keyboard users at the new content when the route changes.
    document.getElementById('main-content')?.focus({ preventScroll: true });
  }, [pathname]);
  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="app-header">
        <Link className="brand" to="/" aria-label="CardioSentinel home">
          <span className="brand-mark" aria-hidden="true">CS</span>CardioSentinel
        </Link>
        <nav aria-label="Main navigation">
          <NavLink to="/" end>Explore the heart</NavLink>
          <NavLink to="/twin">Digital twin</NavLink>
          <NavLink to="/dashboard">Monitoring</NavLink>
        </nav>
      </header>
      <Outlet />
    </>
  );
}

export function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<LandingPage />} />
        <Route path="twin" element={<DigitalTwinPage />} />
        <Route path="dashboard" element={<PatientDashboard />} />
        <Route path="dashboard/:patientId" element={<PatientDashboard />} />
        <Route path="*" element={
          <main id="main-content" className="page-container" tabIndex={-1}>
            <p className="eyebrow">Page unavailable</p>
            <h1>We couldn’t find that page.</h1>
            <Link className="text-link" to="/">Return to the heart experience</Link>
          </main>
        } />
      </Route>
    </Routes>
  );
}
