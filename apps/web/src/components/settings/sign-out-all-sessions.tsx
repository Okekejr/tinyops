'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { SecurityRecoverySteps } from './security-recovery-steps';

interface SignOutAllSessionsProps {
  sessionCount: number;
  onSuccess?: () => void;
}

export function SignOutAllSessions({ sessionCount, onSuccess }: SignOutAllSessionsProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ revokedCount: number } | null>(null);

  if (sessionCount <= 1 && !result) return null;

  const handleSignOutAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await apiClient.invalidateSessions();
      setResult({ revokedCount: response.revokedCount });
      onSuccess?.();
    } catch {
      setError('Unable to sign out sessions right now. Please try again in a moment.');
    } finally {
      setLoading(false);
    }
  };

  if (result) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="space-y-4"
      >
        <div className="rounded-xl border border-accent/20 bg-accent/5 p-5" aria-live="assertive">
          <div className="flex items-center gap-2 mb-2">
            <Check className="h-4 w-4 text-accent" />
            <span className="text-sm font-medium text-content-primary">
              {result.revokedCount} session{result.revokedCount !== 1 ? 's were' : ' was'} signed out
            </span>
          </div>
          <p className="text-xs text-content-tertiary">
            All other devices will need to sign in again. A confirmation email has been sent.
          </p>
        </div>

        <SecurityRecoverySteps />
      </motion.div>
    );
  }

  return (
    <div className="rounded-xl border border-status-warning/20 bg-status-warning-subtle/30 p-5">
      <div className="flex items-start gap-3">
        <AlertTriangle className="h-4 w-4 text-status-warning mt-0.5 shrink-0" />
        <div className="flex-1 space-y-3">
          <div>
            <h4 className="text-sm font-medium text-content-primary">Sign Out All Other Sessions</h4>
            <p className="text-xs text-content-tertiary mt-1">
              This will immediately end all other sessions. Those devices will need to sign in again.
            </p>
          </div>

          {error && (
            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="text-xs text-status-danger"
            >
              {error}
            </motion.p>
          )}

          <Button
            variant="warning"
            size="sm"
            loading={loading}
            onClick={handleSignOutAll}
          >
            Sign Out All
          </Button>
        </div>
      </div>
    </div>
  );
}
