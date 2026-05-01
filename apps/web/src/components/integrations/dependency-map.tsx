'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { Zap, CalendarClock, Bell, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SectionErrorBoundary } from '@/components/ui/section-error-boundary';
import type { ProviderInfo } from '@/lib/integration-providers';

export interface DependencyNode {
  id: string;
  type: 'rule' | 'schedule' | 'notification';
  name: string;
  href: string;
  status: 'active' | 'disabled' | 'failing';
}

const MOCK_DEPENDENCIES: Record<string, DependencyNode[]> = {
  github: [
    { id: 'r1', type: 'rule', name: 'PR Size Check', href: '/rules', status: 'active' },
    { id: 'r2', type: 'rule', name: 'Branch Protection', href: '/rules', status: 'active' },
    { id: 'r3', type: 'rule', name: 'Deploy Guard', href: '/rules', status: 'failing' },
    { id: 's1', type: 'schedule', name: 'Weekend Freeze', href: '/schedules', status: 'active' },
    { id: 'n1', type: 'notification', name: 'PR Merged Alert', href: '/settings?tab=notifications', status: 'active' },
  ],
  vercel: [
    { id: 'r4', type: 'rule', name: 'Deploy Cost Check', href: '/rules', status: 'active' },
    { id: 'r5', type: 'rule', name: 'Preview Limit', href: '/rules', status: 'disabled' },
  ],
  slack: [
    { id: 'n2', type: 'notification', name: 'Rule Failure Alert', href: '/settings?tab=notifications', status: 'active' },
  ],
};

const TYPE_ICONS = {
  rule: Zap,
  schedule: CalendarClock,
  notification: Bell,
};

const STATUS_COLORS = {
  active: 'rgb(var(--success-raw, 52 211 153))',
  disabled: 'rgb(var(--gray-7, 100 100 100))',
  failing: 'rgb(var(--danger-raw, 239 68 68))',
};

const STATUS_DOT_CLASS = {
  active: 'bg-success',
  disabled: 'bg-content-tertiary',
  failing: 'bg-danger',
};

interface DependencyMapProps {
  provider: ProviderInfo;
}

function DependencyMapInner({ provider }: DependencyMapProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const deps = MOCK_DEPENDENCIES[provider.id] ?? [];

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) { setVisible(true); observer.disconnect(); } },
      { threshold: 0.3 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || prefersReducedMotion || !svgRef.current) return;
    const lines = svgRef.current.querySelectorAll('.dep-line');
    lines.forEach((line, i) => {
      const el = line as SVGLineElement;
      const length = Math.sqrt(
        Math.pow(parseFloat(el.getAttribute('x2') ?? '0') - parseFloat(el.getAttribute('x1') ?? '0'), 2) +
        Math.pow(parseFloat(el.getAttribute('y2') ?? '0') - parseFloat(el.getAttribute('y1') ?? '0'), 2),
      );
      el.style.strokeDasharray = `${length}`;
      el.style.strokeDashoffset = `${length}`;
      el.style.transition = `stroke-dashoffset 0.8s ${i * 0.1}s ease-out`;
      requestAnimationFrame(() => { el.style.strokeDashoffset = '0'; });
    });
  }, [visible, prefersReducedMotion]);

  if (deps.length === 0) {
    return (
      <div className="text-center py-8">
        <p className="text-xs text-content-tertiary mb-2">No rules or schedules depend on this integration yet.</p>
        <a href="/rules" className="text-2xs text-accent hover:underline">Create your first rule →</a>
      </div>
    );
  }

  const cx = 160;
  const cy = 100;
  const radius = 80;
  const nodePositions = deps.map((_, i) => {
    const angle = (i / deps.length) * Math.PI * 2 - Math.PI / 2;
    return { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius };
  });

  return (
    <div ref={containerRef}>
      {visible && (
        <>
          <svg
            ref={svgRef}
            viewBox="0 0 320 200"
            className="w-full max-w-[320px] mx-auto h-auto mb-4"
            role="img"
            aria-label={`${provider.name} dependency map: connected to ${deps.length} items`}
          >
            {nodePositions.map((pos, i) => (
              <line
                key={`line-${deps[i].id}`}
                className="dep-line"
                x1={cx} y1={cy}
                x2={pos.x} y2={pos.y}
                stroke={STATUS_COLORS[deps[i].status]}
                strokeWidth="1.5"
                strokeLinecap="round"
                opacity="0.5"
              />
            ))}
            <circle cx={cx} cy={cy} r="16" fill="rgb(var(--surface-tertiary-raw, 40 40 40))" stroke="rgb(var(--accent-raw, 52 211 153))" strokeWidth="2" />
            <text x={cx} y={cy + 1} textAnchor="middle" dominantBaseline="middle" className="fill-content-primary text-[8px] font-semibold">
              {provider.name.slice(0, 2).toUpperCase()}
            </text>
            {nodePositions.map((pos, i) => (
              <g key={deps[i].id}>
                <circle cx={pos.x} cy={pos.y} r="6" fill={STATUS_COLORS[deps[i].status]} opacity="0.2" />
                <circle cx={pos.x} cy={pos.y} r="3" fill={STATUS_COLORS[deps[i].status]} />
              </g>
            ))}
          </svg>

          <div className="space-y-1.5">
            {deps.map((dep) => {
              const Icon = TYPE_ICONS[dep.type];
              return (
                <a
                  key={dep.id}
                  href={dep.href}
                  className="flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-surface-secondary/50 transition-colors group"
                >
                  <div className={cn('h-1.5 w-1.5 rounded-full', STATUS_DOT_CLASS[dep.status])} />
                  <Icon className="h-3.5 w-3.5 text-content-tertiary" />
                  <span className="text-xs text-content-secondary group-hover:text-content-primary transition-colors flex-1">{dep.name}</span>
                  <span className="text-2xs text-content-tertiary capitalize">{dep.type}</span>
                </a>
              );
            })}
          </div>

          <p className="text-2xs text-content-tertiary mt-3">
            Disconnecting {provider.name} affects {deps.filter((d) => d.type === 'rule').length} rules
            {deps.filter((d) => d.type === 'schedule').length > 0 && ` and ${deps.filter((d) => d.type === 'schedule').length} schedules`}
          </p>
        </>
      )}
    </div>
  );
}

export function DependencyMap({ provider }: DependencyMapProps) {
  return (
    <SectionErrorBoundary fallbackMessage={`Unable to load dependency map for ${provider.name}`}>
      <DependencyMapInner provider={provider} />
    </SectionErrorBoundary>
  );
}
