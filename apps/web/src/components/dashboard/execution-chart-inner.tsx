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

function CustomTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ value: number; name: string }>; label?: string }) {
  if (!active || !payload?.length) return null;
  const total = payload.find((p) => p.name === 'total');
  const success = payload.find((p) => p.name === 'success');
  const failure = payload.find((p) => p.name === 'failure');

  return (
    <div className="rounded-lg border border-edge bg-surface-elevated p-3 shadow-lg">
      <p className="text-xs font-medium text-content-primary mb-1.5">
        {label ? formatDate(label) : ''}
      </p>
      <div className="space-y-1 text-xs">
        <div className="flex items-center justify-between gap-4">
          <span className="text-content-tertiary">Total</span>
          <span className="font-mono text-content-primary">{total?.value ?? 0}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-success">Success</span>
          <span className="font-mono text-content-primary">{success?.value ?? 0}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-danger">Failure</span>
          <span className="font-mono text-content-primary">{failure?.value ?? 0}</span>
        </div>
      </div>
    </div>
  );
}

export default function ExecutionChartInner({ data }: { data: TrendPoint[] }) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <AreaChart data={data} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
        <defs>
          <linearGradient id="accentGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgb(52, 211, 153)" stopOpacity={0.15} />
            <stop offset="100%" stopColor="rgb(52, 211, 153)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid
          strokeDasharray="3 3"
          stroke="rgb(39, 39, 42)"
          vertical={false}
        />
        <XAxis
          dataKey="date"
          tickFormatter={formatDate}
          axisLine={false}
          tickLine={false}
          tick={{ fill: 'rgb(113, 113, 122)', fontSize: 11 }}
          dy={8}
        />
        <Tooltip content={<CustomTooltip />} />
        <Area
          type="monotone"
          dataKey="total"
          stroke="rgb(52, 211, 153)"
          strokeWidth={2}
          fill="url(#accentGradient)"
        />
        <Area
          type="monotone"
          dataKey="success"
          stroke="rgb(34, 197, 94)"
          strokeWidth={1.5}
          fill="none"
          strokeDasharray="4 4"
        />
        <Area
          type="monotone"
          dataKey="failure"
          stroke="rgb(239, 68, 68)"
          strokeWidth={1.5}
          fill="none"
          strokeDasharray="4 4"
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
