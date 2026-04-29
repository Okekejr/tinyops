'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  GitPullRequest,
  TrendingUp,
  Rocket,
  Check,
  Loader2,
  Search,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import { PACK_REGISTRY, CATEGORIES, type PackCategory } from '@tinyops/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { StaggerList, StaggerItem } from '@/components/ui/motion';
import { usePermissions } from '@/hooks/use-permissions';

const categoryIcons: Record<PackCategory, typeof GitPullRequest> = {
  'pr-quality': GitPullRequest,
  'cost': TrendingUp,
  'deploy-safety': Rocket,
};

interface PackWithStatus {
  id: string;
  name: string;
  category: PackCategory;
  description: string;
  liveRuleCount: number;
  activated: boolean;
}

interface ProblemPickerProps {
  onSelectPack: (packId: string) => void;
  onSelectCustom: () => void;
  onSelectScan: () => void;
  onSelectQuickStart: () => void;
}

export function ProblemPicker({ onSelectPack, onSelectCustom, onSelectScan, onSelectQuickStart }: ProblemPickerProps) {
  const { role } = usePermissions();
  const canScan = role === 'owner' || role === 'admin';
  const [packs, setPacks] = useState<PackWithStatus[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiClient
      .listPacks()
      .then((data) => {
        const items = data as PackWithStatus[];
        setPacks(items);
      })
      .catch((e) => {
        console.error(e);
        setPacks(
          Object.values(PACK_REGISTRY).map((p) => ({
            id: p.id,
            name: p.name,
            category: p.category,
            description: p.description,
            liveRuleCount: p.liveRuleCount + p.optionalRuleCount,
            activated: false,
          })),
        );
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div>
          <Skeleton className="h-7 w-64 mb-2" />
          <Skeleton className="h-4 w-80" />
        </div>
        <div className="grid grid-cols-1 gap-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[120px] rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-content-primary mb-1">
          What do you want to protect?
        </h2>
        <p className="text-sm text-content-tertiary">
          Pick a category and we&apos;ll set up protection for you.
        </p>
      </div>

      <div className="space-y-2">
        <button
          onClick={canScan ? onSelectScan : undefined}
          disabled={!canScan}
          className={cn(
            'w-full flex items-start gap-4 rounded-xl border-2 p-5 text-left transition-all',
            canScan
              ? 'border-accent/30 bg-accent/5 hover:bg-accent/10 cursor-pointer'
              : 'border-edge bg-surface-secondary/30 opacity-60 cursor-not-allowed',
          )}
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 shrink-0">
            <Search className="h-5 w-5 text-accent" />
          </div>
          <div>
            <div className="flex items-center gap-2 mb-0.5">
              <p className="text-sm font-medium text-content-primary">Scan my GitHub</p>
              {canScan ? (
                <span className="text-2xs font-medium text-accent bg-accent/10 px-2 py-0.5 rounded-full">Recommended</span>
              ) : (
                <span className="text-2xs font-medium text-content-tertiary bg-surface-tertiary px-2 py-0.5 rounded-full">Admin only</span>
              )}
            </div>
            <p className="text-xs text-content-tertiary">
              {canScan
                ? "We'll check your repos and suggest what to protect"
                : 'Requires admin access — ask your org owner to run this'}
            </p>
          </div>
        </button>

        <button
          onClick={onSelectQuickStart}
          className="w-full flex items-start gap-4 rounded-xl border border-accent/20 bg-accent/[0.03] p-5 text-left transition-all hover:border-accent/30 hover:bg-accent/5"
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 shrink-0">
            <Zap className="h-5 w-5 text-accent" />
          </div>
          <div>
            <div className="flex items-center gap-2 mb-0.5">
              <p className="text-sm font-medium text-content-primary">Quick setup</p>
              <span className="text-2xs font-medium text-content-tertiary bg-surface-tertiary px-2 py-0.5 rounded-full">~30 seconds</span>
            </div>
            <p className="text-xs text-content-tertiary">
              3 smart checks for your pull requests — all in observe mode. Nothing is blocked.
            </p>
          </div>
        </button>
      </div>

      <p className="text-2xs text-content-tertiary mt-4 mb-2">Or choose a setup</p>

      <StaggerList className="grid grid-cols-1 gap-3">
        {packs.map((pack) => {
          const cat = CATEGORIES.find((c) => c.id === pack.category);
          const Icon = categoryIcons[pack.category] ?? GitPullRequest;

          return (
            <StaggerItem key={pack.id}>
              <motion.button
                onClick={() => onSelectPack(pack.id)}
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.99 }}
                transition={{ type: 'spring', stiffness: 300, damping: 25 }}
                className={cn(
                  'w-full flex items-start gap-4 rounded-xl border p-5 text-left transition-colors duration-200',
                  pack.activated
                    ? 'border-success/30 bg-success/5'
                    : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/50',
                )}
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary shrink-0 mt-0.5">
                  <Icon className="h-5 w-5 text-content-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <p className="text-sm font-medium text-content-primary">
                      {cat?.label ?? pack.name}
                    </p>
                    {pack.activated && (
                      <span className="flex items-center gap-1 text-2xs text-success font-medium">
                        <Check className="h-3 w-3" />
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-content-tertiary mb-2">
                    {pack.description}
                  </p>
                  <span className="text-2xs text-content-tertiary font-medium">
                    {pack.liveRuleCount} {pack.liveRuleCount === 1 ? 'rule' : 'rules'}
                  </span>
                </div>
              </motion.button>
            </StaggerItem>
          );
        })}
      </StaggerList>

      <button
        onClick={onSelectCustom}
        className="text-xs text-accent hover:text-accent-muted transition-colors"
      >
        Or build a custom rule &rarr;
      </button>
    </div>
  );
}
