import { useEffect } from 'react';
import { Link, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { LandingPage } from '../pages/LandingPage';
import { PatientDashboard } from '../pages/PatientDashboard';
import { DigitalTwinPage } from '../pages/DigitalTwinPage';
import { AboutPage } from '../pages/AboutPage';
import { TermsPage } from '../pages/TermsPage';
import { PrivacyPage } from '../pages/PrivacyPage';
import { LoginPage } from '../pages/LoginPage';
import { SignupPage } from '../pages/SignupPage';
import { ReportsPage } from '../pages/ReportsPage';
import { IntegrationsPage } from '../pages/IntegrationsPage';
import { AlertsPage } from '../pages/AlertsPage';
import { SimulationPage } from '../pages/SimulationPage';
import { DetectionsPage } from '../pages/DetectionsPage';
import { DetectionToaster } from '../components/DetectionToaster';
import { ConsoleShell } from '../components/console/ConsoleShell';

function AppLayout() {
  const { pathname } = useLocation();
  /**
   * Pages that live inside the console frame.
   *
   * `/twin` is deliberately outside it. The twin is a full-bleed 3D scene with
   * its own chrome, and a sidebar layout would crop the model to fit a grid it
   * was never composed for.
   */
  const isConsole =
    pathname.startsWith('/dashboard') ||
    pathname.startsWith('/detections') ||
    pathname.startsWith('/alerts') ||
    pathname.startsWith('/reports') ||
    pathname.startsWith('/integrations') ||
    pathname.startsWith('/simulation');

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
    } else if (pathname.startsWith('/reports')) {
      document.title = 'Reports | OccluSense';
    } else if (pathname.startsWith('/integrations')) {
      document.title = 'Wearable | OccluSense';
    } else if (pathname.startsWith('/alerts')) {
      document.title = 'Alert delivery | OccluSense';
    } else if (pathname.startsWith('/simulation')) {
      document.title = 'Blockage simulation | OccluSense';
    } else if (pathname.startsWith('/detections')) {
      document.title = 'Detections | OccluSense';
    } else if (pathname.startsWith('/dashboard')) {
      document.title = 'Monitoring | OccluSense';
    } else {
      document.title = 'OccluSense | Anatomical Heart';
    }
    // Place keyboard users at the new content when the route changes.
    document.getElementById('main-content')?.focus({ preventScroll: true });
  }, [pathname]);
  if (isConsole) {
    return (
      <>
        <a className="skip-link" href="#main-content">Skip to content</a>
        <ConsoleShell>
          <Outlet />
        </ConsoleShell>
        {/* App-wide: a detection should reach the console wherever the user is. */}
        <DetectionToaster />
      </>
    );
  }

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <Outlet />
      <DetectionToaster />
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
        <Route path="reports" element={<ReportsPage />} />
        <Route path="integrations" element={<IntegrationsPage />} />
        <Route path="alerts" element={<AlertsPage />} />
        <Route path="simulation" element={<SimulationPage />} />
        <Route path="detections" element={<DetectionsPage />} />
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
