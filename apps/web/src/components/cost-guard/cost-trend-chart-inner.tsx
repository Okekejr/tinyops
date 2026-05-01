'use client';

import {
  AreaChart,
  Area,
  XAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import type { TrendPoint } from '@tinyops/shared';

function formatDate(dateStr: string): string {
  const isHourly = dateStr.includes('T');
  const d = isHourly ? new Date(dateStr) : new Date(dateStr + 'T00:00:00');
  if (isHourly) {
    return d.toLocaleTimeString('en-US', { hour: 'numeric', hour12: true });
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ value: number; name: string; color: string }>; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-edge bg-surface-elevated p-3 shadow-lg">
      <p className="text-xs font-medium text-content-primary mb-1.5">
        {label ? formatDate(label) : ''}
      </p>
      <div className="space-y-1 text-xs">
        {payload.map((p) => (
          <div key={p.name} className="flex items-center gap-2">
            <div className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />
            <span className="text-content-secondary capitalize">{p.name}:</span>
            <span className="text-content-primary font-mono">{p.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface CostTrendChartInnerProps {
  data: TrendPoint[];
}

export default function CostTrendChartInner({ data }: CostTrendChartInnerProps) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <AreaChart data={data} margin={{ top: 5, right: 5, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id="costSuccess" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="rgb(var(--emerald-3))" stopOpacity={0.2} />
            <stop offset="95%" stopColor="rgb(var(--emerald-3))" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="costFailure" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="rgb(var(--red-3))" stopOpacity={0.2} />
            <stop offset="95%" stopColor="rgb(var(--red-3))" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--gray-6))" strokeOpacity={0.3} />
        <XAxis
          dataKey="date"
          tickFormatter={formatDate}
          tick={{ fontSize: 11, fill: 'rgb(var(--gray-4))' }}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip content={<ChartTooltip />} />
        <Area
          type="monotone"
          dataKey="success"
          stroke="rgb(var(--emerald-3))"
          fill="url(#costSuccess)"
          strokeWidth={2}
        />
        <Area
          type="monotone"
          dataKey="failure"
          stroke="rgb(var(--red-3))"
          fill="url(#costFailure)"
          strokeWidth={2}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
