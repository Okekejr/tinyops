'use client';

import { useState, useCallback, useRef, useEffect, useId } from 'react';
import { HelpCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { Input } from '@/components/ui/input';
import { validatePattern, getPatternExamples, GLOB_PATTERN_MAX_LENGTH } from '@/lib/glob-utils';
import type { PatternValidationResult } from '@/lib/glob-utils';

interface PatternInputProps {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
}

export function PatternInput({ value, onChange, onBlur, placeholder }: PatternInputProps) {
  const [validation, setValidation] = useState<PatternValidationResult | null>(null);
  const [examples, setExamples] = useState<string[]>([]);
  const [showReference, setShowReference] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  const warningId = useId();

  const validate = useCallback((pattern: string) => {
    if (!pattern.trim()) {
      setValidation(null);
      setExamples([]);
      return;
    }
    const result = validatePattern(pattern);
    setValidation(result);
    if (result.valid) {
      setExamples(getPatternExamples(pattern));
    } else {
      setExamples([]);
    }
  }, []);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => validate(value), 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [value, validate]);

  const charCount = value.length;
  const showCounter = charCount > 150;

  return (
    <>
      <Input
        className="font-mono pr-14"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder ?? '*.test.*'}
        error={validation?.error}
        rightElement={
          <div className="flex items-center gap-1.5">
            {showCounter && (
              <span className={`text-caption tabular-nums ${
                charCount > GLOB_PATTERN_MAX_LENGTH ? 'text-status-danger' : 'text-text-tertiary'
              }`}>
                {charCount}
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowReference(!showReference)}
              className={`transition-colors ${
                showReference ? 'text-text-secondary' : 'text-text-tertiary hover:text-text-secondary'
              }`}
              aria-label="Pattern syntax reference"
              aria-expanded={showReference}
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </button>
          </div>
        }
      />

      <AnimatePresence>
        {validation?.warning && (
          <motion.p
            id={warningId}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="text-caption text-status-warning"
            role="status"
          >
            {validation.warning}
          </motion.p>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {examples.length > 0 && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="text-caption text-text-tertiary"
            aria-live="polite"
          >
            <span>Example matches: </span>
            {examples.map((ex) => (
              <code key={ex} className="font-mono bg-bg-raised rounded px-1 mr-1">{ex}</code>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showReference && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="text-caption text-text-tertiary bg-bg-raised rounded p-3 space-y-1.5"
            role="region"
            aria-label="Pattern syntax reference"
          >
            <p><code className="font-mono text-text-secondary">*</code> — any characters in a filename</p>
            <p><code className="font-mono text-text-secondary">**</code> — any characters across directories</p>
            <p><code className="font-mono text-text-secondary">?</code> — exactly one character</p>
            <p><code className="font-mono text-text-secondary">{'[abc]'}</code> — one of a, b, or c</p>
            <p className="pt-1.5 border-t border-line-subtle">
              Patterns without <code className="font-mono">/</code> match the filename part of any path.
              Use <code className="font-mono">**/*.test.*</code> to match test files in any nested directory.
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
