'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  Download,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Clock,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogBody,
  DialogFooter,
  DialogClose,
} from '@/components/ui/dialog';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { timing } from '@/components/ui/motion';
import { ExportHistory } from './export-history';

type ExportCardState =
  | { status: 'loading' }
  | { status: 'idle' }
  | { status: 'selecting' }
  | { status: 'submitting' }
  | { status: 'processing'; exportId: string; progress: number; currentStep: string | null; startedAt: number }
  | { status: 'ready'; exportId: string; fileName: string; fileSize: number; expiresAt: string; truncated?: boolean; truncations?: Array<{ section: string; exported: number; total: number }> }
  | { status: 'rate-limited'; nextAvailableAt: string }
  | { status: 'cancelled'; previousIncludes?: string[] }
  | { status: 'failed'; error: string; exportId: string };

interface PreviewItem {
  key: string;
  label: string;
  count: number;
  estimatedSize: number;
}

interface ExportCardProps {
  initialExportId?: string | null;
  userRole?: string;
}

export function ExportCard({ initialExportId, userRole = 'owner' }: ExportCardProps) {
  const [state, setState] = useState<ExportCardState>({ status: 'loading' });
  const [preview, setPreview] = useState<PreviewItem[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [downloading, setDownloading] = useState(false);
  const pollingRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const animationPlayedRef = useRef<Set<string>>(new Set());
  const shouldReduceMotion = useReducedMotion();
  const isMember = userRole === 'member';

  useEffect(() => {
    loadInitialState();
    return () => { if (pollingRef.current) clearTimeout(pollingRef.current); };
  }, []);

  async function loadInitialState() {
    if (isMember) {
      setState({ status: 'idle' });
      return;
    }
    try {
      const [rateLimit, history] = await Promise.all([
        apiClient.getExportRateLimit(),
        apiClient.getExportHistory(),
      ]);

      const processing = history.exports.find((e) => e.status === 'processing' || e.status === 'pending');
      if (processing) {
        setState({ status: 'processing', exportId: processing.id, progress: 0, currentStep: null, startedAt: Date.now() });
        startPolling(processing.id);
        return;
      }

      const ready = history.exports.find((e) => e.status === 'ready' && e.expiresAt && new Date(e.expiresAt) > new Date());
      if (ready) {
        setState({ status: 'ready', exportId: ready.id, fileName: ready.fileName ?? 'export.zip', fileSize: ready.fileSize ?? 0, expiresAt: ready.expiresAt! });
        return;
      }

      if (rateLimit.limited && rateLimit.nextAvailableAt) {
        setState({ status: 'rate-limited', nextAvailableAt: rateLimit.nextAvailableAt });
        return;
      }

      setState({ status: 'idle' });

      if (initialExportId) {
        handleAutoDownload(initialExportId);
      }
    } catch {
      setState({ status: 'idle' });
    }
  }

  async function handleAutoDownload(exportId: string) {
    try {
      const data = await apiClient.getExportDownloadUrl(exportId);
      window.open(data.url, '_blank');
    } catch {
      toast.error('Could not download export. It may have expired.');
    }
  }

  function startPolling(exportId: string) {
    let interval = 2000;
    const startTime = Date.now();

    async function poll() {
      try {
        const data = await apiClient.getExportStatus(exportId);
        if (!data || !('status' in data)) {
          pollingRef.current = setTimeout(poll, interval);
          return;
        }

        if (data.status === 'ready') {
          const statusData = data as typeof data & { truncated?: boolean; truncations?: Array<{ section: string; exported: number; total: number }> };
          setState({
            status: 'ready',
            exportId,
            fileName: data.fileName ?? 'export.zip',
            fileSize: data.fileSize ?? 0,
            expiresAt: data.expiresAt ?? '',
            truncated: statusData.truncated,
            truncations: statusData.truncations,
          });
          return;
        }

        if (data.status === 'failed') {
          setState({ status: 'failed', error: data.error ?? 'Export failed', exportId });
          return;
        }

        if (data.status === 'cancelled') {
          setState({ status: 'cancelled' });
          return;
        }

        if (data.status === 'expired') {
          setState({ status: 'idle' });
          return;
        }

        setState((prev) => {
          if (prev.status !== 'processing') return prev;
          return { ...prev, progress: data.progress, currentStep: data.currentStep };
        });

        const elapsed = Date.now() - startTime;
        if (elapsed > 120000) interval = 10000;
        else if (elapsed > 30000) interval = 5000;

        pollingRef.current = setTimeout(poll, interval);
      } catch {
        pollingRef.current = setTimeout(poll, interval);
      }
    }

    pollingRef.current = setTimeout(poll, interval);
  }

  async function openSelectionDialog() {
    setState({ status: 'selecting' });
    setPreviewLoading(true);
    try {
      const data = await apiClient.getExportPreview();
      setPreview(data.items);
      setSelected(new Set(data.items.map((i) => i.key)));
    } catch {
      toast.error('Could not load export preview. Please try again.');
      setState({ status: 'idle' });
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleStartExport() {
    const includes = Array.from(selected);
    setState({ status: 'submitting' });
    try {
      const result = await apiClient.requestExport(includes);
      setState({ status: 'processing', exportId: result.exportId, progress: 0, currentStep: null, startedAt: Date.now() });
      startPolling(result.exportId);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to start export';
      if (message.includes('RATE_LIMITED')) {
        loadInitialState();
      } else {
        setState({ status: 'failed', error: message, exportId: '' });
      }
    }
  }

  async function handleDownload() {
    if (state.status !== 'ready') return;
    setDownloading(true);
    try {
      const data = await apiClient.getExportDownloadUrl(state.exportId);
      window.open(data.url, '_blank');
    } catch {
      toast.error('Download failed. Try disabling your ad blocker, or use the link from your email.');
    } finally {
      setDownloading(false);
    }
  }

  async function handleCancel() {
    if (state.status !== 'processing') return;
    const previousIncludes = Array.from(selected);
    try {
      await apiClient.cancelExport(state.exportId);
      if (pollingRef.current) clearTimeout(pollingRef.current);
      setState({ status: 'cancelled', previousIncludes });
    } catch {
      toast.error('Could not cancel export');
    }
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatTimeRemaining(targetDate: string): string {
    const diff = new Date(targetDate).getTime() - Date.now();
    if (diff <= 0) return 'now';
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    if (hours > 0) return `${hours}h ${mins}m`;
    return `${mins}m`;
  }

  function parseStepInfo(step: string | null): { name: string; count: string | null } {
    if (!step) return { name: '', count: null };
    const [name, count] = step.split(':');
    return { name: name.replace(/_/g, ' '), count: count ?? null };
  }

  const totalEstimated = preview.filter((i) => selected.has(i.key)).reduce((sum, i) => sum + i.estimatedSize, 0);
  const allSelected = selected.size === preview.length;

  return (
    <>
      <div className={`rounded-xl border p-5 transition-colors ${
        state.status === 'ready' ? 'border-status-success/20 bg-status-success/[0.02]' :
        state.status === 'failed' ? 'border-danger/20 bg-danger/[0.02]' :
        state.status === 'cancelled' ? 'border-edge bg-surface-secondary/50' :
        state.status === 'processing' ? 'border-accent/30 bg-accent/[0.03]' :
        'border-accent/20 bg-accent/[0.02]'
      }`}>
        <div className="flex items-start gap-3">
          <div className="shrink-0 mt-0.5">
            {state.status === 'loading' && <div className="h-5 w-5 rounded bg-bg-raised animate-pulse" />}
            {state.status === 'idle' && <Download className="h-5 w-5 text-accent" />}
            {state.status === 'processing' && <Loader2 className="h-5 w-5 text-accent animate-spin" />}
            {state.status === 'ready' && <CheckCircle2 className="h-5 w-5 text-status-success" />}
            {state.status === 'failed' && <AlertTriangle className="h-5 w-5 text-danger" />}
            {state.status === 'cancelled' && <X className="h-5 w-5 text-content-tertiary" />}
            {state.status === 'rate-limited' && <Clock className="h-5 w-5 text-content-tertiary" />}
            {state.status === 'selecting' && <Download className="h-5 w-5 text-accent" />}
          </div>
          <div className="flex-1 min-w-0">
            {state.status === 'loading' && (
              <div className="space-y-2">
                <div className="h-4 w-32 rounded bg-bg-raised animate-pulse" />
                <div className="h-3 w-48 rounded bg-bg-raised animate-pulse" />
              </div>
            )}

            {(state.status === 'idle' || state.status === 'selecting') && (
              <>
                <h3 className="text-sm font-semibold text-content-primary mb-1">Export Your Data</h3>
                <p className="text-xs text-content-tertiary mb-3">
                  Download a complete archive of your organization&#39;s data.
                </p>
                <p className="text-2xs text-content-tertiary mb-3">ZIP format. One export per 24 hours.</p>
                {isMember ? (
                  <p className="text-2xs text-content-tertiary">Ask an admin to export your organization&#39;s data.</p>
                ) : (
                  <Button variant="secondary" size="sm" onClick={openSelectionDialog} disabled={state.status === 'selecting'}>
                    Request Export
                  </Button>
                )}
              </>
            )}

            {state.status === 'submitting' && (
              <>
                <h3 className="text-sm font-semibold text-content-primary mb-1">Requesting export...</h3>
                <p className="text-2xs text-content-tertiary">Preparing your data export. This should only take a moment.</p>
              </>
            )}

            {state.status === 'processing' && (
              <>
                <h3 className="text-sm font-semibold text-content-primary mb-1">Generating your export...</h3>
                <div className="w-full bg-bg-raised rounded-full h-2 mb-2">
                  <div
                    className="bg-accent h-2 rounded-full transition-all duration-500"
                    style={{ width: `${state.progress}%` }}
                  />
                </div>
                <div className="flex items-center justify-between mb-2">
                  <AnimatePresence mode="wait">
                    {state.currentStep && (
                      <motion.p
                        key={state.currentStep}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="text-2xs text-content-tertiary"
                      >
                        {(() => { const s = parseStepInfo(state.currentStep); return s.count ? `Processing ${s.count} ${s.name}...` : `Processing ${s.name}...`; })()}
                      </motion.p>
                    )}
                  </AnimatePresence>
                  <span className="text-2xs text-content-tertiary tabular-nums">{state.progress}%</span>
                </div>
                <p className="text-2xs text-content-tertiary mb-2">We&#39;ll email you when it&#39;s ready. You can leave this page.</p>
                <Button variant="ghost" size="sm" onClick={handleCancel}>Cancel</Button>
              </>
            )}

            {state.status === 'ready' && (
              <>
                <h3 className="text-sm font-semibold text-content-primary mb-1">Your export is ready</h3>
                <p className="text-xs font-mono text-content-primary mb-1">{state.fileName} ({formatBytes(state.fileSize)})</p>
                {state.truncated && state.truncations && state.truncations.length > 0 && (
                  <div className="rounded-lg border border-warning/20 bg-warning/5 px-3 py-2 mb-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-medium text-content-primary mb-1">Export includes up to 10,000 records per section, starting from most recent</p>
                        <ul className="text-2xs text-content-secondary space-y-0.5">
                          {state.truncations.map((t) => (
                            <li key={t.section}>
                              {t.section.replace(/_/g, ' ')}: {t.exported.toLocaleString()} records exported
                              {t.total > t.exported && <> of {t.total.toLocaleString()} total</>}
                            </li>
                          ))}
                        </ul>
                        <p className="text-2xs text-content-tertiary mt-1.5">
                          Need the complete dataset?{' '}
                          <a href="mailto:support@tinyops.cc?subject=Full%20data%20export%20request" className="text-accent hover:text-accent-muted transition-colors">
                            Contact support
                          </a>
                          {' '}for a compliance-grade full extraction.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
                <Button variant="primary" size="sm" onClick={handleDownload} disabled={downloading} className="mb-2">
                  {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : <Download className="h-3.5 w-3.5 mr-1" />}
                  {downloading ? 'Downloading...' : 'Download Archive'}
                </Button>
                <p className="text-2xs text-content-tertiary">
                  Link expires {new Date(state.expiresAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
                </p>
              </>
            )}

            {state.status === 'rate-limited' && (
              <>
                <h3 className="text-sm font-semibold text-content-primary mb-1">Export Your Data</h3>
                <p className="text-xs text-content-tertiary mb-3">
                  Your organization has already exported today. Exports are limited to once per organization per 24 hours.
                </p>
                <Button variant="secondary" size="sm" disabled>
                  Request Export
                </Button>
                <p className="text-2xs text-content-tertiary mt-2">
                  Next export available in {formatTimeRemaining(state.nextAvailableAt)}
                </p>
              </>
            )}

            {state.status === 'cancelled' && (
              <>
                <h3 className="text-sm font-semibold text-content-primary mb-1">Export cancelled</h3>
                <p className="text-xs text-content-secondary mb-3">
                  Export cancelled. This doesn&#39;t count against your daily limit.
                </p>
                <Button variant="secondary" size="sm" onClick={() => {
                  if (state.previousIncludes?.length) {
                    setSelected(new Set(state.previousIncludes));
                  }
                  openSelectionDialog();
                }}>
                  Request New Export
                </Button>
              </>
            )}

            {state.status === 'failed' && (
              <div role="alert">
                <h3 className="text-sm font-semibold text-danger mb-1">Export failed</h3>
                <p className="text-xs text-content-secondary mb-3">
                  {state.error}
                </p>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={openSelectionDialog}>
                    Try Again
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => window.open(`mailto:support@tinyops.cc?subject=${encodeURIComponent(`Export Failed (ID: ${state.exportId})`)}&body=${encodeURIComponent(`My export failed with error: ${state.error}`)}`, '_blank')}
                  >
                    Contact Support
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {!isMember && <ExportHistory />}

      {/* Selection Dialog */}
      <Dialog open={state.status === 'selecting' || state.status === 'submitting'} onClose={() => { if (state.status !== 'submitting') setState({ status: 'idle' }); }}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Export Organization Data</DialogTitle>
            <DialogClose onClose={() => setState({ status: 'idle' })} />
          </DialogHeader>
          <DialogBody>
            {previewLoading ? (
              <div className="space-y-3" aria-busy="true">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-8 rounded bg-bg-raised animate-pulse" />
                ))}
              </div>
            ) : (
              <>
                <p className="text-xs text-content-secondary mb-3">Select what to include in your archive:</p>
                <fieldset>
                  <legend className="sr-only">Select data to include in export</legend>
                  <label className="flex items-center gap-2 mb-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      ref={(el) => { if (el) el.indeterminate = selected.size > 0 && !allSelected; }}
                      onChange={() => {
                        if (allSelected) setSelected(new Set());
                        else setSelected(new Set(preview.map((i) => i.key)));
                      }}
                      className="rounded border-edge text-accent focus:ring-accent"
                    />
                    <span className="text-xs font-medium text-content-primary">Select all</span>
                  </label>
                  <div className="space-y-1.5">
                    {preview.map((item) => (
                      <label key={item.key} className="flex items-center gap-2 py-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selected.has(item.key)}
                          onChange={() => {
                            setSelected((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.key)) next.delete(item.key);
                              else next.add(item.key);
                              return next;
                            });
                          }}
                          className="rounded border-edge text-accent focus:ring-accent"
                        />
                        <span className="flex-1 min-w-0">
                          <span className="text-xs text-content-primary">{item.label}</span>
                        </span>
                        <span className="text-2xs text-content-tertiary tabular-nums shrink-0">
                          {item.count > 0 ? `${item.count.toLocaleString()} items` : ''} (~{formatBytes(item.estimatedSize)})
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="mt-3 pt-3 border-t border-edge">
                  <p className="text-2xs text-content-tertiary" aria-live="polite">
                    Estimated archive size: ~{formatBytes(totalEstimated)}
                  </p>
                </div>
                <div className="flex items-start gap-2 mt-3 text-2xs text-content-tertiary">
                  <span className="shrink-0 mt-0.5">🔒</span>
                  <span>Integration credentials (API keys, tokens) are never included. Your export is encrypted at rest and automatically deleted after 7 days.</span>
                </div>
                <p className="text-2xs text-content-tertiary mt-2">
                  We&#39;ll notify you by email and in-app when your export is ready.
                </p>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setState({ status: 'idle' })}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={selected.size === 0 || previewLoading || state.status === 'submitting'}
              onClick={handleStartExport}
            >
              {state.status === 'submitting' ? 'Requesting...' : 'Generate Export'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
