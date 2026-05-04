'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown } from 'lucide-react';

const SNOOZE_OPTIONS = [
  { label: '1 day', days: 1 },
  { label: '3 days', days: 3 },
  { label: '7 days', days: 7 },
  { label: '14 days', days: 14 },
];

interface SnoozePopoverProps {
  onSnooze: (days: number) => void;
  disabled?: boolean;
}

export function SnoozePopover({ onSnooze, disabled }: SnoozePopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });

  useEffect(() => setMounted(true), []);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const menuHeight = 140;
    const placeAbove = spaceBelow < menuHeight && rect.top > menuHeight;
    setPosition({
      top: placeAbove ? rect.top - menuHeight - 4 : rect.bottom + 4,
      left: Math.max(8, rect.right - 128),
    });
  }, []);

  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => {
        const first = menuRef.current?.querySelector('[role="menuitem"]') as HTMLElement;
        first?.focus();
      });
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    function handleClickOutside(e: MouseEvent) {
      if (
        triggerRef.current?.contains(e.target as Node) ||
        menuRef.current?.contains(e.target as Node)
      ) return;
      setIsOpen(false);
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isOpen, updatePosition]);

  const handleKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = menuRef.current?.querySelectorAll('[role="menuitem"]')[index + 1] as HTMLElement;
      next?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = menuRef.current?.querySelectorAll('[role="menuitem"]')[index - 1] as HTMLElement;
      prev?.focus();
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={(e) => { e.stopPropagation(); setIsOpen(!isOpen); }}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className="inline-flex items-center gap-0.5 text-2xs text-content-tertiary hover:text-content-secondary disabled:opacity-40"
      >
        Snooze
        <ChevronDown className="h-2.5 w-2.5" />
      </button>
      {mounted && createPortal(
        <AnimatePresence>
          {isOpen && (
            <motion.div
              ref={menuRef}
              initial={{ opacity: 0, scale: 0.95, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -4 }}
              transition={{ duration: 0.15 }}
              style={{ position: 'fixed', top: position.top, left: position.left, visibility: position.top === 0 ? 'hidden' : 'visible' }}
              className="w-32 max-w-[calc(100vw-2rem)] rounded-lg border border-edge bg-surface-primary shadow-xl py-1 z-[60]"
              role="menu"
              aria-label="Snooze duration options"
            >
              {SNOOZE_OPTIONS.map((opt, i) => (
                <button
                  key={opt.days}
                  type="button"
                  role="menuitem"
                  tabIndex={i === 0 ? 0 : -1}
                  onKeyDown={(e) => handleKeyDown(e, i)}
                  onClick={() => {
                    setIsOpen(false);
                    onSnooze(opt.days);
                  }}
                  className="w-full px-3 py-1.5 text-left text-xs text-content-secondary hover:bg-surface-tertiary hover:text-content-primary transition-colors focus:bg-surface-tertiary focus:text-content-primary focus:outline-none"
                >
                  {opt.label}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
