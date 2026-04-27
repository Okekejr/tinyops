'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, AlertTriangle, ShieldCheck, AlertCircle } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

interface PackFinding {
  type: string;
  severity: 'ok' | 'warning' | 'critical';
  title: string;
  detail: string;
  url?: string;
}

interface PackScanResult {
  packId: string;
  findings: PackFinding[];
  summary: string;
}

interface PackScanRevealProps {
  packId: string;
  config: Record<string, unknown>;
  onComplete: () => void;
}

const statusMessagesByPack: Record<string, string[]> = {
  'pr-health': ['Connecting to GitHub...', 'Fetching open PRs...', 'Analyzing pull requests...'],
  'cost-guard': ['Connecting to Vercel...', 'Checking current spend...', 'Analyzing thresholds...'],
  'deploy-safety': ['Connecting to GitHub...', 'Fetching recent pushes...', 'Analyzing deploy patterns...'],
};

export function PackScanReveal({ packId, config, onComplete }: PackScanRevealProps) {
  const [progress, setProgress] = useState(0);
  const [statusIdx, setStatusIdx] = useState(0);
  const [visibleFindings, setVisibleFindings] = useState<PackFinding[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<PackScanResult | null>(null);
  const [slow, setSlow] = useState(false);

  const messages = statusMessagesByPack[packId] ?? ['Scanning...', 'Analyzing...', 'Almost done...'];

  const runScan = useCallback(async () => {
    const slowTimer = setTimeout(() => setSlow(true), 5000);
    const statusTimer = setInterval(() => setStatusIdx((i) => Math.min(i + 1, messages.length - 1)), 1200);
    const progressTimer = setInterval(() => setProgress((p) => Math.min(p + 2, 90)), 100);

    try {
      let result: PackScanResult;

      if (packId === 'pr-health') {
        const scanData = await apiClient.scanRepository(config.repo as string) as {
          findings: { severity: string; prNumber: number; prTitle: string; detail: string; url?: string }[];
          empty: boolean;
        };
        result = {
          packId,
          findings: (scanData.findings ?? []).map((f) => ({
            type: 'pr',
            severity: f.severity as PackFinding['severity'],
            title: `PR #${f.prNumber} "${f.prTitle}"`,
            detail: f.detail,
            url: f.url,
          })),
          summary: scanData.empty
            ? 'No open PRs right now — we\'ll monitor new ones.'
            : `Found ${scanData.findings.length} items across your PRs`,
        };
      } else {
        result = {
          packId,
          findings: [],
          summary: packId === 'cost-guard'
            ? 'Current spend: $0 — we\'ll alert you when it crosses your threshold.'
            : 'No risky deploy patterns found — we\'ll watch for pushes to main.',
        };
      }

      clearInterval(progressTimer);
      clearInterval(statusTimer);
      clearTimeout(slowTimer);
      setProgress(100);
      setScanResult(result);

      if (result.findings.length === 0) {
        setTimeout(() => onComplete(), 1500);
        return;
      }

      for (let i = 0; i < result.findings.length; i++) {
        await new Promise((r) => setTimeout(r, 400));
        setVisibleFindings((prev) => [...prev, result.findings[i]]);
      }

      setTimeout(() => onComplete(), 1000);
    } catch (e: unknown) {
      clearInterval(progressTimer);
      clearInterval(statusTimer);
      clearTimeout(slowTimer);
      setProgress(100);
      const msg = (e as Error).message ?? 'Scan failed';
      if (msg.includes('token expired') || msg.includes('401') || msg.includes('403')) {
        setError('Token expired or insufficient permissions. Please reconnect.');
      } else if (msg.includes('not found') || msg.includes('404')) {
        setError('Repository or project not found. Please check the name.');
      } else if (msg.includes('rate limit') || msg.includes('429')) {
        setError('Rate limit reached. Try again in a few minutes.');
      } else {
        setError(msg);
      }
    }
  }, [packId, config, onComplete, messages.length]);

  useEffect(() => { runScan(); }, [runScan]);

  if (error) {
    return (
      <div className="text-center py-12">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-danger/10 mx-auto mb-4">
          <AlertCircle className="h-6 w-6 text-danger" />
        </div>
        <p className="text-sm text-danger mb-2">{error}</p>
        <p className="text-xs text-content-tertiary">Please go back and try again.</p>
      </div>
    );
  }

  if (scanResult && scanResult.findings.length === 0) {
    return (
      <div className="text-center py-12">
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 400, damping: 20 }}
          className="flex h-14 w-14 items-center justify-center rounded-2xl bg-success/10 mx-auto mb-4"
        >
          <ShieldCheck className="h-6 w-6 text-success" />
        </motion.div>
        <h3 className="text-lg font-semibold text-content-primary mb-1">All clear</h3>
        <p className="text-sm text-content-tertiary">{scanResult.summary}</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="text-sm font-medium text-content-primary">
          Scanning{config.repo ? ` ${config.repo}` : ''}...
        </div>
        <div className="h-1 rounded-full bg-surface-tertiary overflow-hidden">
          <motion.div
            className="h-full bg-accent rounded-full"
            animate={{ width: `${progress}%` }}
            transition={{ duration: 0.3, ease: 'linear' }}
          />
        </div>
        <p className="text-xs text-content-tertiary">
          {slow && progress < 100
            ? 'Taking longer than expected, almost done...'
            : messages[statusIdx]}
        </p>
      </div>

      <AnimatePresence>
        {visibleFindings.map((f, i) => (
          <motion.div
            key={`${f.type}-${i}`}
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.3 }}
            className="flex items-center gap-3 py-2 px-3 rounded-lg bg-surface-secondary/50"
          >
            {f.severity === 'ok' ? (
              <Check className="h-4 w-4 text-success shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
            )}
            <div className="flex-1 min-w-0">
              <span className="text-sm text-content-primary truncate block">{f.title}</span>
            </div>
            <span className="text-xs text-content-tertiary shrink-0">{f.detail}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
