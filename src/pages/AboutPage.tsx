import { useEffect } from 'react';
import { Navbar } from '../components/navigation/Navbar';
import { AboutIntroHero } from '../components/about/AboutIntroHero';
import { AboutRemainingSections } from '../components/about/AboutRemainingSections';
import './AboutPage.css';

export function AboutPage() {
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, []);

  return (
    <div className="about-page-wrapper">
      <Navbar />

      <main id="main-content" className="about-page" tabIndex={-1}>
        <AboutIntroHero />
        <AboutRemainingSections />
      </main>
    </div>
  );
}
