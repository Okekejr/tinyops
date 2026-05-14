'use client';

import { GSAPReveal, GSAPStagger } from '@/components/motion/gsap-animations';

function AnalyticsVisual() {
  return (
    <div className="relative h-[160px] overflow-hidden rounded-xl bg-[rgb(var(--gray-2))/0.5] border border-edge/20 p-4">
      {/* Overlay stat */}
      <div className="absolute top-4 right-4 z-10">
        <div className="text-2xl font-bold text-content-primary font-mono">98%</div>
        <div className="text-[10px] text-accent font-medium">success rate</div>
      </div>
      {/* Chart bars pinned to bottom */}
      <div className="absolute bottom-4 left-4 right-4 flex items-end gap-1.5 h-[70px]">
        {[35, 52, 45, 68, 72, 85, 78, 92, 88, 95, 90, 98].map((h, i) => (
          <div
            key={i}
            className="flex-1 rounded-sm"
            style={{
              height: `${h}%`,
              background: i >= 8
                ? 'rgb(var(--emerald-4))'
                : i >= 5
                ? 'rgb(var(--emerald-3) / 0.6)'
                : 'rgb(var(--gray-5) / 0.4)',
            }}
          />
        ))}
      </div>
    </div>
  );
}

function ScheduleVisual() {
  const hours = ['9am', '10', '11', '12', '1pm', '2', '3', '4', '5', '6'];
  return (
    <div className="relative h-[100px] flex flex-col justify-center overflow-hidden rounded-xl bg-[rgb(var(--gray-2))/0.5] border border-edge/20 p-4">
      <div className="flex items-center gap-0.5 mb-3">
        {hours.map((h, i) => (
          <div key={h} className="flex-1 text-center">
            <div
              className="h-6 rounded-sm mb-1"
              style={{
                background: i >= 1 && i <= 7
                  ? 'rgb(var(--emerald-4) / 0.3)'
                  : 'rgb(var(--gray-5) / 0.2)',
                border: i >= 1 && i <= 7
                  ? '1px solid rgb(var(--emerald-4) / 0.4)'
                  : '1px solid transparent',
              }}
            />
            <span className="text-[8px] text-content-tertiary">{h}</span>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3 mt-2">
        <div className="flex items-center gap-1.5">
          <div className="h-2 w-2 rounded-sm bg-accent/30 border border-accent/40" />
          <span className="text-[10px] text-content-tertiary">Business hours</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="h-2 w-2 rounded-sm bg-[rgb(var(--gray-5))/0.2]" />
          <span className="text-[10px] text-content-tertiary">Frozen</span>
        </div>
      </div>
    </div>
  );
}

function LogsVisual() {
  const logs = [
    { time: '09:01:23', rule: 'cost-guard', status: 'success', ms: '142ms' },
    { time: '09:01:24', rule: 'pr-health', status: 'success', ms: '89ms' },
    { time: '09:01:25', rule: 'deploy-safety', status: 'skipped', ms: '12ms' },
    { time: '09:15:00', rule: 'stale-pr-check', status: 'success', ms: '234ms' },
    { time: '09:15:01', rule: 'cost-guard', status: 'success', ms: '156ms' },
  ];
  return (
    <div className="relative h-[140px] flex flex-col justify-center overflow-hidden rounded-xl bg-[rgb(var(--gray-2))/0.5] border border-edge/20 p-3">
      <div className="space-y-0.5 font-mono text-[10px]">
        {logs.map((log, i) => (
          <div key={i} className="flex items-center gap-2 px-2 py-1 rounded hover:bg-surface-secondary/30 transition-colors">
            <span className="text-content-tertiary/50 w-[60px] shrink-0">{log.time}</span>
            <span className="text-content-secondary truncate flex-1">{log.rule}</span>
            <span className={log.status === 'success' ? 'text-accent' : 'text-content-tertiary/50'}>
              {log.status === 'success' ? '●' : '○'}
            </span>
            <span className="text-content-tertiary/40 w-[36px] text-right">{log.ms}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function OptimizeCards() {
  return (
    <section className="py-28 md:py-36 px-6 bg-surface-secondary/10 border-y border-edge/20">
      <div className="max-w-6xl mx-auto">
        <GSAPReveal className="mb-14 md:mb-20">
          <p className="text-sm text-accent font-medium mb-4">Observe</p>
          <h2 className="text-3xl md:text-5xl lg:text-6xl font-bold text-content-primary tracking-tighter leading-[0.95]">
            Every action. Logged and measured.
          </h2>
          <p className="text-base text-content-secondary mt-4 max-w-lg leading-relaxed">
            Ready to prove your standards hold in every sprint retro, audit, or incident review.
          </p>
        </GSAPReveal>

        <GSAPStagger className="grid grid-cols-1 md:grid-cols-2 gap-4" stagger={0.1}>
          {/* Large analytics card */}
          <div className="md:row-span-2 group rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 md:p-8 overflow-hidden transition-all hover:border-edge/50">
            <div className="mb-4">
              <h3 className="text-lg font-semibold text-content-primary mb-1">Analytics</h3>
              <p className="text-sm text-content-tertiary leading-relaxed">
                Track execution success rates, average durations, and total time saved by automation.
              </p>
            </div>
            <AnalyticsVisual />
          </div>

          {/* Schedule card */}
          <div className="group rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 overflow-hidden transition-all hover:border-edge/50">
            <div className="mb-4">
              <h3 className="text-base font-semibold text-content-primary mb-1">Schedules & Freeze Windows</h3>
              <p className="text-xs text-content-tertiary leading-relaxed">
                Rules pause automatically during deploys, incidents, or off-hours.
              </p>
            </div>
            <ScheduleVisual />
          </div>

          {/* Logs card */}
          <div className="group rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 overflow-hidden transition-all hover:border-edge/50">
            <div className="mb-4">
              <h3 className="text-base font-semibold text-content-primary mb-1">Execution Logs</h3>
              <p className="text-xs text-content-tertiary leading-relaxed">
                Debug every rule run. See trigger data, condition evaluation, and results.
              </p>
            </div>
            <LogsVisual />
          </div>
        </GSAPStagger>
      </div>
    </section>
  );
}
