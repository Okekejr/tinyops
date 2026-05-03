'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { capitalize } from '@/lib/utils';

interface UsageNudgeProps {
  resource: string;
  used: number;
  limit: number;
  plan: string;
}

export function UsageNudge({ resource, used, limit, plan }: UsageNudgeProps) {
  if (limit === -1) return null;
  const pct = (used / limit) * 100;
  if (pct < 80 || pct >= 100) return null;

  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      className="flex items-center gap-2 px-3 py-2 rounded-lg bg-accent/5 border border-accent/10 text-xs"
    >
      <div className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
      <span className="text-content-secondary">
        {used} of {limit} {resource} used on {capitalize(plan)}
      </span>
      <Link href="/pricing" className="text-accent hover:underline ml-auto shrink-0">
        See plans
      </Link>
    </motion.div>
  );
}
