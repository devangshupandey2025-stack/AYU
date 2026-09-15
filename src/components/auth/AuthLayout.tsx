import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AuthHeartScene } from './AuthHeartScene';
import './AuthLayout.css';

export interface AuthLayoutProps {
  eyebrow?: string;
  headingPrefix: string;
  headingAccent: string;
  subtitle: string;
  children: ReactNode;
}

export function AuthLayout({
  eyebrow = 'OCCLUSENSE / ACCOUNT',
  headingPrefix,
  headingAccent,
  subtitle,
  children,
}: AuthLayoutProps) {
  return (
    <div className="auth-page-root">
      {/* Top Header: Focused Navigation */}
      <header className="auth-header">
        <Link to="/" className="auth-brand-link" aria-label="OccluSense home">
          <span className="auth-brand-icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M1 8h4.5l2.2-5 3.3 11 3-8 2 4h7" />
            </svg>
          </span>
          <span className="auth-brand-text">OccluSense</span>
        </Link>

        <Link to="/" className="auth-back-link" aria-label="Return to OccluSense home">
          <span aria-hidden="true">←</span> Back to home
        </Link>
      </header>

      {/* Split-Screen Main Body */}
      <main id="main-content" className="auth-split-container" tabIndex={-1}>
        {/* Left Side: 3D Heart & Editorial Statement (~52%) */}
        <section className="auth-visual-pane" aria-label="Cardiovascular monitoring visualization">
          <div className="auth-visual-header">
            <p className="auth-visual-eyebrow">OCCLUSENSE</p>
          </div>

          <AuthHeartScene />

          <div className="auth-visual-footer">
            <p className="auth-visual-tagline">
              Understanding the patient,<br />
              <span className="auth-visual-serif-accent">not just the reading.</span>
            </p>
          </div>
        </section>

        {/* Right Side: Authentication Content (~48%) */}
        <section className="auth-form-pane" aria-label="Authentication form">
          <div className="auth-form-card auth-content-transition">
            <p className="auth-form-eyebrow">{eyebrow}</p>
            <h1 className="auth-form-heading">
              {headingPrefix}{' '}
              <span className="auth-heading-serif">{headingAccent}</span>
            </h1>
            <p className="auth-form-subtitle">{subtitle}</p>

            {children}
          </div>
        </section>
      </main>
    </div>
  );
}
