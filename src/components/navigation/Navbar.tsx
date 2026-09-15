import { useEffect, useState, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useUser, useClerk } from '@clerk/react';
import { ProfileMenu } from './ProfileMenu';
import { HeartPulse } from 'lucide-react';
import './Navbar.css';

export function Navbar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isLoaded, isSignedIn, user } = useUser();
  const { signOut } = useClerk();

  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const isLandingPage = location.pathname === '/';
  const isDashboardPage = location.pathname.startsWith('/dashboard');
  const isExploreSection = isLandingPage && location.hash === '#explore';
  const isAboutSection = isLandingPage && location.hash !== '#explore';
  const isTwinPage = location.pathname.startsWith('/twin');

  // Lightweight passive scroll listener for navbar background opacity
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleScroll = () => {
      const scrolled = window.scrollY > 20;
      setIsScrolled((prev) => (prev !== scrolled ? scrolled : prev));
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();

    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, []);

  // Close mobile drawer on route change or Escape key
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen]);

  const handleHomeSectionClick = useCallback(
    (section: 'about' | 'explore') => (e: React.MouseEvent<HTMLAnchorElement>) => {
      e.preventDefault();
      setMobileOpen(false);

      navigate(`/#${section}`, {
        state: isLandingPage ? { homeSectionScrollBehavior: 'smooth' } : undefined,
      });
    },
    [isLandingPage, navigate]
  );

  const handleExploreClick = handleHomeSectionClick('explore');
  const handleAboutClick = handleHomeSectionClick('about');

  const handleBrandClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setMobileOpen(false);
    if (isLandingPage) {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    }
    navigate('/');
  }, [isLandingPage, navigate]);

  const handleDashboardClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setMobileOpen(false);
      navigate('/dashboard');
    },
    [navigate]
  );

  const handleReportsClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setMobileOpen(false);
      navigate('/reports');
    },
    [navigate]
  );

  const handleTwinClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setMobileOpen(false);
    navigate('/twin');
  }, [navigate]);
  const handleLoginClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setMobileOpen(false);
    navigate('/login');
  }, [navigate]);

  const handleSignupClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setMobileOpen(false);
    navigate('/signup');
  }, [navigate]);

  const handleMobileSignOut = useCallback(async () => {
    setMobileOpen(false);
    try {
      await signOut({ redirectUrl: '/' });
    } catch {
      navigate('/', { replace: true });
    }
  }, [signOut, navigate]);

  // Derive mobile profile details
  const userFullName =
    user?.fullName ||
    [user?.firstName, user?.lastName].filter(Boolean).join(' ') ||
    'OccluSense User';

  const userEmail =
    user?.primaryEmailAddress?.emailAddress ||
    user?.emailAddresses?.[0]?.emailAddress ||
    '';

  const userImageUrl = user?.imageUrl;

  const userInitials =
    user?.firstName && user?.lastName
      ? `${user.firstName[0]}${user.lastName[0]}`.toUpperCase()
      : user?.firstName
        ? user.firstName.slice(0, 2).toUpperCase()
        : userEmail
          ? userEmail.slice(0, 2).toUpperCase()
          : 'OS';

  return (
    <div className="occlusense-navbar-root">
      <nav
        className={`occlusense-navbar-shell ${isScrolled ? 'is-scrolled' : ''}`}
        aria-label="Main navigation"
      >
        {/* Brand: OccluSense (Pure White) */}
        <a
          href="/"
          className="occlusense-brand"
          onClick={handleBrandClick}
          aria-label="OccluSense home"
        >
          <span className="occlusense-brand-icon" aria-hidden="true">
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
          <span className="occlusense-brand-text">OccluSense</span>
        </a>

        {/* Center Navigation Links */}
        <ul className="occlusense-nav-center">
          <li className="occlusense-nav-item">
            <a
              href="/#explore"
              className={`occlusense-nav-link ${isExploreSection ? 'is-active' : ''}`}
              onClick={handleExploreClick}
            >
              Explore the Heart
            </a>
          </li>
          <li className="occlusense-nav-item">
            <button
              type="button"
              className={`occlusense-nav-link ${isDashboardPage ? 'is-active' : ''}`}
              onClick={handleDashboardClick}
            >
              Dashboard / Monitoring
            </button>
          </li>
          <li className="occlusense-nav-item">
            <button
              type="button"
              className="occlusense-nav-link"
              onClick={handleReportsClick}
            >
              Reports
            </button>
          </li>
          <li className="occlusense-nav-item">
            <button
              type="button"
              className={`occlusense-nav-link ${isTwinPage ? 'is-active' : ''}`}
              onClick={handleTwinClick}
              aria-current={isTwinPage ? 'page' : undefined}
            >
              <HeartPulse size={15} strokeWidth={2} aria-hidden="true" />
              Digital twin
            </button>
          </li>
          <li className="occlusense-nav-item">
            <a
              href="/#about"
              className={`occlusense-nav-link ${isAboutSection ? 'is-active' : ''}`}
              onClick={handleAboutClick}
            >
              About
            </a>
          </li>
        </ul>

        {/* Right Auth Group: Auth-aware */}
        <div className="occlusense-auth-group">
          {!isLoaded ? (
            <div className="occlusense-auth-placeholder" aria-hidden="true" />
          ) : isSignedIn ? (
            <ProfileMenu />
          ) : (
            <>
              <button
                type="button"
                className="occlusense-btn-pill occlusense-btn-login"
                onClick={handleLoginClick}
              >
                <span className="occlusense-btn-text">Log in</span>
              </button>
              <button
                type="button"
                className="occlusense-btn-pill occlusense-btn-signup"
                onClick={handleSignupClick}
              >
                <span className="occlusense-btn-text">Sign up</span>
              </button>
            </>
          )}
        </div>

        {/* Mobile Toggle Button */}
        <button
          type="button"
          className="occlusense-mobile-toggle"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-controls="occlusense-mobile-menu"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
        >
          <span className="occlusense-hamburger" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </button>
      </nav>

      {/* Mobile Navigation Dropdown Menu */}
      <div
        id="occlusense-mobile-menu"
        className={`occlusense-mobile-menu ${mobileOpen ? 'is-open' : ''}`}
        aria-hidden={!mobileOpen}
      >
        <ul className="occlusense-mobile-links">
          <li>
            <a
              href="/#explore"
              className={`occlusense-mobile-link ${isExploreSection ? 'is-active' : ''}`}
              onClick={handleExploreClick}
            >
              Explore the Heart
            </a>
          </li>
          <li>
            <button
              type="button"
              className={`occlusense-mobile-link ${isDashboardPage ? 'is-active' : ''}`}
              onClick={handleDashboardClick}
            >
              Dashboard / Monitoring
            </button>
          </li>
          <li>
            <button
              type="button"
              className="occlusense-mobile-link"
              onClick={handleReportsClick}
            >
              Reports
            </button>
          </li>
          <li>
            <a
              href="/#about"
              className={`occlusense-mobile-link ${isAboutSection ? 'is-active' : ''}`}
              onClick={handleAboutClick}
            >
              About
            </a>
          </li>
          <li>
            <button
              type="button"
              className={`occlusense-mobile-link ${isTwinPage ? 'is-active' : ''}`}
              onClick={handleTwinClick}
              aria-current={isTwinPage ? 'page' : undefined}
            >
              <HeartPulse size={15} strokeWidth={2} aria-hidden="true" />
              Digital twin
            </button>
          </li>
        </ul>

        <div className="occlusense-mobile-divider" aria-hidden="true" />

        {/* Mobile Auth: Auth-aware */}
        <div className="occlusense-mobile-auth">
          {!isLoaded ? (
            <div className="occlusense-mobile-auth-placeholder" aria-hidden="true" />
          ) : isSignedIn ? (
            <div className="occlusense-mobile-profile-card">
              <div className="occlusense-mobile-profile-header">
                <div className="occlusense-mobile-profile-avatar" aria-hidden="true">
                  {userImageUrl ? (
                    <img src={userImageUrl} alt="" className="occlusense-avatar-img" />
                  ) : (
                    <span className="occlusense-avatar-initials">{userInitials}</span>
                  )}
                </div>
                <div className="occlusense-mobile-profile-info">
                  <div className="occlusense-mobile-profile-name" title={userFullName}>
                    {userFullName}
                  </div>
                  {userEmail && (
                    <div className="occlusense-mobile-profile-email" title={userEmail}>
                      {userEmail}
                    </div>
                  )}
                </div>
              </div>
              <div className="occlusense-mobile-profile-actions">
                <button
                  type="button"
                  className="occlusense-btn-pill occlusense-btn-login"
                  onClick={handleMobileSignOut}
                >
                  <span className="occlusense-btn-text">Sign out</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="occlusense-btn-pill occlusense-btn-signup"
                onClick={handleSignupClick}
              >
                <span className="occlusense-btn-text">Sign up</span>
              </button>
              <button
                type="button"
                className="occlusense-btn-pill occlusense-btn-login"
                onClick={handleLoginClick}
              >
                <span className="occlusense-btn-text">Log in</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
