'use client';

import { Suspense, useState, useEffect, useRef, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Check, X, Play } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { InlineError } from '@/components/ui/inline-error';
import { SectionErrorBoundary } from '@/components/ui/section-error-boundary';
import { PageTransition } from '@/components/ui/motion';
import { PolicyTypePicker } from '@/components/policy-builder/policy-type-picker';
import { ClauseBuilder } from '@/components/policy-builder/clause-builder';
import { EnforcementPicker } from '@/components/policy-builder/enforcement-picker';
import { ScopePicker } from '@/components/policy-builder/scope-picker';
import { PolicyCard } from '@/components/policies/policy-card';
import { computeHealth } from '@/lib/policy-health';
import { generatePolicyPreview } from '@/lib/policy-preview';
import { apiClient, ApiError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { generatePolicyName } from '@tinyops/shared';
import type { PolicyTemplate, Policy, DryRunResult, Operator, EnforcementLevel } from '@tinyops/shared';
import { ConditionBreakdown } from '@/components/policies/simulation-panel';

const steps = [
  { id: 1, label: 'Type', description: 'What kind of policy?' },
  { id: 2, label: 'Conditions', description: 'What should be checked?' },
  { id: 3, label: 'Enforcement', description: 'What happens when a PR fails?' },
  { id: 4, label: 'Scope', description: 'Where does it apply?' },
];

const FIELD_LABELS: Record<string, string> = {
  name: 'Policy name', type: 'Policy type', enforcementLevel: 'Enforcement level',
  'conditions.logic': 'Condition logic', message: 'Violation message',
};

function humanizeFieldPath(path: string): string {
  if (path === '_root') return 'Policy';
  if (FIELD_LABELS[path]) return FIELD_LABELS[path];
  const condMatch = path.match(/^conditions\.conditions\.(\d+)\.(.+)$/);
  if (condMatch) return `Condition ${Number(condMatch[1]) + 1} — ${condMatch[2]}`;
  const repoMatch = path.match(/^repos\.(\d+)$/);
  if (repoMatch) return `Repository ${Number(repoMatch[1]) + 1}`;
  return path;
}

function PostCreationResultRow({
  result,
  enforcementLevel,
}: {
  result: DryRunResult['results'][number];
  enforcementLevel: EnforcementLevel;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <button
      type="button"
      onClick={() => !result.passed && setExpanded(!expanded)}
      className={cn(
        'w-full text-left flex flex-col rounded-lg border px-3 py-2 text-xs transition-colors',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1',
        result.passed ? 'border-edge' : 'border-danger/30 hover:bg-danger/[0.02]',
      )}
    >
      <div className="flex items-center gap-2">
        {result.passed ? <Check className="h-3 w-3 text-success shrink-0" /> : <X className="h-3 w-3 text-danger shrink-0" />}
        <span className="text-content-primary truncate">{result.repo}</span>
        <span className="text-content-tertiary">#{result.prNumber}</span>
        <span className="ml-auto shrink-0">
          {!result.passed && enforcementLevel === 'block' && (
            <span className="text-2xs text-danger bg-danger/10 rounded-full px-1.5 py-0.5">would block merge</span>
          )}
          {result.wouldHaveBlocked && (
            <span className="text-2xs text-warning bg-warning/10 rounded-full px-1.5 py-0.5">would block</span>
          )}
        </span>
      </div>
      {expanded && !result.passed && (
        <ConditionBreakdown conditions={result.conditionResults} />
      )}
    </button>
  );
}

function NewPolicySkeleton() {
  return (
    <div className="max-w-2xl mx-auto py-8 px-4">
      <div className="h-8 w-48 rounded-lg bg-surface-tertiary animate-pulse mb-6" />
      <div className="h-4 w-64 rounded bg-surface-tertiary animate-pulse mb-4" />
      <div className="flex items-center gap-2 mb-8">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-full bg-surface-tertiary animate-pulse" />
            <div className="h-3 w-12 rounded bg-surface-tertiary animate-pulse hidden sm:block" />
            {i < 4 && <div className="h-px w-8 bg-surface-tertiary" />}
          </div>
        ))}
      </div>
      <div className="h-64 w-full rounded-xl bg-surface-tertiary animate-pulse" />
    </div>
  );
}

export default function NewPolicyPage() {
  return (
    <Suspense fallback={<NewPolicySkeleton />}>
      <NewPolicyContent />
    </Suspense>
  );
}

function NewPolicyContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const prefersReducedMotion = useReducedMotion();

  const [step, setStep] = useState(1);
  const [templates, setTemplates] = useState<PolicyTemplate[]>([]);
  const [templateBanner, setTemplateBanner] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [policyType, setPolicyType] = useState('pr');
  const [logic, setLogic] = useState<'and' | 'or'>('and');
  const [conditions, setConditions] = useState([{ provider: 'github', check: '', operator: '', value: '' }]);
  const [enforcementLevel, setEnforcementLevel] = useState('advisory');
  const [message, setMessage] = useState('');
  const [repos, setRepos] = useState<string[]>([]);
  const [templateId, setTemplateId] = useState<string | undefined>();
  const [dataUnavailableBehavior, setDataUnavailableBehavior] = useState<'fail_closed' | 'skip' | 'fail_open'>('fail_closed');

  const [nameManuallyEdited, setNameManuallyEdited] = useState(false);
  const [wasAutoGenerated, setWasAutoGenerated] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string> | null>(null);
  const [conditionWarnings, setConditionWarnings] = useState<string[]>([]);
  const [nameError, setNameError] = useState('');
  const [showHint, setShowHint] = useState('');
  const hintTimeoutRef = useRef<NodeJS.Timeout>();
  const errorRef = useRef<HTMLDivElement>(null);

  // Post-creation state (step 5)
  const [createdPolicy, setCreatedPolicy] = useState<Policy | null>(null);
  const [dryRunning, setDryRunning] = useState(false);
  const [dryRunResults, setDryRunResults] = useState<DryRunResult | null>(null);

  useEffect(() => () => clearTimeout(hintTimeoutRef.current), []);
  useEffect(() => { setShowHint(''); clearTimeout(hintTimeoutRef.current); }, [step]);

  // Load templates
  const [templateError, setTemplateError] = useState(false);
  const [templateRetrying, setTemplateRetrying] = useState(false);
  const [templateMissing, setTemplateMissing] = useState(false);

  useEffect(() => {
    apiClient.getPolicyTemplates()
      .then((t) => { setTemplates(t); setTemplateError(false); })
      .catch(() => setTemplateError(true));
  }, []);

  // Template pre-fill from URL
  useEffect(() => {
    const templateIdParam = searchParams.get('template');
    if (!templateIdParam || templates.length === 0) return;
    const t = templates.find((tp) => tp.id === templateIdParam);
    if (t) {
      handleSelectTemplate(t);
    } else {
      setTemplateMissing(true);
      router.replace('/policies/new', { scroll: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, templates]);

  // Condition validation
  useEffect(() => {
    const validConditions = conditions.filter((c) => c.provider && c.check);
    if (validConditions.length === 0) { setConditionWarnings([]); return; }
    const timeout = setTimeout(() => {
      apiClient.validatePolicyConditions({
        logic,
        conditions: validConditions.map((c) => ({ provider: c.provider, check: c.check })),
      }).then((r) => setConditionWarnings(r.warnings)).catch(() => setConditionWarnings([]));
    }, 500);
    return () => clearTimeout(timeout);
  }, [conditions, logic]);

  // Auto-generate name
  useEffect(() => {
    if (step !== 4) return;
    if (nameManuallyEdited) return;
    if (templateId && !wasAutoGenerated) return;
    const generated = generatePolicyName(
      conditions.filter((c) => c.provider && c.check && c.operator),
      logic,
    );
    if (generated) { setName(generated); setWasAutoGenerated(true); }
  }, [step, conditions, logic, nameManuallyEdited, templateId, wasAutoGenerated]);

  const handleSelectTemplate = (template: PolicyTemplate) => {
    setPolicyType(template.type);
    setLogic(template.conditions.logic);
    setConditions(
      template.conditions.conditions.map((c) => ({
        provider: c.provider, check: c.check, operator: c.operator, value: String(c.value ?? ''),
      })),
    );
    setDataUnavailableBehavior(template.conditions.dataUnavailableBehavior ?? 'fail_closed');
    setMessage(template.message);
    setName(template.name);
    setTemplateId(template.id);
    setRepos([]);
    setTemplateBanner(`Pre-filled from "${template.name}". Review conditions, then choose enforcement on the next step.`);
    setStep(3);
  };

  const clearTemplate = () => {
    setPolicyType('pr');
    setLogic('and');
    setConditions([{ provider: 'github', check: '', operator: '', value: '' }]);
    setDataUnavailableBehavior('fail_closed');
    setMessage('');
    setName('');
    setTemplateId(undefined);
    setRepos([]);
    setTemplateBanner(null);
    setNameManuallyEdited(false);
    setWasAutoGenerated(false);
    setStep(1);
  };

  const isTypeValid = !!policyType;
  const isConditionsValid = conditions.some((c) => c.provider && c.check && c.operator);
  const isEnforcementValid = !!enforcementLevel;
  const isCreateReady = !!name.trim() && isTypeValid && isConditionsValid && isEnforcementValid;

  const getStepHint = useCallback(() => {
    if (step === 1 && !isTypeValid) return 'Select a policy type';
    if (step === 2 && !isConditionsValid) return 'Add at least one complete condition';
    if (step === 3 && !isEnforcementValid) return 'Choose an enforcement level';
    return '';
  }, [step, isTypeValid, isConditionsValid, isEnforcementValid]);

  const validateName = () => {
    const trimmed = name.trim();
    if (trimmed.length > 0 && trimmed.length < 2) setNameError('Must be at least 2 characters');
    else if (trimmed.length > 64) setNameError('Must be 64 characters or fewer');
    else if (trimmed && !/^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/.test(trimmed)) setNameError('Must start with a letter or number');
    else setNameError('');
  };

  const creatingRef = useRef(false);

  const handleCreate = useCallback(async () => {
    if (!isCreateReady || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    setError('');
    setFieldErrors(null);
    try {
      const policy = await apiClient.createPolicy({
        name: name.trim(), type: policyType, enforcementLevel,
        conditions: {
          logic,
          conditions: conditions.filter((c) => c.provider && c.check && c.operator)
            .map((c) => ({
              provider: c.provider, check: c.check, operator: c.operator,
              ...(c.value ? { value: isNaN(Number(c.value)) ? c.value : Number(c.value) } : {}),
            })),
          dataUnavailableBehavior,
        },
        repos, message: message || undefined, templateId,
      });
      setCreatedPolicy(policy);
      setStep(5);
      window.history.replaceState(null, '', `/policies/new?created=${policy.id}`);
    } catch (e) {
      const err = e as ApiError;
      if (err.details && Object.keys(err.details).length > 0) {
        setError('__structured__');
        setFieldErrors(err.details as Record<string, string>);
      } else {
        setError(err.message || 'Failed to create policy');
        setFieldErrors(null);
      }
      requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }, [isCreateReady, name, policyType, enforcementLevel, logic, conditions, repos, message, templateId, dataUnavailableBehavior]);

  const handleDryRun = async () => {
    if (!createdPolicy) return;
    setDryRunning(true);
    try {
      const result = await apiClient.testEvaluatePolicy(createdPolicy.id);
      setDryRunResults(result);
    } catch {
      setDryRunResults(null);
    } finally {
      setDryRunning(false);
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target;
      if (
        target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement ||
        (target instanceof HTMLInputElement && target.type !== 'button')
      ) return;
      if (step >= 5) return;
      if (e.key === 'Enter' && !e.metaKey && step < 4) {
        e.preventDefault();
        const hint = getStepHint();
        if (!hint) setStep(step + 1);
      }
      if (e.key === 'Enter' && e.metaKey && isCreateReady && !creatingRef.current) {
        e.preventDefault();
        handleCreate();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [step, isCreateReady, getStepHint, handleCreate]);

  // Preview for step 4
  const previewText = isConditionsValid ? generatePolicyPreview({
    type: policyType,
    conditions: { logic, conditions: conditions.filter((c) => c.provider && c.check && c.operator) },
    enforcementLevel,
    repos,
  }) : '';

  const mockPolicy = isCreateReady ? {
    id: 'preview', orgId: '', name: name.trim(), slug: '', type: policyType as Policy['type'],
    enforcementLevel: enforcementLevel as Policy['enforcementLevel'],
    conditions: { logic, conditions: conditions.filter((c) => c.provider && c.check && c.operator).map((c) => ({ provider: c.provider, check: c.check, operator: c.operator as Operator, value: c.value || undefined })) },
    repos, isActive: true, evaluationCount: 0, passCount: 0, failCount: 0, errorCount: 0,
    circuitBreakerTripCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  } satisfies Policy : null;

  // Template loading from URL param
  const templateIdParam = searchParams.get('template');
  const waitingForTemplate = templateIdParam && templates.length === 0 && !templateError;
  if (waitingForTemplate) {
    return (
      <PageTransition>
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center gap-3 mb-8">
            <div className="h-8 w-8 rounded-lg bg-surface-tertiary animate-pulse" />
            <div className="space-y-1.5">
              <div className="h-5 w-32 rounded bg-surface-tertiary animate-pulse" />
              <div className="h-3 w-48 rounded bg-surface-tertiary animate-pulse" />
            </div>
          </div>
          <div className="flex items-center gap-2 mb-8">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-full bg-surface-tertiary animate-pulse" />
                {i < 4 && <div className="h-px w-8 bg-surface-tertiary" />}
              </div>
            ))}
          </div>
          <div className="h-64 w-full rounded-xl bg-surface-tertiary animate-pulse" />
        </div>
      </PageTransition>
    );
  }

  // Step 5: Post-creation confirmation
  if (step === 5 && createdPolicy) {
    return (
      <PageTransition>
        <div className="max-w-2xl mx-auto text-center py-12">
          <motion.div
            initial={prefersReducedMotion ? undefined : { scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 300, damping: 20 }}
            className="flex h-14 w-14 items-center justify-center rounded-full bg-accent/10 mx-auto mb-4"
          >
            <Check className="h-7 w-7 text-accent" />
          </motion.div>

          <h2 className="text-lg font-semibold text-content-primary mb-2">Policy created</h2>
          <p className="text-sm text-content-tertiary mb-2 max-w-md mx-auto">
            {previewText || `Your policy "${createdPolicy.name}" is now live.`}
          </p>
          <p className="text-xs text-content-tertiary mb-6">
            Your policy will evaluate on the next PR to {repos.length === 0 ? 'all connected repos' : repos.join(', ')}.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 mb-8">
            <Button onClick={handleDryRun} disabled={dryRunning} loading={dryRunning}>
              <Play className="h-3.5 w-3.5" />
              {dryRunning ? 'Testing...' : 'Test against recent PRs'}
            </Button>
            <Link href={`/policies/${createdPolicy.id}`}>
              <Button variant="secondary">View policy</Button>
            </Link>
            <Link href={`/policies/${createdPolicy.id}?tab=overview`}>
              <Button variant="ghost">Edit this policy</Button>
            </Link>
            <button
              onClick={() => { setCreatedPolicy(null); setDryRunResults(null); setStep(1); clearTemplate(); }}
              className="text-xs text-content-tertiary hover:text-content-secondary transition-colors"
            >
              Create another
            </button>
          </div>

          {/* Dry-run results */}
          {dryRunResults && (
            <div className="text-left max-w-md mx-auto">
              <p className="text-xs text-content-secondary mb-2">
                {dryRunResults.summary.passed} of {dryRunResults.summary.total} recent PRs would pass this policy
              </p>
              {dryRunResults.timeout && (
                <p className="text-2xs text-warning mb-2">Test timed out. Showing partial results.</p>
              )}
              <div className="space-y-1">
                {dryRunResults.results.map((r, i) => (
                  <PostCreationResultRow key={i} result={r} enforcementLevel={createdPolicy!.enforcementLevel as EnforcementLevel} />
                ))}
              </div>
              {dryRunResults.results.length === 0 && (
                <p className="text-xs text-content-tertiary py-4 text-center">
                  No recent PRs found. Push a PR to one of your targeted repos, then come back and test.
                </p>
              )}
              {dryRunResults.results.length > 0 && (
                <Button variant="ghost" size="sm" onClick={handleDryRun} disabled={dryRunning} loading={dryRunning}>
                  Run again
                </Button>
              )}
            </div>
          )}
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition>
      <div className="max-w-2xl mx-auto">
        {/* Header */}
        <div className="flex items-center gap-3 mb-8">
          <Link href="/policies">
            <button className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
              <ArrowLeft className="h-4 w-4 text-content-tertiary" />
            </button>
          </Link>
          <div>
            <h2 className="text-lg font-semibold text-content-primary tracking-tight">Create Policy</h2>
            <p className="text-xs text-content-tertiary">Protect your repos with merge requirements</p>
          </div>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center gap-2 mb-8">
          {steps.map((s, i) => (
            <div key={s.id} className="flex items-center gap-2">
              <button
                onClick={() => {
                  if (s.id <= step) setStep(s.id);
                  else if (s.id === 2 && isTypeValid) setStep(s.id);
                  else if (s.id === 3 && isTypeValid && isConditionsValid) setStep(s.id);
                  else if (s.id === 4 && isTypeValid && isConditionsValid && isEnforcementValid) setStep(s.id);
                }}
                className={cn(
                  'flex h-8 w-8 items-center justify-center rounded-full text-xs font-medium transition-all duration-200',
                  step === s.id ? 'bg-accent text-surface-primary'
                    : step > s.id ? 'bg-accent/20 text-accent'
                    : 'bg-surface-tertiary text-content-tertiary',
                )}
              >
                {step > s.id ? <Check className="h-3.5 w-3.5" /> : s.id}
              </button>
              <span className={cn('text-xs hidden sm:inline', step === s.id ? 'text-content-primary font-medium' : 'text-content-tertiary')}>
                {s.label}
              </span>
              {i < steps.length - 1 && (
                <div className={cn('h-px w-4 sm:w-8', step > s.id ? 'bg-accent/30' : 'bg-edge')} />
              )}
            </div>
          ))}
        </div>

        {templateMissing && (
          <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3 mb-4 flex items-center justify-between">
            <p className="text-xs text-content-secondary">
              The linked template wasn&apos;t found.{' '}
              <button
                onClick={() => { setTemplateMissing(false); setStep(1); }}
                className="text-accent hover:underline"
              >
                Browse templates
              </button>{' '}
              or build from scratch.
            </p>
            <button onClick={() => setTemplateMissing(false)} className="text-content-tertiary hover:text-content-primary ml-3">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Step Content */}
        <div className="rounded-xl border border-edge p-6 bg-surface-secondary/30">
          <SectionErrorBoundary
            key={step}
            fallbackMessage="Something went wrong displaying this step. Your progress is saved. Press Retry to continue."
          >
          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={prefersReducedMotion ? false : { opacity: 0, filter: 'blur(8px)', y: 8 }}
              animate={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
              exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.3, ease: 'easeOut' }}
            >
              {step === 1 && (
                <>
                <InlineError
                  visible={templateError}
                  compact
                  message="Couldn't load templates"
                  retrying={templateRetrying}
                  onRetry={() => {
                    setTemplateRetrying(true);
                    apiClient.getPolicyTemplates()
                      .then((t) => { setTemplates(t); setTemplateError(false); })
                      .catch(() => setTemplateError(true))
                      .finally(() => setTemplateRetrying(false));
                  }}
                  className="mb-4"
                />
                <PolicyTypePicker
                  value={policyType}
                  onChange={(type) => { setPolicyType(type); setTemplateId(undefined); setTemplateBanner(null); }}
                  templates={templates}
                  onSelectTemplate={handleSelectTemplate}
                  templateBanner={templateBanner ?? undefined}
                  onClearTemplate={templateBanner ? clearTemplate : undefined}
                />
                </>
              )}
              {step === 2 && (
                <ClauseBuilder
                  logic={logic}
                  conditions={conditions}
                  onLogicChange={setLogic}
                  onConditionsChange={setConditions}
                  dataUnavailableBehavior={dataUnavailableBehavior}
                  onDataUnavailableBehaviorChange={setDataUnavailableBehavior}
                  enforcementLevel={enforcementLevel as 'advisory' | 'warn' | 'block'}
                />
              )}
              {step === 3 && (
                <>
                  <EnforcementPicker value={enforcementLevel} onChange={setEnforcementLevel} />
                  <div className="mt-6">
                    <label className="text-xs font-medium text-content-secondary flex items-center gap-1.5">
                      Violation Message (optional)
                      <span className="text-2xs text-content-tertiary font-normal">
                        — shown on GitHub commit status
                      </span>
                    </label>
                    <textarea
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      maxLength={500}
                      placeholder="Message shown when a PR doesn't meet requirements..."
                      rows={3}
                      className="mt-1.5 w-full px-3 py-2 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all resize-none"
                    />
                    {message.length > 0 && (
                      <p className={cn('text-2xs mt-1 text-right', message.length >= 500 ? 'text-danger' : message.length > 450 ? 'text-warning' : 'text-content-tertiary')}>
                        {500 - message.length} remaining
                      </p>
                    )}
                  </div>
                </>
              )}
              {step === 4 && (
                <>
                  <div className="mb-6">
                    <label className="text-xs font-medium text-content-secondary">Policy Name</label>
                    <input
                      type="text"
                      placeholder="e.g. require-tests"
                      autoComplete="off"
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value); setNameError('');
                        if (!nameManuallyEdited) setNameManuallyEdited(true);
                        if (wasAutoGenerated) setWasAutoGenerated(false);
                      }}
                      onBlur={validateName}
                      className={cn(
                        'mt-1.5 w-full h-9 px-3 rounded-lg bg-surface-secondary border text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all',
                        nameError ? 'border-danger/50' : 'border-edge',
                      )}
                    />
                    {nameError && <p className="text-2xs text-danger mt-1" role="alert">{nameError}</p>}
                    {wasAutoGenerated && <p className="text-2xs text-content-tertiary mt-1">Suggested from your conditions</p>}
                    {!wasAutoGenerated && !name && <p className="text-2xs text-content-tertiary mt-1">Shown on GitHub commit statuses and in your policy list</p>}
                  </div>
                  <ScopePicker repos={repos} onChange={setRepos} isTemplate={!!templateId} />

                  {/* Live Preview */}
                  {mockPolicy && (
                    <div className="mt-6 pt-6 border-t border-edge">
                      <p className="text-xs font-medium text-content-secondary mb-3">Preview</p>
                      <div className="pointer-events-none opacity-80">
                        <PolicyCard
                          policy={mockPolicy}
                          health={computeHealth(mockPolicy)}
                          showActions={false}
                          compact
                        />
                      </div>
                      {previewText && (
                        <p className="text-2xs text-content-tertiary mt-3 leading-relaxed">{previewText}</p>
                      )}
                      <p className="text-2xs text-content-tertiary mt-1">
                        After creation, you can test this policy against recent PRs.
                      </p>
                    </div>
                  )}
                </>
              )}
            </motion.div>
          </AnimatePresence>
          </SectionErrorBoundary>
        </div>

        {/* Warnings */}
        {conditionWarnings.length > 0 && (
          <div className="mt-4 rounded-lg border border-warning/30 bg-warning/5 px-4 py-3">
            <p className="text-xs font-medium text-warning mb-1">Integration warnings</p>
            {conditionWarnings.map((w, i) => (
              <p key={i} className="text-xs text-content-tertiary">{w}</p>
            ))}
            <Link href="/integrations" className="inline-flex items-center gap-1 text-xs text-accent hover:text-accent-muted transition-colors mt-2">
              Go to Integrations
            </Link>
          </div>
        )}

        {/* Errors */}
        {error && (
          <motion.div
            ref={errorRef} tabIndex={-1} role="alert"
            initial={prefersReducedMotion ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            className="mt-4 rounded-lg border border-danger/30 bg-danger/5 px-4 py-3 outline-none"
          >
            {fieldErrors ? (
              <>
                <p className="text-xs font-medium text-danger mb-2">Could not create policy</p>
                <ul className="space-y-1">
                  {Object.entries(fieldErrors).map(([field, msg]) => (
                    <li key={field} className="text-xs text-danger">
                      <span className="font-medium">{humanizeFieldPath(field)}</span>: {msg}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-xs text-danger">{error}</p>
            )}
          </motion.div>
        )}

        {/* Navigation */}
        <div className="flex items-center justify-between mt-6">
          <Button variant="ghost" size="sm" disabled={step === 1} onClick={() => setStep(step - 1)}>
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </Button>

          <div className="flex items-center gap-4">
            {/* Keyboard hints (hidden on mobile) */}
            <div className="hidden md:flex items-center gap-3 text-2xs text-content-tertiary">
              {step < 4 && <span><kbd className="px-1 py-0.5 rounded bg-surface-tertiary text-content-tertiary">Enter</kbd> Next</span>}
              {step === 4 && <span><kbd className="px-1 py-0.5 rounded bg-surface-tertiary text-content-tertiary">⌘↵</kbd> Create</span>}
            </div>

            {step < 4 ? (
              <div className="relative">
                <Button
                  size="sm"
                  onClick={() => {
                    const hint = getStepHint();
                    if (hint) {
                      clearTimeout(hintTimeoutRef.current);
                      setShowHint(hint);
                      hintTimeoutRef.current = setTimeout(() => setShowHint(''), 5000);
                      return;
                    }
                    setStep(step + 1);
                  }}
                  className={cn(getStepHint() && 'opacity-60')}
                  aria-disabled={!!getStepHint() || undefined}
                >
                  Next <ArrowRight className="h-3.5 w-3.5" />
                </Button>
                <div aria-live="polite" className="absolute top-full mt-2 right-0">
                  {showHint && (
                    <motion.p
                      initial={prefersReducedMotion ? false : { opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="text-2xs text-warning whitespace-nowrap"
                    >
                      {showHint}
                    </motion.p>
                  )}
                </div>
              </div>
            ) : (
              <Button size="md" onClick={handleCreate} disabled={creating || !isCreateReady} loading={creating} aria-busy={creating}>
                {creating ? 'Creating...' : 'Create Policy'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </PageTransition>
  );
}
