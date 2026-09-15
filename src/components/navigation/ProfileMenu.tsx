import { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useUser, useClerk } from '@clerk/react';

export function ProfileMenu() {
  const { user } = useUser();
  const { signOut, openUserProfile } = useClerk();
  const navigate = useNavigate();
  const location = useLocation();

  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Close dropdown on route changes
  useEffect(() => {
    setIsOpen(false);
  }, [location.pathname]);

  // Click outside listener
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleToggle = useCallback(() => {
    setIsOpen((prev) => !prev);
  }, []);

  const handleManageAccount = useCallback(() => {
    setIsOpen(false);
    openUserProfile();
  }, [openUserProfile]);

  const handleSignOut = useCallback(async () => {
    setIsOpen(false);
    try {
      await signOut({ redirectUrl: '/' });
    } catch {
      // Fallback navigation
      navigate('/', { replace: true });
    }
  }, [signOut, navigate]);

  // Derive user display attributes
  const fullName =
    user?.fullName ||
    [user?.firstName, user?.lastName].filter(Boolean).join(' ') ||
    'OccluSense User';

  const primaryEmail =
    user?.primaryEmailAddress?.emailAddress ||
    user?.emailAddresses?.[0]?.emailAddress ||
    '';

  const imageUrl = user?.imageUrl;

  // Extract initials for fallback
  const getInitials = () => {
    if (user?.firstName && user?.lastName) {
      return `${user.firstName[0]}${user.lastName[0]}`.toUpperCase();
    }
    if (user?.firstName) {
      return user.firstName.slice(0, 2).toUpperCase();
    }
    if (primaryEmail) {
      return primaryEmail.slice(0, 2).toUpperCase();
    }
    return 'OS';
  };

  const initials = getInitials();

  return (
    <div className="occlusense-profile-container" ref={menuRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`occlusense-btn-pill occlusense-btn-profile ${isOpen ? 'is-active' : ''}`}
        onClick={handleToggle}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls="occlusense-profile-dropdown"
        aria-label={`User profile menu for ${fullName}`}
      >
        <span className="occlusense-avatar-badge" aria-hidden="true">
          {imageUrl ? (
            <img
              src={imageUrl}
              alt=""
              className="occlusense-avatar-img"
              loading="lazy"
            />
          ) : (
            <span className="occlusense-avatar-initials">{initials}</span>
          )}
        </span>
        <span className="occlusense-btn-text">Profile</span>
        <svg
          className={`occlusense-profile-chevron ${isOpen ? 'is-open' : ''}`}
          viewBox="0 0 10 6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M1 1l4 4 4-4" />
        </svg>
      </button>

      {isOpen && (
        <div
          id="occlusense-profile-dropdown"
          className="occlusense-profile-dropdown"
          role="menu"
          aria-label="User account actions"
        >
          <div className="occlusense-profile-header">
            <div className="occlusense-profile-header-avatar" aria-hidden="true">
              {imageUrl ? (
                <img src={imageUrl} alt="" className="occlusense-avatar-img" />
              ) : (
                <span className="occlusense-avatar-initials">{initials}</span>
              )}
            </div>
            <div className="occlusense-profile-info">
              <div className="occlusense-profile-name" title={fullName}>
                {fullName}
              </div>
              {primaryEmail && (
                <div className="occlusense-profile-email" title={primaryEmail}>
                  {primaryEmail}
                </div>
              )}
            </div>
          </div>

          <div className="occlusense-profile-divider" role="separator" />

          <div className="occlusense-profile-actions">
            <button
              type="button"
              className="occlusense-profile-action-btn"
              onClick={handleManageAccount}
              role="menuitem"
            >
              <svg
                className="occlusense-profile-action-icon"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="8" cy="8" r="3" />
                <path d="M13.2 10.3a1.4 1.4 0 0 0 .3 1.5l.1.1a1.4 1.4 0 0 1-2 2l-.1-.1a1.4 1.4 0 0 0-1.5-.3 1.4 1.4 0 0 0-.9 1.3V15a1.4 1.4 0 0 1-2.8 0v-.2a1.4 1.4 0 0 0-.9-1.3 1.4 1.4 0 0 0-1.5.3l-.1.1a1.4 1.4 0 0 1-2-2l.1-.1a1.4 1.4 0 0 0 .3-1.5 1.4 1.4 0 0 0-1.3-.9H1a1.4 1.4 0 0 1 0-2.8h.2a1.4 1.4 0 0 0 1.3-.9 1.4 1.4 0 0 0-.3-1.5l-.1-.1a1.4 1.4 0 0 1 2-2l.1.1a1.4 1.4 0 0 0 1.5.3 1.4 1.4 0 0 0 .9-1.3V1a1.4 1.4 0 0 1 2.8 0v.2a1.4 1.4 0 0 0 .9 1.3 1.4 1.4 0 0 0 1.5-.3l.1-.1a1.4 1.4 0 0 1 2 2l-.1.1a1.4 1.4 0 0 0-.3 1.5 1.4 1.4 0 0 0 1.3.9h.2a1.4 1.4 0 0 1 0 2.8h-.2a1.4 1.4 0 0 0-1.3.9z" />
              </svg>
              <span>Manage account</span>
            </button>

            <button
              type="button"
              className="occlusense-profile-action-btn occlusense-profile-signout"
              onClick={handleSignOut}
              role="menuitem"
            >
              <svg
                className="occlusense-profile-action-icon"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 14H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h3" />
                <polyline points="10 11 13 8 10 5" />
                <line x1="13" y1="8" x2="5" y2="8" />
              </svg>
              <span>Sign out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
