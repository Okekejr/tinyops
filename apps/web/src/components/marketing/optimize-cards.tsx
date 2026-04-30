'use client';

import { GSAPStagger } from '@/components/motion/gsap-animations';

function LineArtChart() {
  return (
    <div className="h-20 relative overflow-hidden">
      <svg viewBox="0 0 200 80" className="w-full h-full" preserveAspectRatio="none">
        <polyline
          points="0,70 30,65 60,55 90,40 120,35 150,20 180,18 200,15"
          fill="none"
          stroke="rgb(var(--emerald-4))"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {[0, 30, 60, 90, 120, 150, 180, 200].map((x, i) => {
          const y = [70, 65, 55, 40, 35, 20, 18, 15][i];
          return <circle key={i} cx={x} cy={y} r="3" fill="rgb(var(--emerald-4))" opacity={i > 4 ? 1 : 0.4} />;
        })}
        <line x1="0" y1="75" x2="200" y2="75" stroke="rgb(var(--gray-5))" strokeWidth="0.5" strokeDasharray="4 4" />
      </svg>
    </div>
  );
}

function LineArtClock() {
  return (
    <div className="h-20 relative flex items-center justify-center">
      <div className="relative h-16 w-16">
        <div className="absolute inset-0 rounded-full border border-edge" />
        <div className="absolute inset-2 rounded-full border border-edge/50" />
        {[0, 1, 2, 3, 4, 5, 6].map((i) => {
          const active = i >= 1 && i <= 5;
          return (
            <div
              key={i}
              className="absolute top-1/2 left-1/2 h-[1px] origin-left"
              style={{
                width: '28px',
                transform: `rotate(${i * (360 / 7) - 90}deg)`,
                background: active ? 'rgb(var(--emerald-4))' : 'rgb(var(--gray-5))',
              }}
            />
          );
        })}
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="h-2 w-2 rounded-full bg-accent" />
        </div>
      </div>
      <div className="absolute bottom-0 inset-x-0 h-4 bg-accent/5 rounded-b-lg" />
    </div>
  );
}

function LineArtLogs() {
  return (
    <div className="h-20 space-y-1.5 overflow-hidden flex flex-col justify-center">
      {[
        { w: 'w-full', color: 'bg-accent/30' },
        { w: 'w-4/5', color: 'bg-accent/20' },
        { w: 'w-full', color: 'bg-accent/30' },
        { w: 'w-3/5', color: 'bg-accent/15' },
        { w: 'w-full', color: 'bg-accent/25' },
      ].map((line, i) => (
        <div key={i} className="flex items-center gap-2">
          <div className={`h-1 w-1 rounded-full ${i % 2 === 0 ? 'bg-accent' : 'bg-content-tertiary/30'}`} />
          <div className={`h-1 rounded-full ${line.w} ${line.color}`} />
        </div>
      ))}
    </div>
  );
}

const cards = [
  {
    title: 'Analytics',
    desc: 'Track execution success rates, average durations, and total time saved by automation.',
    Illustration: LineArtChart,
  },
  {
    title: 'Schedules & Freeze Windows',
    desc: 'Define business hours and freeze periods. Rules pause automatically during sensitive times.',
    Illustration: LineArtClock,
  },
  {
    title: 'Execution Logs',
    desc: 'Debug every rule run. See trigger data, condition evaluation, action results, and errors.',
    Illustration: LineArtLogs,
  },
];

export function OptimizeCards() {
  return (
    <section className="py-24 md:py-32 px-6 bg-surface-secondary/20 border-y border-edge/30">
      <div className="max-w-6xl mx-auto">
        <div className="mb-12 md:mb-16">
          <span className="section-number">§04</span>
          <p className="text-sm text-accent font-medium uppercase tracking-wider mt-1 mb-4">Optimize</p>
          <h2 className="text-3xl md:text-5xl font-bold text-content-primary tracking-tight leading-[1.1]">
            Know what&apos;s working.<br className="hidden md:block" /> Fix what isn&apos;t.
          </h2>
        </div>

        <GSAPStagger className="grid grid-cols-1 md:grid-cols-3 gap-4" stagger={0.12}>
          {cards.map((card) => (
            <div
              key={card.title}
              className="group rounded-2xl border border-edge bg-surface-primary/40 p-6 transition-all hover:border-accent/20 hover:bg-surface-secondary/30"
            >
              <div className="mb-5 rounded-xl bg-surface-secondary/50 border border-edge/50 p-4 overflow-hidden">
                <card.Illustration />
              </div>
              <h3 className="text-sm font-semibold text-content-primary mb-1.5">{card.title}</h3>
              <p className="text-xs text-content-tertiary leading-relaxed">{card.desc}</p>
            </div>
          ))}
        </GSAPStagger>
      </div>
    </section>
  );
}
