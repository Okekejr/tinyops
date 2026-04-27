'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

interface TemplateVarPillProps {
  value: string;
  description: string;
}

export function TemplateVarPill({ value, description }: TemplateVarPillProps) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timeoutRef = useRef<NodeJS.Timeout>();
  const descriptionId = useRef(`desc-${value.replace(/[{}\.]/g, '')}`).current;

  useEffect(() => {
    return () => { if (timeoutRef.current) clearTimeout(timeoutRef.current); };
  }, []);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = value;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
        setCopied(true);
      } catch {
        setCopyFailed(true);
      }
    }
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      setCopied(false);
      setCopyFailed(false);
    }, 2000);
  }, [value]);

  return (
    <motion.button
      onClick={handleCopy}
      onBlur={() => {
        if (copied) {
          setCopied(false);
          if (timeoutRef.current) clearTimeout(timeoutRef.current);
        }
      }}
      whileTap={{ scale: 0.97 }}
      className={cn(
        'group/pill relative inline-flex items-center gap-1 rounded-md px-2 py-1 text-2xs font-mono min-h-[28px] transition-colors duration-200',
        'focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-1 focus-visible:ring-offset-surface-primary focus:outline-none',
        copied
          ? 'bg-success/15 text-success'
          : copyFailed
            ? 'bg-danger/10 text-danger'
            : 'bg-surface-tertiary text-accent hover:bg-accent/10 cursor-pointer',
      )}
      aria-label={`Copy ${value} to clipboard`}
      aria-describedby={descriptionId}
    >
      <span>{value}</span>
      <AnimatePresence>
        {copied && (
          <motion.span
            key="check"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
          >
            <Check className="h-2.5 w-2.5" />
          </motion.span>
        )}
      </AnimatePresence>
      <span id={descriptionId} className="sr-only">{description}</span>
      <span className="sr-only" aria-live="polite">
        {copied ? `${value} copied to clipboard` : copyFailed ? 'Copy failed' : ''}
      </span>
      <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2 py-1 rounded bg-surface-secondary border border-edge text-2xs text-content-secondary whitespace-nowrap opacity-0 group-hover/pill:opacity-100 group-focus-within/pill:opacity-100 transition-opacity pointer-events-none z-20">
        {description}
      </span>
    </motion.button>
  );
}
