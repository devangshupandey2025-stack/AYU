import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AuthLayout } from '../components/auth/AuthLayout';
import { AuthInput } from '../components/auth/AuthInput';

export function SignupPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [agreeTerms, setAgreeTerms] = useState(false);

  const [errors, setErrors] = useState<{
    name?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
    agreeTerms?: string;
  }>({});
  const [integrationNote, setIntegrationNote] = useState<string | null>(null);

  const validate = () => {
    const nextErrors: {
      name?: string;
      email?: string;
      password?: string;
      confirmPassword?: string;
      agreeTerms?: string;
    } = {};

    if (!name.trim()) {
      nextErrors.name = 'Please enter your full name.';
    }

    if (!email.trim()) {
      nextErrors.email = 'Please enter your email address.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      nextErrors.email = 'Please enter a valid email address.';
    }

    if (!password) {
      nextErrors.password = 'Please enter a password.';
    } else if (password.length < 8) {
      nextErrors.password = 'Password must be at least 8 characters.';
    }

    if (!confirmPassword) {
      nextErrors.confirmPassword = 'Please confirm your password.';
    } else if (confirmPassword !== password) {
      nextErrors.confirmPassword = 'Passwords do not match.';
    }

    if (!agreeTerms) {
      nextErrors.agreeTerms = 'You must agree to the Terms and Privacy Policy.';
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    // UI-only phase: do NOT simulate fake registration or navigate away
    setIntegrationNote('Authentication integration pending.');
  };

  return (
    <AuthLayout
      eyebrow="OCCLUSENSE / ACCOUNT"
      headingPrefix="CREATE"
      headingAccent="your account."
      subtitle="Join OccluSense."
    >
      <form className="auth-form-element" onSubmit={handleSubmit} noValidate>
        <AuthInput
          id="signup-name"
          name="name"
          label="Full name"
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
          }}
          placeholder="Dr. Jordan Mitchell"
          required
          autoComplete="name"
          error={errors.name}
        />

        <AuthInput
          id="signup-email"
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
          id="signup-password"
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
          autoComplete="new-password"
          error={errors.password}
        />

        <AuthInput
          id="signup-confirm-password"
          name="confirmPassword"
          label="Confirm password"
          type="password"
          value={confirmPassword}
          onChange={(e) => {
            setConfirmPassword(e.target.value);
            if (errors.confirmPassword) setErrors((prev) => ({ ...prev, confirmPassword: undefined }));
          }}
          placeholder="••••••••"
          required
          autoComplete="new-password"
          error={errors.confirmPassword}
        />

        {/* Terms and Privacy Policy Checkbox */}
        <div className="auth-checkbox-group">
          <input
            id="signup-terms"
            name="agreeTerms"
            type="checkbox"
            checked={agreeTerms}
            onChange={(e) => {
              setAgreeTerms(e.target.checked);
              if (errors.agreeTerms) setErrors((prev) => ({ ...prev, agreeTerms: undefined }));
            }}
            className="auth-checkbox-input"
            aria-invalid={Boolean(errors.agreeTerms)}
            aria-describedby={errors.agreeTerms ? 'signup-terms-error' : undefined}
          />
          <label htmlFor="signup-terms" className="auth-checkbox-label">
            I agree to the <span className="auth-inline-link">Terms</span> and{' '}
            <span className="auth-inline-link">Privacy Policy</span>
          </label>
        </div>
        {errors.agreeTerms && (
          <div id="signup-terms-error" className="auth-field-error" role="alert">
            {errors.agreeTerms}
          </div>
        )}

        <button type="submit" className="auth-submit-btn">
          Create account
        </button>

        {integrationNote && (
          <div className="auth-notice-banner" role="status">
            {integrationNote}
          </div>
        )}

        <div className="auth-form-footer">
          Already have an account?
          <Link to="/login" className="auth-nav-link">
            Log in
          </Link>
        </div>
      </form>
    </AuthLayout>
  );
}
