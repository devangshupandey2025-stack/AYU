import { useEffect, useState, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { HeartPulse } from 'lucide-react';
import './Navbar.css';

export function Navbar() {
  const location = useLocation();
  const navigate = useNavigate();

  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const isLandingPage = location.pathname === '/';
  const isDashboardPage = location.pathname.startsWith('/dashboard');
  const isExploreExperience = isLandingPage;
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

  const handleExploreClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      e.preventDefault();
      setMobileOpen(false);
      navigate('/#explore', {
        state: {
          homeSectionScrollBehavior: isLandingPage ? 'smooth' : 'auto',
        },
      });
    },
    [isLandingPage, navigate]
  );

  const handleBrandClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setMobileOpen(false);
    navigate('/', {
      state: {
        homeSectionScrollBehavior: isLandingPage ? 'smooth' : 'auto',
      },
    });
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
              className={`occlusense-nav-link ${isExploreExperience ? 'is-active' : ''}`}
              onClick={handleExploreClick}
            >
              Explore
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
        </ul>

        {/* Demo label */}
        <div className="occlusense-auth-group">
          <span className="occlusense-demo-badge">DEMO</span>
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
              className={`occlusense-mobile-link ${isExploreExperience ? 'is-active' : ''}`}
              onClick={handleExploreClick}
            >
              Explore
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

        {/* Mobile demo label */}
        <div className="occlusense-mobile-auth">
          <span className="occlusense-demo-badge">DEMO MODE · AUTH OFF</span>
        </div>
      </div>
    </div>
  );
}
