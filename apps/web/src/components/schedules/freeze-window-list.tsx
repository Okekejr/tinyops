'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CalendarOff, Plus, Zap, MoreVertical, Clock, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { apiClient } from '@/lib/api-client';
import { useRulesData } from '@/hooks/use-rules-data';
import { usePermissions } from '@/hooks/use-permissions';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';
import type { FreezeWindow, FreezeWindowStatus } from '@tinyops/shared';
import { FreezeWindowForm } from './freeze-window-form';
import { QuickFreezePopover } from './quick-freeze-popover';

const statusBadge: Record<FreezeWindowStatus, { variant: 'warning' | 'accent' | 'default' | 'outline'; label: string }> = {
  active: { variant: 'warning', label: 'Active' },
  scheduled: { variant: 'accent', label: 'Scheduled' },
  expired: { variant: 'default', label: 'Expired' },
  ended_early: { variant: 'outline', label: 'Ended Early' },
};

function formatTimeRange(w: FreezeWindow, timezone: string): string {
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: timezone };
  const start = new Date(w.startsAt).toLocaleString('en-US', opts);
  const end = new Date(w.endsAt).toLocaleString('en-US', opts);
  const tzAbbr = new Intl.DateTimeFormat('en', { timeZone: timezone, timeZoneName: 'short' })
    .formatToParts(new Date())
    .find((p) => p.type === 'timeZoneName')?.value ?? timezone;
  return `${start} – ${end} ${tzAbbr}`;
}

function timeUntil(date: string): string {
  const ms = new Date(date).getTime() - Date.now();
  if (ms <= 0) return 'now';
  const hours = Math.floor(ms / 3_600_000);
  const mins = Math.floor((ms % 3_600_000) / 60_000);
  if (hours > 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function FreezeWindowList({ initialShowForm }: { initialShowForm?: boolean }) {
  const [windows, setWindows] = useState<FreezeWindow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(initialShowForm ?? false);
  const [showQuickFreeze, setShowQuickFreeze] = useState(false);
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FreezeWindow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [editTarget, setEditTarget] = useState<FreezeWindow | null>(null);
  const [endEarlyTarget, setEndEarlyTarget] = useState<FreezeWindow | null>(null);
  const [endingEarly, setEndingEarly] = useState(false);
  const [endEarlyReason, setEndEarlyReason] = useState('');
  const [orgTimezone, setOrgTimezone] = useState('UTC');
  const [windowCount, setWindowCount] = useState<{ total: number; max: number } | null>(null);

  const { canManageOrg } = usePermissions();
  const { ruleMap } = useRulesData();
  const affectedRuleCount = Array.from(ruleMap.values()).filter((r) => {
    const guard = r.scheduleGuard as Record<string, unknown> | null;
    return guard?.excludeFreezeWindows === true;
  }).length;

  const refresh = async () => {
    try {
      const [data, tz, status] = await Promise.all([
        apiClient.getFreezeWindows(),
        apiClient.getTimezone(),
        apiClient.getFreezeStatus(),
      ]);
      setWindows(data);
      setOrgTimezone(tz.timezone);
      if (status.totalActiveWindows !== undefined) {
        setWindowCount({ total: status.totalActiveWindows, max: status.maxWindows });
      }
    } catch { /* ignore */ } finally {
      setLoading(false);
    }
  };

  useEffect(() => { refresh(); }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(null);
    };
    const clickHandler = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[role="menu"]') && !(e.target as HTMLElement).closest('[data-menu-trigger]')) {
        setMenuOpen(null);
      }
    };
    document.addEventListener('keydown', handler);
    document.addEventListener('mousedown', clickHandler);
    return () => {
      document.removeEventListener('keydown', handler);
      document.removeEventListener('mousedown', clickHandler);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!showQuickFreeze) return;
    const handler = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[role="dialog"]') && !(e.target as HTMLElement).closest('[data-quick-freeze-trigger]')) {
        setShowQuickFreeze(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showQuickFreeze]);

  const confirmEndEarly = async () => {
    if (!endEarlyTarget) return;
    setEndingEarly(true);
    try {
      await apiClient.endFreezeWindowEarly(endEarlyTarget.id, endEarlyReason || undefined);
      toast.success('Freeze window ended early.');
      setEndEarlyTarget(null);
      setEndEarlyReason('');
      refresh();
    } catch (e) {
      showErrorToast(e);
    } finally {
      setEndingEarly(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiClient.deleteFreezeWindow(deleteTarget.id);
      toast.success('Freeze window deleted.');
      setDeleteTarget(null);
      refresh();
    } catch (e) {
      showErrorToast(e);
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-3">
        {[1, 2].map((i) => (
          <div key={i} className="h-24 rounded-xl bg-surface-secondary animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {canManageOrg ? (
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => setShowForm(true)}>
            <Plus className="h-3.5 w-3.5" /> New Freeze Window
          </Button>
          <div className="relative">
            <Button size="sm" variant="secondary" onClick={() => setShowQuickFreeze(!showQuickFreeze)} data-quick-freeze-trigger>
              <Zap className="h-3.5 w-3.5" /> Quick Freeze
            </Button>
            {showQuickFreeze && (
              <QuickFreezePopover
                onClose={() => setShowQuickFreeze(false)}
                onCreated={() => { setShowQuickFreeze(false); refresh(); }}
              />
            )}
          </div>
        </div>
      ) : (
        <p className="text-2xs text-content-tertiary">Only admins and owners can manage freeze windows.</p>
      )}

      {windowCount && (
        <p className="text-2xs text-content-tertiary">
          {windowCount.total} of {windowCount.max} freeze windows used
          {windowCount.total >= windowCount.max * 0.8 && (
            <span className="text-warning ml-1">&middot; Approaching limit</span>
          )}
        </p>
      )}

      {windows.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <CalendarOff className="h-10 w-10 text-content-tertiary mb-3" />
          <p className="text-sm text-content-secondary mb-1">No freeze windows yet</p>
          <p className="text-xs text-content-tertiary">Create one to pause rules during sensitive times.</p>
        </div>
      ) : (
        <div className="space-y-2">
          <AnimatePresence>
            {windows.map((w) => {
              const status = w.computedStatus ?? 'scheduled';
              const badge = statusBadge[status];
              return (
                <motion.div
                  key={w.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className={cn(
                    'rounded-xl border border-edge p-4 transition-all',
                    status === 'active' && 'border-warning/30 bg-warning/5',
                  )}
                >
                  <div className="flex items-start justify-between">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-content-primary">{w.name}</span>
                        <Badge variant={badge.variant}>
                          {status === 'active' && <span className="mr-1 h-1.5 w-1.5 rounded-full bg-warning animate-pulse inline-block" />}
                          {badge.label}
                        </Badge>
                        {w.isRecurring && <Badge variant="accent">Recurring</Badge>}
                      </div>
                      <p className="text-xs text-content-tertiary">{formatTimeRange(w, orgTimezone)}</p>
                      {status === 'scheduled' && (
                        <p className="text-2xs text-accent flex items-center gap-1">
                          <Clock className="h-3 w-3" /> Starts in {timeUntil(w.startsAt)}
                        </p>
                      )}
                      {status === 'active' && affectedRuleCount > 0 && (
                        <p className="text-2xs text-warning/80">Affects {affectedRuleCount} rule{affectedRuleCount !== 1 ? 's' : ''}</p>
                      )}
                      {w.description && (
                        <p className="text-xs text-content-tertiary mt-1">{w.description}</p>
                      )}
                      {w.createdByName && (
                        <p className="text-2xs text-content-tertiary">Created by {w.createdByName}</p>
                      )}
                      {status === 'ended_early' && w.endedEarlyByName && (
                        <p className="text-xs text-content-secondary mt-1">
                          Ended early by {w.endedEarlyByName}
                          {w.endedEarlyReason && (
                            <span className="text-content-tertiary">
                              {' '}&middot; {w.endedEarlyReason.length > 100
                                ? `${w.endedEarlyReason.slice(0, 100)}...`
                                : w.endedEarlyReason}
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                    {canManageOrg && (
                    <div className="relative">
                      <button
                        onClick={() => setMenuOpen(menuOpen === w.id ? null : w.id)}
                        className="p-1 rounded hover:bg-surface-tertiary text-content-tertiary"
                        data-menu-trigger
                        aria-expanded={menuOpen === w.id}
                        aria-haspopup="menu"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>
                      {menuOpen === w.id && (
                        <div
                          className="absolute right-0 top-8 z-10 w-36 rounded-lg border border-edge bg-surface-secondary py-1 shadow-lg"
                          role="menu"
                          aria-label="Freeze window actions"
                        >
                          {status === 'active' && canManageOrg && (
                            <button
                              role="menuitem"
                              tabIndex={0}
                              onClick={() => { setEndEarlyTarget(w); setMenuOpen(null); }}
                              className="w-full px-3 py-1.5 text-left text-xs text-warning hover:bg-surface-tertiary"
                            >
                              End Early
                            </button>
                          )}
                          {canManageOrg && (status === 'scheduled' || status === 'active') && (
                            <button
                              role="menuitem"
                              tabIndex={0}
                              onClick={() => { setEditTarget(w); setMenuOpen(null); }}
                              className="w-full px-3 py-1.5 text-left text-xs text-content-secondary hover:bg-surface-tertiary"
                            >
                              Edit
                            </button>
                          )}
                          {canManageOrg && (
                            <button
                              role="menuitem"
                              tabIndex={0}
                              onClick={() => { setDeleteTarget(w); setMenuOpen(null); }}
                              className="w-full px-3 py-1.5 text-left text-xs text-danger hover:bg-surface-tertiary"
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      <ConfirmationModal
        open={!!deleteTarget}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
        title={`Delete "${deleteTarget?.name}"?`}
        description={
          deleteTarget?.computedStatus === 'active'
            ? 'This freeze window is currently active. Deleting it will immediately resume normal rule execution.'
            : 'This will permanently remove this freeze window.'
        }
        confirming={deleting}
        icon={<Trash2 className="h-5 w-5 text-danger" />}
      />

      <ConfirmationModal
        open={!!endEarlyTarget}
        onConfirm={confirmEndEarly}
        onCancel={() => { setEndEarlyTarget(null); setEndEarlyReason(''); }}
        title={`End "${endEarlyTarget?.name}" early?`}
        description={
          <div className="space-y-3">
            <p>
              Deployments will be allowed to proceed immediately.
              {affectedRuleCount > 0 && ` ${affectedRuleCount} rule${affectedRuleCount !== 1 ? 's' : ''} will become active again.`}
            </p>
            {endEarlyTarget?.endsAt && (
              <p className="text-xs text-content-tertiary">
                Scheduled to end {timeUntil(endEarlyTarget.endsAt)}.
                Deployments already in progress are not affected.
              </p>
            )}
            <div>
              <label htmlFor="end-early-reason" className="block text-xs font-medium text-content-secondary mb-1">
                Reason (optional)
              </label>
              <textarea
                id="end-early-reason"
                value={endEarlyReason}
                onChange={(e) => setEndEarlyReason(e.target.value)}
                placeholder="Why are you ending this freeze early?"
                maxLength={500}
                rows={2}
                className="w-full rounded-md border border-edge bg-surface-secondary px-3 py-2 text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent"
              />
              {endEarlyReason.length > 0 && (
                <span className={`text-2xs mt-1 block text-right ${endEarlyReason.length > 450 ? 'text-warning' : 'text-content-tertiary'}`}>
                  {endEarlyReason.length}/500
                </span>
              )}
            </div>
          </div>
        }
        confirmLabel="End Freeze"
        confirmingLabel="Ending..."
        confirming={endingEarly}
        variant="warning"
        icon={<Clock className="h-5 w-5 text-warning" />}
        subtext={null}
      />

      {(showForm || editTarget) && (
        <FreezeWindowForm
          onClose={() => { setShowForm(false); setEditTarget(null); }}
          onCreated={() => { setShowForm(false); setEditTarget(null); refresh(); }}
          editWindow={editTarget}
          windowCount={windowCount}
        />
      )}
    </div>
  );
}
