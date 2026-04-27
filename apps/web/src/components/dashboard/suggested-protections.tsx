'use client';

import { useState } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { Lightbulb, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Suggestion {
  packId: string;
  reason: string;
}

interface SuggestedProtectionsProps {
  suggestions: Suggestion[];
}

const DISMISS_KEY = 'tinyops:dismissed-suggestions';

function getDismissed(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(DISMISS_KEY);
    return raw ? new Set(JSON.parse(raw)) : new Set();
  } catch {
    return new Set();
  }
}

function saveDismissed(ids: Set<string>) {
  localStorage.setItem(DISMISS_KEY, JSON.stringify([...ids]));
}

export function SuggestedProtections({ suggestions }: SuggestedProtectionsProps) {
  const [dismissed, setDismissed] = useState<Set<string>>(getDismissed);

  const visible = suggestions.filter((s) => !dismissed.has(s.packId));

  if (visible.length === 0) return null;

  const handleDismiss = (packId: string) => {
    const next = new Set(dismissed);
    next.add(packId);
    setDismissed(next);
    saveDismissed(next);
  };

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-medium text-content-primary">Suggested Protections</h3>
      <AnimatePresence>
        {visible.map((s) => (
          <motion.div
            key={s.packId}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, height: 0, marginBottom: 0 }}
            transition={{ duration: 0.2 }}
            className="rounded-xl border border-edge bg-surface-secondary p-4"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/10 shrink-0 mt-0.5">
                <Lightbulb className="h-4 w-4 text-accent" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm text-content-secondary mb-2">{s.reason}</p>
                <Link href={`/onboarding?pack=${s.packId}`}>
                  <Button size="sm">
                    Enable {s.packId.replace('-', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                  </Button>
                </Link>
              </div>
              <button
                onClick={() => handleDismiss(s.packId)}
                className="text-content-tertiary hover:text-content-secondary transition-colors p-1"
                aria-label={`Dismiss ${s.packId} suggestion`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
