import { useEffect, useState, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import './Navbar.css';

export function Navbar() {
  const location = useLocation();
  const navigate = useNavigate();
  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const isLandingPage = location.pathname === '/';
  const isDashboardPage = location.pathname.startsWith('/dashboard');
  const isAboutPage = location.pathname === '/about';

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

  // Explore the Heart: Smooth scroll to top if already on landing page, otherwise navigate to /
  const handleExploreClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setMobileOpen(false);

      if (isLandingPage) {
        window.scrollTo({
          top: 0,
          behavior: 'smooth',
        });
      } else {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
        navigate('/');
      }
    },
    [isLandingPage, navigate]
  );

  const handleDashboardClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setMobileOpen(false);
      navigate('/dashboard');
    },
    [navigate]
  );

  const handleReportsClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setMobileOpen(false);
    console.info('[OccluSense Navbar] Reports clicked — route scheduled for future integration.');
  }, []);

  const handleAboutClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setMobileOpen(false);
    if (isAboutPage) {
      window.scrollTo({
        top: 0,
        behavior: 'smooth',
      });
    } else {
      navigate('/about');
    }
  }, [isAboutPage, navigate]);

  const handleLoginClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setMobileOpen(false);
    console.info('[OccluSense Navbar] Log in clicked — authentication scheduled for future integration.');
  }, []);

  const handleSignupClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setMobileOpen(false);
    console.info('[OccluSense Navbar] Sign up clicked — registration scheduled for future integration.');
  }, []);

  return (
    <div className="occlusense-navbar-root">
      <nav
        className={`occlusense-navbar-shell ${isScrolled ? 'is-scrolled' : ''}`}
        aria-label="Main navigation"
      >
        {/* Brand: OccluSense (Pure White) */}
        <button
          type="button"
          className="occlusense-brand"
          onClick={handleExploreClick}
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
        </button>

        {/* Center Navigation Links */}
        <ul className="occlusense-nav-center">
          <li className="occlusense-nav-item">
            <button
              type="button"
              className={`occlusense-nav-link ${isLandingPage ? 'is-active' : ''}`}
              onClick={handleExploreClick}
            >
              Explore the Heart
            </button>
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
              className={`occlusense-nav-link ${isAboutPage ? 'is-active' : ''}`}
              onClick={handleAboutClick}
            >
              About
            </button>
          </li>
        </ul>

        {/* Right Auth Group: Transparent Pill Buttons with Left-to-Right Fill */}
        <div className="occlusense-auth-group">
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
            <button
              type="button"
              className={`occlusense-mobile-link ${isLandingPage ? 'is-active' : ''}`}
              onClick={handleExploreClick}
            >
              Explore the Heart
            </button>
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
            <button
              type="button"
              className={`occlusense-mobile-link ${isAboutPage ? 'is-active' : ''}`}
              onClick={handleAboutClick}
            >
              About
            </button>
          </li>
        </ul>

        <div className="occlusense-mobile-divider" aria-hidden="true" />

        {/* Mobile Auth: Sign up (Primary first) then Log in */}
        <div className="occlusense-mobile-auth">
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
        </div>
      </div>
    </div>
  );
}
