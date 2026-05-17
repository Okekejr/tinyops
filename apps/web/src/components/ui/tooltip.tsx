'use client';

import { useId, useState, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

type TooltipSide = 'top' | 'bottom' | 'left' | 'right';

interface TooltipProps {
  content: string;
  children: React.ReactNode;
  side?: TooltipSide;
  delayDuration?: number;
  className?: string;
}

export function Tooltip({ content, children, side = 'bottom', className }: TooltipProps) {
  const id = useId();
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const positionTooltip = useCallback(() => {
    const trigger = triggerRef.current;
    const tooltip = tooltipRef.current;
    if (!trigger || !tooltip) return;

    const rect = trigger.getBoundingClientRect();
    const tipRect = tooltip.getBoundingClientRect();
    const gap = 8;

    let top: number;
    let left: number;

    switch (side) {
      case 'top':
        top = rect.top - tipRect.height - gap;
        left = rect.left + rect.width / 2 - tipRect.width / 2;
        break;
      case 'bottom':
        top = rect.bottom + gap;
        left = rect.left + rect.width / 2 - tipRect.width / 2;
        break;
      case 'left':
        top = rect.top + rect.height / 2 - tipRect.height / 2;
        left = rect.left - tipRect.width - gap;
        break;
      case 'right':
        top = rect.top + rect.height / 2 - tipRect.height / 2;
        left = rect.right + gap;
        break;
    }

    const padding = 8;
    if (left < padding) left = padding;
    if (left + tipRect.width > window.innerWidth - padding) {
      left = window.innerWidth - tipRect.width - padding;
    }
    if (top < padding) top = padding;
    if (top + tipRect.height > window.innerHeight - padding) {
      top = window.innerHeight - tipRect.height - padding;
    }

    setCoords({ top, left });
  }, [side]);

  const show = useCallback(() => {
    setVisible(true);
    requestAnimationFrame(positionTooltip);
  }, [positionTooltip]);

  const hide = useCallback(() => {
    setVisible(false);
    setCoords(null);
  }, []);

  const tooltipEl = mounted && visible
    ? createPortal(
        <span
          ref={tooltipRef}
          id={id}
          role="tooltip"
          className={cn(
            'pointer-events-none fixed rounded-lg bg-surface-elevated border border-edge px-2.5 py-1.5 text-2xs text-content-secondary',
            'min-w-[180px] max-w-[320px] whitespace-normal shadow-lg break-words',
            'z-[9999]',
            'transition-opacity duration-150',
            coords ? 'opacity-100' : 'opacity-0',
          )}
          style={coords ? { top: coords.top, left: coords.left } : { top: -9999, left: -9999 }}
        >
          {content}
        </span>,
        document.body,
      )
    : null;

  return (
    <>
      <span
        ref={triggerRef}
        className={cn('inline-flex', className)}
        tabIndex={0}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        aria-describedby={visible ? id : undefined}
      >
        {children}
      </span>
      {tooltipEl}
    </>
  );
}
