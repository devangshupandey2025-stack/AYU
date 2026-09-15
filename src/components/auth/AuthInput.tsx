import { useState } from 'react';
import type { ChangeEvent, MouseEvent } from 'react';

export interface AuthInputProps {
  id: string;
  name: string;
  label: string;
  type?: 'text' | 'email' | 'password';
  value: string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  placeholder?: string;
  required?: boolean;
  autoComplete?: string;
  inputMode?: 'none' | 'text' | 'decimal' | 'numeric' | 'tel' | 'search' | 'email' | 'url';
  error?: string | null;
  disabled?: boolean;
}

export function AuthInput({
  id,
  name,
  label,
  type = 'text',
  value,
  onChange,
  placeholder,
  required = false,
  autoComplete,
  inputMode,
  error,
  disabled = false,
}: AuthInputProps) {
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === 'password';
  const effectiveType = isPassword ? (showPassword ? 'text' : 'password') : type;
  const errorId = `${id}-error`;

  const togglePasswordVisibility = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setShowPassword((prev) => !prev);
  };

  return (
    <div className={`auth-field-group ${error ? 'has-error' : ''}`}>
      <div className="auth-field-header">
        <label htmlFor={id} className="auth-field-label">
          {label}
        </label>
        {isPassword && (
          <button
            type="button"
            className="auth-password-toggle"
            onClick={togglePasswordVisibility}
            aria-label={showPassword ? `Hide ${label}` : `Show ${label}`}
            tabIndex={0}
          >
            {showPassword ? 'Hide' : 'Show'}
          </button>
        )}
      </div>

      <div className="auth-input-wrapper">
        <input
          id={id}
          name={name}
          type={effectiveType}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          required={required}
          autoComplete={autoComplete}
          inputMode={inputMode}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className="auth-text-input"
        />
      </div>

      {error && (
        <div id={errorId} className="auth-field-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
