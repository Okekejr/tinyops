export function ApprovalsMockup() {
  return (
    <div className="rounded-lg border border-edge bg-surface-primary/50 p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold text-content-primary">Pending Approvals</p>
        <span className="rounded-full bg-accent/10 border border-accent/20 px-2 py-0.5 text-[8px] font-bold text-accent tabular-nums">
          2
        </span>
      </div>

      <div className="rounded-md border border-accent/20 bg-accent/5 p-2.5 space-y-2">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-[10px] font-medium text-content-primary">Enable production rule</p>
            <p className="text-[8px] text-content-tertiary">vercel-cost-guard → live mode</p>
          </div>
          <span className="text-[8px] text-content-tertiary">2m ago</span>
        </div>
        <div className="flex items-center gap-2">
          <p className="text-[8px] text-content-tertiary flex-1">Requested by @emmanuel</p>
          <div className="flex gap-1.5">
            <button className="h-5 rounded bg-accent/10 border border-accent/20 px-2 text-[8px] font-medium text-accent flex items-center gap-1">
              <span className="text-[7px] opacity-50 font-mono">Y</span> Approve
            </button>
            <button className="h-5 rounded bg-surface-secondary border border-edge px-2 text-[8px] text-content-tertiary flex items-center gap-1">
              <span className="text-[7px] opacity-50 font-mono">N</span> Deny
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-md border border-edge bg-surface-secondary/30 p-2.5">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-[10px] font-medium text-content-primary">Delete rule with history</p>
            <p className="text-[8px] text-content-tertiary">stale-pr-reminder · 47 executions</p>
          </div>
          <span className="text-[8px] text-content-tertiary">15m ago</span>
        </div>
      </div>

      <div className="pt-1 border-t border-edge/50">
        <div className="flex items-center gap-3 text-[8px] text-content-tertiary">
          <span className="font-mono bg-surface-secondary rounded px-1 py-0.5 text-[7px]">Y</span> approve
          <span className="font-mono bg-surface-secondary rounded px-1 py-0.5 text-[7px]">N</span> deny
          <span className="font-mono bg-surface-secondary rounded px-1 py-0.5 text-[7px]">↑↓</span> navigate
        </div>
      </div>
    </div>
  );
}
