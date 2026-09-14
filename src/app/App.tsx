import { useEffect } from 'react';
import { Link, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { LandingPage } from '../pages/LandingPage';
import { PatientDashboard } from '../pages/PatientDashboard';

function AppLayout() {
  const { pathname } = useLocation();
  const isLanding = pathname === '/';

  useEffect(() => {
    document.title = pathname.startsWith('/dashboard')
      ? 'Monitoring | OccluSense' : 'OccluSense | Anatomical Heart';
    // Place keyboard users at the new content when the route changes.
    document.getElementById('main-content')?.focus({ preventScroll: true });
  }, [pathname]);
  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      {!isLanding && (
        <header className="app-header">
          <Link className="brand" to="/" aria-label="OccluSense home">
            <span className="brand-mark" aria-hidden="true">OS</span>OccluSense
          </Link>
          <nav aria-label="Main navigation">
            <NavLink to="/" end>Explore the heart</NavLink>
            <NavLink to="/dashboard">Monitoring</NavLink>
          </nav>
        </header>
      )}
      <Outlet />
    </>
  );
}

export function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<LandingPage />} />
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
