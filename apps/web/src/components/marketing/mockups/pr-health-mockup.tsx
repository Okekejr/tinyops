export function PrHealthMockup() {
  return (
    <div className="rounded-lg border border-edge bg-surface-primary/50 p-3 space-y-3">
      <div className="flex items-center gap-3">
        <div className="relative h-12 w-12 shrink-0">
          <svg viewBox="0 0 48 48" className="h-12 w-12">
            <circle cx="24" cy="24" r="20" fill="none" stroke="rgb(var(--gray-5))" strokeWidth="3" />
            <circle cx="24" cy="24" r="20" fill="none" stroke="rgb(var(--emerald-4))" strokeWidth="3"
              strokeDasharray={`${0.92 * 2 * Math.PI * 20} ${2 * Math.PI * 20}`}
              strokeLinecap="round" transform="rotate(-90 24 24)" />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-xs font-bold text-accent tabular-nums">92%</span>
          </div>
        </div>
        <div>
          <p className="text-[11px] font-semibold text-content-primary">PR Health Score</p>
          <p className="text-[9px] text-content-tertiary">5/5 checks passing</p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {[
          { label: 'Open PRs', value: '4' },
          { label: 'Issues', value: '1', warn: true },
          { label: 'Avg Age', value: '2d' },
        ].map((s) => (
          <div key={s.label} className="rounded-md bg-surface-secondary/60 px-2 py-1.5 text-center">
            <p className="text-[8px] text-content-tertiary leading-none mb-0.5">{s.label}</p>
            <p className={`text-[11px] font-semibold leading-none ${s.warn ? 'text-[#febc2e]' : 'text-content-primary'}`}>{s.value}</p>
          </div>
        ))}
      </div>

      <div className="rounded-md border border-[#febc2e]/20 bg-[#febc2e]/5 px-2.5 py-2">
        <div className="flex items-center gap-1.5 mb-0.5">
          <div className="h-1.5 w-1.5 rounded-full bg-[#febc2e]" />
          <p className="text-[9px] font-medium text-[#febc2e]">Stale PR detected</p>
        </div>
        <p className="text-[8px] text-content-tertiary">#38 open for 7 days — no review activity</p>
      </div>
    </div>
  );
}
