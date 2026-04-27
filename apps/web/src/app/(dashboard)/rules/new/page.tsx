'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, ArrowRight, Code, Layers, Check } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { PageTransition } from '@/components/ui/motion';
import { TriggerPicker } from '@/components/rule-builder/trigger-picker';
import { ConditionEditor } from '@/components/rule-builder/condition-editor';
import { ActionPicker } from '@/components/rule-builder/action-picker';
import { TimeConstraintsEditor } from '@/components/rule-builder/time-constraints-editor';
import { YamlEditor } from '@/components/rule-builder/yaml-editor';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';

const steps = [
  { id: 1, label: 'Trigger', description: 'When should this rule run?' },
  { id: 2, label: 'Condition', description: 'What should be checked?' },
  { id: 3, label: 'Action', description: 'What should happen?' },
];

interface ScheduleGuardState {
  duringBusinessHours: boolean;
  excludeFreezeWindows: boolean;
  daysOfWeek: number[];
}

function buildYaml(
  name: string,
  triggerType: string,
  triggerConfig: Record<string, string>,
  condition: { provider: string; check: string; operator: string; value: string; repo?: string; channel?: string },
  action: { provider: string; method: string; params: Record<string, string>; repo?: string },
  skipCondition: boolean,
  scheduleGuard?: ScheduleGuardState,
): string {
  let yaml = `name: ${name || 'my-rule'}\n`;

  if (scheduleGuard && (scheduleGuard.duringBusinessHours || scheduleGuard.excludeFreezeWindows || scheduleGuard.daysOfWeek.length > 0)) {
    yaml += `schedule_guard:\n`;
    if (scheduleGuard.duringBusinessHours) yaml += `  during_business_hours: true\n`;
    if (scheduleGuard.excludeFreezeWindows) yaml += `  exclude_freeze_windows: true\n`;
    if (scheduleGuard.daysOfWeek.length > 0) yaml += `  days_of_week: [${scheduleGuard.daysOfWeek.join(', ')}]  # 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat\n`;
  }

  yaml += `trigger:\n  type: ${triggerType}\n`;
  if (triggerType === 'schedule' && triggerConfig.cron) yaml += `  cron: "${triggerConfig.cron}"\n`;
  if (triggerType === 'webhook' && triggerConfig.event) {
    yaml += `  event: ${triggerConfig.event}\n`;
    if (triggerConfig.source) yaml += `  source: ${triggerConfig.source}\n`;
  }
  if (triggerType === 'poll' && triggerConfig.interval) yaml += `  interval: "${triggerConfig.interval}"\n`;

  if (!skipCondition && condition.provider && condition.check && condition.operator) {
    yaml += `condition:\n  provider: ${condition.provider}\n  check: ${condition.check}\n  operator: ${condition.operator}\n`;
    if (condition.value) yaml += `  value: ${condition.value}\n`;
    if (condition.repo) yaml += `  repo: ${condition.repo}\n`;
    if (condition.channel) yaml += `  channel: "${condition.channel}"\n`;
  }

  if (action.provider && action.method) {
    yaml += `action:\n  provider: ${action.provider}\n  method: ${action.method}\n`;
    if (action.repo) yaml += `  repo: ${action.repo}\n`;
    yaml += `  params:\n`;
    for (const [k, v] of Object.entries(action.params)) {
      if (v) yaml += `    ${k}: "${v}"\n`;
    }
  }
  return yaml;
}

export default function NewRulePage() {
  const [step, setStep] = useState(1);
  const [showYaml, setShowYaml] = useState(false);
  const [name, setName] = useState('');
  const [triggerType, setTriggerType] = useState('schedule');
  const [triggerConfig, setTriggerConfig] = useState<Record<string, string>>({});
  const [condition, setCondition] = useState<{ provider: string; check: string; operator: string; value: string; repo?: string; channel?: string }>({ provider: '', check: '', operator: '', value: '' });
  const [skipCondition, setSkipCondition] = useState(false);
  const [action, setAction] = useState<{ provider: string; method: string; params: Record<string, string>; repo?: string }>({ provider: '', method: '', params: {} });
  const [yaml, setYaml] = useState('');
  const [scheduleGuard, setScheduleGuard] = useState<ScheduleGuardState>({ duringBusinessHours: false, excludeFreezeWindows: false, daysOfWeek: [] });

  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  const generatedYaml = buildYaml(name, triggerType, triggerConfig, condition, action, skipCondition, scheduleGuard);

  const isTriggerValid =
    (triggerType === 'schedule' && !!triggerConfig.cron) ||
    (triggerType === 'webhook' && !!triggerConfig.source && !!triggerConfig.event) ||
    (triggerType === 'poll' && !!triggerConfig.interval);

  const isConditionValid =
    skipCondition ||
    (!!condition.provider && !!condition.check && !!condition.operator);

  const isActionValid =
    !!action.provider && !!action.method;

  const isCreateReady =
    !!name.trim() && isTriggerValid && isConditionValid && isActionValid;

  const handleCreate = async () => {
    const yamlToSend = yaml || generatedYaml;
    if (!name.trim()) { setError('Rule name is required'); return; }
    if (!isTriggerValid) { setError('Please complete the trigger configuration'); return; }
    if (!isActionValid) { setError('Please select an action provider and method'); return; }
    setCreating(true);
    setError('');
    try {
      const created = await apiClient.createRule(yamlToSend);
      if (triggerType === 'webhook' && triggerConfig.source === 'generic' && created?.id) {
        router.push(`/rules/${created.id}?tab=activity`);
      } else {
        router.push('/rules');
      }
    } catch (e) {
      setError((e as Error).message || 'Failed to create rule');
    } finally {
      setCreating(false);
    }
  };

  return (
    <PageTransition>
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center gap-3 mb-8">
          <Link href="/rules">
            <button className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
              <ArrowLeft className="h-4 w-4 text-content-tertiary" />
            </button>
          </Link>
          <div>
            <h2 className="text-lg font-semibold text-content-primary tracking-tight">Create Rule</h2>
            <p className="text-xs text-content-tertiary">Define a trigger → condition → action workflow</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={() => setShowYaml(!showYaml)}
              className={cn(
                'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors',
                showYaml ? 'bg-accent/10 text-accent' : 'text-content-tertiary hover:text-content-secondary',
              )}
            >
              {showYaml ? <Layers className="h-3.5 w-3.5" /> : <Code className="h-3.5 w-3.5" />}
              {showYaml ? 'Visual' : 'YAML'}
            </button>
          </div>
        </div>

        {!showYaml && (
          <>
            <div className="flex items-center gap-2 mb-8">
              {steps.map((s, i) => (
                <div key={s.id} className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      if (s.id <= step) setStep(s.id);
                      else if (s.id === 2 && isTriggerValid) setStep(s.id);
                      else if (s.id === 3 && isTriggerValid && isConditionValid) setStep(s.id);
                    }}
                    className={cn(
                      'flex h-8 w-8 items-center justify-center rounded-full text-xs font-medium transition-all duration-200',
                      step === s.id
                        ? 'bg-accent text-surface-primary'
                        : step > s.id
                          ? 'bg-accent/20 text-accent'
                          : 'bg-surface-tertiary text-content-tertiary',
                    )}
                  >
                    {step > s.id ? <Check className="h-3.5 w-3.5" /> : s.id}
                  </button>
                  <span className={cn(
                    'text-xs',
                    step === s.id ? 'text-content-primary font-medium' : 'text-content-tertiary',
                  )}>
                    {s.label}
                  </span>
                  {i < steps.length - 1 && (
                    <div className={cn(
                      'h-px w-12',
                      step > s.id ? 'bg-accent/30' : 'bg-edge',
                    )} />
                  )}
                </div>
              ))}
            </div>

            <div className="mb-6">
              <label className="text-xs font-medium text-content-secondary">Rule Name</label>
              <input
                type="text"
                placeholder="e.g. vercel-cost-guard"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1.5 w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
              />
            </div>

            <div className="rounded-xl border border-edge p-6 bg-surface-secondary/30">
              {step === 1 && (
                <motion.div key="trigger" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
                  <TriggerPicker
                    triggerType={triggerType}
                    triggerConfig={triggerConfig}
                    onChange={(type, config) => { setTriggerType(type); setTriggerConfig(config); }}
                  />
                </motion.div>
              )}
              {step === 2 && (
                <motion.div key="condition" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
                  <ConditionEditor
                    condition={condition}
                    onChange={setCondition}
                    onSkip={() => { setSkipCondition(true); setStep(3); }}
                  />
                  <TimeConstraintsEditor value={scheduleGuard} onChange={setScheduleGuard} />
                </motion.div>
              )}
              {step === 3 && (
                <motion.div key="action" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
                  <ActionPicker action={action} onChange={setAction} />
                </motion.div>
              )}
            </div>

            {error && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                className="mt-4 rounded-lg border border-danger/30 bg-danger/5 px-4 py-3"
              >
                <p className="text-xs text-danger">{error}</p>
              </motion.div>
            )}

            <div className="flex items-center justify-between mt-6">
              <Button
                variant="ghost"
                size="sm"
                disabled={step === 1}
                onClick={() => setStep(step - 1)}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </Button>

              {step < 3 ? (
                <Button
                  size="sm"
                  onClick={() => setStep(step + 1)}
                  disabled={
                    (step === 1 && !isTriggerValid) ||
                    (step === 2 && !isConditionValid)
                  }
                >
                  Next
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              ) : (
                <Button size="md" onClick={handleCreate} disabled={creating || !isCreateReady}>
                  {creating ? 'Creating...' : 'Create Rule'}
                </Button>
              )}
            </div>
          </>
        )}

        {showYaml && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <YamlEditor
              value={yaml || generatedYaml}
              onChange={setYaml}
            />
            {error && (
              <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-xs text-danger mt-3">{error}</motion.p>
            )}
            <div className="flex justify-end mt-6">
              <Button size="md" onClick={handleCreate} disabled={creating || !name.trim()}>
                {creating ? 'Creating...' : 'Create Rule'}
              </Button>
            </div>
          </motion.div>
        )}
      </div>
    </PageTransition>
  );
}
