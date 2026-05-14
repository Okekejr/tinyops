'use client';

import { cn } from '@/lib/utils';
import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from '@/lib/auth-constants';
import { Check } from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';

interface PasswordStrengthProps {
  password: string;
  className?: string;
}

interface PasswordRule {
  label: string;
  test: (pw: string) => boolean;
}

const RULES: PasswordRule[] = [
  { label: '8-72 characters', test: (pw) => pw.length >= PASSWORD_MIN_LENGTH && pw.length <= PASSWORD_MAX_LENGTH },
  { label: 'Uppercase', test: (pw) => /[A-Z]/.test(pw) },
  { label: 'Number', test: (pw) => /\d/.test(pw) },
  { label: 'Special character', test: (pw) => /[^A-Za-z0-9]/.test(pw) },
];

export function PasswordStrength({ password, className }: PasswordStrengthProps) {
  const prefersReducedMotion = useReducedMotion();

  if (!password) return null;

  const checks = RULES.map((rule) => ({ label: rule.label, met: rule.test(password) }));
  const metCount = checks.filter((c) => c.met).length;

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
      className={cn('pt-2 overflow-hidden', className)}
    >
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {metCount} of {checks.length} password requirements met
      </span>
      <div className="flex items-center gap-1">
        {checks.map((check, i) => (
          <div
            key={i}
            className={cn(
              'h-1 flex-1 rounded-full transition-colors',
              check.met ? 'bg-accent' : 'bg-edge',
            )}
            style={{ transitionDelay: `${i * 50}ms`, transitionDuration: '200ms' }}
          />
        ))}
        <span className="text-2xs text-content-tertiary ml-2 tabular-nums">
          {metCount}/{checks.length}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2" role="group" aria-label="Password requirements">
        {checks.map((check) => (
          <span
            key={check.label}
            className={cn(
              'text-2xs flex items-center gap-1 transition-colors',
              check.met ? 'text-content-secondary' : 'text-content-tertiary/50',
            )}
            aria-label={`${check.label}, ${check.met ? 'met' : 'not met'}`}
          >
            <Check className={cn('h-2.5 w-2.5', check.met ? 'text-accent' : 'text-content-tertiary/30')} />
            {check.label}
          </span>
        ))}
      </div>
    </motion.div>
  );
}

export function isPasswordValid(password: string): boolean {
  return RULES.every((rule) => rule.test(password));
}
