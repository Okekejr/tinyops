'use client';

import { useState, useRef, useEffect } from 'react';
import { FileDown, Copy, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { formatFull } from '@/lib/format-time';
import type { DashboardSummary, DashboardAnalytics } from '@tinyops/shared';

interface ProtectionReportProps {
  summary: DashboardSummary;
  analytics: DashboardAnalytics;
}

function generateTextSummary(summary: DashboardSummary, analytics: DashboardAnalytics): string {
  const zones = summary.zones;
  const lines = [
    `TinyOps Protection Report — ${formatFull(new Date())}`,
    `Score: ${summary.protectionScore}/100`,
    '',
  ];

  for (const zone of zones) {
    const status = zone.activated ? zone.healthStatus : 'inactive';
    lines.push(`${zone.label}: ${status} (${zone.ruleCount} rules)`);
  }

  lines.push('');
  lines.push(`Checks this period: ${analytics.overview.totalExecutions}`);
  lines.push(`Success rate: ${analytics.overview.successRate}%`);
  lines.push(`Active packs: ${summary.activePacks}/${summary.totalPacks}`);

  return lines.join('\n');
}

export function ProtectionReport({ summary, analytics }: ProtectionReportProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const handleCopy = async () => {
    const text = generateTextSummary(summary, analytics);
    await navigator.clipboard.writeText(text);
    toast.success('Summary copied to clipboard');
    setOpen(false);
  };

  const handlePrint = () => {
    window.open('/dashboard/report', '_blank');
    setOpen(false);
  };

  return (
    <div className="relative" ref={menuRef}>
      <Button variant="ghost" size="sm" onClick={() => setOpen(!open)}>
        <FileDown className="h-3.5 w-3.5" />
        <span className="hidden sm:inline text-xs">Export</span>
      </Button>

      {open && (
        <div className="absolute right-0 top-full mt-1 w-48 rounded-lg border border-edge bg-surface-elevated shadow-lg z-50">
          <button
            onClick={handleCopy}
            className="flex items-center gap-2 w-full px-3 py-2 text-sm text-content-primary hover:bg-interactive-hover transition-colors rounded-t-lg"
          >
            <Copy className="h-3.5 w-3.5 text-content-tertiary" />
            Copy summary
          </button>
          <button
            onClick={handlePrint}
            className="flex items-center gap-2 w-full px-3 py-2 text-sm text-content-primary hover:bg-interactive-hover transition-colors rounded-b-lg"
          >
            <Printer className="h-3.5 w-3.5 text-content-tertiary" />
            Download report
          </button>
        </div>
      )}
    </div>
  );
}
