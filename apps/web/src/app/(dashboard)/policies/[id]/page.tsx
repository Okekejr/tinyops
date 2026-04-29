'use client';

import { useState, useEffect, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowUpRight, Trash2, Check, X, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EnforcementBadge } from '@/components/ui/enforcement-badge';
import { Tabs } from '@/components/ui/tabs';
import { PageTransition } from '@/components/ui/motion';
import { Skeleton } from '@/components/ui/skeleton';
import { apiClient } from '@/lib/api-client';
import { usePermissions } from '@/hooks/use-permissions';
import { useSession } from 'next-auth/react';
import { OverrideList } from '@/components/policies/override-list';
import { cn } from '@/lib/utils';
import { computeHealth, needsAttention } from '@/lib/policy-health';
import type { Policy, PolicyEvaluation, PolicyConditionGroup } from '@tinyops/shared';
import { TransitionHint } from '@/components/ui/transition-hint';

type PolicyDetail = Policy & { readyToPromote: boolean };

function ConditionDisplay({ conditions }: { conditions: PolicyConditionGroup }) {
  return (
    <div className="space-y-2">
      {conditions.conditions.map((c, i) => (
        <div key={i}>
          {i > 0 && (
            <span className="text-2xs font-medium text-accent uppercase mx-2">{conditions.logic}</span>
          )}
          <div className="rounded-lg bg-surface-secondary/50 border border-edge px-3 py-2 text-xs text-content-secondary">
            <span className="text-content-tertiary">{c.provider}</span>
            <span className="mx-1.5 text-content-primary font-medium">{c.check}</span>
            <span className="text-accent">{c.operator}</span>
            {c.value !== undefined && <span className="ml-1.5 text-content-primary">{String(c.value)}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

function EvaluationRow({ evaluation }: { evaluation: PolicyEvaluation }) {
  const statusIcon = evaluation.passed
    ? <Check className="h-3.5 w-3.5 text-success" />
    : <X className="h-3.5 w-3.5 text-danger" />;

  const relativeTime = getRelativeTime(evaluation.evaluatedAt);

  return (
    <Link
      href={`/violations/${evaluation.id}`}
      className={cn(
        'flex items-center gap-3 rounded-lg border px-4 py-3 transition-colors hover:bg-surface-secondary/50',
        evaluation.passed ? 'border-edge' : 'border-l-4 border-l-danger border-edge',
      )}>
      {statusIcon}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-content-primary">{evaluation.repo}</span>
          <span className="text-2xs text-content-tertiary">#{evaluation.prNumber}</span>
        </div>
        {evaluation.violationMessage && (
          <p className="text-2xs text-content-tertiary truncate mt-0.5">{evaluation.violationMessage}</p>
        )}
      </div>
      <code className="text-2xs text-content-tertiary font-mono">{evaluation.sha.slice(0, 7)}</code>
      <Badge variant={evaluation.statusPosted === 'failure' ? 'danger' : 'success'}>
        {evaluation.statusPosted}
      </Badge>
      <span className="text-2xs text-content-tertiary whitespace-nowrap">{relativeTime}</span>
    </Link>
  );
}

function getRelativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function PolicyDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  const { canApprove } = usePermissions();
  const { data: session } = useSession();
  const currentUserId = (session as { user?: { id?: string } })?.user?.id;

  const [policy, setPolicy] = useState<PolicyDetail | null>(null);
  const [evaluations, setEvaluations] = useState<PolicyEvaluation[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('overview');
  const [deleting, setDeleting] = useState(false);
  const [promoting, setPromoting] = useState(false);

  const health = useMemo(() => policy ? computeHealth(policy) : null, [policy]);

  useEffect(() => {
    Promise.all([
      apiClient.getPolicy(id),
      apiClient.getPolicyEvaluations(id),
    ]).then(([p, e]) => {
      setPolicy(p);
      setEvaluations(e);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [id]);

  const handleDelete = async () => {
    setDeleting(true);
    await apiClient.deletePolicy(id);
    router.push('/policies');
  };

  const handlePromote = async () => {
    setPromoting(true);
    try {
      const updated = await apiClient.promotePolicy(id);
      setPolicy({ ...updated, readyToPromote: false } as PolicyDetail);
    } finally {
      setPromoting(false);
    }
  };

  const handleToggle = async () => {
    if (!policy) return;
    const updated = policy.isActive
      ? await apiClient.deactivatePolicy(id)
      : await apiClient.activatePolicy(id);
    setPolicy({ ...updated, readyToPromote: policy.readyToPromote } as PolicyDetail);
  };

  if (loading) {
    return (
      <PageTransition>
        <div className="max-w-4xl mx-auto space-y-4">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-64 rounded-xl" />
        </div>
      </PageTransition>
    );
  }

  if (!policy) {
    return (
      <PageTransition>
        <div className="max-w-4xl mx-auto text-center py-20">
          <p className="text-sm text-content-tertiary">Policy not found</p>
        </div>
      </PageTransition>
    );
  }

  const complianceRate = policy.evaluationCount > 0
    ? Math.round((policy.passCount / policy.evaluationCount) * 100)
    : null;

  const conditions = policy.conditions as unknown as PolicyConditionGroup;

  return (
    <PageTransition>
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/policies">
            <button className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
              <ArrowLeft className="h-4 w-4 text-content-tertiary" />
            </button>
          </Link>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold text-content-primary tracking-tight truncate">{policy.name}</h1>
              <Badge variant="default">{policy.type}</Badge>
              <EnforcementBadge level={policy.enforcementLevel} />
            </div>
            {policy.description && (
              <p className="text-xs text-content-tertiary mt-0.5">{policy.description}</p>
            )}
          </div>
          <button
            onClick={handleToggle}
            className={cn(
              'rounded-full px-3 py-1 text-xs font-medium transition-colors',
              policy.isActive
                ? 'bg-success/10 text-success hover:bg-success/20'
                : 'bg-surface-tertiary text-content-tertiary hover:bg-surface-secondary',
            )}
          >
            {policy.isActive ? 'Active' : 'Paused'}
          </button>
        </div>

        <div className={cn('grid gap-3 mb-6', (policy.errorCount ?? 0) > 0 ? 'grid-cols-4' : 'grid-cols-3')}>
          <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
            <p className="text-2xs text-content-tertiary uppercase tracking-wide">Compliance</p>
            <p className="text-xl font-semibold text-content-primary mt-1">
              {complianceRate !== null ? `${complianceRate}%` : '—'}
            </p>
          </div>
          <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
            <p className="text-2xs text-content-tertiary uppercase tracking-wide">Checks run</p>
            <p className="text-xl font-semibold text-content-primary mt-1">{policy.evaluationCount}</p>
          </div>
          <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
            <p className="text-2xs text-content-tertiary uppercase tracking-wide">Repos</p>
            <p className="text-xl font-semibold text-content-primary mt-1">
              {(policy.repos as string[]).length || 'All'}
            </p>
          </div>
          {(policy.errorCount ?? 0) > 0 && (
            <div className="rounded-xl border border-warning/20 bg-warning/5 p-4">
              <p className="text-2xs text-warning uppercase tracking-wide">Check errors</p>
              <p className="text-xl font-semibold text-warning mt-1">{policy.errorCount}</p>
            </div>
          )}
        </div>

        {health && (() => {
          if (health.level === 'healthy' || health.level === 'paused') return null;

          const errorCount = policy.errorCount ?? 0;
          const isErrorRateIssue = errorCount > 0;

          const bannerConfig = {
            'awaiting': {
              border: 'border-content-tertiary/30',
              bg: 'bg-surface-secondary/50',
              title: 'Awaiting first check',
              description: 'This policy will run the next time a PR is pushed to a connected repo.',
              action: null as { label: string; tab: string } | null,
            },
            'erroring': isErrorRateIssue
              ? {
                  border: 'border-warning/30',
                  bg: 'bg-warning/5',
                  title: 'Check errors detected',
                  description: `${errorCount} evaluation errors — checks were skipped to avoid blocking PRs.`,
                  action: { label: 'View check history', tab: 'evaluations' },
                }
              : {
                  border: 'border-warning/30',
                  bg: 'bg-warning/5',
                  title: 'High failure rate',
                  description: `${policy.failCount} of ${policy.evaluationCount} checks failed.`,
                  action: { label: 'View check history', tab: 'evaluations' },
                },
            'circuit-breaker': {
              border: 'border-warning/30',
              bg: 'bg-warning/5',
              title: 'Temporarily paused',
              description: 'Checks are paused after repeated failures. Will retry automatically.',
              action: { label: 'View check history', tab: 'evaluations' },
            },
          };

          const config = bannerConfig[health.level as keyof typeof bannerConfig];
          if (!config) return null;

          return (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              className={cn('rounded-xl border px-4 py-3 mb-6', config.border, config.bg)}
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-content-primary">{config.title}</p>
                  <p className="text-xs text-content-tertiary mt-0.5">{config.description}</p>
                </div>
                {config.action && (
                  <button
                    onClick={() => setActiveTab(config.action!.tab)}
                    className="text-xs text-accent hover:text-accent-muted transition-colors whitespace-nowrap ml-4"
                  >
                    {config.action.label}
                  </button>
                )}
              </div>
            </motion.div>
          );
        })()}

        {policy.readyToPromote && health && !needsAttention(health) && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-xl border border-accent/30 bg-accent/5 px-4 py-3 mb-6 flex items-center justify-between"
          >
            <div>
              <p className="text-sm font-medium text-content-primary">Ready to promote</p>
              <p className="text-xs text-content-tertiary mt-0.5">
                This policy has been observing for 7+ days with {policy.evaluationCount} checks.
                {complianceRate !== null && ` ${complianceRate}% pass rate.`}
              </p>
            </div>
            <Button size="sm" onClick={handlePromote} disabled={promoting}>
              {promoting ? 'Promoting...' : `Promote to ${policy.enforcementLevel === 'advisory' ? 'Warn' : 'Require'}`}
            </Button>
          </motion.div>
        )}

        {activeTab === 'evaluations' && (
          <div className="mb-2">
            <TransitionHint storageKey="tinyops_term_checks_seen" previousTerm="Evaluations" />
          </div>
        )}
        <Tabs
          tabs={[
            { id: 'overview', label: 'Overview' },
            { id: 'evaluations', label: 'Check history' },
            { id: 'overrides', label: 'Overrides' },
            { id: 'settings', label: 'Settings' },
          ]}
          activeTab={activeTab}
          onTabChange={setActiveTab}
        >
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div>
                <p className="text-xs font-medium text-content-secondary mb-2">Conditions</p>
                <ConditionDisplay conditions={conditions} />
              </div>
              {policy.message && (
                <div>
                  <p className="text-xs font-medium text-content-secondary mb-2">Violation Message</p>
                  <div className="rounded-lg bg-surface-secondary/50 border border-edge px-4 py-3 text-sm text-content-secondary">
                    {policy.message}
                  </div>
                </div>
              )}
              <div>
                <p className="text-xs font-medium text-content-secondary mb-2">Scope</p>
                <div className="flex flex-wrap gap-1.5">
                  {(policy.repos as string[]).length > 0
                    ? (policy.repos as string[]).map((r) => (
                        <Badge key={r} variant="default">{r}</Badge>
                      ))
                    : <span className="text-xs text-content-tertiary">All repositories</span>
                  }
                </div>
              </div>
            </div>
          )}

          {activeTab === 'evaluations' && (
            <div className="space-y-2">
              {evaluations.length === 0 ? (
                <div className="text-center py-12">
                  <Clock className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
                  <p className="text-sm text-content-secondary">No checks yet</p>
                  <p className="text-xs text-content-tertiary mt-1">
                    This policy will run the next time a PR is pushed.
                  </p>
                </div>
              ) : (
                evaluations.map((e) => <EvaluationRow key={e.id} evaluation={e} />)
              )}
            </div>
          )}

          {activeTab === 'overrides' && (
            <OverrideList
              policyId={id}
              canApprove={canApprove}
              currentUserId={currentUserId}
            />
          )}

          {activeTab === 'settings' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-danger/20 p-4">
                <p className="text-sm font-medium text-danger mb-1">Delete Policy</p>
                <p className="text-xs text-content-tertiary mb-3">
                  This will permanently remove this policy and all its check history.
                </p>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={handleDelete}
                  disabled={deleting}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {deleting ? 'Deleting...' : 'Delete Policy'}
                </Button>
              </div>
            </div>
          )}
        </Tabs>
      </div>
    </PageTransition>
  );
}
