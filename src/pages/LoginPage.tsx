import { useState } from 'react';
import type { FormEvent, MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { AuthLayout } from '../components/auth/AuthLayout';
import { AuthInput } from '../components/auth/AuthInput';

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [integrationNote, setIntegrationNote] = useState<string | null>(null);

  const validate = () => {
    const nextErrors: { email?: string; password?: string } = {};

    if (!email.trim()) {
      nextErrors.email = 'Please enter your email address.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      nextErrors.email = 'Please enter a valid email address.';
    }

    if (!password) {
      nextErrors.password = 'Please enter your password.';
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    // UI-only phase: do NOT simulate fake login or navigate away
    setIntegrationNote('Authentication integration pending.');
  };

  const handleForgotPassword = (e: MouseEvent) => {
    e.preventDefault();
    setIntegrationNote('Password reset service integration pending.');
  };

  return (
    <AuthLayout
      eyebrow="OCCLUSENSE / ACCOUNT"
      headingPrefix="WELCOME"
      headingAccent="back."
      subtitle="Continue to OccluSense."
    >
      <form className="auth-form-element" onSubmit={handleSubmit} noValidate>
        <AuthInput
          id="login-email"
          name="email"
          label="Email address"
          type="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (errors.email) setErrors((prev) => ({ ...prev, email: undefined }));
          }}
          placeholder="name@institution.org"
          required
          autoComplete="email"
          error={errors.email}
        />

        <AuthInput
          id="login-password"
          name="password"
          label="Password"
          type="password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (errors.password) setErrors((prev) => ({ ...prev, password: undefined }));
          }}
          placeholder="••••••••"
          required
          autoComplete="current-password"
          error={errors.password}
        />

        <div className="auth-secondary-actions">
          <button
            type="button"
            className="auth-text-btn-link"
            onClick={handleForgotPassword}
          >
            Forgot password?
          </button>
        </div>

        <button type="submit" className="auth-submit-btn">
          Log in
        </button>

        {integrationNote && (
          <div className="auth-notice-banner" role="status">
            {integrationNote}
          </div>
        )}

        <div className="auth-form-footer">
          New to OccluSense?
          <Link to="/signup" className="auth-nav-link">
            Create an account
          </Link>
        </div>
      </form>
    </AuthLayout>
  );
}
