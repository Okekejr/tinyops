export function DeploySafetyMockup() {
  return (
    <div className="rounded-lg border border-edge bg-surface-primary/50 p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold text-content-primary">Deploy Activity</p>
        <span className="rounded-full bg-accent/10 border border-accent/20 px-2 py-0.5 text-[8px] font-medium text-accent">
          Watching
        </span>
      </div>

      <div className="rounded-md border border-edge bg-surface-secondary/40 px-2.5 py-2">
        <div className="flex items-center gap-1.5 mb-1">
          <div className="h-1.5 w-1.5 rounded-full bg-accent" />
          <p className="text-[9px] font-medium text-content-primary">main branch pushed</p>
        </div>
        <p className="text-[8px] text-content-tertiary">3 files changed · deploy #247 triggered</p>
      </div>

      <div className="rounded-md border border-[#febc2e]/20 bg-[#febc2e]/5 px-2.5 py-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[9px]">⚠</span>
          <p className="text-[8px] font-medium text-[#febc2e]">Friday 4:47 PM deploy</p>
        </div>
      </div>

      <div className="rounded-md border border-edge bg-surface-secondary/30 px-2.5 py-1.5 flex items-start gap-2">
        <div className="mt-0.5 h-3.5 w-3.5 rounded bg-[#4A154B] flex items-center justify-center shrink-0">
          <span className="text-[7px] text-white font-bold">S</span>
        </div>
        <div>
          <p className="text-[8px] text-content-secondary"><span className="font-medium">#deploys</span> — New deploy to production</p>
          <p className="text-[7px] text-content-tertiary">via TinyOps · just now</p>
        </div>
      </div>
    </div>
  );
}
