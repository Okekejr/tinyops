'use client';

import { useState, useEffect, useRef, useCallback } from 'react';

export function useScrollSpy(
  sectionIds: string[],
  options?: { threshold?: number; rootMargin?: string },
): string {
  const [activeId, setActiveId] = useState(sectionIds[0] ?? '');
  const hashUpdateEnabled = useRef(false);

  const handleScrollOnce = useCallback(() => {
    hashUpdateEnabled.current = true;
  }, []);

  useEffect(() => {
    const initialHash = window.location.hash.slice(1);
    if (initialHash && sectionIds.includes(initialHash)) {
      setActiveId(initialHash);
      const el = document.getElementById(initialHash);
      if (el) el.scrollIntoView({ behavior: 'auto' });
      const timer = setTimeout(() => {
        hashUpdateEnabled.current = true;
      }, 500);
      return () => clearTimeout(timer);
    } else {
      window.addEventListener('scroll', handleScrollOnce, { once: true });
      return () => window.removeEventListener('scroll', handleScrollOnce);
    }
  }, [sectionIds, handleScrollOnce]);

  useEffect(() => {
    const elements = sectionIds
      .map((id) => document.getElementById(id))
      .filter(Boolean) as HTMLElement[];

    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);

        if (visible.length > 0) {
          const id = visible[0].target.id;
          setActiveId(id);
          if (hashUpdateEnabled.current) {
            history.replaceState(null, '', `#${id}`);
          }
        }
      },
      {
        threshold: options?.threshold ?? 0.3,
        rootMargin: options?.rootMargin ?? '-96px 0px 0px 0px',
      },
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [sectionIds, options?.threshold, options?.rootMargin]);

  return activeId;
}
