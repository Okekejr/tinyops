import { Zap, Shield, Users } from 'lucide-react';

export function AuditMockup() {
  const events = [
    { icon: Zap, color: 'text-accent bg-accent/10', action: 'Rule enabled', detail: 'vercel-cost-guard → live', actor: 'emmanuel', time: '2m ago' },
    { icon: Shield, color: 'text-blue-400 bg-blue-400/10', action: 'Policy created', detail: 'min-test-coverage (block)', actor: 'emmanuel', time: '1h ago' },
    { icon: Users, color: 'text-purple-400 bg-purple-400/10', action: 'Member invited', detail: 'sarah@team.dev (admin)', actor: 'emmanuel', time: '3h ago' },
  ];

  return (
    <div className="rounded-lg border border-edge bg-surface-primary/50 p-3">
      <div className="flex items-center justify-between mb-3">
        <p className="text-[11px] font-semibold text-content-primary">Audit Trail</p>
        <span className="text-[8px] text-content-tertiary">Last 24h</span>
      </div>

      <div className="space-y-0">
        {events.map((event, i) => (
          <div key={i} className="relative flex gap-2.5 pb-3 last:pb-0">
            {i < events.length - 1 && (
              <div className="absolute left-[9px] top-5 bottom-0 w-px bg-edge" />
            )}
            <div className={`relative z-10 h-[18px] w-[18px] rounded-md ${event.color} flex items-center justify-center shrink-0`}>
              <event.icon className="h-2.5 w-2.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between">
                <p className="text-[9px] font-medium text-content-primary">{event.action}</p>
                <span className="text-[7px] text-content-tertiary">{event.time}</span>
              </div>
              <p className="text-[8px] text-content-tertiary">{event.detail}</p>
              <p className="text-[7px] text-content-tertiary/60">by @{event.actor}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
