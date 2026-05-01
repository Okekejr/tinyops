'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import type { ProviderInfo } from '@/lib/integration-providers';

interface AvailableCardProps {
  provider: ProviderInfo;
  canManage: boolean;
  onConnect: () => void;
}

export function AvailableCard({ provider, canManage, onConnect }: AvailableCardProps) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <motion.div
      whileHover={prefersReducedMotion ? undefined : { borderColor: 'rgba(var(--accent-raw), 0.3)' }}
      className="rounded-xl border border-edge bg-surface-secondary/30 p-5 transition-colors duration-200 hover:bg-surface-secondary/50 h-full flex flex-col"
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary mb-3">
        <provider.icon className="h-5 w-5 text-content-primary" />
      </div>

      <h3 className="text-sm font-semibold text-content-primary mb-1">{provider.name}</h3>
      <p className="text-xs text-content-tertiary leading-relaxed mb-4 flex-1">{provider.description}</p>

      {canManage ? (
        <Button variant="secondary" size="sm" onClick={onConnect}>
          Connect
        </Button>
      ) : (
        <p className="text-2xs text-content-tertiary">Contact an admin to connect</p>
      )}
    </motion.div>
  );
}
