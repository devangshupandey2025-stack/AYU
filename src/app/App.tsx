import { useEffect } from 'react';
import { Link, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { LandingPage } from '../pages/LandingPage';
import { PatientDashboard } from '../pages/PatientDashboard';
import { DigitalTwinPage } from '../pages/DigitalTwinPage';
import { AboutPage } from '../pages/AboutPage';
import { TermsPage } from '../pages/TermsPage';
import { PrivacyPage } from '../pages/PrivacyPage';
import { LoginPage } from '../pages/LoginPage';
import { SignupPage } from '../pages/SignupPage';

function AppLayout() {
  const { pathname } = useLocation();
  const isDashboard = pathname.startsWith('/dashboard');

  useEffect(() => {
    if (pathname === '/about') {
      document.title = 'OccluSense | About';
    } else if (pathname === '/terms') {
      document.title = 'OccluSense | Terms of Service';
    } else if (pathname === '/privacy') {
      document.title = 'OccluSense | Privacy Policy';
    } else if (pathname === '/login') {
      document.title = 'OccluSense | Log in';
    } else if (pathname === '/signup') {
      document.title = 'OccluSense | Sign up';
    } else if (pathname.startsWith('/twin')) {
      document.title = 'Digital twin | OccluSense';
    } else if (pathname.startsWith('/dashboard')) {
      document.title = 'Monitoring | OccluSense';
    } else {
      document.title = 'OccluSense | Anatomical Heart';
    }
    // Place keyboard users at the new content when the route changes.
    document.getElementById('main-content')?.focus({ preventScroll: true });
  }, [pathname]);
  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      {isDashboard && (
        <header className="app-header">
          <Link className="brand" to="/" aria-label="OccluSense home">
            <span className="brand-mark" aria-hidden="true">OS</span>OccluSense
          </Link>
          <nav aria-label="Main navigation">
            <NavLink to="/" end>Explore the heart</NavLink>
            <NavLink to="/twin">Digital twin</NavLink>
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
        <Route path="twin" element={<DigitalTwinPage />} />
        <Route path="about" element={<AboutPage />} />
        <Route path="terms" element={<TermsPage />} />
        <Route path="privacy" element={<PrivacyPage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="signup" element={<SignupPage />} />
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
