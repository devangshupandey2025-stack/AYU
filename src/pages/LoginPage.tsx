import { useState, useEffect } from 'react';
import type { FormEvent, MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth, useSignIn } from '@clerk/react';
import { AuthLayout } from '../components/auth/AuthLayout';
import { AuthInput } from '../components/auth/AuthInput';

export function LoginPage() {
  const navigate = useNavigate();
  const { isLoaded: isAuthLoaded, isSignedIn } = useAuth();
  const { signIn, errors: clerkErrors, fetchStatus } = useSignIn();
  const isFetching = fetchStatus === 'fetching';

  // If already signed in, redirect to /dashboard
  useEffect(() => {
    if (isAuthLoaded && isSignedIn) {
      navigate('/dashboard', { replace: true });
    }
  }, [isAuthLoaded, isSignedIn, navigate]);

  // Form states
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Device Trust / MFA Verification states
  const [verificationMode, setVerificationMode] = useState<'none' | 'device_trust' | 'second_factor'>('none');
  const [verificationCode, setVerificationCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendStatus, setResendStatus] = useState<string | null>(null);

  // Errors and feedback
  const [errors, setErrors] = useState<{
    email?: string;
    password?: string;
    code?: string;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);

  // Countdown timer for resending verification code
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  // Client-side pre-validation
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

  // Structured Clerk error mapper
  const handleClerkError = (err: any) => {
    if (import.meta.env.DEV) {
      console.error('[OccluSense Login] Clerk error:', {
        code: err?.code,
        message: err?.message,
      });
    }

    const nextErrors: typeof errors = {};
    const code = err?.code;
    const message =
      err?.longMessage || err?.message || 'Unable to sign in. Please try again.';

    if (code === 'form_identifier_not_found') {
      nextErrors.email = 'No account found with this email address.';
      setErrors((prev) => ({ ...prev, ...nextErrors }));
      return;
    }

    if (code === 'form_password_incorrect') {
      nextErrors.password = 'Incorrect email or password. Please try again.';
      setErrors((prev) => ({ ...prev, ...nextErrors }));
      return;
    }

    if (code === 'form_password_pwned') {
      nextErrors.password =
        'This password has been compromised in an external breach. Please choose a more secure password.';
      setErrors((prev) => ({ ...prev, ...nextErrors }));
      return;
    }

    if (code === 'verification_code_invalid' || code === 'form_code_incorrect') {
      nextErrors.code = 'Incorrect verification code. Please check your email and try again.';
      setErrors((prev) => ({ ...prev, ...nextErrors }));
      return;
    }

    if (code === 'verification_expired') {
      nextErrors.code = 'Verification code has expired. Please request a new code.';
      setErrors((prev) => ({ ...prev, ...nextErrors }));
      return;
    }

    if (code === 'too_many_attempts') {
      setFormError('Too many attempts. Please try again in a few minutes.');
      return;
    }

    // Reactive Clerk field errors if present
    if (clerkErrors?.fields?.identifier?.message) {
      nextErrors.email = clerkErrors.fields.identifier.message;
    }
    if (clerkErrors?.fields?.password?.message) {
      nextErrors.password = clerkErrors.fields.password.message;
    }
    if (clerkErrors?.fields?.code?.message) {
      nextErrors.code = clerkErrors.fields.code.message;
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors((prev) => ({ ...prev, ...nextErrors }));
    } else {
      setFormError(message);
    }
  };

  // Finalize session using Core 3 API and navigate
  const finalizeAndNavigate = async () => {
    try {
      const finalizeRes = await signIn.finalize({
        navigate: ({ session, decorateUrl }) => {
          if (session?.currentTask) {
            return;
          }
          const targetUrl = decorateUrl ? decorateUrl('/dashboard') : '/dashboard';
          if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
            window.location.href = targetUrl;
          } else {
            navigate(targetUrl, { replace: true });
          }
        },
      });

      if (finalizeRes?.error) {
        handleClerkError(finalizeRes.error);
      } else {
        navigate('/dashboard', { replace: true });
      }
    } catch (err) {
      handleClerkError(err);
    }
  };

  // Submit Login credentials
  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setFormError(null);
    setNoticeBanner(null);

    try {
      const response = await signIn.password({
        emailAddress: email.trim(),
        password,
      });

      if (response.error) {
        handleClerkError(response.error);
        return;
      }

      // Handle statuses individually
      if (signIn.status === 'complete') {
        await finalizeAndNavigate();
        return;
      }

      if (signIn.status === 'needs_client_trust') {
        // Device Trust: verify email_code factor is supported
        const hasEmailCodeFactor = signIn.supportedSecondFactors?.some(
          (factor) => factor.strategy === 'email_code'
        );

        if (hasEmailCodeFactor) {
          const sendRes = await signIn.mfa.sendEmailCode();
          if (sendRes.error) {
            handleClerkError(sendRes.error);
          } else {
            setVerificationMode('device_trust');
            setResendCooldown(30);
            setResendStatus('A verification code has been sent to your email.');
          }
        } else {
          setFormError(
            'New device verification is required, but no email verification strategy was available.'
          );
        }
        return;
      }

      if (signIn.status === 'needs_second_factor') {
        // MFA: inspect supported second factors
        const emailFactor = signIn.supportedSecondFactors?.find(
          (factor) => factor.strategy === 'email_code'
        );

        if (emailFactor) {
          const sendRes = await signIn.mfa.sendEmailCode();
          if (sendRes.error) {
            handleClerkError(sendRes.error);
          } else {
            setVerificationMode('second_factor');
            setResendCooldown(30);
            setResendStatus('A two-factor authentication code has been sent to your email.');
          }
        } else {
          setFormError(
            'Two-factor authentication is required with a method not yet supported in this portal.'
          );
        }
        return;
      }

      if (signIn.status === 'needs_first_factor') {
        // First factor incomplete; do NOT open Device Trust
        setFormError(
          'Primary authentication factor could not be verified. Please check your credentials.'
        );
        return;
      }

      setFormError('Unable to sign in. Please try again.');
    } catch (err) {
      handleClerkError(err);
    }
  };

  // Submit Device Trust or MFA Verification code
  const handleVerifySubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanCode = verificationCode.trim();
    if (!cleanCode) {
      setErrors((prev) => ({ ...prev, code: 'Please enter the verification code.' }));
      return;
    }
    setFormError(null);

    try {
      const verifyRes = await signIn.mfa.verifyEmailCode({
        code: cleanCode,
      });

      if (verifyRes.error) {
        handleClerkError(verifyRes.error);
        return;
      }

      if (signIn.status === 'complete') {
        await finalizeAndNavigate();
      } else {
        setFormError('Verification succeeded, but session finalization is pending.');
      }
    } catch (err) {
      handleClerkError(err);
    }
  };

  // Resend code handler
  const handleResendCode = async () => {
    if (resendCooldown > 0 || isFetching) return;
    setFormError(null);
    setResendStatus(null);

    try {
      const sendRes = await signIn.mfa.sendEmailCode();
      if (sendRes.error) {
        handleClerkError(sendRes.error);
      } else {
        setResendCooldown(30);
        setResendStatus('A fresh verification code has been sent to your email.');
      }
    } catch (err) {
      handleClerkError(err);
    }
  };

  // Reset to return to initial login
  const handleBackToLogin = async () => {
    setVerificationMode('none');
    setVerificationCode('');
    setErrors({});
    setFormError(null);
    setResendStatus(null);
    try {
      await signIn.reset();
    } catch {
      // Ignore reset failure
    }
  };

  const handleForgotPassword = (e: MouseEvent) => {
    e.preventDefault();
    setNoticeBanner('Password reset service integration scheduled for future release.');
  };

  return (
    <AuthLayout
      eyebrow="OCCLUSENSE / ACCOUNT"
      headingPrefix={verificationMode !== 'none' ? 'VERIFY' : 'WELCOME'}
      headingAccent={verificationMode !== 'none' ? "it's you." : 'back.'}
      subtitle={
        verificationMode !== 'none'
          ? "We've sent a verification code to your email."
          : 'Continue to OccluSense.'
      }
    >
      {verificationMode !== 'none' ? (
        /* Device Trust / MFA Verification Form */
        <form className="auth-form-element" onSubmit={handleVerifySubmit} noValidate>
          <AuthInput
            id="login-verify-code"
            name="code"
            label="Verification code"
            type="text"
            value={verificationCode}
            onChange={(e) => {
              setVerificationCode(e.target.value);
              if (errors.code) setErrors((prev) => ({ ...prev, code: undefined }));
              if (formError) setFormError(null);
            }}
            placeholder="Enter verification code"
            required
            autoComplete="one-time-code"
            inputMode="numeric"
            error={errors.code}
          />

          {formError && (
            <div className="auth-field-error form-level-error" role="alert">
              {formError}
            </div>
          )}

          {resendStatus && (
            <div className="auth-feedback-banner" role="status">
              {resendStatus}
            </div>
          )}

          <button
            type="submit"
            className="auth-submit-btn"
            disabled={isFetching || !verificationCode.trim()}
          >
            {isFetching ? 'VERIFYING...' : 'VERIFY'}
          </button>

          <div className="auth-verify-actions">
            <div>
              Didn't receive a code?{' '}
              <button
                type="button"
                onClick={handleResendCode}
                disabled={isFetching || resendCooldown > 0}
                className="auth-action-btn"
              >
                {resendCooldown > 0 ? `Resend code (${resendCooldown}s)` : 'Resend code'}
              </button>
            </div>

            <div>
              <button
                type="button"
                onClick={handleBackToLogin}
                disabled={isFetching}
                className="auth-action-btn"
              >
                Return to login
              </button>
            </div>
          </div>
        </form>
      ) : (
        /* Standard Login Form */
        <form className="auth-form-element" onSubmit={handleLoginSubmit} noValidate>
          <AuthInput
            id="login-email"
            name="email"
            label="Email address"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (errors.email) setErrors((prev) => ({ ...prev, email: undefined }));
              if (formError) setFormError(null);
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
              if (formError) setFormError(null);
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

          {formError && (
            <div className="auth-field-error form-level-error" role="alert">
              {formError}
            </div>
          )}

          {noticeBanner && (
            <div className="auth-notice-banner" role="status">
              {noticeBanner}
            </div>
          )}

          <button type="submit" className="auth-submit-btn" disabled={isFetching}>
            {isFetching ? 'LOGGING IN...' : 'Log in'}
          </button>

          <div className="auth-form-footer">
            New to OccluSense?{' '}
            <Link to="/signup" className="auth-nav-link">
              Create an account
            </Link>
          </div>
        </form>
      )}
    </AuthLayout>
  );
}
