'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, Check, Loader2, AlertTriangle, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';
import { CopyButton } from '@/components/ui/copy-button';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';

interface Props {
  startStep: number;
  orgId: string;
  onClose: () => void;
  onComplete: () => void;
}

const PROGRESS = [33, 66, 100];
const MAX_POLL_ATTEMPTS = 60;

export function PolicyWebhookSetup({ startStep, orgId, onClose, onComplete }: Props) {
  const [step, setStep] = useState(startStep);
  const [secret, setSecret] = useState<string | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState(false);
  const [saved, setSaved] = useState(false);
  const [verified, setVerified] = useState(false);
  const [pollCount, setPollCount] = useState(0);
  const [pollStopped, setPollStopped] = useState(false);
  const [consecutiveErrors, setConsecutiveErrors] = useState(0);
  const [githubOrg, setGithubOrg] = useState('');
  const reducedMotion = useReducedMotion();

  const handleGenerate = async () => {
    setGenerating(true);
    setGenError(false);
    try {
      const result = await apiClient.generatePolicyWebhookSecret();
      setSecret(result.secret);
      setWebhookUrl(result.webhookUrl);
    } catch {
      setGenError(true);
    } finally {
      setGenerating(false);
    }
  };

  const startPolling = useCallback(() => {
    setPollCount(0);
    setPollStopped(false);
    setConsecutiveErrors(0);
    setVerified(false);
  }, []);

  useEffect(() => {
    if (step !== 3 || verified || pollStopped) return;

    const interval = setInterval(async () => {
      setPollCount((c) => {
        if (c >= MAX_POLL_ATTEMPTS) {
          setPollStopped(true);
          return c;
        }
        return c + 1;
      });

      try {
        const res = await apiClient.getPolicyWebhookLastDelivery();
        if (res.receivedAt) {
          setVerified(true);
          setConsecutiveErrors(0);
        }
      } catch {
        setConsecutiveErrors((e) => e + 1);
        // intentional: individual poll failures tracked via consecutiveErrors; stall UI shows after threshold
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [step, verified, pollStopped]);

  useEffect(() => {
    if (step === 3 && !verified && !pollStopped) {
      startPolling();
    }
  }, [step, startPolling, verified, pollStopped]);

  const elapsed = pollCount * 3;
  const animDuration = reducedMotion ? 0 : 0.3;

  return (
    <Sheet
      open={true}
      onClose={onClose}
      title="Set Up Policy Webhook"
      description={`Step ${step} of 3`}
      width="max-w-lg"
    >
      <div className="space-y-6">
        <div className="h-1 rounded-full bg-surface-tertiary overflow-hidden -mt-2" role="progressbar" aria-valuenow={PROGRESS[step - 1]} aria-label="Setup progress">
          <motion.div
            className="h-full bg-accent rounded-full"
            initial={{ width: 0 }}
            animate={{ width: `${PROGRESS[step - 1]}%` }}
            transition={{ duration: animDuration, ease: 'easeOut' }}
          />
        </div>

        {step === 1 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-sm font-medium text-content-primary mb-2">Generate Signing Secret</h3>
              <p className="text-xs text-content-tertiary">
                TinyOps will generate a cryptographic key used to verify that incoming webhooks are genuinely from GitHub. You will paste this into your GitHub webhook settings in the next step.
              </p>
            </div>

            {!secret && !genError && (
              <Button size="md" onClick={handleGenerate} disabled={generating} className="w-full">
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Generating...
                  </>
                ) : (
                  'Generate Secret'
                )}
              </Button>
            )}

            {genError && (
              <div className="rounded-lg bg-warning/5 border border-warning/20 p-4 space-y-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
                  <p className="text-xs text-content-secondary">Unable to generate secret. Check your connection and try again.</p>
                </div>
                <Button size="sm" variant="secondary" onClick={handleGenerate} disabled={generating}>
                  {generating ? 'Retrying...' : 'Retry'}
                </Button>
              </div>
            )}

            {secret && (
              <div className="space-y-4">
                <div className="rounded-lg border border-warning/30 bg-warning/5 p-3">
                  <p className="text-xs text-content-secondary mb-2">
                    Keep this secret secure. It is stored encrypted and accessible only to organization owners and admins.
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-xs font-mono text-content-primary bg-surface-primary rounded px-2 py-1.5 break-all select-all">
                      {secret}
                    </code>
                    <CopyButton value={secret} label="Copy signing secret" />
                  </div>
                </div>
                {!saved ? (
                  <Button
                    size="md"
                    className="w-full"
                    onClick={() => setSaved(true)}
                    variant="secondary"
                  >
                    I&apos;ve saved this secret
                  </Button>
                ) : (
                  <Button
                    size="md"
                    className="w-full"
                    onClick={() => setStep(2)}
                    variant="primary"
                  >
                    Continue
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-sm font-medium text-content-primary mb-2">Configure GitHub</h3>
              <p className="text-xs text-content-tertiary">
                Add a new webhook in your GitHub settings (org or repo level) with these values:
              </p>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-2xs font-medium text-content-tertiary">1. Payload URL</label>
                <div className="flex items-center gap-2">
                  <code className="flex-1 h-9 flex items-center px-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono text-content-secondary overflow-x-auto whitespace-nowrap">
                    {webhookUrl}
                  </code>
                  <CopyButton value={webhookUrl} label="Copy payload URL" />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-2xs font-medium text-content-tertiary">2. Content type</label>
                <div className="flex items-center gap-2 h-9 px-3 rounded-lg bg-surface-secondary/50 border border-edge/50 text-xs text-content-tertiary">
                  <Check className="h-3.5 w-3.5 text-success" />
                  application/json
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-2xs font-medium text-content-tertiary">3. Secret</label>
                <div className="flex items-center gap-2">
                  <code className="flex-1 h-9 flex items-center px-3 rounded-lg bg-surface-secondary border border-accent/20 ring-1 ring-accent/10 text-xs font-mono text-content-primary overflow-x-auto whitespace-nowrap">
                    {secret ?? '••••••••'}
                  </code>
                  {secret && <CopyButton value={secret} label="Copy secret" />}
                </div>
              </div>
            </div>

            <div className="rounded-lg bg-surface-secondary/50 border border-edge p-3 space-y-2">
              <p className="text-xs font-medium text-content-primary">Events to subscribe:</p>
              <ol className="text-xs text-content-secondary space-y-1 list-decimal list-inside">
                <li>In GitHub, select &quot;Let me select individual events&quot;</li>
                <li>Check <strong>Pull requests</strong> from the list</li>
              </ol>
              <p className="text-2xs text-content-tertiary">
                Do not use &quot;Just the push event&quot; (the default). Push events will not trigger policy evaluations.
              </p>
            </div>

            <div className="space-y-2">
              <div className="space-y-1.5">
                <label className="text-2xs font-medium text-content-tertiary">GitHub organization or username</label>
                <input
                  type="text"
                  value={githubOrg}
                  onChange={(e) => setGithubOrg(e.target.value.trim())}
                  placeholder="e.g., my-org or your-username"
                  className="w-full h-8 px-3 rounded-lg bg-surface-primary border border-edge text-xs text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                />
                <p className="text-2xs text-content-tertiary">
                  For organizations: github.com/organizations/YOUR-ORG/settings/hooks
                  <br />
                  For personal repos: github.com/YOUR-USER/YOUR-REPO/settings/hooks
                </p>
              </div>
              {githubOrg && (
                <div className="flex flex-col gap-1.5">
                  <a
                    href={`https://github.com/organizations/${githubOrg}/settings/hooks/new`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-accent hover:underline"
                  >
                    Open org-level settings for {githubOrg} <ExternalLink className="h-3 w-3" />
                  </a>
                  <a
                    href={`https://github.com/${githubOrg}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-content-tertiary hover:text-content-secondary hover:underline"
                  >
                    Or add per-repo in Settings → Webhooks on any repo <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              )}
            </div>

            <div className="rounded-lg bg-accent/5 border border-accent/10 p-3">
              <p className="text-xs text-content-secondary">
                Org-level webhooks cover all repositories automatically. For personal accounts without an organization, add the webhook to each repo individually via its Settings → Webhooks page.
              </p>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <Button variant="ghost" size="sm" onClick={() => setStep(1)}>Back</Button>
              <Button size="sm" onClick={() => setStep(3)}>I&apos;ve configured this</Button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-sm font-medium text-content-primary mb-2">Verify Connection</h3>
              <p className="text-xs text-content-tertiary">
                Once you save the webhook in GitHub, a ping event will be sent automatically.
              </p>
            </div>

            {!verified ? (
              <div className="rounded-xl border border-edge bg-surface-secondary/30 p-6 text-center space-y-3">
                {!pollStopped ? (
                  <>
                    <div className="flex items-center justify-center gap-2">
                      <span className="relative flex h-3 w-3">
                        <span className={cn('absolute inset-0 rounded-full bg-accent', !reducedMotion && 'animate-ping opacity-40')} />
                        <span className="relative inline-flex h-3 w-3 rounded-full bg-accent" />
                      </span>
                      <span className="text-sm text-content-primary">Listening for GitHub ping...</span>
                    </div>
                    {elapsed >= 10 && elapsed < 20 && (
                      <p className="text-xs text-content-tertiary">Usually takes 1-5 seconds...</p>
                    )}
                    {elapsed >= 20 && elapsed < 30 && (
                      <p className="text-xs text-warning">Taking longer than usual. Make sure you saved the webhook in GitHub.</p>
                    )}
                    {elapsed >= 30 && (
                      <div className="text-left space-y-2 mt-4">
                        <p className="text-xs font-medium text-content-secondary">Troubleshooting:</p>
                        <ul className="text-xs text-content-tertiary space-y-1 list-disc list-inside">
                          <li>Verify the payload URL matches exactly</li>
                          <li>Confirm content type is application/json</li>
                          <li>Make sure you selected &quot;Let me select individual events&quot; and checked &quot;Pull requests&quot;</li>
                          <li>Check the secret has no trailing whitespace</li>
                        </ul>
                      </div>
                    )}
                    {consecutiveErrors >= 3 && (
                      <p className="text-xs text-warning">Connection check temporarily failed. We&apos;ll keep trying.</p>
                    )}
                  </>
                ) : (
                  <div className="space-y-3">
                    <p className="text-sm text-content-secondary">No ping received after 3 minutes.</p>
                    <Button size="sm" variant="secondary" onClick={startPolling}>Try Again</Button>
                  </div>
                )}
              </div>
            ) : (
              <motion.div
                initial={reducedMotion ? {} : { scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={reducedMotion ? { duration: 0 } : { type: 'spring', bounce: 0.4 }}
                className="rounded-xl border border-success/20 bg-success/5 p-6 text-center space-y-2"
              >
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-success/10">
                  <Check className="h-5 w-5 text-success" />
                </div>
                <p className="text-sm font-medium text-content-primary">Connection verified</p>
                <p className="text-xs text-content-tertiary">Policy enforcement is now active.</p>
              </motion.div>
            )}

            <div className="flex items-center justify-between pt-2">
              <Button variant="ghost" size="sm" onClick={() => setStep(2)}>Back</Button>
              <div className="flex items-center gap-3">
                {!verified && (
                  <button onClick={onComplete} className="text-xs text-content-tertiary hover:text-content-secondary">
                    Skip verification
                  </button>
                )}
                {verified && (
                  <Button size="sm" onClick={onComplete}>Done</Button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
