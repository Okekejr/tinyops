'use client';

import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarOff, ShieldCheck } from 'lucide-react';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

function timeUntil(dateStr: string): string {
  const ms = new Date(dateStr).getTime() - Date.now();
  if (ms <= 0) return 'now';
  const hours = Math.floor(ms / 3_600_000);
  const mins = Math.floor((ms % 3_600_000) / 60_000);
  if (hours > 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function ActiveFreezeBanner() {
  const [dismissed, setDismissed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [ending, setEnding] = useState(false);

  const { data, refresh } = usePoll(
    () => apiClient.getFreezeStatus(),
    60_000,
  );

  const frozen = data?.frozen;
  const activeWindow = data?.activeWindow;

  if (!frozen || !activeWindow || dismissed) return null;

  const handleEndEarly = async () => {
    setDismissed(true);
    setConfirming(false);
    try {
      await apiClient.endFreezeWindowEarly(activeWindow.id);
      toast.success('Freeze ended. Rules will resume on their next trigger.');
      refresh();
    } catch (e) {
      setDismissed(false);
      showErrorToast(e);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: 'auto' }}
        exit={{ opacity: 0, height: 0 }}
        role="alert"
        aria-live="assertive"
        className="border-b border-warning/20 bg-warning/10 px-8 py-2.5"
      >
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 flex-shrink-0">
            <CalendarOff className="h-4 w-4 text-warning" />
            <ShieldCheck className="h-3 w-3 text-success" aria-label="Freeze window is actively enforcing" />
          </div>
          <span className="text-xs text-warning">
            Freeze window active: <span className="font-medium">&quot;{activeWindow.name}&quot;</span>
            {' '}(ends in {timeUntil(activeWindow.endsAt)})
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Link href="/schedules" className="text-2xs text-warning/70 hover:text-warning transition-colors">
              View
            </Link>
            {confirming ? (
              <div className="flex items-center gap-1.5" aria-live="assertive">
                <span className="text-2xs text-warning/70">Rules will resume immediately.</span>
                <Button variant="danger" size="sm" onClick={handleEndEarly} disabled={ending}>
                  {ending ? 'Ending...' : 'Confirm'}
                </Button>
                <button onClick={() => setConfirming(false)} className="text-2xs text-content-tertiary hover:text-content-secondary">
                  Cancel
                </button>
              </div>
            ) : (
              <button
                onClick={() => setConfirming(true)}
                className="text-2xs text-warning/70 hover:text-warning transition-colors"
              >
                End Early
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
