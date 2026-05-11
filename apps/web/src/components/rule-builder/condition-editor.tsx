'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Link2, ChevronDown } from 'lucide-react';
import { RepoPickerCombobox } from './repo-picker';
import { PatternInput } from '@/components/ui/pattern-input';
import { apiClient } from '@/lib/api-client';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { isGlobOperator } from '@tinyops/shared';

const providers = ['github', 'vercel', 'supabase', 'slack', 'webhook_payload'];

const providerLabels: Record<string, string> = {
  github: 'GitHub',
  vercel: 'Vercel',
  supabase: 'Supabase',
  slack: 'Slack',
  webhook_payload: 'Webhook Payload',
};

const operators = [
  { value: 'gt', label: '> greater than' },
  { value: 'lt', label: '< less than' },
  { value: 'eq', label: '= equals' },
  { value: 'gte', label: '>= at least' },
  { value: 'lte', label: '<= at most' },
  { value: 'contains', label: 'contains' },
  { value: 'not_contains', label: 'does not contain' },
  { value: 'matches', label: 'matches pattern' },
  { value: 'none_match', label: 'none match' },
  { value: 'any_match', label: 'any match' },
  { value: 'is_empty', label: 'is empty' },
  { value: 'is_not_empty', label: 'is not empty' },
];

const operatorLabels: Record<string, string> = {
  gt: 'is greater than',
  lt: 'is less than',
  gte: 'is at least',
  lte: 'is at most',
  eq: 'equals',
  contains: 'contains',
  not_contains: 'does not contain',
  none_match: 'has no files matching',
  any_match: 'has files matching',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
  matches: 'matches',
};

const checkLabels: Record<string, string> = {
  'pr.age': 'PR age',
  'pr.lines_changed': 'lines changed',
  'repo.open_issues': 'open issues',
  'repo.open_prs': 'open PRs',
  'billing.mtd': 'month-to-date cost',
  'channel.member_count': 'channel member count',
};

interface ConditionEditorProps {
  condition: {
    provider: string;
    check: string;
    operator: string;
    value: string | number | boolean;
    repo?: string;
    channel?: string;
  };
  onChange: (condition: { provider: string; check: string; operator: string; value: string | number | boolean; repo?: string; channel?: string }) => void;
  onSkip: () => void;
}

function conditionWouldPass(
  operator: string,
  actualValue: unknown,
  expectedValue: string | number | boolean,
): boolean {
  const actual = Number(actualValue);
  const expected = Number(expectedValue);
  if (isNaN(actual) || isNaN(expected)) return false;
  switch (operator) {
    case 'gt': return actual > expected;
    case 'gte': return actual >= expected;
    case 'lt': return actual < expected;
    case 'lte': return actual <= expected;
    case 'eq': return actual === expected;
    default: return false;
  }
}

function friendlyPreviewError(error: string): string {
  if (error.includes('not found') || error.includes('404')) {
    return 'Repository not found. Check the repo name or your GitHub access.';
  }
  if (error.includes('rate limit') || error.includes('403')) {
    return 'GitHub rate limit reached. This is a temporary GitHub quota — try again in a few minutes.';
  }
  if (error.includes('429') || error.includes('RATE_LIMITED')) {
    return 'Too many preview requests. Wait a moment and try again.';
  }
  if (error.includes('401') || error.includes('Bad credentials')) {
    return 'GitHub connection expired. Reconnect in Integrations.';
  }
  if (error.includes('timed out') || error.includes('AbortError')) {
    return 'Request timed out. GitHub may be slow — try again shortly.';
  }
  return error;
}

function formatRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 5_000) return 'just now';
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  return `${Math.floor(diff / 3_600_000)}h ago`;
}

const inputClass =
  'w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';

export function ConditionEditor({ condition, onChange, onSkip }: ConditionEditorProps) {
  const noValue = ['is_empty', 'is_not_empty'].includes(condition.operator);
  const isGitHub = condition.provider === 'github';
  const isWebhookPayload = condition.provider === 'webhook_payload';
  const needsChannelField = condition.provider === 'slack' && condition.check === 'channel.member_count';
  const useThreeColGrid = (isGitHub || needsChannelField) && !isWebhookPayload;

  const [availableChecks, setAvailableChecks] = useState<{ name: string; description: string; returnType: string; status?: string }[]>([]);
  const [comingSoonChecks, setComingSoonChecks] = useState<{ name: string; description: string; returnType: string; status?: string }[]>([]);
  const [checksLoading, setChecksLoading] = useState(false);
  const [checksError, setChecksError] = useState(false);
  const [checksEmpty, setChecksEmpty] = useState(false);
  const [fetchKey, setFetchKey] = useState(0);
  const [comingSoonExpanded, setComingSoonExpanded] = useState(false);
  const [liveValue, setLiveValue] = useState<{ value: unknown; error?: string; fetchedAt: string } | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);

  useEffect(() => {
    if (condition.provider && condition.provider !== 'webhook_payload') {
      setChecksLoading(true);
      setChecksError(false);
      setChecksEmpty(false);
      apiClient.getProviderChecks(condition.provider)
        .then((checks) => {
          const live = checks.filter(c => (c.status ?? 'live') === 'live');
          const upcoming = checks.filter(c => c.status === 'coming_soon');
          setAvailableChecks(live);
          setComingSoonChecks(upcoming);
          setChecksEmpty(live.length === 0 && upcoming.length === 0);
        })
        .catch(() => { setAvailableChecks([]); setComingSoonChecks([]); setChecksError(true); })
        .finally(() => setChecksLoading(false));
    } else {
      setAvailableChecks([]);
      setComingSoonChecks([]);
    }
  }, [condition.provider, fetchKey]);

  useEffect(() => {
    if (!condition.provider || !condition.check || condition.provider === 'webhook_payload') {
      setLiveValue(null);
      return;
    }
    const needsRepo = condition.provider === 'github' && !condition.repo;
    const needsChannel = condition.provider === 'slack' && condition.check === 'channel.member_count' && !condition.channel;
    if (needsRepo || needsChannel) {
      setLiveValue(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      setLiveLoading(true);
      apiClient.previewCheck(condition.provider, condition.check, condition.repo, condition.channel)
        .then((result) => { if (!cancelled) setLiveValue(result); })
        .catch((err) => {
          if (!cancelled) {
            if (err.name === 'AbortError') {
              setLiveValue({ value: null, error: 'Request timed out. Try again.', fetchedAt: new Date().toISOString() });
            } else {
              setLiveValue(null);
            }
          }
        })
        .finally(() => { if (!cancelled) setLiveLoading(false); });
    }, 500);

    return () => { cancelled = true; clearTimeout(timer); };
  }, [condition.provider, condition.check, condition.repo, condition.channel]);

  const selectedCheck = availableChecks.find(c => c.name === condition.check);

  const previewSentence = buildPreview(condition);

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-xs text-content-tertiary">Conditions are optional. Skip if you want the action to always run.</p>
        <button onClick={onSkip} className="text-xs text-accent hover:text-accent-muted transition-colors">
          Skip condition
        </button>
      </div>

      <div className={`grid gap-4 ${useThreeColGrid ? 'grid-cols-3' : 'grid-cols-2'}`}>
        <div className="space-y-2">
          <label className="text-xs font-medium text-content-secondary">Provider</label>
          <select
            value={condition.provider}
            onChange={(e) => onChange({ ...condition, provider: e.target.value, check: '', repo: undefined, channel: undefined })}
            className={inputClass}
          >
            <option value="">Select provider...</option>
            {providers.map((p) => (
              <option key={p} value={p}>{providerLabels[p] ?? p}</option>
            ))}
          </select>
        </div>

        {isGitHub && (
          <div className="space-y-2">
            <label className="text-xs font-medium text-content-secondary">Repository</label>
            <RepoPickerCombobox
              value={condition.repo ?? ''}
              onChange={(repo) => onChange({ ...condition, repo, check: '' })}
            />
          </div>
        )}

        {isWebhookPayload ? (
          <div className="space-y-2">
            <label className="text-xs font-medium text-content-secondary">Field Path</label>
            <input
              type="text"
              placeholder="e.g. data.amount, event, data.customer.email"
              value={condition.check}
              onChange={(e) => onChange({ ...condition, check: e.target.value })}
              className={inputClass}
              aria-label="Webhook payload field path"
            />
            <p className="text-2xs text-content-tertiary">
              Enter the dot-path to the field in the webhook payload you want to check.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <label className="text-xs font-medium text-content-secondary">Check</label>
            {checksLoading ? (
              <div className="h-9 rounded-lg bg-surface-secondary border border-edge animate-pulse" />
            ) : checksError ? (
              <div className="flex items-center gap-2 h-9 px-3 rounded-lg bg-danger/5 border border-danger/20">
                <span className="text-xs text-danger">Could not load checks.</span>
                <button
                  onClick={() => setFetchKey(k => k + 1)}
                  className="text-xs text-accent hover:underline"
                >Retry</button>
              </div>
            ) : checksEmpty && condition.provider ? (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-secondary/50 border border-edge">
                <Link2 className="h-3.5 w-3.5 text-content-tertiary" />
                <span className="text-xs text-content-tertiary">
                  Connect {providerLabels[condition.provider] ?? condition.provider} to use it in rules.{' '}
                  <Link href="/integrations" className="text-accent hover:underline">Set up</Link>
                </span>
              </div>
            ) : availableChecks.length === 0 && comingSoonChecks.length > 0 && condition.provider ? (
              <div className="space-y-2">
                <div className="px-3 py-2 rounded-lg bg-surface-secondary/50 border border-edge">
                  <p className="text-xs text-content-tertiary">
                    All {providerLabels[condition.provider] ?? condition.provider} checks are in development. They&apos;ll be available in a future update.
                  </p>
                </div>
                <ComingSoonChecks checks={comingSoonChecks} expanded={comingSoonExpanded} onToggle={() => setComingSoonExpanded(v => !v)} />
              </div>
            ) : (
              <div className="space-y-2">
                <select
                  value={condition.check}
                  onChange={(e) => onChange({ ...condition, check: e.target.value, channel: undefined })}
                  className={inputClass}
                  disabled={!condition.provider || availableChecks.length === 0}
                  aria-label="Select a check"
                >
                  <option value="">
                    {!condition.provider ? 'Select a provider first' : 'Select check...'}
                  </option>
                  {availableChecks.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name} — {c.description}
                    </option>
                  ))}
                </select>
                {comingSoonChecks.length > 0 && (
                  <ComingSoonChecks checks={comingSoonChecks} expanded={comingSoonExpanded} onToggle={() => setComingSoonExpanded(v => !v)} />
                )}
              </div>
            )}
            {selectedCheck && (
              <p className="text-2xs text-content-tertiary">{selectedCheck.description}</p>
            )}
          </div>
        )}

        {needsChannelField && (
          <div className="space-y-2">
            <label className="text-xs font-medium text-content-secondary">Channel ID</label>
            <input
              type="text"
              placeholder="C01234567"
              value={condition.channel ?? ''}
              onChange={(e) => onChange({ ...condition, channel: e.target.value })}
              className={inputClass}
              aria-label="Slack Channel ID"
            />
            <p className="text-2xs text-content-tertiary">
              Right-click the channel in Slack &gt; View channel details &gt; find the ID at the bottom.
            </p>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <label className="text-xs font-medium text-content-secondary">Operator</label>
          <select
            value={condition.operator}
            onChange={(e) => onChange({ ...condition, operator: e.target.value })}
            className={inputClass}
          >
            <option value="">Select operator...</option>
            {operators.map((op) => (
              <option key={op.value} value={op.value}>{op.label}</option>
            ))}
          </select>
        </div>

        {!noValue && isGlobOperator(condition.operator) && (
          <div className="col-span-full space-y-2">
            <label className="text-xs font-medium text-content-secondary">Pattern</label>
            <PatternInput
              value={String(condition.value ?? '')}
              onChange={(val) => onChange({ ...condition, value: val })}
            />
          </div>
        )}

        {!noValue && !isGlobOperator(condition.operator) && (
          <div className="space-y-2">
            <label className="text-xs font-medium text-content-secondary">Value</label>
            <input
              type="text"
              placeholder="e.g. 50"
              value={String(condition.value ?? '')}
              onChange={(e) => onChange({ ...condition, value: e.target.value })}
              className={inputClass}
            />
            {liveLoading && (
              <div className="flex items-center gap-1.5 mt-1.5">
                <div className="h-4 w-14 rounded-full bg-surface-secondary animate-pulse" />
                <span className="text-2xs text-content-tertiary">Checking current value...</span>
              </div>
            )}
            {liveValue && !liveValue.error && (
              <div className="flex items-center gap-2 mt-1.5">
                {typeof liveValue.value === 'number' && ['gt', 'gte', 'lt', 'lte', 'eq'].includes(condition.operator) ? (
                  <>
                    <span className={cn(
                      'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-2xs font-medium',
                      conditionWouldPass(condition.operator, liveValue.value, condition.value)
                        ? 'bg-accent/10 text-accent'
                        : 'bg-surface-secondary text-content-tertiary',
                    )}>
                      <span className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        conditionWouldPass(condition.operator, liveValue.value, condition.value)
                          ? 'bg-accent'
                          : 'bg-content-tertiary/50',
                      )} />
                      Current: {liveValue.value}
                    </span>
                    {conditionWouldPass(condition.operator, liveValue.value, condition.value) && (
                      <span className="text-2xs text-accent">Would trigger now</span>
                    )}
                  </>
                ) : (
                  <span
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-2xs font-medium bg-surface-secondary text-content-tertiary"
                    title={JSON.stringify(liveValue.value)}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-content-tertiary/50" />
                    Current: {String(liveValue.value).length > 20
                      ? String(liveValue.value).slice(0, 20) + '...'
                      : JSON.stringify(liveValue.value)}
                  </span>
                )}
                <span className="text-2xs text-content-tertiary">
                  {formatRelative(liveValue.fetchedAt)}
                </span>
              </div>
            )}
            {liveValue?.error && (
              <div className="flex items-center gap-2 mt-1.5">
                <span className="text-2xs text-danger">{friendlyPreviewError(liveValue.error)}</span>
                <button
                  type="button"
                  onClick={() => {
                    setLiveLoading(true);
                    apiClient.previewCheck(condition.provider, condition.check, condition.repo, condition.channel)
                      .then(setLiveValue)
                      .catch(() => setLiveValue(null))
                      .finally(() => setLiveLoading(false));
                  }}
                  className="text-2xs text-accent hover:underline"
                >
                  Retry
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {previewSentence && (
        <p className="text-xs text-content-secondary italic">
          {previewSentence}
        </p>
      )}
    </motion.div>
  );
}

function ComingSoonChecks({ checks, expanded, onToggle }: {
  checks: { name: string; description: string }[];
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={onToggle}
        className="flex items-center gap-1.5 text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
        aria-expanded={expanded}
      >
        <motion.span
          animate={{ rotate: expanded ? 180 : 0 }}
          transition={{ duration: 0.2 }}
        >
          <ChevronDown className="h-3 w-3" />
        </motion.span>
        {checks.length} more check{checks.length !== 1 ? 's' : ''} coming soon
      </button>
      <AnimatePresence>
        {expanded && (
          <motion.ul
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="mt-1.5 space-y-1 overflow-hidden"
          >
            {checks.map((c) => (
              <li
                key={c.name}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-md opacity-70 backdrop-blur-[1px]"
                aria-disabled="true"
              >
                <span className="text-2xs text-content-tertiary truncate flex-1">
                  {c.name} — {c.description}
                </span>
                <span className="rounded-full bg-amber-500/10 text-amber-500 text-2xs px-2 py-0.5 font-medium shrink-0">
                  Coming soon
                </span>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

function buildPreview(condition: { provider: string; check: string; operator: string; value: string | number | boolean; repo?: string }): string | null {
  if (!condition.provider || !condition.check || !condition.operator) return null;
  const check = checkLabels[condition.check] ?? condition.check;
  const op = operatorLabels[condition.operator] ?? condition.operator;
  const repo = condition.repo ? ` on ${condition.repo}` : '';
  if (condition.operator === 'is_empty' || condition.operator === 'is_not_empty') {
    return `If ${check} ${op}${repo}...`;
  }
  return `If ${check} ${op} ${condition.value}${repo}...`;
}
