import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth, useSignUp } from '@clerk/react';
import { AuthLayout } from '../components/auth/AuthLayout';
import { AuthInput } from '../components/auth/AuthInput';

export function SignupPage() {
  const navigate = useNavigate();
  const { isLoaded: isAuthLoaded, isSignedIn } = useAuth();
  const { signUp, errors: clerkErrors, fetchStatus } = useSignUp();
  const isFetching = fetchStatus === 'fetching';

  // If already signed in, redirect to /
  useEffect(() => {
    if (isAuthLoaded && isSignedIn) {
      navigate('/', { replace: true });
    }
  }, [isAuthLoaded, isSignedIn, navigate]);

  // Signup form state
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [agreeTerms, setAgreeTerms] = useState(false);

  // Verification form state
  const [verificationCode, setVerificationCode] = useState('');
  const [resendStatus, setResendStatus] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);

  // Error management
  const [errors, setErrors] = useState<{
    name?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
    agreeTerms?: string;
    code?: string;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Countdown timer for resend verification code
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  // Detect verification state directly from Clerk's sign-up attempt
  const isVerifyingEmail =
    Boolean(signUp) &&
    signUp.status === 'missing_requirements' &&
    signUp.unverifiedFields?.includes('email_address') &&
    signUp.missingFields?.length === 0;

  // Client-side pre-validation
  const validateSignup = () => {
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
      nextErrors.agreeTerms = 'You must agree to the Terms of Service and Privacy Policy.';
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  // Structured Clerk error mapper
  const handleClerkError = (err: any) => {
    if (import.meta.env.DEV) {
      console.error('[OccluSense Auth] Clerk error:', err);
    }

    const nextErrors: typeof errors = {};
    const code = err?.code;
    const message = err?.longMessage || err?.message || 'Unable to complete your request. Please try again.';

    if (code === 'form_identifier_exists') {
      nextErrors.email = 'An account with this email address already exists.';
      setErrors((prev) => ({ ...prev, ...nextErrors }));
      return;
    }

    if (code === 'form_password_pwned') {
      nextErrors.password = 'This password has been compromised in an external breach. Please choose a more secure password.';
      setErrors((prev) => ({ ...prev, ...nextErrors }));
      return;
    }

    if (code === 'form_password_length_too_short') {
      nextErrors.password = 'Password must be at least 8 characters.';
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

    // Check reactive clerkErrors fields if provided
    if (clerkErrors?.fields?.emailAddress?.message) {
      nextErrors.email = clerkErrors.fields.emailAddress.message;
    }
    if (clerkErrors?.fields?.password?.message) {
      nextErrors.password = clerkErrors.fields.password.message;
    }
    if (clerkErrors?.fields?.code?.message) {
      nextErrors.code = clerkErrors.fields.code.message;
    }
    if (clerkErrors?.fields?.firstName?.message) {
      nextErrors.name = clerkErrors.fields.firstName.message;
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors((prev) => ({ ...prev, ...nextErrors }));
    } else {
      setFormError(message);
    }
  };

  // Handle Sign Up (Step 1)
  const handleSignupSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!validateSignup()) return;
    setFormError(null);

    // Split full name into first and last name
    const trimmedName = name.trim();
    const nameParts = trimmedName.split(/\s+/);
    const firstName = nameParts[0] || '';
    const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : undefined;

    try {
      const response = await signUp.password({
        emailAddress: email.trim(),
        password,
        firstName,
        ...(lastName ? { lastName } : {}),
        legalAccepted: agreeTerms,
      });

      if (response.error) {
        // Fallback: If first/last name isn't enabled in the instance, retry without it
        if (
          response.error.code === 'form_param_unknown' ||
          response.error.message?.toLowerCase().includes('first_name')
        ) {
          const fallbackResponse = await signUp.password({
            emailAddress: email.trim(),
            password,
            unsafeMetadata: { fullName: trimmedName },
            legalAccepted: agreeTerms,
          });

          if (fallbackResponse.error) {
            handleClerkError(fallbackResponse.error);
            return;
          }
        } else {
          handleClerkError(response.error);
          return;
        }
      }

      // Trigger email verification code
      const sendCodeRes = await signUp.verifications.sendEmailCode();
      if (sendCodeRes.error) {
        handleClerkError(sendCodeRes.error);
      }
    } catch (err) {
      handleClerkError(err);
    }
  };

  // Handle Verify Email (Step 2)
  const handleVerifySubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanCode = verificationCode.trim();
    if (!cleanCode) {
      setErrors((prev) => ({ ...prev, code: 'Please enter the verification code.' }));
      return;
    }

    setFormError(null);

    try {
      const verifyRes = await signUp.verifications.verifyEmailCode({
        code: cleanCode,
      });

      if (verifyRes.error) {
        handleClerkError(verifyRes.error);
        return;
      }

      if (signUp.status === 'complete') {
        const finalizeRes = await signUp.finalize({
          navigate: ({ session, decorateUrl }) => {
            if (session?.currentTask) {
              return;
            }
            const targetUrl = decorateUrl ? decorateUrl('/') : '/';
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
          // Fallback navigation in case navigate callback was not invoked
          navigate('/', { replace: true });
        }
      }
    } catch (err) {
      handleClerkError(err);
    }
  };

  // Resend code handler
  const handleResendCode = async () => {
    if (isFetching || resendCooldown > 0) return;
    setFormError(null);
    setResendStatus(null);

    try {
      const res = await signUp.verifications.sendEmailCode();
      if (res.error) {
        handleClerkError(res.error);
      } else {
        setResendStatus('Verification code sent.');
        setResendCooldown(30);
      }
    } catch (err) {
      handleClerkError(err);
    }
  };

  // Change email / start over handler
  const handleStartOver = async () => {
    if (isFetching) return;
    setFormError(null);
    setVerificationCode('');
    setResendStatus(null);
    setPassword('');
    setConfirmPassword('');
    setAgreeTerms(false);
    setErrors({});

    try {
      await signUp.reset();
    } catch (err) {
      if (import.meta.env.DEV) {
        console.error('[OccluSense Auth] Reset sign-up failed:', err);
      }
    }
  };

  // Compute reactive errors
  const emailError = errors.email || clerkErrors?.fields?.emailAddress?.message;
  const passwordError = errors.password || clerkErrors?.fields?.password?.message;
  const codeError = errors.code || clerkErrors?.fields?.code?.message;
  const nameError = errors.name || clerkErrors?.fields?.firstName?.message;
  const globalError = formError || clerkErrors?.global?.[0]?.message;

  return (
    <AuthLayout
      eyebrow="OCCLUSENSE / ACCOUNT"
      headingPrefix={isVerifyingEmail ? 'VERIFY' : 'CREATE'}
      headingAccent={isVerifyingEmail ? 'your email.' : 'your account.'}
      subtitle={
        isVerifyingEmail
          ? `We've sent a verification code to ${signUp?.emailAddress || email}.`
          : 'Join OccluSense.'
      }
    >
      {isVerifyingEmail ? (
        /* Email Verification Step */
        <form className="auth-form-element" onSubmit={handleVerifySubmit} noValidate>
          <AuthInput
            id="verification-code"
            name="code"
            label="Verification code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={verificationCode}
            onChange={(e) => {
              setVerificationCode(e.target.value.trim());
              if (errors.code) setErrors((prev) => ({ ...prev, code: undefined }));
              if (formError) setFormError(null);
            }}
            placeholder="Enter verification code"
            required
            error={codeError}
          />

          {globalError && (
            <div className="auth-field-error form-level-error" role="alert">
              {globalError}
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
            {isFetching ? 'Verifying...' : 'Verify email'}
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
                onClick={handleStartOver}
                disabled={isFetching}
                className="auth-action-btn"
              >
                Change email
              </button>
            </div>
          </div>
        </form>
      ) : (
        /* Initial Sign Up Form */
        <form className="auth-form-element" onSubmit={handleSignupSubmit} noValidate>
          <AuthInput
            id="signup-name"
            name="name"
            label="Full name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
              if (formError) setFormError(null);
            }}
            placeholder="Dr. Jordan Mitchell"
            required
            autoComplete="name"
            error={nameError}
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
              if (formError) setFormError(null);
            }}
            placeholder="name@institution.org"
            required
            autoComplete="email"
            error={emailError}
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
              if (formError) setFormError(null);
            }}
            placeholder="••••••••"
            required
            autoComplete="new-password"
            error={passwordError}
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
              if (formError) setFormError(null);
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
                if (formError) setFormError(null);
              }}
              className="auth-checkbox-input"
              aria-invalid={Boolean(errors.agreeTerms)}
              aria-describedby={errors.agreeTerms ? 'signup-terms-error' : undefined}
            />
            <label htmlFor="signup-terms" className="auth-checkbox-label">
              I agree to the{' '}
              <Link
                to="/terms"
                target="_blank"
                rel="noopener noreferrer"
                className="auth-inline-link"
                onClick={(e) => e.stopPropagation()}
              >
                Terms of Service
              </Link>{' '}
              and{' '}
              <Link
                to="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="auth-inline-link"
                onClick={(e) => e.stopPropagation()}
              >
                Privacy Policy
              </Link>
            </label>
          </div>
          {errors.agreeTerms && (
            <div id="signup-terms-error" className="auth-field-error" role="alert">
              {errors.agreeTerms}
            </div>
          )}

          {/* Clerk Captcha Mount */}
          <div id="clerk-captcha" />

          {globalError && (
            <div className="auth-field-error form-level-error" role="alert">
              {globalError}
            </div>
          )}

          <button
            type="submit"
            className="auth-submit-btn"
            disabled={isFetching}
          >
            {isFetching ? 'Creating account...' : 'Create account'}
          </button>

          <div className="auth-form-footer">
            Already have an account?
            <Link to="/login" className="auth-nav-link">
              Log in
            </Link>
          </div>
        </form>
      )}
    </AuthLayout>
  );
}
