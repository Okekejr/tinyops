'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ContextualInfoProps {
  tooltipKey: string;
  content: string;
  className?: string;
}

function isDismissed(key: string): boolean {
  if (typeof window === 'undefined') return true;
  return localStorage.getItem(`tinyops_tooltip_dismissed_${key}`) === 'true';
}

export function ContextualInfo({ tooltipKey, content, className }: ContextualInfoProps) {
  const [dismissed, setDismissed] = useState(() => isDismissed(tooltipKey));
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  const handleDismiss = useCallback(() => {
    localStorage.setItem(`tinyops_tooltip_dismissed_${tooltipKey}`, 'true');
    setDismissed(true);
    setOpen(false);
  }, [tooltipKey]);

  const positionPopover = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    setCoords({
      top: rect.top - 8,
      left: rect.left + rect.width / 2,
    });
  }, []);

  const toggle = useCallback(() => {
    setOpen((prev) => {
      if (!prev) requestAnimationFrame(positionPopover);
      return !prev;
    });
  }, [positionPopover]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        triggerRef.current && !triggerRef.current.contains(e.target as Node) &&
        popoverRef.current && !popoverRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  if (dismissed) return null;

  const popoverEl = mounted && open && coords
    ? createPortal(
        <div
          ref={popoverRef}
          className="fixed z-[9999] rounded-lg bg-surface-elevated border border-edge px-3 py-2 shadow-lg max-w-[240px] -translate-x-1/2"
          style={{ top: coords.top, left: coords.left, transform: 'translate(-50%, -100%)' }}
        >
          <p className="text-2xs text-content-secondary mb-1.5">{content}</p>
          <button
            onClick={handleDismiss}
            className="text-2xs text-accent hover:text-accent-muted transition-colors"
          >
            Got it
          </button>
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <button
        ref={triggerRef}
        onClick={toggle}
        className={cn('inline-flex', className)}
        aria-label="More info"
      >
        <Info className="h-3 w-3 text-content-tertiary hover:text-content-secondary transition-colors" />
      </button>
      {popoverEl}
    </>
  );
}
