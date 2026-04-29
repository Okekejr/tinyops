'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight, ArrowUpRight, Check } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { PageTransition } from '@/components/ui/motion';
import { PolicyTypePicker } from '@/components/policy-builder/policy-type-picker';
import { ClauseBuilder } from '@/components/policy-builder/clause-builder';
import { EnforcementPicker } from '@/components/policy-builder/enforcement-picker';
import { ScopePicker } from '@/components/policy-builder/scope-picker';
import { apiClient, ApiError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import type { PolicyTemplate } from '@tinyops/shared';

const steps = [
  { id: 1, label: 'Type', description: 'What kind of policy?' },
  { id: 2, label: 'Conditions', description: 'What should be checked?' },
  { id: 3, label: 'Enforcement', description: 'What happens when a PR fails?' },
  { id: 4, label: 'Scope', description: 'Where does it apply?' },
];

const FIELD_LABELS: Record<string, string> = {
  name: 'Policy name',
  type: 'Policy type',
  enforcementLevel: 'Enforcement level',
  'conditions.logic': 'Condition logic',
  message: 'Violation message',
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

export default function NewPolicyPage() {
  const router = useRouter();
  const prefersReducedMotion = useReducedMotion();
  const [step, setStep] = useState(1);
  const [templates, setTemplates] = useState<PolicyTemplate[]>([]);

  const [name, setName] = useState('');
  const [policyType, setPolicyType] = useState('pr');
  const [logic, setLogic] = useState<'and' | 'or'>('and');
  const [conditions, setConditions] = useState([{ provider: 'github', check: '', operator: '', value: '' }]);
  const [enforcementLevel, setEnforcementLevel] = useState('advisory');
  const [message, setMessage] = useState('');
  const [repos, setRepos] = useState<string[]>([]);
  const [templateId, setTemplateId] = useState<string | undefined>();

  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string> | null>(null);
  const [conditionWarnings, setConditionWarnings] = useState<string[]>([]);
  const [nameError, setNameError] = useState('');
  const [showHint, setShowHint] = useState('');
  const hintTimeoutRef = useRef<NodeJS.Timeout>();
  const errorRef = useRef<HTMLDivElement>(null);

  useEffect(() => () => clearTimeout(hintTimeoutRef.current), []);

  useEffect(() => {
    setShowHint('');
    clearTimeout(hintTimeoutRef.current);
  }, [step]);

  useEffect(() => {
    apiClient.getPolicyTemplates().then(setTemplates).catch(() => {});
  }, []);

  useEffect(() => {
    const validConditions = conditions.filter((c) => c.provider && c.check);
    if (validConditions.length === 0) {
      setConditionWarnings([]);
      return;
    }
    const timeout = setTimeout(() => {
      apiClient.validatePolicyConditions({
        logic,
        conditions: validConditions.map((c) => ({ provider: c.provider, check: c.check })),
      })
        .then((r) => setConditionWarnings(r.warnings))
        .catch(() => setConditionWarnings([]));
    }, 500);
    return () => clearTimeout(timeout);
  }, [conditions, logic]);

  const handleSelectTemplate = (template: PolicyTemplate) => {
    setPolicyType(template.type);
    setLogic(template.conditions.logic);
    setConditions(
      template.conditions.conditions.map((c) => ({
        provider: c.provider,
        check: c.check,
        operator: c.operator,
        value: String(c.value ?? ''),
      })),
    );
    setMessage(template.message);
    setName(template.name);
    setTemplateId(template.id);
    setStep(3);
  };

  const isTypeValid = !!policyType;
  const isConditionsValid = conditions.some((c) => c.provider && c.check && c.operator);
  const isEnforcementValid = !!enforcementLevel;
  const isCreateReady = !!name.trim() && isTypeValid && isConditionsValid && isEnforcementValid;

  const getStepHint = useCallback(() => {
    if (step === 1 && !isTypeValid) return 'Select a policy type';
    if (step === 2 && !isConditionsValid) return 'Add at least one complete condition (provider, check, and operator)';
    if (step === 3 && !isEnforcementValid) return 'Choose an enforcement level';
    return '';
  }, [step, isTypeValid, isConditionsValid, isEnforcementValid]);

  const validateName = () => {
    const trimmed = name.trim();
    if (trimmed.length > 0 && trimmed.length < 2) {
      setNameError('Policy name must be at least 2 characters');
    } else if (trimmed.length > 64) {
      setNameError('Policy name must be 64 characters or fewer');
    } else if (trimmed && !/^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/.test(trimmed)) {
      setNameError('Must start with a letter or number');
    } else {
      setNameError('');
    }
  };

  const handleCreate = useCallback(async () => {
    if (!isCreateReady) return;
    setCreating(true);
    setError('');
    setFieldErrors(null);
    try {
      const policy = await apiClient.createPolicy({
        name: name.trim(),
        type: policyType,
        enforcementLevel,
        conditions: {
          logic,
          conditions: conditions
            .filter((c) => c.provider && c.check && c.operator)
            .map((c) => ({
              provider: c.provider,
              check: c.check,
              operator: c.operator,
              ...(c.value ? { value: isNaN(Number(c.value)) ? c.value : Number(c.value) } : {}),
            })),
        },
        repos,
        message: message || undefined,
        templateId,
      });
      router.push(`/policies/${policy.id}`);
    } catch (e) {
      const err = e as ApiError;
      if (err.details && Object.keys(err.details).length > 0) {
        setError('__structured__');
        setFieldErrors(err.details);
      } else {
        setError(err.message || 'Failed to create policy');
        setFieldErrors(null);
      }
      requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setCreating(false);
    }
  }, [isCreateReady, name, policyType, enforcementLevel, logic, conditions, repos, message, templateId, router]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target;
      if (
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLInputElement && target.type !== 'button')
      ) return;

      if (e.key === 'Enter' && !e.metaKey && step < 4) {
        e.preventDefault();
        const hint = getStepHint();
        if (!hint) setStep(step + 1);
      }
      if (e.key === 'Enter' && e.metaKey && isCreateReady) {
        e.preventDefault();
        handleCreate();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [step, isCreateReady, getStepHint, handleCreate]);

  return (
    <PageTransition>
      <div className="max-w-2xl mx-auto">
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
                <div className={cn('h-px w-8', step > s.id ? 'bg-accent/30' : 'bg-edge')} />
              )}
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-edge p-6 bg-surface-secondary/30">
          {step === 1 && (
            <motion.div key="type" initial={prefersReducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
              <PolicyTypePicker
                value={policyType}
                onChange={setPolicyType}
                templates={templates}
                onSelectTemplate={handleSelectTemplate}
              />
            </motion.div>
          )}
          {step === 2 && (
            <motion.div key="conditions" initial={prefersReducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
              <ClauseBuilder
                logic={logic}
                conditions={conditions}
                onLogicChange={setLogic}
                onConditionsChange={setConditions}
              />
            </motion.div>
          )}
          {step === 3 && (
            <motion.div key="enforcement" initial={prefersReducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
              <EnforcementPicker value={enforcementLevel} onChange={setEnforcementLevel} />
              <div className="mt-6">
                <label className="text-xs font-medium text-content-secondary flex items-center gap-1.5">
                  Violation Message (optional)
                  <span className="text-2xs text-content-tertiary font-normal">
                    — shown on GitHub commit status and in TinyOps violations
                  </span>
                </label>
                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  maxLength={500}
                  placeholder="Message shown when a PR doesn't meet this policy's requirements..."
                  rows={3}
                  className="mt-1.5 w-full px-3 py-2 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all resize-none"
                />
                {message.length > 0 && (
                  <p className={cn(
                    'text-2xs mt-1 text-right',
                    message.length >= 500 ? 'text-danger' :
                    message.length > 450 ? 'text-warning' : 'text-content-tertiary',
                  )}>
                    {500 - message.length} remaining
                  </p>
                )}
              </div>
            </motion.div>
          )}
          {step === 4 && (
            <motion.div key="scope" initial={prefersReducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
              <div className="mb-6">
                <label className="text-xs font-medium text-content-secondary">Policy Name</label>
                <input
                  type="text"
                  placeholder="e.g. require-tests"
                  value={name}
                  onChange={(e) => { setName(e.target.value); setNameError(''); }}
                  onBlur={validateName}
                  className={cn(
                    'mt-1.5 w-full h-9 px-3 rounded-lg bg-surface-secondary border text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all',
                    nameError ? 'border-danger/50' : 'border-edge',
                  )}
                />
                {nameError && (
                  <p className="text-2xs text-danger mt-1" role="alert">{nameError}</p>
                )}
              </div>
              <ScopePicker repos={repos} onChange={setRepos} />
            </motion.div>
          )}
        </div>

        {conditionWarnings.length > 0 && (
          <div className="mt-4 rounded-lg border border-warning/30 bg-warning/5 px-4 py-3">
            <p className="text-xs font-medium text-warning mb-1">Integration warnings</p>
            {conditionWarnings.map((w, i) => (
              <p key={i} className="text-xs text-content-tertiary">{w}</p>
            ))}
            <Link
              href="/integrations"
              className="inline-flex items-center gap-1 text-xs text-accent hover:text-accent-muted transition-colors mt-2"
            >
              Go to Integrations <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
        )}

        {error && (
          <motion.div
            ref={errorRef}
            tabIndex={-1}
            role="alert"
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
                Next
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
              <div aria-live="polite" className="absolute top-full mt-2 right-0 sm:right-auto">
                {showHint && (
                  <motion.p
                    initial={prefersReducedMotion ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="text-2xs text-warning max-w-[200px] sm:whitespace-nowrap sm:max-w-none"
                  >
                    {showHint}
                  </motion.p>
                )}
              </div>
            </div>
          ) : (
            <Button size="md" onClick={handleCreate} disabled={creating || !isCreateReady}>
              {creating ? 'Creating...' : 'Create Policy'}
            </Button>
          )}
        </div>
      </div>
    </PageTransition>
  );
}
