'use client';

import { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { motion, AnimatePresence } from 'framer-motion';
import { apiClient, ApiError } from '@/lib/api-client';
import { formatRelative, formatFuture } from '@/lib/format-time';
import { nextRunTime } from '@/lib/rule-sentence';
import { formatPackName } from '@/lib/format-pack';
import {
  ArrowLeft,
  Play,
  Trash2,
  Clock,
  Loader2,
  Pencil,
  Save,
  X,
  Check,
  CheckCircle2,
  XCircle,
  MinusCircle,
  AlertTriangle,
  Eye,
  Webhook,
  RefreshCw,
  Package,
  Zap,
  ArrowUpCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { FullPageError } from '@/components/ui/full-page-error';
import { DegradedModeBanner } from '@/components/webhooks/degraded-mode-banner';
import { InlineError } from '@/components/ui/inline-error';
import { StaleDataBanner } from '@/components/ui/stale-indicator';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { RuleStateControl } from '@/components/rules/rule-state-control';
import { RuleHealthIndicator } from '@/components/rules/rule-health-indicator';
import { EvaluationHistory } from '@/components/rules/evaluation-history';
import { SimulationSummary } from '@/components/rules/simulation-summary';
import { ShadowEmptyState } from '@/components/rules/shadow-empty-state';
import { WebhookUrlDisplay } from '@/components/rules/webhook-url-display';
import { WebhookDeliveryLog } from '@/components/rules/webhook-delivery-log';
import { RateLimitGauge } from '@/components/rules/rate-limit-gauge';
import { RateLimitConfig } from '@/components/rules/rate-limit-config';
import { WebhookPayloadExplorer } from '@/components/rules/webhook-payload-explorer';
import { WebhookListeningIndicator } from '@/components/rules/webhook-listening-indicator';
import { TimeConstraintsEditor } from '@/components/rule-builder/time-constraints-editor';
import { RuleFlowBuilder } from '@/components/rule-builder/rule-flow-builder';
import { Tabs } from '@/components/ui/tabs';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { Avatar } from '@/components/ui/avatar';
import { ApprovalBanner } from '@/components/approvals/approval-banner';
import { ApprovalRetryBanner } from '@/components/approvals/approval-retry-banner';
import { ApprovalModal } from '@/components/approvals/approval-modal';
import { Tooltip } from '@/components/ui/tooltip';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { usePermissions } from '@/hooks/use-permissions';
import { usePoll } from '@/hooks/use-poll';
import { cn } from '@/lib/utils';
import { formatError, formatErrorForUser } from '@/lib/format-error';
import { showErrorToast } from '@/lib/error-toast';
import { parseYamlToState, buildYaml, validateYamlSchema } from '@/lib/rule-yaml';
import type { RuleFormState } from '@/lib/rule-yaml';
import type { RuleMode, RuleResponse, Execution, ExecutionMode } from '@tinyops/shared';
import { safeLocalStorage } from '@/lib/safe-storage';

const CodeEditor = dynamic(() => import('@/components/rule-builder/code-editor').then((m) => ({ default: m.CodeEditor })), { ssr: false });

const statusIcons = {
  success: CheckCircle2,
  failure: XCircle,
  skipped: MinusCircle,
  timeout: AlertTriangle,
};

const statusColors = {
  success: 'text-success',
  failure: 'text-danger',
  skipped: 'text-content-tertiary',
  timeout: 'text-warning',
};

type RuleDetail = RuleResponse;

interface ExecutionRow {
  id: string;
  status: string;
  mode: ExecutionMode;
  durationMs: number;
  startedAt: string;
  conditionResult: boolean | null;
  actionResult: unknown;
  error: string | null;
}

function mapExecutionToRow(e: Execution): ExecutionRow {
  return {
    id: e.id,
    status: e.status,
    mode: e.mode,
    durationMs: e.durationMs ?? 0,
    startedAt: new Date(e.startedAt).toISOString(),
    conditionResult: e.conditionResult ?? null,
    actionResult: e.actionResult ?? null,
    error: e.error ?? null,
  };
}

function formatTimeAgoNullable(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  return formatRelative(dateStr);
}

const checkUnits: Record<string, string> = {
  'pr.age': 'days',
  'pr.age_hours': 'hours',
  'pr.lines_changed': 'lines',
  'repo.open_issues': 'issues',
  'repo.open_prs': 'PRs',
  'channel.member_count': 'members',
};

const operatorLabels: Record<string, string> = {
  gt: 'is greater than',
  lt: 'is less than',
  gte: 'is at least',
  lte: 'is at most',
  eq: 'equals',
  contains: 'contains',
  not_contains: 'does not contain',
  none_match: 'has no files matching',
  any_match: 'has files matching',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
  matches: 'matches',
};

import { describeScheduleGuard } from '@/lib/schedule-utils';
import { logger } from '@/lib/logger';

function describeRule(rule: { triggerType: string; triggerConfig: unknown; conditionConfig: unknown; actionConfig: unknown }): string {
  const parts: string[] = [];

  const trigger = (rule.triggerConfig ?? {}) as Record<string, unknown>;
  if (rule.triggerType === 'poll') {
    parts.push(`Every ${trigger.interval ?? '?'}`);
  } else if (rule.triggerType === 'schedule') {
    parts.push(`On schedule (${trigger.cron ?? '?'})`);
  } else if (rule.triggerType === 'webhook') {
    parts.push(`When ${String(trigger.event ?? 'event').replace(/\./g, ' ')} fires`);
  }

  const cond = rule.conditionConfig as Record<string, unknown> | null;
  if (cond) {
    const check = cond.check as string;
    const op = operatorLabels[cond.operator as string] ?? cond.operator;
    const value = cond.value;
    const unit = checkUnits[check] ?? '';
    const repo = cond.repo ? ` on ${cond.repo}` : '';

    if (cond.operator === 'none_match' || cond.operator === 'any_match') {
      parts.push(`check if ${check} ${op} "${value}"${repo}`);
    } else if (cond.operator === 'is_empty' || cond.operator === 'is_not_empty') {
      parts.push(`check if ${check} ${op}${repo}`);
    } else {
      parts.push(`check if ${check} ${op} ${value}${unit ? ` ${unit}` : ''}${repo}`);
    }
  }

  const action = rule.actionConfig as Record<string, unknown>;
  const method = action.method as string;
  const provider = action.provider as string;
  if (provider === 'github' && method === 'pr_comment') {
    parts.push('then comment on the PR');
  } else if (provider === 'slack' && method === 'send_message') {
    parts.push('then send a Slack message');
  } else if (provider === 'email' && method === 'send') {
    parts.push('then send an email');
  } else {
    parts.push(`then run ${provider}.${method}`);
  }

  return parts.join(', ');
}

export default function RuleDetailPage() {
  return (
    <Suspense fallback={null}>
      <RuleDetailContent />
    </Suspense>
  );
}

function RuleDetailContent() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const ruleId = params.id as string;

  const [rule, setRule] = useState<RuleDetail | null>(null);
  const [executions, setExecutions] = useState<ExecutionRow[]>([]);
  const [executionsError, setExecutionsError] = useState(false);
  const [executionsRetrying, setExecutionsRetrying] = useState(false);
  const [approvalLoaded, setApprovalLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [ruleNotFound, setRuleNotFound] = useState(false);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editYaml, setEditYaml] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [expandedExecId, setExpandedExecId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    message: string;
    steps?: { label: string; status: string; detail?: string }[];
    success?: boolean;
    loading?: boolean;
  } | null>(null);
  const [confidence, setConfidence] = useState<{
    mode: string;
    successCount: number;
    evaluationCount: number;
    requiredRuns: number;
    totalShadowRuns: number;
    failedRuns: number;
    lastShadowRun: string | null;
    readyToGoLive: boolean;
  } | null>(null);
  const [shadowBannerDismissed, setShadowBannerDismissed] = useState(false);
  const [pendingMode, setPendingMode] = useState<RuleMode | null>(null);
  const [showShadowConfirm, setShowShadowConfirm] = useState(false);
  const [showGoLiveConfirm, setShowGoLiveConfirm] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'activity'>('overview');
  const [latestDelivery, setLatestDelivery] = useState<{ requestBody: unknown; receivedAt: string } | null>(null);
  const [deliveryCount, setDeliveryCount] = useState<number | null>(null);
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [testWebhookResult, setTestWebhookResult] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<{
    id: string; status: string; actionType: string; notes?: string | null;
    expiresAt: string; requestedBy: string; createdAt: string;
  } | null>(null);
  const [failedApproval, setFailedApproval] = useState<{
    id: string; status: string; actionType: string;
    retryCount?: number; lastRetryAt?: string | null; lastError?: string | null;
    ruleSnapshot?: { name?: string } | null;
  } | null>(null);
  const [showApprovalModal, setShowApprovalModal] = useState(false);
  const { role, canEditRule, canDeleteRule, canToggleRule, canApprove, canSetRulesLive } = usePermissions();
  const { data: session } = useSession();
  const currentUserId = (session as { user?: { id?: string } })?.user?.id;
  const [showTestConfirm, setShowTestConfirm] = useState(false);
  const [testRunning, setTestRunning] = useState(false);
  const canTestRule = rule && currentUserId
    ? role === 'owner' || role === 'admin' || rule.createdBy === currentUserId
    : false;
  const [editGuard, setEditGuard] = useState({ duringBusinessHours: false, excludeFreezeWindows: false, daysOfWeek: [] as number[] });
  const [editTab, setEditTab] = useState<string>('visual');
  const [editValidationErrors, setEditValidationErrors] = useState<{ line: number; message: string }[]>([]);
  const editValidationTimeoutRef = useRef<NodeJS.Timeout>();

  const handleEditYamlChange = useCallback((value: string) => {
    setEditYaml(value);
    if (editValidationTimeoutRef.current) clearTimeout(editValidationTimeoutRef.current);
    editValidationTimeoutRef.current = setTimeout(() => {
      setEditValidationErrors(validateYamlSchema(value).errors);
    }, 300);
  }, []);

  useEffect(() => {
    return () => { clearTimeout(editValidationTimeoutRef.current); };
  }, []);

  const [visualParseOk, setVisualParseOk] = useState(true);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editTriggerType, setEditTriggerType] = useState('schedule');
  const [editTriggerConfig, setEditTriggerConfig] = useState<Record<string, string>>({});
  const [editCondition, setEditCondition] = useState<RuleFormState['condition']>({ provider: '', check: '', operator: '', value: '' });
  const [editSkipCondition, setEditSkipCondition] = useState(false);
  const [editAction, setEditAction] = useState<RuleFormState['action']>({ provider: '', method: '', params: {} });
  const [editMode, setEditMode] = useState<RuleMode>('live');

  const editTabs = [
    { id: 'visual', label: 'Visual' },
    { id: 'code', label: 'Code' },
  ];

  const editFormState: RuleFormState = {
    name: editName,
    description: editDescription,
    triggerType: editTriggerType,
    triggerConfig: editTriggerConfig,
    condition: editCondition,
    skipCondition: editSkipCondition,
    action: editAction,
    scheduleGuard: editGuard,
  };

  const loadRule = () => {
    setLoading(true);
    setRuleError(null);
    setRuleNotFound(false);
    apiClient.getRule(ruleId)
      .then((ruleData) => {
        const r = ruleData;
        setRule(r);
      })
      .catch((e) => {
        if (e instanceof ApiError && e.code === 'NOT_FOUND') {
          setRuleNotFound(true);
        } else {
          setRuleError(formatErrorForUser(e));
        }
      })
      .finally(() => setLoading(false));

    apiClient.getExecutions({ ruleId, pageSize: 10 })
      .then((execData) => {
        setExecutions((execData.data ?? []).map(mapExecutionToRow));
        setExecutionsError(false);
      })
      .catch(() => setExecutionsError(true));

    apiClient.getPendingApprovalForRule(ruleId)
      .then((approvalData) => {
        setPendingApproval(approvalData as typeof pendingApproval);
        setApprovalLoaded(true);
      })
      .catch(() => {
        setApprovalLoaded(true);
      });

    apiClient.getFailedApprovalForRule(ruleId)
      .then((data) => {
        if (data && 'id' in data) setFailedApproval(data as typeof failedApproval);
      })
      .catch((err) => { logger.error('Failed to load rule detail supplementary data', { err }); });
  };

  useEffect(() => {
    loadRule();
  }, [ruleId]);

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab === 'activity') setActiveTab('activity');
  }, [searchParams]);

  useEffect(() => {
    if (searchParams.get('action') === 'request_approval') {
      setShowApprovalModal(true);
    }
  }, [searchParams]);

  useEffect(() => {
    if (!rule || rule.triggerType !== 'webhook') return;
    if (rule.triggerConfig?.source !== 'generic') return;
    apiClient.getRuleDeliveries(ruleId, 1, 0)
      .then((deliveries) => {
        setDeliveryCount(deliveries.length);
        if (deliveries.length > 0 && deliveries[0].status === 'accepted') {
          setLatestDelivery({ requestBody: deliveries[0].requestBody, receivedAt: deliveries[0].receivedAt });
        }
      })
      .catch((e) => { console.error(e); setDeliveryError(formatErrorForUser(e)); });
  }, [rule, ruleId]);

  const {
    data: pollConfidence,
    isStale: confidenceStale,
    lastSuccessAt: confidenceLastSuccess,
    refresh: refreshConfidence,
    setData: setPollConfidence,
  } = usePoll(
    () => apiClient.getRuleConfidence(ruleId),
    30_000,
    !!ruleId && rule?.mode === 'shadow',
  );

  useEffect(() => {
    if (rule?.mode !== 'shadow') {
      setPollConfidence(null);
    } else if (pollConfidence !== null) {
      setConfidence(pollConfidence);
    }
  }, [rule?.mode, pollConfidence, setPollConfidence]);

  useEffect(() => {
    setShadowBannerDismissed(safeLocalStorage.getItem(`shadow-banner-${ruleId}`) === 'dismissed');
  }, [ruleId]);

  const applyModeChange = async (newMode: RuleMode) => {
    const prevMode = rule?.mode;
    setRule((prev) => prev ? { ...prev, mode: newMode } : prev);
    try {
      const result = await apiClient.setRuleMode(ruleId, newMode);
      if (result.warnings?.length) {
        toast.warning('Schedule temporarily paused', {
          description: 'Rule saved but scheduling could not register. We will retry automatically.',
        });
        setRule((prev) => prev ? { ...prev, mode: newMode, schedulerStatus: result.schedulerStatus } : prev);
      } else {
        toast.success(`Rule set to ${newMode}`);
        setRule((prev) => prev ? { ...prev, mode: newMode, schedulerStatus: 'registered' } : prev);
      }
    } catch (e) {
      setRule((prev) => prev ? { ...prev, mode: (prevMode ?? 'live') as RuleMode } : prev);
      showErrorToast(e);
    }
  };

  const executeTest = async () => {
    setTestRunning(true);
    setShowTestConfirm(false);
    setTestResult({ message: 'Running test...', loading: true });
    try {
      const result = await apiClient.testRule(ruleId) as {
        message: string;
        steps?: { label: string; status: string; detail?: string }[];
        success?: boolean;
      };
      setTestResult(result);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        const formatted = formatError(e);
        setTestResult({
          message: formatted.message,
          success: false,
          steps: [{
            label: 'Permission check',
            status: 'fail',
            detail: formatted.description || 'Contact your team admin for access.',
          }],
        });
      } else {
        setTestResult({ message: (e as Error).message, success: false });
      }
    } finally {
      setTestRunning(false);
    }
  };

  const handleModeChange = (newMode: RuleMode) => {
    if (newMode === 'shadow' && rule?.mode !== 'shadow') {
      setPendingMode(newMode);
      setShowShadowConfirm(true);
      return;
    }
    if (newMode === 'live' && rule?.mode === 'shadow') {
      setPendingMode(newMode);
      setShowGoLiveConfirm(true);
      return;
    }
    applyModeChange(newMode);
  };

  const handleEdit = () => {
    const yamlSrc = rule?.yamlSource ?? '';
    setEditYaml(yamlSrc);
    setSaveError('');
    const guard = rule?.scheduleGuard as Record<string, unknown> | null | undefined;
    setEditGuard({
      duringBusinessHours: !!guard?.duringBusinessHours,
      excludeFreezeWindows: !!guard?.excludeFreezeWindows,
      daysOfWeek: (guard?.daysOfWeek as number[] | undefined) ?? [],
    });
    setEditMode((rule?.mode ?? 'live') as RuleMode);

    const parsed = parseYamlToState(yamlSrc);
    if (parsed.errors.length === 0) {
      const s = parsed.state;
      setEditName(s.name ?? rule?.name ?? '');
      setEditDescription(s.description ?? '');
      setEditTriggerType(s.triggerType ?? 'schedule');
      setEditTriggerConfig(s.triggerConfig ?? {});
      setEditCondition(s.condition ?? { provider: '', check: '', operator: '', value: '' });
      setEditSkipCondition(s.skipCondition ?? !rule?.conditionConfig);
      setEditAction(s.action ?? { provider: '', method: '', params: {} });
      if (s.scheduleGuard) setEditGuard(s.scheduleGuard);
      setVisualParseOk(true);
      setEditTab('visual');
    } else {
      setVisualParseOk(false);
      setEditTab('code');
    }
    setEditing(true);
  };

  const handleVisualSave = async () => {
    setSaving(true);
    setSaveError('');
    try {
      const yamlToSave = buildYaml(editFormState);
      const updated = await apiClient.updateRule(ruleId, yamlToSave);
      if (editMode !== rule?.mode) {
        try { await apiClient.setRuleMode(ruleId, editMode); updated.mode = editMode; } catch { /* acceptable */ }
      }
      setRule(updated);
      setEditing(false);
    } catch (e) {
      setSaveError(formatErrorForUser(e));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError('');
    try {
      const hasGuard = editGuard.duringBusinessHours || editGuard.excludeFreezeWindows || editGuard.daysOfWeek.length > 0;
      let parsed: Record<string, unknown>;
      try {
        const yaml = await import('js-yaml');
        const loaded = yaml.load(editYaml);
        if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
          throw new Error('Invalid YAML: must be a valid rule definition');
        }
        parsed = loaded as Record<string, unknown>;
      } catch (parseErr) {
        setSaveError((parseErr as Error).message || 'Invalid YAML format');
        setSaving(false);
        return;
      }
      if (hasGuard) {
        const guard: Record<string, unknown> = {};
        if (editGuard.duringBusinessHours) guard.during_business_hours = true;
        if (editGuard.excludeFreezeWindows) guard.exclude_freeze_windows = true;
        if (editGuard.daysOfWeek.length > 0) guard.days_of_week = editGuard.daysOfWeek;
        parsed.schedule_guard = guard;
      } else {
        delete parsed.schedule_guard;
      }
      const yaml = await import('js-yaml');
      const yamlToSave = yaml.dump(parsed, { lineWidth: -1, noRefs: true, quotingType: '"' });
      const updated = await apiClient.updateRule(ruleId, yamlToSave);
      setRule(updated);
      setEditing(false);
    } catch (e) {
      setSaveError(formatErrorForUser(e));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    try {
      await apiClient.deleteRule(ruleId);
      router.push('/rules');
    } catch { setShowDeleteConfirm(false); }
  };

  const [retryingScheduler, setRetryingScheduler] = useState(false);
  const [retryResult, setRetryResult] = useState<'idle' | 'success' | 'failed'>('idle');
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []);

  const handleRetryScheduler = async () => {
    if (!rule) return;
    setRetryingScheduler(true);
    setRetryResult('idle');
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    try {
      await apiClient.retryScheduler(rule.id);
      setRetryResult('success');
      loadRule();
      retryTimerRef.current = setTimeout(() => setRetryResult('idle'), 2000);
    } catch (e) {
      setRetryResult('failed');
      console.error('Scheduler retry failed:', e);
      toast.error('Retry failed. Try again or check your rule configuration.');
      retryTimerRef.current = setTimeout(() => setRetryResult('idle'), 3000);
    } finally {
      setRetryingScheduler(false);
    }
  };

  if (loading) return <PageTransition><div className="flex items-center justify-center py-24"><p className="text-sm text-content-tertiary">Loading rule...</p></div></PageTransition>;
  if (ruleNotFound) return <PageTransition><div className="flex items-center justify-center py-24"><p className="text-sm text-content-tertiary">Rule not found</p></div></PageTransition>;
  if (ruleError) return <PageTransition><FullPageError title="Unable to load rule" detail={ruleError} onRetry={loadRule} /></PageTransition>;
  if (!rule) return <PageTransition><div className="flex items-center justify-center py-24"><p className="text-sm text-content-tertiary">Rule not found</p></div></PageTransition>;

  return (
    <PageTransition>
      <div className="max-w-3xl mx-auto">
        <DegradedModeBanner />
        <div className="flex items-center gap-3 mb-8">
          <Link href="/rules">
            <button className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
              <ArrowLeft className="h-4 w-4 text-content-tertiary" />
            </button>
          </Link>
          <div className="flex-1">
            <div className="flex items-center gap-3">
              <h2 className="text-lg font-semibold text-content-primary tracking-tight">{rule.name}</h2>
              <Badge variant={rule.mode === 'live' ? 'accent' : rule.mode === 'shadow' ? 'shadow' : 'default'}>
                {rule.mode === 'live' ? 'Live' : rule.mode === 'shadow' ? 'Watch' : 'Off'}
              </Badge>
              <RuleHealthIndicator
                lastRunAt={rule.lastRunAt}
                lastStatus={rule.lastStatus}
                mode={rule.mode}
                runCount={rule.runCount ?? 0}
                schedulerStatus={rule.schedulerStatus}
                triggerType={rule.triggerType}
              />
            </div>
            {rule.description && (
              <p className="text-xs text-content-tertiary mt-0.5">{rule.description}</p>
            )}
            {(rule.createdBy || rule.updatedBy) && (
              <div className="flex items-center gap-3 mt-1.5">
                {rule.createdBy && (
                  <span className="flex items-center gap-1.5 text-2xs text-content-tertiary">
                    <Avatar size="xs" name={rule.createdBy.slice(0, 2)} />
                    Created by team member
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {canTestRule ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (rule?.mode === 'live') {
                    setShowTestConfirm(true);
                  } else {
                    executeTest();
                  }
                }}
              >
                <Play className="h-3.5 w-3.5" />
                Test Run
              </Button>
            ) : (
              <Tooltip content="Only the rule creator or admins can test this rule" side="top">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled
                  aria-disabled="true"
                >
                  <Play className="h-3.5 w-3.5" />
                  Test Run
                </Button>
              </Tooltip>
            )}
            {canEditRule(rule.createdBy, rule.mode) && (
              <Button variant="secondary" size="sm" onClick={handleEdit}>
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </Button>
            )}
            {canToggleRule(rule.createdBy, rule.mode) && (
              <RuleStateControl
                mode={(rule.mode ?? 'live') as 'disabled' | 'shadow' | 'live'}
                onChange={handleModeChange}
                canSetLive={canSetRulesLive}
              />
            )}
            {canDeleteRule() && (
              <Button variant="danger" size="sm" onClick={() => setShowDeleteConfirm(true)}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
            {canSetRulesLive && rule.mode === 'shadow' && rule.createdBy && rule.createdBy !== currentUserId && (
              <Button size="sm" variant="success" onClick={() => handleModeChange('live')}>
                <Zap className="h-3.5 w-3.5" />
                Activate Rule
              </Button>
            )}
            {!canSetRulesLive && rule.mode === 'shadow' && rule.createdBy === currentUserId && !pendingApproval && (
              <Button variant="secondary" size="sm" onClick={() => setShowApprovalModal(true)}>
                <ArrowUpCircle className="h-3.5 w-3.5" />
                Request Activation
              </Button>
            )}
            {!canSetRulesLive && rule.mode === 'shadow' && rule.createdBy === currentUserId && pendingApproval && (
              <Button variant="ghost" size="sm" disabled>
                <Clock className="h-3.5 w-3.5" />
                Activation Requested
              </Button>
            )}
          </div>
        </div>

        {pendingApproval && (
          <ApprovalBanner
            approval={pendingApproval}
            ruleName={rule.name}
            canApprove={canApprove}
            currentUserId={currentUserId}
            onResolved={() => {
              setPendingApproval(null);
              apiClient.getRule(ruleId).then((r) => setRule(r));
              apiClient.getFailedApprovalForRule(ruleId).then((data) => {
                if (data && 'id' in data) setFailedApproval(data as typeof failedApproval);
              }).catch((err) => { logger.error('Failed to load rule detail supplementary data', { err }); });
            }}
          />
        )}

        {failedApproval && (
          <ApprovalRetryBanner
            approval={failedApproval}
            ruleName={rule.name}
            onResolved={() => {
              setFailedApproval(null);
              apiClient.getRule(ruleId).then((r) => setRule(r));
            }}
          />
        )}

        {!canEditRule(rule.createdBy, rule.mode) && !canDeleteRule() && (
          <div className="rounded-xl border border-accent/15 bg-accent/[0.03] p-4 mb-6" role="status">
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/10 shrink-0">
                <Eye className="h-4 w-4 text-accent" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium text-content-primary">View-only access</p>
                <p className="text-xs text-content-tertiary mt-0.5">
                  {rule.mode === 'live'
                    ? 'This rule is live. Only admins can edit live rules.'
                    : rule.createdBy !== currentUserId
                      ? 'This rule was created by another team member. You can view its configuration and activity.'
                      : 'You don\'t have edit access to this rule right now. Contact your team admin if this is unexpected.'}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setShowApprovalModal(true)}>
                Request Access
              </Button>
            </div>
          </div>
        )}

        {testResult && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-6 rounded-xl border border-edge overflow-hidden"
          >
            <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-edge bg-surface-secondary/50">
              <div className="h-2.5 w-2.5 rounded-full bg-content-tertiary/30" />
              <div className="h-2.5 w-2.5 rounded-full bg-content-tertiary/30" />
              <div className="h-2.5 w-2.5 rounded-full bg-content-tertiary/30" />
              <span className="ml-2 text-2xs text-content-tertiary font-mono">Test Run</span>
              {testResult.success !== undefined && (
                <span className={cn('ml-auto text-2xs font-medium', testResult.success ? 'text-success' : 'text-danger')}>
                  {testResult.success ? 'PASSED' : 'FAILED'}
                </span>
              )}
              {testResult.loading && (
                <span className="ml-auto text-2xs text-accent animate-pulse">RUNNING</span>
              )}
            </div>
            <div className="p-4 bg-surface-primary space-y-2 font-mono text-xs">
              {testResult.loading && (
                <div className="flex items-center gap-2 text-content-tertiary">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Executing rule...</span>
                </div>
              )}
              {testResult.steps?.map((step: Record<string, unknown>, i: number) => {
                const condDetail = step.conditionDetail as { check: string; operator: string; expectedValue: unknown; actualValue: unknown; passed: boolean; matchedItems?: string[] } | undefined;
                const actDetail = step.actionDetail as { provider: string; method: string; summary: string } | undefined;
                return (
                  <div key={i}>
                    <div className="flex items-start gap-2">
                      <span className={cn(
                        'shrink-0 mt-0.5',
                        step.status === 'success' && 'text-success',
                        step.status === 'fail' && 'text-danger',
                        step.status === 'skip' && 'text-warning',
                        step.status === 'info' && 'text-content-tertiary',
                      )}>
                        {step.status === 'success' ? '✓' : step.status === 'fail' ? '✗' : step.status === 'skip' ? '○' : '›'}
                      </span>
                      <div className="flex-1">
                        <span className="text-content-secondary">{String(step.label)}</span>
                        {Boolean(step.detail) && !condDetail && (
                          <p className="text-content-tertiary text-2xs mt-0.5">{String(step.detail)}</p>
                        )}
                      </div>
                    </div>
                    {condDetail && (
                      <div className="ml-5 mt-2 rounded-lg bg-surface-primary border border-edge px-3 py-2.5">
                        <div className="flex items-center justify-between mb-1.5">
                          <code className="text-2xs font-mono text-content-tertiary">{condDetail.check}</code>
                          <Badge variant={condDetail.passed ? 'success' : 'default'}>
                            {condDetail.passed ? 'Passed' : 'Failed'}
                          </Badge>
                        </div>
                        <div className="flex items-baseline gap-2">
                          <span className={cn('text-lg font-mono font-semibold', condDetail.passed ? 'text-success' : 'text-content-primary')}>
                            {JSON.stringify(condDetail.actualValue)}
                          </span>
                          <span className="text-xs text-content-tertiary">
                            {operatorLabels[condDetail.operator] ?? condDetail.operator}
                          </span>
                          <span className="text-sm font-mono text-content-secondary">
                            {JSON.stringify(condDetail.expectedValue)}
                          </span>
                        </div>
                        {condDetail.matchedItems && condDetail.matchedItems.length > 0 && (
                          <div className="rounded-md bg-surface-secondary/50 p-2 mt-2 space-y-0.5">
                            <code className="text-2xs font-mono text-content-tertiary block mb-1">
                              Pattern: {JSON.stringify(condDetail.expectedValue)}
                            </code>
                            <span className="text-2xs text-content-tertiary">
                              {condDetail.passed ? 'Matched' : 'Unexpected matches'} ({condDetail.matchedItems.length}):
                            </span>
                            {condDetail.matchedItems.slice(0, 10).map((item, idx) => (
                              <div key={idx} className="flex items-center gap-1.5 text-2xs font-mono">
                                <span className={condDetail.passed ? 'text-success' : 'text-danger'}>
                                  {condDetail.passed ? '✓' : '✗'}
                                </span>
                                <span className="text-content-secondary">{item}</span>
                              </div>
                            ))}
                            {condDetail.matchedItems.length > 10 && (
                              <span className="text-2xs text-content-tertiary block mt-1">
                                +{condDetail.matchedItems.length - 10} more
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {actDetail && (
                      <p className="ml-5 text-2xs text-content-tertiary mt-1">{actDetail.summary}</p>
                    )}
                  </div>
                );
              })}
              {!testResult.loading && !testResult.steps && (
                <p className="text-content-tertiary">{testResult.message}</p>
              )}
            </div>
          </motion.div>
        )}

        {rule.mode === 'live' && rule.runCount === 0 && !shadowBannerDismissed && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-6 rounded-xl border border-purple-500/20 bg-purple-500/5 px-5 py-4 flex items-center justify-between"
          >
            <div>
              <p className="text-sm text-content-primary">Tip: Use Watch mode to verify this rule works correctly before it executes real actions.</p>
            </div>
            <div className="flex items-center gap-2 shrink-0 ml-4">
              <Button
                variant="ghost"
                size="sm"
                className="text-purple-300 hover:text-purple-200"
                onClick={() => handleModeChange('shadow')}
              >
                Try Watch
              </Button>
              <button
                onClick={() => { safeLocalStorage.setItem(`shadow-banner-${ruleId}`, 'dismissed'); setShadowBannerDismissed(true); }}
                className="text-content-tertiary hover:text-content-secondary p-1"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </motion.div>
        )}

        {rule.mode === 'shadow' && (
          <StaleDataBanner
            visible={confidenceStale}
            onRetry={refreshConfidence}
            context="Confidence score"
            lastSuccessAt={confidenceLastSuccess}
          />
        )}

        {rule.mode === 'shadow' && confidence && (
          <SimulationSummary
            confidence={confidence}
            onGoLive={() => handleModeChange('live')}
          />
        )}

        {rule.mode === 'shadow' && !confidence && !confidenceStale && (
          <ShadowEmptyState />
        )}

        {rule.triggerType !== 'webhook' && rule.schedulerStatus === 'registration_failed' && (
          <div className="flex items-center justify-between rounded-xl bg-danger/10 border border-danger/20 px-4 py-3 text-sm text-danger mb-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" />
              <span>This rule could not be activated. It will retry automatically within a few minutes.</span>
            </div>
            <Button
              size="sm"
              variant={retryResult === 'failed' ? 'danger' : retryResult === 'success' ? 'success' : 'ghost'}
              onClick={handleRetryScheduler}
              disabled={retryingScheduler}
              className={retryResult === 'idle' ? 'text-danger hover:bg-danger/10' : undefined}
            >
              {retryingScheduler && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
              {retryResult === 'success' && <Check className="h-3.5 w-3.5 mr-1" />}
              {retryResult === 'failed' && <X className="h-3.5 w-3.5 mr-1" />}
              {!retryingScheduler && retryResult === 'idle' && <RefreshCw className="h-3.5 w-3.5 mr-1" />}
              {retryingScheduler ? 'Retrying...' : retryResult === 'success' ? 'Retried' : retryResult === 'failed' ? 'Failed' : 'Retry'}
            </Button>
          </div>
        )}

        {rule.triggerType !== 'webhook' && rule.schedulerStatus === 'pending_registration' && (
          <div className="flex items-center gap-2 rounded-xl bg-warning/10 border border-warning/20 px-4 py-3 text-sm text-warning mb-4">
            <Clock className="h-4 w-4 animate-pulse" />
            Activating this rule...
          </div>
        )}

        {rule.packId && (
          <div className="flex items-center gap-2 rounded-xl bg-accent/5 border border-accent/10 px-4 py-3 text-sm text-content-secondary mb-4">
            <Package className="h-4 w-4 text-accent" />
            <span>
              Part of <span className="font-medium text-content-primary">{formatPackName(rule.packId)}</span> pack.
              Your edits are preserved — pack updates won&apos;t overwrite custom changes.
            </span>
          </div>
        )}

        {rule.triggerType === 'webhook' && rule.triggerConfig?.source === 'generic' && rule.webhookSecret && (
          <WebhookUrlDisplay
            ruleId={rule.id}
            webhookSecret={rule.webhookSecret}
            hmacSecret={rule.hmacSecret}
            previousSecretExpiresAt={rule.previousSecretExpiresAt}
            onSecretRotated={(newSecret) => setRule((r) => r ? { ...r, webhookSecret: newSecret } : r)}
          />
        )}

        {rule.triggerType === 'webhook' && rule.triggerConfig?.source === 'generic' && (
          <div className="mb-6">
            <div
              role="tablist"
              aria-label="Rule sections"
              className="flex items-center gap-1 rounded-lg bg-surface-secondary/50 border border-edge p-1 w-fit"
            >
              {(['overview', 'activity'] as const).map((tab) => (
                <button
                  key={tab}
                  role="tab"
                  id={`tab-${tab}`}
                  aria-selected={activeTab === tab}
                  aria-controls={`tabpanel-${tab}`}
                  tabIndex={activeTab === tab ? 0 : -1}
                  onClick={() => setActiveTab(tab)}
                  className={cn(
                    'relative rounded-md px-4 py-1.5 text-xs font-medium transition-colors duration-150',
                    activeTab === tab ? 'text-content-primary' : 'text-content-tertiary hover:text-content-secondary',
                  )}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight') { setActiveTab(tab === 'overview' ? 'activity' : 'overview'); }
                    else if (e.key === 'ArrowLeft') { setActiveTab(tab === 'activity' ? 'overview' : 'activity'); }
                  }}
                >
                  {activeTab === tab && (
                    <motion.div
                      layoutId="rule-tab-indicator"
                      className="absolute inset-0 rounded-md bg-surface-primary border border-edge shadow-sm"
                      transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
                    />
                  )}
                  <span className="relative z-10 capitalize">{tab}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {rule.triggerType === 'webhook' && rule.triggerConfig?.source === 'generic' && activeTab === 'activity' ? (
          <div role="tabpanel" id="tabpanel-activity" aria-labelledby="tab-activity" className="space-y-8">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-content-primary">Webhook Activity</h3>
              <Button
                variant="secondary"
                size="sm"
                disabled={testingWebhook}
                onClick={async () => {
                  setTestingWebhook(true);
                  setTestWebhookResult(null);
                  try {
                    await apiClient.testWebhook(rule.id);
                    setTestWebhookResult('success');
                    setDeliveryCount((c) => (c ?? 0) + 1);
                  } catch {
                    setTestWebhookResult('error');
                  } finally {
                    setTestingWebhook(false);
                  }
                }}
              >
                {testingWebhook ? (
                  <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Sending...</>
                ) : (
                  <><Webhook className="h-3.5 w-3.5" /> Send Test Webhook</>
                )}
              </Button>
            </div>

            {testWebhookResult === 'success' && (
              <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="rounded-lg border border-success/30 bg-success/5 px-4 py-3">
                <p className="text-xs text-success">Test webhook sent! Check the delivery log below for results.</p>
              </motion.div>
            )}
            {testWebhookResult === 'error' && (
              <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="rounded-lg border border-danger/30 bg-danger/5 px-4 py-3">
                <p className="text-xs text-danger">Failed to send test webhook. Check that the rule is enabled.</p>
              </motion.div>
            )}

            {deliveryError && (
              <InlineError message="Unable to load deliveries" className="py-6" onRetry={() => {
                setDeliveryError(null);
                apiClient.getRuleDeliveries(ruleId, 1, 0)
                  .then((deliveries) => {
                    setDeliveryCount(deliveries.length);
                    if (deliveries.length > 0 && deliveries[0].status === 'accepted') {
                      setLatestDelivery({ requestBody: deliveries[0].requestBody, receivedAt: deliveries[0].receivedAt });
                    }
                  })
                  .catch((e) => { console.error(e); setDeliveryError(formatErrorForUser(e)); });
              }} />
            )}

            {!deliveryError && deliveryCount === 0 && rule.webhookSecret && (
              <WebhookListeningIndicator
                ruleId={rule.id}
                webhookSecret={rule.webhookSecret}
                onFirstDelivery={(payload) => {
                  setDeliveryCount(1);
                  setLatestDelivery({ requestBody: payload, receivedAt: new Date().toISOString() });
                }}
              />
            )}

            {latestDelivery && (
              <WebhookPayloadExplorer payload={latestDelivery.requestBody} receivedAt={latestDelivery.receivedAt} />
            )}

            <RateLimitConfig
              ruleId={rule.id}
              currentLimit={rule.webhookRateLimit ?? null}
              planDefault={60}
              planMax={300}
            />
            <RateLimitGauge ruleId={rule.id} />
            <WebhookDeliveryLog ruleId={rule.id} />
          </div>
        ) : (
          <div role={rule.triggerType === 'webhook' && rule.triggerConfig?.source === 'generic' ? 'tabpanel' : undefined} id={rule.triggerType === 'webhook' && rule.triggerConfig?.source === 'generic' ? 'tabpanel-overview' : undefined} aria-labelledby={rule.triggerType === 'webhook' && rule.triggerConfig?.source === 'generic' ? 'tab-overview' : undefined}>

        <div className="grid grid-cols-3 gap-4 mb-8">
          <div className="rounded-xl border border-edge p-4 bg-surface-secondary/30">
            <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-1">Trigger</p>
            <p className="text-sm text-content-primary font-medium capitalize">{rule.triggerType}</p>
            <p className="text-xs text-content-tertiary font-mono mt-0.5">{rule.triggerConfig?.cron ?? rule.triggerConfig?.interval ?? rule.triggerConfig?.event ?? ''}</p>
            {rule.triggerType === 'schedule' && rule.triggerConfig?.cron && (
              <p className="text-xs text-content-tertiary mt-1">Next run: {formatFuture(nextRunTime(rule.triggerConfig.cron))}</p>
            )}
            {rule.triggerType === 'schedule' && rule.lastScheduledAt && (
              <p className="text-xs text-content-tertiary mt-0.5">Last scheduled: {formatRelative(rule.lastScheduledAt)}</p>
            )}
          </div>
          <div className="rounded-xl border border-edge p-4 bg-surface-secondary/30">
            <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-1">Total Runs</p>
            <p className="text-sm text-content-primary font-medium font-mono">{rule.runCount}</p>
            <p className="text-xs text-content-tertiary mt-0.5">Last: {formatTimeAgoNullable(rule.lastRunAt)}</p>
          </div>
          <div className="rounded-xl border border-edge p-4 bg-surface-secondary/30">
            <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-1">Last Status</p>
            <Badge variant={rule.lastStatus === 'success' ? 'success' : 'danger'}>
              {rule.lastStatus}
            </Badge>
          </div>
        </div>

        {rule.conditionConfig && (
          <div className="rounded-xl border border-edge bg-surface-secondary/30 p-5 mb-8">
            <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-3">Rule Summary</p>
            <p className="text-sm text-content-secondary leading-relaxed">
              {describeRule(rule)}
            </p>
            {rule.scheduleGuard && (
              <p className="text-xs text-accent mt-2 flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                {describeScheduleGuard(rule.scheduleGuard)}
              </p>
            )}
          </div>
        )}

        {editing ? (
          <div className="rounded-xl border border-edge overflow-hidden bg-surface-secondary/30 mb-8">
            <div className="flex items-center justify-between px-5 py-3 border-b border-edge">
              <div className="flex items-center gap-3">
                <span className="text-xs font-medium text-content-secondary">Edit Rule</span>
                {visualParseOk && (
                  <Tabs
                    tabs={editTabs}
                    activeTab={editTab}
                    onTabChange={setEditTab}
                    ariaLabel="Edit mode"
                    layoutId="edit-tab-indicator"
                  >
                    <span />
                  </Tabs>
                )}
                {!visualParseOk && (
                  <span className="text-2xs text-content-tertiary">Visual editing unavailable — advanced YAML detected</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => { setEditing(false); setSaveError(''); }}>
                  <X className="h-3.5 w-3.5" /> Cancel
                </Button>
                <Button size="sm" onClick={editTab === 'visual' ? handleVisualSave : handleSave} disabled={saving}>
                  <Save className="h-3.5 w-3.5" /> {saving ? 'Saving...' : 'Save'}
                </Button>
              </div>
            </div>

            {editTab === 'visual' && visualParseOk ? (
              <div className="p-5">
                <RuleFlowBuilder
                  name={editName}
                  onNameChange={setEditName}
                  description={editDescription}
                  onDescriptionChange={setEditDescription}
                  triggerType={editTriggerType}
                  triggerConfig={editTriggerConfig}
                  onTriggerChange={(type, config) => { setEditTriggerType(type); setEditTriggerConfig(config); }}
                  condition={editCondition}
                  onConditionChange={setEditCondition}
                  skipCondition={editSkipCondition}
                  onSkipCondition={() => setEditSkipCondition(true)}
                  action={editAction}
                  onActionChange={setEditAction}
                  scheduleGuard={editGuard}
                  onScheduleGuardChange={setEditGuard}
                  mode={editMode}
                  onModeChange={setEditMode}
                  formState={editFormState}
                  isSubmitting={saving}
                  error={saveError}
                  submitLabel="Save Changes"
                  onSubmit={handleVisualSave}
                  onCancel={() => { setEditing(false); setSaveError(''); }}
                />
              </div>
            ) : (
              <div className="p-2">
                <div className="px-3 pb-3">
                  <TimeConstraintsEditor value={editGuard} onChange={setEditGuard} />
                </div>
                <CodeEditor
                  value={editYaml}
                  onChange={handleEditYamlChange}
                  validationErrors={editValidationErrors}
                />
                {saveError && (
                  <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-xs text-danger mt-2 px-1">
                    {saveError}
                  </motion.p>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-edge overflow-hidden bg-surface-secondary/30 mb-8">
            <div className="flex items-center justify-between px-5 py-3 border-b border-edge">
              <span className="text-xs font-medium text-content-secondary">YAML Definition</span>
            </div>
            <pre className="p-5 text-sm font-mono text-content-secondary leading-relaxed overflow-x-auto">
              {rule.yamlSource}
            </pre>
          </div>
        )}

        <div>
          <h3 className="text-sm font-medium text-content-primary mb-4">Recent Executions</h3>
          <InlineError
            visible={executionsError}
            compact
            message="Couldn't load recent executions"
            retrying={executionsRetrying}
            onRetry={() => {
              setExecutionsRetrying(true);
              apiClient.getExecutions({ ruleId, pageSize: 10 })
                .then((execData) => {
                  setExecutions((execData.data ?? []).map(mapExecutionToRow));
                  setExecutionsError(false);
                })
                .catch(() => setExecutionsError(true))
                .finally(() => setExecutionsRetrying(false));
            }}
          />
          <div className="rounded-xl border border-edge overflow-hidden">
            <StaggerList>
              {executions.map((exec) => {
                const isShadow = exec.mode === 'shadow';
                const StatusIcon = isShadow ? Eye : statusIcons[exec.status as keyof typeof statusIcons];
                const isExpanded = expandedExecId === exec.id;
                const actionData = exec.actionResult as { success?: boolean; shadow?: boolean; data?: Record<string, unknown>; wouldExecute?: { provider: string; method: string } } | null;
                const issueData = actionData?.data as { number?: number; html_url?: string; title?: string } | undefined;
                const hasIssueLink = !isShadow && (issueData?.number || issueData?.html_url);

                return (
                  <StaggerItem key={exec.id}>
                    <div className={cn(
                      'border-b border-edge last:border-0 transition-colors',
                      isExpanded && 'bg-surface-secondary/30',
                      isShadow && 'bg-[rgb(88_60_130_/_0.08)]',
                    )}>
                      <button
                        onClick={() => setExpandedExecId(isExpanded ? null : exec.id)}
                        className="w-full flex items-center gap-4 px-5 py-3 hover:bg-surface-secondary/20 transition-colors cursor-pointer"
                      >
                        <StatusIcon className={cn('h-4 w-4 shrink-0', isShadow ? 'text-purple-300' : statusColors[exec.status as keyof typeof statusColors])} />
                        {isShadow ? (
                          <Badge variant="shadow">watch</Badge>
                        ) : (
                          <Badge variant={exec.status === 'success' ? 'success' : exec.status === 'failure' ? 'danger' : exec.status === 'timeout' ? 'warning' : 'default'}>
                            {exec.status}
                          </Badge>
                        )}
                        <span className="text-xs text-content-tertiary">{exec.durationMs}ms</span>
                        <span className="text-xs text-content-tertiary ml-auto flex items-center gap-1.5">
                          <Clock className="h-3 w-3" />
                          {formatTimeAgoNullable(exec.startedAt)}
                        </span>
                        <motion.div
                          animate={{ rotate: isExpanded ? 180 : 0 }}
                          transition={{ duration: 0.2 }}
                        >
                          <ArrowLeft className="h-3.5 w-3.5 text-content-tertiary -rotate-90" />
                        </motion.div>
                      </button>
                      <AnimatePresence>
                        {isExpanded && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.2 }}
                            className="overflow-hidden"
                          >
                            <div className="px-5 pb-4 space-y-3">
                              {exec.conditionResult !== null && (
                                <div className="rounded-lg bg-surface-primary p-3 border border-edge">
                                  <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-1.5">Condition</p>
                                  <Badge variant={exec.conditionResult ? 'success' : 'default'}>
                                    {exec.conditionResult ? 'Passed' : 'Failed'}
                                  </Badge>
                                </div>
                              )}

                              {isShadow && actionData?.wouldExecute && (
                                <div className="rounded-lg bg-purple-500/5 p-3 border border-purple-500/20">
                                  <p className="text-2xs text-purple-300 uppercase tracking-wider mb-1.5">Would have executed</p>
                                  <p className="text-sm text-content-primary font-medium">
                                    {actionData.wouldExecute.provider}.{actionData.wouldExecute.method}
                                  </p>
                                  <p className="text-xs text-purple-300 mt-1">Simulated — not actually sent</p>
                                </div>
                              )}

                              {!isShadow && exec.status === 'success' && actionData && (
                                <div className="rounded-lg bg-surface-primary p-3 border border-edge">
                                  <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-1.5">Action Result</p>
                                  {hasIssueLink ? (
                                    <div className="space-y-2">
                                      <div className="flex items-center gap-2">
                                        <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                                        <span className="text-sm text-content-primary font-medium">
                                          Issue #{issueData?.number} created
                                        </span>
                                      </div>
                                      {issueData?.title && (
                                        <p className="text-xs text-content-secondary">{issueData.title}</p>
                                      )}
                                      {issueData?.html_url && (
                                        <a
                                          href={issueData.html_url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1.5 text-xs text-accent hover:underline"
                                        >
                                          View on GitHub →
                                        </a>
                                      )}
                                    </div>
                                  ) : (
                                    <pre className="text-xs font-mono text-content-secondary leading-relaxed">
                                      {JSON.stringify(exec.actionResult, null, 2)}
                                    </pre>
                                  )}
                                </div>
                              )}

                              {exec.error && (
                                <div className="rounded-lg bg-danger/5 p-3 border border-danger/20">
                                  <p className="text-2xs text-danger uppercase tracking-wider mb-1.5">Error</p>
                                  <p className="text-xs text-danger/80 font-mono">{exec.error}</p>
                                </div>
                              )}

                              {exec.error?.includes('requires a channel parameter') && (
                                <div className="rounded-lg bg-warning/5 border border-warning/20 px-3 py-2 mt-2">
                                  <p className="text-xs text-content-secondary">
                                    This rule needs attention: the <code className="text-2xs bg-surface-tertiary px-1 rounded">channel.member_count</code> check now requires a specific channel ID.{' '}
                                    <a href="/rules/new" className="text-accent hover:underline">Create updated rule</a>
                                  </p>
                                </div>
                              )}

                              {exec.error?.includes('not yet available for Supabase') && (
                                <div className="rounded-lg bg-warning/5 border border-warning/20 px-3 py-2 mt-2">
                                  <p className="text-xs text-content-secondary">
                                    This check is no longer available. It will return in a future update with Supabase Management API support.{' '}
                                    <a href="/rules/new" className="text-accent hover:underline">Create updated rule</a>
                                  </p>
                                </div>
                              )}

                              {exec.status === 'success' && !actionData && !exec.error && (
                                <div className="rounded-lg bg-surface-primary p-3 border border-edge">
                                  <p className="text-xs text-content-tertiary">No action details recorded for this execution.</p>
                                </div>
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </StaggerItem>
                );
              })}
            </StaggerList>
          </div>
        </div>

        </div>
        )}

        <div className="mt-8">
          <EvaluationHistory ruleId={rule.id} triggerType={rule.triggerType} />
        </div>

        <ConfirmationModal
          open={showTestConfirm}
          onConfirm={executeTest}
          onCancel={() => setShowTestConfirm(false)}
          title="Run a live test?"
          description={`This will execute the rule's action for real${rule?.actionConfig?.provider ? ` (${rule.actionConfig.provider})` : ''}. The test will be recorded in the activity log.`}
          confirmLabel="Run Test"
          confirmingLabel="Running..."
          confirming={testRunning}
          variant="warning"
          icon={<AlertTriangle className="h-5 w-5 text-warning" />}
          subtext={null}
        />

        {showDeleteConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setShowDeleteConfirm(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
              className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-semibold text-content-primary mb-2">Delete rule?</h3>
              <p className="text-xs text-content-tertiary mb-6">
                This will permanently delete &ldquo;{rule.name}&rdquo; and all its execution history. This action cannot be undone.
              </p>
              <div className="flex items-center justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setShowDeleteConfirm(false)}>
                  Cancel
                </Button>
                <Button variant="danger" size="sm" onClick={handleDelete}>
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}

        {showShadowConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setShowShadowConfirm(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
              className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-semibold text-content-primary mb-2">Enable Watch Mode?</h3>
              <p className="text-xs text-content-tertiary mb-4 leading-relaxed">
                Your rule will evaluate conditions on its normal schedule but won&apos;t execute any actions (no Slack messages, GitHub issues, etc.).
              </p>
              <p className="text-xs text-content-tertiary mb-6 leading-relaxed">
                Watch runs count toward your daily execution limit.
                {rule?.triggerType === 'webhook' && ' This rule will evaluate next time the webhook fires. You can trigger a test event from your provider to see results sooner.'}
              </p>
              <div className="flex items-center justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setShowShadowConfirm(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  className="bg-purple-500/20 text-purple-300 hover:bg-purple-500/30"
                  onClick={() => { setShowShadowConfirm(false); if (pendingMode) applyModeChange(pendingMode); }}
                >
                  Enable Watch
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}

        {showGoLiveConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setShowGoLiveConfirm(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
              className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-semibold text-content-primary mb-2">Go Live?</h3>
              <p className="text-xs text-content-tertiary mb-6 leading-relaxed">
                {confidence && confidence.totalShadowRuns > 0
                  ? `Based on watch data, this rule fires ~${Math.round((confidence.successCount / Math.max(confidence.totalShadowRuns, 1)) * confidence.totalShadowRuns)} times per watch period. `
                  : ''}
                Going live will execute real actions (Slack messages, GitHub issues, etc.).
              </p>
              <div className="flex items-center justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setShowGoLiveConfirm(false)}>
                  Keep Monitoring
                </Button>
                <Button
                  size="sm"
                  className="bg-success hover:bg-success/90 text-white"
                  onClick={() => { setShowGoLiveConfirm(false); if (pendingMode) applyModeChange(pendingMode); }}
                >
                  Go Live
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
        <ApprovalModal
          open={showApprovalModal}
          onClose={() => setShowApprovalModal(false)}
          ruleId={ruleId}
          ruleName={rule.name}
          actionType="edit_others_rule"
        />
      </div>
    </PageTransition>
  );
}
