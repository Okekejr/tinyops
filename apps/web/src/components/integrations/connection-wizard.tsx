'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Check, ArrowLeft, ArrowRight, Loader2, Info, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient, ApiError } from '@/lib/api-client';
import { formatErrorForUser } from '@/lib/format-error';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import type { ProviderInfo } from '@/lib/integration-providers';

type Step = 'authorize' | 'configure' | 'verify';
const STEPS: Step[] = ['authorize', 'configure', 'verify'];

interface ConnectionWizardProps {
  provider: ProviderInfo;
  onClose: () => void;
  onConnect: (username?: string) => void;
  initialStep?: Step;
}

export function ConnectionWizard({ provider, onClose, onConnect, initialStep }: ConnectionWizardProps) {
  const [step, setStep] = useState<Step>(initialStep ?? 'authorize');
  const [values, setValues] = useState<Record<string, string>>({});
  const [validating, setValidating] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [success, setSuccess] = useState<{ username?: string } | null>(null);
  const [showAbandonConfirm, setShowAbandonConfirm] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    return () => { mountedRef.current = false; };
  }, []);

  const hasData = Object.values(values).some((v) => v.length > 0);
  const stepIndex = STEPS.indexOf(step);

  const handleClose = useCallback(() => {
    if (hasData && !success) {
      setShowAbandonConfirm(true);
    } else {
      onClose();
    }
  }, [hasData, success, onClose]);

  const handleAuthorize = async () => {
    setValidating(true);
    setError('');
    setFieldErrors({});
    try {
      const result = await apiClient.connectIntegration(provider.id, values) as {
        _username?: string;
        reenabledRules?: { id: string; name: string; mode: string }[];
        isReconnect?: boolean;
      };

      if (result.reenabledRules && result.reenabledRules.length > 0) {
        const liveCount = result.reenabledRules.filter(r => r.mode === 'live').length;
        const shadowCount = result.reenabledRules.filter(r => r.mode === 'shadow').length;
        const modeDetail = [
          liveCount > 0 && `${liveCount} enforcing`,
          shadowCount > 0 && `${shadowCount} monitoring`,
        ].filter(Boolean).join(', ');

        toast.success(
          `${provider.name} reconnected. ${result.reenabledRules.length} rules re-enabled`,
          { description: `Modes preserved: ${modeDetail}`, duration: 5000 },
        );
      } else if (result.isReconnect) {
        toast.success(`${provider.name} reconnected. No rules needed restoration.`);
      }

      setSuccess({ username: result._username });
      setStep('configure');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details?.fields) {
        const fields = e.details.fields as Record<string, string>;
        const { _root, ...fieldOnly } = fields;
        if (_root) setError(_root);
        setFieldErrors(fieldOnly);
        const firstKey = Object.keys(fieldOnly)[0];
        if (firstKey) {
          requestAnimationFrame(() => {
            document.getElementById(`wizard-${firstKey}`)?.focus();
          });
        }
      } else {
        setError(formatErrorForUser(e));
      }
    } finally {
      setValidating(false);
    }
  };

  const handleConfigure = () => {
    setStep('verify');
  };

  const handleVerify = async () => {
    try {
      await apiClient.verifyIntegration(provider.id);
      setTimeout(() => {
        if (mountedRef.current) onConnect(success?.username);
      }, 800);
    } catch {
      if (mountedRef.current) onConnect(success?.username);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={handleClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
        className="w-full max-w-md rounded-xl border border-edge bg-surface-secondary p-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary">
              <provider.icon className="h-5 w-5 text-content-primary" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-content-primary">Connect {provider.name}</h3>
              <p className="text-2xs text-content-tertiary">{provider.description}</p>
            </div>
          </div>
          <button onClick={handleClose} className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
            <X className="h-4 w-4 text-content-tertiary" />
          </button>
        </div>

        {/* Progress dots */}
        <div className="flex items-center justify-center gap-2 mb-6">
          {STEPS.map((s, i) => (
            <div key={s} className="flex items-center gap-2">
              <div className={cn(
                'h-2 w-2 rounded-full transition-colors',
                i <= stepIndex ? 'bg-accent' : 'bg-surface-tertiary',
              )} />
              {i < STEPS.length - 1 && <div className={cn('h-px w-6', i < stepIndex ? 'bg-accent' : 'bg-surface-tertiary')} />}
            </div>
          ))}
        </div>

        <AnimatePresence mode="wait">
          {/* Step 1: Authorize */}
          {step === 'authorize' && (
            <motion.div key="authorize" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="space-y-4">
              <div>
                <h4 className="text-xs font-medium text-content-primary mb-1">Step 1: Authorize</h4>
                <p className="text-2xs text-content-tertiary">Provide your credentials to connect {provider.name}.</p>
              </div>

              {provider.fields?.map((field) => (
                <div key={field.name} className="space-y-1.5">
                  <label htmlFor={`wizard-${field.name}`} className="text-xs font-medium text-content-secondary">{field.label}</label>
                  <input
                    id={`wizard-${field.name}`}
                    type={field.type ?? 'text'}
                    placeholder={field.placeholder}
                    value={values[field.name] ?? ''}
                    onChange={(e) => {
                      setValues({ ...values, [field.name]: e.target.value });
                      setFieldErrors((prev) => { const next = { ...prev }; delete next[field.name]; return next; });
                      setError('');
                    }}
                    autoComplete="off"
                    data-1p-ignore
                    data-lpignore="true"
                    data-form-type="other"
                    spellCheck={false}
                    aria-invalid={!!fieldErrors[field.name]}
                    aria-describedby={fieldErrors[field.name] ? `wizard-${field.name}-error` : undefined}
                    className={cn(
                      'w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all',
                      field.type === 'password' && 'font-mono',
                    )}
                  />
                  {fieldErrors[field.name] && (
                    <p id={`wizard-${field.name}-error`} className="text-2xs text-danger" aria-live="polite">
                      {fieldErrors[field.name]}
                    </p>
                  )}
                  {field.helpUrl ? (
                    <a href={field.helpUrl} target="_blank" rel="noopener noreferrer" className="text-2xs text-accent hover:underline inline-flex items-center gap-1">
                      {field.helpText ?? 'Where to find this'} <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  ) : field.helpText ? (
                    <p className="text-2xs text-content-tertiary">{field.helpText}</p>
                  ) : null}
                </div>
              ))}

              {provider.scopeHint && (
                <p className="text-2xs text-content-tertiary flex items-center gap-1.5">
                  <Info className="h-3 w-3 shrink-0" />
                  {provider.scopeHint}
                </p>
              )}

              {error && <p className="text-xs text-danger" role="alert">{error}</p>}

              <Button
                size="md"
                className="w-full mt-2"
                disabled={validating || !provider.fields?.every((f) => values[f.name])}
                onClick={handleAuthorize}
              >
                {validating ? (
                  <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Validating...</>
                ) : (
                  <>Authorize <ArrowRight className="h-3.5 w-3.5" /></>
                )}
              </Button>

              <a
                href={`https://docs.tinyops.cc/integrations/${provider.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="block text-center text-2xs text-accent hover:underline"
              >
                Learn about connecting {provider.name}
              </a>
            </motion.div>
          )}

          {/* Step 2: Configure */}
          {step === 'configure' && (
            <motion.div key="configure" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="space-y-4">
              <div>
                <h4 className="text-xs font-medium text-content-primary mb-1">Step 2: Configure</h4>
                <p className="text-2xs text-content-tertiary">Choose how {provider.name} integrates with TinyOps.</p>
              </div>

              <div className="rounded-lg border border-edge bg-surface-primary/50 p-4 text-center">
                <p className="text-xs text-content-tertiary">
                  Configuration options will be available once the backend supports repo/channel selection.
                </p>
              </div>

              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setStep('authorize')}>
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                </Button>
                <Button size="sm" className="flex-1" onClick={handleConfigure}>
                  Use defaults <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </motion.div>
          )}

          {/* Step 3: Verify */}
          {step === 'verify' && (
            <motion.div key="verify" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="space-y-4">
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', bounce: 0.5, duration: 0.5 }}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-success/10 mx-auto"
              >
                <Check className="h-7 w-7 text-success" />
              </motion.div>

              <div className="text-center">
                <p className="text-sm font-medium text-content-primary">
                  Connected{success?.username ? ` as @${success.username}` : ''}
                </p>
                <p className="text-2xs text-content-tertiary mt-1">
                  Here&apos;s what TinyOps can now do with {provider.name}:
                </p>
              </div>

              {provider.capabilities && (
                <ul className="space-y-1.5">
                  {provider.capabilities.map((cap) => (
                    <li key={cap} className="flex items-center gap-2 text-xs text-content-secondary">
                      <Check className="h-3 w-3 text-success shrink-0" />
                      {cap}
                    </li>
                  ))}
                </ul>
              )}

              <Button size="md" className="w-full" onClick={handleVerify}>
                Create your first rule
              </Button>
              <button
                onClick={() => onConnect(success?.username)}
                className="block w-full text-center text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
              >
                Skip for now
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* Abandonment confirmation */}
      {showAbandonConfirm && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40"
          onClick={() => setShowAbandonConfirm(false)}
        >
          <div className="w-full max-w-xs rounded-xl border border-edge bg-surface-secondary p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <p className="text-sm font-medium text-content-primary">
              You haven&apos;t finished connecting {provider.name}. Discard progress?
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setShowAbandonConfirm(false)}>Continue</Button>
              <Button variant="danger" size="sm" onClick={onClose}>Discard</Button>
            </div>
          </div>
        </motion.div>
      )}
    </motion.div>
  );
}
