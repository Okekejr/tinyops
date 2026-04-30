'use client';

import { cn } from '@/lib/utils';

export function HeroMockup({ className }: { className?: string }) {
  return (
    <div className={cn("relative", className)}>
      <div className="absolute -inset-4 md:-inset-6 rounded-2xl glow-animated" style={{ '--glow-opacity': 0 } as React.CSSProperties} />

      <div className="relative rounded-xl border border-accent/30 bg-surface-secondary overflow-hidden shadow-2xl">
        <div className="flex items-center gap-1.5 px-4 py-2.5 bg-surface-primary/80 border-b border-edge">
          <div className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
          <div className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
          <div className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
          <div className="ml-3 flex-1 h-6 rounded-md bg-surface-secondary/60 max-w-xs flex items-center px-2.5">
            <span className="text-[10px] text-content-tertiary font-mono">app.tinyops.dev/dashboard</span>
          </div>
        </div>

        <div className="p-3 sm:p-4">
          <div className="flex gap-3">
            <div className="w-28 shrink-0 space-y-1 hidden sm:block">
              {[
                { label: 'Dashboard', active: true },
                { label: 'PR Health', active: false },
                { label: 'Cost Guard', active: false },
                { label: 'Rules', active: false },
                { label: 'Policies', active: false },
                { label: 'Analytics', active: false },
                { label: 'Approvals', active: false },
              ].map((item) => (
                <div
                  key={item.label}
                  className={cn(
                    "h-6 rounded-md px-2 flex items-center text-[10px] transition-colors",
                    item.active ? "bg-accent/10 text-accent font-medium" : "text-content-tertiary"
                  )}
                >
                  {item.label}
                </div>
              ))}
            </div>

            <div className="flex-1 space-y-3 min-w-0">
              <div className="flex items-center gap-3">
                <div className="relative h-14 w-14 shrink-0">
                  <svg viewBox="0 0 56 56" className="h-14 w-14">
                    <circle cx="28" cy="28" r="24" fill="none" stroke="rgb(var(--gray-5))" strokeWidth="3" />
                    <circle
                      cx="28" cy="28" r="24"
                      fill="none"
                      stroke="rgb(var(--emerald-4))"
                      strokeWidth="3"
                      strokeDasharray={`${0.92 * 2 * Math.PI * 24} ${2 * Math.PI * 24}`}
                      strokeLinecap="round"
                      transform="rotate(-90 28 28)"
                    />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="text-sm font-bold text-accent tabular-nums">92</span>
                  </div>
                </div>
                <div>
                  <p className="text-xs font-semibold text-content-primary">Protection Score</p>
                  <p className="text-[10px] text-content-tertiary">3 zones active · 12 rules running</p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: 'PR Health', value: 'Healthy', color: 'text-[#28c840]' },
                  { label: 'Cost Guard', value: '$42 MTD', color: 'text-accent' },
                  { label: 'Deploys', value: '3 today', color: 'text-content-primary' },
                ].map((card) => (
                  <div key={card.label} className="rounded-lg bg-surface-primary/50 border border-edge p-2">
                    <p className="text-[9px] text-content-tertiary leading-none mb-1">{card.label}</p>
                    <p className={cn("text-[11px] font-semibold leading-none", card.color)}>{card.value}</p>
                  </div>
                ))}
              </div>

              <div className="space-y-1">
                {[
                  { status: 'success', text: 'pr-without-tests fired on PR #42', time: '2m ago' },
                  { status: 'success', text: 'vercel-cost-guard — $42 under budget', time: '1h ago' },
                  { status: 'warning', text: 'stale-pr-reminder → #eng on Slack', time: '3h ago' },
                ].map((item, i) => (
                  <div key={i} className="flex items-center gap-2 text-[10px]">
                    <div className={cn(
                      "h-1.5 w-1.5 rounded-full shrink-0",
                      item.status === 'success' ? 'bg-[#28c840]' : 'bg-[#febc2e]'
                    )} />
                    <span className="text-content-secondary flex-1 truncate">{item.text}</span>
                    <span className="text-content-tertiary shrink-0">{item.time}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="absolute -right-3 top-8 sm:-right-6 animate-float-slow">
        <div className="rounded-lg border border-accent/20 bg-surface-primary/95 backdrop-blur-sm px-3 py-2 shadow-lg shadow-accent/5">
          <div className="flex items-center gap-1.5 mb-0.5">
            <div className="h-1.5 w-1.5 rounded-full bg-accent" />
            <p className="text-[10px] text-accent font-medium">Rule fired</p>
          </div>
          <p className="text-[9px] text-content-tertiary">Slack → #alerts · 2s ago</p>
        </div>
      </div>

      <div className="absolute -left-3 bottom-12 sm:-left-6 animate-float-delayed">
        <div className="rounded-lg border border-edge bg-surface-primary/95 backdrop-blur-sm px-3 py-2 shadow-lg">
          <div className="flex items-center gap-1.5 mb-0.5">
            <div className="h-1.5 w-1.5 rounded-full bg-[#28c840]" />
            <p className="text-[10px] text-[#28c840] font-medium">All checks passing</p>
          </div>
          <p className="text-[9px] text-content-tertiary">5/5 protection zones</p>
        </div>
      </div>
    </div>
  );
}
