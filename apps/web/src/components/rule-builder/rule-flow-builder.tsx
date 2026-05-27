'use client';

import { useState, useMemo } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Clock, Filter, Zap } from 'lucide-react';
import { FlowCard } from './flow-card';
import { RuleSentence } from './rule-sentence';
import { TriggerPicker } from './trigger-picker';
import { ConditionEditor } from './condition-editor';
import { ActionPicker } from './action-picker';
import { TimeConstraintsEditor } from './time-constraints-editor';
import { Button } from '@/components/ui/button';
import { describeCron } from '@/lib/rule-sentence';
import type { RuleFormState } from '@/lib/rule-yaml';
import type { RuleMode } from '@tinyops/shared';

type ExpandedCard = 'when' | 'if' | 'then' | null;

const modeDescriptions: Record<RuleMode, string> = {
  live: 'Rule will execute actions when triggered',
  shadow: 'Rule will run but actions won\'t execute — useful for testing',
  disabled: 'Rule won\'t run at all',
};

interface RuleFlowBuilderProps {
  name: string;
  onNameChange: (name: string) => void;
  description: string;
  onDescriptionChange: (desc: string) => void;
  triggerType: string;
  triggerConfig: Record<string, string>;
  onTriggerChange: (type: string, config: Record<string, string>) => void;
  condition: RuleFormState['condition'];
  onConditionChange: (cond: RuleFormState['condition']) => void;
  skipCondition: boolean;
  onSkipCondition: () => void;
  action: RuleFormState['action'];
  onActionChange: (act: RuleFormState['action']) => void;
  scheduleGuard: RuleFormState['scheduleGuard'];
  onScheduleGuardChange: (sg: RuleFormState['scheduleGuard']) => void;
  mode: RuleMode;
  onModeChange: (mode: RuleMode) => void;
  formState: RuleFormState;
  isSubmitting: boolean;
  error: string | null;
  submitLabel: string;
  onSubmit: () => void;
  onCancel: () => void;
}

export function RuleFlowBuilder({
  name, onNameChange,
  description, onDescriptionChange,
  triggerType, triggerConfig, onTriggerChange,
  condition, onConditionChange,
  skipCondition, onSkipCondition,
  action, onActionChange,
  scheduleGuard, onScheduleGuardChange,
  mode, onModeChange,
  formState,
  isSubmitting, error,
  submitLabel, onSubmit, onCancel,
}: RuleFlowBuilderProps) {
  const [expandedCard, setExpandedCard] = useState<ExpandedCard>('when');
  const reducedMotion = useReducedMotion();

  const isTriggerValid =
    (triggerType === 'schedule' && !!triggerConfig.cron) ||
    (triggerType === 'webhook' && !!triggerConfig.source && !!triggerConfig.event) ||
    (triggerType === 'poll' && !!triggerConfig.interval);

  const isConditionValid = skipCondition || (!!condition.provider && !!condition.check && !!condition.operator);
  const isActionValid = !!action.provider && !!action.method;
  const isReady = !!name.trim() && isTriggerValid && isConditionValid && isActionValid;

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

  return (
    <>
      <div className="mb-4 space-y-3">
        <div>
          <label className="text-xs font-medium text-content-secondary">Rule Name</label>
          <input
            type="text"
            placeholder="e.g. vercel-cost-guard"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            className="mt-1.5 w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
          />
        </div>
        <div>
          <label className="text-xs font-medium text-content-secondary">Description <span className="text-content-tertiary font-normal">(optional)</span></label>
          <input
            type="text"
            placeholder="What does this rule do?"
            value={description}
            onChange={(e) => onDescriptionChange(e.target.value)}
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
              onChange={onTriggerChange}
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
              onChange={onConditionChange}
              onSkip={() => { onSkipCondition(); setExpandedCard('then'); }}
            />
            <TimeConstraintsEditor value={scheduleGuard} onChange={onScheduleGuardChange} />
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
            <ActionPicker
              action={action}
              onChange={onActionChange}
              conditionCheck={skipCondition ? undefined : condition.check}
              triggerType={triggerType}
            />
          </FlowCard>
        </motion.div>
      </div>

      <div className="mt-8 pt-6 border-t border-edge">
        <div className="mb-6">
          <label className="text-xs font-medium text-content-secondary mb-3 block">Rule Mode</label>
          <div className="space-y-2">
            {(['shadow', 'live', 'disabled'] as RuleMode[]).map((m) => (
              <label key={m} className="flex items-start gap-3 cursor-pointer">
                <input type="radio" name="rule-mode" value={m} checked={mode === m} onChange={() => onModeChange(m)} className="mt-0.5 accent-accent" />
                <div>
                  <span className="text-sm text-content-primary capitalize">{m}</span>
                  <p className="text-2xs text-content-tertiary">{modeDescriptions[m]}</p>
                </div>
              </label>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="mt-4 rounded-lg border border-danger/30 bg-danger/5 px-4 py-3">
          <p className="text-xs text-danger">{error}</p>
        </motion.div>
      )}

      <div className="flex items-center justify-between mt-6">
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        <Button size="md" onClick={onSubmit} disabled={isSubmitting || !isReady}>
          {isSubmitting ? 'Saving...' : submitLabel}
        </Button>
      </div>
    </>
  );
}
