'use client';

import { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';
import { CheckCircle, AlertTriangle, Shield, Zap, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

interface ViolationData {
  evaluation: {
    id: string;
    repo: string;
    prNumber: number;
    sha: string;
    passed: boolean;
    enforcementLevel: string;
    conditionResults: Array<{
      condition: Record<string, unknown>;
      passed: boolean;
      actualValue: unknown;
      message: string;
    }>;
    statusPosted: string;
    violationMessage: string | null;
    evaluatedAt: string;
  };
  policy: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    type: string;
    enforcementLevel: string;
    enforcementLabel: string;
    message: string | null;
  } | null;
}

const STATUS_CONFIG = {
  pass: { icon: CheckCircle, label: 'Passing', borderColor: 'border-l-success', iconColor: 'text-success', bgColor: 'bg-success/5' },
  advisory: { icon: AlertTriangle, label: 'Needs attention', borderColor: 'border-l-accent', iconColor: 'text-accent', bgColor: 'bg-accent/5' },
  warn: { icon: AlertTriangle, label: 'Needs attention', borderColor: 'border-l-warning', iconColor: 'text-warning', bgColor: 'bg-warning/5' },
  block: { icon: Shield, label: 'Action required', borderColor: 'border-l-danger', iconColor: 'text-danger', bgColor: 'bg-danger/5' },
} as const;

function getStatusKey(evaluation: ViolationData['evaluation']): keyof typeof STATUS_CONFIG {
  if (evaluation.passed) return 'pass';
  return evaluation.enforcementLevel as 'advisory' | 'warn' | 'block';
}

export default function ViolationDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const [data, setData] = useState<ViolationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideSubmitted, setOverrideSubmitted] = useState(false);

  useEffect(() => {
    fetch(`${API_URL}/api/violations/${id}`)
      .then((res) => {
        if (!res.ok) throw new Error('Not found');
        return res.json();
      })
      .then(setData)
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <main className="min-h-screen bg-[rgb(9,9,11)] flex items-center justify-center">
        <div className="animate-pulse text-sm text-[rgb(161,161,170)]">Loading...</div>
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="min-h-screen bg-[rgb(9,9,11)] flex items-center justify-center">
        <div className="text-center">
          <Shield className="h-10 w-10 text-[rgb(113,113,122)] mx-auto mb-3" />
          <p className="text-sm text-[rgb(250,250,250)]">Evaluation not found</p>
          <p className="text-xs text-[rgb(113,113,122)] mt-1">This link may have expired or the evaluation was removed.</p>
        </div>
      </main>
    );
  }

  const { evaluation, policy } = data;
  const statusKey = getStatusKey(evaluation);
  const config = STATUS_CONFIG[statusKey];
  const StatusIcon = config.icon;

  return (
    <main className="min-h-screen bg-[rgb(9,9,11)] text-[rgb(250,250,250)]">
      <div className="max-w-[640px] mx-auto px-4 py-8 md:py-16">
        <header className="flex items-center gap-2.5 mb-8">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[rgb(52,211,153)]">
            <Zap className="h-3.5 w-3.5 text-[rgb(9,9,11)]" />
          </div>
          <span className="text-sm font-semibold tracking-tight">TinyOps</span>
        </header>

        <article>
          <div className={cn(
            'rounded-xl border border-l-4 p-6',
            config.borderColor,
            'border-[rgb(39,39,42)]',
            config.bgColor,
          )}>
            <div className="flex items-start gap-3 mb-4">
              <StatusIcon className={cn('h-5 w-5 mt-0.5 shrink-0', config.iconColor)} aria-hidden="true" />
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-base font-semibold">{policy?.name ?? 'Policy Check'}</h1>
                  <span className={cn(
                    'inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide',
                    statusKey === 'pass' ? 'bg-[rgb(34,197,94)]/10 text-[rgb(34,197,94)]'
                    : statusKey === 'block' ? 'bg-[rgb(239,68,68)]/10 text-[rgb(239,68,68)]'
                    : statusKey === 'warn' ? 'bg-[rgb(234,179,8)]/10 text-[rgb(234,179,8)]'
                    : 'bg-[rgb(52,211,153)]/10 text-[rgb(52,211,153)]',
                  )} aria-label={`Status: ${config.label}`}>
                    {config.label}
                  </span>
                </div>
                <p className="text-xs text-[rgb(161,161,170)] mt-0.5">
                  {evaluation.repo} #{evaluation.prNumber} &middot; {evaluation.sha.slice(0, 7)}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-6 space-y-6">
            <section aria-labelledby="checked-heading">
              <h2 id="checked-heading" className="text-xs font-medium text-[rgb(161,161,170)] uppercase tracking-wide mb-2">
                What was checked
              </h2>
              <div className="rounded-lg bg-[rgb(24,24,27)] border border-[rgb(39,39,42)] p-4">
                <p className="text-sm text-[rgb(250,250,250)]">
                  {policy?.description ?? 'Your team has set up policy requirements for this repository.'}
                </p>
              </div>
            </section>

            <section aria-labelledby="happened-heading">
              <h2 id="happened-heading" className="text-xs font-medium text-[rgb(161,161,170)] uppercase tracking-wide mb-2">
                What happened
              </h2>
              <div className="space-y-2">
                {evaluation.conditionResults.map((result, i) => (
                  <div
                    key={i}
                    className={cn(
                      'rounded-lg border p-3',
                      result.passed
                        ? 'bg-[rgb(24,24,27)] border-[rgb(39,39,42)]'
                        : 'bg-[rgb(239,68,68)]/5 border-[rgb(239,68,68)]/20',
                    )}
                  >
                    <div className="flex items-center gap-2">
                      {result.passed
                        ? <CheckCircle className="h-3.5 w-3.5 text-[rgb(34,197,94)] shrink-0" />
                        : <AlertTriangle className="h-3.5 w-3.5 text-[rgb(239,68,68)] shrink-0" />
                      }
                      <p className="text-sm text-[rgb(250,250,250)]">{result.message}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {!evaluation.passed && (
              <section aria-labelledby="fix-heading">
                <h2 id="fix-heading" className="text-xs font-medium text-[rgb(161,161,170)] uppercase tracking-wide mb-2">
                  How to fix
                </h2>
                <div className="rounded-lg bg-[rgb(24,24,27)] border border-[rgb(39,39,42)] p-4 space-y-3">
                  <p className="text-sm text-[rgb(250,250,250)]">
                    {evaluation.violationMessage ?? policy?.message ?? 'Update your PR to meet this policy\'s requirements.'}
                  </p>
                  <p className="text-xs text-[rgb(161,161,170)]">
                    Push a new commit to re-trigger all policy checks automatically.
                  </p>
                </div>
              </section>
            )}

            <section aria-labelledby="help-heading">
              <h2 id="help-heading" className="text-xs font-medium text-[rgb(161,161,170)] uppercase tracking-wide mb-2">
                Need help?
              </h2>
              <div className="flex flex-wrap gap-2">
                {policy && (
                  <a
                    href={`/policies/${policy.id}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[rgb(24,24,27)] border border-[rgb(39,39,42)] px-3 py-2 text-xs text-[rgb(161,161,170)] hover:text-[rgb(250,250,250)] hover:border-[rgb(63,63,70)] transition-colors min-h-[44px]"
                  >
                    View this policy <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                {evaluation.enforcementLevel === 'block' && !evaluation.passed && (
                  <button
                    onClick={() => setShowOverrideForm(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[rgb(24,24,27)] border border-[rgb(39,39,42)] px-3 py-2 text-xs text-[rgb(161,161,170)] hover:text-[rgb(250,250,250)] hover:border-[rgb(63,63,70)] transition-colors min-h-[44px]"
                  >
                    Request override
                  </button>
                )}
              </div>
            </section>
            {showOverrideForm && !overrideSubmitted && (
              <section aria-labelledby="override-heading" className="mt-6">
                <h2 id="override-heading" className="text-xs font-medium text-[rgb(161,161,170)] uppercase tracking-wide mb-2">
                  Request Override
                </h2>
                <div className="rounded-lg bg-[rgb(24,24,27)] border border-[rgb(39,39,42)] p-4 space-y-3">
                  <p className="text-xs text-[rgb(161,161,170)]">
                    Explain why this PR should bypass this policy. An admin will review your request.
                  </p>
                  <textarea
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Reason for override..."
                    rows={3}
                    className="w-full px-3 py-2 rounded-lg bg-[rgb(9,9,11)] border border-[rgb(39,39,42)] text-sm text-[rgb(250,250,250)] placeholder:text-[rgb(113,113,122)] focus:outline-none focus:ring-2 focus:ring-[rgb(52,211,153)]/30 resize-none"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={() => { setOverrideSubmitted(true); }}
                      disabled={!overrideReason.trim()}
                      className="rounded-lg bg-[rgb(52,211,153)] px-4 py-2 text-xs font-medium text-[rgb(9,9,11)] hover:bg-[rgb(16,185,129)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors min-h-[44px]"
                    >
                      Submit Request
                    </button>
                    <button
                      onClick={() => setShowOverrideForm(false)}
                      className="rounded-lg bg-[rgb(39,39,42)] px-4 py-2 text-xs text-[rgb(161,161,170)] hover:text-[rgb(250,250,250)] transition-colors min-h-[44px]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </section>
            )}

            {overrideSubmitted && (
              <section className="mt-6">
                <div className="rounded-lg bg-[rgb(52,211,153)]/5 border border-[rgb(52,211,153)]/20 p-4 text-center">
                  <p className="text-sm text-[rgb(250,250,250)]">Override requested</p>
                  <p className="text-xs text-[rgb(161,161,170)] mt-1">
                    An admin will review your request. You&apos;ll be notified on the PR when it&apos;s resolved.
                  </p>
                </div>
              </section>
            )}
          </div>
        </article>

        <footer className="mt-12 pt-6 border-t border-[rgb(39,39,42)] text-center">
          <p className="text-xs text-[rgb(113,113,122)]">
            Powered by TinyOps — protect your dev workflow
          </p>
        </footer>
      </div>
    </main>
  );
}
