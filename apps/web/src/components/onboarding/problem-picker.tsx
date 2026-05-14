'use client';

import { useState, useEffect } from 'react';
import {
  GitPullRequest,
  TrendingUp,
  Rocket,
  Check,
  Search,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import { PACK_REGISTRY, CATEGORIES, type PackCategory } from '@tinyops/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { usePermissions } from '@/hooks/use-permissions';
import { RevealHeading } from '@/components/motion/reveal-heading';
import { GSAPStagger } from '@/components/motion/gsap-animations';
import { PackPreviewMockup } from './pack-preview-mockups';

const categoryIcons: Record<PackCategory, typeof GitPullRequest> = {
  'pr-quality': GitPullRequest,
  'cost': TrendingUp,
  'deploy-safety': Rocket,
  'policy-checks': GitPullRequest,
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
  const { canManagePacks } = usePermissions();
  const canScan = canManagePacks;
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
        <div className="grid grid-cols-2 gap-3">
          <Skeleton className="h-[100px] rounded-2xl" />
          <Skeleton className="h-[100px] rounded-2xl" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Skeleton className="h-[200px] rounded-2xl row-span-2" />
          <Skeleton className="h-[95px] rounded-2xl" />
          <Skeleton className="h-[95px] rounded-2xl" />
        </div>
      </div>
    );
  }

  const prHealth = packs.find(p => p.id === 'pr-health');
  const costGuard = packs.find(p => p.id === 'cost-guard');
  const deploySafety = packs.find(p => p.id === 'deploy-safety');

  return (
    <div className="space-y-6">
      <div>
        <RevealHeading
          text="Set up your first guardrail"
          className="text-xl font-semibold text-content-primary mb-1 tracking-tight"
        />
        <p className="text-sm text-content-tertiary">
          Choose how you want to get started.
        </p>
      </div>

      {/* Top row: Scan + Quick Start */}
      <GSAPStagger className="grid grid-cols-2 gap-3" stagger={0.1}>
        <button
          onClick={canScan ? onSelectScan : undefined}
          disabled={!canScan}
          className={cn(
            'relative flex flex-col items-start rounded-2xl border-2 p-4 text-left transition-all',
            canScan
              ? 'border-accent/30 bg-accent/[0.03] hover:bg-accent/[0.06] glow-accent cursor-pointer'
              : 'border-edge bg-surface-secondary/30 opacity-60 cursor-not-allowed',
          )}
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/10 mb-3">
            <Search className="h-4 w-4 text-accent" />
          </div>
          <p className="text-sm font-medium text-content-primary mb-0.5">Scan my GitHub</p>
          <p className="text-2xs text-content-tertiary leading-relaxed">
            {canScan ? 'Analyze repos and suggest protections' : 'Requires admin access'}
          </p>
          {canScan ? (
            <span className="absolute top-3 right-3 text-[9px] font-medium text-accent bg-accent/10 px-2 py-0.5 rounded-full">
              Recommended
            </span>
          ) : (
            <span className="absolute top-3 right-3 text-[9px] font-medium text-content-tertiary bg-surface-tertiary px-2 py-0.5 rounded-full">
              Admin only
            </span>
          )}
        </button>

        <button
          onClick={onSelectQuickStart}
          className="flex flex-col items-start rounded-2xl border border-edge bg-surface-secondary/20 p-4 text-left transition-all hover:border-accent/20 hover:bg-surface-secondary/30"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/10 mb-3">
            <Zap className="h-4 w-4 text-accent" />
          </div>
          <p className="text-sm font-medium text-content-primary mb-0.5">Quick setup</p>
          <p className="text-2xs text-content-tertiary leading-relaxed">
            3 smart checks in ~30 seconds
          </p>
          <span className="absolute top-3 right-3 text-[9px] font-medium text-content-tertiary bg-surface-tertiary px-2 py-0.5 rounded-full" style={{ position: 'relative', top: 'auto', right: 'auto', marginTop: '6px' }}>
            ~30 seconds
          </span>
        </button>
      </GSAPStagger>

      {/* Section label */}
      <p className="section-number text-2xs uppercase tracking-wider text-content-tertiary/60">
        Or pick a protection pack
      </p>

      {/* Bento grid: 3 pack cards */}
      <GSAPStagger className="grid grid-cols-1 md:grid-cols-2 gap-3" stagger={0.12}>
        {/* PR Health - tall card */}
        {prHealth && (
          <PackCard
            pack={prHealth}
            icon={categoryIcons['pr-quality']}
            dotColor="bg-accent"
            onClick={() => onSelectPack(prHealth.id)}
            className="md:row-span-2"
            tall
            disabled={!canManagePacks}
          />
        )}
        {/* Cost Guard */}
        {costGuard && (
          <PackCard
            pack={costGuard}
            icon={categoryIcons['cost']}
            dotColor="bg-amber-400"
            onClick={() => onSelectPack(costGuard.id)}
            disabled={!canManagePacks}
          />
        )}
        {/* Deploy Safety */}
        {deploySafety && (
          <PackCard
            pack={deploySafety}
            icon={categoryIcons['deploy-safety']}
            dotColor="bg-blue-400"
            onClick={() => onSelectPack(deploySafety.id)}
            disabled={!canManagePacks}
          />
        )}
      </GSAPStagger>

      <button
        onClick={onSelectCustom}
        className="text-xs text-accent hover:text-accent-muted transition-colors"
      >
        Or build a custom rule &rarr;
      </button>
    </div>
  );
}

function PackCard({
  pack,
  icon: Icon,
  dotColor,
  onClick,
  className,
  tall,
  disabled,
}: {
  pack: PackWithStatus;
  icon: typeof GitPullRequest;
  dotColor: string;
  onClick: () => void;
  className?: string;
  tall?: boolean;
  disabled?: boolean;
}) {
  const cat = CATEGORIES.find((c) => c.id === pack.category);

  return (
    <button
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      aria-label={`${pack.name}${disabled ? ' (Admin only)' : ''}`}
      aria-disabled={disabled}
      className={cn(
        'relative flex flex-col items-start rounded-2xl border p-4 text-left transition-all focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:outline-none',
        disabled
          ? 'border-edge bg-surface-secondary/30 opacity-60 cursor-not-allowed'
          : pack.activated
            ? 'border-success/30 bg-success/5'
            : 'border-edge bg-surface-secondary/20 hover:border-accent/20 hover:bg-surface-secondary/30',
        className,
      )}
    >
      <div className="flex items-center gap-2 mb-1">
        <div className={cn('h-1.5 w-1.5 rounded-full', dotColor)} />
        <span className="text-xs font-medium text-content-primary">
          {cat?.label ?? pack.name}
        </span>
        {pack.activated && !disabled && (
          <span className="flex items-center gap-1 text-[9px] text-success font-medium ml-auto">
            <Check className="h-3 w-3" />
            Active
          </span>
        )}
        {disabled && (
          <span className="text-[9px] font-medium text-content-tertiary bg-surface-tertiary px-2 py-0.5 rounded-full ml-auto">
            Admin only
          </span>
        )}
      </div>
      <p className="text-2xs text-content-tertiary mb-3 leading-relaxed">{pack.description}</p>

      {/* Embedded mockup */}
      <div className="w-full mt-auto">
        <PackPreviewMockup packId={pack.id} />
      </div>

      <span className="text-[9px] text-content-tertiary/60 font-medium mt-2">
        {pack.liveRuleCount} {pack.liveRuleCount === 1 ? 'rule' : 'rules'}
      </span>
    </button>
  );
}
