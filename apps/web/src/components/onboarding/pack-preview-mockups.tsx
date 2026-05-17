'use client';

import { cn } from '@/lib/utils';

interface MockupProps {
  className?: string;
  lit?: boolean;
  repoName?: string;
  threshold?: number;
  channel?: string;
}

export function PRHealthMockup({ className, lit = true, repoName = 'acme/api' }: MockupProps) {
  return (
    <div className={cn(
      'rounded-lg border border-edge bg-surface-secondary/30 p-3 transition-all duration-500',
      lit ? 'opacity-100 grayscale-0' : 'opacity-40 grayscale',
      className,
    )}>
      <div className="flex items-center gap-2 mb-2">
        <div className="h-1.5 w-1.5 rounded-full bg-accent" />
        <span className="text-2xs font-mono text-content-tertiary">{repoName}</span>
      </div>
      <div className="flex items-center gap-3">
        {/* Mini health gauge */}
        <svg viewBox="0 0 36 36" className="h-9 w-9 shrink-0">
          <circle cx="18" cy="18" r="15" fill="none" stroke="rgb(var(--gray-3))" strokeWidth="3" />
          <circle
            cx="18" cy="18" r="15" fill="none"
            stroke="rgb(var(--emerald-4))"
            strokeWidth="3"
            strokeDasharray={`${0.78 * 94.25} ${94.25}`}
            strokeLinecap="round"
            transform="rotate(-90 18 18)"
          />
          <text x="18" y="20" textAnchor="middle" className="fill-content-primary text-[8px] font-bold">78</text>
        </svg>
        <div className="flex-1 min-w-0">
          <p className="text-2xs text-content-secondary">3 files changed</p>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-warning/10 text-warning font-medium">2 issues</span>
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-success/10 text-success font-medium">1 pass</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CostGuardMockup({ className, lit = true, threshold = 50 }: MockupProps) {
  const spent = Math.max(1, Math.floor(threshold * 0.72));
  const pct = Math.min((spent / threshold) * 100, 100);

  return (
    <div className={cn(
      'rounded-lg border border-edge bg-surface-secondary/30 p-3 transition-all duration-500',
      lit ? 'opacity-100 grayscale-0' : 'opacity-40 grayscale',
      className,
    )}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-2xs font-mono text-content-tertiary">Vercel spend</span>
        <span className="text-2xs font-mono text-content-secondary">${spent} / ${threshold}</span>
      </div>
      <div className="h-2 rounded-full bg-surface-tertiary overflow-hidden relative">
        <div
          className="h-full rounded-full bg-gradient-to-r from-accent to-warning transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
        <div
          className="absolute top-0 bottom-0 w-px bg-warning/60"
          style={{ left: '80%' }}
        />
      </div>
      <div className="flex items-center gap-1.5 mt-2">
        <div className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse" />
        <span className="text-[9px] text-warning font-medium">Alert: {Math.round(pct)}% of limit</span>
      </div>
    </div>
  );
}

export function DeploySafetyMockup({ className, lit = true, channel = '#deploys' }: MockupProps) {
  return (
    <div className={cn(
      'rounded-lg border border-edge bg-surface-secondary/30 p-3 transition-all duration-500',
      lit ? 'opacity-100 grayscale-0' : 'opacity-40 grayscale',
      className,
    )}>
      <div className="flex items-center gap-2 mb-2">
        <div className="h-1.5 w-1.5 rounded-full bg-danger" />
        <span className="text-2xs font-mono text-content-tertiary">Deploy #428</span>
        <span className="text-[9px] px-1.5 py-0.5 rounded bg-danger/10 text-danger font-medium ml-auto">Friday 11pm</span>
      </div>
      <div className="rounded-md border border-edge/50 bg-surface-primary/40 p-2 flex items-start gap-2">
        <div className="h-4 w-4 rounded bg-[#4A154B]/20 flex items-center justify-center shrink-0 mt-0.5">
          <span className="text-[8px] text-[#E8D5F5]">#</span>
        </div>
        <div className="min-w-0">
          <p className="text-[9px] text-content-tertiary font-mono">{channel}</p>
          <p className="text-[9px] text-content-secondary">Late deploy to production detected</p>
        </div>
      </div>
    </div>
  );
}

export function PackPreviewMockup({ packId, ...props }: { packId: string } & MockupProps) {
  switch (packId) {
    case 'pr-health': return <PRHealthMockup {...props} />;
    case 'cost-guard': return <CostGuardMockup {...props} />;
    case 'deploy-safety': return <DeploySafetyMockup {...props} />;
    default: return null;
  }
}
