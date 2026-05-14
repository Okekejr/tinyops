'use client';

import { useState, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';

export interface HeatmapCell {
  day: number;
  hour: number;
  count: number;
  riskLevel: 'low' | 'medium' | 'high' | 'none';
}

interface RiskHeatmapProps {
  data: HeatmapCell[];
  loading?: boolean;
  summary?: string;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const RISK_COLORS = {
  none: 'bg-surface-secondary',
  low: 'bg-success/30',
  medium: 'bg-warning/40',
  high: 'bg-danger/50',
} as const;

function computeSummary(data: HeatmapCell[]): string {
  if (data.length === 0) return 'No deploy data available.';
  const highRisk = data.filter((c) => c.riskLevel === 'high').sort((a, b) => b.count - a.count);
  const busiest = [...data].sort((a, b) => b.count - a.count).slice(0, 3);
  const parts: string[] = [];
  if (busiest.length > 0 && busiest[0].count > 0) {
    parts.push(`Most deploys: ${DAYS[busiest[0].day]} ${busiest[0].hour}:00 (${busiest[0].count})`);
  }
  if (highRisk.length > 0) {
    parts.push(`Highest risk: ${DAYS[highRisk[0].day]} after ${highRisk[0].hour}:00`);
  }
  return parts.join('. ') || 'Low deploy activity.';
}

function MobileView({ data, summary }: { data: HeatmapCell[]; summary: string }) {
  const byRisk = {
    high: data.filter((c) => c.riskLevel === 'high' && c.count > 0),
    medium: data.filter((c) => c.riskLevel === 'medium' && c.count > 0),
    low: data.filter((c) => c.riskLevel === 'low' && c.count > 0),
  };

  return (
    <div className="space-y-2">
      <p className="text-xs text-content-secondary">{summary}</p>
      {(['high', 'medium', 'low'] as const).map((level) => {
        const cells = byRisk[level];
        if (cells.length === 0) return null;
        const top = cells.sort((a, b) => b.count - a.count)[0];
        return (
          <div key={level} className="flex items-center gap-2">
            <span className={cn('h-2.5 w-2.5 rounded-sm', RISK_COLORS[level])} />
            <span className="text-xs text-content-secondary capitalize">{level} risk:</span>
            <span className="text-xs text-content-primary">
              {DAYS[top.day]} {top.hour}:00 ({top.count} deploys)
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function RiskHeatmap({ data, loading, summary: summaryProp }: RiskHeatmapProps) {
  const [focusedCell, setFocusedCell] = useState({ day: 0, hour: 0 });
  const summaryText = summaryProp ?? computeSummary(data);

  const cellMap = new Map(data.map((c) => [`${c.day}-${c.hour}`, c]));
  const getCell = (day: number, hour: number) =>
    cellMap.get(`${day}-${hour}`) ?? { day, hour, count: 0, riskLevel: 'none' as const };

  const moveFocus = useCallback((day: number, hour: number) => {
    const clampDay = Math.max(0, Math.min(6, day));
    const clampHour = Math.max(0, Math.min(23, hour));
    setFocusedCell({ day: clampDay, hour: clampHour });
  }, []);

  if (loading) {
    return <div className="h-32 rounded-lg bg-surface-secondary animate-pulse" />;
  }

  return (
    <div>
      <p className="text-xs text-content-secondary mb-2">{summaryText}</p>

      {/* Mobile: summary list */}
      <div className="md:hidden">
        <MobileView data={data} summary={summaryText} />
      </div>

      {/* Desktop: full grid */}
      <div
        className="hidden md:block"
        role="grid"
        aria-label="Deploy risk by day and hour"
        style={{ contentVisibility: 'auto' }}
      >
        {DAYS.map((dayName, dayIdx) => (
          <div key={dayName} role="row" className="flex items-center gap-px">
            <span className="w-8 text-2xs text-content-tertiary shrink-0">{dayName}</span>
            {Array.from({ length: 24 }).map((_, hourIdx) => {
              const cell = getCell(dayIdx, hourIdx);
              const isFocused = focusedCell.day === dayIdx && focusedCell.hour === hourIdx;
              return (
                <Tooltip
                  key={hourIdx}
                  content={`${dayName} ${hourIdx}:00 — ${cell.count} deploys, ${cell.riskLevel} risk`}
                  side="top"
                >
                  <div
                    role="gridcell"
                    tabIndex={isFocused ? 0 : -1}
                    aria-label={`${dayName} ${hourIdx}:00 — ${cell.count} deploys, ${cell.riskLevel} risk`}
                    className={cn(
                      'h-3.5 w-3.5 rounded-[2px] transition-colors',
                      RISK_COLORS[cell.riskLevel],
                      cell.riskLevel === 'high' && 'bg-[repeating-linear-gradient(45deg,transparent,transparent_2px,rgba(255,255,255,0.15)_2px,rgba(255,255,255,0.15)_4px)]',
                      'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-surface-base',
                    )}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowRight') { e.preventDefault(); moveFocus(dayIdx, hourIdx + 1); }
                      if (e.key === 'ArrowLeft') { e.preventDefault(); moveFocus(dayIdx, hourIdx - 1); }
                      if (e.key === 'ArrowDown') { e.preventDefault(); moveFocus(dayIdx + 1, hourIdx); }
                      if (e.key === 'ArrowUp') { e.preventDefault(); moveFocus(dayIdx - 1, hourIdx); }
                    }}
                    onFocus={() => setFocusedCell({ day: dayIdx, hour: hourIdx })}
                  />
                </Tooltip>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
