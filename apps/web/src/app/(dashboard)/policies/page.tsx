'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { Shield, Plus, MoreHorizontal, Trash2, Eye, Pause, Play, AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EnforcementBadge } from '@/components/ui/enforcement-badge';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { PageTransition } from '@/components/ui/motion';
import { Skeleton } from '@/components/ui/skeleton';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { formatErrorForUser } from '@/lib/format-error';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';
import { computeHealth, needsAttention, type HealthState } from '@/lib/policy-health';
import { Tooltip } from '@/components/ui/tooltip';
import type { Policy } from '@tinyops/shared';

type FilterType = 'all' | 'attention' | 'pr' | 'active' | 'advisory';

function ComplianceBar({ pass, total }: { pass: number; total: number }) {
  if (total === 0) return <span className="text-2xs text-content-tertiary">Awaiting</span>;
  const pct = Math.round((pass / total) * 100);
  return (
    <div className="flex items-center gap-2">
      <div className="h-1 w-16 rounded-full bg-surface-tertiary overflow-hidden">
        <div
          className="h-full rounded-full bg-accent transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-2xs text-content-secondary">{pct}%</span>
    </div>
  );
}

function HealthIndicator({ health }: { health: HealthState }) {
  const isCircuitBreaker = health.level === 'circuit-breaker';
  return (
    <Tooltip content={health.tooltip}>
      <div className="flex items-center gap-1.5">
        <div className="relative">
          <div
            className={cn('h-2.5 w-2.5 rounded-full shrink-0', health.dotClass)}
            aria-label={health.label}
          />
          {isCircuitBreaker && (
            <motion.div
              className="absolute -inset-0.5 rounded-full border border-warning/40"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3 }}
            />
          )}
        </div>
        {health.level !== 'healthy' && (
          <span className={cn('text-2xs font-medium whitespace-nowrap', health.textClass)}>
            {health.label}
          </span>
        )}
      </div>
    </Tooltip>
  );
}

export default function PoliciesPage() {
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterType>('all');
  const [deleteTarget, setDeleteTarget] = useState<Policy | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    apiClient.getPolicies().then((data) => {
      setPolicies(data);
      setLoading(false);
    }).catch((e) => {
      setError(formatErrorForUser(e));
      setLoading(false);
    });
  }, []);

  const healthMap = useMemo(
    () => new Map(policies.map((p) => [p.id, computeHealth(p)])),
    [policies],
  );

  const attentionCount = policies.filter((p) => needsAttention(healthMap.get(p.id)!)).length;

  const filtered = policies.filter((p) => {
    if (filter === 'attention') return needsAttention(healthMap.get(p.id)!);
    if (filter === 'pr') return p.type === 'pr';
    if (filter === 'active') return p.isActive;
    if (filter === 'advisory') return p.enforcementLevel === 'advisory';
    return true;
  });

  const stats = {
    total: policies.length,
    active: policies.filter((p) => p.isActive).length,
    attention: attentionCount,
    repos: new Set(policies.flatMap((p) => p.repos.length > 0 ? p.repos : ['all'])).size,
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiClient.deletePolicy(deleteTarget.id);
      setPolicies((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      setDeleteTarget(null);
      toast.success('Policy deleted');
    } catch (e) {
      showErrorToast(e);
    } finally {
      setDeleting(false);
    }
  };

  const handleToggle = async (policy: Policy) => {
    setPolicies((prev) =>
      prev.map((p) => (p.id === policy.id ? { ...p, isActive: !p.isActive } : p)),
    );
    try {
      const updated = policy.isActive
        ? await apiClient.deactivatePolicy(policy.id)
        : await apiClient.activatePolicy(policy.id);
      setPolicies((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch (e) {
      setPolicies((prev) =>
        prev.map((p) => (p.id === policy.id ? { ...p, isActive: policy.isActive } : p)),
      );
      showErrorToast(e);
    }
  };

  return (
    <PageTransition>
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-lg font-semibold text-content-primary tracking-tight">Policies</h1>
            <p className="text-xs text-content-tertiary mt-0.5">Protect your repos with merge requirements</p>
          </div>
          <Link href="/policies/new">
            <Button size="sm">
              <Plus className="h-3.5 w-3.5" />
              Create Policy
            </Button>
          </Link>
        </div>

        {!loading && policies.length > 0 && (
          <div className="grid grid-cols-4 gap-3 mb-6">
            {[
              { label: 'Total', value: stats.total, highlight: false },
              { label: 'Active', value: stats.active, highlight: false },
              { label: 'Attention', value: stats.attention, highlight: stats.attention > 0 },
              { label: 'Repos', value: stats.repos, highlight: false },
            ].map((s) => (
              <div key={s.label} className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
                <p className="text-2xs text-content-tertiary uppercase tracking-wide">{s.label}</p>
                <p className={cn(
                  'text-xl font-semibold mt-1',
                  s.highlight ? 'text-warning' : 'text-content-primary',
                )}>
                  {s.value}
                </p>
              </div>
            ))}
          </div>
        )}

        {!loading && policies.length > 0 && (
          <div className="flex gap-1.5 mb-4" role="radiogroup" aria-label="Filter policies">
            {([
              { key: 'all' as FilterType, label: 'All' },
              { key: 'attention' as FilterType, label: `Needs attention${attentionCount > 0 ? ` (${attentionCount})` : ''}` },
              { key: 'pr' as FilterType, label: 'PR Policies' },
              { key: 'active' as FilterType, label: 'Active' },
              { key: 'advisory' as FilterType, label: 'Observing' },
            ]).map((f) => (
              <button
                key={f.key}
                role="radio"
                aria-checked={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs transition-colors',
                  filter === f.key
                    ? 'bg-accent/10 text-accent font-medium'
                    : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        {loading && (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16 rounded-xl" />
            ))}
          </div>
        )}

        {error && policies.length === 0 && (
          <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10">
              <AlertTriangle className="h-6 w-6 text-danger" />
            </div>
            <p className="text-sm text-content-secondary">{error}</p>
            <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </div>
        )}

        {!loading && !error && policies.length === 0 && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-col items-center justify-center py-20 text-center"
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/10 mb-4">
              <Shield className="h-7 w-7 text-accent" />
            </div>
            <h2 className="text-base font-semibold text-content-primary mb-1">No policies yet</h2>
            <p className="text-sm text-content-tertiary mb-6 max-w-md">
              Policies protect your repos by requiring conditions to pass before PRs can merge.
              Start with a template or create a custom policy.
            </p>
            <div className="flex gap-3">
              <Link href="/policies/new">
                <Button size="md">Create your first policy</Button>
              </Link>
              <Link href="/policies/new?tab=templates">
                <Button variant="secondary" size="md">Browse templates</Button>
              </Link>
            </div>
          </motion.div>
        )}

        {!loading && filtered.length === 0 && filter === 'attention' && (
          <div className="text-center py-12">
            <p className="text-sm text-content-secondary">All clear</p>
            <p className="text-xs text-content-tertiary mt-1">No policies need attention right now.</p>
          </div>
        )}

        {!loading && filtered.length > 0 && (
          <div role="list" className="space-y-1">
            <AnimatePresence mode="popLayout">
              {filtered.map((policy, index) => {
                const health = healthMap.get(policy.id)!;
                return (
                <motion.div
                  key={policy.id}
                  role="listitem"
                  layout
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0, transition: { delay: index * 0.03, duration: 0.2 } }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  className={cn(
                    'group grid grid-cols-[1fr_80px_80px_100px_40px] items-center gap-3 rounded-xl border border-edge border-l-[3px] px-4 py-3 hover:bg-surface-secondary/50 transition-colors',
                    health.borderClass,
                    health.level === 'paused' && 'opacity-60',
                    health.level === 'circuit-breaker' && 'bg-warning/[0.02]',
                  )}
                >
                  <Link href={`/policies/${policy.id}`} className="flex items-center gap-3 min-w-0">
                    <HealthIndicator health={health} />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-content-primary truncate">{policy.name}</p>
                      {policy.description && (
                        <p className="text-2xs text-content-tertiary truncate">{policy.description}</p>
                      )}
                      <div className="flex items-center gap-2 mt-0.5 md:hidden">
                        <Badge variant="default">{policy.type}</Badge>
                        <EnforcementBadge level={policy.enforcementLevel} />
                      </div>
                    </div>
                  </Link>
                  <div className="hidden md:block">
                    <Badge variant="default">{policy.type}</Badge>
                  </div>
                  <div className="hidden md:block">
                    <EnforcementBadge level={policy.enforcementLevel} />
                  </div>
                  <div className="hidden md:block">
                    <ComplianceBar pass={policy.passCount} total={policy.evaluationCount} />
                  </div>
                  <div className="relative">
                    <PolicyActions
                      policy={policy}
                      onDelete={() => setDeleteTarget(policy)}
                      onToggle={() => handleToggle(policy)}
                    />
                  </div>
                </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </div>

      <ConfirmationModal
        open={!!deleteTarget}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        title={`Delete "${deleteTarget?.name}"?`}
        description={
          <>
            This will permanently delete this policy
            {deleteTarget?.evaluationCount
              ? ` and its history of ${deleteTarget.evaluationCount} pull request ${deleteTarget.evaluationCount !== 1 ? 'checks' : 'check'}`
              : ''}
            .
          </>
        }
        warning={
          deleteTarget?.isActive && deleteTarget?.enforcementLevel === 'block' ? (
            <p className="text-xs text-warning mb-1 flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              This policy is actively blocking PRs. Deleting it will immediately allow those PRs to proceed.
            </p>
          ) : undefined
        }
        confirming={deleting}
        icon={<Trash2 className="h-5 w-5 text-danger" />}
      />
    </PageTransition>
  );
}

function PolicyActions({
  policy,
  onDelete,
  onToggle,
}: {
  policy: Policy;
  onDelete: () => void;
  onToggle: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors"
        aria-label="Policy actions"
      >
        <MoreHorizontal className="h-4 w-4 text-content-tertiary" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full z-50 mt-1 w-40 rounded-lg border border-edge bg-surface-primary py-1 shadow-lg">
            <Link
              href={`/policies/${policy.id}`}
              className="flex items-center gap-2 px-3 py-2 text-xs text-content-secondary hover:bg-surface-secondary"
              onClick={() => setOpen(false)}
            >
              <Eye className="h-3.5 w-3.5" /> View details
            </Link>
            <button
              onClick={() => { onToggle(); setOpen(false); }}
              className="flex w-full items-center gap-2 px-3 py-2 text-xs text-content-secondary hover:bg-surface-secondary"
            >
              {policy.isActive ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {policy.isActive ? 'Pause' : 'Activate'}
            </button>
            <button
              onClick={() => { onDelete(); setOpen(false); }}
              className="flex w-full items-center gap-2 px-3 py-2 text-xs text-danger hover:bg-danger/5"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          </div>
        </>
      )}
    </div>
  );
}
