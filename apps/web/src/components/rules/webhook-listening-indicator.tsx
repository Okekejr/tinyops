'use client';

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle, Loader2 } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { CopyButton } from '@/components/ui/copy-button';
import { getWebhookUrl } from '@/lib/api-client';

const INITIAL_POLL_INTERVAL = 3000;
const SLOW_POLL_INTERVAL = 5000;
const CONCERNED_POLL_INTERVAL = 8000;
const PATIENT_THRESHOLD = 20;
const CONCERNED_THRESHOLD = 60;
const MAX_POLL_COUNT = 100;
const MAX_RESUMES = 2;

type PollTier = 'listening' | 'patient' | 'concerned' | 'timeout';

interface WebhookListeningIndicatorProps {
  ruleId: string;
  webhookSecret: string;
  onFirstDelivery?: (payload: unknown) => void;
  onSkip?: () => void;
}

export function WebhookListeningIndicator({ ruleId, webhookSecret, onFirstDelivery, onSkip }: WebhookListeningIndicatorProps) {
  const [received, setReceived] = useState(false);
  const [payload, setPayload] = useState<unknown>(null);
  const [tier, setTier] = useState<PollTier>('listening');
  const [consecutiveFailures, setConsecutiveFailures] = useState(0);
  const [checking, setChecking] = useState(false);

  const intervalRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollCountRef = useRef(0);
  const mountedRef = useRef(true);
  const resumeCountRef = useRef(0);
  const callbackRef = useRef(onFirstDelivery);
  callbackRef.current = onFirstDelivery;
  const tierRef = useRef<PollTier>('listening');

  const webhookUrl = getWebhookUrl(ruleId);
  const curlCommand = `curl -X POST ${webhookUrl} \\\n  -H "Content-Type: application/json" \\\n  -H "X-Webhook-Secret: ${webhookSecret}" \\\n  -d '{"event": "test", "data": {}}'`;

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  function deriveTier(count: number): PollTier {
    if (count >= MAX_POLL_COUNT) return 'timeout';
    if (count >= CONCERNED_THRESHOLD) return 'concerned';
    if (count >= PATIENT_THRESHOLD) return 'patient';
    return 'listening';
  }

  function getPollInterval(): number {
    const count = pollCountRef.current;
    if (count >= CONCERNED_THRESHOLD) return CONCERNED_POLL_INTERVAL;
    if (count >= PATIENT_THRESHOLD) return SLOW_POLL_INTERVAL;
    return INITIAL_POLL_INTERVAL;
  }

  async function poll(): Promise<boolean> {
    try {
      const deliveries = await apiClient.getRuleDeliveries(ruleId, 1, 0);
      if (!mountedRef.current) return false;
      if (deliveries.length > 0) {
        setReceived(true);
        setPayload(deliveries[0].requestBody);
        callbackRef.current?.(deliveries[0].requestBody);
        if (intervalRef.current) clearTimeout(intervalRef.current);
        intervalRef.current = null;
        return true;
      }
      setConsecutiveFailures(0);
      return false;
    } catch {
      if (!mountedRef.current) return false;
      setConsecutiveFailures(prev => prev + 1);
      return false;
    }
  }

  function startPolling() {
    if (intervalRef.current) clearTimeout(intervalRef.current);
    intervalRef.current = null;

    const scheduleNext = () => {
      if (!mountedRef.current) return;
      intervalRef.current = setTimeout(() => {
        if (!mountedRef.current) return;
        pollCountRef.current++;
        const newTier = deriveTier(pollCountRef.current);
        if (newTier !== tierRef.current) {
          tierRef.current = newTier;
          setTier(newTier);
        }
        if (newTier === 'timeout') {
          intervalRef.current = null;
          return;
        }
        poll();
        scheduleNext();
      }, getPollInterval());
    };
    scheduleNext();
  }

  useEffect(() => {
    if (received) return;
    poll();
    startPolling();
    return () => {
      if (intervalRef.current) clearTimeout(intervalRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ruleId]);

  useEffect(() => {
    if (tier === 'timeout' && intervalRef.current) {
      clearTimeout(intervalRef.current);
      intervalRef.current = null;
    }
  }, [tier]);

  useEffect(() => {
    const handler = async () => {
      if (document.hidden) {
        if (intervalRef.current) {
          clearTimeout(intervalRef.current);
          intervalRef.current = null;
        }
      } else if (!received && tierRef.current !== 'timeout') {
        setChecking(true);
        const found = await poll();
        if (mountedRef.current) {
          setChecking(false);
          if (!found && !intervalRef.current) {
            startPolling();
          }
        }
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [received]);

  function handleResume() {
    if (resumeCountRef.current >= MAX_RESUMES) return;
    resumeCountRef.current++;
    pollCountRef.current = 0;
    setTier('listening');
    setConsecutiveFailures(0);
    startPolling();
  }

  const showConnectionError = consecutiveFailures >= 3;

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary/30 p-5">
      <AnimatePresence mode="wait">
        {received ? (
          <motion.div
            key="received"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="space-y-3"
          >
            <div className="flex items-center gap-3">
              <motion.div
                initial={{ scale: 0.8 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', bounce: 0.4 }}
              >
                <CheckCircle className="h-5 w-5 text-success" />
              </motion.div>
              <p className="text-sm font-medium text-content-primary">Webhook received!</p>
            </div>
            {payload != null && (
              <pre className="rounded-lg bg-surface-primary border border-edge px-4 py-3 text-xs font-mono text-content-secondary overflow-x-auto max-h-32">
                {String(JSON.stringify(payload, null, 2))}
              </pre>
            )}
            <p className="text-xs text-content-tertiary">
              Switch to the Activity tab to explore the payload and see template variables.
            </p>
          </motion.div>
        ) : checking ? (
          <motion.div
            key="checking"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="flex items-center gap-2"
          >
            <Loader2 className="h-3 w-3 animate-spin text-accent" />
            <span className="text-sm text-content-secondary">Checking...</span>
          </motion.div>
        ) : showConnectionError ? (
          <motion.div
            key="error"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="space-y-3"
          >
            <div className="flex items-center gap-3">
              <div className="h-3 w-3 rounded-full bg-danger" />
              <p className="text-sm font-medium text-content-primary">Connection issue</p>
            </div>
            <p className="text-xs text-content-tertiary">
              Could not reach the server after multiple attempts. Check your connection.
            </p>
            <button
              onClick={() => { setConsecutiveFailures(0); poll(); }}
              className="text-xs text-accent hover:underline"
            >
              Retry now
            </button>
          </motion.div>
        ) : (
          <motion.div
            key={tier}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="space-y-4"
            aria-live="polite"
          >
            {/* Tier: Listening */}
            {tier === 'listening' && (
              <>
                <div className="flex items-center gap-3">
                  <motion.div
                    className="h-3 w-3 rounded-full bg-accent"
                    animate={{ scale: [1, 1.3, 1], opacity: [1, 0.6, 1] }}
                    transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
                    aria-hidden="true"
                  />
                  <p className="text-sm font-medium text-content-primary">Listening for incoming webhooks...</p>
                </div>
                <p className="text-xs text-content-secondary">
                  Waiting for your service to send a notification to this URL confirming the connection is working.
                </p>
                <p className="text-xs text-content-tertiary">
                  Send a POST request to the URL above from your service, or test with cURL:
                </p>
              </>
            )}

            {/* Tier: Patient */}
            {tier === 'patient' && (
              <>
                <div className="flex items-center gap-3">
                  <motion.div
                    className="h-3 w-3 rounded-full bg-accent"
                    animate={{ scale: [1, 1.3, 1], opacity: [1, 0.6, 1] }}
                    transition={{ duration: 2.5, repeat: Infinity, ease: 'easeInOut' }}
                    aria-hidden="true"
                  />
                  <p className="text-sm font-medium text-content-primary">Still listening...</p>
                </div>
                <p className="text-xs text-content-secondary">
                  This can take a moment if your service hasn&apos;t fired the event yet.
                  Make sure your service is sending to the correct URL above.
                </p>
              </>
            )}

            {/* Tier: Concerned */}
            {tier === 'concerned' && (
              <>
                <div className="flex items-center gap-3">
                  <motion.div
                    className="h-3 w-3 rounded-full bg-warning"
                    animate={{ scale: [1, 1.3, 1], opacity: [1, 0.6, 1] }}
                    transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
                    aria-hidden="true"
                  />
                  <p className="text-sm font-medium text-content-primary">Taking longer than expected</p>
                </div>
                <p className="text-xs text-content-secondary">
                  Your webhook URL is ready and waiting. The delay usually means the sending service hasn&apos;t fired yet.
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => { poll(); }}
                    className="text-xs text-accent hover:underline font-medium"
                  >
                    Check now
                  </button>
                  <span className="text-xs text-content-tertiary">·</span>
                  {onSkip && (
                    <button
                      onClick={onSkip}
                      className="text-xs text-content-tertiary hover:text-content-secondary"
                    >
                      Skip for now
                    </button>
                  )}
                </div>
              </>
            )}

            {/* Tier: Timeout */}
            {tier === 'timeout' && (
              <>
                <div className="flex items-center gap-3">
                  <div className="h-3 w-3 rounded-full bg-content-tertiary" />
                  <p className="text-sm font-medium text-content-primary">No webhook received</p>
                </div>
                <p className="text-xs text-content-secondary">Here&apos;s what to check:</p>
                <ul className="text-xs text-content-tertiary space-y-1 list-disc pl-4">
                  <li>Verify your service is configured to send to this URL</li>
                  <li>Check that the request is a POST with Content-Type: application/json</li>
                  <li>Confirm no firewall or network is blocking the request</li>
                </ul>
                <div className="flex gap-3">
                  {resumeCountRef.current < MAX_RESUMES && (
                    <button
                      onClick={handleResume}
                      className="text-xs text-accent hover:underline font-medium"
                    >
                      Resume listening
                    </button>
                  )}
                  {onSkip && (
                    <button
                      onClick={onSkip}
                      className="text-xs text-content-tertiary hover:text-content-secondary"
                    >
                      Skip for now
                    </button>
                  )}
                </div>
                {resumeCountRef.current >= MAX_RESUMES && (
                  <p className="text-xs text-content-tertiary">
                    You can always test this later from the rule&apos;s Activity tab.
                  </p>
                )}
              </>
            )}

            {/* cURL command (shown in listening and patient tiers) */}
            {(tier === 'listening' || tier === 'patient') && (
              <div className="relative">
                <pre className="rounded-lg bg-surface-primary border border-edge px-4 py-3 text-xs font-mono text-content-secondary overflow-x-auto whitespace-pre">
                  {curlCommand}
                </pre>
                <div className="absolute top-2 right-2">
                  <CopyButton value={curlCommand} label="Copy cURL command" variant="ghost" />
                </div>
              </div>
            )}

            {/* Help link — always visible */}
            <a
              href="https://docs.tinyops.cc/webhooks/setup"
              target="_blank"
              rel="noopener noreferrer"
              className="text-2xs text-content-tertiary hover:text-accent transition-colors"
            >
              Having trouble? View the setup guide →
            </a>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
