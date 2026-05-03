'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { GitPullRequest, TrendingUp, Rocket, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StaggerList, StaggerItem } from '@/components/ui/motion';
import { LogoMark } from '@/components/brand/logo';
import { PACK_REGISTRY, type PackCategory } from '@tinyops/shared';

const categoryIcons: Record<PackCategory, typeof GitPullRequest> = {
  'pr-quality': GitPullRequest,
  'cost': TrendingUp,
  'deploy-safety': Rocket,
  'policy-checks': GitPullRequest,
};

const packs = Object.values(PACK_REGISTRY);
const heroPack = packs[0];
const secondaryPacks = packs.slice(1);

export function EmptyDashboard() {
  return (
    <div className="flex flex-col items-center py-12">
      <motion.div
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 15 }}
        className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mb-6"
      >
        <LogoMark size="lg" />
      </motion.div>

      <motion.h2
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.15 }}
        className="text-xl font-semibold text-content-primary mb-2"
      >
        Nothing&apos;s watching your code yet
      </motion.h2>
      <motion.p
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2 }}
        className="text-sm text-content-tertiary mb-8 text-center max-w-md"
      >
        Pick a protection pack to get started. One-click activation, instant monitoring.
      </motion.p>

      {heroPack && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="w-full max-w-md mb-6"
        >
          <Link href={`/onboarding?pack=${heroPack.id}`} className="block">
            <div className="rounded-xl border border-accent/20 bg-accent/5 p-6 hover:bg-accent/10 transition-colors">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-sm font-semibold text-content-primary">{heroPack.name}</span>
                <span className="rounded-full bg-accent/20 px-2 py-0.5 text-2xs font-medium text-accent">
                  Most Popular
                </span>
              </div>
              <p className="text-sm text-content-tertiary mb-4">{heroPack.description}</p>
              <Button size="sm">
                Protect my repo
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </Link>
        </motion.div>
      )}

      <StaggerList className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-md">
        {secondaryPacks.map((pack) => {
          const Icon = categoryIcons[pack.category] ?? GitPullRequest;
          return (
            <StaggerItem key={pack.id}>
              <Link href={`/onboarding?pack=${pack.id}`} className="block">
                <div className="rounded-xl border border-edge p-4 hover:border-edge-secondary hover:bg-surface-secondary/50 transition-colors">
                  <div className="flex items-center gap-2 mb-1">
                    <Icon className="h-4 w-4 text-content-tertiary" />
                    <span className="text-sm font-medium text-content-primary">{pack.name}</span>
                  </div>
                  <p className="text-xs text-content-tertiary">
                    {pack.liveRuleCount + pack.optionalRuleCount} {pack.liveRuleCount + pack.optionalRuleCount === 1 ? 'rule' : 'rules'}
                  </p>
                </div>
              </Link>
            </StaggerItem>
          );
        })}
      </StaggerList>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.6 }}
        className="mt-6"
      >
        <Link
          href="/onboarding"
          className="text-xs text-accent hover:text-accent-muted transition-colors"
        >
          Or build a custom rule &rarr;
        </Link>
      </motion.div>
    </div>
  );
}
