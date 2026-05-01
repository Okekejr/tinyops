'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Check, Loader2, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { formatErrorForUser } from '@/lib/format-error';
import type { ProviderInfo } from '@/lib/integration-providers';

interface UpdateCredentialsModalProps {
  provider: ProviderInfo;
  onClose: () => void;
  onUpdated: () => void;
}

export function UpdateCredentialsModal({ provider, onClose, onUpdated }: UpdateCredentialsModalProps) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [validating, setValidating] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const handleUpdate = async () => {
    setValidating(true);
    setError('');
    try {
      await apiClient.connectIntegration(provider.id, values);
      setSuccess(true);
      setTimeout(() => onUpdated(), 1200);
    } catch (e) {
      setError(formatErrorForUser(e));
    } finally {
      setValidating(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
        className="w-full max-w-md rounded-xl border border-edge bg-surface-secondary p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary">
              <provider.icon className="h-5 w-5 text-content-primary" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-content-primary">Update {provider.name} Credentials</h3>
              <p className="text-2xs text-content-tertiary">Your existing rules will remain active.</p>
            </div>
          </div>
          <button onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
            <X className="h-4 w-4 text-content-tertiary" />
          </button>
        </div>

        <AnimatePresence mode="wait">
          {success ? (
            <motion.div
              key="success"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="flex flex-col items-center gap-3 py-8"
            >
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', bounce: 0.5, duration: 0.5 }}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-success/10"
              >
                <Check className="h-6 w-6 text-success" />
              </motion.div>
              <p className="text-sm font-medium text-content-primary">Credentials updated</p>
            </motion.div>
          ) : (
            <motion.div key="form" className="space-y-4">
              {provider.fields?.map((field) => (
                <div key={field.name} className="space-y-1.5">
                  <label className="text-xs font-medium text-content-secondary">New {field.label}</label>
                  <input
                    type={field.type ?? 'text'}
                    placeholder={field.placeholder}
                    value={values[field.name] ?? ''}
                    onChange={(e) => setValues({ ...values, [field.name]: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                  />
                </div>
              ))}

              {provider.scopeHint && (
                <p className="text-2xs text-content-tertiary flex items-center gap-1.5">
                  <Info className="h-3 w-3 shrink-0" />
                  {provider.scopeHint}
                </p>
              )}

              {error && <p className="text-xs text-danger" role="alert">{error}</p>}

              <div className="flex gap-2 pt-2">
                <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
                <Button
                  size="sm"
                  className="flex-1"
                  disabled={validating || !provider.fields?.every((f) => values[f.name])}
                  onClick={handleUpdate}
                >
                  {validating ? (
                    <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Validating...</>
                  ) : (
                    'Update Credentials'
                  )}
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}
