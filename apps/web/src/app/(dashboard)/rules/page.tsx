'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { apiClient } from '@/lib/api-client';
import {
  Plus,
  Clock,
  Webhook,
  RefreshCw,
  MoreHorizontal,
  Play,
  Pencil,
  Trash2,
  Search,
  Zap,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  Eye,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { cn } from '@/lib/utils';

const triggerIcons = {
  schedule: Clock,
  webhook: Webhook,
  poll: RefreshCw,
};

const triggerColors = {
  schedule: 'accent' as const,
  webhook: 'warning' as const,
  poll: 'default' as const,
};

const statusColors = {
  success: 'success' as const,
  failure: 'danger' as const,
  skipped: 'default' as const,
  timeout: 'warning' as const,
  running: 'accent' as const,
};

interface RuleRow {
  id: string;
  name: string;
  triggerType: string;
  triggerConfig: Record<string, unknown>;
  mode: string;
  lastStatus: string | null;
  lastRunAt: string | null;
  runCount: number;
  packId: string | null;
  lastWebhookReceivedAt?: string | null;
}

function formatTimeAgo(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  const diff = Date.now() - new Date(dateStr).getTime();
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function EmptyState() {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
      className="flex flex-col items-center justify-center py-24"
    >
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mb-6">
        <Zap className="h-7 w-7 text-accent" />
      </div>
      <h2 className="text-lg font-semibold text-content-primary mb-2">No rules yet</h2>
      <p className="text-sm text-content-tertiary mb-8 max-w-sm text-center leading-relaxed">
        Rules connect your dev stack with simple trigger → condition → action logic.
        Create your first rule to get started.
      </p>
      <Link href="/rules/new">
        <Button size="lg">
          <Plus className="h-4 w-4" />
          Create your first rule
        </Button>
      </Link>
    </motion.div>
  );
}

function RuleDropdown({ rule, onToggle, onDelete }: { rule: RuleRow; onToggle: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(!open); }}
        className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-surface-tertiary transition-colors"
      >
        <MoreHorizontal className="h-4 w-4 text-content-tertiary" />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -4 }}
            transition={{ duration: 0.12 }}
            className="absolute right-0 top-full mt-1 z-50 w-44 rounded-lg border border-edge bg-surface-secondary shadow-lg py-1"
          >
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); router.push(`/rules/${rule.id}`); }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:bg-surface-tertiary transition-colors"
            >
              <Eye className="h-3.5 w-3.5" /> View details
            </button>
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); onToggle(); }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:bg-surface-tertiary transition-colors"
            >
              {rule.mode !== 'disabled' ? <ToggleLeft className="h-3.5 w-3.5" /> : <ToggleRight className="h-3.5 w-3.5" />}
              {rule.mode !== 'disabled' ? 'Disable' : 'Enable'}
            </button>
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); router.push(`/rules/${rule.id}?test=true`); }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:bg-surface-tertiary transition-colors"
            >
              <Play className="h-3.5 w-3.5" /> Test run
            </button>
            <div className="my-1 border-t border-edge" />
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); onDelete(); }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-danger hover:bg-danger/5 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function RulesPage() {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<RuleRow | null>(null);

  const fetchRules = () => {
    apiClient.getRules()
      .then((res) => {
        const mapped = (res.data ?? []).map((r) => ({
          id: r.id,
          name: r.name,
          triggerType: (r as unknown as { triggerType: string }).triggerType,
          triggerConfig: (r as unknown as { triggerConfig: Record<string, unknown> }).triggerConfig ?? {},
          mode: (r as unknown as { mode: string }).mode ?? 'live',
          lastStatus: (r as unknown as { lastStatus: string | null }).lastStatus ?? null,
          lastRunAt: (r as unknown as { lastRunAt: string | null }).lastRunAt ?? null,
          runCount: (r as unknown as { runCount: number }).runCount ?? 0,
          packId: (r as unknown as { packId: string | null }).packId ?? null,
        }));
        setRules(mapped);

        const webhookRules = mapped.filter((r) => r.triggerType === 'webhook' && r.triggerConfig?.source === 'generic');
        if (webhookRules.length > 0) {
          Promise.all(
            webhookRules.map((r) =>
              apiClient.getRuleLastDelivery(r.id)
                .then((res) => ({ id: r.id, lastReceivedAt: res.lastReceivedAt }))
                .catch(() => ({ id: r.id, lastReceivedAt: null }))
            ),
          ).then((results) => {
            setRules((prev) =>
              prev.map((r) => {
                const match = results.find((res) => res.id === r.id);
                return match ? { ...r, lastWebhookReceivedAt: match.lastReceivedAt } : r;
              }),
            );
          });
        }
      })
      .catch(() => setRules([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchRules(); }, []);

  const handleToggle = async (ruleId: string) => {
    const current = rules.find((r) => r.id === ruleId);
    const newMode = current?.mode === 'disabled' ? 'live' : 'disabled';
    setRules((prev) => prev.map((r) => r.id === ruleId ? { ...r, mode: newMode } : r));
    try { await apiClient.toggleRule(ruleId); } catch { fetchRules(); }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiClient.deleteRule(deleteTarget.id);
      setRules((prev) => prev.filter((r) => r.id !== deleteTarget.id));
    } catch { /* keep rule in list */ }
    setDeleteTarget(null);
  };

  const showEmpty = !loading && rules.length === 0;

  const filtered = rules.filter((r) =>
    r.name.toLowerCase().includes(search.toLowerCase()),
  );

  if (showEmpty) return <PageTransition><EmptyState /></PageTransition>;

  return (
    <PageTransition>
      <div className="flex items-center justify-between mb-8">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Your rules</h2>
          <p className="text-sm text-content-tertiary mt-1">
            {rules.length} rule{rules.length !== 1 ? 's' : ''} configured
            {rules.some((r) => r.packId) && (
              <span className="text-content-tertiary"> · {rules.filter((r) => r.packId).length} from PR Health</span>
            )}
          </p>
        </div>
        <Link href="/rules/new">
          <Button>
            <Plus className="h-3.5 w-3.5" />
            New Rule
          </Button>
        </Link>
      </div>

      <div className="relative mb-6">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-content-tertiary" />
        <input
          type="text"
          placeholder="Search rules..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full h-9 pl-10 pr-4 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
        />
      </div>

      <div className="rounded-xl border border-edge">
        <div className="grid grid-cols-[1fr_100px_80px_80px_50px_40px] gap-x-4 px-5 py-3 text-2xs font-medium uppercase tracking-wider text-content-tertiary border-b border-edge bg-surface-secondary/50 rounded-t-xl">
          <span>Name</span>
          <span className="text-center">Trigger</span>
          <span className="text-center">Status</span>
          <span className="text-center">Last run</span>
          <span className="text-center">Runs</span>
          <span />
        </div>

        <StaggerList>
          {filtered.map((rule) => {
            const TriggerIcon = triggerIcons[rule.triggerType as keyof typeof triggerIcons];
            return (
              <StaggerItem key={rule.id}>
                <Link
                  href={`/rules/${rule.id}`}
                  className={cn(
                    'grid grid-cols-[1fr_100px_80px_80px_50px_40px] gap-x-4 items-center px-5 py-3.5 border-b border-edge last:border-0',
                    'hover:bg-surface-secondary/50 transition-colors duration-150 group',
                    rule.mode === 'disabled' && 'opacity-50',
                  )}
                >
                  <div className="flex items-center gap-3">
                    <div className={cn(
                      'h-2 w-2 rounded-full shrink-0',
                      rule.mode === 'live' ? 'bg-accent' : rule.mode === 'shadow' ? 'bg-purple-400' : 'bg-content-tertiary',
                    )} />
                    <span className="text-sm font-medium text-content-primary group-hover:text-accent transition-colors truncate">
                      {rule.name}
                    </span>
                    {rule.mode === 'shadow' && (
                      <Badge variant="shadow">Shadow</Badge>
                    )}
                    {rule.packId && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-2xs text-accent font-medium shrink-0">
                        <ShieldCheck className="h-2.5 w-2.5" />
                        PR Health
                      </span>
                    )}
                  </div>

                  <div className="flex justify-center items-center gap-1.5">
                    <Badge variant={triggerColors[rule.triggerType as keyof typeof triggerColors]}>
                      <TriggerIcon className="h-3 w-3 mr-1" />
                      {rule.triggerType}
                    </Badge>
                    {rule.triggerType === 'webhook' && rule.triggerConfig?.source === 'generic' && (() => {
                      const lastReceived = rule.lastWebhookReceivedAt;
                      if (!lastReceived) return <span className="h-2 w-2 rounded-full bg-content-tertiary/40 shrink-0" title="No webhooks received" />;
                      const ago = Date.now() - new Date(lastReceived).getTime();
                      const color = ago < 3_600_000 ? 'bg-success' : ago < 86_400_000 ? 'bg-warning' : 'bg-content-tertiary/40';
                      return <span className={cn('h-2 w-2 rounded-full shrink-0', color)} title={`Last: ${formatTimeAgo(lastReceived)}`} />;
                    })()}
                  </div>

                  <div className="flex justify-center">
                    {rule.lastStatus ? (
                      <Badge variant={statusColors[rule.lastStatus as keyof typeof statusColors]}>
                        {rule.lastStatus}
                      </Badge>
                    ) : (
                      <span className="text-2xs text-content-tertiary">—</span>
                    )}
                  </div>

                  <span className="text-xs text-content-tertiary whitespace-nowrap text-center">{formatTimeAgo(rule.lastRunAt)}</span>
                  <span className="text-xs text-content-tertiary font-mono text-center">{rule.runCount}</span>

                  <RuleDropdown
                    rule={rule}
                    onToggle={() => handleToggle(rule.id)}
                    onDelete={() => setDeleteTarget(rule)}
                  />
                </Link>
              </StaggerItem>
            );
          })}
        </StaggerList>
      </div>

      {deleteTarget && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setDeleteTarget(null)}
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
            className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-content-primary mb-2">Delete rule?</h3>
            <p className="text-xs text-content-tertiary mb-6">
              This will permanently delete &ldquo;{deleteTarget.name}&rdquo; and all its execution history.
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>Cancel</Button>
              <Button variant="danger" size="sm" onClick={handleDelete}>
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </Button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </PageTransition>
  );
}
