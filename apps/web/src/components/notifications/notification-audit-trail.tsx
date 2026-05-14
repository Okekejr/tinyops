'use client';

import { useState, useEffect, useMemo } from 'react';
import { ChevronDown, Mail, MailX, Bell, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import { formatRelative } from '@/lib/format-time';
import { AuditGapMarker } from './audit-gap-marker';
import { logger } from '@/lib/logger';

interface AuditEntry {
  id: string;
  category: string;
  title: string;
  status: string;
  createdAt: string;
  recipientCount: number | null;
}

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case 'sent':
      return <Mail className="w-3.5 h-3.5 text-emerald-400" />;
    case 'skipped':
      return <MailX className="w-3.5 h-3.5 text-content-tertiary" />;
    case 'failed':
      return <MailX className="w-3.5 h-3.5 text-red-400" />;
    default:
      return <Bell className="w-3.5 h-3.5 text-content-tertiary" />;
  }
}

const AUDIT_GAP_THRESHOLD_MS = 3_600_000;

interface GapInfo {
  afterIndex: number;
  gapStart: string;
  gapEnd: string;
}

function detectGaps(entries: AuditEntry[]): GapInfo[] {
  if (entries.length < 2) return [];
  const gaps: GapInfo[] = [];
  for (let i = 1; i < entries.length; i++) {
    const timeDiff = new Date(entries[i - 1].createdAt).getTime() - new Date(entries[i].createdAt).getTime();
    if (timeDiff > AUDIT_GAP_THRESHOLD_MS) {
      gaps.push({ afterIndex: i - 1, gapStart: entries[i].createdAt, gapEnd: entries[i - 1].createdAt });
    }
  }
  return gaps;
}

export function NotificationAuditTrail() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    setLoading(true);
    apiClient
      .getNotificationAuditTrail()
      .then(data => setEntries(data.entries))
      .catch((err) => { logger.error('Failed to load audit trail', { err }); })
      .finally(() => setLoading(false));
  }, [expanded]);

  const gaps = useMemo(() => detectGaps(entries), [entries]);
  const gapAfterIndices = useMemo(() => new Set(gaps.map(g => g.afterIndex)), [gaps]);

  return (
    <div className="rounded-xl border border-edge p-4">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center justify-between w-full text-left"
      >
        <span className="text-sm font-medium text-content-primary">Recent activity</span>
        <ChevronDown className={cn('w-4 h-4 text-content-tertiary transition-transform', expanded && 'rotate-180')} />
      </button>

      {expanded && (
        <div className="mt-3 space-y-2">
          {loading ? (
            <p className="text-xs text-content-tertiary">Loading...</p>
          ) : entries.length === 0 ? (
            <p className="text-xs text-content-tertiary">No recent notification activity</p>
          ) : (
            entries.map((entry, i) => (
              <div key={entry.id}>
                <div className="flex items-center gap-2.5 py-1.5">
                  <StatusIcon status={entry.status} />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-content-secondary truncate">{entry.title}</p>
                    <p className="text-2xs text-content-tertiary">{entry.category}</p>
                  </div>
                  <span className="text-2xs text-content-tertiary whitespace-nowrap">
                    {formatRelative(entry.createdAt)}
                  </span>
                </div>
                {gapAfterIndices.has(i) && (() => {
                  const gap = gaps.find(g => g.afterIndex === i)!;
                  return <AuditGapMarker gapStart={gap.gapStart} gapEnd={gap.gapEnd} />;
                })()}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
