export function CostGuardMockup() {
  const spent = 42;
  const budget = 50;
  const pct = Math.round((spent / budget) * 100);

  return (
    <div className="rounded-lg border border-edge bg-surface-primary/50 p-3 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[11px] font-semibold text-content-primary">Vercel Billing</p>
          <p className="text-[9px] text-content-tertiary">Month-to-date spend</p>
        </div>
        <span className="rounded-full bg-accent/10 border border-accent/20 px-2 py-0.5 text-[8px] font-medium text-accent">
          Active
        </span>
      </div>

      <div>
        <div className="flex items-baseline justify-between mb-1.5">
          <span className="text-lg font-bold text-content-primary tabular-nums">${spent}</span>
          <span className="text-[9px] text-content-tertiary">/ ${budget} budget</span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-surface-secondary overflow-hidden">
          <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-[8px] text-content-tertiary mt-1">{pct}% of monthly budget used</p>
      </div>

      <div className="flex items-center gap-1.5 text-[9px]">
        <div className="h-1.5 w-1.5 rounded-full bg-accent" />
        <span className="text-content-secondary">Threshold alert at $50 → Slack #alerts</span>
      </div>
    </div>
  );
}
