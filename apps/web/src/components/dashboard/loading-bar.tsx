'use client';

import { useState, useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

export function LoadingBar() {
  const pathname = usePathname();
  const previousPathname = useRef(pathname);
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);
  const delayRef = useRef<NodeJS.Timeout>();
  const resetRef = useRef<NodeJS.Timeout>();

  useEffect(() => {
    if (pathname === previousPathname.current) return;
    previousPathname.current = pathname;

    if (delayRef.current) clearTimeout(delayRef.current);
    if (resetRef.current) clearTimeout(resetRef.current);

    setProgress(100);
    resetRef.current = setTimeout(() => {
      setVisible(false);
      setProgress(0);
    }, 300);
  }, [pathname]);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement).closest('a');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('http') || href.startsWith('#') || href === pathname) return;

      if (delayRef.current) clearTimeout(delayRef.current);
      if (resetRef.current) clearTimeout(resetRef.current);

      delayRef.current = setTimeout(() => {
        setVisible(true);
        setProgress(0);
        requestAnimationFrame(() => setProgress(80));
      }, 150);
    };

    document.addEventListener('click', handleClick, true);
    return () => document.removeEventListener('click', handleClick, true);
  }, [pathname]);

  if (!visible && progress === 0) return null;

  return (
    <div className="h-0.5 w-full overflow-hidden">
      <div
        className="h-full transition-[width] duration-500 ease-out"
        style={{
          width: `${progress}%`,
          background: 'linear-gradient(90deg, transparent, rgb(var(--accent-base)), transparent)',
        }}
      />
    </div>
  );
}
