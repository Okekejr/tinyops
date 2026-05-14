'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Printer, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { FullPageError } from '@/components/ui/full-page-error';
import { formatErrorForUser } from '@/lib/format-error';
import type { DashboardSummary, DashboardAnalytics } from '@tinyops/shared';

export default function ReportPage() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [analytics, setAnalytics] = useState<DashboardAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState(0);
  const loadingRef = useRef(false);

  const loadReport = useCallback(() => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    Promise.all([
      apiClient.getDashboardSummary(),
      apiClient.getDashboardAnalytics('7d'),
    ])
      .then(([s, a]) => { setSummary(s); setAnalytics(a); })
      .catch((e) => { setError(formatErrorForUser(e)); setErrorKey((k) => k + 1); })
      .finally(() => { setLoading(false); loadingRef.current = false; });
  }, []);

  useEffect(() => { loadReport(); }, [loadReport]);

  const handlePrint = () => window.print();

  const handleCopy = async () => {
    if (!summary || !analytics) return;
    try {
      const lines = [
        `TinyOps Protection Report — ${new Date().toLocaleDateString()}`,
        `Score: ${summary.protectionScore}/100`,
        '',
        ...summary.zones.map((z) => `${z.label}: ${z.activated ? z.healthStatus : 'inactive'} (${z.ruleCount} rules)`),
        '',
        `Checks: ${analytics.overview.totalExecutions}`,
        `Success rate: ${analytics.overview.successRate}%`,
        `Active packs: ${summary.activePacks}/${summary.totalPacks}`,
      ];
      await navigator.clipboard.writeText(lines.join('\n'));
      toast.success('Copied to clipboard');
    } catch {
      toast.error('Copy failed. Try selecting the text manually.');
    }
  };

  if (loading) {
    return (
      <div className="max-w-2xl mx-auto p-8 space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-48" />
        <div className="space-y-3">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-16" />)}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-2xl mx-auto p-8">
        <FullPageError
          key={errorKey}
          title="Unable to load report"
          detail={error}
          onRetry={loadReport}
          retrying={loading}
        />
      </div>
    );
  }

  if (!summary || !analytics) {
    return null;
  }

  return (
    <div className="max-w-2xl mx-auto p-8">
      {/* Print-only header hidden in screen, visible in print */}
      <style>{`
        @media print {
          .no-print { display: none !important; }
          body { background: white; color: black; }
          .print-section { break-inside: avoid; }
        }
      `}</style>

      {/* Screen controls */}
      <div className="flex items-center justify-between mb-8 no-print">
        <h1 className="text-xl font-semibold text-content-primary">Protection Report</h1>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={handleCopy}>
            <Copy className="h-3.5 w-3.5" />
            Copy as text
          </Button>
          <Button variant="secondary" size="sm" onClick={handlePrint}>
            <Printer className="h-3.5 w-3.5" />
            Print / Save as PDF
          </Button>
        </div>
      </div>

      {/* Report content */}
      <div className="space-y-6">
        <div className="print-section">
          <h2 className="text-lg font-semibold text-content-primary mb-1">
            TinyOps Protection Report
          </h2>
          <p className="text-sm text-content-tertiary">
            Generated {new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
          </p>
        </div>

        <div className="print-section rounded-xl border border-edge bg-surface-secondary p-5">
          <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary mb-2">
            Overall Score
          </p>
          <p className="text-4xl font-mono font-bold text-content-primary">
            {summary.protectionScore}<span className="text-lg text-content-tertiary">/100</span>
          </p>
          <p className="text-xs text-content-tertiary mt-1">
            {summary.activePacks} of {summary.totalPacks} packs active
          </p>
        </div>

        <div className="print-section space-y-3">
          <p className="text-xs font-medium uppercase tracking-wider text-content-tertiary">
            Protection Zones
          </p>
          {summary.zones.map((zone) => (
            <div key={zone.packId} className="rounded-lg border border-edge bg-surface-secondary p-4 flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-content-primary">{zone.label}</p>
                <p className="text-xs text-content-tertiary">
                  {zone.ruleCount} rules &middot; {zone.activated ? zone.healthStatus : 'inactive'}
                </p>
              </div>
              <span className={`text-xs font-medium capitalize ${
                zone.healthStatus === 'healthy' ? 'text-success' :
                zone.healthStatus === 'attention' ? 'text-warning' :
                zone.healthStatus === 'critical' ? 'text-danger' :
                'text-content-tertiary'
              }`}>
                {zone.healthStatus}
              </span>
            </div>
          ))}
        </div>

        <div className="print-section rounded-xl border border-edge bg-surface-secondary p-5">
          <p className="text-xs font-medium uppercase tracking-wider text-content-tertiary mb-3">
            Activity Summary
          </p>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-2xs text-content-tertiary">Checks</p>
              <p className="text-lg font-mono font-semibold text-content-primary">{analytics.overview.totalExecutions}</p>
            </div>
            <div>
              <p className="text-2xs text-content-tertiary">Success Rate</p>
              <p className="text-lg font-mono font-semibold text-content-primary">{analytics.overview.successRate}%</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
