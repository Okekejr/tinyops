'use client';

import { motion } from 'framer-motion';
import { ShieldCheck, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { HealthScoreGauge } from '@/components/pr-health/health-score-gauge';

interface ActivationSuccessProps {
  packName: string;
  scoreBefore: number;
  scoreAfter: number;
  ruleCount: number;
  dashboardHref: string;
}

export function ActivationSuccess({
  packName,
  scoreBefore,
  scoreAfter,
  ruleCount,
  dashboardHref,
}: ActivationSuccessProps) {
  return (
    <div className="space-y-8 text-center py-8">
      <motion.div
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 15 }}
        className="flex h-16 w-16 items-center justify-center rounded-2xl bg-success/10 mx-auto"
      >
        <ShieldCheck className="h-8 w-8 text-success" />
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2 }}
      >
        <h2 className="text-xl font-semibold text-content-primary mb-1">
          {packName} activated
        </h2>
        <p className="text-sm text-content-tertiary">
          {ruleCount} {ruleCount === 1 ? 'rule is' : 'rules are'} now watching. You&apos;ll be notified when something needs attention.
        </p>
      </motion.div>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.4 }}
        className="flex items-center justify-center gap-6"
      >
        <div className="text-center">
          <p className="text-2xs text-content-tertiary mb-1">Before</p>
          <HealthScoreGauge score={scoreBefore} size="sm" />
        </div>
        <ArrowRight className="h-4 w-4 text-content-tertiary" />
        <div className="text-center">
          <p className="text-2xs text-content-tertiary mb-1">After</p>
          <HealthScoreGauge score={scoreAfter} size="sm" />
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.6 }}
        className="space-y-3"
      >
        <Link href={dashboardHref} className="block">
          <Button size="lg" className="w-full">
            Go to {packName} Dashboard
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
        <Link
          href="/dashboard"
          className="text-xs text-accent hover:text-accent-muted transition-colors block"
        >
          Back to Home
        </Link>
      </motion.div>
    </div>
  );
}
