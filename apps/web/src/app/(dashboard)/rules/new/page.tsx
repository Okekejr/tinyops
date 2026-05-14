'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { motion, useReducedMotion } from 'framer-motion';
import { AnimatePresence } from 'framer-motion';
import { ArrowLeft, Clock, Filter, Zap, Upload, Info, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tabs } from '@/components/ui/tabs';
import { PageTransition } from '@/components/ui/motion';
import { FlowCard } from '@/components/rule-builder/flow-card';
import { RuleSentence } from '@/components/rule-builder/rule-sentence';
import { TriggerPicker } from '@/components/rule-builder/trigger-picker';
import { ConditionEditor } from '@/components/rule-builder/condition-editor';
import { ActionPicker } from '@/components/rule-builder/action-picker';
import { TimeConstraintsEditor } from '@/components/rule-builder/time-constraints-editor';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { TemplatePicker } from '@/components/rule-builder/template-picker';
import type { RuleTemplate } from '@/lib/rule-templates';
import { apiClient } from '@/lib/api-client';
import { buildYaml, parseYamlToState, validateYamlSchema, mergeUnsupportedFields } from '@/lib/rule-yaml';
import { describeCron, nextRunTime } from '@/lib/rule-sentence';
import type { RuleFormState } from '@/lib/rule-yaml';
import type { RuleMode } from '@tinyops/shared';
import { PLAN_LIMITS } from '@tinyops/shared';
import { cn } from '@/lib/utils';
import { formatErrorForUser } from '@/lib/format-error';
import { usePermissions } from '@/hooks/use-permissions';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { useUpgrade } from '@/hooks/use-upgrade';
import { UpgradePromptCard } from '@/components/billing/upgrade-prompt-card';

const CodeEditor = dynamic(() => import('@/components/rule-builder/code-editor').then((m) => ({ default: m.CodeEditor })), { ssr: false });

type ExpandedCard = 'when' | 'if' | 'then' | null;

const defaultScheduleGuard = { duringBusinessHours: false, excludeFreezeWindows: false, daysOfWeek: [] as number[] };

const modeDescriptions: Record<RuleMode, string> = {
  live: 'Rule will execute actions when triggered',
  shadow: 'Rule will run but actions won\'t execute — useful for testing',
  disabled: 'Rule won\'t run at all',
};

const builderTabs = [
  { id: 'visual', label: 'Visual' },
  { id: 'code', label: 'Code' },
];

const MAX_UPLOAD_SIZE = 50 * 1024;

export default function NewRulePage() {
  const [activeTab, setActiveTab] = useState<string>('visual');
  const [expandedCard, setExpandedCard] = useState<ExpandedCard>('when');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [triggerType, setTriggerType] = useState('schedule');
  const [triggerConfig, setTriggerConfig] = useState<Record<string, string>>({});
  const [condition, setCondition] = useState<RuleFormState['condition']>({ provider: '', check: '', operator: '', value: '' });
  const [skipCondition, setSkipCondition] = useState(false);
  const [action, setAction] = useState<RuleFormState['action']>({ provider: '', method: '', params: {} });
  const [scheduleGuard, setScheduleGuard] = useState(defaultScheduleGuard);
  const [mode, setMode] = useState<RuleMode>('shadow');
  const { canSetRulesLive } = usePermissions();

  const [codeYaml, setCodeYaml] = useState('');
  const [yamlDirty, setYamlDirty] = useState(false);
  const [validationErrors, setValidationErrors] = useState<{ line: number; message: string }[]>([]);
  const [unsupportedFields, setUnsupportedFields] = useState<Record<string, unknown>>({});
  const [unsupportedBanner, setUnsupportedBanner] = useState(false);

  const [showTemplates, setShowTemplates] = useState(() => {
    if (typeof window === 'undefined') return true;
    return sessionStorage.getItem('tinyops_templates_dismissed') !== '1';
  });

  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const { billingStatus } = useBillingStatus();
  const { upgrade, startTrial, loading: upgradeLoading } = useUpgrade();
  const validationTimeoutRef = useRef<NodeJS.Timeout>();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const formState: RuleFormState = useMemo(() => ({
    name, description, triggerType, triggerConfig, condition, skipCondition, action, scheduleGuard,
  }), [name, description, triggerType, triggerConfig, condition, skipCondition, action, scheduleGuard]);

  const generatedYaml = useMemo(() => buildYaml(formState), [formState]);

  const isTriggerValid =
    (triggerType === 'schedule' && !!triggerConfig.cron) ||
    (triggerType === 'webhook' && !!triggerConfig.source && !!triggerConfig.event) ||
    (triggerType === 'poll' && !!triggerConfig.interval);

  const isConditionValid = skipCondition || (!!condition.provider && !!condition.check && !!condition.operator);
  const isActionValid = !!action.provider && !!action.method;
  const isCreateReady = !!name.trim() && isTriggerValid && isConditionValid && isActionValid;
  const isDirty = !!(name || triggerConfig.cron || triggerConfig.event || triggerConfig.interval || condition.provider || action.provider || yamlDirty);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => { if (isDirty) e.preventDefault(); };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  const [showShortcuts, setShowShortcuts] = useState(false);
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone/.test(navigator.userAgent);
  const modKey = isMac ? '⌘' : 'Ctrl';

  const handleCreateRef = useRef<() => void>(() => {});
  const activeTabRef = useRef(activeTab);
  const expandedCardRef = useRef(expandedCard);
  const isCreateReadyRef = useRef(isCreateReady);
  const creatingRef = useRef(creating);

  activeTabRef.current = activeTab;
  expandedCardRef.current = expandedCard;
  isCreateReadyRef.current = isCreateReady;
  creatingRef.current = creating;

  const handleBack = useCallback(() => {
    if (isDirty) setShowLeaveModal(true);
    else router.push('/rules');
  }, [isDirty, router]);

  const handleTemplateSelect = useCallback((template: RuleTemplate) => {
    const s = template.state;
    setName(s.name);
    setDescription(s.description ?? '');
    setTriggerType(s.triggerType);
    setTriggerConfig(s.triggerConfig);
    setCondition(s.condition);
    setSkipCondition(s.skipCondition);
    setAction(s.action);
    setScheduleGuard(s.scheduleGuard);
    setShowTemplates(false);
    setExpandedCard('when');
  }, []);

  const handleTemplateDismiss = useCallback(() => {
    setShowTemplates(false);
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('tinyops_templates_dismissed', '1');
    }
  }, []);

  const handleCodeChange = useCallback((value: string) => {
    setCodeYaml(value);
    setYamlDirty(true);
    if (validationTimeoutRef.current) clearTimeout(validationTimeoutRef.current);
    validationTimeoutRef.current = setTimeout(() => {
      const result = validateYamlSchema(value);
      setValidationErrors(result.errors);
    }, 300);
  }, []);

  useEffect(() => {
    return () => { if (validationTimeoutRef.current) clearTimeout(validationTimeoutRef.current); };
  }, []);

  const handleTabChange = useCallback((tabId: string) => {
    if (tabId === 'visual' && activeTab === 'code' && yamlDirty) {
      const result = validateYamlSchema(codeYaml);
      if (result.errors.length > 0) {
        toast.error('Fix YAML errors before switching to visual mode');
        return;
      }
      const parsed = parseYamlToState(codeYaml);
      if (parsed.errors.length > 0) {
        toast.error(parsed.errors[0]);
        return;
      }
      const s = parsed.state;
      if (s.name !== undefined) setName(s.name);
      if (s.description !== undefined) setDescription(s.description ?? '');
      if (s.triggerType) setTriggerType(s.triggerType);
      if (s.triggerConfig) setTriggerConfig(s.triggerConfig);
      if (s.condition) setCondition(s.condition);
      if (s.skipCondition !== undefined) setSkipCondition(s.skipCondition);
      if (s.action) setAction(s.action);
      if (s.scheduleGuard) setScheduleGuard(s.scheduleGuard);
      setUnsupportedFields(parsed.unsupportedFields);
      if (Object.keys(parsed.unsupportedFields).length > 0) {
        setUnsupportedBanner(true);
      }
      setYamlDirty(false);
    }
    if (tabId === 'code' && activeTab === 'visual') {
      setCodeYaml(generatedYaml);
      setYamlDirty(false);
      const result = validateYamlSchema(generatedYaml);
      setValidationErrors(result.errors);
    }
    setActiveTab(tabId);
  }, [activeTab, yamlDirty, codeYaml, generatedYaml]);

  const handleFileUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.endsWith('.yaml') && !file.name.endsWith('.yml')) {
      toast.error('Only .yaml and .yml files are supported');
      return;
    }
    if (file.size > MAX_UPLOAD_SIZE) {
      toast.error('File too large (max 50KB)');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = reader.result as string;
      setCodeYaml(content);
      setYamlDirty(true);
      const result = validateYamlSchema(content);
      setValidationErrors(result.errors);
    };
    reader.readAsText(file);
    e.target.value = '';
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (mod && e.key === 'Enter') {
        e.preventDefault();
        if (isCreateReadyRef.current && !creatingRef.current) handleCreateRef.current();
      }
      if (mod && e.shiftKey && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        handleTabChange(activeTabRef.current === 'visual' ? 'code' : 'visual');
      }
      if (e.key === 'Escape' && expandedCardRef.current) {
        e.preventDefault();
        setExpandedCard(null);
      }
      if (e.key === '?' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)) {
        e.preventDefault();
        setShowShortcuts((s) => !s);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isMac, handleTabChange]);

  const handleCreate = async () => {
    const baseYaml = activeTab === 'code' && yamlDirty ? codeYaml : generatedYaml;
    const yamlToSend = mergeUnsupportedFields(baseYaml, unsupportedFields);
    if (!name.trim()) { setError('Rule name is required'); return; }
    if (activeTab === 'visual') {
      if (!isTriggerValid) { setError('Please complete the trigger configuration'); return; }
      if (!isActionValid) { setError('Please select an action provider and method'); return; }
    }
    setCreating(true);
    setError('');
    try {
      const created = await apiClient.createRule(yamlToSend);
      if (created?.id && mode !== 'live' && canSetRulesLive) {
        try { await apiClient.setRuleMode(created.id, mode); } catch { toast.warning('Rule created but mode could not be set to ' + mode); }
      }

      let toastMsg = 'Rule created';
      if (triggerType === 'schedule' && triggerConfig.cron) {
        const next = nextRunTime(triggerConfig.cron);
        if (next) {
          toastMsg += ` — next run ${next.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
        }
      }
      if (!canSetRulesLive) {
        toastMsg += ' in shadow mode. Request activation when you\'re ready.';
      } else if (mode === 'shadow') {
        toastMsg += ' (shadow mode)';
      }
      toast.success(toastMsg);

      if (!canSetRulesLive && created?.id) {
        router.push(`/rules/${created.id}`);
      } else if (triggerType === 'webhook' && triggerConfig.source === 'generic' && created?.id) {
        router.push(`/rules/${created.id}?tab=activity`);
      } else {
        router.push('/rules');
      }
    } catch (e) {
      setError(formatErrorForUser(e));
    } finally {
      setCreating(false);
    }
  };

  handleCreateRef.current = handleCreate;

  const handleExpandCard = (card: ExpandedCard) => {
    setExpandedCard(expandedCard === card ? null : card);
  };

  const triggerSummary = useMemo(() => {
    if (triggerType === 'schedule' && triggerConfig.cron) return `Schedule: ${describeCron(triggerConfig.cron)}`;
    if (triggerType === 'webhook' && triggerConfig.event) return `Webhook: ${triggerConfig.event}`;
    if (triggerType === 'poll' && triggerConfig.interval) return `Poll: every ${triggerConfig.interval}`;
    return null;
  }, [triggerType, triggerConfig]);

  const conditionSummary = useMemo(() => {
    if (skipCondition) return null;
    if (condition.provider && condition.check && condition.operator) {
      return `${condition.provider}: ${condition.check} ${condition.operator} ${condition.value || ''}`.trim();
    }
    return null;
  }, [skipCondition, condition]);

  const actionSummary = useMemo(() => {
    if (action.provider && action.method) return `${action.provider}: ${action.method.replace(/_/g, ' ')}`;
    return null;
  }, [action]);

  const staggerDelay = reducedMotion ? 0 : 0.05;

  const maxRules = billingStatus?.usage?.rules?.limit ?? -1;
  const rulesUsed = billingStatus?.usage?.rules?.used ?? 0;
  const atRuleLimit = maxRules > 0 && rulesUsed >= maxRules;
  const plan = billingStatus?.plan ?? 'free';
  const trialEligible = billingStatus?.trialEligible ?? false;

  if (atRuleLimit) {
    const nextTier = plan === 'free' ? 'pro' : plan === 'pro' ? 'team' : 'business';
    const nextTierLimit = PLAN_LIMITS[nextTier as keyof typeof PLAN_LIMITS]?.maxRules ?? -1;
    return (
      <PageTransition>
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center gap-3 mb-6">
            <button
              onClick={() => router.back()}
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors"
            >
              <ArrowLeft className="h-4 w-4 text-content-tertiary" />
            </button>
            <div className="flex-1">
              <h2 className="text-lg font-semibold text-content-primary tracking-tight">Create Rule</h2>
              <p className="text-xs text-content-tertiary">Define a trigger → condition → action workflow</p>
            </div>
          </div>
          <UpgradePromptCard
            resource="rules"
            currentUsage={rulesUsed}
            limit={maxRules}
            nextTier={nextTier}
            nextTierLimit={nextTierLimit}
            trialAvailable={trialEligible}
            onUpgrade={() => upgrade('pro', 'monthly', { action: 'create-rule', returnPath: '/rules/new' })}
            onStartTrial={() => startTrial({ action: 'create-rule', returnPath: '/rules/new' })}
            onDismiss={() => router.back()}
            reassurance="Your existing rules continue running normally."
          />
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition>
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center gap-3 mb-6">
          <button
            onClick={handleBack}
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors"
          >
            <ArrowLeft className="h-4 w-4 text-content-tertiary" />
          </button>
          <div className="flex-1">
            <h2 className="text-lg font-semibold text-content-primary tracking-tight">Create Rule</h2>
            <p className="text-xs text-content-tertiary">Define a trigger → condition → action workflow</p>
          </div>
          {!showTemplates && activeTab === 'visual' && (
            <button
              onClick={() => setShowTemplates(true)}
              className="flex items-center gap-1.5 text-2xs text-content-tertiary hover:text-content-secondary transition-colors mr-2"
            >
              <Sparkles className="h-3 w-3" />
              Templates
            </button>
          )}
          <Tabs
            tabs={builderTabs}
            activeTab={activeTab}
            onTabChange={handleTabChange}
            ariaLabel="Builder mode"
            layoutId="builder-tab-indicator"
          >
            <span />
          </Tabs>
        </div>

        {activeTab === 'visual' && (
          <>
            <AnimatePresence>
              {showTemplates && (
                <TemplatePicker
                  onSelect={handleTemplateSelect}
                  onDismiss={handleTemplateDismiss}
                />
              )}
            </AnimatePresence>

            {unsupportedBanner && Object.keys(unsupportedFields).length > 0 && (
              <div className="mb-4 flex items-start gap-2 rounded-lg border border-accent/20 bg-accent/5 px-4 py-3">
                <Info className="h-3.5 w-3.5 text-accent mt-0.5 shrink-0" />
                <div className="text-xs text-content-secondary">
                  The following fields aren&apos;t editable in the visual builder:{' '}
                  {Object.keys(unsupportedFields).map((k) => <code key={k} className="text-accent">{k}</code>).reduce((prev, curr, i) => i === 0 ? [curr] : [...prev, ', ', curr], [] as React.ReactNode[])}
                  . They&apos;ll be preserved when you save.
                  <button onClick={() => setUnsupportedBanner(false)} className="text-accent hover:underline ml-2">Dismiss</button>
                </div>
              </div>
            )}

            <div className="mb-4 space-y-3">
              <div>
                <label className="text-xs font-medium text-content-secondary">Rule Name</label>
                <input
                  type="text"
                  placeholder="e.g. vercel-cost-guard"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1.5 w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-content-secondary">Description <span className="text-content-tertiary font-normal">(optional)</span></label>
                <input
                  type="text"
                  placeholder="What does this rule do?"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1.5 w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                />
              </div>
            </div>

            <RuleSentence state={formState} className="mb-6 px-1" />

            <div className="space-y-0">
              <motion.div
                initial={reducedMotion ? {} : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0 * staggerDelay, duration: 0.2 }}
              >
                <FlowCard
                  step="when"
                  label="What starts this rule?"
                  icon={Clock}
                  summary={triggerSummary}
                  isExpanded={expandedCard === 'when'}
                  isEnabled={true}
                  validationState={isTriggerValid ? 'valid' : 'incomplete'}
                  onToggle={() => handleExpandCard('when')}
                  onContinue={() => { if (isTriggerValid) setExpandedCard('if'); }}
                  showConnector
                >
                  <TriggerPicker
                    triggerType={triggerType}
                    triggerConfig={triggerConfig}
                    onChange={(type, config) => { setTriggerType(type); setTriggerConfig(config); }}
                  />
                </FlowCard>
              </motion.div>

              <motion.div
                initial={reducedMotion ? {} : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 1 * staggerDelay, duration: 0.2 }}
              >
                <FlowCard
                  step="if"
                  label="What should be checked?"
                  icon={Filter}
                  summary={conditionSummary}
                  isExpanded={expandedCard === 'if'}
                  isEnabled={isTriggerValid}
                  isOptional
                  isSkipped={skipCondition}
                  validationState={isConditionValid ? 'valid' : 'incomplete'}
                  onToggle={() => handleExpandCard('if')}
                  onContinue={() => { if (isConditionValid) setExpandedCard('then'); }}
                  showConnector
                >
                  <ConditionEditor
                    condition={condition}
                    onChange={setCondition}
                    onSkip={() => { setSkipCondition(true); setExpandedCard('then'); }}
                  />
                  <TimeConstraintsEditor value={scheduleGuard} onChange={setScheduleGuard} />
                </FlowCard>
              </motion.div>

              <motion.div
                initial={reducedMotion ? {} : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 2 * staggerDelay, duration: 0.2 }}
              >
                <FlowCard
                  step="then"
                  label="What should happen?"
                  icon={Zap}
                  summary={actionSummary}
                  isExpanded={expandedCard === 'then'}
                  isEnabled={isTriggerValid && isConditionValid}
                  validationState={isActionValid ? 'valid' : 'incomplete'}
                  onToggle={() => handleExpandCard('then')}
                  onContinue={() => setExpandedCard(null)}
                >
                  <ActionPicker action={action} onChange={setAction} />
                </FlowCard>
              </motion.div>
            </div>

            <div className="mt-8 pt-6 border-t border-edge">
              <div className="mb-6">
                <label className="text-xs font-medium text-content-secondary mb-3 block">Rule Mode</label>
                <div className="space-y-2">
                  {(['shadow', 'live', 'disabled'] as RuleMode[]).map((m) => (
                    <label key={m} className={cn('flex items-start gap-3', m === 'live' && !canSetRulesLive ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}>
                      <input type="radio" name="rule-mode" value={m} checked={mode === m} onChange={() => setMode(m)} disabled={m === 'live' && !canSetRulesLive} className="mt-0.5 accent-accent" />
                      <div>
                        <span className="text-sm text-content-primary capitalize">{m}</span>
                        {m === 'live' && !canSetRulesLive && <span className="text-2xs text-content-tertiary ml-2">(Admin only)</span>}
                        <p className="text-2xs text-content-tertiary">{modeDescriptions[m]}</p>
                      </div>
                    </label>
                  ))}
                </div>
                {!canSetRulesLive && (
                  <p className="text-xs text-content-tertiary mt-3 flex items-center gap-1.5">
                    <Info className="h-3.5 w-3.5 shrink-0" />
                    Your rule starts in shadow mode. When you&apos;re ready, share it with your admin to activate.
                  </p>
                )}
              </div>
            </div>

            {error && (
              <motion.div role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="mt-4 rounded-lg border border-danger/30 bg-danger/5 px-4 py-3">
                <p className="text-xs text-danger">{error}</p>
              </motion.div>
            )}

            <div className="flex items-center justify-between mt-6">
              <Button variant="ghost" size="sm" onClick={handleBack}>Cancel</Button>
              <Button size="md" onClick={handleCreate} disabled={creating || !isCreateReady}>
                {creating ? 'Creating...' : 'Create Rule'}
              </Button>
            </div>
          </>
        )}

        {activeTab === 'code' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div className="mb-4">
              <label className="text-xs font-medium text-content-secondary">Rule Name</label>
              <input
                type="text"
                placeholder="e.g. vercel-cost-guard"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1.5 w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
              />
            </div>

            <CodeEditor
              value={codeYaml || generatedYaml}
              onChange={handleCodeChange}
              validationErrors={validationErrors}
            />

            <div className="sticky bottom-0 bg-surface-primary/95 backdrop-blur-sm border-t border-edge mt-4 pt-4 pb-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".yaml,.yml"
                    className="hidden"
                    aria-label="Upload YAML file"
                    onChange={handleFileUpload}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload YAML
                  </Button>

                  <div className="flex items-center gap-2">
                    <label className="text-xs font-medium text-content-secondary">Mode:</label>
                    <select
                      value={mode}
                      onChange={(e) => setMode(e.target.value as RuleMode)}
                      className="h-7 px-2 rounded-md bg-surface-secondary border border-edge text-xs text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30"
                    >
                      <option value="shadow">Shadow</option>
                      <option value="live" disabled={!canSetRulesLive}>Live{!canSetRulesLive ? ' (Admin)' : ''}</option>
                      <option value="disabled">Disabled</option>
                    </select>
                  </div>
                </div>

                <Button size="md" onClick={handleCreate} disabled={creating || !name.trim()}>
                  {creating ? 'Creating...' : 'Create Rule'}
                </Button>
              </div>

              {error && (
                <p className="text-xs text-danger mt-2">{error}</p>
              )}
            </div>
          </motion.div>
        )}

        <AnimatePresence>
          {showShortcuts && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              className="fixed bottom-16 right-6 z-40 rounded-xl border border-edge bg-surface-secondary p-4 shadow-lg"
            >
              <p className="text-xs font-medium text-content-primary mb-2">Keyboard shortcuts</p>
              <div className="space-y-1.5 text-2xs text-content-secondary">
                <div className="flex justify-between gap-8">
                  <span>Create rule</span>
                  <kbd className="font-mono text-content-tertiary">{modKey}+Enter</kbd>
                </div>
                <div className="flex justify-between gap-8">
                  <span>Toggle Visual/Code</span>
                  <kbd className="font-mono text-content-tertiary">{modKey}+Shift+Y</kbd>
                </div>
                <div className="flex justify-between gap-8">
                  <span>Collapse card</span>
                  <kbd className="font-mono text-content-tertiary">Esc</kbd>
                </div>
                <div className="flex justify-between gap-8">
                  <span>Show/hide shortcuts</span>
                  <kbd className="font-mono text-content-tertiary">?</kbd>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <button
          onClick={() => setShowShortcuts((s) => !s)}
          className="fixed bottom-6 right-6 z-40 flex h-7 w-7 items-center justify-center rounded-full bg-surface-tertiary border border-edge text-xs text-content-tertiary hover:text-content-secondary transition-colors"
          aria-label="Keyboard shortcuts"
        >
          ?
        </button>

        <ConfirmationModal
          open={showLeaveModal}
          onCancel={() => setShowLeaveModal(false)}
          onConfirm={() => router.push('/rules')}
          title="Unsaved changes"
          description="You have unsaved changes. Leave without saving?"
          confirmLabel="Leave"
          variant="danger"
        />
      </div>
    </PageTransition>
  );
}
