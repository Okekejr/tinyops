'use client';

import { useState, useEffect } from 'react';
import { ChevronUp } from 'lucide-react';

export function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    function onScroll() {
      setVisible(window.scrollY > 300);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  function scrollUp() {
    const prefersReduced =
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
  }

  return (
    <button
      onClick={scrollUp}
      aria-label="Back to top"
      className={`back-to-top fixed bottom-6 right-6 z-[var(--z-sticky)] md:hidden bg-bg-raised/90 backdrop-blur-sm shadow-card rounded-full p-3 transition-opacity duration-[var(--duration-card)] focus-visible:shadow-ring ${
        visible ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
    >
      <ChevronUp className="w-5 h-5 text-text-secondary" />
    </button>
  );
}
