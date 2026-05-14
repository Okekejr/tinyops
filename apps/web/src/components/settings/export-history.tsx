'use client';

import { useState, useEffect } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';

interface ExportHistoryItem {
  id: string;
  status: string;
  error?: string | null;
  fileName: string | null;
  fileSize: number | null;
  expiresAt: string | null;
  createdAt: string;
  completedAt: string | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getDisplayStatus(item: { status: string; error?: string | null }) {
  if (item.status === 'failed' && item.error === 'Cancelled by user') return 'cancelled';
  return item.status;
}

function getStatusBadge(status: string, expiresAt: string | null): { label: string; className: string } {
  if (status === 'ready') {
    const expired = expiresAt && new Date(expiresAt) < new Date();
    if (expired) return { label: 'expired', className: 'text-content-tertiary' };
    return { label: 'ready', className: 'text-status-success' };
  }
  if (status === 'cancelled') return { label: 'cancelled', className: 'text-content-tertiary' };
  if (status === 'failed') return { label: 'failed', className: 'text-status-warning' };
  return { label: status, className: 'text-content-tertiary' };
}

export function ExportHistory() {
  const [history, setHistory] = useState<ExportHistoryItem[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    apiClient.getExportHistory().then((data) => {
      setHistory(data.exports.slice(0, 5));
    }).catch((err) => {
      console.debug('Export history fetch failed (non-critical):', err?.message);
    });
  }, []);

  if (history.length === 0) return null;

  async function handleDownload(exportId: string) {
    setDownloadingId(exportId);
    try {
      const data = await apiClient.getExportDownloadUrl(exportId);
      window.open(data.url, '_blank');
    } catch {
      toast.error('Download failed. The export may have expired.');
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <div className="mt-3">
      <button
        onClick={() => setExpanded(!expanded)}
        className="text-2xs text-accent cursor-pointer hover:underline"
      >
        {expanded ? 'Hide history' : 'Show history'}
      </button>

      {expanded && (
        <div className="mt-2 space-y-2">
          {history.map((item) => {
            const displayStatus = getDisplayStatus(item);
            const badge = getStatusBadge(displayStatus, item.expiresAt);
            const isExpired = displayStatus === 'ready' && item.expiresAt && new Date(item.expiresAt) < new Date();
            const isReady = displayStatus === 'ready' && !isExpired;

            return (
              <div key={item.id} className="flex items-center gap-2 text-xs text-content-tertiary">
                <span className={`font-medium capitalize ${badge.className}`}>
                  {badge.label}
                </span>
                <span className="truncate flex-1">
                  {item.fileName ?? 'export.zip'}
                </span>
                {item.fileSize != null && (
                  <span className="shrink-0 tabular-nums">{formatBytes(item.fileSize)}</span>
                )}
                <span className="shrink-0">
                  {new Date(item.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </span>
                {isReady && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-2xs"
                    onClick={() => handleDownload(item.id)}
                    disabled={downloadingId === item.id}
                  >
                    {downloadingId === item.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3" />
                    )}
                    Download
                  </Button>
                )}
                {isExpired && (
                  <span className="text-2xs text-content-tertiary italic">Expired</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
